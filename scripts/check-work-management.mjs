import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import {signIn} from './signed-in.mjs';

const api=new URL(process.env.WM_TEST_API || '');
assert.equal(api.hostname,'127.0.0.1');
assert.ok(api.port && api.port!=='8000' && process.env.WM_TEST_PASSWORD);
const server=await createServer({configFile:false,logLevel:'silent',optimizeDeps:{entries:['index.html']},plugins:[react()],
  cacheDir:'.scratch/work-management-ui/vite-cache',
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false,proxy:{'/api':api.origin}}});
let browser;
const results=[];
const wait=Number(process.env.UI_WAIT)||20000;
async function scenario(name,fn){try{await fn();}catch(error){console.error('失败场景：'+name);throw error;}results.push({name,status:'passed'});}
const TABS={概览:'overview',项目:'projects',待办:'arrange',周报:'weekly'};
const STATE='/api/workbenches/workmanagement/state';
/** 北京时间的今天往后几天 */
const day=shift=>new Date(Date.now()+8*3600e3+shift*864e5).toISOString().slice(0,10);
try {
  await server.listen();
  const origin=server.resolvedUrls.local[0];
  browser=await chromium.launch();
  // 线上是 http 地址，浏览器在那里不给 randomUUID；测试用的 127.0.0.1 会给，要去掉才和线上一样。
  const newContext=async options=>{const made=await browser.newContext(options);made.setDefaultTimeout(wait);
    await made.addInitScript(()=>{delete Crypto.prototype.randomUUID;Object.defineProperty(window,'isSecureContext',{value:false,configurable:true});});return made;};
  const enter=async(context,username,password=process.env.WM_TEST_VIEWER_PASSWORD)=>{
    await signIn(context.request,origin,username,password);const made=await context.newPage();await made.goto(origin);return made;};
  const context=await newContext({viewport:{width:1600,height:1000}});
  const page=await enter(context,'test-admin',process.env.WM_TEST_PASSWORD);
  const openTeamWork=async(target=page,tab='待办')=>{
    await target.locator('.sidebar [data-nav="todo"]').click();
    await target.locator('.page-tabs').getByRole('button',{name:tab,exact:true}).click();
    await target.locator('.wm.is-'+TABS[tab]).waitFor();
  };
  const call=(target,url,method='GET',body)=>target.evaluate(async([path,verb,data])=>{
    const reply=await fetch(path,{method:verb,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
    if(!reply.ok)throw new Error(path+' '+reply.status+' '+await reply.text());return reply.json();},[url,method,body]);
  const put=(target,data)=>call(target,STATE,'PUT',data),read=async(target=page)=>(await call(target,STATE)).tasks;
  const noOverflow=async(target,selector,label)=>assert.equal(await target.evaluate(sel=>document.documentElement.scrollWidth>innerWidth||[...document.querySelectorAll(sel)].some(item=>item.scrollWidth>item.clientWidth+1),selector),false,label+' 有横向滚动');
  /** 安排好的卡片飞到落点之前，页面会挡住下一下点击 */
  const landed=target=>target.locator('.hand-off--fly').waitFor({state:'detached'});
  /** 底部输入框说一句要安排的事；模型的判断给固定答案 */
  const say=async(target,text,item)=>{
    await target.unroute('**/api/conversation-work/sort');
    await target.route('**/api/conversation-work/sort',route=>route.fulfill({json:{kind:'arrange',title:'',questions:[],items:[{note:'',due:null,said:'',owner_id:null,likely:[],project_id:null,priority:'',...item}]}}));
    const box=target.getByLabel('输入消息',{exact:true});await box.fill(text);await box.press('Enter');
    const card=target.getByRole('dialog',{name:'新任务',exact:true});await card.waitFor();return card;
  };
  const me=await call(page,'/api/me');
  const member=(await call(page,STATE)).people.find(person=>person.name==='成员示例').id;

  await scenario('work-management-home-and-overview',async()=>{
    // 数字按接口返回的任务另数一遍，不用页面自己的算法。
    const tasks=await read(),done=tasks.filter(task=>task.stage==='已完成').length;
    const open=tasks.filter(task=>task.stage!=='已完成'),todo=open.filter(task=>task.due&&task.due<=day(0)||task.stage==='待验收').length;
    const late=open.filter(task=>task.stage!=='待验收'&&task.due&&task.due<day(0)).length;
    assert.ok(late>0,'示例数据里要有超期的，数字才有得对');
    await openTeamWork(page,'概览');
    const lead=page.locator('.wo-lead'),panel=page.getByRole('region',{name:'待办',exact:true});
    await lead.waitFor();
    assert.match(await lead.innerText(),new RegExp('做完了 '+done+' 件'));
    assert.match(await panel.locator('h3').innerText(),new RegExp('要你处理 '+todo+' 件'));
    assert.equal(await panel.locator('.wo-row').count(),Math.min(4,todo));
    // 点数字去「待办」，只留下对应的任务。
    await page.locator('.wo-numbers button').filter({hasText:'超期'}).click();await page.locator('.wm-board .wm-card').first().waitFor();
    assert.equal(await page.locator('.wm-board .wm-card').count(),late);
    // 接口不通时报错，不显示 0；恢复后重试能读出来。
    await page.route('**/workmanagement/state',route=>route.abort());
    await page.reload();await openTeamWork(page,'概览');
    await page.getByText('没有读出来',{exact:true}).waitFor();
    assert.equal(await page.locator('.wo-lead').count(),0);
    await page.unroute('**/workmanagement/state');await page.getByRole('button',{name:'再试一次'}).click();
    await lead.waitFor();assert.match(await lead.innerText(),new RegExp('做完了 '+done+' 件'));
    await page.setViewportSize({width:390,height:844});await lead.waitFor();
    await noOverflow(page,'.wo','手机概览');
    await page.setViewportSize({width:1600,height:1000});
  });

  await scenario('work-management-projects',async()=>{
    await openTeamWork(page,'项目');
    await page.getByRole('region',{name:'团队工作'}).getByText('还没有项目').waitFor();
    const card=page.getByRole('dialog',{name:'新建项目'});
    const pick=async(which,date)=>{
      await card.locator(`summary[aria-label="${which}"]`).click();
      const calendar=card.locator('.wm-cal:visible'),month=await calendar.locator('[data-day]').first().getAttribute('data-day');
      if(month.slice(0,7)!==date.slice(0,7))await calendar.getByRole('button',{name:date<month?'上个月':'下个月'}).click();
      await calendar.locator(`[data-day="${date}"]`).click();await calendar.waitFor({state:'hidden'});
    };
    let saves=0;page.on('request',request=>{if(request.method()!=='GET'&&request.url().includes('/workmanagement/projects'))saves+=1;});
    const add=async(name,start,end)=>{
      await page.locator('.pjs-new').click();await card.waitFor();
      const save=card.getByRole('button',{name:'新建项目',exact:true});
      await card.getByLabel('项目名称').fill(name);
      assert.equal(await save.isDisabled(),true,'没选结束日期不能保存');
      await pick('开始日期',start);await pick('结束日期',end);
      await save.click();await card.waitFor({state:'detached'});await landed(page);await page.getByRole('region',{name,exact:true}).waitFor();
    };
    await add('示例项目甲',day(-3),day(6));await add('示例项目乙',day(-1),day(20));
    assert.equal(saves,2,'一个项目只保存一次');
    // 三件归到甲：一件已完成，两件没完成。
    const projectId=(await call(page,STATE)).projects.find(item=>item.name==='示例项目甲').id;
    const base=index=>({id:'wm-project-'+index,title:'项目示例任务'+index,priority:'重要不紧急',project_id:projectId,tags:[],note:'',owner_id:member,subs:[],board_order:90+index});
    await put(page,{known:[],tasks:[{...base(1),stage:'已完成',due:day(-1)},{...base(2),stage:'待跟进',follow_up:'等示例回复',due:day(-1)},{...base(3),stage:'待执行',due:day(3)}]});
    await page.reload();await openTeamWork(page,'概览');
    // 从概览点项目：只展开它。
    await page.locator('.wo-project').filter({hasText:'示例项目乙'}).click();
    const row=name=>page.getByRole('region',{name,exact:true}),head=name=>row(name).locator('button[aria-expanded]').first();
    await row('示例项目乙').locator('button[aria-expanded="true"]').first().waitFor();
    const first=row('示例项目甲');
    assert.equal(await head('示例项目甲').getAttribute('aria-expanded'),'false');
    await head('示例项目甲').click();
    assert.equal(await head('示例项目甲').getAttribute('aria-expanded'),'true');
    assert.equal(await first.locator('.pjs-first i').innerText(),'1 / 3');
    assert.match(await first.locator('.pjs-second').innerText(),/卡在：项目示例任务2，超 1 天/);
    assert.equal(await first.locator('.pjs-day[data-late]').count(),1);
    await first.getByRole('button',{name:/已完成 1 件/}).click();await first.locator('.pjs-task').filter({hasText:'项目示例任务1'}).waitFor();
    // 表头下面各行的今天竖线对齐。
    const lines=await page.locator('.pjs-now').evaluateAll(items=>items.filter(item=>item.getBoundingClientRect().height>0).map(item=>Math.round(item.getBoundingClientRect().x)));
    assert.ok(lines.length>=4&&Math.max(...lines)-Math.min(...lines)<=1,'今天竖线没有对齐：'+lines);
    const dates=()=>page.locator('.pjs-head .pjs-track').innerText(),start=await dates();
    await page.getByRole('button',{name:'往后四周'}).click();assert.notEqual(await dates(),start);
    await page.locator('.pjs-move').getByRole('button',{name:'今天'}).click();assert.equal(await dates(),start);
    // 做完卡住的那件：进度加一，下一件换成更晚的，展开状态不变。
    await first.locator('.pjs-task').filter({hasText:'项目示例任务2'}).click();
    const detail=page.locator('dialog.wd');await detail.waitFor();
    assert.equal(await detail.getByRole('textbox',{name:'任务名'}).innerText(),'项目示例任务2');
    await detail.locator('summary[aria-label="状态"]').click();await detail.locator('[data-option="已完成"]:visible').click();await detail.waitFor({state:'detached'});
    await first.locator('.pjs-first i').getByText('2 / 3').waitFor();
    assert.match(await first.locator('.pjs-second').innerText(),/项目示例任务3/);
    assert.equal(await head('示例项目甲').getAttribute('aria-expanded'),'true');
    for(const width of [1024,860,390]){await page.setViewportSize({width,height:900});
      await page.locator(width<700?'.pjs-cards':'.pjs, .pjs-cards').first().waitFor();await noOverflow(page,'.pjs, .pjs-cards','项目页宽 '+width);}
    await page.setViewportSize({width:1600,height:1000});
  });

  await scenario('work-management-weekly',async()=>{
    // 模型用假的（见 tests/test_work_management_ui.py）：一件任务写一句。
    const today=new Date(day(0)).getUTCDay()||7,monday=day(1-today),sunday=day(7-today);
    // 周一打开默认看上周，这一段按默认打开的那周算
    const base=(index,title,stage,due)=>({id:'wm-week-'+index,title,stage,due,priority:'重要不紧急',tags:[],note:'',owner_id:member,subs:[],board_order:95+index});
    const from=today===1?day(-7):monday,to=today===1?day(-1):sunday;
    await put(page,{known:[],tasks:[base(1,'周报示例甲','已完成',from),base(2,'周报示例乙','待执行',today===1?day(-1):day(0)),base(3,'周报示例丙','待执行',day(today===1?0:8-today))]});
    await page.reload();await openTeamWork(page,'周报');
    // 定时默认关；打开后写出星期和时间，关掉后恢复。
    const more=page.locator('.wk').getByRole('button',{name:'更多',exact:true});
    await more.click();const timer=page.locator('.wk-timer:not([inert])'),auto=timer.getByRole('switch',{name:'每周自动写'});
    assert.equal(await auto.getAttribute('aria-checked'),'false');await auto.click();await timer.locator('[role=switch][aria-checked=true]').waitFor();
    const choose=async(label,option,shown)=>{
      await timer.locator(`summary[aria-label="${label}"]`).click();
      const stored=page.waitForResponse(res=>res.url().includes('/schedule')&&res.request().method()!=='GET');
      await timer.locator(`[data-option="${option}"]`).click();assert.equal((await stored).status(),200);
      // 现在选完一项整个面板会跟着收起，所以重新点开看
      await page.keyboard.press('Escape');await timer.waitFor({state:'detached'});await more.click();
      await timer.locator(`summary[aria-label="${label}"]`).getByText(shown).waitFor();
    };
    await choose('星期几写','7','周日');await choose('几点写','23:30','23:30');await page.keyboard.press('Escape');await timer.waitFor({state:'detached'});
    if(today!==1)await page.locator('.wk-tell').filter({hasText:'23:30 自动写，也可以现在写'}).waitFor();
    await page.reload();await openTeamWork(page,'周报');await more.click();
    await timer.locator('[role=switch][aria-checked=true]').waitFor();assert.match(await timer.innerText(),/周日[\s\S]*23:30/);
    await auto.click();await timer.locator('[role=switch][aria-checked=false]').waitFor();await page.keyboard.press('Escape');await timer.waitFor({state:'detached'});
    let writes=0;page.on('request',request=>{if(request.method()==='POST'&&/workmanagement\/reports\/.*write/.test(request.url()))writes+=1;});
    await page.getByRole('button',{name:'让 AI 现在写'}).click();await page.getByText('AI 正在写').waitFor();
    await page.getByRole('heading',{name:'示例部周报'}).waitFor();assert.equal(writes,1,'让 AI 写只发一次');
    const row=text=>page.locator('.wk-line').filter({hasText:text}),tasks=await read(),due=tasks.filter(task=>task.due>=from&&task.due<=to);
    assert.match(await page.locator('.wk-card').filter({has:page.getByRole('heading',{name:/到期/})}).locator('h4 em').innerText(),
      new RegExp('^'+due.filter(task=>task.stage==='已完成').length+' / '+due.length+' 件完成'));
    assert.ok((await page.locator('.wk-line em').allTextContents()).every(Boolean));
    // 键盘选中一句：右侧任务描边、连线对得上；改窗口后仍对得上。
    const aligned=()=>page.waitForFunction(()=>{const box=document.querySelector('.wk').getBoundingClientRect(),dot=document.querySelector('.wk-link circle:last-child');
      return dot&&[...document.querySelectorAll('.wk-task[data-linked]')].some(item=>{const rect=item.getBoundingClientRect();return Math.abs(rect.left-box.left-dot.cx.baseVal.value)<=1&&Math.abs(rect.top+rect.height/2-box.top-dot.cy.baseVal.value)<=1;});});
    await row('周报示例乙').focus();await page.keyboard.press('Enter');
    await page.locator('.wk-task[data-linked]').filter({hasText:'周报示例乙'}).waitFor();await aligned();
    await page.setViewportSize({width:1500,height:950});await aligned();
    // 补一句原因；自己改一句；让 AI 改一句，可以撤销。
    const box=page.getByLabel('输入消息',{exact:true}),tell=async words=>{await box.fill(words);await box.press('Enter');};
    await row('周报示例乙').getByRole('button',{name:'补一句原因'}).click();await page.locator('.composer__hint').getByText('因为什么，写一句就行',{exact:true}).waitFor();await tell('等示例回复');
    await row('等示例回复。').waitFor();assert.equal(await row('周报示例乙').getByRole('button',{name:'补一句原因'}).count(),0);
    await page.keyboard.press('Escape');
    await row('周报示例丙').click();const area=page.getByRole('textbox',{name:/^修改「/});await area.fill('周报示例丙由我来写。');await area.press('Enter');await row('由我来写').waitFor();
    await page.keyboard.press('Escape');await page.locator('.wk-line[data-on]').waitFor({state:'detached'});
    await row('周报示例甲').click();await row('周报示例甲').getByRole('button',{name:'让 AI 改'}).click();await tell('写短一点');
    await row('改过：周报示例甲').waitFor();await page.getByText('这一句改好了').first().waitFor();
    await page.getByRole('button',{name:'撤销',exact:true}).last().click();await row('改过：周报示例甲').waitFor({state:'detached'});
    // 改整份：人写的句子不动。连不上模型时说明原因，内容还在。
    await page.locator('.composer__hint').getByText('让 AI 改这份周报，或问一句',{exact:true}).waitFor();
    await tell('写短一点');await row('改过：周报示例甲').waitFor();assert.equal(await row('周报示例丙由我来写。').count(),1);assert.equal(await row('改过：周报示例丙').count(),0);
    await page.locator('.composer__hint').getByText('让 AI 改这份周报，或问一句',{exact:true}).waitFor();
    await tell('模拟断开');await page.locator('.wk-bad').filter({hasText:'没有连上模型'}).waitFor();await row('改过：周报示例甲').waitFor();
    await context.grantPermissions(['clipboard-read','clipboard-write']);await page.getByRole('button',{name:'复制',exact:true}).click();await page.getByText('已复制').first().waitFor();
    const copied=await page.evaluate(()=>navigator.clipboard.readText());assert.match(copied,/^示例部周报 [\d-]+ 至 [\d-]+\s+本周进展/);
    assert.ok(copied.includes('周报示例丙由我来写。')&&!/补一句原因|让 AI 改|wm-week/.test(copied),copied);
    for(const width of [1440,1024,390]){await page.setViewportSize({width,height:900});await page.locator('.wk-card').first().waitFor();await noOverflow(page,'.wk, .wk-card','周报宽 '+width);}
    // 手机上页面比屏幕长时要能往下滑，不能被外层裁掉
    await page.setViewportSize({width:390,height:480});await page.mouse.move(195,200);await page.mouse.wheel(0,200);
    await page.waitForFunction(()=>document.querySelector('.workspace-layout--workbench').scrollTop>0);
    await page.setViewportSize({width:1600,height:1000});
    // 定稿后只读，重新编辑才能改。
    await page.getByRole('button',{name:'定稿',exact:true}).click();const still=page.getByRole('button',{name:'仍然定稿'}),done=page.locator('.wk-state').filter({hasText:'已定稿'});
    await still.or(done).first().waitFor();if(await still.count())await still.click();
    await done.waitFor();await row('周报示例丙').click();assert.equal(await page.locator('.wk-tools,.wk-reason,.wk [role=textbox]').count(),0);
    await page.getByRole('button',{name:'重新编辑'}).click();await page.locator('.wk-state').filter({hasText:'草稿'}).waitFor();
    // 手机上能在几页之间换。
    await page.setViewportSize({width:390,height:844});
    await page.locator('.page-tabs').getByRole('button',{name:'概览',exact:true}).click();await page.locator('.wo-lead').waitFor();
    await page.locator('.page-tabs').getByRole('button',{name:'周报',exact:true}).click();await page.getByRole('heading',{name:'示例部周报'}).waitFor();
    await page.setViewportSize({width:1600,height:1000});
    const own=(await read()).filter(task=>task.id.startsWith('wm-week-'));await put(page,{known:own.map(({id,revision})=>({id,revision})),tasks:[]});
  });

  await scenario('work-management-board-calendar-local-edit',async()=>{
    const monthPrefix=day(0).slice(0,8);
    // 示例任务的标签换成项目：看板、筛选和日历都按项目。
    let state=await call(page,STATE);
    for(const name of [...new Set(state.tasks.map(task=>task.tags[0]).filter(Boolean)),'验收项目'])
      if(!state.projects.some(project=>project.name===name))state=await call(page,'/api/workbenches/workmanagement/projects','POST',{name,start:monthPrefix+'01',end:monthPrefix+'28'});
    await put(page,{known:state.tasks.map(({id,revision})=>({id,revision})),tasks:state.tasks.map(task=>({...task,subs:task.subs.map(sub=>({...sub,files:[]})),submission:null,return_reason:'',project_id:state.projects.find(project=>project.name===task.tags[0])?.id??task.project_id}))});
    const acceptance=state.projects.find(project=>project.name==='验收项目').id;
    await page.reload();await openTeamWork();
    // 二级导航只列做好的页面；团队工作在「待办」里，「应用」里不再放一张。
    const tabs=page.locator('.page-tabs button');
    assert.deepEqual(await tabs.allTextContents(),['概览','项目','待办','周报']);assert.equal(await tabs.nth(2).getAttribute('aria-current'),'page');
    await page.locator('.sidebar [data-nav="apps"]').click();await page.locator('.app-main').getByText('应用',{exact:true}).first().waitFor();
    assert.equal(await page.locator('.app-main').getByText('团队工作',{exact:true}).count(),0);await openTeamWork();
    await page.locator('.wm-card').first().waitFor();
    await page.locator('.wm-card').first().dragTo(page.locator('.wm-column').nth(1).locator('h3'));
    await page.locator('.wm-column').nth(1).locator('.wm-card').first().waitFor();
    // 底部输入框安排一件：没认准人时不保存。
    let writes=0;const count=request=>{if(request.method()==='PUT'&&request.url().endsWith(STATE))writes+=1;};page.on('request',count);
    const arrange=await say(page,'让人做一下验收工作',{title:'验收工作',due:monthPrefix+'25',priority:'紧急不重要'});
    await arrange.getByRole('button',{name:'先选交给谁',exact:true}).click({force:true});
    await page.getByText('先选交给谁').last().waitFor();assert.equal(writes,0);
    await arrange.getByRole('group',{name:'交给谁'}).getByRole('button',{name:'成员示例',exact:true}).click();
    await arrange.locator('summary[aria-label="归到哪个项目"]').click();await arrange.locator('[data-option]:visible').filter({hasText:'验收项目'}).click();
    await arrange.getByRole('button',{name:'安排给成员示例',exact:true}).click();await arrange.waitFor({state:'detached'});await landed(page);
    assert.equal(writes,1,'只安排一次');page.off('request',count);
    assert.deepEqual((await read()).filter(task=>task.title==='验收工作').map(task=>[task.owner_name,task.project_id,task.due,task.priority,task.stage]),
      [['成员示例',acceptance,monthPrefix+'25','紧急不重要','待执行']]);
    const card=title=>page.locator('.wm-board .wm-card').filter({hasText:title});
    await card('验收工作').waitFor();
    // 打开详情不挤看板，也没有侧栏。
    const boardBefore=await page.locator('.wm-board').boundingBox(),dialog=page.locator('dialog.wd');
    await card('验收工作').click();await dialog.waitFor();
    assert.equal((await page.locator('.wm-board').boundingBox()).width,boardBefore.width);
    assert.equal(await page.locator('.app-shell.has-side-panel').count(),0);
    await dialog.getByRole('button',{name:'关闭'}).click();await dialog.waitFor({state:'detached'});
    const filter=page.locator('.wt-filter'),filters=page.locator('[role=dialog][aria-label="筛选"]:not([inert])');
    await filter.click();await filters.getByRole('button',{name:/^项目/}).click();
    await filters.getByRole('button',{name:'验收项目',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('.wm-board .wm-card').length===1);
    await page.keyboard.press('Escape');await filters.waitFor({state:'detached'});
    assert.equal(await filter.getAttribute('aria-label'),'筛选，已选 1 项');
    const views=page.getByRole('group',{name:'查看方式'});
    await views.getByRole('button',{name:'日历',exact:true}).click();
    await page.locator('.wmc-edge').first().waitFor();
    assert.deepEqual(await page.locator('.wmc-cell:has(.wmc-edge)').evaluateAll(cells=>cells.map(cell=>cell.dataset.date)),[monthPrefix+'01',monthPrefix+'28']);
    assert.deepEqual(await page.locator('.wmc-event').evaluateAll(items=>items.map(item=>[item.closest('.wmc-cell').dataset.date,item.textContent])),[[monthPrefix+'25','验收工作']]);
    await page.locator('.wt-undated').click();await page.getByRole('complementary',{name:'没定日期'}).waitFor();
    // 记住看的是日历；换回看板，刷新后任务还在。
    await page.reload();await openTeamWork();await page.locator('.wmc-grid').waitFor();
    await views.getByRole('button',{name:'看板',exact:true}).click();
    await page.reload();await openTeamWork();await card('验收工作').waitFor();

    // 换列：五种来源各拖一次（含空列和滚动过的长列），等服务端保存后刷新核对。
    const column=stage=>page.locator('[data-stage="'+stage+'"]');
    const saved=()=>page.waitForResponse(res=>res.url().endsWith('/workmanagement/state')&&res.request().method()==='PUT');
    // 卡片还在挪动时按下去会落空，等看板静止再拖。
    const calm=()=>page.waitForFunction(()=>!document.querySelector('.drag-card')&&!document.querySelector('.wm-board').getAnimations({subtree:true}).some(item=>item.playState==='running'));
    const drop=async(title,stage)=>{await calm();const response=saved();await card(title).dragTo(column(stage).locator('h3'));return (await response).status();};
    const settle=async()=>{await page.reload();await openTeamWork();await page.locator('.wm-board .wm-card').first().waitFor();};
    for(const stage of ['处理中','待跟进','待验收','已完成','待执行']) {
      assert.equal(await drop('验收工作',stage),200);
      await settle();
      assert.equal(await column(stage).locator('.wm-card').first().locator('.wm-card-name').textContent(),'验收工作','拖到'+stage+'后刷新仍在最上面');
    }
    await page.setViewportSize({width:1600,height:420});
    const list=column('待执行').locator('.wm-column-list');
    assert.ok(await list.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>0;}),'长列须能滚动');
    const mover=await column('处理中').locator('.wm-card-name').first().textContent();
    assert.equal(await drop(mover,'待执行'),200);
    assert.equal(await list.evaluate(el=>el.scrollTop),0,'放进滚动过的长列后回到顶部');
    await page.setViewportSize({width:1600,height:1000});
    // 列内换顺序
    const names=()=>column('待执行').locator('.wm-card-name').allTextContents();
    const before=await names(),third=await column('待执行').locator('.wm-card').nth(2).boundingBox();
    await calm();
    const reorder=saved();
    await column('待执行').locator('.wm-card').first().dragTo(column('待执行').locator('.wm-card').nth(2),{targetPosition:{x:40,y:third.height-6}});
    assert.equal((await reorder).status(),200);
    const after=await names();
    assert.deepEqual([...after].sort(),[...before].sort());assert.notEqual(after[0],before[0]);
    await settle();
    assert.deepEqual(await names(),after,'列内顺序刷新后保留');
    // 撤销；待验收卡片的退回和通过
    assert.equal(await drop('验收工作','待验收'),200);
    let response=saved();
    await page.getByRole('button',{name:'撤销',exact:true}).last().click();
    assert.equal((await response).status(),200,'撤销须能保存');
    await column('待执行').locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
    for(const [label,stage] of [['退回','处理中'],['通过','已完成']]) {
      assert.equal(await drop('验收工作','待验收'),200);
      await card('验收工作').hover();response=saved();
      await card('验收工作').getByRole('button',{name:label+'：验收工作'}).click();
      assert.equal((await response).status(),200);
      await column(stage).locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
      assert.equal(await page.locator('dialog[open]').count()+await page.getByRole('alertdialog').count(),0,'自己放进待验收的，退回不用写原因');
    }
    // 另一窗口先改过：拒绝本次拖动，提示并刷新成最新内容。
    const other=await context.newPage();
    await other.goto(origin);await openTeamWork(other);
    await other.locator('.wm-card').filter({hasText:'验收工作'}).dragTo(other.locator('[data-stage="待跟进"] h3'));
    await other.getByText('已移到「待跟进」').first().waitFor();await other.close();
    assert.equal(await drop('验收工作','待执行'),409);
    await page.getByText('刚有人改过这件，已经换成最新的，再改一次').first().waitFor();
    await column('待跟进').locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
    // 待跟进原因写在详情里；卡片上放不下时省略，全文在提示里。
    await card('验收工作').click();await dialog.waitFor();
    const reason='等供应商确认样品规格后再安排下一次评审';
    const why=dialog.getByRole('textbox',{name:'待跟进原因'});await why.fill(reason);
    response=saved();await why.press('Enter');assert.equal((await response).status(),200);
    await dialog.getByRole('button',{name:'关闭'}).click();await dialog.waitFor({state:'detached'});
    const tag=card('验收工作').locator('.wm-card-top em');
    assert.equal(await tag.textContent(),reason);assert.equal(await tag.getAttribute('title'),reason);
    assert.equal(await card('验收工作').evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    assert.equal(await page.locator('.wm').evaluate(el=>el.scrollHeight>el.clientHeight+1),false,'看板页面本身不滚动，各列自己滚');
    // 高层：全公司都看得到。别人的任务拖动改不了，在详情里改要写原因。
    const guest=await newContext({viewport:{width:1600,height:1000}}),viewer=await enter(guest,'wm-viewer');await openTeamWork(viewer);
    await viewer.locator('.wm-card').first().waitFor();
    assert.equal(await viewer.locator('.wm-card').count(),await page.locator('.wm-card').count());
    let changes=0;viewer.on('request',request=>{if(request.method()==='PUT')changes+=1;});
    const first=viewer.locator('[data-stage="待执行"] .wm-card').first(),others=viewer.locator('dialog.wd');
    await first.dragTo(viewer.locator('[data-stage="处理中"] h3'));
    assert.equal(changes,0,'高层拖动不改别人的状态');
    await first.click();await others.waitFor();
    assert.equal(await others.locator('summary[aria-label="负责人"]').getAttribute('aria-disabled'),'false');
    const edit=others.getByLabel('为什么改');assert.equal(await edit.count(),0,'没改内容时不问原因');
    const wants=others.getByRole('textbox',{name:'要求',exact:true});await wants.fill('高层补充的要求');await wants.press('Tab');await edit.waitFor();
    assert.equal(await others.getByRole('button',{name:'保存',exact:true}).isDisabled(),true,'不写原因不能保存');
    await edit.press('Enter');assert.equal(changes,0);
    
    // 自动聚焦的框要重新点一下，测试浏览器里中文才打得进去
    await edit.evaluate(node=>node.blur());await edit.click();await edit.fill('客户提前交货');assert.equal(await edit.inputValue(),'客户提前交货');await others.getByRole('button',{name:'保存',exact:true}).click();
    await others.getByText(/高层示例改了.*要求.*客户提前交货/).waitFor();assert.equal(changes,1);
    await others.getByRole('button',{name:'关闭'}).click();await others.waitFor({state:'detached'});
    await openTeamWork(viewer,'项目');await viewer.locator('.pjs-item').first().waitFor();
    assert.equal(await viewer.locator('.pjs-more').count(),0,'别人的项目不能改');
    await guest.close();
  });

  await scenario('work-management-levels',async()=>{
    // 管理员是示例部的中层，编辑示例是一线：一线只看得到自己的，能提交验收，不能通过、退回、跳过验收，也不能指派。
    const name=me.display_name;
    const guest=await newContext({viewport:{width:1600,height:1000}}),editor=await enter(guest,'wm-editor');await openTeamWork(editor);
    await editor.locator('.wm-board').waitFor();assert.equal(await editor.locator('.wm-card').count(),0,'一线看不到别人的任务');
    const editorId=(await call(editor,'/api/me')).id,detail=editor.locator('dialog.wd');
    const arrange=await say(editor,'安排一件待审示例',{title:'待审示例',owner_id:editorId});
    await arrange.locator('summary[aria-label="负责人"]').click();await arrange.locator('[data-option]:visible').first().waitFor();
    assert.deepEqual((await arrange.locator('[data-option]:visible').allTextContents()).filter(text=>text!=='AI').map(text=>text.startsWith('我（编辑示例）')),[true],'一线只能安排给自己');
    await editor.keyboard.press('Escape');
    await arrange.locator('summary[aria-label="更多选项"]').click();await arrange.locator('[data-option="all"]:visible').click();
    await detail.waitFor();
    assert.equal(await detail.locator('summary[aria-label="负责人"]').count(),0,'一线新建的就是自己的');
    await detail.getByRole('button',{name:'随时'}).click();
    const calendar=editor.locator('.wm-cal:visible, .wm-cal-days:visible').first(),later=day(3);await calendar.waitFor();
    if(later.slice(0,7)!==day(0).slice(0,7))await editor.getByRole('button',{name:'下个月'}).click();
    await editor.locator(`[data-day="${later}"]:visible`).click();
    await detail.locator('summary[aria-label="更多"]').click();await detail.locator('[data-option="step"]:visible').click();
    const step=detail.getByRole('textbox',{name:'步骤'}).first();await step.fill('出初稿');await step.press('Enter');
    await detail.getByRole('checkbox',{name:'出初稿，做完了'}).waitFor();
    let writes=0;editor.on('request',request=>{if(request.method()==='PUT'&&request.url().endsWith(STATE))writes+=1;});
    await detail.getByRole('button',{name:'安排',exact:true}).click();await detail.waitFor({state:'detached'});assert.equal(writes,1,'只建一次');
    const column=stage=>editor.locator('[data-stage="'+stage+'"]'),card=editor.locator('.wm-board .wm-card').filter({hasText:'待审示例'});
    const inside=stage=>column(stage).locator('.wm-card').filter({hasText:'待审示例'});
    await card.waitFor();writes=0;
    await card.dragTo(column('已完成').locator('h3'));await editor.getByText('先移到「待验收」，由'+name+'通过后才算完成').first().waitFor();
    assert.equal(writes,0);
    await card.dragTo(column('待验收').locator('h3'));await detail.getByText('提交验收',{exact:true}).waitFor();
    await detail.getByRole('button',{name:'关闭'}).click();await detail.waitFor({state:'detached'});await inside('待执行').waitFor();assert.equal(writes,0,'没提交就不保存，卡片还在原来的列');
    const submit=async()=>{await card.dragTo(column('待验收').locator('h3'));await detail.getByRole('button',{name:'提交给'+name,exact:true}).click();await detail.waitFor({state:'detached'});await inside('待验收').waitFor();};
    await submit();await editor.getByText('已提交，等'+name+'验收').first().waitFor();assert.equal(writes,1,'提交一次只保存一次');
    assert.equal(await editor.getByRole('button',{name:'撤销',exact:true}).count(),0,'提交后不给直接撤销');
    await card.dragTo(column('已完成').locator('h3'));await editor.getByText('已提交验收，等'+name+'通过或退回').first().waitFor();assert.equal(writes,1);
    assert.equal(await card.locator('.wm-review button').allTextContents().then(names=>names.join()),'撤回，再改改');
    // 自己拖回来就是撤回。
    await card.dragTo(column('处理中').locator('h3'));await inside('处理中').waitFor();await editor.getByText('已撤回，回到「处理中」').first().waitFor();assert.equal(writes,2);
    // 进展：写一句回车就存好；步骤点一下变成做完。卡片底部显示最近做的一条。
    await card.click();await detail.waitFor();
    const log=detail.getByLabel('写一句进展');await log.fill('核对了第一批数据');await log.press('Enter');await detail.locator('.wd-logs li').filter({hasText:'核对了第一批数据'}).waitFor();
    await detail.getByRole('checkbox',{name:'出初稿，做完了'}).click();await detail.locator('.wd-step[data-done]').waitFor();
    await detail.locator('.wd-foot input[type=file]').setInputFiles({name:'数据.csv',mimeType:'text/csv',buffer:Buffer.from('a,b')});
    await detail.locator('.wd-log span[data-on]').waitFor();
    await log.fill('补了数据表');await detail.getByRole('button',{name:'记下',exact:true}).click();await detail.locator('.wd-logs .wm-files').getByText('数据.csv').waitFor();
    await detail.getByRole('button',{name:'关闭'}).click();await detail.waitFor({state:'detached'});
    assert.match(await card.locator('.wm-card-foot').innerText(),/补了数据表/);assert.equal(writes,5,'三次改动各保存一次');writes=0;
    await submit();await card.hover();await card.getByRole('button',{name:'撤回，再改改：待审示例'}).click();await inside('处理中').waitFor();assert.equal(writes,2);
    await card.click();await detail.waitFor();await detail.locator('summary[aria-label="状态"]').click();await detail.locator('[data-option="待验收"]:visible').click();
    await detail.getByRole('textbox',{name:'完成情况'}).fill('都核对完了 https://example.com/result');
    await detail.locator('.wd-foot input[type=file]').setInputFiles({name:'结果.csv',mimeType:'text/csv',buffer:Buffer.from('a')});await detail.locator('.wd-body .wm-files').getByText('结果.csv').waitFor();
    await detail.getByRole('button',{name:'提交给'+name,exact:true}).click();await detail.waitFor({state:'detached'});await inside('待验收').waitFor();assert.equal(writes,3);
    await card.click();await detail.waitFor();
    await detail.locator('a[href="https://example.com/result"]').waitFor();await detail.locator('.wm-files a').filter({hasText:'结果.csv'}).waitFor();
    assert.equal(await detail.getByLabel('写一句进展').count(),0,'待验收时不能再记进展');
    assert.equal(await detail.locator('[data-option="delete"]').count(),0,'待验收时自己不能删');
    assert.equal(await detail.locator('[data-option="已完成"]').count(),0,'自己不能通过');
    assert.equal(await detail.getByRole('button',{name:'通过',exact:true}).count(),0);
    await detail.getByRole('button',{name:'关闭'}).click();await detail.waitFor({state:'detached'});
    // 通知设置只在系统管理员的「用户和权限」里。
    await editor.locator('.profile-trigger').click();await editor.getByRole('menuitem',{name:/^设置/}).click();
    const own=editor.getByRole('dialog',{name:'设置',exact:true});await own.waitFor();
    assert.equal(await own.getByRole('button',{name:'用户和权限'}).count(),0);
    // 从通知卡片进来：直接打开那件任务；看不到的说明原因。
    const id=(await read(editor))[0].id;
    await editor.goto(origin+'?go=team-work&task='+id);await detail.waitFor();assert.equal(await detail.getByRole('textbox',{name:'任务名'}).innerText(),'待审示例');
    await editor.goto(origin+'?go=team-work&task=gone');await editor.getByText('这件任务已经删除，或者不在你能看到的范围里').first().waitFor();await editor.goto(origin);
    // 「等你验收」只给上一级。
    const overview=async target=>{await target.reload();await openTeamWork(target,'概览');await target.locator('.wo-lead').waitFor();
      return target.getByRole('region',{name:'待办',exact:true});};
    const theirs=await overview(editor);assert.equal(await theirs.locator('.wo-row').count(),0);assert.equal(await editor.getByText('等你验收').count(),0);
    const mine=await overview(page);
    const due=(await read()).filter(task=>task.stage!=='已完成'&&(task.stage==='待验收'||task.due&&task.due<=day(0))).length;
    assert.match(await mine.locator('h3').innerText(),new RegExp('要你处理 '+due+' 件'));
    assert.ok((await page.locator('.wo-numbers').innerText()).includes('等你验收'));
    // 中层退回，再指派给别人：一线仍看得到自己新建的，负责人换成新的。
    await openTeamWork();const chosen=page.locator('.wm-board .wm-card').filter({hasText:'待审示例'});await chosen.click();const panel=page.locator('dialog.wd');await panel.waitFor();
    assert.equal(await panel.locator('summary[aria-label="负责人"]:not([aria-disabled="true"])').count(),0,'待验收时不能指派');
    await panel.getByRole('button',{name:'关闭'}).click();await panel.waitFor({state:'detached'});
    await chosen.hover();await chosen.getByRole('button',{name:'退回：待审示例'}).click();await panel.waitFor();
    const back=panel.getByRole('button',{name:'退回给编辑示例',exact:true});assert.equal(await back.isDisabled(),true,'退回要写原因');
    await panel.getByRole('textbox',{name:'要改哪里'}).fill('第二批还没核对');await back.click();await panel.waitFor({state:'detached'});
    await editor.reload();await openTeamWork(editor);await card.getByText('已退回').waitFor();await card.click();await detail.getByText('第二批还没核对').waitFor();
    assert.deepEqual(await detail.locator('.wd-body h3').evaluateAll(heads=>heads.map(head=>head.firstChild.textContent)),['退回原因','上次提交','要求','步骤','进展']);
    await detail.getByRole('button',{name:'重新提交',exact:true}).waitFor();await detail.getByRole('button',{name:'关闭'}).click();
    await page.locator('[data-stage="处理中"] .wm-card').filter({hasText:'待审示例'}).click();await panel.waitFor();await panel.locator('summary[aria-label="负责人"]').click();
    await panel.locator('[data-option]:visible').filter({hasText:'成员示例'}).click();await page.getByText('已交给成员示例').first().waitFor();
    await panel.getByRole('button',{name:'关闭'}).click();await panel.waitFor({state:'detached'});
    assert.deepEqual((await read(editor)).map(task=>[task.title,task.owner_name]),[['待审示例','成员示例']]);
    // 用户和权限：层级、说明、管理范围；改完马上按新层级算。
    await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^设置/}).click();
    const settings=page.getByRole('dialog',{name:'设置',exact:true});await settings.waitFor();
    await settings.getByRole('button',{name:'用户和权限'}).click();
    // 通知设置：没有配置企业微信时不能改。
    await settings.getByRole('button',{name:'团队工作通知'}).click();const bell=page.getByRole('dialog',{name:'团队工作通知'});await bell.getByText('尚未接入企业微信，目前不会发送。').waitFor();
    assert.equal(await bell.getByRole('switch').count(),5);assert.equal(await bell.getByRole('switch',{disabled:false}).count(),0);
    await bell.getByRole('button',{name:'关闭',exact:true}).last().click();await bell.waitFor({state:'detached'});
    await settings.locator('.pe-person').filter({hasText:'编辑示例'}).click();
    const row=settings.locator('.pe-level').filter({hasText:'团队工作'});
    await row.getByRole('button',{name:'查看团队工作各级权限'}).click();const help=page.getByRole('dialog',{name:'团队工作各级权限'});await help.waitFor();
    await help.getByRole('button',{name:'关闭',exact:true}).last().click();await help.waitFor({state:'detached'});
    await row.getByLabel('团队工作的级别').getByText('中层',{exact:true}).click();
    // 范围默认按通讯录识别，手动选了再点「按通讯录」改回来。
    const range=page.getByRole('dialog',{name:'编辑示例的管理范围'}),adjust=row.getByRole('button',{name:'调整范围'});
    await adjust.click();await range.waitFor();
    const source=range.locator('[aria-label="范围来源"] button'),team=range.locator('.pe-range button[aria-pressed]').first();
    assert.equal(await source.getAttribute('aria-pressed'),'true');
    await team.click();assert.equal(await team.getAttribute('aria-pressed'),'true');assert.equal(await source.getAttribute('aria-pressed'),'false');
    await source.click();assert.equal(await team.getAttribute('aria-pressed'),'false');
    const picked=range.locator('[aria-label="组员"] button').filter({hasText:'成员示例'});
    await picked.click();await range.getByRole('button',{name:'完成',exact:true}).click();await range.waitFor({state:'detached'});
    await row.getByText(/1 位组员/).waitFor();
    const kept=page.waitForResponse(res=>res.url().endsWith('/api/users/'+editorId)&&res.request().method()==='PATCH');
    await settings.locator('.pe-detail > footer').getByRole('button',{name:'保存',exact:true}).click();
    // 保存前先列出改了什么；层级没变、只改管哪些人时也要写出来。
    const confirm=page.getByRole('dialog',{name:'编辑示例',exact:true}),change=confirm.locator('.pe-changes > div').filter({hasText:'团队工作'}).first();
    await change.getByText('一线 → 中层').waitFor();
    await confirm.getByRole('button',{name:'确定',exact:true}).click();assert.equal((await kept).status(),200);await confirm.waitFor({state:'detached'});
    assert.equal((await call(page,'/api/users')).find(user=>user.display_name==='编辑示例').scope_levels.workmanagement,3);
    const access=await call(page,STATE.replace('/state','/access'));assert.equal(access.people[editorId].members.length,1);
    await adjust.click();await range.waitFor();await picked.click();await range.getByRole('button',{name:'完成',exact:true}).click();
    await settings.locator('.pe-detail > footer').getByRole('button',{name:'保存',exact:true}).click();
    await change.getByText('调整',{exact:true}).waitFor();assert.ok((await change.locator('small').innerText()).trim());
    await confirm.getByRole('button',{name:'取消',exact:true}).click();await confirm.waitFor({state:'detached'});
    await guest.close();
  });

  await scenario('work-management-beijing-day-utc',async()=>{
    // UTC 2026-12-26 16:30 是北京时间 2026-12-27 00:30：浏览器 UTC 日期比北京业务日早一天。
    const utcContext=await newContext({viewport:{width:1600,height:1000},timezoneId:'UTC'});
    try {
      const fixedAt=new Date('2026-12-26T16:30:00Z').valueOf();
      await utcContext.addInitScript(value=>{
        const RealDate=Date;
        const FixedDate=class extends RealDate{constructor(...args){super(...(args.length?args:[value]));}static now(){return value;}};
        Object.defineProperty(FixedDate,'name',{value:'Date'});
        window.Date=FixedDate;
      },fixedAt);
      const utcPage=await enter(utcContext,'wm-editor');
      await openTeamWork(utcPage);
      const editorId=(await call(utcPage,'/api/me')).id;
      const base={stage:'待执行',start:'2026-12-26',priority:'重要不紧急',tags:[],note:'',owner_id:editorId,project_id:null,board_order:0,unscheduled_order:null};
      await put(utcPage,{known:[],tasks:[
        {...base,id:'utc-bj-today',title:'跨日今日到期卡',due:'2026-12-27',board_order:91,subs:[{id:'utc-sub-today',title:'北京零点后的节点',done:true,due:'2026-12-27',files:[]}]},
        {...base,id:'utc-bj-yesterday',title:'跨日昨日到期卡',due:'2026-12-26',board_order:92,subs:[{id:'utc-sub-yesterday',title:'北京昨天的节点',done:true,due:'2026-12-26',files:[]}]},
      ]});
      await utcPage.reload();
      await openTeamWork(utcPage);
      const todayCard=utcPage.locator('.wm-board .wm-card').filter({hasText:'跨日今日到期卡'});
      const ydayCard=utcPage.locator('.wm-board .wm-card').filter({hasText:'跨日昨日到期卡'});
      await todayCard.waitFor();await ydayCard.waitFor();
      const clockInfo=await utcPage.evaluate(()=>({iso:new Date().toISOString(),bj:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'})}));
      assert.equal(clockInfo.iso.slice(0,10),'2026-12-26');assert.equal(clockInfo.bj,'2026-12-27');
      assert.equal(await todayCard.locator('.wm-card-foot time').textContent(),'今天');
      assert.equal(await ydayCard.locator('.wm-card-foot time').textContent(),'超 1 天');
      assert.equal(await todayCard.locator('.wm-card-foot .is-overdue').count(),0);
      assert.equal(await ydayCard.locator('.wm-card-foot .is-overdue').count(),1);
      await utcPage.locator('.wt-filter').click();
      const filters=utcPage.locator('[role=dialog][aria-label="筛选"]:not([inert])');
      await filters.getByRole('button',{name:/^只看/}).click();await filters.getByRole('button',{name:'超期',exact:true}).click();
      await todayCard.waitFor({state:'detached'});
      assert.equal(await ydayCard.count(),1);
    } finally {
      await utcContext.close();
    }
  });
  console.log(JSON.stringify(results));
} finally {if(browser)await browser.close();await server.close();}
