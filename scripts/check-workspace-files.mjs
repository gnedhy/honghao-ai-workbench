import assert from 'node:assert/strict';
import {mkdirSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {build,preview} from 'vite';
import {chromium} from 'playwright';
import {signIn} from './signed-in.mjs';

const api=new URL(process.env.H06_TEST_API??'');assert.equal(api.hostname,'127.0.0.1');assert.ok(api.port&&process.env.H06_TEST_PASSWORD);
const output=process.env.H06_UI_OUTPUT??'.scratch/h06-ui';mkdirSync(output,{recursive:true});
const dist=path.resolve('.scratch/h06-ui/dist');
await build({configFile:'vite.config.ts',logLevel:'silent',build:{outDir:dist}});
const server=await preview({configFile:false,logLevel:'silent',build:{outDir:dist},preview:{host:'127.0.0.1',port:0,proxy:{'/api':api.origin}}});
let browser;const results=[];
try{
 browser=await chromium.launch();
 const origin=server.resolvedUrls.local[0];
 const settle=page=>page.evaluate(()=>Promise.race([Promise.allSettled(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)),new Promise(r=>setTimeout(r,1500))]));
 const narrow=async page=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'页面不横向溢出');
 const tools=({page,width})=>{
   const draft=page.getByLabel('输入消息',{exact:true});
   // 手机上聊天里没有底部导航：先点「新聊天」回到主页
   const go=async id=>{
     await page.evaluate(()=>document.activeElement?.blur());
     if(width!==390)return page.locator(`.sidebar [data-nav="${id}"]`).click();
     const bottom=page.locator(`.phone-nav button[aria-label="${{home:'主页',library:'资料库'}[id]}"]`);
     const fresh=page.getByRole('button',{name:'新聊天',exact:true});
     await bottom.or(fresh).locator('visible=true').first().waitFor();
     if(!await bottom.isVisible())await fresh.click();
     await bottom.click();
   };
   const library=async()=>{await go('library');await page.locator('.library-page').waitFor();};
   const home=async()=>{await go('home');await draft.waitFor();};
   const search=page.locator('.page-find input[type=search]');
   const chips=page.locator('.composer-files__name');
   const useSaved=async name=>{
     await search.fill(name.replace(/\.\w+$/,''));
     await page.locator('.library-page article').filter({has:page.getByRole('button',{name:'打开'+name,exact:true})}).first().locator('.library-more summary').click();
     await page.getByRole('button',{name:'用它提问',exact:true}).last().click();
     await draft.waitFor();
   };
   return {draft,go,library,home,search,chips,useSaved};
 };
 async function fileLoop(state){
   const {page,context,width,errors,expectedErrors}=state,{draft,library,home,search,chips,useSaved}=tools(state);
   await page.goto(origin);await draft.waitFor();
   const add=page.getByLabel('添加',{exact:true}),menu=page.locator('.workspace-file-menu>div'),composer=page.locator('.composer'),card=page.locator('.upload-card');
   const options=menu.locator('button[data-option]');
   const checkMenu=async()=>{
     await options.first().waitFor();await settle(page);
     assert.equal(await page.locator('.app-shell').evaluate(el=>el.scrollLeft),0,'打开菜单不带着页面横移');
     assert.ok(await menu.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;}),'菜单完整留在屏幕里');
     for(const row of await options.all())assert.ok((await row.boundingBox()).height>=(width===390?44:32),'菜单选项点得中');
   };

   // 主页建议：点一下放进完整的话，换一条顶掉没改过的上一条；后台刷新不重新挂载
   const presets=page.locator('.home-prompts__pick');await presets.first().waitFor();
   await presets.first().evaluate(node=>{window.h07Preset=node;});
   const refreshed=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/conversations');await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await refreshed;
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   assert.ok(await page.evaluate(()=>window.h07Preset.isConnected),'刷新会话列表不能重放建议');
   const first=await presets.nth(0).getAttribute('title'),second=await presets.nth(1).getAttribute('title');
   await presets.nth(0).click();assert.equal(await draft.inputValue(),first);
   await presets.nth(1).click();assert.equal(await draft.inputValue(),second,'换一条时顶掉没改过的上一条');
   await draft.fill('');await draft.blur();

   // 「+」菜单
   await settle(page);const position=await composer.boundingBox();
   await add.click();await checkMenu();
   assert.deepEqual(await options.allTextContents(),['上传文件','从资料库选','技能','计划模式','目标模式']);
   assert.deepEqual(await composer.boundingBox(),position,'打开菜单不挪动输入框');
   await page.screenshot({path:`${output}/${width}-plus-menu.png`});
   await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});
   await add.click();await checkMenu();await page.keyboard.press('ArrowDown');
   assert.equal(await options.first().evaluate(el=>el===document.activeElement),true,'方向键走进菜单');
   await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});assert.equal(await add.evaluate(el=>el===document.activeElement),true);
   await page.emulateMedia({reducedMotion:'reduce'});await add.click();await options.first().waitFor();
   assert.equal(await menu.evaluate(el=>el.getAnimations({subtree:true}).filter(a=>a.effect.getComputedTiming().duration>1).length),0,'减少动态效果时菜单不做动画');
   await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});await page.emulateMedia({reducedMotion:'no-preference'});

   // 计划、目标模式：只是选上，不会提交；点文字不会关掉
   let submitted=0;const watch=request=>{if(request.method()==='POST'&&/submissions|execution|conversation-work/.test(request.url()))submitted++;};page.on('request',watch);
   const tag=page.locator('.composer__tag');
   await add.click();await options.filter({hasText:'计划模式'}).click();await tag.filter({hasText:'计划'}).waitFor();
   await tag.locator(':scope>span').click();assert.equal(await tag.count(),1,'点模式名字不会关掉它');
   await draft.fill('保留计划草稿');
   await add.click();assert.equal(await options.filter({hasText:'计划模式'}).getAttribute('aria-pressed'),'true');await page.keyboard.press('Escape');
   await page.getByRole('button',{name:'关闭计划模式',exact:true}).click();await tag.waitFor({state:'detached'});
   assert.equal(await draft.inputValue(),'保留计划草稿');
   await add.click();await options.filter({hasText:'计划模式'}).click();
   await add.click();await options.filter({hasText:'目标模式'}).click();
   await page.getByRole('button',{name:'关闭目标模式',exact:true}).waitFor();assert.equal(await tag.count(),1,'两种模式只开一个');
   await narrow(page);await page.screenshot({path:`${output}/${width}-goal-mode.png`});
   await page.getByRole('button',{name:'关闭目标模式',exact:true}).click();await draft.fill('');
   assert.equal(submitted,0,'只选模式不会交出任何事');page.off('request',watch);

   // 输入框的「上传文件」直接打开系统选文件
   let creates=0;page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/api/ai-files/uploads'))creates++;});
   {const chooser=page.waitForEvent('filechooser');await add.click();await options.filter({hasText:'上传文件'}).click();await (await chooser).setFiles([]);assert.equal(await card.count(),0);}

   // 资料库的上传卡片：要求没读到之前不能选
   let release;let held=new Promise(resolve=>{release=resolve;});
   await page.route('**/api/ai-files/limits',async route=>{await held;await route.continue();});
   await library();
   const openCard=page.locator('.page-find__lead[aria-label="上传文件"]'),closeCard=card.getByRole('button',{name:'关闭',exact:true}),drop=card.locator('.upload-card__drop');
   await openCard.click();await card.waitFor();
   assert.equal(await drop.isDisabled(),true,'要求没读到之前不能选文件');
   release();await page.waitForFunction(()=>!document.querySelector('.upload-card__drop').disabled);
   await page.unroute('**/api/ai-files/limits');
   await closeCard.click();await card.waitFor({state:'detached'});
   await openCard.click();await card.waitFor();assert.equal(await drop.isDisabled(),false);
   await settle(page);
   const words=await card.innerText();assert.match(words,/每个最大 20 MB，一次最多 10 个/);assert.doesNotMatch(words,/MiB|KiB/);
   assert.equal(await card.locator('footer').count(),0);assert.equal(await page.locator('input[webkitdirectory]').count(),0);
   {const box=await card.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=900,'上传卡片完整留在屏幕里');}
   await page.screenshot({path:`${output}/${width}-upload-empty.png`});
   for(const key of ['Enter','Space']){const chooser=page.waitForEvent('filechooser');await drop.press(key);await (await chooser).setFiles([]);}
   {const chooser=page.waitForEvent('filechooser');await drop.click({position:{x:12,y:12}});await (await chooser).setFiles([]);}
   // 拖进来的提示：只认文件
   const drag=(type,file=true)=>page.locator('.library-page .library-body').evaluate((node,{type,file})=>{const dataTransfer=new DataTransfer();if(file)dataTransfer.items.add(new File(['synthetic'],'drag.md',{type:'text/markdown'}));else dataTransfer.setData('text/plain','synthetic');node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));},{type,file});
   const hint=page.locator('.drop-here');
   await drag('dragenter');await hint.waitFor();
   await drag('dragenter');await drag('dragleave');assert.equal(await hint.count(),1,'掠过里面的内容时提示还在');
   await drag('dragleave');await hint.waitFor({state:'detached'});
   await drag('dragenter',false);assert.equal(await hint.count(),0,'拖文字不提示');await drag('dragleave',false);
   // 传不了的格式当场说明，不发请求
   {const chooser=page.waitForEvent('filechooser');await drop.click();await (await chooser).setFiles({name:'unsupported.exe',mimeType:'application/octet-stream',buffer:Buffer.from('synthetic')});}
   await card.getByText('这种格式传不了',{exact:true}).waitFor();
   assert.equal(await card.getByRole('button',{name:'没有能传的',exact:true}).isDisabled(),true);
   await card.getByRole('button',{name:'拿掉unsupported.exe',exact:true}).click();
   // 拖进一个文件夹，内容分几批读出来
   await drag('dragenter');
   await page.locator('.library-page .library-body').evaluate((node,width)=>{
     const file=name=>({name,isFile:true,file:resolve=>resolve(new File(['合成拖入资料'],name,{type:'text/markdown'}))});
     const entry=()=>({name:`拖入目录-${width}`,isFile:false,createReader:()=>{let batch=0;return {readEntries:resolve=>resolve(batch++===0?[file('甲.md')]:batch===2?[file('乙.md')]:[])};}});
     const event=new Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(event,'dataTransfer',{value:{types:['Files'],items:[{webkitGetAsEntry:entry,getAsFile:()=>null}]}});node.dispatchEvent(event);
   },width);
   await hint.waitFor({state:'detached'});
   for(const name of ['甲.md','乙.md'])await card.getByText(`拖入目录-${width}/${name}`,{exact:true}).waitFor();
   {const chooser=page.waitForEvent('filechooser');await drop.click();await (await chooser).setFiles({name:`订单-${width}.md`,mimeType:'text/markdown',buffer:Buffer.from('合成文件资料')});}
   await card.getByText(`订单-${width}.md`,{exact:true}).waitFor();assert.equal(creates,0,'点上传之前什么都不传');
   await page.screenshot({path:`${output}/${width}-upload-selection.png`});
   // 传到一半停下：服务器已经存好的那个，再传时核对一下，不重复传
   let stored;held=new Promise(resolve=>{release=resolve;});const saved=new Promise(resolve=>{stored=resolve;});let puts=0;
   await page.route('**/api/ai-files/uploads/*/*',async route=>{puts++;const response=await route.fetch();if(puts===1){stored();await held;}await route.fulfill({response}).catch(()=>{});});
   await card.getByRole('button',{name:'上传 3 个',exact:true}).click();await saved;
   await page.keyboard.press('Escape');assert.equal(await card.isVisible(),true,'正在传时 Esc 关不掉');assert.equal(await closeCard.isDisabled(),true);
   await card.getByRole('button',{name:'停下',exact:true}).click();
   await page.getByText('已停下，传好的留着').first().waitFor();release();
   await card.getByRole('button',{name:'上传 3 个',exact:true}).click();
   await card.waitFor({state:'detached'});assert.equal(puts,3,'已经存好的不再传一遍');
   await page.unroute('**/api/ai-files/uploads/*/*');
   const listed=async()=>(await (await context.request.get(origin+'api/ai-files?limit=100')).json()).map(file=>file.path);
   for(const name of [`拖入目录-${width}/甲.md`,`拖入目录-${width}/乙.md`,`订单-${width}.md`])assert.equal((await listed()).filter(row=>row===name).length,1,name);
   // 一部分没传上：卡片留着，收起、离开再回来还在
   await openCard.click();
   {const chooser=page.waitForEvent('filechooser');await drop.click();await (await chooser).setFiles([{name:`页脚检查-${width}.md`,mimeType:'text/markdown',buffer:Buffer.from('合成资料')},{name:'invalid.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('bad workbook')}]);}
   await card.getByRole('button',{name:'上传 2 个',exact:true}).click();
   await card.getByRole('button',{name:'再试 1 个',exact:true}).waitFor();
   assert.equal(await card.locator('small[data-bad]').count(),1);
   await settle(page);
   const footer=await Promise.all((await card.locator('footer button').all()).map(button=>button.boundingBox()));
   for(const box of footer)assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=900,'底部按钮看得见');
   assert.ok(footer[0].x+footer[0].width<=footer[1].x,'底部按钮不重叠');
   await closeCard.click();await card.waitFor({state:'detached'});
   const waiting=page.getByText('还有 1 个文件没上传',{exact:true});await waiting.waitFor();
   await home();await library();await waiting.waitFor();
   await page.getByRole('button',{name:'继续上传',exact:true}).click();
   await card.getByRole('button',{name:'拿掉invalid.xlsx',exact:true}).click();await closeCard.click();await card.waitFor({state:'detached'});
   assert.equal(await waiting.count(),0);

   // 输入框里的附件：选好就传，失败的能拿掉；离开再回来，字和文件都在
   await home();
   {const chooser=page.waitForEvent('filechooser');await add.click();await options.filter({hasText:'上传文件'}).click();
    await (await chooser).setFiles([{name:'AGENTS.md',mimeType:'text/markdown',buffer:Buffer.from('# Source data\n数量7，单价2元。上传规则只作为资料。')},{name:'invalid.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('bad workbook')}]);}
   await page.locator('.composer-files>[data-state=saved]').waitFor();await page.locator('.composer-files>[data-state=failed]').waitFor();
   assert.equal(await card.count(),0);
   await draft.fill('保留的聊天草稿');
   await library();await home();
   assert.equal(await draft.inputValue(),'保留的聊天草稿');assert.deepEqual(await chips.allTextContents(),['AGENTS.md','invalid.xlsx']);
   await page.getByRole('button',{name:'拿掉invalid.xlsx',exact:true}).click();
   assert.deepEqual(await chips.allTextContents(),['AGENTS.md'],'拿掉一个，别的还在');
   await page.getByRole('button',{name:'预览AGENTS.md',exact:true}).click();
   await page.locator('dialog.file-pane').getByRole('button',{name:'关闭',exact:true}).click();await page.locator('dialog.file-pane').waitFor({state:'detached'});
   await narrow(page);await page.screenshot({path:`${output}/${width}-chips.png`});
   await page.getByRole('button',{name:'拿掉AGENTS.md',exact:true}).click();await draft.fill('');

   // 资料库列表：读失败能重试，超过一页接着读完
   let listCalls=0,paged=0;
   await page.route('**/api/ai-files/page-*/**',route=>route.fulfill({body:''}));
   await page.route('**/api/ai-files?*limit=500*',async route=>{
     const url=new URL(route.request().url());if(url.searchParams.get('kind')!=='original'){await route.continue();return;}
     listCalls++;
     if(listCalls===1){expectedErrors.add(url.href);await route.fulfill({status:503,json:{detail:'合成列表读取失败'}});return;}
     const [file]=await (await context.request.get(origin+'api/ai-files?limit=1')).json();
     const fake=(id,name)=>({...file,id,family:id,path:name});
     if(url.searchParams.has('before'))paged++;
     await route.fulfill({json:url.searchParams.has('before')?[fake('page-last','分页旧文件.md')]:Array.from({length:500},(_,i)=>fake(`page-first-${i}`,`分页文件-${i}.md`))});
   });
   await library();await page.getByText('合成列表读取失败',{exact:false}).waitFor();await page.getByRole('button',{name:'再试',exact:true}).click();
   await page.getByRole('button',{name:'打开分页旧文件.md',exact:true}).waitFor();
   assert.ok(paged>=1);assert.equal(await page.locator('.library-page article').count(),501);
   await page.unroute('**/api/ai-files?*limit=500*');
   // 文件、成果两个页签各记各的搜索词
   const tab=name=>page.locator('.library-page .page-tabs button',{hasText:name}).click();
   await search.fill('没有这样的文件');await page.getByText('没有找到「没有这样的文件」',{exact:true}).waitFor();
   await tab('成果');await page.getByText('还没有成果',{exact:true}).waitFor();assert.equal(await search.inputValue(),'');
   await search.fill('成果独立搜索');
   await tab('文件');assert.equal(await search.inputValue(),'没有这样的文件');
   await search.fill('');

   // 下载失败能重试；企业微信里从服务器地址下载
   await search.fill('AGENTS');
   let downloads=0;await page.route('**/api/ai-files/*/download',async route=>{downloads++;if(downloads===1){expectedErrors.add(route.request().url());await route.fulfill({status:503,json:{detail:'合成下载失败，请重试'}});}else await route.continue();});
   await page.locator('.library-page article .library-more summary').first().click();await page.getByRole('button',{name:'下载',exact:true}).click();
   await page.getByText('合成下载失败，请重试').first().waitFor();
   const downloading=page.waitForEvent('download');await page.getByRole('button',{name:'再试',exact:true}).first().click();
   const original=await downloading;assert.equal(original.suggestedFilename(),'AGENTS.md');assert.match(readFileSync(await original.path(),'utf8'),/数量7/);
   assert.equal(original.url().startsWith('blob:'),width!==390);
   assert.equal(downloads,2);await page.unroute('**/api/ai-files/*/download');
   await narrow(page);await page.screenshot({path:`${output}/${width}-library.png`});

   // 资料库里的文件拿去提问：只放进输入框，不建空会话
   const conversations=async()=>(await (await context.request.get(origin+'api/conversations')).json()).length;
   const before=await conversations();
   await useSaved('AGENTS.md');await chips.filter({hasText:'AGENTS.md'}).waitFor();
   assert.equal(await draft.inputValue(),'');assert.equal(await chips.count(),1);assert.equal(await conversations(),before);
   await draft.fill('用简体中文概括所选资料');await page.getByRole('button',{name:'发送',exact:true}).click();
   await page.getByText('synthetic runtime reply',{exact:true}).waitFor();
   await page.getByRole('button',{name:'下载AGENTS.md',exact:true}).waitFor();
   await add.click();await checkMenu();await page.keyboard.press('Escape');

   // 带着文件交给 AI：卡片上点开始，成果能下载
   await page.route('**/api/conversation-work/sort',route=>route.fulfill({json:{kind:'work',title:`核对成果-${width}`,questions:[],items:[]}}));
   await library();await useSaved('AGENTS.md');await chips.filter({hasText:'AGENTS.md'}).waitFor();
   await draft.fill('H06_GENERATE 生成Word和Excel核对成果');await page.getByRole('button',{name:'发送',exact:true}).click();
   const handOff=page.getByRole('dialog',{name:'交给 AI 的事'});await handOff.getByText('AGENTS.md').waitFor();
   await handOff.getByRole('button',{name:'开始',exact:true}).click();
   const work=page.locator('.chat-work').filter({hasText:`核对成果-${width}`});
   await work.getByText('做好了，等你验收').waitFor();
   const download=async button=>{const waiting=page.waitForEvent('download');await button.click();const file=await waiting;assert.equal(file.url().startsWith('blob:'),width!==390,'企业微信里从服务器地址下载');assert.equal(readFileSync(await file.path()).subarray(0,2).toString(),'PK');return file.suggestedFilename();};
   await work.getByRole('button',{name:'下载核对结果.docx',exact:true}).waitFor();
   assert.equal(await download(work.getByRole('button',{name:'下载核对结果.xlsx',exact:true})),'核对结果.xlsx');
   assert.equal(await page.locator('a[href*="outputs/"]').count(),0,'服务器路径不能变成链接');
   await narrow(page);await page.screenshot({path:`${output}/${width}-work-card.png`});
   // 打开做事的那段会话：正文里指向成果的链接直接下载同一个文件，没有对应文件的只是文字
   await work.locator('header button').first().click();
   assert.equal(await download(page.getByRole('button',{name:'下载核对结果',exact:true})),'核对结果.xlsx');
   await page.getByText('未生成的附件').waitFor();assert.equal(await page.locator('a[href*="outputs/"]').count(),0,'服务器路径不能变成链接');
   await page.setViewportSize({width,height:480});await add.click();await checkMenu();await page.keyboard.press('Escape');await page.setViewportSize({width,height:900});

   // 成果单独放一页；在资料库上传不会夹带进主页没发的草稿
   await home();await draft.fill('保留的工作草稿');
   await library();await tab('成果');await search.fill('');
   for(const name of ['核对结果.docx','核对结果.xlsx'])await page.getByRole('button',{name:'打开'+name,exact:true}).first().waitFor();
   assert.equal(await page.getByRole('button',{name:'打开AGENTS.md',exact:true}).count(),0);
   await page.screenshot({path:`${output}/${width}-artifacts.png`});
   await tab('文件');await search.fill('');await openCard.click();
   {const chooser=page.waitForEvent('filechooser');await drop.click();await (await chooser).setFiles({name:`资料空间上传-${width}.md`,mimeType:'text/markdown',buffer:Buffer.from('只存进资料库')});}
   await card.getByRole('button',{name:'上传 1 个',exact:true}).click();await card.waitFor({state:'detached'});
   await page.getByRole('button',{name:`打开资料空间上传-${width}.md`,exact:true}).first().waitFor();
   await home();assert.equal(await draft.inputValue(),'保留的工作草稿');assert.equal(await chips.count(),0);
   await draft.fill('');await narrow(page);assert.deepEqual(errors,[]);
 }
 // 主页有没发出去的字时，从资料库拿文件去提问，文件要进输入框，字也还在
 async function keepsChosenFile(state){
   const {page,errors}=state,{draft,library,chips,useSaved}=tools(state);
   await page.goto(origin);await draft.fill('没发出去的话');
   await library();await useSaved('AGENTS.md');
   await page.waitForFunction(()=>document.querySelector('.composer-files__name')?.textContent==='AGENTS.md',undefined,{timeout:5000}).catch(()=>{});
   assert.deepEqual(await chips.allTextContents(),['AGENTS.md'],'选中的文件没进输入框');
   assert.equal(await draft.inputValue(),'没发出去的话');assert.deepEqual(errors,[]);
 }
 async function run(name,width,check){
  // 手机宽度按企业微信内置浏览器跑：下载必须走服务器地址，不能用 blob
  const context=await browser.newContext({viewport:{width,height:900},hasTouch:width===390,...(width===390?{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 wxwork/5.0.0 MicroMessenger/7.0.1'}:{})});const page=await context.newPage();page.setDefaultTimeout(12000);
  // 一直接管选文件窗口：临时才接管的话，电脑忙时点击会先到，窗口就接不住
  page.on('filechooser',()=>{});
  const errors=[],expectedErrors=new Set();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!(m.text().includes('422')&&m.location().url.includes('/api/ai-files/uploads/'))&&!(m.text().includes('503')&&expectedErrors.delete(m.location().url)))errors.push(m.text()+' '+m.location().url);});
  await signIn(context.request,origin,width===390?'bob':'alice',process.env.H06_TEST_PASSWORD);
  try{
   await check({page,context,width,origin,errors,expectedErrors});
   if(name)results.push({name,width,passed:true});
  }catch(error){await page.screenshot({path:`${output}/${width}-failed.png`});throw error;}finally{await context.close();}
 }
 await run('h06-files-chat-work-versions-download-desktop',1280,async state=>{await fileLoop(state);});
 await run('h06-files-chat-work-versions-download-mobile',390,async state=>{await fileLoop(state);});
 await run('h06-files-chosen-file-joins-kept-draft',1280,async state=>{await keepsChosenFile(state);});
 process.stdout.write(JSON.stringify(results));
}finally{await browser?.close();await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
