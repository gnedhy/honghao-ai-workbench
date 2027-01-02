import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {signIn} from './signed-in.mjs';
import path from 'node:path';

// No production proxy: pytest supplies an authenticated synthetic API on a random port.
const api = new URL(process.env.W8_TEST_API ?? '');
assert.equal(api.hostname, '127.0.0.1');
assert.ok(api.port && api.port !== '8000' && process.env.W8_TEST_PASSWORD);
const output = process.env.W8_OUTPUT_DIR ?? '.scratch/w8-ui';
mkdirSync(output, {recursive:true});
const entry = path.resolve('w8-app.tsx').replaceAll('\\', '/');
const server = await createServer({configFile:false,logLevel:'silent',optimizeDeps:{entries:['index.html']},cacheDir:output+'/vite-cache',plugins:[react(),{
 name:'w8-isolated-app',enforce:'pre',
 configureServer(instance){instance.middlewares.use(async(req,res,next)=>{
  const url=req.url.split('?')[0];
  if(req.method==='GET'&&url==='/api/conversations/activity')return next();
  if(url.startsWith('/api/')){res.statusCode=503;res.end('Isolated interception required');return;}
  if(url!=='/w8-app' && url!=='/w8-login')return next();
  res.setHeader('Content-Type','text/html');res.end(await instance.transformIndexHtml(url,`<html><body><div id="root"></div><script type="module" src="${url==='/w8-login'?'/src/main.tsx':'/w8-app.tsx'}"></script></body></html>`));
 });},
 resolveId(id){if(id==='/w8-app.tsx'||id===entry)return entry;},
 load(id){
  if(id===entry)return `import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import App from '/src/App';import {Toaster} from '/src/components/Toaster';import '/src/styles.css';
function Host({initial}){const [user,setUser]=useState(initial);window.w8User=setUser;return h(App,{currentUser:user,onUserChanged:setUser,onLogout:async()=>{await fetch('/api/logout',{method:'POST'});location.href='/w8-login'},onPasswordChanged:()=>{}})}
fetch('/api/me').then(r=>r.json()).then(initial=>{const root=createRoot(document.getElementById('root'));window.w8Unmount=()=>root.unmount();root.render([h(Host,{initial,key:'app'}),h(Toaster,{key:'toast'})]);});`;
 },
}],server:{watch:null,host:'127.0.0.1',port:0,hmr:false,proxy:{'/api/conversations/activity':api.origin}}});
const gate=()=>{let release;const promise=new Promise(resolve=>{release=resolve});return {promise,release}};
const evidence=[];let browser;
try{
 await server.listen();browser=await chromium.launch({headless:true});const origin=server.resolvedUrls.local[0];
 async function run(name,fault,check){
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(15000);
  if(fault==='unread-slow')await page.addInitScript(()=>{const start=window.setInterval.bind(window),stop=window.clearInterval.bind(window);window.w8Intervals=new Map();window.setInterval=(...args)=>{const id=start(...args);if(new Error().stack.includes("appFeedback"))window.w8Intervals.set(id,args[1]);return id};window.clearInterval=id=>{window.w8Intervals.delete(id);return stop(id)}});
  let unreadInitial=null;
  const pending=gate(),held=gate(),registryReady=gate(),errors=[],consoleErrors=[],requests=[],network=[];let closing=false,injected=false,feedbackReads=0,unreadReads=0;
  page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text())});
  page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)network.push(`${r.status()} ${new URL(r.url()).pathname}`)});
  const send=async(url,data,method='POST',status=200)=>{const r=await context.request.fetch(new URL(url,api).href,{method,data});assert.equal(r.status(),status,await r.text());return status===204?null:r.json()};
  const get=async url=>{const r=await context.request.get(new URL(url,api).href);assert.equal(r.status(),200,await r.text());return r.json()};
  // 登录并记成看过引导，返回当前账号
  const login=async(name='test-admin')=>{await signIn(context.request,api.href,name,process.env.W8_TEST_PASSWORD);return get('/api/me')};
  assert.equal((await get('/api/health')).environment,'test');
  const initial=await login(fault==='none'?'w8-none':'test-admin');
  if(['read-late','unread-failed'].includes(fault)){await login('w8-none');await send('/api/feedback',{kind:'问题反馈',text:fault==='read-late'?'W8 未读消息':'W8 待读消息'});await login();}
  await page.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());try{
   assert.equal(url.origin,new URL(origin).origin);
   if(fault==='chunk' && url.pathname==='/src/workbenches/AiresultsWorkbench.tsx'&&!injected){injected=true;return route.abort('failed');}
   const changelogData=fault.startsWith('changelog-data-');
   if(!injected&&fault.startsWith('changelog-')&&(changelogData?url.pathname==='/src/components/changelog.json'&&!url.search:url.pathname==='/src/settings/SettingsWindow.tsx')){injected=true;if(fault.endsWith('-failed'))return route.abort('failed');held.release();await pending.promise;}
   if(!url.pathname.startsWith('/api/'))return route.continue();
   requests.push({path:url.pathname,method:req.method(),body:req.postData()?req.postDataJSON():null});
   if(fault==='retry-late'&&url.pathname==='/api/modules')await registryReady.promise;
   if(url.pathname==='/api/feedback/unread')unreadReads++;
   if(url.pathname==='/api/feedback'&&req.method()==='GET')feedbackReads++;
   if(['modules-failed','benches-failed'].includes(fault)&&url.pathname===(fault==='modules-failed'?'/api/modules':'/api/workbenches')&&!injected){injected=true;return route.fulfill({status:503,json:{detail:'W8 合成状态读取失败'}})}
   if(fault==='unread-failed'&&url.pathname==='/api/feedback/unread'&&!injected){injected=true;return route.fulfill({status:503,json:{detail:'W8 合成未读失败'}})}
   if(fault==='feedback-failed'&&url.pathname==='/api/feedback'&&req.method()==='POST'&&!injected){injected=true;return route.fulfill({status:500,json:{detail:'W8 合成提交失败'}})}
   if(fault==='read-late'&&url.pathname.endsWith('/read')&&!injected){injected=true;held.release();await pending.promise;return route.fulfill({status:503,json:{detail:'W8 合成已读失败'}})}
   if(fault==='list-late'&&url.pathname==='/api/feedback'&&req.method()==='GET'&&feedbackReads===2){held.release();await pending.promise;return route.fulfill({status:503,json:{detail:'W8 旧列表失败'}})}
   if(fault==='retry-late'&&url.pathname==='/api/feedback'&&req.method()==='GET'){if(feedbackReads===1)return route.fulfill({status:503,json:{detail:'W8 首次列表失败'}});if(feedbackReads===2){held.release();await pending.promise;return route.fulfill({status:503,json:{detail:'W8 旧重试失败'}})}}
   // Keep the activity stream open until the browser disconnects. route.fetch buffers the entire response.
   if(req.method()==='GET'&&url.pathname==='/api/conversations/activity')return route.continue();
   // Forward the browser's same-origin request to the isolated API origin, preserving CSRF validation.
   const response=await route.fetch({url:new URL(url.pathname+url.search,api).href,headers:{...req.headers(),origin:api.origin}});
   if(url.pathname==='/api/workbenches'&&fault==='prototype')return route.fulfill({status:200,json:[{id:'airesults',mode:'prototype'}]});
   const hold=(fault==='list-order'&&url.pathname==='/api/feedback'&&req.method()==='GET'&&feedbackReads===1)||(fault==='feedback-unmount'&&url.pathname==='/api/feedback'&&req.method()==='POST')||(fault==='unread-slow'&&url.pathname==='/api/feedback/unread'&&!injected)||(fault==='identity'&&url.pathname==='/api/feedback/unread'&&!injected);
   if(hold){injected=true;held.release();await pending.promise;}
   await route.fulfill({response});
  }catch(error){if(!closing&&!req.failure())errors.push(error.message)}});
  try{
   if(fault==='unread-failed'){
    unreadInitial=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/feedback/unread');
    // Keep navigation/login failures visible instead of masking them with an unhandled close rejection.
    unreadInitial.catch(()=>{});
   }
   await page.goto(origin+(['login','changelog-failed'].includes(fault)?'w8-login':'w8-app'));await check({page,context,get,send,login,initial,pending,held,registryReady,requests,unreadInitial,unreadReads:()=>unreadReads});
   assert.deepEqual(errors,[]);
   await page.screenshot({path:`${output}/${name}.png`,fullPage:true});evidence.push({name,status:'passed',requests:requests.filter(r=>r.method!=='GET'),milliseconds:Math.round(performance.now()-started)});
  }catch(error){await page.screenshot({path:`${output}/${name}-failed.png`,fullPage:true});writeFileSync(`${output}/${name}-failed.txt`,await page.locator('body').innerText());writeFileSync(`${output}/${name}-failed-diagnostics.json`,JSON.stringify({errors,consoleErrors,network,requests},null,2));throw error;}
  finally{closing=true;pending.release();registryReady.release();await context.close();}
 }
 let started;
 const scenario=async(...args)=>{started=performance.now();await run(...args)};
 const phone=page=>page.viewportSize().width<=767;
 const goto=(page,id)=>(phone(page)?page.locator('.phone-nav').getByRole('button',{name:{home:'主页',apps:'应用'}[id],exact:true}):page.locator(`.sidebar [data-nav="${id}"]`)).click();
 const openCard=page=>page.getByRole('button',{name:'打开AI成果共享',exact:true});
 const opened=page=>page.locator('.page-tabs[aria-label="AI成果共享"]');
 async function enter(page){await goto(page,'apps');await openCard(page).click();await opened(page).waitFor();}
 const panel=page=>page.getByRole('dialog',{name:'意见反馈',exact:true});
 async function feedback(page){await page.locator('.sidebar-feedback').click();await panel(page).waitFor();}
 const compose=page=>panel(page).locator('.fk-write').click();
 const words=page=>panel(page).getByRole('textbox',{name:'反馈内容',exact:true});
 const back=page=>panel(page).getByRole('button',{name:'返回',exact:true}).click();
 const closeFeedback=async page=>{await panel(page).getByRole('button',{name:'关闭',exact:true}).click();await panel(page).waitFor({state:'detached'});};
 const row=(page,text)=>panel(page).getByRole('button').filter({hasText:text});
 const submit=page=>panel(page).getByRole('button',{name:'提交',exact:true}).click();
 const frames=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
 const settled=async(page,response)=>{await(await response).finished();await frames(page);};
 const answerTo=(page,path,method='GET')=>page.waitForResponse(r=>new URL(r.url()).pathname===path&&r.request().method()===method);
 const noFeature=page=>page.getByText('还没有开通功能',{exact:true}).waitFor();

 await scenario('module-failure-switch-and-real-reload','chunk',async({page})=>{
  await goto(page,'apps');await openCard(page).click();await page.getByText('AI成果共享没有打开',{exact:true}).waitFor();
  await goto(page,'home');await page.locator('.home-greeting').waitFor();
  await goto(page,'apps');await openCard(page).click();await page.getByText('AI成果共享没有打开',{exact:true}).waitFor();
  await page.getByRole('button',{name:'重新打开',exact:true}).click();await enter(page);
  assert.equal(await page.getByText('AI成果共享没有打开',{exact:true}).count(),0);
 });
 await scenario('module-status-failure-reload-recovers','modules-failed',async({page})=>{
  await page.getByRole('alert').filter({hasText:'没有读出来'}).waitFor();assert.equal(await page.locator('.sidebar [data-nav="apps"]').count(),0);
  await page.getByRole('button',{name:'再试一次',exact:true}).click();await goto(page,'apps');await openCard(page).waitFor();
 });
 await scenario('workbench-status-failure-reload-recovers','benches-failed',async({page})=>{
  await goto(page,'apps');await page.getByText('应用没有读出来',{exact:true}).waitFor();assert.equal(await openCard(page).count(),0);
  await page.getByRole('button',{name:'再试',exact:true}).click();await goto(page,'apps');await openCard(page).waitFor();
 });
 await scenario('prototype-stays-explicit-example','prototype',async({page,requests})=>{
  await goto(page,'apps');await page.locator('[data-app="airesults"]').waitFor();
  await page.getByText('还没开放',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'AI成果共享，还没开放',exact:true}).click({force:true});assert.equal(await opened(page).count(),0);
  assert.equal(requests.filter(r=>r.path.startsWith('/api/workbenches/')).length,0);assert.equal(await openCard(page).count(),0);
 });
 await scenario('off-and-no-scope-hide-real-modules','none',async({page,requests})=>{
  await noFeature(page);assert.equal(await openCard(page).count(),0);assert.equal(await page.locator('.sidebar [data-nav]').count(),0);
  assert.equal(requests.filter(r=>r.path.startsWith('/api/workbenches/')).length,0);
 });
 await scenario('actual-login-logout-clears-session-draft','login',async({page,login})=>{
  await page.locator('.home-greeting').waitFor();
  await feedback(page);await compose(page);await words(page).fill('W8 登录草稿');await closeFeedback(page);
  await page.locator('.profile-trigger').click();assert.equal(await page.getByRole('menuitem',{name:'退出登录'}).count(),0);
  await page.getByRole('menuitem',{name:/^我的账号/}).click();
  await page.getByRole('dialog',{name:'设置'}).getByRole('button',{name:'退出登录',exact:true}).click();
  await page.getByRole('dialog',{name:'退出登录？'}).getByRole('button',{name:'退出登录',exact:true}).click();
  await page.getByLabel('用户名',{exact:true}).fill('w8-none');await page.getByLabel('密码',{exact:true}).fill(process.env.W8_TEST_PASSWORD);
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await noFeature(page);await feedback(page);await compose(page);assert.equal(await words(page).inputValue(),'');
 });
 await scenario('identity-key-clears-draft-and-old-unread','identity',async({page,held,pending,initial,login})=>{
  await held.promise;await feedback(page);await compose(page);await words(page).fill('W8 旧身份草稿');
  const next=await login('w8-none');await page.evaluate(user=>window.w8User(user),next);
  const old=answerTo(page,'/api/feedback/unread');pending.release();await settled(page,old);
  await noFeature(page);assert.equal(await page.locator('.sidebar-feedback').getAttribute('aria-label'),'意见反馈');
  await feedback(page);await compose(page);assert.equal(await words(page).inputValue(),'');assert.notEqual(initial.id,next.id);
 });
 await scenario('feedback-close-reopen-error-retry-and-context','feedback-failed',async({page,requests})=>{
  await enter(page);await opened(page).getByRole('button',{name:'案例库',exact:true}).click();
  await feedback(page);await compose(page);await words(page).fill('W8 反馈保留');await closeFeedback(page);
  await feedback(page);await compose(page);assert.equal(await words(page).inputValue(),'W8 反馈保留');
  await submit(page);await panel(page).getByText('W8 合成提交失败',{exact:true}).waitFor();assert.equal(await words(page).inputValue(),'W8 反馈保留');
  await submit(page);await page.getByText('收到了，有结果会通知你').first().waitFor();
  const posts=requests.filter(r=>r.path==='/api/feedback'&&r.method==='POST');
  assert.equal(posts.length,2);assert.equal(posts.at(-1).body.context,'AI成果共享 / 案例库');
 });
 await scenario('feedback-latest-list-wins','list-order',async({page,get,send,held,pending})=>{
  await feedback(page);await held.promise;await send('/api/feedback',{kind:'功能建议',text:'W8 最新列表'},);
  await compose(page);await back(page);await row(page,'W8 最新列表').waitFor();
  pending.release();await page.waitForTimeout(200);assert.equal(await row(page,'W8 最新列表').count(),1);
  assert.ok((await get('/api/feedback')).some(r=>r.text==='W8 最新列表'));
 });
 await scenario('feedback-committed-old-save-cannot-clear-new-identity-draft','feedback-unmount',async({page,held,pending,login})=>{
  await feedback(page);await compose(page);await words(page).fill('W8 已提交旧反馈');await submit(page);await held.promise;
  const next=await login('w8-none');await page.evaluate(user=>window.w8User(user),next);
  await feedback(page);await compose(page);await words(page).fill('W8 新身份输入');
  pending.release();await page.waitForTimeout(200);assert.equal(await words(page).inputValue(),'W8 新身份输入');
 });
 await scenario('feedback-late-read-error-does-not-contaminate-next-view','read-late',async({page,held,pending})=>{
  await feedback(page);await row(page,'W8 未读消息').click();await held.promise;await back(page);await compose(page);
  const late=page.waitForResponse(r=>r.url().endsWith('/read'));pending.release();await settled(page,late);
  assert.equal(await panel(page).locator('.st-error, .st-trouble').count(),0);assert.equal(await words(page).inputValue(),'');
  // 没记成已读，回到列表仍标着新的
  await back(page);await row(page,'W8 未读消息').locator('.st-tag').waitFor();
 });
 await scenario('feedback-unread-singleflight-hidden-focus-and-unmount','unread-slow',async({page,held,pending,unreadReads})=>{
  await held.promise;await page.evaluate(()=>{for(let i=0;i<8;i++)window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(100);assert.equal(unreadReads(),1);
  const first=answerTo(page,'/api/feedback/unread');pending.release();await (await first).finished();await page.waitForTimeout(100);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(100);assert.equal(unreadReads(),1);
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'))});await page.waitForTimeout(150);assert.equal(unreadReads(),2);
  await page.waitForTimeout(30500);assert.equal(unreadReads(),3);
  assert.equal(await page.evaluate(()=>[...window.w8Intervals.values()].filter(delay=>delay===30000).length),1);
  await page.evaluate(()=>window.w8Unmount());await page.waitForFunction(()=>[...window.w8Intervals.values()].filter(delay=>delay===30000).length===0);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(100);assert.equal(unreadReads(),3);
 });
 await scenario('feedback-unread-failure-is-unknown-and-focus-recovers','unread-failed',async({page,get,unreadInitial})=>{
  const {count}=await get('/api/feedback/unread');assert.ok(count>0);
  await settled(page,unreadInitial);const entry=page.locator('.sidebar-feedback');
  assert.equal(await entry.getAttribute('aria-label'),'意见反馈');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.locator(`.sidebar-feedback[aria-label="意见反馈，${count} 条未读"]`).waitFor();
 });
 const settingsWindow=page=>page.getByRole('dialog',{name:'设置',exact:true});
 async function openSettings(page,tab){
  if(phone(page))await page.locator('.mobile-nav-trigger:visible').first().click();
  await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^设置/}).click();await settingsWindow(page).waitFor();
  if(tab)await settingsWindow(page).getByRole('navigation',{name:'设置分类'}).getByRole('button',{name:tab,exact:true}).click();
 }
 async function person(page,name){
  await openSettings(page,'用户和权限');
  const find=settingsWindow(page).getByRole('searchbox',{name:'搜索姓名、职位或部门'});await find.fill(name);
  await settingsWindow(page).locator('.pe-person',{hasText:name}).click();await find.fill('');
  return settingsWindow(page).locator('.pe-detail');
 }
 const level=(detail,name)=>detail.getByRole('radiogroup',{name:'AI成果共享的级别'}).getByRole('radio',{name,exact:true});
 const checked=locator=>locator.getAttribute('aria-checked');
 await scenario('settings-account-toggle-keeps-unsaved-permissions','',async({page,requests})=>{
  await openSettings(page,'用户和权限');
  await settingsWindow(page).getByRole('searchbox',{name:'搜索姓名、职位或部门'}).fill('W8 合成无权限');
  await settingsWindow(page).locator('.pe-person',{hasText:'W8 合成无权限'}).locator('.pe-tag',{hasText:'AI'}).waitFor();
  await settingsWindow(page).getByRole('searchbox',{name:'搜索姓名、职位或部门'}).fill('W8 合成查看者');
  await settingsWindow(page).locator('.pe-person',{hasText:'W8 合成查看者'}).click();
  const detail=settingsWindow(page).locator('.pe-detail');
  assert.equal(await detail.getByRole('switch',{name:'系统管理员',exact:true}).isEnabled(),true);
  await level(detail,'评审').click();
  const account=detail.getByRole('region',{name:'账号'}),stop=account.getByRole('button',{name:'停用',exact:true}),start=account.getByRole('button',{name:'启用',exact:true});
  const patches=()=>requests.filter(r=>r.method==='PATCH'&&r.path.startsWith('/api/users/')).length;
  // 停用前先确认；取消时什么都不变
  const disabling=page.getByRole('dialog',{name:'停用W8 合成查看者的账号？',exact:true});
  await stop.click();await disabling.getByRole('button',{name:'取消',exact:true}).click();await disabling.waitFor({state:'detached'});
  assert.equal(patches(),0);
  await stop.click();await disabling.getByRole('button',{name:'停用',exact:true}).click();
  await page.getByText('账号已停用').first().waitFor();await start.waitFor();assert.equal(await checked(level(detail,'评审')),'true');
  await start.click();await page.getByText('账号已启用').first().waitFor();assert.equal(await checked(level(detail,'评审')),'true');
  assert.equal(patches(),2);
  await detail.getByText('1 项未保存',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  const ask=page.getByRole('alertdialog');await ask.getByRole('button',{name:'继续编辑',exact:true}).click();await ask.waitFor({state:'detached'});
  assert.equal(await checked(level(detail,'评审')),'true');
 });
 await scenario('settings-feature-close-asks-first-and-keeps-children','',async({page,get,requests})=>{
  const saves=()=>requests.filter(r=>r.method!=='GET'&&r.path.startsWith('/api/admin/module-settings')).length;
  const waiting=async id=>(await get('/api/admin/module-settings')).modules.find(module=>module.id===id).pending_mode;
  await openSettings(page,'功能开关');const win=settingsWindow(page);
  const tasks=win.getByRole('switch',{name:'AI工作',exact:true});await tasks.waitFor();
  assert.equal(await checked(tasks),'true');
  await tasks.click();const closing=page.getByRole('dialog',{name:'关闭「AI工作」？',exact:true});
  await closing.getByRole('button',{name:'取消',exact:true}).click();await closing.waitFor({state:'detached'});
  assert.equal(saves(),0);assert.equal(await checked(tasks),'true');
  await tasks.click();await closing.getByRole('button',{name:'关闭',exact:true}).click();
  await win.getByText(/^1 项待重启生效/).waitFor();await win.getByText('重启后关闭',{exact:true}).first().waitFor();assert.equal(await waiting('tasks'),'off');
  // 恢复原状不用确认；撤回还没生效的启用也不用确认
  await tasks.click();await win.getByText(/项待重启生效/).waitFor({state:'detached'});assert.equal(await waiting('tasks'),'active');
  const plugins=win.getByRole('switch',{name:'插件总开关',exact:true}),skills=win.getByRole('switch',{name:'技能',exact:true});
  assert.equal(await checked(plugins),'false');assert.ok(await skills.isDisabled());await win.getByText('需先开启插件',{exact:true}).first().waitFor();
  const before=await waiting('skills');
  await plugins.click();await win.getByText(/^1 项待重启生效/).waitFor();assert.equal(await waiting('plugins'),'active');
  await plugins.click();await win.getByText(/项待重启生效/).waitFor({state:'detached'});
  assert.equal(await page.getByRole('dialog',{name:/^关闭「/}).count(),0);
  assert.deepEqual([await waiting('plugins'),await waiting('skills')],['off',before]);
  assert.equal(await win.getByRole('region',{name:'应用'}).getByRole('switch').count(),2);
 });
 await scenario('settings-color-mode-stays-on-this-device-and-follows-system','',async({page})=>{
  const dark=()=>page.evaluate(()=>document.documentElement.classList.contains('dark'));
  const pick=name=>page.getByRole('radiogroup',{name:/^外观/}).getByRole('radio',{name,exact:true});
  // 没选过时一直是浅色，不受系统深浅影响
  await page.emulateMedia({colorScheme:'dark'});await openSettings(page);
  assert.equal(await checked(pick('浅色')),'true');assert.equal(await dark(),false);
  await pick('深色').click();assert.equal(await dark(),true);
  await page.reload();await page.locator('.profile-trigger').waitFor();assert.equal(await dark(),true);
  await openSettings(page);assert.equal(await checked(pick('深色')),'true');
  await pick('跟随系统').click();assert.equal(await dark(),true);
  await page.emulateMedia({colorScheme:'light'});await page.waitForFunction(()=>!document.documentElement.classList.contains('dark'));
  await pick('浅色').click();await page.emulateMedia({colorScheme:'dark'});assert.equal(await dark(),false);
 });
 const changelog=JSON.parse(readFileSync('src/components/changelog.json','utf8')).sort((a,b)=>b.date.localeCompare(a.date));
 const newest=changelog[0].groups[0].title,oldest=changelog.at(-1).groups[0].title;
 const versions=page=>page.getByRole('navigation',{name:'版本'});
 await scenario('settings-changelog-expands-and-escape-steps-back','',async({page})=>{
  await openSettings(page,'关于搭子');const win=settingsWindow(page),list=versions(page).locator(':scope > div');
  await versions(page).getByRole('button').last().click();await win.getByText(oldest,{exact:false}).first().waitFor();
  assert.ok(await list.evaluate(node=>node.scrollTop>0));
  await win.getByRole('button',{name:'放大更新日志',exact:true}).click();
  await win.getByRole('heading',{name:'更新日志',exact:true,level:2}).waitFor();
  assert.equal(await win.getByRole('navigation',{name:'设置分类'}).count(),0);
  // 放大后看的还是刚才那一版
  await win.getByText(oldest,{exact:false}).first().waitFor();
  await page.keyboard.press('Escape');
  await win.getByRole('heading',{name:'关于搭子',exact:true,level:2}).waitFor();await win.getByRole('navigation',{name:'设置分类'}).waitFor();
  // 还原后光标回到原来那个按钮上，键盘能接着用
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='放大更新日志');
  await win.getByText(oldest,{exact:false}).first().waitFor();
  await page.keyboard.press('Escape');await win.waitFor({state:'detached'});
 });
 await scenario('access-confirm-previews-changes-and-notice-before-saving','',async({page,get,send,requests})=>{
  const viewer=(await get('/api/users')).find(user=>user.display_name==='W8 合成查看者');
  // 只在页面上当作已绑定企业微信；通知接口在这里拦下，不真的发送。
  const notices=[],asks=[];
  await page.route('**/api/users',async route=>route.request().method()==='GET'?route.fulfill({json:(await get('/api/users')).map(user=>user.id===viewer.id?{...user,wecom_userid:'w8-viewer'}:user)}):route.fallback());
  await page.route('**/access-notice',async route=>{notices.push({path:new URL(route.request().url()).pathname,body:route.request().postDataJSON()});await route.fulfill({status:204});});
  await page.route('**/access-notice/revise',async route=>{const body=route.request().postDataJSON();asks.push(body);await route.fulfill({json:{title:body.title,text:'W8 按标题改好的正文'}});});
  const patches=()=>requests.filter(r=>r.method==='PATCH'&&r.path==='/api/users/'+viewer.id).length;
  const detail=await person(page,'W8 合成查看者');await level(detail,'评审').click();
  const save=detail.getByRole('button',{name:'保存',exact:true}),dialog=page.locator('dialog.pe-confirm');
  await save.click();await dialog.waitFor();
  assert.match(await dialog.locator('.pe-changes').innerText(),/AI成果共享\s*提报 → 评审\s*调整/);
  await dialog.getByText(/修改 1 项/).waitFor();
  await dialog.getByRole('button',{name:'取消',exact:true}).click();await dialog.waitFor({state:'detached'});
  assert.equal(patches(),0);
  await save.click();await dialog.waitFor();
  const notify=dialog.getByRole('switch',{name:'发送企业微信通知'});
  assert.equal(await checked(notify),'false');await notify.click();
  const title=dialog.getByRole('textbox',{name:'通知标题',exact:true}),text=dialog.getByRole('textbox',{name:'通知内容',exact:true});
  assert.equal(await title.inputValue(),'你的权限有更新');
  await title.fill('W8 改过的标题');
  // 不写要求也能让 AI 改：只发标题和正文。
  await dialog.getByRole('button',{name:'AI 改写',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.pe-letter textarea')?.value==='W8 按标题改好的正文');
  assert.equal(asks.length,1);assert.equal(asks[0].title,'W8 改过的标题');assert.equal(asks[0].ask,'');
  assert.equal(await text.inputValue(),'W8 按标题改好的正文');
  assert.equal(patches(),0);assert.deepEqual(notices,[]);
  await dialog.getByRole('button',{name:'确定并通知',exact:true}).click();await dialog.waitFor({state:'detached'});
  await page.getByText('权限已保存，通知已发送').first().waitFor();
  assert.equal(patches(),1);assert.equal(notices.length,1);
  assert.equal(notices[0].path,`/api/users/${viewer.id}/access-notice`);assert.equal(notices[0].body.title,'W8 改过的标题');
  assert.equal((await get('/api/users')).find(user=>user.id===viewer.id).scope_levels.airesults,3);
  await send('/api/users/'+viewer.id,{scope_levels:viewer.scope_levels},'PATCH');
 });
 await scenario('profile-avatar-picker-saves-preset-avatar','',async({page})=>{
  await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^我的账号/}).click();
  const win=settingsWindow(page),face=win.locator('.ac-face img'),chooser=page.getByRole('dialog',{name:'更换头像'});
  await win.getByRole('button',{name:'更换头像',exact:true}).click();
  // 初始头像是随机的，碰巧就是 37 时换一个选。
  const pick=(await face.getAttribute('src')).endsWith('/037.webp')?38:37,picked=new RegExp(`/avatars/0${pick}\\.webp$`);
  let patched=false;
  page.on('request',r=>{if(new URL(r.url()).pathname==='/api/me/avatar')patched=true;});
  await chooser.getByRole('radiogroup',{name:'头像',exact:true}).getByRole('radio',{name:`头像 ${pick}`,exact:true}).click();
  await chooser.getByText('更换后',{exact:true}).waitFor();assert.equal(patched,false);
  const saved=answerTo(page,'/api/me/avatar','PATCH');
  await chooser.getByRole('button',{name:'使用此头像',exact:true}).click();
  assert.equal((await (await saved).json()).avatar_id,pick);
  await chooser.waitFor({state:'detached'});
  assert.match(await face.getAttribute('src'),picked);
  await win.getByRole('button',{name:'关闭',exact:true}).click();await win.waitFor({state:'detached'});
  assert.match(await page.locator('.profile-trigger img').getAttribute('src'),picked);
 });
 await scenario('feedback-old-list-failure-does-not-contaminate-compose','list-late',async({page,held,pending})=>{
  await feedback(page);await compose(page);await back(page);await held.promise;await compose(page);
  pending.release();await page.waitForTimeout(200);assert.equal(await page.getByText('W8 旧列表失败').count(),0);
 });
 await scenario('feedback-real-conflict-preserves-admin-input','',async({page,send,get})=>{
  const made=await send('/api/feedback',{kind:'问题反馈',text:'W8 管理冲突'},);
  await feedback(page);await row(page,'W8 管理冲突').click();
  const result=panel(page).getByRole('textbox',{name:'处理结果'}),keep=panel(page).getByRole('button',{name:'保存',exact:true});
  await panel(page).getByRole('radiogroup',{name:'处理状态'}).getByRole('radio',{name:'已处理',exact:true}).click();
  await result.fill('W8 我的结果');
  await send('/api/feedback/'+made.id,{revision:made.revision,status:'处理中',result:''},'PATCH');
  await keep.click();await panel(page).getByText('别的管理员刚改过这条。你写的还在，核对一下再保存。',{exact:true}).waitFor();
  assert.equal(await result.inputValue(),'W8 我的结果');
  await keep.click();await page.getByText(/^保存了/).first().waitFor();
  assert.equal((await get('/api/feedback')).find(r=>r.id===made.id).result,'W8 我的结果');
 });
 await scenario('feedback-old-retry-error-does-not-contaminate-compose','retry-late',async({page,get,held,pending,registryReady,requests})=>{
  await feedback(page);await panel(page).getByText('W8 首次列表失败').waitFor();
  const answers=panel(page).getByRole('radio',{name:'对回答的评价',exact:true});
  registryReady.release();await answers.waitFor();
  assert.equal(requests.filter(r=>r.path==='/api/feedback'&&r.method==='GET').length,1);
  await panel(page).getByRole('button',{name:'再试一次',exact:true}).click();await held.promise;
  await compose(page);pending.release();
  await page.waitForTimeout(200);assert.equal(await page.getByText('W8 旧重试失败').count(),0);

  // An answer detail that finishes after revocation cannot repopulate the ordinary feedback dialog.
  const item={id:'w8-answer',kind:'需改进',text:'W8 私有回答',context:'',created_at:'2026-01-01T00:00:00Z',status:'待处理'};
  await page.route('**/api/feedback/answers?*',route=>route.fulfill({json:[item]}));
  const received=gate(),answer=gate(),answered=gate();
  await page.route('**/api/feedback/answers/w8-answer/detail',async route=>{
    received.release();await answer.promise;
    try{await route.fulfill({json:{...item,question:'W8 私有问题',answer:'W8 私有详情'}});}finally{answered.release();}
  });
  try{
    await back(page);await answers.click();await row(page,item.text).click();await received.promise;
    const modules=await get('/api/modules');
    await page.route('**/api/modules',route=>route.fulfill({json:modules.filter(m=>m.id!=='chat')}));
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await panel(page).locator('.fk-write').waitFor();
    answer.release();await answered.promise;await frames(page);
    assert.ok(!(await panel(page).textContent()).includes('W8 私有'));
    assert.equal(await answers.count(),0);
  }finally{answer.release();}
 });
 const about=async page=>{await openSettings(page,'关于搭子');return settingsWindow(page);};
 // 读到前后，外框不跳；旧版本能翻到
 const readable=async(page,win,width)=>{
  if(width<=767){
   await win.getByText(newest,{exact:false}).first().waitFor();
   await win.getByRole('heading',{name:'以前的更新'}).locator('..').getByRole('button').last().click();
   await win.getByText(oldest,{exact:false}).first().waitFor();
  }else{
   await versions(page).getByRole('button').last().click();await win.getByText(oldest,{exact:false}).first().waitFor();
   assert.ok(await versions(page).locator(':scope > div').evaluate(node=>node.scrollHeight>node.clientHeight&&node.scrollTop>0));
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.ok(await win.evaluate(node=>node.getBoundingClientRect().right<=innerWidth));
 };
 const still=page=>page.waitForFunction(()=>!document.querySelector('.window--settings').getAnimations({subtree:true}).some(item=>item.playState==='running'&&Number.isFinite(item.effect.getComputedTiming().endTime)));
 for(const width of [1440,390])await scenario(`changelog-lazy-stable-${width}`,'changelog-slow',async({page,held,pending})=>{
  await page.setViewportSize({width,height:900});
  if(width<=767)await page.locator('.mobile-nav-trigger:visible').first().click();
  await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^设置/}).click();await held.promise;
  // 设置的代码还没到：页面照常可用，到了以后窗口自己出来
  assert.equal(await settingsWindow(page).count(),0);assert.ok(await page.locator('.home-greeting').isVisible());
  pending.release();await settingsWindow(page).waitFor();
  await settingsWindow(page).getByRole('navigation',{name:'设置分类'}).getByRole('button',{name:'关于搭子',exact:true}).click();
  await readable(page,settingsWindow(page),width);
 });
 for(const width of [1440,390])await scenario(`changelog-data-lazy-stable-${width}`,'changelog-data-slow',async({page,held,pending})=>{
  await page.setViewportSize({width,height:900});const win=await about(page);await held.promise;
  await win.getByText('正在读取更新日志',{exact:true}).waitFor();await still(page);
  const frame=win.locator(width<=767?'.ab-hero':'.sx-page > .sx-card'),before=await frame.boundingBox();
  pending.release();await win.getByText(newest,{exact:false}).first().waitFor();
  assert.deepEqual(await frame.boundingBox(),before);
  await readable(page,win,width);
 });
 await scenario('changelog-load-failure-reload-recovers','changelog-failed',async({page})=>{
  await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^设置/}).click();
  await page.locator('dialog[open], [role=alert], .toast').first().waitFor();
  assert.equal(await page.getByText('页面出了问题',{exact:true}).count(),0,'设置的代码没下载到时，整页不该跟着换成出错页');
  await page.reload();await page.locator('.profile-trigger').waitFor();await readable(page,await about(page),1440);
 });
 await scenario('changelog-data-load-failure-reload-recovers','changelog-data-failed',async({page})=>{
  const win=await about(page);await win.getByText('更新日志无法读取',{exact:true}).waitFor();
  await win.getByRole('button',{name:'重新加载',exact:true}).click();await readable(page,win,1440);
 });
 writeFileSync(`${output}/browser-results.json`,JSON.stringify(evidence,null,2));process.stdout.write(JSON.stringify(evidence));
}finally{await browser?.close();await server.close();}
