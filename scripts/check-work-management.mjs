import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';

const api=new URL(process.env.WM_TEST_API || '');
assert.equal(api.hostname,'127.0.0.1');
assert.ok(api.port && api.port!=='8000' && process.env.WM_TEST_PASSWORD);
const server=await createServer({configFile:false,logLevel:'silent',plugins:[react()],
  cacheDir:'.scratch/work-management-ui/vite-cache',
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false,proxy:{'/api':api.origin}}});
let browser;
const results=[];
async function scenario(name,fn){await fn();results.push({name,status:'passed'});}
try {
  await server.listen();
  browser=await chromium.launch();
  // 线上是 http 地址，浏览器在那里不给 randomUUID；测试用的 127.0.0.1 会给，要去掉才和线上一样。
  const newContext=async options=>{const made=await browser.newContext(options);
    await made.addInitScript(()=>{delete Crypto.prototype.randomUUID;Object.defineProperty(window,'isSecureContext',{value:false,configurable:true});});return made;};
  const context=await newContext({viewport:{width:1600,height:1000}});
  const page=await context.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('input[autocomplete=username]').fill('test-admin');
  await page.locator('input[autocomplete=current-password]').fill(process.env.WM_TEST_PASSWORD);
  await page.getByRole('button',{name:'登录',exact:true}).click();
  const nav=page.getByRole('navigation',{name:'主要导航'});
  const openTeamWork=async(target=page)=>{
    const menu=target.getByRole('navigation',{name:'主要导航'});
    await menu.getByRole('button',{name:'工作台',exact:true}).click();
    const enter=target.getByRole('article',{name:'团队工作'}).getByRole('button',{name:'进入'}),arrange=menu.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'工作安排'});
    await enter.or(arrange).first().waitFor();
    if(await enter.count())await enter.click();
    await arrange.click();await target.locator('.wm-tools').waitFor();
  };
  const signIn=async(target,username)=>{await target.goto(server.resolvedUrls.local[0]);await target.locator('input[autocomplete=username]').fill(username);
    await target.locator('input[autocomplete=current-password]').fill(process.env.WM_TEST_VIEWER_PASSWORD);await target.getByRole('button',{name:'登录',exact:true}).click();};
  await nav.waitFor();
  const member=await page.evaluate(async()=>(await (await fetch('/api/workbenches/workmanagement/state')).json()).people.find(person=>person.name==='成员示例').id);
  await scenario('work-management-home-and-overview',async()=>{
    // 数字按接口返回的任务另数一遍，不用页面自己的算法。
    const read=()=>page.evaluate(async()=>(await (await fetch('/api/workbenches/workmanagement/state')).json()).tasks);
    const day=shift=>new Date(Date.now()+8*3600e3+shift*864e5).toISOString().slice(0,10);
    await nav.getByRole('button',{name:'工作台',exact:true}).click();
    const home=page.getByRole('article',{name:'团队工作'});await home.locator('.wmh-trend .wmt svg').waitFor();
    const tasks=await read(),done=tasks.filter(task=>task.stage==='已完成').length,expected=tasks.filter(task=>task.due&&task.due<=day(0)).length;
    const open=tasks.filter(task=>task.stage!=='已完成'),todo=open.filter(task=>task.due&&task.due<=day(0)||task.stage==='待验收').length;
    const toMonday=(8-(new Date(day(0)).getUTCDay()||7)),monday=day(toMonday),sunday=day(toMonday+6),next=open.filter(task=>task.due>=monday&&task.due<=sunday).length;
    assert.match(await home.locator('.wmh-trend').innerText(),new RegExp(done+'\\s*/ '+tasks.length+' 件完成'));
    assert.match(await home.locator('.wmh-trend').innerText(),new RegExp('今天应完成 '+expected+' 件'));
    assert.match(await home.locator('.wmh-todo').innerText(),new RegExp('^今天要处理\\s*'+todo+'\\s*件'));
    assert.match(await home.locator('.wmh-week').innerText(),new RegExp('^下周到期\\s*'+next+'\\s*件'));
    // 首页点最急的一件：进概览并打开它的详情。
    if(todo){const title=await home.locator('.air-doc strong').getAttribute('title');await home.locator('.air-doc').click();
      const detail=page.getByRole('dialog');await detail.waitFor();assert.equal(await detail.getByLabel('任务名称').inputValue(),title);await page.keyboard.press('Escape');await detail.waitFor({state:'hidden'});}
    else await home.getByRole('button',{name:'进入'}).click();
    const panel=name=>page.getByRole('region',{name}).or(page.locator('.wmo-panel').filter({has:page.getByRole('heading',{name})})).first();
    await page.locator('.wmo-chart .wmt svg').waitFor();
    assert.match(await panel('团队进展').innerText(),new RegExp(done+'\\s*/ '+tasks.length+' 件完成\\s*按计划，今天下班前应完成 '+expected+' 件'));
    assert.match(await panel('今天要处理').innerText(),new RegExp('今天要处理\\s*'+todo+' 件'));
    assert.equal(await panel('今天要处理').locator('li').count(),Math.min(4,todo));
    assert.match(await panel('下周到期').innerText(),new RegExp('下周到期\\s*'+next+' 件'));
    await page.locator('.wmo-chart').getByRole('slider').focus();await page.keyboard.press('ArrowRight');
    await page.locator('.wmt-tip').filter({hasText:'按计划应完成'}).waitFor();
    // 「看日历」落在下周；不改记住的视图。
    await panel('下周到期').getByRole('button',{name:'看日历'}).click();
    await page.locator('[data-date="'+monday+'"]').first().waitFor();
    // 接口不通时报错，不显示 0；恢复后重试能读出来。
    await page.route('**/workmanagement/state',route=>route.abort());
    await page.reload();await nav.getByRole('button',{name:'工作台',exact:true}).click();
    await home.getByText('数据没有读出来').or(page.locator('.wm-state')).first().waitFor();
    assert.equal(await page.locator('.wmo-big,.wmh-lead').count(),0);
    await page.unroute('**/workmanagement/state');await page.getByRole('button',{name:'重试'}).first().click();
    await page.locator('.wmt svg, .wm-tools').first().waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.setViewportSize({width:1600,height:1000});
  });
  await scenario('work-management-projects',async()=>{
    const day=shift=>new Date(Date.now()+8*3600e3+shift*864e5).toISOString().slice(0,10);
    await openTeamWork();await nav.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'项目进度'}).click();
    await page.getByText('还没有项目').waitFor();
    // 没选结束日期时不能保存，提示写在格子下面；开始和结束在同一个日历里选。
    const pick=async(form,date)=>{
      const shown=form.locator('[data-day="'+date+'"]:visible'),month=await form.locator('.wm-cal-days [data-day]:visible').first().getAttribute('data-day');
      if(month.slice(0,7)!==date.slice(0,7))await form.getByRole('button',{name:date<month?'上个月':'下个月'}).click();
      await shown.click();
    };
    const add=async(name,start,end)=>{
      await page.getByRole('button',{name:'新建项目'}).first().click();const form=page.getByRole('dialog');
      await form.getByLabel('项目名称').fill(name);
      await form.getByRole('button',{name:'保存'}).click();await form.getByText('请选择结束日期。').waitFor();
      await form.locator('summary[aria-label="起止日期"]').click();await pick(form,end);
      await form.getByRole('button',{name:'开始日期',exact:true}).click();await pick(form,start);await page.keyboard.press('Escape');
      await form.getByRole('button',{name:'保存'}).click();await form.waitFor({state:'hidden'});
    };
    await add('示例项目甲',day(-3),day(6));await add('示例项目乙',day(-1),day(20));
    // 三件归到甲：一件已完成，两件没完成。
    await page.evaluate(async([early,later,member])=>{
      const url='/api/workbenches/workmanagement/state',state=await (await fetch(url)).json(),id=state.projects.find(item=>item.name==='示例项目甲').id;
      const base=index=>({id:'wm-project-'+index,title:'项目示例任务'+index,priority:'重要不紧急',project_id:id,tags:[],note:'',owner_id:member,subs:[],board_order:90+index});
      const reply=await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({known:[],tasks:[{...base(1),stage:'已完成',due:early},{...base(2),stage:'待跟进',follow_up:'等示例回复',due:early},{...base(3),stage:'待执行',due:later}]})});
      if(!reply.ok)throw new Error(await reply.text());
    },[day(-1),day(3),member]);
    await page.reload();await openTeamWork();
    // 从概览点项目：只展开它。
    await nav.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'概览'}).click();await page.locator('.wmo-chart .wmt svg').waitFor();
    await page.locator('.wmo-projects').getByRole('button').filter({hasText:'示例项目乙'}).click();
    const row=name=>page.getByRole('region',{name,exact:true});
    await row('示例项目乙').getByRole('button',{name:'收起 示例项目乙'}).waitFor();
    const first=row('示例项目甲');await first.getByRole('button',{name:'展开 示例项目甲'}).click();
    assert.equal(await first.locator('.wmp-progress').innerText(),'1/3');assert.match(await first.locator('.wmp-next').innerText(),/项目示例任务2[\s\S]*等示例回复/);
    assert.equal(await first.locator('.wmp-next .is-late').count(),1);assert.match(await first.locator('.wmp-done').innerText(),/已完成 1 项/);
    // 表头、项目行、任务行的今天竖线对齐。
    const lines=await page.locator('.wmp-now').evaluateAll(items=>items.filter(item=>item.getBoundingClientRect().height>0).map(item=>Math.round(item.getBoundingClientRect().x)));
    assert.ok(lines.length>=4&&Math.max(...lines)-Math.min(...lines)<=1,'今天竖线没有对齐：'+lines);
    const range=page.getByRole('group',{name:'时间范围'}),label=()=>range.locator('strong').innerText(),start=await label();
    await range.getByRole('button',{name:'往后 4 周'}).click();assert.notEqual(await label(),start);await range.getByRole('button',{name:'今天'}).click();assert.equal(await label(),start);
    // 做完下一步：进度加一，下一步换成更晚的一件，展开状态不变。
    await first.locator('.wmp-next button').click();const detail=page.getByRole('dialog');await detail.waitFor();
    assert.equal(await detail.getByLabel('任务名称').inputValue(),'项目示例任务2');await page.keyboard.press('Escape');await detail.waitFor({state:'hidden'});
    await page.evaluate(async()=>{const url='/api/workbenches/workmanagement/state',state=await (await fetch(url)).json(),task=state.tasks.find(item=>item.id==='wm-project-2');
      const reply=await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({known:[{id:task.id,revision:task.revision}],tasks:[{...task,owner_id:task.owner_user_id,stage:'已完成'}]})});if(!reply.ok)throw new Error(await reply.text());});
    await nav.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'工作安排'}).click();await page.locator('.wm-tools').waitFor();
    await nav.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'项目进度'}).click();
    await first.locator('.wmp-progress').getByText('2/3').waitFor();assert.match(await first.locator('.wmp-next').innerText(),/项目示例任务3/);
    for(const width of [1024,860,390]){await page.setViewportSize({width,height:900});await page.waitForTimeout(150);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth||[...document.querySelectorAll('.wmp,.wmp-table')].some(item=>item.scrollWidth>item.clientWidth+1)),false,'宽 '+width+' 有横向滚动');}
    await page.setViewportSize({width:1600,height:1000});
  });
  await scenario('work-management-weekly',async()=>{
    // 模型用假的（见 tests/test_work_management_ui.py）：一件任务写一句。
    const url='/api/workbenches/workmanagement/state',day=shift=>new Date(Date.now()+8*3600e3+shift*864e5).toISOString().slice(0,10);
    const today=new Date(day(0)).getUTCDay()||7,monday=day(1-today),sunday=day(7-today);
    const put=body=>page.evaluate(async([target,data])=>{const reply=await fetch(target,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});if(!reply.ok)throw new Error(await reply.text());},[url,body]);
    const read=()=>page.evaluate(async target=>(await (await fetch(target)).json()).tasks,url);
    const base=(index,title,stage,due)=>({id:'wm-week-'+index,title,stage,due,priority:'重要不紧急',tags:[],note:'',owner_id:member,subs:[],board_order:95+index});
    await put({known:[],tasks:[base(1,'周报示例甲','已完成',monday),base(2,'周报示例乙','待执行',day(0)),base(3,'周报示例丙','待执行',day(8-today))]});
    await page.reload();await openTeamWork();
    await nav.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'每周总结'}).click();
    // 定时默认关；打开后入口写出星期和时间，关掉后恢复。
    await page.getByRole('button',{name:'定时',exact:true}).click();const timer=page.getByRole('dialog',{name:'定时写周报'}),auto=timer.getByRole('switch',{name:'每周自动写'});
    assert.equal(await auto.getAttribute('aria-checked'),'false');await auto.click();await page.getByRole('button',{name:'定时：每周五 17:00'}).waitFor();
    await timer.locator('summary[aria-label="星期几写"]').click();await timer.locator('[data-option="7"]').click();await page.getByRole('button',{name:'定时：每周日 17:00'}).waitFor();
    await timer.locator('summary[aria-label="几点写"]').click();await timer.locator('[data-option="23:30"]').click();await page.getByRole('button',{name:'定时：每周日 23:30'}).waitFor();
    await page.locator('.wmr-next').filter({hasText:'23:30 自动写，也可以现在写'}).waitFor();
    await page.reload();await openTeamWork();await nav.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'每周总结'}).click();await page.getByRole('button',{name:'定时：每周日 23:30'}).click();
    await auto.click();await page.getByRole('button',{name:'定时',exact:true}).waitFor();await page.keyboard.press('Escape');await timer.waitFor({state:'detached'});
    await page.getByRole('button',{name:'让 AI 写本周周报'}).click();await page.getByText('正在写周报').waitFor();
    await page.getByRole('heading',{name:'示例部周报'}).waitFor();
    const row=text=>page.locator('.wmr-row').filter({hasText:text}),tasks=await read(),due=tasks.filter(task=>task.due>=monday&&task.due<=sunday);
    assert.match(await page.locator('.wmr-big').innerText(),new RegExp('^'+due.filter(task=>task.stage==='已完成').length+'\\s*/ '+due.length+' 件完成'));
    assert.equal(await page.locator('.wmr-row').count(),await page.locator('.wmr-row strong').count());
    // 键盘选中一句：右侧任务描边、连线对得上；滚动后仍对得上。
    const aligned=()=>page.evaluate(()=>{const box=document.querySelector('.wmr').getBoundingClientRect(),dots=[...document.querySelectorAll('.wmr-lines circle:last-child')],items=[...document.querySelectorAll('.wmr-task.is-linked')].map(item=>{const rect=item.getBoundingClientRect();return [rect.left-box.left,rect.top+rect.height/2-box.top];});
      return dots.length>0&&dots.every(dot=>items.some(([x,y])=>Math.abs(x-dot.cx.baseVal.value)<=1&&Math.abs(y-dot.cy.baseVal.value)<=1));});
    await page.mouse.move(2,2);await row('周报示例乙').locator('p > span').focus();
    await page.locator('.wmr-task.is-linked').filter({hasText:'周报示例乙'}).waitFor();
    await page.locator('.wmr-task.is-linked').first().scrollIntoViewIfNeeded();await page.waitForTimeout(100);assert.ok(await aligned(),'连线没有对齐');
    await page.locator('.wmr-tasks').evaluate(item=>item.scrollBy(0,-20));await page.setViewportSize({width:1500,height:950});await page.waitForTimeout(150);assert.ok(await aligned(),'滚动和改窗口后连线没有对齐');
    // 补一句原因；自己改一句；让 AI 改一句，可以撤销。
    await row('周报示例乙').getByRole('button',{name:'补一句原因'}).click();await page.getByRole('textbox',{name:/没完成的原因/}).fill('等示例回复。');await page.keyboard.press('Enter');
    await row('等示例回复。').waitFor();assert.equal(await row('周报示例乙').getByRole('button',{name:'补一句原因'}).count(),0);
    await row('周报示例丙').locator('p > span').click();const area=page.getByRole('textbox',{name:/^修改「/});await area.fill('周报示例丙由我来写。');await page.keyboard.press('Enter');await row('由我来写').locator('p').waitFor();
    const ask=async(name,words)=>{await row(name).hover();await row(name).getByRole('button',{name:'AI 修改'}).click();await page.getByRole('textbox',{name:/^让 AI 修改「/}).fill(words);await page.keyboard.press('Enter');};
    await ask('周报示例甲','写短一点');await row('改过：周报示例甲').waitFor();await page.getByText('这一句改好了。').waitFor();
    await page.getByRole('button',{name:'撤销'}).last().click();await page.locator('.wmr-row',{hasText:'改过：周报示例甲'}).waitFor({state:'detached'});
    // 改整份：人写的句子不动。连不上模型时说明原因，内容还在。
    const whole=page.getByRole('textbox',{name:'让 AI 改整份周报'});
    await whole.fill('写短一点');await page.keyboard.press('Enter');await row('改过：周报示例甲').waitFor();assert.equal(await row('周报示例丙由我来写。').count(),1);assert.equal(await row('改过：周报示例丙').count(),0);
    await whole.fill('模拟断开');await page.keyboard.press('Enter');await page.locator('.wmr-trouble').filter({hasText:'没有连上模型'}).waitFor();await row('改过：周报示例甲').waitFor();
    await context.grantPermissions(['clipboard-read','clipboard-write']);await page.getByRole('button',{name:'复制',exact:true}).click();await page.getByText('已复制').waitFor();
    const copied=await page.evaluate(()=>navigator.clipboard.readText());assert.match(copied,/^示例部周报 [\d/]+ 至 [\d/]+\s+本周进展/);assert.ok(copied.includes('周报示例丙由我来写。')&&!/补一句原因|AI 修改|wm-week/.test(copied));
    for(const width of [1440,1024,390]){await page.setViewportSize({width,height:900});await page.waitForTimeout(150);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth||[...document.querySelectorAll('.wmr,.wmr-paper')].some(item=>item.scrollWidth>item.clientWidth+1)),false,'宽 '+width+' 有横向滚动');}
    // 手机上页面比屏幕长时要能往下滑，不能被外层裁掉
    await page.setViewportSize({width:390,height:480});await page.mouse.move(195,300);await page.mouse.wheel(0,200);await page.waitForTimeout(200);
    assert.ok(await page.locator('.workspace-layout--workbench').evaluate(item=>item.scrollTop)>0,'手机上团队工作要能往下滑');
    await page.setViewportSize({width:1600,height:1000});
    // 定稿后只读，重新编辑才能改。
    await page.getByRole('button',{name:'定稿',exact:true}).click();const still=page.getByRole('button',{name:'仍然定稿'});await still.or(page.getByText('已定稿',{exact:true})).first().waitFor();if(await still.count())await still.click();
    await page.getByText('已定稿',{exact:true}).waitFor();assert.equal(await page.locator('.wmr-tools,.wmr-ask,.wmr-reason').count(),0);
    await page.getByRole('button',{name:'重新编辑'}).click();await whole.waitFor();
    // 手机上顶栏有「新建任务」时，导航按钮仍在，能换页。
    await nav.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'概览'}).click();await page.locator('.wmo-chart .wmt svg').waitFor();
    await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'打开导航'}).click();
    await page.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'每周总结'}).click();await page.getByRole('heading',{name:'示例部周报'}).waitFor();
    await page.setViewportSize({width:1600,height:1000});
    const own=(await read()).filter(task=>task.id.startsWith('wm-week-'));await put({known:own.map(({id,revision})=>({id,revision})),tasks:[]});
  });
  await scenario('work-management-board-calendar-local-edit',async()=>{
    const today=new Date();
    const monthPrefix=today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0')+'-';
    // 示例任务的标签换成项目：看板、筛选和日历都按项目。
    await page.evaluate(async prefix=>{
      const url='/api/workbenches/workmanagement/',send=async(path,method,body)=>{const res=await fetch(url+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!res.ok)throw new Error(path+res.status);return res.json();};
      let state=await (await fetch(url+'state')).json();
      for(const name of [...new Set(state.tasks.map(task=>task.tags[0]).filter(Boolean)),'验收项目'])if(!state.projects.some(project=>project.name===name))state=await send('projects','POST',{name,start:prefix+'01',end:prefix+'28'});
      await send('state','PUT',{known:state.tasks.map(({id,revision})=>({id,revision})),tasks:state.tasks.map(task=>({...task,subs:task.subs.map(sub=>({...sub,files:[]})),submission:null,return_reason:'',project_id:state.projects.find(project=>project.name===task.tags[0])?.id??task.project_id}))});
    },monthPrefix);
    await openTeamWork();
    // 二级导航只列做好的页面；顶栏是返回箭头、工作台名和当前页名。
    const pages=page.getByRole('navigation',{name:'主要导航'}).getByRole('group',{name:'团队工作'}).getByRole('button');
    assert.deepEqual(await pages.allTextContents(),['概览','工作安排','项目进度','每周总结']);assert.equal(await pages.nth(1).getAttribute('aria-current'),'page');
    assert.match(await page.locator('.screen-header__title').innerText(),/团队工作\s*工作安排/);
    await page.getByRole('button',{name:'返回工作台首页'}).click();await page.getByRole('article',{name:'团队工作'}).waitFor();
    assert.equal(await page.locator('.workbench-index').count(),0,'首页是卡片，不再要求启用AI成果共享');await openTeamWork();
    await page.locator('.wm-card').first().waitFor();
    await page.locator('.wm-card').first().dragTo(page.locator('.wm-column').nth(1).locator('header'));
    await page.locator('.wm-column').nth(1).locator('.wm-card').first().waitFor();
    const boardBefore=await page.locator('.wm-board').boundingBox();
    await page.getByRole('button',{name:'新建任务'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal((await page.locator('.wm-board').boundingBox()).width,boardBefore.width);
    assert.equal(await page.locator('.app-shell.has-side-panel').count(),0);
    await dialog.getByLabel('任务名称').fill('验收工作');
    await dialog.locator('summary[aria-label="负责人"]').click();await dialog.locator('[data-option]:visible').filter({hasText:'成员示例'}).click();
    await dialog.locator('summary[aria-label="项目"]').click();await dialog.locator('[data-option]:visible').filter({hasText:'验收项目'}).click();
    await dialog.locator('summary[aria-label="起止日期"]').click();await dialog.locator('[data-day="'+monthPrefix+'25"]:visible').click();
    await dialog.getByRole('button',{name:'开始日期',exact:true}).click();await dialog.locator('[data-day="'+monthPrefix+'21"]:visible').click();await page.keyboard.press('Escape');
    await dialog.getByLabel('优先级').click();
    await dialog.locator('button[data-option="紧急不重要"]').click();
    await dialog.getByRole('button',{name:'创建任务',exact:true}).click();await dialog.waitFor({state:'hidden'});
    await page.locator('.wm-filter summary').click();
    await page.locator('.wm-filter-row').filter({hasText:'项目'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'验收项目'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'仓储改造'}).click();
    assert.equal(await page.locator('.wm-filter[open]').count(),1);
    assert.equal(await page.locator('.wm-filter-check[aria-pressed=true]').count(),2);
    await page.locator('.wm-filter-check').filter({hasText:'仓储改造'}).click();
    await page.locator('.wm-filter summary').click();
    assert.equal(await page.locator('.is-project-day').count(),0);
    await page.getByRole('tab',{name:'日历',exact:true}).click();
    await page.locator('.is-project-day').first().waitFor();
    assert.deepEqual(await page.locator('.is-project-day').evaluateAll(cells=>cells.map(cell=>cell.getAttribute('data-date'))),['21','22','23','24','25'].map(date=>monthPrefix+date));
    const cellHeights=await page.locator('.wm-week > section').evaluateAll(cells=>cells.map(cell=>cell.getBoundingClientRect().height));
    assert.ok(cellHeights.length>0&&cellHeights.every(height=>height===136));
    await page.getByRole('button',{name:/^未定日期/}).click();
    const unscheduledPanel=await page.getByRole('complementary',{name:'未定日期'}).boundingBox();
    const calendarPanel=await page.locator('.wm-calendar').boundingBox();
    assert.ok(unscheduledPanel.x>=calendarPanel.x+calendarPanel.width&&Math.abs(unscheduledPanel.y-calendarPanel.y)<=1);
    await page.getByRole('tab',{name:'看板',exact:true}).click();
    await page.reload();
    await openTeamWork();
    await page.locator('.wm-card').filter({hasText:'验收工作'}).waitFor();

    // 换列：五种来源各拖一次（含空列和滚动过的长列），等服务端保存后刷新核对。
    const column=stage=>page.locator('[data-stage="'+stage+'"]');
    const card=title=>page.locator('.wm-board .wm-card').filter({hasText:title});
    const saved=()=>page.waitForResponse(res=>res.url().endsWith('/workmanagement/state')&&res.request().method()==='PUT');
    const drop=async(title,stage)=>{const response=saved();await card(title).dragTo(column(stage).locator('header'));return (await response).status();};
    const settle=async()=>{await page.reload();await openTeamWork();await page.locator('.wm-board .wm-card').first().waitFor();};
    for(const [title,stage] of [['验收工作','处理中'],['验收工作','待跟进'],['验收工作','待验收'],['验收工作','已完成'],['验收工作','待执行']]) {
      assert.equal(await drop(title,stage),200);
      await settle();
      assert.equal(await column(stage).locator('.wm-card').first().locator('.wm-card-name').textContent(),title,'拖到'+stage+'后刷新仍在最上面');
    }
    await page.setViewportSize({width:1600,height:560});
    const list=column('待执行').locator('.wm-column-list');
    assert.ok(await list.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>0;}),'长列须能滚动');
    const mover=await column('处理中').locator('.wm-card-name').first().textContent();
    assert.equal(await drop(mover,'待执行'),200);
    assert.equal(await list.evaluate(el=>el.scrollTop),0,'放进滚动过的长列后回到顶部');
    await page.setViewportSize({width:1600,height:1000});
    // 列内换顺序
    const names=()=>column('待执行').locator('.wm-card-name').allTextContents();
    const before=await names(),third=await column('待执行').locator('.wm-card').nth(2).boundingBox();
    await page.waitForFunction(()=>!document.querySelector('.drag-card')&&[...document.querySelectorAll('.drag-slot')].every(slot=>!slot.getAnimations().length));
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
    await page.locator('.ui-toast:not([data-closing])').getByRole('button',{name:'撤销',exact:true}).click();
    assert.equal((await response).status(),200,'撤销须能保存');
    await column('待执行').locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
    for(const [label,stage] of [['退回','处理中'],['通过','已完成']]) {
      assert.equal(await drop('验收工作','待验收'),200);
      await card('验收工作').hover();response=saved();
      await card('验收工作').getByRole('button',{name:label}).click();
      assert.equal((await response).status(),200);
      await column(stage).locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
      assert.equal(await page.getByRole('dialog').count()+await page.getByRole('alertdialog').count(),0,'自己放进待验收的，退回不用写原因');
    }
    // 另一窗口先改过：拒绝本次拖动，提示并刷新成最新内容。
    const other=await context.newPage();
    await other.goto(page.url());await openTeamWork(other);
    await other.locator('.wm-card').filter({hasText:'验收工作'}).dragTo(other.locator('[data-stage="待跟进"] header'));
    await other.getByText('已移至待跟进。').waitFor();await other.close();
    assert.equal(await drop('验收工作','待执行'),409);
    await page.getByText('任务已被其他人更新，界面已刷新，请重试。').waitFor();
    await column('待跟进').locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
    // 待跟进卡片：项目名写全，等待原因排在同一行，放不下省略，全文在提示里。
    await card('验收工作').click();
    const reason='等供应商确认样品规格后再安排下一次评审';
    await dialog.getByLabel('待跟进原因').fill(reason);
    await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.getByRole('button',{name:'保存',exact:true}).waitFor({state:'detached'});
    await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    await card('验收工作').locator('.wm-reason').waitFor();
    assert.equal(await card('验收工作').locator('.wm-reason').textContent(),reason);
    assert.equal(await card('验收工作').locator('.wm-reason').getAttribute('title'),reason);
    const top=await card('验收工作').locator('.wm-card-top').evaluate(el=>{
      const tag=el.querySelector('.ui-meta-tag'),name=tag.querySelector('span'),pill=el.querySelector('.wm-reason'),text=pill.querySelector('span'),box=pill.getBoundingClientRect();
      return {sameLine:box.top<tag.getBoundingClientRect().bottom,nameCut:name.scrollWidth>name.clientWidth+1,reasonCut:text.scrollWidth>text.clientWidth+1,inside:box.right<=el.getBoundingClientRect().right+1};
    });
    assert.deepEqual(top,{sameLine:true,nameCut:false,reasonCut:true,inside:true},'项目名写全，等待原因同行省略');
    // 五列铺到页面底部，页面本身不滚动
    const fill=await page.locator('.wm').evaluate(el=>({gaps:[...el.querySelectorAll('.wm-column')].map(node=>Math.round(el.getBoundingClientRect().bottom-parseFloat(getComputedStyle(el).paddingBottom)-node.getBoundingClientRect().bottom)),scrolls:el.scrollHeight>el.clientHeight+1}));
    assert.deepEqual(fill,{gaps:[0,0,0,0,0],scrolls:false},'看板五列到底');
    // 高层：全公司都看得到。别人的任务拖动改不了，在详情里改要写原因。
    const guest=await newContext({viewport:{width:1600,height:1000}}),viewer=await guest.newPage();
    await signIn(viewer,'wm-viewer');await openTeamWork(viewer);
    await viewer.locator('.wm-card').first().waitFor();
    assert.equal(await viewer.locator('.wm-card').count(),await page.locator('.wm-card').count());
    let writes=0;viewer.on('request',request=>{if(request.method()==='PUT')writes+=1;});
    const first=viewer.locator('[data-stage="待执行"] .wm-card').first(),others=viewer.getByRole('dialog');
    await first.dragTo(viewer.locator('[data-stage="处理中"] header'));assert.equal(writes,0,'高层拖动不改别人的状态');
    await viewer.keyboard.press('Escape');await viewer.reload();await openTeamWork(viewer);await first.click();
    assert.equal(await others.getByLabel('任务名称').isDisabled(),false);assert.equal(await others.locator('summary[aria-label="指派给"]').getAttribute('aria-disabled'),'false');
    const why=others.getByLabel('修改原因');assert.equal(await why.count(),0,'没改内容时不问原因');
    await others.getByLabel('任务要求').fill('高层补充的要求');await why.waitFor();
    await others.getByRole('button',{name:'保存',exact:true}).click();await others.getByText('请填写修改原因。').waitFor();assert.equal(writes,0);
    assert.equal(await why.evaluate(el=>el===document.activeElement),true);
    await why.fill('客户提前交货');await others.getByRole('button',{name:'保存',exact:true}).click();await others.getByText(/高层示例改了任务要求：客户提前交货/).waitFor();assert.equal(writes,1);
    await viewer.keyboard.press('Escape');await others.waitFor({state:'hidden'});
    await viewer.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'项目进度'}).click();await viewer.locator('.wmp-project').first().waitFor();
    assert.equal(await viewer.getByRole('button',{name:/更多操作/}).count(),0);
    await guest.close();
  });
  await scenario('work-management-levels',async()=>{
    // 管理员是示例部的中层，编辑示例是一线：一线只看得到自己的，能提交验收，不能通过、退回、跳过验收，也不能指派。
    const url='/api/workbenches/workmanagement/state';
    const name=await page.evaluate(async()=>(await (await fetch('/api/me')).json()).display_name);
    const guest=await newContext({viewport:{width:1600,height:1000}}),editor=await guest.newPage();
    await signIn(editor,'wm-editor');await openTeamWork(editor);
    assert.equal(await editor.locator('.wm-card').count(),0,'一线看不到别人的任务');
    await editor.getByRole('button',{name:'新建任务'}).first().click();const detail=editor.getByRole('dialog');
    assert.equal(await detail.locator('summary[aria-label="负责人"]').count(),0,'一线新建的就是自己的');
    await detail.getByLabel('任务名称').fill('待审示例');await detail.locator('summary[aria-label="起止日期"]').click();if(new Date(Date.now()+3*864e5).getMonth()!==new Date().getMonth())await detail.getByRole('button',{name:'下个月'}).click();await detail.locator('[data-day="'+new Date(Date.now()+3*864e5).toLocaleDateString('en-CA')+'"]:visible').click();await editor.keyboard.press('Escape');
    await detail.getByLabel('关键节点').fill('出初稿');await detail.getByLabel('关键节点').press('Enter');await detail.getByRole('button',{name:'创建任务',exact:true}).click();await detail.waitFor({state:'hidden'});
    const column=stage=>editor.locator('[data-stage="'+stage+'"]'),card=editor.locator('.wm-board .wm-card').filter({hasText:'待审示例'});
    await card.waitFor();let writes=0;editor.on('request',request=>{if(request.method()==='PUT')writes+=1;});
    await card.dragTo(column('已完成').locator('header'));await editor.getByText('先移到「待验收」，由'+name+'通过后才算完成。').waitFor();
    assert.equal(writes,0);
    const ask=editor.getByRole('alertdialog');
    await card.dragTo(column('待验收').locator('header'));await ask.getByText('提交给'+name+'验收？').waitFor();assert.match(await ask.innerText(),/待审示例[\s\S]*验收前可以撤回/);
    await ask.getByRole('button',{name:'取消',exact:true}).click();await column('待执行').locator('.wm-card').filter({hasText:'待审示例'}).waitFor();assert.equal(writes,0,'取消后不保存，卡片还在原来的列');
    const submit=async()=>{await card.dragTo(column('待验收').locator('header'));await ask.getByRole('button',{name:'提交验收',exact:true}).click();await column('待验收').locator('.wm-card').filter({hasText:'待审示例'}).waitFor();};
    await submit();await editor.getByText('已移至待验收。').waitFor();
    assert.equal(await editor.locator('.ui-toast:not([data-closing])').filter({hasText:'已移至待验收'}).getByRole('button',{name:'撤销',exact:true}).count(),0,'提交后不给直接撤销，撤回要先确认');
    await card.dragTo(column('已完成').locator('header'));await editor.getByText('已提交验收，等'+name+'通过或退回。').waitFor();assert.equal(writes,1);
    assert.equal(await card.locator('.wm-review button').allTextContents().then(names=>names.join()),'撤回');
    // 自己拖回来、点「撤回」、在详情里改状态，都先确认。
    await card.dragTo(column('处理中').locator('header'));await ask.getByText('任务会放回「处理中」。').waitFor();await ask.getByRole('button',{name:'撤回',exact:true}).click();await column('处理中').locator('.wm-card').filter({hasText:'待审示例'}).waitFor();
    // 节点：写一句回车就存好；计划里的点一下变成做完。卡片底部显示最近做的一条。
    await card.click();await detail.waitFor();await detail.getByLabel('写一条节点').fill('核对了第一批数据');await detail.getByLabel('写一条节点').press('Enter');await detail.locator('.wm-nodes li').filter({hasText:'核对了第一批数据'}).waitFor();
    await detail.getByRole('button',{name:'完成节点 出初稿'}).click();await detail.locator('.wm-nodes .is-plan').waitFor({state:'detached'});
    await detail.locator('.wm-node-box input[type=file]').setInputFiles({name:'数据.csv',mimeType:'text/csv',buffer:Buffer.from('a,b')});await detail.locator('.wm-node-box .wm-files a').waitFor();
    await detail.getByRole('button',{name:'记下',exact:true}).click();await detail.locator('.wm-nodes a').filter({hasText:'数据.csv'}).waitFor();await editor.keyboard.press('Escape');await detail.waitFor({state:'hidden'});
    assert.match(await card.locator('.wm-latest').innerText(),/数据\.csv\s*今天/);assert.equal(writes,6);writes=2;
    await submit();await card.hover();await card.getByRole('button',{name:'撤回：待审示例'}).click();await ask.getByRole('button',{name:'撤回',exact:true}).click();await column('处理中').locator('.wm-card').filter({hasText:'待审示例'}).waitFor();
    await card.click();await detail.waitFor();await detail.locator('summary[aria-label="状态"]').click();await detail.locator('[data-option="待验收"]:visible').click();
    await ask.getByLabel('完成情况').fill('都核对完了 https://example.com/result');await ask.locator('input[type=file]').setInputFiles({name:'结果.csv',mimeType:'text/csv',buffer:Buffer.from('a')});await ask.locator('.wm-files a').waitFor();
    await ask.getByRole('button',{name:'提交验收',exact:true}).click();await detail.waitFor({state:'hidden'});await column('待验收').locator('.wm-card').filter({hasText:'待审示例'}).waitFor();assert.equal(writes,6);
    assert.equal(await editor.getByRole('button',{name:'通知',exact:true}).count(),0,'通知设置只给系统管理员');
    await card.click();await detail.waitFor();
    assert.equal(await detail.getByRole('button',{name:'删除'}).count(),0);
    assert.equal(await detail.getByLabel('写一条节点').count(),0,'待验收时不能再记节点');await detail.locator('a[href="https://example.com/result"]').waitFor();await detail.locator('.wm-files a').filter({hasText:'结果.csv'}).waitFor();
    // Preserve the real consecutive-Escape path as well as the close-button path.
    await detail.locator('summary[aria-label="状态"]').click();
    await editor.keyboard.press('Escape');
    assert.equal(await detail.isVisible(),true,'第一次 Escape 只应关闭状态菜单');
    await editor.keyboard.press('Escape');
    await detail.waitFor({state:'hidden'});
    await card.click();await detail.waitFor();
    const statusSummary=detail.locator('summary[aria-label="状态"]');await statusSummary.click();assert.equal(await detail.locator('[data-option="已完成"]:visible').count(),0,'自己不能通过');
    await statusSummary.press('Escape');await editor.waitForFunction(()=>{const s=[...document.querySelectorAll('summary[aria-label="状态"]')].find(el=>el.closest('dialog')?.open);const d=s?.parentElement;if(!d)return true;return !d.open&&![...d.querySelectorAll('div')].some(p=>p.matches(':popover-open'));});
    await detail.getByRole('button',{name:'关闭详情',exact:true}).click();await detail.waitFor({state:'hidden'});
    // 从通知卡片进来：直接打开那件任务；看不到的说明原因。
    const id=await editor.evaluate(async target=>(await (await fetch(target)).json()).tasks[0].id,url),from=editor.url();
    await editor.goto(from.split('?')[0]+'?go=team-work&task='+id);await detail.waitFor();assert.equal(await detail.getByLabel('任务名称').inputValue(),'待审示例');
    await editor.goto(from.split('?')[0]+'?go=team-work&task=gone');await editor.getByText('这件任务已经删除，或者不在你能看到的范围里。').waitFor();await editor.goto(from);
    // 通知设置：管理员在工作安排右上角打开；没有配置企业微信时不能改。
    await openTeamWork();await page.getByRole('button',{name:'通知',exact:true}).click();const bell=page.getByRole('dialog',{name:'企业微信通知'});await bell.getByText('还没有配置企业微信，现在不会发送。').waitFor();
    assert.equal(await bell.getByRole('switch').count(),5);assert.equal(await page.evaluate(()=>{const [a,b]=[document.querySelector('.wmr-timer-text'),document.querySelector('.header-create')].map(el=>el.getBoundingClientRect());return a.right<b.left&&Math.abs(a.top+a.height/2-b.top-b.height/2)<=1;}),true,'「通知」和「新建任务」并排');assert.equal(await bell.getByRole('switch',{disabled:false}).count(),0);await page.keyboard.press('Escape');await bell.waitFor({state:'hidden'});
    // 「等你验收」只给上一级；概览和首页一致。
    const overview=async target=>{await target.reload();await openTeamWork(target);await target.getByRole('group',{name:'团队工作'}).getByRole('button',{name:'概览'}).click();await target.locator('.wmo-chart .wmt svg').waitFor();
      const count=Number((await target.locator('.wmo-panel').filter({has:target.getByRole('heading',{name:'今天要处理'})}).innerText()).match(/(\d+) 件/)?.[1]??0);
      await target.getByRole('navigation',{name:'主要导航'}).getByRole('button',{name:'工作台',exact:true}).click();const home=target.locator('.wmh-todo');await home.waitFor();
      return [count,Number((await home.innerText()).match(/(\d+)\s*件/)?.[1]??0)];};
    const due=await page.evaluate(async target=>{const today=new Date(Date.now()+8*3600e3).toISOString().slice(0,10);return (await (await fetch(target)).json()).tasks.filter(task=>task.stage!=='已完成'&&(task.stage==='待验收'||task.due&&task.due<=today)).length;},url);
    assert.deepEqual(await overview(editor),[0,0]);assert.deepEqual(await overview(page),[due,due]);
    // 中层退回，再指派给别人：一线仍看得到自己新建的，负责人换成新的。
    await openTeamWork();const mine=page.locator('.wm-board .wm-card').filter({hasText:'待审示例'});await mine.click();const panel=page.getByRole('dialog');await panel.waitFor();
    assert.equal(await panel.locator('summary[aria-label="指派给"]').count()?await panel.locator('summary[aria-label="指派给"]').getAttribute('aria-disabled'):'true','true','待验收时不能指派');
    await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});await mine.hover();await mine.getByRole('button',{name:'退回'}).click();
    const back=page.getByRole('alertdialog');await back.waitFor();assert.equal(await back.getByRole('button',{name:'退回',exact:true}).isDisabled(),true,'退回要写原因');await back.getByLabel('退回原因').fill('第二批还没核对');await back.getByRole('button',{name:'退回',exact:true}).click();await back.waitFor({state:'detached'});
    await editor.reload();await openTeamWork(editor);await card.getByText('已退回').waitFor();await card.click();await detail.getByText('第二批还没核对').waitFor();
    assert.deepEqual(await detail.locator('.wm-part h3').evaluateAll(heads=>heads.map(head=>head.firstChild.data)),['退回原因','节点','任务要求','上次提交']);await detail.getByRole('button',{name:'重新提交',exact:true}).waitFor();
    await page.locator('[data-stage="处理中"] .wm-card').filter({hasText:'待审示例'}).click();await panel.locator('summary[aria-label="指派给"]').click();
    await panel.locator('[data-option]:visible').filter({hasText:'成员示例'}).click();await panel.getByText(/保存后指派给成员示例/).waitFor();
    await panel.getByRole('button',{name:'保存',exact:true}).click();await panel.getByRole('button',{name:'保存',exact:true}).waitFor({state:'detached'});await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
    const after=await editor.evaluate(async target=>(await (await fetch(target)).json()).tasks.map(task=>[task.title,task.owner_name]),url);
    assert.deepEqual(after,[['待审示例','成员示例']]);
    const editorId=await editor.evaluate(async()=>(await (await fetch('/api/me')).json()).id);
    // 用户管理：层级、说明、「管哪些部门」和「管哪些组员」；改完马上按新层级算。
    await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/系统设置/}).click();const settings=page.getByRole('dialog',{name:'系统设置',exact:true});await settings.waitFor();
    await settings.getByRole('button',{name:/用户管理/}).first().click();await settings.getByText('编辑示例',{exact:true}).first().click();
    const row=settings.locator('.permission-toggle-row').filter({hasText:'团队工作'}).first();
    await row.locator('.access-role-help__trigger').click();await page.getByText('当前权限：一线').waitFor();await page.keyboard.press('Escape');
    await row.locator('summary').click();await settings.locator('[data-option]:visible').filter({hasText:'中层'}).click();
    // 部门选择：第一项是按通讯录识别，选中后变成手动，再点第一项改回来。
    const dept=settings.locator('.work-duty-row').filter({hasText:'管哪些部门'}),duty=page.locator('.duty-menu>div:popover-open');await dept.locator('summary').click();await duty.waitFor();
    assert.equal(await duty.locator('[data-option]').first().getAttribute('data-option'),'auto');assert.equal(await duty.locator('[data-option="auto"]').getAttribute('aria-pressed'),'true');
    const one=duty.locator('[data-option]').nth(1);await one.click();assert.equal(await one.getAttribute('aria-pressed'),'true');assert.equal(await duty.locator('[data-option="auto"]').getAttribute('aria-pressed'),'false');
    await duty.locator('[data-option="auto"]').click();assert.equal(await one.getAttribute('aria-pressed'),'false');await page.keyboard.press('Escape');await duty.waitFor({state:'hidden'});
    await settings.locator('.work-duty-row').filter({hasText:'管哪些组员'}).locator('summary').click();await settings.locator('[data-option]:visible').filter({hasText:'成员示例'}).click();await page.keyboard.press('Escape');
    await row.getByText('管 1 位组员 · 手动选择').waitFor();
    // 默认展开，点名称收起，再点展开
    const fold=row.getByRole('button',{name:'团队工作',exact:true});assert.equal(await fold.getAttribute('aria-expanded'),'true');
    await fold.click();assert.equal(await fold.getAttribute('aria-expanded'),'false');await fold.click();
    const kept=page.waitForResponse(res=>res.url().endsWith('/api/users/'+editorId)&&res.request().method()==='PATCH');await settings.getByRole('button',{name:'保存授权',exact:true}).click();
    // 保存前先列出改了什么；层级没变、只改管哪些人时也要写出来。
    const confirm=page.getByRole('dialog',{name:/^确认权限/}),workRow=confirm.locator('li').filter({hasText:'团队工作'});await workRow.getByText('一线 → 中层',{exact:true}).waitFor();
    await confirm.getByRole('button',{name:'确定',exact:true}).click();assert.equal((await kept).status(),200);await confirm.waitFor({state:'detached'});
    const level=await page.evaluate(async()=>(await (await fetch('/api/users')).json()).find(user=>user.display_name==='编辑示例').scope_levels.workmanagement);assert.equal(level,3);
    const chosen=await page.evaluate(async([base,id])=>(await (await fetch(base.replace('/state','/access'))).json()).people[id].members.length,[url,editorId]);assert.equal(chosen,1);
    await settings.locator('.work-duty-row').filter({hasText:'管哪些组员'}).locator('summary').click();await settings.locator('[data-option]:visible').filter({hasText:'成员示例'}).click();await page.keyboard.press('Escape');
    await settings.getByRole('button',{name:'保存授权',exact:true}).click();await workRow.getByText('中层，范围有调整',{exact:true}).waitFor();
    await confirm.getByRole('button',{name:'返回',exact:true}).click();await confirm.waitFor({state:'detached'});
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
      const utcPage=await utcContext.newPage();
      await signIn(utcPage,'wm-editor');
      await openTeamWork(utcPage);
      await utcPage.evaluate(async()=>{
        const url='/api/workbenches/workmanagement/state';
        const me=(await (await fetch('/api/me')).json()).id;
        const base={stage:'待执行',start:'2026-12-26',priority:'重要不紧急',tags:[],note:'',owner_id:me,project_id:null,board_order:0,unscheduled_order:null};
        const added=[
          {...base,id:'utc-bj-today',title:'跨日今日到期卡',due:'2026-12-27',board_order:91,subs:[{id:'utc-sub-today',title:'北京零点后的节点',done:true,due:'2026-12-27',files:[]}]},
          {...base,id:'utc-bj-yesterday',title:'跨日昨日到期卡',due:'2026-12-26',board_order:92,subs:[{id:'utc-sub-yesterday',title:'北京昨天的节点',done:true,due:'2026-12-26',files:[]}]},
        ];
        const res=await fetch(url,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({known:[],tasks:added})});
        if(!res.ok)throw new Error('seed UTC tasks failed: '+res.status+' '+await res.text());
      });
      await utcPage.reload();
      await openTeamWork(utcPage);
      const todayCard=utcPage.locator('.wm-board .wm-card').filter({hasText:'跨日今日到期卡'});
      const ydayCard=utcPage.locator('.wm-board .wm-card').filter({hasText:'跨日昨日到期卡'});
      await todayCard.waitFor();await ydayCard.waitFor();
      const clockInfo=await utcPage.evaluate(()=>({iso:new Date().toISOString(),bj:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'})}));
      assert.equal(clockInfo.iso.slice(0,10),'2026-12-26');assert.equal(clockInfo.bj,'2026-12-27');
      assert.equal(await todayCard.locator('.wm-latest time').textContent(),'今天');
      assert.equal(await ydayCard.locator('.wm-latest time').textContent(),'昨天');
      assert.equal(await todayCard.locator('.wm-due.is-overdue').count(),0);
      assert.equal(await ydayCard.locator('.wm-due.is-overdue').count(),1);
      await utcPage.locator('.wm-filter summary').click();
      await utcPage.locator('.wm-filter-preset[data-option="preset-逾期"]').click();
      await utcPage.locator('.wm-filter summary').click();
      await todayCard.waitFor({state:'detached'});
      assert.equal(await ydayCard.count(),1);
    } finally {
      await utcContext.close();
    }
  });
  console.log(JSON.stringify(results));
} finally {if(browser)await browser.close();await server.close();}
