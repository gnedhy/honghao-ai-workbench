import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import {signIn} from './signed-in.mjs';
// 收起的项目只是看不见，节点还在：按看得见的数
const visibleThreads=async(scope,count)=>{const rows=scope.locator('.project-thread:visible');for(let i=0;i<40&&await rows.count()!==count;i++)await new Promise(r=>setTimeout(r,50));assert.equal(await rows.count(),count);};

const [nodeMajor,nodeMinor]=process.versions.node.split('.').map(Number);
assert.ok(nodeMajor===24&&nodeMinor>=16,'Use Node.js 24.16+ (24.x); Node 24.15 has a Windows TCP stack corruption bug.');
const api=new URL(process.env.H05_TEST_API??'');
assert.equal(api.hostname,'127.0.0.1');
assert.ok(api.port&&!['8000','8080'].includes(api.port)&&process.env.H05_TEST_PASSWORD&&process.env.H05_COMPACTION_RELEASE);
const output=process.env.H05_UI_OUTPUT??'.scratch/h05-ui';mkdirSync(output,{recursive:true});
const server=await createServer({configFile:false,logLevel:'silent',optimizeDeps:{entries:['index.html']},plugins:[react()],cacheDir:output+'/vite-cache',
  server:{watch:null,host:'127.0.0.1',port:0,hmr:false,proxy:{'/api':api.origin}}});
let browser;const evidence=[];
try{
  const preparationStarted=performance.now();console.error('H05 runtime '+process.version);
  await server.listen();await server.warmupRequest('/src/main.tsx');await server.waitForRequestsIdle();console.error('H05 server ready '+Math.round(performance.now()-preparationStarted)+' ms');browser=await chromium.launch({headless:true});const origin=server.resolvedUrls.local[0];
  async function run(name,width,check,username='alice'){
    const started=performance.now();console.error('START '+name);
    const context=await browser.newContext({viewport:{width,height:900},hasTouch:width===390});const page=await context.newPage();
    page.setDefaultTimeout(Number(process.env.UI_WAIT)||30000);
    const errors=[];page.on('pageerror',error=>errors.push(error.name));
    page.on('response',reply=>{if(new URL(reply.url()).pathname==='/api/modules')console.error('H05 modules status '+reply.status());});
    page.on('requestfailed',request=>{if(new URL(request.url()).pathname==='/api/modules')console.error('H05 modules request failed');});
    await signIn(context.request,origin,username,process.env.H05_TEST_PASSWORD);
    const get=async path=>{const reply=await context.request.get(origin+path);assert.equal(reply.status(),200);return reply.json();};
    const post=async(path,data,status=201)=>{const reply=await context.request.post(origin+path,{data});assert.equal(reply.status(),status,path);return reply.json();};
    const patch=async(path,data)=>{const reply=await context.request.patch(origin+path,{data});assert.equal(reply.status(),200,path);return reply.json();};
    try{
      await page.goto(origin);await page.getByLabel('输入消息',{exact:true}).waitFor();
      await check({page,context,get,post,patch,origin});
      assert.deepEqual(errors,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:`${output}/${width}-${name}.png`,animations:'disabled'});evidence.push({name,width,status:'passed'});
      console.error('PASS '+name+' '+Math.round(performance.now()-started)+' ms');
    }catch(error){console.error((await page.evaluate(()=>[...document.querySelectorAll('dialog[open],[popover]:popover-open')].map(node=>node.innerText.slice(0,300)).join('\n---\n')+'\n===\n'+document.body.innerText.slice(-900)).catch(String)));
      await page.screenshot({path:`${output}/${width}-${name}-failed.png`});throw error;}
    finally{await context.close();}
  }
  let keyboardMap=false;
  const input=page=>page.getByLabel('输入消息',{exact:true});
  const submit=page=>page.locator('.composer__submit');
  const send=async(page,text)=>{await input(page).fill(text);await submit(page).click();await page.locator('.conversation-entry').filter({hasText:text}).last().waitFor();};
  const option=(page,name)=>page.locator('[popover]:popover-open button[data-option]').filter({hasText:name}).click();
  const menu=async(page,label,name)=>{await page.getByLabel(label,{exact:true}).click();await option(page,name);};
  const threadMenu=(page,title,name)=>menu(page,`${title}，点开改名、归到项目或归档`,name);
  const sideRow=(page,title)=>page.locator('.sidebar .sidebar-conversation').filter({has:page.getByText(title,{exact:true})});
  const open=(page,title)=>sideRow(page,title).first().locator('.conversation-row,.project-thread').click();
  const go=(page,key)=>page.locator(`.sidebar [data-nav="${key}"]`).click();
  const openProject=async(page,title)=>{await menu(page,title+'项目操作','打开项目');await page.getByRole('heading',{name:title,exact:true}).waitFor();};
  const note=(page,text)=>page.locator('.thread-note').filter({hasText:text});
  // 关掉时会留一个淡出的副本，不算
  const sheet=(page,name)=>page.getByRole('dialog',{name,exact:true}).and(page.locator(':not([inert])'));
  const workOf=(post,title,content,extra={})=>post('api/conversation-submissions',{title,mode:'work',content,submission_key:crypto.randomUUID(),...extra});
  const execution=row=>`api/conversations/${row.conversation.id}/messages/${row.message.id}/execution`;
  const finish=async(page,post,row)=>{await post(execution(row),{},200);await page.waitForFunction(async path=>(await(await fetch(path)).json())?.phase==='ended','/'+execution(row));};
  const board=page=>page.getByRole('region',{name:'AI工作',exact:true});
  const card=(page,title)=>board(page).locator('.wm-card.is-ai').filter({has:page.getByText(title,{exact:true})});
  const noOverflow=page=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
  const gate=()=>{let release,arrive;const held=new Promise(resolve=>{release=resolve;}),seen=new Promise(resolve=>{arrive=resolve;});return{held,seen,release,arrive};};

  await run('h05-project-receipt-rename-and-exits',1440,async({page,get,patch,origin})=>{
    await page.getByRole('button',{name:'新建项目',exact:true}).click();
    const creating=sheet(page,'新建项目'),name=creating.getByLabel('项目名称',{exact:true});
    await name.fill('H05 synthetic project');
    await creating.getByRole('button',{name:'换图标',exact:true}).click();assert.equal(await name.inputValue(),'H05 synthetic project');
    // 建成了但回执丢了：名字留着，再点一次不能建出第二个
    let lost=true;
    await page.route('**/api/projects',async route=>{
      if(route.request().method()==='POST'&&lost){lost=false;assert.equal((await route.fetch()).status(),201);return route.abort('connectionclosed');}
      return route.continue();
    });
    await creating.getByRole('button',{name:'新建',exact:true}).click();
    await creating.getByRole('alert').filter({hasText:'没有建成，再试一次'}).waitFor();
    assert.equal(await name.inputValue(),'H05 synthetic project');
    await creating.getByRole('button',{name:'新建',exact:true}).click();await creating.waitFor({state:'detached'});
    await page.getByRole('heading',{name:'H05 synthetic project',exact:true}).waitFor();
    assert.equal((await get('api/projects')).length,1);
    const project=(await get('api/projects'))[0];
    // 给 AI 的说明：没存就走要先问，继续写则内容还在
    const rule='本项目的回复先列结论，再列依据。';
    await page.getByRole('button',{name:'写说明',exact:true}).click();
    const notes=page.getByLabel('给 AI 的说明',{exact:true});await notes.fill(rule);
    await go(page,'home');
    const leaving=page.getByRole('alertdialog',{name:'说明还没存下来',exact:true});
    await leaving.getByRole('button',{name:'接着写',exact:true}).click();assert.equal(await notes.inputValue(),rule);
    await page.getByRole('button',{name:'存下来',exact:true}).click();
    await page.getByText('存好了，下一句就会照着做',{exact:true}).first().waitFor();
    const stored=await get(`api/projects/${project.id}/instructions`);assert.equal(stored.source,'project');assert.equal(stored.content,rule);
    // 别处先改了名：不能盖掉，自己打的字还在
    await menu(page,'项目设置','改名');
    const renaming=sheet(page,'改名'),field=renaming.getByLabel('聊天名字',{exact:true});await field.fill('H05 later proposed name');
    await patch(`api/projects/${project.id}`,{title:'H05 concurrent name',revision:(await get('api/projects'))[0].revision});
    await renaming.getByRole('button',{name:'存下来',exact:true}).click();
    await page.getByText('没有改成，再试一次',{exact:true}).first().waitFor();
    assert.equal((await get('api/projects'))[0].title,'H05 concurrent name');
    assert.equal(await field.inputValue(),'H05 later proposed name');
    await page.reload();await page.locator('.sidebar .project-row').filter({hasText:'H05 concurrent name'}).waitFor();
    await openProject(page,'H05 concurrent name');
    await menu(page,'项目设置','改名');await field.fill('H05 later proposed name');await field.press('Enter');
    await page.getByRole('heading',{name:'H05 later proposed name',exact:true}).waitFor();
    assert.equal((await get('api/projects'))[0].title,'H05 later proposed name');
    await menu(page,'项目设置','图标和颜色');
    const look=sheet(page,'图标和颜色'),violet=look.getByRole('button',{name:'紫色',exact:true}),flask=look.locator('.project-look__icons button').nth(3);
    await violet.click();await violet.and(page.locator('[aria-pressed="true"]:enabled')).waitFor();
    await flask.click();await flask.and(page.locator('[aria-pressed="true"]')).waitFor();
    await page.waitForFunction(async()=>{const [row]=await(await fetch('/api/projects')).json();return row.color==='violet'&&Boolean(row.icon);});
    await page.keyboard.press('Escape');await page.locator('.project-look:popover-open').waitFor({state:'detached'});
    // 项目页里没发出去的字，走开再回来还在
    await input(page).fill('H05 project dirty');
    await go(page,'home');await page.getByRole('heading',{name:'H05 later proposed name',exact:true}).waitFor({state:'detached'});
    assert.equal(await input(page).inputValue(),'','项目页没发的字跑到了主页');
    await openProject(page,'H05 later proposed name');
    assert.equal(await input(page).inputValue(),'H05 project dirty');await input(page).fill('');
    // 超长名称：手机上不撑破页面和输入框
    const longName='P'.repeat(200);
    await patch(`api/projects/${project.id}`,{title:longName,revision:(await get('api/projects'))[0].revision});
    await page.reload();await openProject(page,longName);
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
    assert.ok(await submit(page).evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.width>=32&&r.height>=32;}),'A long project name must not push the send button out');
    assert.ok(await page.locator('.project-page h1').evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}));
    await page.screenshot({path:output+'/390-long-project-title.png'});
    await page.setViewportSize({width:1440,height:900});
    await patch(`api/projects/${project.id}`,{title:'H05 later proposed name',revision:(await get('api/projects'))[0].revision});
  });

  await run('h05-chat-work-draft-and-real-history',1024,async({page,get,post,origin,context})=>{
    const project=(await get('api/projects'))[0];
    await page.getByRole('button',{name:`在${project.title}里新建聊天`,exact:true}).click();
    await page.getByText(`在「${project.title}」里先做哪件事？`).first().waitFor();
    const accept=gate(),start=gate(),read=gate();
    await page.route('**/api/conversation-submissions',async route=>{const response=await route.fetch();accept.arrive();await accept.held;await route.fulfill({response});});
    await page.route('**/api/conversations/*/messages/*/execution',async route=>{if(route.request().method()==='POST'){start.arrive();await start.held;}return route.continue();});
    await input(page).fill('H05 chat question');await submit(page).click();await accept.seen;
    const asked=page.locator('.chat-turn--user').filter({hasText:'H05 chat question'});await asked.waitFor();
    assert.equal(await input(page).inputValue(),'','Sending clears the composer before the submission receipt arrives');
    await page.route('**/api/conversations/*/messages',async route=>{read.arrive();await read.held;await route.continue();});
    await input(page).fill('H05 later draft while accepting');accept.release();await read.seen;
    assert.equal(await asked.count(),1,'The accepted message replaces the pending bubble');
    read.release();await start.seen;
    assert.equal(await page.getByRole('button',{name:'重试',exact:true}).count(),0,'Automatic start must not flash the retry button');
    assert.equal(await page.getByLabel('选先做哪一句',{exact:true}).count(),0);
    start.release();
    await page.locator('.chat-turn--assistant').filter({hasText:'synthetic runtime reply'}).waitFor();
    await page.locator('.conversation-state').filter({hasText:'已完成'}).waitFor({state:'attached'});
    assert.equal(await input(page).inputValue(),'H05 later draft while accepting');
    assert.deepEqual(await get('api/tasks'),[]);
    assert.equal((await get('api/conversations'))[0].project_id,project.id);
    await page.locator('.sidebar .project-thread.is-active').filter({hasText:'H05 chat question'}).waitFor();
    assert.equal(await page.locator('.sidebar .conversation-row.is-active').count(),0,'A project chat is listed under its project only');
    // 走开再回来，没发的字还在
    await go(page,'home');await page.locator('.chat-turn').first().waitFor({state:'detached'});assert.equal(await input(page).inputValue(),'');
    await open(page,'H05 chat question');await asked.waitFor();
    assert.equal(await input(page).inputValue(),'H05 later draft while accepting');
    await input(page).fill('');await page.unroute('**/api/conversations/*/messages');await page.unroute('**/api/conversation-submissions');await page.unroute('**/api/conversations/*/messages/*/execution');

    // 以前的工作会话：第一次做会先整理前面聊的
    const firstWork=await workOf(post,'H05 first work','H05 first work');
    await post(execution(firstWork),{},200);
    await page.reload();await open(page,'H05 first work');
    await page.getByRole('status').filter({hasText:'正在整理前面聊的'}).waitFor();
    writeFileSync(process.env.H05_COMPACTION_RELEASE,'release');
    await page.getByText('正在整理前面聊的',{exact:true}).waitFor({state:'detached'});
    const replies=page.locator('.chat-turn--assistant');await replies.first().filter({hasText:'synthetic runtime reply'}).waitFor();
    const first=firstWork.task;
    // 这段聊天的长度在「资料和用量」里看
    await threadMenu(page,'H05 first work','资料和用量');
    const facts=sheet(page,'资料和用量');await facts.getByText('0.2%',{exact:true}).waitFor();
    await facts.getByRole('img',{name:'用了 0.2%',exact:true}).waitFor();
    await page.keyboard.press('Escape');await facts.waitFor({state:'detached'});
    const activity=page.locator('.run-activity').first();
    await activity.locator(':scope > summary').click();await activity.getByText('正在核对合成输入。',{exact:true}).waitFor();
    for(const [index,text] of ['H05 work supplement','H05 work continuation MARKDOWN'].entries()){
      await send(page,text);await page.waitForFunction(count=>document.querySelectorAll('.chat-turn--assistant').length===count,index+2);
      await submit(page).and(page.locator('[aria-label="发送"]')).waitFor();
      await page.waitForFunction(async id=>(await(await fetch('/api/tasks/'+id)).json()).status==='review',first.id);
    }
    assert.deepEqual((await get('api/tasks')).map(row=>row.id),[first.id],'Continuing work reuses the same task');
    assert.equal(first.project_id,null);
    const rich=replies.last();await rich.getByRole('heading',{name:'合成排班表',exact:true}).waitFor();
    assert.equal(await rich.locator('tbody tr').count(),1);assert.equal(await rich.locator('li').count(),2);
    assert.equal((await rich.locator('pre code').textContent()).trim(),'print("synthetic")');
    assert.equal(await rich.locator('script,img:not([alt=""])').count(),0);
    assert.equal(await page.evaluate(()=>Boolean(window.syntheticMarkdownExecuted)),false);
    assert.equal(await rich.getByRole('link',{name:'不安全链接',exact:true}).count(),0);
    assert.equal(await rich.getByText('不安全链接',{exact:true}).getAttribute('href'),null);
    await page.locator('.run-activity').last().locator(':scope > summary').click();
    await page.locator('.run-activity').last().getByText('正在核对合成输入。',{exact:true}).waitFor();
    assert.ok(!(await page.locator('.conversation-screen').textContent()).includes('PRIVATE_SYNTHETIC_REASONING_NOT_FOR_UI'));
    const rail=page.getByRole('navigation',{name:'这段聊天问过的',exact:true});await rail.waitFor({state:'attached'});
    await page.setViewportSize({width:390,height:900});
    await page.waitForFunction(()=>{const node=[...document.querySelectorAll('.chat-turn--assistant')].at(-1)?.querySelector('.message-body__table');return node&&node.clientWidth>0&&node.scrollWidth>node.clientWidth;});
    assert.ok(await noOverflow(page),'A wide table scrolls inside its own box');
    assert.equal(await rail.isVisible(),false,'Phone hides the message locator rail');
    await page.setViewportSize({width:1024,height:900});

    // AI工作：看得到、找得到、看结果本身不另起运行
    await go(page,'todo');await card(page,'H05 first work').waitFor();
    assert.equal(await board(page).locator('.wm-card.is-ai').count(),1);
    assert.equal(await board(page).getByRole('region',{name:'待验收任务列表',exact:true}).locator('.wm-card').count(),1);
    await page.getByRole('button',{name:'筛选',exact:true}).click();
    await page.getByRole('textbox',{name:'按名称、项目筛',exact:true}).fill('NO MATCH H05');
    await board(page).getByText('没有符合条件的任务',{exact:true}).waitFor();assert.equal(await board(page).locator('.wm-card').count(),0);
    await page.keyboard.press('Escape');await board(page).getByRole('button',{name:'清除筛选',exact:true}).click();await card(page,'H05 first work').click();
    const detail=sheet(page,'H05 first work');
    await detail.getByRole('heading',{name:'合成排班表',exact:true}).waitFor();
    assert.equal(await detail.locator('tbody tr').count(),1);assert.equal(await detail.locator('script').count(),0);
    const earlier=detail.locator('.wd-logs .ai-log');await earlier.first().waitFor();assert.equal(await earlier.count(),2,'Earlier runs stay readable');
    await earlier.first().click();await page.getByText('synthetic runtime reply').first().waitFor();await page.keyboard.press('Escape');
    assert.equal((await get(`api/tasks/${first.id}/runs`)).length,3,'Viewing results must not start another run');
    assert.equal((await get('api/tasks'))[0].status,'review');
    // 通过的回执丢了：只发一次，按服务器上的结果来
    let acceptances=0;const dropped=gate();
    await page.route('**/api/tasks/*/acceptance',async route=>{acceptances++;assert.equal((await route.fetch()).status(),200);await dropped.held;return route.abort('connectionclosed');});
    const pass=detail.getByRole('button',{name:'通过',exact:true});await pass.dblclick();
    await detail.locator('.wd-foot .done-button[aria-busy="true"]').waitFor();dropped.release();
    await page.getByText('没有通过成功，再试一次',{exact:true}).first().waitFor();
    await board(page).getByRole('region',{name:'已完成任务列表',exact:true}).locator('.wm-card').waitFor();
    await detail.getByRole('button',{name:'延伸任务',exact:true}).waitFor();
    assert.equal(await detail.getByRole('button',{name:'通过',exact:true}).count(),0);
    await page.unroute('**/api/tasks/*/acceptance');assert.equal(acceptances,1);
    const runs=await get(`api/tasks/${first.id}/runs`);assert.equal(runs.length,3);assert.ok(runs.at(-1).accepted_at&&runs.at(-1).accepted_by);assert.equal(runs[0].accepted_at,null);
    await detail.getByRole('button',{name:'关闭',exact:true}).click();await detail.waitFor({state:'detached'});

    // 停止：回执没到之前不能重复点
    const long=await workOf(post,'LONG H05 panel stop','LONG H05 panel stop');await post(execution(long),{},200);
    await page.reload();await go(page,'todo');await card(page,'LONG H05 panel stop').click();
    const running=sheet(page,'LONG H05 panel stop'),stopping=gate();let stops=0;
    await page.route('**/api/conversations/*/executions/*/stop',async route=>{stops++;const response=await route.fetch();stopping.arrive();await stopping.held;await route.fulfill({response});});
    const halt=running.locator('.wd-foot button');await halt.filter({hasText:/^停止$/}).click();await stopping.seen;
    await halt.and(page.locator(':disabled')).waitFor();stopping.release();
    await running.getByRole('button',{name:'继续做',exact:true}).waitFor();assert.equal(stops,1);
    await page.unroute('**/api/conversations/*/executions/*/stop');
    await page.waitForFunction(async id=>(await(await fetch(`/api/tasks/${id}/runs`)).json()).map(row=>row.status).join()==='stopped',long.task.id);
    await running.getByRole('button',{name:'关闭',exact:true}).click();await running.waitFor({state:'detached'});

    // 很长的聊天：左边的目录能用键盘跳
    await page.unroute('**/api/conversations/*/messages/*/execution');
    for(let index=0;index<50;index++)await post(`api/conversations/${firstWork.conversation.id}/submissions`,{mode:'work',task_id:first.id,content:`H05 locator ${index}`,submission_key:crypto.randomUUID()});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.reload();await open(page,'H05 first work');
    const asks=(await get(`api/conversations/${firstWork.conversation.id}/messages`)).filter(row=>row.role==='user').length;
    await page.waitForFunction(count=>document.querySelectorAll('.conversation-map__list button').length===count,asks);
    // 先画最后几条，前面的随后补齐
    await page.waitForFunction(count=>document.querySelectorAll('.chat-turn--user').length===count,asks);
    const jump=async text=>{await rail.hover();await rail.getByRole('button',{name:text,exact:true}).click();await page.mouse.move(700,450);
      await page.waitForFunction(want=>{const row=[...document.querySelectorAll('.chat-turn--user')].find(node=>node.textContent.includes(want)),box=row?.getBoundingClientRect();return Boolean(box)&&box.bottom>0&&box.top<innerHeight;},text);};
    // 目录也要能只用键盘打开：记下结果，放到最后一起断言，不挡住后面的段
    await page.mouse.move(700,450);await page.keyboard.press('Shift');
    keyboardMap=await rail.locator('button').first().evaluate(node=>{node.focus();return document.activeElement===node;});
    await jump('H05 locator 25');await jump('H05 first work');await jump('H05 locator 49');
    assert.ok(!(await page.locator('.conversation-screen').textContent()).includes('FOREIGN_SYNTHETIC_SUMMARY'));

    // 聊天里补充一句、停下、草稿还在；出错后重试只算一次
    await go(page,'home');await send(page,'LONG H05 chat stop');
    const stop=page.getByRole('button',{name:'停止执行',exact:true});await stop.waitFor();assert.equal(await stop.count(),1);
    await input(page).fill('H05 chat steer');await page.getByRole('button',{name:'补充一句',exact:true}).click();
    await page.locator('.chat-turn--user').getByText('H05 chat steer',{exact:true}).waitFor();
    await input(page).fill('H05 chat draft after stop');await stop.click();await note(page,'停下了').waitFor();
    assert.equal(await input(page).inputValue(),'H05 chat draft after stop');assert.equal(await stop.count(),0);
    assert.equal(await page.getByRole('button',{name:'发送',exact:true}).isEnabled(),true);
    const tasks=(await get('api/tasks')).length;
    const stopped=(await get('api/conversations')).find(row=>row.title.startsWith('LONG H05 chat'));
    const said=await get(`api/conversations/${stopped.id}/messages`);
    assert.equal(said.filter(row=>row.role==='user'&&!row.run_id).length,1);assert.equal(said.filter(row=>row.role==='user'&&row.run_id&&row.content==='H05 chat steer').length,1);
    await send(page,'RPC_ERROR');
    const retry=page.getByRole('button',{name:'重试',exact:true});await retry.waitFor();
    await input(page).fill('H05 draft after retry');
    let retries=0;await page.route('**/api/conversations/*/submissions',route=>{retries++;return route.continue();});
    await retry.dblclick();await page.waitForFunction(()=>[...document.querySelectorAll('.chat-turn--user')].filter(node=>node.textContent.trim().startsWith('RPC_ERROR')).length===2);
    await retry.waitFor();assert.equal(retries,1,'Repeated retry started duplicate submissions');
    assert.equal(await input(page).inputValue(),'H05 draft after retry');
    assert.equal((await get('api/tasks')).length,tasks,'Retrying chat created a work task');
  });

  await run('h05-mobile-navigation-draft-preservation',390,async({page,post,get,patch})=>{
    assert.ok(await page.evaluate(()=>matchMedia('(pointer: coarse)').matches));
    const project=(await get('api/projects'))[0];
    await patch(`api/projects/${project.id}`,{title:'P'.repeat(200),revision:project.revision});
    const touch=await workOf(post,'H05 touch context','H05 touch context');await finish(page,post,touch);
    const drawer=async()=>{await page.getByRole('button',{name:'打开导航',exact:true}).tap();await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().x>=0);};
    await page.reload();await drawer();await open(page,'H05 touch context');
    await page.locator('.chat-turn--assistant').waitFor();
    await page.getByLabel('H05 touch context，点开改名、归到项目或归档',{exact:true}).tap();await option(page,'资料和用量');
    const facts=sheet(page,'资料和用量');await facts.getByText('0.2%',{exact:true}).waitFor();
    await page.keyboard.press('Escape');await facts.waitFor({state:'detached'});
    // 手机上不用悬停就能点到会话操作
    await drawer();
    const actions=page.getByLabel('H05 touch context会话操作',{exact:true});
    assert.ok(await actions.evaluate(node=>{const r=node.getBoundingClientRect();return node.checkVisibility({visibilityProperty:true,opacityProperty:true})&&r.width>=24&&r.height>=24;}),'Touch conversation actions must not depend on hover');
    await actions.tap();await page.locator('[popover]:popover-open button[data-option="project"]').tap();
    const long=page.locator('[popover]:popover-open button[data-option]').filter({hasText:'PPPP'});await long.waitFor();
    assert.ok(await long.evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}),'A long project name must fit inside the mobile submenu');
    await page.keyboard.press('Escape');await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('[popover]:popover-open'));
    if(await page.locator('.sidebar.is-mobile-open').count())await page.locator('.sidebar__close').tap();
    // 任务权限没了以后，之前慢回来的任务列表不能把任务放回来
    const old=gate();
    await page.route('**/api/tasks',async route=>{const response=await route.fetch();old.arrive();await old.held;await route.fulfill({response});});
    const focus=()=>page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await focus();await old.seen;
    await page.route('**/api/tasks',route=>route.fulfill({status:403,json:{detail:'Synthetic task access lost'}}));await focus();
    const unavailable=page.getByText('AI 工作暂时用不了，可以新开一个聊天',{exact:true});await unavailable.waitFor();
    old.release();await page.unrouteAll({behavior:'wait'});
    await unavailable.waitFor();
    await focus();await unavailable.waitFor({state:'detached'});
    // 模块读不到时，打了一半的字留着，也不能退到登录页
    await input(page).fill('H05 mobile unsaved draft\nsecond line');
    await page.route('**/api/tasks',route=>route.fulfill({status:404,json:{detail:'Synthetic task module unavailable'}}));await focus();
    await unavailable.waitFor();
    assert.equal(await input(page).inputValue(),'H05 mobile unsaved draft\nsecond line');
    assert.equal(await page.getByRole('main',{name:'登录搭子',exact:true}).count(),0);
    await page.unroute('**/api/tasks');await focus();await unavailable.waitFor({state:'detached'});
    // 发出去还没回执时任务权限没了：不能再去开始执行
    const accept=gate();let accepted,starts=0;
    await page.route('**/api/conversations/*/submissions',async route=>{const response=await route.fetch();accepted=await response.json();accept.arrive();await accept.held;await route.fulfill({response});});
    await page.route('**/api/conversations/*/messages/*/execution',route=>{if(route.request().method()==='POST')starts++;return route.continue();});
    await input(page).fill('H05 delayed work acceptance');await submit(page).tap();await accept.seen;
    await page.locator('.chat-turn--user').filter({hasText:'H05 delayed work acceptance'}).waitFor();
    assert.equal(await input(page).inputValue(),'','Work conversations also clear the composer before acceptance');
    await page.route('**/api/tasks',route=>route.fulfill({status:403,json:{detail:'Synthetic task module unavailable'}}));await focus();await unavailable.waitFor();
    accept.release();await page.waitForFunction(()=>document.querySelector('.composer__submit')?.getAttribute('aria-busy')!=='true');
    await input(page).fill('H05 mobile draft remains usable after module loss');
    assert.equal(starts,0);assert.equal((await get(`api/tasks/${accepted.task.id}/runs`)).length,1,'No new run after module loss');
    await page.unroute('**/api/tasks');
    await patch(`api/projects/${project.id}`,{title:'H05 later proposed name',revision:(await get('api/projects'))[0].revision});
  });

  await run('h05-legacy-admin-readonly-consumer',1440,async({page})=>{
    await go(page,'todo');await card(page,'历史合成目标').click();
    const detail=sheet(page,'历史合成目标');await detail.getByText('只能看',{exact:true}).waitFor();
    for(const name of ['开始任务','停止','通过','继续做','延伸任务'])assert.equal(await detail.getByRole('button',{name,exact:true}).count(),0,name);
    await detail.getByLabel('更多',{exact:true}).click();await option(page,'看来源聊天');
    await page.getByText('这是以前留下的聊天，只能看',{exact:true}).waitFor();
    assert.ok(await page.locator('.conversation-screen .composer textarea').evaluateAll(nodes=>nodes.every(node=>node.readOnly||node.disabled)));
    assert.equal(await page.locator('.conversation-screen .composer__submit:enabled').count(),0);
    assert.equal(await page.getByLabel('历史合成会话会话操作',{exact:true}).count(),0);
    assert.equal(await page.getByLabel(/^历史合成会话，点开/).count(),0);
  },'test-admin');

  await run('h05-identity-switch-never-submits-old-draft',1440,async({page,context,get,post,patch,origin})=>{
    const privateDraft='身份切换前的合成私有草稿';await input(page).fill(privateDraft);
    // 别的标签页换了登录：旧草稿不能记到新账号名下
    // 先扣住页面自己的读取，免得它抢先发现换了人，发送这一步就走不到了
    const reading=gate();
    await page.route('**/api/**',async route=>{if(route.request().method()==='GET')await reading.held;return route.continue();});
    await signIn(context.request,origin,'bob',process.env.H05_TEST_PASSWORD);
    const sent=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().includes('/api/conversation-submissions'));
    await submit(page).click();assert.ok((await sent).status()>=400,'The old actor must be rejected');
    reading.release();
    await page.locator('.profile-trigger').filter({hasText:'bob'}).waitFor();
    assert.deepEqual(await get('api/conversations'),[]);assert.deepEqual(await get('api/tasks'),[]);
    assert.equal(await input(page).inputValue(),'');await page.unroute('**/api/**');
    const projects={};
    for(const title of ['H05 sidebar A','H05 sidebar B']){
      projects[title]=await post('api/projects',{title});
      for(let index=0;index<7;index++)await post('api/conversations',{title:`${title} ${index}`,project_id:projects[title].id});
    }
    await post('api/conversations',{title:'H05 standalone filter'});
    await page.reload();await input(page).waitFor();
    const entry=title=>page.locator('.sidebar .project-entry').filter({has:page.getByText(title,{exact:true})});
    const a=entry('H05 sidebar A'),b=entry('H05 sidebar B');
    for(const project of [a,b]){const row=project.locator('.project-row');await row.waitFor();if(await row.getAttribute('aria-expanded')!=='true')await row.click();await visibleThreads(project,5);}
    await page.getByRole('button',{name:'展开显示H05 sidebar A会话',exact:true}).click();await visibleThreads(a,7);
    await page.getByRole('button',{name:'收起H05 sidebar A会话',exact:true}).click();await visibleThreads(a,5);
    await a.locator('.project-row').click();await visibleThreads(a,0);await visibleThreads(b,5);await a.locator('.project-row').click();await visibleThreads(a,5);
    const recent=page.locator('.sidebar-group').filter({has:page.getByRole('button',{name:/^(收起|展开)最近$/})});
    assert.deepEqual(await recent.locator('.conversation-row').allTextContents(),['H05 standalone filter']);
    await page.getByRole('button',{name:'收起最近',exact:true}).click();await recent.locator('.conversation-row').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'展开最近',exact:true}).click();await recent.locator('.conversation-row').waitFor();
    assert.ok(await page.locator('.app-shell').evaluate(node=>node.scrollHeight<=node.clientHeight),'Sidebar content must scroll inside the viewport');
    // 置顶、取消置顶、改名冲突
    const title='H05 sidebar A 6';
    // 置顶的会话在项目下也列着，取第一处
    const act=async(name,value)=>{const row=sideRow(page,name).first();await row.hover();await row.getByLabel(name+'会话操作',{exact:true}).click();await option(page,value);};
    const pinned=page.locator('.sidebar-group').filter({has:page.getByRole('button',{name:'收起置顶',exact:true})});
    await act(title,'置顶');await pinned.getByText(title,{exact:true}).waitFor();
    await act(title,'取消置顶');await pinned.waitFor({state:'detached'});
    await act(title,'置顶');await pinned.getByText(title,{exact:true}).waitFor();
    await act(title,'改名');
    const renaming=sheet(page,'改名'),field=renaming.getByLabel('聊天名字',{exact:true});
    await field.fill('H05 discarded name');await renaming.getByRole('button',{name:'取消',exact:true}).click();await renaming.waitFor({state:'detached'});
    const baseline=(await get('api/conversations')).find(value=>value.title===title);assert.ok(baseline);
    await act(title,'改名');await field.fill('H05 renamed pinned conversation');
    await patch(`api/conversations/${baseline.id}`,{title:'H05 concurrent conversation name',revision:baseline.revision});
    await renaming.getByRole('button',{name:'存下来',exact:true}).click();
    await page.getByText('没有改成，再试一次',{exact:true}).first().waitFor();
    assert.equal((await get('api/conversations')).find(value=>value.id===baseline.id).title,'H05 concurrent conversation name','A rename must not overwrite a newer revision');
    await page.reload();await input(page).waitFor();
    await act('H05 concurrent conversation name','改名');await field.fill('H05 renamed pinned conversation');await field.press('Enter');
    const renamed='H05 renamed pinned conversation';
    await pinned.getByText(renamed,{exact:true}).waitFor();await page.reload();await pinned.getByText(renamed,{exact:true}).waitFor();
    // 归档能撤销，没发的字不丢
    await open(page,renamed);await page.getByLabel(`${renamed}，点开改名、归到项目或归档`,{exact:true}).waitFor();
    await input(page).fill('H05 draft before archive');
    await act(renamed,'归档');await sideRow(page,renamed).first().waitFor({state:'detached'});
    await page.getByRole('button',{name:'撤销',exact:true}).first().click();await sideRow(page,renamed).first().waitFor();
    await open(page,renamed);await page.getByLabel(`${renamed}，点开改名、归到项目或归档`,{exact:true}).waitFor();
    assert.equal(await input(page).inputValue(),'H05 draft before archive');await input(page).fill('');
    await act(renamed,'归档');await sideRow(page,renamed).first().waitFor({state:'detached'});
    await page.getByRole('button',{name:'搜索',exact:true}).first().click();
    const search=sheet(page,'搜索');await search.getByRole('combobox').fill(renamed);
    await search.getByRole('option').filter({hasText:renamed}).waitFor({state:'detached'});
    assert.equal(await search.getByRole('option').filter({hasText:renamed}).count(),0,'Archived conversations leave search');
    await page.keyboard.press('Escape');await search.waitFor({state:'detached'});
    await openProject(page,'H05 sidebar A');
    await page.locator('.project-page').getByRole('button',{name:'看全部 6 个',exact:true}).click();await page.locator('.project-page').getByText('H05 sidebar A 5',{exact:true}).waitFor();
    assert.equal(await page.locator('.project-page').getByText(renamed,{exact:true}).count(),0,'Archived conversations leave the project page');

    // 设置里的「归档的聊天」
    const archives=()=>menu(page,'最近列表操作','归档的聊天');
    await archives();
    const settings=page.locator('dialog.window--settings'),find=settings.getByLabel('搜索聊天名称',{exact:true});
    await find.fill('no matching synthetic conversation');await settings.locator('.ar-row').first().waitFor({state:'detached'});
    await find.fill('H05 renamed');await settings.locator('.ar-row').filter({hasText:renamed}).click();
    await settings.getByText('此聊天没有内容',{exact:true}).waitFor();await find.fill('');
    const confirm=name=>page.getByRole('dialog',{name,exact:typeof name==='string'});
    await settings.getByRole('button',{name:'永久删除：'+renamed,exact:true}).click();
    const asking=confirm(/^永久删除「H05 renamed/);await asking.getByRole('button',{name:'取消',exact:true}).click();await asking.waitFor({state:'detached'});
    await settings.getByRole('button',{name:'恢复：'+renamed,exact:true}).click();
    await settings.getByText('暂无归档的聊天',{exact:true}).waitFor();
    await settings.getByRole('button',{name:'关闭',exact:true}).click();await settings.waitFor({state:'detached'});
    await sideRow(page,renamed).first().waitFor();
    const restored=(await get('api/conversations')).find(value=>value.title===renamed);
    assert.equal(restored.archived,false);assert.equal(restored.pinned,true);assert.ok(restored.project_id);

    // 删除的回执丢了：以服务器为准，不复活、不让删第二次
    const make=async name=>{const made=await post('api/conversations',{title:name});await patch(`api/conversations/${made.id}`,{archived:true,revision:made.revision});return made;};
    const disposable=await make('H05 disposable archive');
    await page.reload();await input(page).waitFor();await archives();
    let deletes=0;
    await page.route('**/api/conversations/*',async route=>{if(route.request().method()==='DELETE'){deletes++;assert.equal((await route.fetch()).status(),204);return route.abort('connectionclosed');}return route.continue();});
    await settings.getByRole('button',{name:'永久删除：H05 disposable archive',exact:true}).click();
    await confirm(/^永久删除「H05 disposable/).getByRole('button',{name:'永久删除',exact:true}).click();
    await settings.getByText('暂无归档的聊天',{exact:true}).waitFor();await page.unroute('**/api/conversations/*');
    assert.equal(deletes,1);assert.ok(!(await get('api/conversations')).some(value=>value.id===disposable.id));

    // 批量删除：先只删搜索结果，再全部删除；单个失败不影响其余，没归档的留着
    const kept=(await get('api/conversations')).filter(value=>!value.archived).map(value=>value.id).sort();
    for(const name of ['H05 bulk alpha one','H05 bulk alpha two','H05 bulk beta one','H05 bulk beta two','H05 bulk beta three'])await make(name);
    const left=async()=>(await get('api/conversations')).filter(value=>value.archived).map(value=>value.title).sort();
    await settings.getByRole('button',{name:'关闭',exact:true}).click();await page.reload();await input(page).waitFor();await archives();
    await settings.locator('.ar-row').nth(4).waitFor();
    await find.fill('alpha');await settings.getByRole('button',{name:'删除这 2 个',exact:true}).click();
    const clearing=confirm('永久删除名称包含「alpha」的 2 个聊天？');
    await clearing.getByRole('button',{name:'取消',exact:true}).click();await clearing.waitFor({state:'detached'});assert.equal((await left()).length,5);
    await settings.getByRole('button',{name:'删除这 2 个',exact:true}).click();await clearing.getByRole('button',{name:'永久删除',exact:true}).click();
    await page.getByText('已删除 2 个',{exact:true}).first().waitFor();
    await page.waitForFunction(async()=>(await(await fetch('/api/conversations')).json()).filter(value=>value.archived).length===3);
    assert.deepEqual(await left(),['H05 bulk beta one','H05 bulk beta three','H05 bulk beta two']);
    await find.fill('');
    const clear=gate();let requests=0;
    await page.route('**/api/conversations/*',async route=>{
      if(route.request().method()!=='DELETE')return route.continue();
      if(++requests===1){await clear.held;return route.fulfill({status:409,json:{detail:'Stop the active run before deleting the conversation'}});}
      return route.continue();
    });
    await settings.getByRole('button',{name:'全部删除',exact:true}).click();
    await confirm('永久删除全部 3 个归档的聊天？').getByRole('button',{name:'永久删除',exact:true}).click();
    await page.getByText('正在删除 1 / 3').waitFor();clear.release();
    await page.getByText('已删除 2 个；1 个未删除，正在运行的需先停止',{exact:true}).first().waitFor();
    assert.equal((await left()).length,1);await page.unroute('**/api/conversations/*');
    await settings.locator('.ar-row').first().waitFor();assert.equal(await settings.locator('.ar-row').count(),1);
    await page.setViewportSize({width:390,height:900});assert.ok(await noOverflow(page));
    await page.screenshot({path:output+'/390-settings-archives.png'});await page.setViewportSize({width:1440,height:900});
    await settings.getByRole('button',{name:'关闭',exact:true}).click();await settings.waitFor({state:'detached'});
    assert.deepEqual((await get('api/conversations')).filter(value=>!value.archived).map(value=>value.id).sort(),kept);
  });

  await run('h05-task-panel-drag',1440,async({page,post,get})=>{
    const add=async content=>(await workOf(post,content,content)).task;
    const long=await add('LONG drag start and stop'),short=await add('Drag to accept');
    const total=(await get('api/tasks')).length;
    await page.reload();await go(page,'todo');
    const column=name=>board(page).locator(`.wm-column[data-stage="${name}"]`),inColumn=(task,name)=>column(name).locator('.wm-card').filter({hasText:task.objective});
    const drag=async(task,name)=>{await card(page,task.objective).and(page.locator('[draggable="true"]')).dragTo(column(name).locator('h3'));await page.locator('.drag-card').waitFor({state:'detached'});};
    const status=(task,wanted)=>page.waitForFunction(async([id,want])=>(await(await fetch('/api/tasks/'+id)).json()).status===want,[task.id,wanted]);
    const said=text=>page.getByText(text,{exact:true}).first().waitFor();
    await card(page,long.objective).waitFor();
    // 放不进去：说明原因，不发请求
    let writes=0;page.on('request',request=>{if(request.method()!=='GET'&&/conversations|tasks/.test(request.url()))writes++;});
    await drag(long,'已完成');await said('AI 做完、你通过以后才算完成');
    assert.equal(writes,0);assert.equal(await inColumn(long,'待执行').count(),1);
    // 拿起对准能放的列：先写清松手会做什么
    const from=await card(page,long.objective).boundingBox(),to=await column('处理中').boundingBox();
    await page.mouse.move(from.x+30,from.y+30);await page.mouse.down();await page.mouse.move(from.x+44,from.y+34,{steps:4});
    await page.mouse.move(to.x+60,to.y+120,{steps:10});await page.mouse.move(to.x+62,to.y+120);
    await column('处理中').getByText('松开，开始任务',{exact:true}).waitFor();
    await page.mouse.up();await inColumn(long,'处理中').waitFor();await status(long,'running');
    assert.equal(await page.locator('dialog.wd').count(),0,'Dragging does not open the detail');
    await drag(long,'待验收');await said('AI 做完会自己到「待验收」');
    await drag(long,'待跟进');await status(long,'stopped');await inColumn(long,'待跟进').getByText('已停止',{exact:true}).waitFor();
    // 停下再继续：同一个任务、同一段聊天，只多一句话和一次运行
    await drag(long,'处理中');await inColumn(long,'处理中').waitFor();
    await page.waitForFunction(async id=>(await(await fetch(`/api/tasks/${id}/runs`)).json()).length===2,long.id);
    assert.deepEqual((await get(`api/conversations/${long.conversation_id}/messages`)).filter(row=>row.role==='user').map(row=>[row.content,row.task_id]),[[long.objective,long.id],['请从停下的地方继续。',long.id]]);
    // 做完的拖到「已完成」就是通过
    await drag(short,'处理中');await status(short,'review');await inColumn(short,'待验收').waitFor();
    await drag(short,'已完成');await status(short,'completed');await inColumn(short,'已完成').waitFor();
    assert.ok((await get(`api/tasks/${short.id}/runs`)).at(-1).accepted_at);
    await drag(short,'处理中');await said('已经完成了，要接着做就点开它');
    assert.equal((await get('api/tasks')).length,total,'Dragging never creates another task');
    await drag(long,'待跟进');await status(long,'stopped');
  });

  await run('h05-acceptance-busy-task-selection-and-actor',1440,async({page,post,get,origin})=>{
    const made=await workOf(post,'H05 busy acceptance task','H05 busy acceptance task');await finish(page,post,made);
    await workOf(post,'H05 busy other task','H05 busy other task');
    const actor=(await get('api/me')).id;let actorChecks=0;const wrong=[];
    page.on('request',request=>{if(!/\/messages\/[^/]+\/execution$|\/acceptance$/.test(new URL(request.url()).pathname))return;actorChecks++;if(request.headers()['x-workspace-actor']!==actor)wrong.push(request.url());});
    await page.reload();await go(page,'todo');
    await page.route('**/api/conversations/*/messages/*/execution',route=>route.fulfill({status:404,json:{detail:'Synthetic single execution missing'}}));
    await card(page,'H05 busy acceptance task').click();
    const detail=sheet(page,'H05 busy acceptance task'),pass=detail.getByRole('button',{name:'通过',exact:true});
    // 一条消息读不到，只收起这一件，别的任务都还在
    await page.getByText('这件事已经不在了',{exact:true}).first().waitFor();await detail.waitFor({state:'detached'});
    assert.equal(await card(page,'H05 busy other task').count(),1,'A single execution 404 must not clear all tasks');
    await page.unroute('**/api/conversations/*/messages/*/execution');
    await card(page,'H05 busy acceptance task').click();await pass.waitFor();
    // 通过还没回执：连点也只发一次
    const accept=gate();let acceptances=0;
    await page.route('**/api/tasks/*/acceptance',async route=>{acceptances++;const response=await route.fetch();assert.equal(response.status(),200);accept.arrive();await accept.held;return route.fulfill({response});});
    await pass.dblclick();await accept.seen;
    await detail.locator('.wd-foot .done-button[aria-busy="true"]').waitFor();
    accept.release();await detail.waitFor({state:'detached'});
    assert.equal(acceptances,1);assert.ok(actorChecks>0);assert.deepEqual(wrong,[]);
    await page.unroute('**/api/tasks/*/acceptance');
    assert.equal((await get(`api/tasks/${made.task.id}`)).status,'completed');
    // 移除项目：先问；回执丢了也只发一次；里面的聊天和任务留着
    const project=await post('api/projects',{title:'H05 removal-only synthetic project'});
    const retained=await workOf(post,'H05 retained project source','H05 retained project objective',{project_id:project.id});
    await page.reload();await openProject(page,project.title);
    await menu(page,'项目设置','移除项目');
    const removing=page.getByRole('alertdialog',{name:`移除「${project.title}」？`,exact:true});await removing.getByText(/聊天和文件都会留着/).waitFor();
    await removing.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal((await get('api/projects')).find(row=>row.id===project.id).removed,false);
    let removals=0;await page.route(`**/api/projects/${project.id}`,async route=>{if(route.request().method()==='PATCH'&&route.request().postDataJSON().removed){assert.equal(route.request().headers()['x-workspace-actor'],actor);removals++;assert.equal((await route.fetch()).status(),200);return route.abort('connectionclosed');}return route.continue();});
    await menu(page,'项目设置','移除项目');await removing.getByRole('button',{name:'移除',exact:true}).click();
    // 回执丢了就去问服务器，不说反
    await page.getByText(`移除了「${project.title}」，聊天和文件都留着`,{exact:true}).first().waitFor();
    await page.locator('.sidebar .project-row').filter({hasText:project.title}).waitFor({state:'detached'});assert.equal(removals,1);
    assert.equal((await get(`api/tasks/${retained.task.id}`)).project_id,project.id);
    await page.reload();await open(page,retained.conversation.title);
    await page.locator('.chat-turn--user').filter({hasText:'H05 retained project objective'}).waitFor();
    assert.equal((await get('api/conversations')).find(row=>row.id===retained.conversation.id).project_id,project.id);
    // 移除掉的项目不能再归进去
    await page.getByLabel(`${retained.conversation.title}，点开改名、归到项目或归档`,{exact:true}).click();
    await page.locator('[popover]:popover-open button[data-option="project"]').click();
    await page.locator('[popover]:popover-open button[data-option]').filter({hasText:'新建项目'}).waitFor();
    assert.equal(await page.locator('[popover]:popover-open button[data-option]').filter({hasText:project.title}).count(),0);
  },'bob');

  await run('h07-personal-project-instructions-and-memory',390,async({page,get})=>{
    const drawer=async()=>{await page.getByRole('button',{name:'打开导航',exact:true}).first().click();await page.waitForFunction(()=>document.querySelector('.sidebar').getBoundingClientRect().x>=0);};
    await drawer();await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^设置/}).click();
    const settings=page.locator('dialog.window--settings'),back=()=>settings.getByRole('button',{name:'返回',exact:true}).click();
    await settings.getByRole('button',{name:'常规',exact:true}).click();
    for(const name of ['AI 配置','功能开关','用户和权限'])assert.equal(await settings.getByRole('button',{name,exact:true}).count(),0);
    await settings.getByRole('button',{name:/^个人记忆/}).click();
    for(const [name,key] of [['从聊天中记住','memory_enabled'],['回答时参考','memory_use'],['参考历史聊天','history_search']]){
      const one=settings.getByRole('switch',{name,exact:true});await one.waitFor();assert.equal(await one.getAttribute('aria-checked'),'true');
      for(const on of [false,true]){await one.click();await page.waitForFunction(async([field,want])=>(await(await fetch('/api/personalization')).json())[field]===want,[key,on]);await one.and(page.locator(`[aria-checked="${on}"]:enabled`)).waitFor();}
    }
    await settings.getByText('暂无个人记忆',{exact:true}).waitFor();
    assert.equal(await settings.getByRole('button',{name:/清除|导出/}).and(page.locator(':enabled')).count(),0,'Nothing to export or clear yet');
    await back();
    await settings.getByRole('button',{name:/^个人指令/}).click();
    const draft='# H07 saved rule\n\n- 使用简体中文。',personal=settings.getByLabel('个人指令内容',{exact:true});await personal.fill(draft);
    await back();
    const leaving=page.getByRole('alertdialog');await leaving.getByRole('button',{name:'继续编辑',exact:true}).click();assert.equal(await personal.inputValue(),draft);
    await settings.getByRole('button',{name:'保存',exact:true}).click();
    await page.getByText(/已保存/).first().waitFor();assert.equal((await get('api/personalization')).instructions,draft);
    await back();await settings.getByRole('button',{name:/^个人指令/}).waitFor();
    const shut=settings.getByRole('button',{name:'关闭',exact:true});if(!await shut.isVisible())await back();await shut.click();
    await settings.waitFor({state:'detached'});
    await drawer();await page.getByRole('button',{name:'新建项目',exact:true}).click();
    const creating=sheet(page,'新建项目');await creating.getByLabel('项目名称',{exact:true}).fill('H07 rule fixture');
    assert.ok(await noOverflow(page));
    await creating.getByRole('button',{name:'新建',exact:true}).click();await creating.waitFor({state:'detached'});
    await page.getByRole('heading',{name:'H07 rule fixture',exact:true}).waitFor();
    const saved=(await get('api/projects')).find(row=>row.title==='H07 rule fixture'),source=async()=>(await get(`api/projects/${saved.id}/instructions`)).source;
    assert.equal(await source(),'personal');
    const write=async text=>{await page.getByRole('button',{name:/^(写|编辑)说明$/}).click();await page.getByLabel('给 AI 的说明',{exact:true}).fill(text);await page.getByRole('button',{name:'存下来',exact:true}).click();await page.getByLabel('给 AI 的说明',{exact:true}).waitFor({state:'detached'});};
    await write('项目专用规则。');await page.locator('.project-page__notes').getByText('项目专用规则。',{exact:true}).waitFor();assert.equal(await source(),'project');
    // 清空说明就回到个人指令
    await write('');assert.equal(await source(),'personal');
  });

  await run('ai-config-budget-conflict-and-queue-draft',1440,async({page,get,context,origin})=>{
    let reads=0;const first=gate();
    await page.route('**/api/admin/ai-config',async route=>{reads++;await first.held;await route.continue();});
    await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^设置/}).click();
    const settings=page.locator('dialog.window--settings'),ai=settings.getByRole('button',{name:'AI 配置',exact:true});
    await ai.click();
    try{await settings.getByRole('tablist',{name:'AI 配置分类'}).waitFor();await settings.getByRole('status').filter({hasText:'正在读取'}).waitFor();}finally{first.release();}
    await settings.getByText('思考深度').first().waitFor();
    await settings.getByRole('button',{name:'常规',exact:true}).click();await ai.click();await settings.getByText('思考深度').first().waitFor();
    assert.equal(reads,1);
    await settings.getByRole('tab',{name:'预算和用量',exact:true}).click();
    await settings.getByRole('button',{name:'调整预算',exact:true}).click();
    const company=settings.getByLabel('公司每月预算',{exact:true});await company.fill('123.123456789012');
    const old=await get('api/admin/ai-config');
    assert.equal((await context.request.put(origin+'api/admin/ai-config/budget',{data:{revision:old.budget.revision,value:old.budget.value}})).status(),200);
    const save=settings.getByRole('button',{name:'保存',exact:true});await save.click();
    const latest=settings.getByRole('button',{name:'载入最新内容',exact:true});await latest.waitFor();assert.equal(await company.inputValue(),'123.123456789012');
    await latest.click();await latest.waitFor({state:'detached'});assert.equal(await company.inputValue(),'123.123456789012');
    await save.click();await page.getByText('预算已保存',{exact:true}).first().waitFor();
    assert.equal((await get('api/admin/ai-config')).budget.value.company_monthly_cny,'123.123456789012');
    // 改了没存就返回要先问；按 Esc 留下
    const back=settings.getByRole('button',{name:'返回',exact:true});await company.fill('124');await back.click();
    const asking=sheet(page,'离开前保存？');await asking.waitFor();await page.keyboard.press('Escape');await asking.waitFor({state:'detached'});
    assert.equal(await company.inputValue(),'124');
    await back.click();await asking.getByRole('button',{name:'不保存',exact:true}).click();
    assert.equal((await get('api/admin/ai-config')).budget.value.company_monthly_cny,'123.123456789012');
    await settings.getByRole('tab',{name:'运行情况',exact:true}).click();
    await settings.getByRole('button',{name:'立即更新',exact:true}).click();assert.equal(await save.count(),0);
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);
    assert.ok(await settings.evaluate(node=>node.scrollWidth<=node.clientWidth));
  },'test-admin');
  console.log(JSON.stringify(evidence));
  assert.ok(keyboardMap,'聊天目录用键盘打不开：里面的条目拿不到焦点');
}finally{await browser?.close();await server.close();}
