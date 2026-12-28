import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

// No production proxy: pytest supplies an authenticated synthetic API on a random port.
const api = new URL(process.env.W8_TEST_API ?? '');
assert.equal(api.hostname, '127.0.0.1');
assert.ok(api.port && api.port !== '8000' && process.env.W8_TEST_PASSWORD);
const red = process.env.W8_RED ?? '';
const output = process.env.W8_OUTPUT_DIR ?? `.scratch/w8-20261003/${red ? 'red-' + red : 'browser'}`;
mkdirSync(output, {recursive:true});
const entry = path.resolve('w8-app.tsx').replaceAll('\\', '/');
const original = new Set(['App.tsx','screens/WorkbenchScreen.tsx','components/Sidebar.tsx','components/SettingsDialog.tsx','components/FeedbackDialog.tsx','workbenches/WorkbenchModuleSlot.tsx']);
const server = await createServer({configFile:false,logLevel:'silent',optimizeDeps:{entries:['index.html']},cacheDir:'.scratch/w8-20261003/vite-cache',plugins:[react(),{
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
  const relative=path.relative(path.resolve('src'),id).replaceAll('\\','/');
  if(red && original.has(relative))return readFileSync(`.scratch/w8-20261003/before/src/${relative}`,'utf8');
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
  if(red && name!==({boundary:'module-failure-switch-and-real-reload',feedback:'feedback-latest-list-wins',identity:'identity-key-clears-draft-and-old-unread'})[red])return;
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();page.setDefaultTimeout(10000);
  if(fault==='unread-slow')await page.addInitScript(()=>{const start=window.setInterval.bind(window),stop=window.clearInterval.bind(window);window.w8Intervals=new Map();window.setInterval=(...args)=>{const id=start(...args);if(new Error().stack.includes("appFeedback"))window.w8Intervals.set(id,args[1]);return id};window.clearInterval=id=>{window.w8Intervals.delete(id);return stop(id)}});
  let unreadInitial=null;
  const pending=gate(),held=gate(),registryReady=gate(),errors=[],consoleErrors=[],requests=[],network=[];let closing=false,injected=false,feedbackReads=0,unreadReads=0;
  page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text())});
  page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)network.push(`${r.status()} ${new URL(r.url()).pathname}`)});
  const send=async(url,data,method='POST',status=200)=>{const r=await context.request.fetch(new URL(url,api).href,{method,data});assert.equal(r.status(),status,await r.text());return status===204?null:r.json()};
  const get=async url=>{const r=await context.request.get(new URL(url,api).href);assert.equal(r.status(),200,await r.text());return r.json()};
  const login=async(name='test-admin')=>send('/api/login',{username:name,password:process.env.W8_TEST_PASSWORD});
  assert.equal((await get('/api/health')).environment,'test');
  const initial=await login(fault==='none'?'w8-none':'test-admin');
  if(fault==='read-late'){await login('w8-none');await send('/api/feedback',{kind:'问题反馈',text:'W8 未读消息'});await login();}
  await page.route('**/*',async route=>{const req=route.request(),url=new URL(req.url());try{
   assert.equal(url.origin,new URL(origin).origin);
   if(fault==='chunk' && url.pathname==='/src/workbenches/AiresultsWorkbench.tsx'&&!injected){injected=true;return route.abort('failed');}
   const changelogData=fault.startsWith('changelog-data-');
   if(!injected&&fault.startsWith('changelog-')&&(changelogData?url.pathname==='/src/components/changelog.json'&&!url.search:url.pathname==='/src/components/Changelog.tsx')){injected=true;if(fault.endsWith('-failed'))return route.abort('failed');held.release();await pending.promise;}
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
   await page.goto(origin+(fault==='login'?'w8-login':'w8-app'));await check({page,context,get,send,login,initial,pending,held,registryReady,requests,unreadInitial,unreadReads:()=>unreadReads});
   assert.deepEqual(errors,[]);
   await page.screenshot({path:`${output}/${name}.png`,fullPage:true});evidence.push({name,status:'passed',requests:requests.filter(r=>r.method!=='GET'),milliseconds:Math.round(performance.now()-started)});
  }catch(error){await page.screenshot({path:`${output}/${name}-failed.png`,fullPage:true});writeFileSync(`${output}/${name}-failed.txt`,await page.locator('body').innerText());writeFileSync(`${output}/${name}-failed-diagnostics.json`,JSON.stringify({errors,consoleErrors,network,requests},null,2));throw error;}
  finally{closing=true;pending.release();registryReady.release();await context.close();}
 }
 let started;
 const scenario=async(...args)=>{started=performance.now();await run(...args)};
 const nav=page=>page.getByRole('navigation',{name:'主要导航'});
 async function setFixtureUser(page,user){
  // Permissions and the next identity refresh must describe the same synthetic account.
  await page.unroute('**/api/me');
  await page.route('**/api/me',route=>route.fulfill({json:user}));
  await page.evaluate(value=>window.w8User(value),user);
 }
 const workbenchHome=page=>nav(page).getByRole('button',{name:'工作台',exact:true}).click();
 async function enter(page,title){await workbenchHome(page);await page.locator('article,section').filter({hasText:title}).getByRole('button',{name:'进入',exact:true}).first().click();}
 async function feedback(page){await page.getByRole('button',{name:/^意见反馈/}).click();await page.getByRole('dialog',{name:/用户反馈|我的反馈|新建反馈/}).waitFor();}
 async function cancel(page){await page.getByRole('alertdialog').getByRole('button',{name:'继续编辑',exact:true}).click();}
 async function search(page,text){await page.locator('.sidebar-search').evaluate(el=>el.click());await page.getByRole('textbox',{name:'搜索全部内容'}).fill(text);await page.locator('.global-search__results button').first().click();}
 await scenario('module-failure-switch-and-real-reload','chunk',async({page})=>{await workbenchHome(page);await page.getByText(/AI成果共享加载失败/).waitFor();await nav(page).getByRole('button',{name:'新聊天',exact:true}).click();await workbenchHome(page);await page.getByText(/AI成果共享加载失败/).waitFor();await page.getByRole('button',{name:'重新加载页面',exact:true}).click();await workbenchHome(page);await page.getByRole('button',{name:'进入',exact:true}).waitFor();assert.equal(await page.getByRole('alert').filter({hasText:'加载失败'}).count(),0);});
 await scenario('module-status-failure-reload-recovers','modules-failed',async({page})=>{await page.getByText('模块状态不可用',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'进入',exact:true}).count(),0);await page.getByRole('button',{name:'重新加载页面',exact:true}).click();await workbenchHome(page);await page.getByRole('button',{name:'进入',exact:true}).waitFor();});
 await scenario('workbench-status-failure-reload-recovers','benches-failed',async({page})=>{await workbenchHome(page);await page.getByText('模块状态不可用',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'进入',exact:true}).count(),0);await page.getByRole('button',{name:'重新加载页面',exact:true}).click();await workbenchHome(page);await page.getByRole('button',{name:'进入',exact:true}).waitFor();});
 await scenario('prototype-stays-explicit-example','prototype',async({page,requests})=>{await workbenchHome(page);await page.getByText('当前为界面与业务结构原型，尚未开放使用。',{exact:true}).waitFor();assert.equal(requests.filter(r=>r.path.startsWith('/api/workbenches/')).length,0);assert.equal(await page.getByRole('button',{name:'进入',exact:true}).count(),0);});
 await scenario('off-and-no-scope-hide-real-modules','none',async({page,requests})=>{await page.getByText('暂无可用模块',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'进入',exact:true}).count(),0);assert.equal(requests.filter(r=>r.path.startsWith('/api/workbenches/')).length,0);});
 await scenario('actual-login-logout-clears-session-draft','login',async({page})=>{await page.locator('.new-conversation-empty h1').waitFor();await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();await page.getByRole('textbox',{name:'反馈内容',exact:true}).fill('W8 登录草稿');await page.getByRole('button',{name:'关闭反馈',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});await page.locator('.profile-trigger').click();assert.equal(await page.getByRole('menuitem',{name:'退出登录'}).count(),0);await page.getByRole('menuitem',{name:'我的账号',exact:true}).click();await page.getByRole('dialog',{name:'我的账号'}).getByRole('button',{name:'退出登录',exact:true}).click();await page.getByRole('textbox',{name:'用户名'}).fill('w8-none');await page.getByLabel('密码',{exact:true}).fill(process.env.W8_TEST_PASSWORD);await page.getByRole('button',{name:'登录',exact:true}).click();await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();assert.equal(await page.getByRole('textbox',{name:'反馈内容',exact:true}).inputValue(),'');});
 await scenario('identity-key-clears-draft-and-old-unread','identity',async({page,held,pending,initial,login})=>{await held.promise;await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();await page.getByRole('textbox',{name:'反馈内容',exact:true}).fill('W8 旧身份草稿');const next=await login('w8-none');await page.evaluate(user=>window.w8User(user),next);pending.release();await page.getByText('暂无可用模块',{exact:true}).waitFor();await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();assert.equal(await page.getByRole('textbox',{name:'反馈内容',exact:true}).inputValue(),'');assert.notEqual(initial.id,next.id);});
 await scenario('feedback-close-reopen-error-retry-and-context','feedback-failed',async({page,requests})=>{await enter(page,'AI成果共享');await page.getByRole('button',{name:'案例库',exact:true}).click();await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();await page.getByRole('textbox',{name:'反馈内容',exact:true}).fill('W8 反馈保留');await page.getByRole('button',{name:'关闭反馈',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});await feedback(page);assert.equal(await page.getByRole('textbox',{name:'反馈内容',exact:true}).inputValue(),'W8 反馈保留');await page.getByRole('button',{name:'提交反馈',exact:true}).click();await page.getByText('W8 合成提交失败',{exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:'反馈内容',exact:true}).inputValue(),'W8 反馈保留');await page.getByRole('button',{name:'提交反馈',exact:true}).click();await page.getByText('反馈已提交，处理结果会在「意见反馈」里通知你。',{exact:true}).waitFor();assert.equal(requests.filter(r=>r.path==='/api/feedback'&&r.method==='POST').at(-1).body.context,'AI成果共享 / 案例库');});
 await scenario('feedback-latest-list-wins','list-order',async({page,get,send,held,pending})=>{await feedback(page);await held.promise;await send('/api/feedback',{kind:'功能建议',text:'W8 最新列表'});await page.getByRole('button',{name:'新建反馈',exact:true}).click();await page.getByRole('button',{name:'返回列表',exact:true}).first().click();await page.getByRole('button').filter({hasText:'W8 最新列表'}).waitFor();pending.release();await page.waitForTimeout(200);assert.equal(await page.getByRole('button').filter({hasText:'W8 最新列表'}).count(),1);assert.ok((await get('/api/feedback')).some(r=>r.text==='W8 最新列表'));});
 await scenario('feedback-committed-old-save-cannot-clear-new-identity-draft','feedback-unmount',async({page,held,pending,login})=>{await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();await page.getByRole('textbox',{name:'反馈内容',exact:true}).fill('W8 已提交旧反馈');await page.getByRole('button',{name:'提交反馈',exact:true}).click();await held.promise;const next=await login('w8-none');await page.evaluate(user=>window.w8User(user),next);await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();await page.getByRole('textbox',{name:'反馈内容',exact:true}).fill('W8 新身份输入');pending.release();await page.waitForTimeout(200);assert.equal(await page.getByRole('textbox',{name:'反馈内容',exact:true}).inputValue(),'W8 新身份输入');});
 await scenario('feedback-late-read-error-does-not-contaminate-next-view','read-late',async({page,held,pending})=>{await feedback(page);await page.getByRole('button').filter({hasText:'W8 未读消息'}).click();await held.promise;await page.getByRole('button',{name:'返回列表',exact:true}).first().click();await page.getByRole('button',{name:'新建反馈',exact:true}).click();pending.release();await page.waitForTimeout(200);assert.equal(await page.getByText('未能标记已读，消息提醒已保留。',{exact:true}).count(),0);});
 await scenario('feedback-unread-singleflight-hidden-focus-and-unmount','unread-slow',async({page,held,pending,unreadReads})=>{await held.promise;await page.evaluate(()=>{for(let i=0;i<8;i++)window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(100);assert.equal(unreadReads(),1);const first=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/feedback/unread');pending.release();await (await first).finished();await page.waitForTimeout(100);await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(100);assert.equal(unreadReads(),1);await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'))});await page.waitForTimeout(150);assert.equal(unreadReads(),2);await page.waitForTimeout(30500);assert.equal(unreadReads(),3);assert.equal(await page.evaluate(()=>[...window.w8Intervals.values()].filter(delay=>delay===30000).length),1);await page.evaluate(()=>window.w8Unmount());await page.waitForFunction(()=>[...window.w8Intervals.values()].filter(delay=>delay===30000).length===0);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(100);assert.equal(unreadReads(),3);});
 await scenario('feedback-unread-failure-is-unknown-and-focus-recovers','unread-failed',async({page,unreadInitial})=>{await (await unreadInitial).finished();await page.getByRole('button',{name:'意见反馈',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'意见反馈',exact:true}).getAttribute('data-tooltip'),'意见反馈 · 未读状态暂不可用');await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.dataset.tooltip==='意见反馈'));assert.equal(await page.getByRole('button',{name:/^意见反馈/}).getAttribute('data-tooltip'),'意见反馈');});
 await scenario('settings-account-toggle-keeps-unsaved-permissions','',async({page,requests})=>{
   await page.locator('.profile-trigger').click();
   await page.getByRole('menuitem',{name:/系统设置/}).click();
   await page.getByRole('button',{name:'用户管理',exact:true}).click();
   await page.getByRole('button').filter({hasText:'W8 合成无权限'}).getByText('AI',{exact:true}).waitFor();
   await page.getByRole('button').filter({hasText:'W8 合成查看者'}).click();
   assert.equal(await page.getByRole('switch',{name:'系统管理员',exact:true}).isEnabled(),true);
   const access=page.locator('.permission-toggle-row').filter({has:page.getByRole('switch',{name:'AI成果共享使用权',exact:true})});
   const level=access.locator('summary[aria-label="业务权限"]');
   await level.click();
   await access.getByRole('button',{name:'评审',exact:true}).click();
   // 停用前先确认；取消时什么都不变
   const disabling=page.getByRole('alertdialog',{name:'停用这个账号？',exact:true});
   await page.getByRole('button',{name:'停用账号',exact:true}).click();
   await disabling.getByText('W8 合成查看者',{exact:true}).waitFor();
   await disabling.getByRole('button',{name:'取消',exact:true}).click();await disabling.waitFor({state:'detached'});
   assert.equal(requests.filter(r=>r.method==='PATCH'&&r.path.startsWith('/api/users/')).length,0);
   await page.getByRole('button',{name:'停用账号',exact:true}).click();
   await disabling.getByRole('button',{name:'停用账号',exact:true}).click();
   await page.getByText('账号已停用',{exact:true}).waitFor();
   assert.equal(await level.innerText(),'评审');
   await page.getByRole('button',{name:'启用账号',exact:true}).click();
   await page.getByText('账号已启用',{exact:true}).waitFor();
   assert.equal(await level.innerText(),'评审');
   await page.locator('.admin-save-bar').getByText(/项权限未保存$/).waitFor();
   await page.keyboard.press('Escape');
   await cancel(page);
   assert.equal(await level.innerText(),'评审');
 });
 await scenario('settings-feature-close-asks-first-and-keeps-children','',async({page,get,requests})=>{
   const saves=()=>requests.filter(r=>r.method!=='GET'&&r.path.startsWith('/api/admin/module-settings')).length;
   const pending=async id=>(await get('/api/admin/module-settings')).modules.find(module=>module.id===id).pending_mode;
   await page.locator('.profile-trigger').click();
   await page.getByRole('menuitem',{name:/系统设置/}).click();
   await page.getByRole('button',{name:'功能模块',exact:true}).click();
   const tasks=page.getByRole('switch',{name:'任务面板启用',exact:true});await tasks.waitFor();
   assert.equal(await tasks.getAttribute('aria-checked'),'true');
   await tasks.click();const closing=page.getByRole('alertdialog',{name:'关闭「任务面板」？',exact:true});
   await closing.getByRole('button',{name:'取消',exact:true}).click();await closing.waitFor({state:'detached'});
   assert.equal(saves(),0);assert.equal(await tasks.getAttribute('aria-checked'),'true');
   await tasks.click();await closing.getByRole('button',{name:'关闭功能',exact:true}).click();
   await page.getByText('1 项设置待重启生效',{exact:true}).waitFor();await page.getByText('待重启 · 当前启用',{exact:true}).waitFor();assert.equal(await pending('tasks'),'off');
   // 恢复原状不用确认；撤回还没生效的启用也不用确认
   await tasks.click();await page.getByText('1 项设置待重启生效',{exact:true}).waitFor({state:'detached'});assert.equal(await pending('tasks'),'active');
   const plugins=page.getByRole('switch',{name:'插件启用',exact:true}),skills=page.getByRole('switch',{name:'技能启用',exact:true});
   assert.ok(await skills.isDisabled());await page.getByText('随插件停用',{exact:true}).first().waitFor();
   await plugins.click();await page.getByText('待重启 · 当前关闭',{exact:false}).first().waitFor();
   await skills.click();await page.getByText('2 项设置待重启生效',{exact:true}).waitFor();
   await plugins.click();await page.getByText('1 项设置待重启生效',{exact:true}).waitFor();
   assert.equal(await page.getByRole('alertdialog').count(),0);assert.deepEqual([await pending('plugins'),await pending('skills')],['off','active']);
   await page.getByRole('tab',{name:'工作台',exact:true}).click();
   await page.getByRole('switch',{name:'AI成果共享启用',exact:true}).waitFor();assert.equal(await page.getByRole('switch').count(),2);
 });
 await scenario('settings-color-mode-stays-on-this-device-and-follows-system','',async({page})=>{
   const dark=()=>page.evaluate(()=>document.documentElement.classList.contains('dark'));
   const open=async()=>{await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/系统设置/}).click();};
   const pick=name=>page.getByRole('group',{name:'外观',exact:true}).getByRole('button',{name,exact:true});
   // 没选过时一直是浅色，不受系统深浅影响
   await page.emulateMedia({colorScheme:'dark'});await open();
   assert.equal(await pick('浅色').getAttribute('aria-pressed'),'true');assert.equal(await dark(),false);
   await pick('深色').click();assert.equal(await dark(),true);
   await page.reload();await page.locator('.profile-trigger').waitFor();assert.equal(await dark(),true);
   await open();assert.equal(await pick('深色').getAttribute('aria-pressed'),'true');
   await pick('跟随系统').click();assert.equal(await dark(),true);
   await page.emulateMedia({colorScheme:'light'});await page.waitForFunction(()=>!document.documentElement.classList.contains('dark'));
   await pick('浅色').click();await page.emulateMedia({colorScheme:'dark'});assert.equal(await dark(),false);
 });
 await scenario('settings-changelog-expands-and-escape-steps-back','',async({page})=>{
   await page.locator('.profile-trigger').click();
   await page.getByRole('menuitem',{name:/系统设置/}).click();
   await page.getByRole('button',{name:'关于系统',exact:true}).click();
   const settings=page.locator('dialog.settings-dialog'),list=settings.locator('.settings-timeline');
   await list.locator('.changelog-group').first().waitFor();
   await list.evaluate(node=>{node.scrollTop=400;});
   await settings.getByRole('button',{name:'放大更新日志',exact:true}).click();
   await settings.getByRole('heading',{name:'更新日志',exact:true,level:2}).waitFor();
   assert.equal(await settings.getByRole('navigation',{name:'设置分类'}).isVisible(),false);
   await page.waitForFunction(()=>Math.round(document.querySelector('dialog.settings-dialog').getBoundingClientRect().height)===880);
   assert.ok(await list.evaluate(node=>node.scrollTop>0));
   await page.keyboard.press('Escape');
   await settings.getByRole('heading',{name:'关于系统',exact:true}).waitFor();
   await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='放大更新日志');
   await page.waitForFunction(()=>Math.round(document.querySelector('dialog.settings-dialog').getBoundingClientRect().height)===726);
   assert.ok(await list.evaluate(node=>node.scrollTop>0));
   await page.keyboard.press('Escape');await settings.waitFor({state:'detached'});
 });
 await scenario('access-confirm-previews-changes-and-notice-before-saving','',async({page,get,send,requests})=>{
   const viewer=(await get('/api/users')).find(user=>user.display_name==='W8 合成查看者');
   // 只在页面上当作已绑定企业微信；通知接口在这里拦下，不真的发送。
   const notices=[];
   await page.route('**/api/users',async route=>route.request().method()==='GET'?route.fulfill({json:(await get('/api/users')).map(user=>user.id===viewer.id?{...user,wecom_userid:'w8-viewer'}:user)}):route.fallback());
   await page.route('**/access-notice',async route=>{notices.push({path:new URL(route.request().url()).pathname,body:route.request().postDataJSON()});await route.fulfill({status:204});});
   const patches=()=>requests.filter(r=>r.method==='PATCH'&&r.path==='/api/users/'+viewer.id).length;
   await page.locator('.profile-trigger').click();
   await page.getByRole('menuitem',{name:/系统设置/}).click();
   await page.getByRole('button',{name:'用户管理',exact:true}).click();
   await page.getByRole('button').filter({hasText:'W8 合成查看者'}).click();
   const access=page.locator('.permission-toggle-row').filter({has:page.getByRole('switch',{name:'AI成果共享使用权',exact:true})});
   await access.locator('summary[aria-label="业务权限"]').click();
   await access.getByRole('button',{name:'评审',exact:true}).click();
   const save=page.getByRole('button',{name:'保存授权',exact:true}),dialog=page.locator('dialog.access-confirm');
   await save.click();await dialog.waitFor();
   assert.match(await dialog.locator('li[data-mark="changed"]').innerText(),/AI成果共享\s*提报 → 评审/);
   assert.equal(await dialog.locator('.access-confirm__counts').innerText(),'新增 0、调整 1、取消 0');
   await dialog.getByRole('button',{name:'返回',exact:true}).click();await dialog.waitFor({state:'detached'});
   assert.equal(patches(),0);
   await save.click();await dialog.waitFor();
   const notify=dialog.getByRole('checkbox',{name:'发送企业微信通知'}),confirm=dialog.getByRole('button',{name:'确定',exact:true});
   assert.equal(await notify.isChecked(),false);
   // 弹窗不高过背后的设置窗口，屏幕够高时居中；展开通知后上边不动。
   const top=()=>dialog.evaluate(node=>node.offsetTop),room=await dialog.evaluate(node=>({behind:node.parentElement.closest('dialog').getBoundingClientRect().top,middle:(innerHeight-node.offsetHeight)/2,spare:innerHeight-node.offsetHeight-324}));
   const opened=await top();assert.ok(opened>=Math.floor(room.behind),`弹窗高过设置窗口：${opened} < ${room.behind}`);
   assert.ok(Math.abs(opened-Math.max(24,room.behind,Math.min(room.middle,room.spare)))<=1);
   await notify.check();
   // 展开后内容要真的看得见：透明度为 0 时元素仍算「可见」，所以直接看计算样式。
   await page.waitForFunction(()=>{const box=document.querySelector('.access-notice__collapse');return box&&getComputedStyle(box).opacity==='1'&&box.clientHeight>=box.firstElementChild.offsetHeight-1;});
   await dialog.getByText('你的工作台权限有更新',{exact:true}).waitFor();assert.equal(await top(),opened);
   await dialog.getByRole('button',{name:'编辑',exact:true}).click();
   const keep=dialog.getByRole('button',{name:'保存内容',exact:true});
   assert.equal(await confirm.isDisabled(),true);assert.equal(await keep.isDisabled(),true);
   await dialog.getByRole('textbox',{name:'通知标题',exact:true}).fill('W8 改过的标题');
   // 不写要求也能让 AI 改：只发标题和正文，改完不显示提示。
   const asks=[];await page.route('**/access-notice/revise',async route=>{const body=route.request().postDataJSON();asks.push(body);await route.fulfill({json:{title:body.title,text:'W8 按标题改好的正文'}});});
   // 弹窗高度还在变时按钮会移动，等停稳再点。
   const still=()=>page.waitForFunction(()=>!document.querySelector('.access-confirm').getAnimations({subtree:true}).some(item=>item instanceof CSSTransition));
   await still();await dialog.getByRole('button',{name:'AI 修改',exact:true}).click();await dialog.getByRole('button',{name:'让 AI 修改',exact:true}).click();
   await page.waitForFunction(()=>document.querySelector('.access-notice__edit textarea')?.value==='W8 按标题改好的正文');
   assert.equal(asks.length,1);assert.equal(asks[0].title,'W8 改过的标题');assert.equal(asks[0].ask,'');
   assert.equal(await dialog.locator('.access-notice__note').count(),0);await keep.click();
   await dialog.getByText('W8 改过的标题',{exact:true}).waitFor();
   assert.equal(patches(),0);assert.deepEqual(notices,[]);
   await still();await confirm.click();await dialog.waitFor({state:'detached'});
   assert.equal(patches(),1);assert.equal(notices.length,1);
   assert.equal(notices[0].path,`/api/users/${viewer.id}/access-notice`);assert.equal(notices[0].body.title,'W8 改过的标题');
   assert.equal((await get('/api/users')).find(user=>user.id===viewer.id).scope_levels.airesults,3);
   await send('/api/users/'+viewer.id,{scope_levels:viewer.scope_levels},'PATCH');
 });
 await scenario('profile-avatar-picker-saves-preset-avatar','',async({page})=>{
   await page.locator('.profile-trigger').click();
   await page.getByRole('menuitem',{name:'我的账号',exact:true}).click();
   await page.getByRole('button',{name:'更换头像',exact:true}).click();
   const chooser=page.getByRole('dialog',{name:'更换头像'});
   // 初始头像是随机的，碰巧就是 37 时换一个选。
   const pick=(await page.locator('.personal-profile__identity img').getAttribute('src')).endsWith('/037.webp')?38:37,picked=new RegExp(`/avatars/0${pick}\\.webp$`);
   let patched=false;
   page.on('request',r=>{if(new URL(r.url()).pathname==='/api/me/avatar')patched=true;});
   await chooser.getByRole('radiogroup',{name:'选择头像',exact:true}).getByRole('radio',{name:`头像 ${pick}`,exact:true}).click();
   assert.equal(await chooser.getByText('新头像预览',{exact:true}).count(),1);
   assert.equal(patched,false);
   const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/me/avatar'&&r.request().method()==='PATCH');
   await chooser.getByRole('button',{name:'使用这个头像',exact:true}).click();
   assert.equal((await (await saved).json()).avatar_id,pick);
   await chooser.waitFor({state:'hidden'});
   assert.match(await page.locator('.personal-profile__identity img').getAttribute('src'),picked);
   await page.getByRole('button',{name:'关闭我的账号',exact:true}).click();
   await page.getByRole('dialog',{name:'我的账号'}).waitFor({state:'hidden'});
   assert.match(await page.locator('.profile-trigger img').getAttribute('src'),picked);
 });
 await scenario('feedback-old-list-failure-does-not-contaminate-compose','list-late',async({page,held,pending})=>{await feedback(page);await page.getByRole('button',{name:'新建反馈',exact:true}).click();await page.getByRole('button',{name:'返回列表',exact:true}).first().click();await held.promise;await page.getByRole('button',{name:'新建反馈',exact:true}).click();pending.release();await page.waitForTimeout(200);assert.equal(await page.getByText('W8 旧列表失败',{exact:true}).count(),0);});
 await scenario('feedback-real-conflict-preserves-admin-input','',async({page,send,get})=>{const row=await send('/api/feedback',{kind:'问题反馈',text:'W8 管理冲突'});await feedback(page);await page.getByRole('button').filter({hasText:'W8 管理冲突'}).click();await page.getByRole('tablist',{name:'处理状态'}).getByRole('tab',{name:'已处理',exact:true}).click();await page.getByLabel('处理结果',{exact:false}).fill('W8 我的结果');await send('/api/feedback/'+row.id,{revision:row.revision,status:'处理中',result:''},'PATCH');await page.getByRole('button',{name:'保存处理',exact:true}).click();await page.getByText('该反馈已被其他管理员更新。你的输入已保留，请核对最新状态后再保存。',{exact:true}).waitFor();assert.equal(await page.getByLabel('处理结果',{exact:false}).inputValue(),'W8 我的结果');await page.getByRole('button',{name:'保存处理',exact:true}).click();await page.getByText('处理结果已保存。',{exact:true}).waitFor();assert.equal((await get('/api/feedback')).find(r=>r.id===row.id).result,'W8 我的结果');});
 await scenario('feedback-old-retry-error-does-not-contaminate-compose','retry-late',async({page,get,held,pending,registryReady,requests})=>{
   await feedback(page);await page.getByText('W8 首次列表失败',{exact:false}).waitFor();
   registryReady.release();await page.getByRole('tab',{name:'回答反馈'}).waitFor();
   assert.equal(requests.filter(r=>r.path==='/api/feedback'&&r.method==='GET').length,1);
   await page.getByRole('button',{name:'重试',exact:true}).click();await held.promise;
   await page.getByRole('button',{name:'新建反馈',exact:true}).click();pending.release();
   await page.waitForTimeout(200);assert.equal(await page.getByText('W8 旧重试失败',{exact:false}).count(),0);

   // An answer detail that finishes after revocation cannot repopulate the ordinary feedback dialog.
   const row={id:'w8-answer',kind:'需改进',text:'W8 私有回答',created_at:'2026-01-01',status:'已记录'};
   await page.route('**/api/feedback/answers?*',route=>route.fulfill({json:[row]}));
   const received=gate(),answer=gate(),answered=gate();
   await page.route('**/api/feedback/answers/w8-answer/detail',async route=>{
     received.release();await answer.promise;
     try{await route.fulfill({json:{...row,answer:'W8 私有详情'}});}finally{answered.release();}
   });
   try{
     await page.getByRole('button',{name:'返回列表',exact:true}).first().click();
     await page.getByRole('tab',{name:'回答反馈'}).click();await page.getByText(row.text,{exact:true}).click();await received.promise;
     const modules=await get('/api/modules');
     await page.route('**/api/modules',route=>route.fulfill({json:modules.filter(m=>m.id!=='chat')}));
     await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
     await page.getByRole('button',{name:'新建反馈',exact:true}).waitFor();
     answer.release();await answered.promise;await page.evaluate(()=>new Promise(requestAnimationFrame));
     assert.ok(!(await page.locator('.feedback-window').textContent()).includes('W8 私有'));
     assert.equal(await page.getByRole('tab',{name:'回答反馈'}).count(),0);
   }finally{answer.release();}
 });
 async function about(page){const navigation=page.getByRole('button',{name:'打开导航',exact:true});if(page.viewportSize().width<=767)await navigation.click();await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/系统设置/}).click();await page.getByRole('button',{name:'关于系统',exact:true}).click();}
 const stableChangelog=width=>async({page,held,pending})=>{
  await page.setViewportSize({width,height:900});await about(page);await held.promise;
  await page.getByText('正在读取更新日志…',{exact:true}).waitFor();await page.waitForTimeout(300);
  await page.evaluate(()=>Promise.race([Promise.allSettled(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)),new Promise(r=>setTimeout(r,1500))]));
  const timeline=page.getByRole('list',{name:'更新日志'}),before=await timeline.boundingBox();
  pending.release();await timeline.getByRole('button',{name:'查看更早的更新'}).click();await timeline.getByText('工作台读取提速',{exact:true}).waitFor();
  assert.deepEqual(await timeline.boundingBox(),before);
  await timeline.getByText('界面一致性',{exact:true}).scrollIntoViewIfNeeded();
  assert.ok(await timeline.evaluate(el=>el.scrollHeight>el.clientHeight&&el.scrollTop>0));
  assert.ok(await page.getByRole('heading',{name:'关于系统',exact:true}).last().isVisible());
  assert.ok(await timeline.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
 };
 for(const width of [1440,390])await scenario(`changelog-lazy-stable-${width}`,'changelog-slow',async context=>stableChangelog(width)(context));
 for(const width of [1440,390])await scenario(`changelog-data-lazy-stable-${width}`,'changelog-data-slow',async context=>stableChangelog(width)(context));
 const recoverChangelog=async({page})=>{
  await about(page);await page.getByText('更新日志暂时无法读取。',{exact:true}).waitFor();
  await page.getByRole('button',{name:'重新加载页面',exact:true}).click();await about(page);
  const timeline=page.getByRole('list',{name:'更新日志'});await timeline.getByRole('button',{name:'查看更早的更新'}).click();await timeline.getByText('工作台读取提速',{exact:true}).waitFor();
 };
 await scenario('changelog-load-failure-reload-recovers','changelog-failed',async context=>recoverChangelog(context));
 await scenario('changelog-data-load-failure-reload-recovers','changelog-data-failed',async context=>recoverChangelog(context));
 if(red)throw new Error('Original reproduction unexpectedly passed');
 writeFileSync('.scratch/w8-20261003/browser-results.json',JSON.stringify(evidence,null,2));process.stdout.write(JSON.stringify(evidence));
}finally{await browser?.close();await server.close();}
