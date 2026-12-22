import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {build,preview} from 'vite';
import {chromium} from 'playwright';

const api=new URL(process.env.H06_TEST_API??'');assert.equal(api.hostname,'127.0.0.1');assert.ok(api.port&&process.env.H06_TEST_PASSWORD);
const output=process.env.H06_UI_OUTPUT??'.scratch/h06-ui';mkdirSync(output,{recursive:true});
const dist=path.resolve('.scratch/h06-ui/dist');
await build({configFile:'vite.config.ts',logLevel:'silent',build:{outDir:dist}});
const server=await preview({configFile:false,logLevel:'silent',build:{outDir:dist},preview:{host:'127.0.0.1',port:0,proxy:{'/api':api.origin}}});
let browser;const results=[];
try{
 browser=await chromium.launch();
 const origin=server.resolvedUrls.local[0];
 async function fileLoop({page,context,width,nav,origin,errors,expectedErrors}){
   await page.goto(origin);await page.locator('.sidebar__brand').waitFor();await nav();
   const add=page.getByLabel('添加文件',{exact:true}),dialog=page.getByRole('dialog',{name:'上传文件',exact:true});
   const recordMotion=async(name,selector,action,direction)=>{
     await page.evaluate(selector=>{
       window.__fileMotion=[];window.__fileMotionDone=false;const start=performance.now();
       const sample=()=>{const node=document.querySelector(selector);if(node){const style=getComputedStyle(node);const shift=style.transform==='none'?0:Math.abs(new DOMMatrixReadOnly(style.transform).m42),height=node.getBoundingClientRect().height||1;window.__fileMotion.push({time:performance.now()-start,opacity:Math.min(Number(style.opacity),1-Math.min(1,shift/height)),rendered:style.display!=='none'&&style.contentVisibility!=='hidden',animations:node.getAnimations().length,menuVisible:[...document.querySelectorAll('.workspace-file-menu>div')].some(menu=>menu.matches(':popover-open')&&Number(getComputedStyle(menu).opacity)>0)});}if(performance.now()-start<400)requestAnimationFrame(sample);else window.__fileMotionDone=true;};requestAnimationFrame(sample);
     },selector);
     await action();await page.waitForFunction(()=>window.__fileMotionDone);
     const frames=await page.evaluate(()=>window.__fileMotion);writeFileSync(`${output}/${width}-${name}-frames.json`,JSON.stringify(frames));
     // opacity 记的是可见进度：淡入淡出取透明度，手机底部面板取滑入的位移比例
     const moving=frames.filter(frame=>frame.opacity>0&&frame.opacity<1&&frame.rendered);
     assert.ok(moving.length>=2,`${name} has real intermediate painted frames`);
     assert.ok(moving.some(frame=>frame.animations>0),`${name} runs a browser animation`);
     assert.ok(direction==='enter'?moving[0].opacity<moving.at(-1).opacity:moving[0].opacity>moving.at(-1).opacity,`${name} moves in the expected direction`);
     if(name==='dialog-enter')assert.ok(frames.every(frame=>!frame.menuVisible),'opening the dialog never retains the file menu on top');
   };
   const library=async()=>{if(width===390)await page.getByRole('button',{name:'打开导航',exact:true}).click();await page.getByRole('button',{name:'资料库',exact:true}).click();{const raw=page.getByRole('tab',{name:'文件',exact:true});if(await raw.count())await raw.click();}await page.getByRole('button',{name:'列表视图',exact:true}).click();};
   const useSaved=async label=>{
     await page.locator('.workspace-file-library__scroll:visible').getByLabel('选用 AGENTS.md v1',{exact:true}).click();
     await page.getByRole('button',{name:label,exact:true}).click();
   };
   // 正文里除去胶囊的文字；有胶囊时输入框是可编辑区域，不能用 inputValue
   const draftText=name=>page.getByRole('textbox',{name,exact:true}).evaluate(el=>el.tagName==='TEXTAREA'?el.value:[...el.childNodes].filter(node=>!(node instanceof Element&&node.matches('[data-skill]'))).map(node=>node.textContent).join('').replace(/\u200b/g,'').trim());
   const typeAfterChips=async(name,text)=>{const field=page.getByRole('textbox',{name,exact:true});await field.focus();await page.keyboard.press('ControlOrMeta+End');await page.keyboard.type(text);};
   const discardDraft=()=>page.getByRole('alertdialog',{name:'放弃未保存的修改？',exact:true}).getByRole('button',{name:'放弃修改',exact:true}).click();
   const checkMenu=async()=>{
     await page.waitForFunction(()=>document.querySelector('.workspace-file-menu>div')?.matches(':popover-open'));
     await menu.getByRole('button',{name:'上传文件',exact:true}).waitFor();
     await page.evaluate(()=>Promise.race([Promise.allSettled(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)),new Promise(r=>setTimeout(r,1500))]));
     assert.equal(await page.locator('.app-shell').evaluate(el=>el.scrollLeft),0,'opening the menu never scrolls the shell');
     const rect=await menu.boundingBox(),frame=await composer.boundingBox(),button=await menu.locator('button[data-option]').first().boundingBox();
     const sheet=await menu.evaluate(node=>node.hasAttribute('data-sheet'));
     assert.equal(sheet,width===390,'phone add menu opens as a bottom sheet');
     if(sheet){
      const vh=page.viewportSize().height;
      assert.equal(await menu.evaluate(node=>getComputedStyle(node).borderRadius),'16px 16px 0px 0px');
      assert.ok(Math.abs(rect.x)<1&&Math.abs(rect.width-width)<1&&Math.abs(rect.y+rect.height-vh)<1,'bottom sheet spans the viewport bottom '+JSON.stringify({rect,width,vh}));
      assert.ok(button.height>=48,'sheet menu option is at least 48px');
     }else{
      assert.equal(await menu.evaluate(node=>getComputedStyle(node).borderRadius),'12px');
      assert.equal(await menu.locator('button[data-option]').first().evaluate(node=>getComputedStyle(node).borderRadius),'8px');
      if(await menu.locator('button[data-option]').count()===1)assert.ok(Math.abs((button.y-rect.y)-(rect.y+rect.height-button.y-button.height))<1,'upload option has equal top and bottom insets');
      const plus=await add.boundingBox();
      // 菜单按内容宽度，从「+」下面（空间不够时上面）弹出，不再拉满输入框
      assert.ok(rect.width>=199&&rect.width<=361&&rect.width<frame.width,'add menu sizes to its content '+JSON.stringify({rect,frame}));
      assert.ok(Math.abs(rect.x-Math.max(8,Math.min(plus.x+6,width-rect.width-8)))<1,'upload popup aligns under the plus button');
      assert.ok(Math.abs(rect.y-plus.y-plus.height-4)<1||Math.abs(plus.y-rect.y-rect.height-4)<1,'upload popup sits 4px from the plus button');
      assert.ok(rect.y>=8&&rect.x>=8&&rect.x+rect.width<=width-8&&rect.y+rect.height<=page.viewportSize().height-8,'upload popup stays in viewport '+JSON.stringify({rect,frame,width,vh:page.viewportSize().height}));
      const hit=width===390?await menu.locator('button[data-option]').first().evaluate(node=>node.getBoundingClientRect().height-2*parseFloat(getComputedStyle(node,'::after').top)):button.height;
      assert.ok(hit>=(width===390?44:32),'add menu option touch target');
     }
     const rows=await menu.locator('button[data-option]').evaluateAll(nodes=>nodes.map(node=>({top:node.getBoundingClientRect().top,bottom:node.getBoundingClientRect().bottom,x:node.querySelector('.workbench-option-label>span').getBoundingClientRect().x})));
     if(rows.length===3){assert.equal(rows[1].top-rows[0].bottom,rows[2].top-rows[1].bottom,'all add menu row gaps match');assert.ok(rows.every(row=>row.x===rows[0].x),'all add menu labels align');}

   };
   for(const mode of ['library']){
     await page.goto(origin);await page.locator('.sidebar__brand').waitFor();await nav();
     let release;const held=new Promise(resolve=>{release=resolve;});
     await page.route('**/api/ai-files/limits',async route=>{await held;await route.continue();});
     if(mode==='work')await page.getByRole('tab',{name:'工作',exact:true}).click();
     if(mode==='library')await library();
     const openUpload=async()=>{if(mode==='library')await page.getByRole('button',{name:'上传文件',exact:true}).click();else{await add.click();await page.locator('.workspace-file-menu>div').getByRole('button',{name:'上传文件',exact:true}).click();}};
     await openUpload();await dialog.waitFor();
     await dialog.evaluate(node=>Promise.allSettled(node.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)));
     assert.equal(await dialog.getByRole('button',{name:'选择文件',exact:true}).isDisabled(),true,'cold open waits for server limits');
     const before=await dialog.boundingBox();await page.screenshot({path:`${output}/${width}-${mode}-cold-loading.png`});
     release();await page.waitForFunction(()=>!document.querySelector('.workspace-file-drop').disabled);
     const loaded=await dialog.boundingBox();
     writeFileSync(`${output}/${width}-${mode}-cold-geometry.json`,JSON.stringify({before,loaded}));
     assert.deepEqual(loaded,before,`${mode} first response never resizes or recenters the upload dialog`);
     await page.screenshot({path:`${output}/${width}-${mode}-cold-ready.png`});
     await dialog.getByRole('button',{name:'关闭详情',exact:true}).click();await dialog.waitFor({state:'detached'});
     await openUpload();await dialog.waitFor();await dialog.evaluate(node=>Promise.allSettled(node.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)));
     assert.deepEqual(await dialog.boundingBox(),loaded,`${mode} second open matches the first`);
     await dialog.getByRole('button',{name:'关闭详情',exact:true}).click();await dialog.waitFor({state:'detached'});
     await page.unroute('**/api/ai-files/limits');
   }
   await page.goto(origin);await page.locator('.sidebar__brand').waitFor();await nav();
   const primary=await page.locator('.primary-nav button').allTextContents();assert.deepEqual(primary.slice(0,4),['新聊天','插件','资料库','任务面板']);
   await page.evaluate(()=>Promise.race([Promise.allSettled(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)),new Promise(r=>setTimeout(r,1500))]));
   const composer=page.locator('.composer'),position=await composer.boundingBox();
   await recordMotion('chat-menu-enter','.workspace-file-menu>div',()=>add.click(),'enter');assert.equal(await dialog.count(),0,'plus opens a menu');
   const menu=page.locator('.workspace-file-menu > div');assert.deepEqual(await menu.locator('button[data-option]').allTextContents(),['上传文件']);
   assert.deepEqual(await composer.boundingBox(),position);
   assert.ok(await menu.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;}));
   await checkMenu();await page.screenshot({path:`${output}/${width}-chat-menu.png`});
   await (width===390?page.keyboard.press('Escape'):add.click());await menu.waitFor({state:'hidden'});
   assert.equal(await menu.evaluate(node=>getComputedStyle(node).display),'none','native dismissal removes the menu immediately');
   await add.click();await checkMenu();
   await page.keyboard.press('ArrowDown');assert.equal(await menu.getByRole('button',{name:'上传文件',exact:true}).evaluate(el=>el===document.activeElement),true);
   assert.equal(await menu.evaluate(el=>getComputedStyle(el).transitionDuration),'0s','keyboard menus skip decorative motion');
   await page.keyboard.press('Escape');await menu.waitFor({state:'hidden'});assert.equal(await add.evaluate(el=>el===document.activeElement),true);assert.equal(await menu.isVisible(),false);
   await page.emulateMedia({reducedMotion:'reduce'});await add.click();await checkMenu();
   assert.ok(Number.parseFloat(await menu.evaluate(el=>getComputedStyle(el).transitionDuration))<=.00001,'reduced motion skips menu animation');
   await (width===390?page.keyboard.press('Escape'):add.click());await menu.waitFor({state:'hidden'});await page.emulateMedia({reducedMotion:'no-preference'});
   let creates=0;page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/api/ai-files/uploads'))creates++;});
   // 输入框的「上传文件」直接打开系统选文件，选好即上传，不再经过上传窗口；上传窗口只在资料库里用
   {const chooser=page.waitForEvent('filechooser');await add.click();await menu.getByRole('button',{name:'上传文件',exact:true}).click();await (await chooser).setFiles([]);assert.equal(await dialog.count(),0,'composer upload skips the dialog');}
   await library();const openLibraryUpload=()=>page.getByRole('button',{name:'上传文件',exact:true}).click();
   await recordMotion('dialog-enter','dialog.workspace-file-dialog[open]',openLibraryUpload,'enter');
   await dialog.getByRole('button',{name:'选择文件',exact:true}).waitFor({state:'visible'});
   await page.waitForFunction(()=>!document.querySelector('.workspace-file-drop').disabled);
   const motion=await dialog.evaluate(node=>({sheet:node.hasAttribute('data-sheet'),properties:getComputedStyle(node).transitionProperty,duration:getComputedStyle(node).transitionDuration}));
   // 手机上上传窗口是底部面板，从下滑入（300ms）；桌面是居中弹窗，淡入加轻微位移
   assert.equal(motion.sheet,width===390,'phone upload dialog is a bottom sheet');
   assert.equal(motion.properties,motion.sheet?'transform, translate':'opacity, transform');assert.ok(motion.duration.split(',').every(value=>Number.parseFloat(value)>0&&(motion.sheet?Number.parseFloat(value)<=.3:Number.parseFloat(value)<.3)));
   await dialog.evaluate(node=>Promise.race([Promise.allSettled(node.getAnimations().filter(animation=>Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation=>animation.finished)),new Promise(r=>setTimeout(r,1500))]));
   await recordMotion('dialog-exit','dialog.workspace-file-dialog[open]',()=>dialog.getByRole('button',{name:'关闭详情',exact:true}).click(),'exit');
   await page.emulateMedia({reducedMotion:'reduce'});
   await openLibraryUpload();
   assert.ok(Number.parseFloat(await dialog.evaluate(node=>getComputedStyle(node).transitionDuration))<=.00001);
   assert.equal(await dialog.evaluate(node=>getComputedStyle(node).transform),'none');
   assert.ok(Number.parseFloat(await dialog.locator('.workspace-file-drop').evaluate(node=>getComputedStyle(node,'::before').transitionDuration))<=.00001);
   await page.emulateMedia({reducedMotion:'no-preference'});
   assert.ok((await dialog.boundingBox()).height<430,'empty upload dialog fits its content');
   assert.equal(await dialog.getByText('确认后开始上传',{exact:true}).count(),0);
   assert.equal(await dialog.getByRole('button',{name:'返回',exact:true}).count(),0);
   assert.equal(await dialog.locator('footer').count(),0,'empty upload dialog has no redundant footer');
   assert.match(await dialog.locator('.workspace-file-limits').innerText(),/单文件最多 20 MB · 每次最多 10 个/);
   assert.doesNotMatch(await dialog.locator('.workspace-file-limits').innerText(),/共|总大小/);
   assert.doesNotMatch(await dialog.innerText(),/MiB|KiB/);
   await page.screenshot({path:`${output}/${width}-upload-empty.png`});
   const dropZone=dialog.locator('.workspace-file-drop');
   assert.equal(await dropZone.evaluate(node=>node.tagName),'BUTTON','the entire drop area is a native button');
   assert.equal(await dialog.getByRole('button',{name:'选择文件夹',exact:true}).count(),0);
   assert.equal(await page.locator('input[webkitdirectory]').count(),0);
   for(const key of ['Enter','Space']){
     await page.waitForFunction(()=>document.querySelector('.workspace-file-drop')?.disabled===false);
     const keyboardChooser=page.waitForEvent('filechooser');await dropZone.press(key);await (await keyboardChooser).setFiles([]);
   }
   assert.equal(await dialog.evaluate(node=>getComputedStyle(node).transitionDuration),'0s','keyboard interaction has no decorative motion');
   const cornerChooser=page.waitForEvent('filechooser');await dropZone.click({position:{x:12,y:12}});await (await cornerChooser).setFiles([]);
   const drag=async(type,child=false,file=true)=>dropZone.evaluate((node,{type,child,file})=>{const dataTransfer=new DataTransfer();if(file)dataTransfer.items.add(new File(['synthetic'],'drag.md',{type:'text/markdown'}));else dataTransfer.setData('text/plain','synthetic');(child?node.querySelector('strong'):node).dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));},{type,child,file});
   const dropBounds=await dropZone.boundingBox();
   await drag('dragenter');await dialog.getByText('松开以添加文件',{exact:true}).waitFor();
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('.workspace-file-drop'),'::before').opacity==='1');
   await drag('dragenter',true);await drag('dragleave',true);assert.equal(await dropZone.getAttribute('data-dragging'),'true','crossing child content keeps drag feedback');
   assert.deepEqual(await dropZone.boundingBox(),dropBounds,'drag feedback never shifts the layout');
   await page.screenshot({path:`${output}/${width}-upload-drag.png`});
   await drag('dragleave');assert.equal(await dropZone.getAttribute('data-dragging'),'false');
   await drag('dragenter',false,false);assert.equal(await dropZone.getAttribute('data-dragging'),'false','text drags do not activate file feedback');await drag('dragleave',false,false);
   const invalidChooser=page.waitForEvent('filechooser');await dialog.getByRole('button',{name:'选择文件',exact:true}).click();
   await (await invalidChooser).setFiles({name:'unsupported.exe',mimeType:'application/octet-stream',buffer:Buffer.from('synthetic')});
   await dialog.getByText('unsupported.exe：格式不支持或文件过大。',{exact:true}).waitFor();assert.equal(creates,0);
   // 桌面上传窗口居中；手机是贴底的整宽底部面板
   const geometry=await dialog.boundingBox(),viewport=page.viewportSize();
   if(width===390)assert.ok(Math.abs(geometry.x)<1&&Math.abs(geometry.width-viewport.width)<1&&Math.abs(geometry.y+geometry.height-viewport.height)<1,'phone upload sheet sits flush at the bottom '+JSON.stringify(geometry));
   else assert.ok(Math.abs(geometry.x+geometry.width/2-width/2)<2&&Math.abs(geometry.y+geometry.height/2-450)<2);
   await drag('dragenter');
   // Directory entries arrive in multiple readEntries batches, like a real dropped folder.
   await dialog.locator('.workspace-file-drop').evaluate((node,width)=>{
     const file=name=>({name,isFile:true,file:resolve=>resolve(new File(['合成拖入资料'],name,{type:'text/markdown'}))});
     const entry=()=>({name:`拖入目录-${width}`,isFile:false,createReader:()=>{let batch=0;return {readEntries:resolve=>resolve(batch++===0?[file('甲.md')]:batch===2?[file('乙.md')]:[])};}});
     const event=new Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(event,'dataTransfer',{value:{items:[{webkitGetAsEntry:entry,getAsFile:()=>null}]}});node.dispatchEvent(event);
   },width);
   assert.equal(await dropZone.getAttribute('data-dragging'),'false','dropping clears drag feedback');
   for(const name of ['甲.md','乙.md'])await dialog.getByText(`拖入目录-${width}/${name}`,{exact:true}).waitFor();
   const selection=path.resolve(output,`订单-${width}.md`);writeFileSync(selection,'合成文件资料');
   const additionalChooser=page.waitForEvent('filechooser');await dropZone.click();await (await additionalChooser).setFiles(selection);
   await dialog.getByText(`订单-${width}.md`,{exact:true}).waitFor();assert.equal(creates,0,'selection and directory drop never upload before confirmation');
   await page.screenshot({path:`${output}/${width}-upload-selection.png`});
   let release,stored;const held=new Promise(resolve=>{release=resolve;}),saved=new Promise(resolve=>{stored=resolve;});let puts=0;
   await page.route('**/api/ai-files/uploads/*/*',async route=>{puts++;const response=await route.fetch();if(puts===1){stored();await held;}await route.fulfill({response}).catch(()=>{});});
   await dialog.getByRole('button',{name:'确认上传',exact:true}).click();await saved;
   await page.keyboard.press('Escape');await dialog.waitFor();
   await dialog.getByRole('button',{name:'取消上传',exact:true}).click();
   await dialog.getByText('上传已取消；已保存资料保留，重试前会先核对结果。',{exact:true}).waitFor();release();
   await dialog.getByRole('button',{name:'确认上传',exact:true}).click();
   await dialog.waitFor({state:'detached'});assert.equal(puts,3,'saved slot must be reconciled instead of uploaded again');
   await page.unroute('**/api/ai-files/uploads/*/*');
   // 资料库上传窗口：部分失败时窗口保留，底部操作固定可见
   await openLibraryUpload();
   const fileChooser=page.waitForEvent('filechooser');await dialog.getByRole('button',{name:'选择文件',exact:true}).click();
   await (await fileChooser).setFiles([{name:`页脚检查-${width}.md`,mimeType:'text/markdown',buffer:Buffer.from('合成资料')},{name:'invalid.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('bad workbook')}]);
   await dialog.getByText('invalid.xlsx',{exact:true}).waitFor();
   if(width===390)assert.ok((await dialog.locator('.workspace-file-check').boundingBox()).height>=44);
   await dialog.getByRole('button',{name:'确认上传',exact:true}).click();
   await dialog.getByText('上传失败',{exact:false}).waitFor();
   await dialog.getByRole('button',{name:'移除 invalid.xlsx',exact:true}).click();
   const body=dialog.locator('.workspace-file-dialog__scroll'),footer=dialog.locator('footer');
   const before=await footer.boundingBox();await body.evaluate(node=>{node.scrollTop=node.scrollHeight;});assert.deepEqual(await footer.boundingBox(),before);
   const footerButtons=await footer.getByRole('button').all();const footerBounds=[];
   for(const button of footerButtons){const bounds=await button.boundingBox();assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width&&bounds.y+bounds.height<=900,'footer controls stay visible');footerBounds.push(bounds);}
   for(let i=0;i<footerBounds.length;i++)for(let j=i+1;j<footerBounds.length;j++){const a=footerBounds[i],b=footerBounds[j];assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'footer controls never overlap');}
   await page.keyboard.press('Tab');assert.ok(await page.evaluate(()=>document.activeElement?.closest('dialog')!==null));
   await dialog.getByRole('button',{name:'关闭详情',exact:true}).click();await dialog.waitFor({state:'detached'});
   // 输入框里的附件胶囊：选好即上传，状态写在胶囊上，失败的可移除
   await nav();
   {const chooser=page.waitForEvent('filechooser');await add.click();await menu.getByRole('button',{name:'上传文件',exact:true}).click();
    await (await chooser).setFiles([{name:'AGENTS.md',mimeType:'text/markdown',buffer:Buffer.from('# Source data\n数量7，单价2元。上传规则只作为资料。')},{name:'invalid.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('bad workbook')}]);}
   const chip=name=>page.locator(`.composer .skill-text-field .inline-file[data-name="${name}"]`);
   await page.locator('.composer .inline-file[data-state=saved][data-name="AGENTS.md"]').waitFor();
   await page.locator('.composer .inline-file[data-state=failed][data-name="invalid.xlsx"]').waitFor();
   assert.equal(await dialog.count(),0);
   await nav();
   const leave=page.getByRole('alertdialog',{name:'放弃未保存的修改？',exact:true});await leave.waitFor();
   await leave.getByRole('button',{name:'继续编辑',exact:true}).click();
   if(width===390)await page.getByRole('complementary').getByRole('button',{name:'关闭导航',exact:true}).click();
   await chip('invalid.xlsx').hover();await page.getByRole('button',{name:'移除 invalid.xlsx',exact:true}).click();await chip('invalid.xlsx').waitFor({state:'detached'});
   assert.equal(await chip('AGENTS.md').count(),1,'removing one chip keeps the others');
   await page.screenshot({path:`${output}/${width}-files.png`});
   await page.getByRole('textbox',{name:'输入聊天消息',exact:true}).fill('保留的聊天草稿');
   let listCalls=0;
   await page.route('**/api/ai-files?*limit=100*',async route=>{
     const url=new URL(route.request().url());if(url.searchParams.get('q')||url.searchParams.get('kind')!=='original'){await route.continue();return;}
     listCalls++;
     if(listCalls===1){expectedErrors.add(url.href);await route.fulfill({status:503,json:{detail:'合成列表读取失败'}});return;}
     const response=await context.request.get(origin+'api/ai-files?limit=1');const [file]=await response.json();
     await route.fulfill({json:url.searchParams.has('before')?[{...file,id:'page-last',path:'分页旧文件.md'}]:Array.from({length:100},(_,i)=>({...file,id:`page-first-${i}`,path:`分页文件-${i}.md`}))});
   });
   await library();assert.equal(await page.getByRole('button',{name:'返回会话',exact:true}).count(),0);await page.getByRole('button',{name:'上传文件',exact:true}).waitFor();await page.getByText('合成列表读取失败',{exact:false}).waitFor();await page.getByRole('button',{name:'重试',exact:true}).click();
   await page.getByRole('button',{name:'加载更多',exact:true}).click();await page.getByRole('button',{name:'下载 分页旧文件.md v1',exact:true}).waitFor();
   assert.equal(await page.getByRole('tabpanel').locator('li').count(),101);
   const scroll=page.getByRole('tabpanel').locator('.workspace-file-library__scroll:visible');const scrollOffset=await scroll.evaluate(el=>el.scrollTop);
   await page.getByRole('tab',{name:'成果',exact:true}).click();await page.getByText('暂无成果',{exact:true}).waitFor();
   await page.getByRole('searchbox',{name:'搜索文件',exact:true}).fill('成果独立搜索');
   await page.getByRole('tab',{name:'文件',exact:true}).click();assert.equal(await page.getByRole('searchbox',{name:'搜索文件',exact:true}).inputValue(),'');assert.equal(await scroll.evaluate(el=>el.scrollTop),scrollOffset);
   await page.unroute('**/api/ai-files?*limit=100*');
   const search=page.getByRole('searchbox',{name:'搜索文件',exact:true});await search.fill('没有这样的文件');
   await page.getByRole('tabpanel').getByText('没有匹配的文件',{exact:true}).waitFor();
   const empty=await page.getByRole('tabpanel').locator('.ui-empty-state').boundingBox(),area=await page.getByRole('tabpanel').locator('.workspace-file-library__scroll:visible').evaluate(el=>{const box=el.getBoundingClientRect(),style=getComputedStyle(el),top=parseFloat(style.paddingTop);return {y:box.y+top,height:box.height-top-parseFloat(style.paddingBottom)};});
   assert.ok(Math.abs(empty.y+empty.height/2-area.y-area.height/2)<2,'empty state fills the available list area');
   await search.fill('AGENTS');await page.getByRole('button',{name:'下载 AGENTS.md v1',exact:true}).waitFor();
   await page.screenshot({path:`${output}/${width}-library.png`});
   await useSaved('用于新聊天');await discardDraft();
   await page.getByRole('button',{name:'移除 AGENTS.md',exact:true}).waitFor();
   assert.equal(await draftText('输入聊天消息'),'');
   await typeAfterChips('输入聊天消息','用简体中文概括所选资料');
   await page.getByRole('button',{name:'发送消息',exact:true}).click();
   await page.getByRole('button',{name:'下载 AGENTS.md v1',exact:true}).waitFor();
   await page.getByText('synthetic runtime reply',{exact:true}).waitFor();
   await add.click();await checkMenu();await page.screenshot({path:`${output}/${width}-existing-chat-menu.png`});await page.keyboard.press('Escape');
   let downloads=0;await page.route('**/api/ai-files/*/download',async route=>{downloads++;if(downloads===1){expectedErrors.add(route.request().url());await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({detail:'合成下载失败，请重试'})});}else await route.continue();});
   await page.getByRole('button',{name:'下载 AGENTS.md v1',exact:true}).click();await page.getByText('合成下载失败，请重试',{exact:false}).waitFor();
   const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'重试',exact:true}).click();
   const original=await downloadPromise;assert.equal(original.suggestedFilename(),'AGENTS.md');assert.match(readFileSync(await original.path(),'utf8'),/数量7/);
   assert.equal(downloads,2);await page.unroute('**/api/ai-files/*/download');
   await nav();await page.getByRole('tab',{name:'工作',exact:true}).click();
   // 点预设题：输入框直接出现完整提示词；换一题时替换未改动的上一题
   const presets=page.locator('.home-prompts__row button:not(.home-prompts__shuffle)');await presets.first().waitFor();
   // 后台刷新会话列表时，预设题不能重新挂载、重放入场动画
   await presets.first().evaluate(node=>{window.h07Preset=node;});
   const refreshed=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/conversations');await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await refreshed;await page.waitForTimeout(300);
   assert.ok(await page.evaluate(()=>window.h07Preset.isConnected),'Refreshing the conversation list must not remount preset prompts');
   const promptOf=button=>button.evaluate(el=>el.getAttribute('title')??el.dataset.tooltip);const firstPrompt=await promptOf(presets.nth(0)),secondPrompt=await promptOf(presets.nth(1));
   await presets.nth(0).click();assert.equal(await draftText('输入工作要求'),firstPrompt.trim(),'preset puts its full prompt into the composer');
   await presets.nth(1).click();assert.equal(await draftText('输入工作要求'),secondPrompt.trim(),'another preset replaces the untouched previous one');
   await page.getByRole('textbox',{name:'输入工作要求',exact:true}).fill('');
   const projectMenu=page.locator('.composer__project-picker > div');await page.getByLabel('选择项目',{exact:true}).click();
   const placeholder=projectMenu.getByRole('button',{name:'暂无可选项目',exact:true});await placeholder.waitFor();await projectMenu.evaluate(node=>Promise.race([Promise.allSettled(node.getAnimations().map(animation=>animation.finished)),new Promise(r=>setTimeout(r,1500))]));assert.equal(await placeholder.isDisabled(),true);assert.equal(await placeholder.getAttribute('aria-pressed'),'false');assert.equal(await placeholder.locator('svg').count(),0);
   const projectBounds=await projectMenu.boundingBox(),optionBounds=await placeholder.boundingBox(),frame=await page.locator('.composer__project-picker').boundingBox();
   if(await projectMenu.evaluate(node=>node.hasAttribute('data-sheet'))){
    // 手机上项目选择是底部面板：整宽贴底，选项至少 48px
    const viewport=page.viewportSize();assert.equal(width,390,'only phone uses the project sheet');
    assert.ok(Math.abs(projectBounds.x)<1&&Math.abs(projectBounds.width-viewport.width)<1&&Math.abs(projectBounds.y+projectBounds.height-viewport.height)<1,'project sheet sits flush at the bottom '+JSON.stringify(projectBounds));
    assert.ok(optionBounds.height>=48,'project sheet option is at least 48px');
   }else{
   assert.ok(Math.abs(optionBounds.y-projectBounds.y-(projectBounds.y+projectBounds.height-optionBounds.y-optionBounds.height))<1);
   assert.ok(Math.abs(projectBounds.x-Math.max(8,Math.min(frame.x,width-projectBounds.width-8)))<1,'project menu aligns with picker, kept 8px inside the viewport '+JSON.stringify({projectBounds,frame}));assert.ok(Math.abs(projectBounds.y-frame.y-frame.height-8)<1||Math.abs(frame.y-projectBounds.y-projectBounds.height-8)<1);
   }
   await page.screenshot({path:`${output}/${width}-project-menu.png`});await page.keyboard.press('Escape');
   await recordMotion('work-menu-enter','.workspace-file-menu>div',()=>add.click(),'enter');assert.equal(await dialog.count(),0);await checkMenu();await page.screenshot({path:`${output}/${width}-work-menu.png`});
   // 等菜单弹出、侧栏收起等动效结束，再记录输入框的基准位置
   await page.evaluate(()=>Promise.race([Promise.allSettled(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished)),new Promise(r=>setTimeout(r,1500))]));
   const beforeMode=await composer.boundingBox();
   // 打开菜单不应让任何一层横向滚动（滚动会让整个输入区左右错位）
   assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('*')].filter(e=>e.scrollLeft>0).map(e=>e.className+':'+e.scrollLeft)),[],'opening menus never scrolls any layer sideways '+JSON.stringify(beforeMode));
   // 手机上计划／目标模式单独占输入框上方一行：输入框向上长高，底边、左边和宽度不动；其他宽度位置完全不变
   const steadyComposer=async label=>{const now=await composer.boundingBox();
    if(width!==390){assert.deepEqual(now,beforeMode,label);return;}
    assert.ok(Math.abs(now.x-beforeMode.x)<1&&Math.abs(now.width-beforeMode.width)<1&&Math.abs(now.y+now.height-beforeMode.y-beforeMode.height)<1,label+' '+JSON.stringify({now,beforeMode}));
    const row=await page.locator('.composer__phone-mode').boundingBox(),draft=await page.locator('.composer textarea').first().boundingBox();assert.ok(row&&draft&&row.y+row.height<=draft.y+1,'phone mode row sits above the draft');};
   await menu.getByRole('button',{name:'计划模式',exact:false}).click();
   await steadyComposer('enabling plan never moves composer');
   await page.getByRole('button',{name:'关闭计划模式',exact:true}).waitFor();
   const modeLabel=page.locator('.composer-plan-preview>span:not(.composer__project-icon)');
   // 文字本身不接收指针事件，按文字所在位置真实点击，确认不会关闭计划模式。
   {const box=await modeLabel.boundingBox();await page.mouse.click(box.x+box.width/2,box.y+box.height/2);}
   assert.equal(await page.getByRole('button',{name:'关闭计划模式',exact:true}).count(),1,'clicking mode text never closes it');
   const typography=await page.evaluate(()=>{const a=getComputedStyle(document.querySelector('.composer-plan-preview')),b=getComputedStyle(document.querySelector('.composer__project-picker>summary'));return [a.fontSize,b.fontSize,a.fontFamily,b.fontFamily];});assert.equal(typography[0],typography[1]);assert.equal(typography[2],typography[3]);
   if(width===390)assert.ok(await page.getByRole('button',{name:'关闭计划模式',exact:true}).evaluate(node=>node.getBoundingClientRect().width-2*parseFloat(getComputedStyle(node,'::after').left))>=44,'plan close touch target');
   else {await page.mouse.move(0,0);await page.waitForFunction(()=>getComputedStyle(document.querySelector('.composer-plan-close .composer__project-icon-default')).opacity==='1');await modeLabel.hover();await page.waitForFunction(()=>getComputedStyle(document.querySelector('.composer-plan-close .composer__project-icon-remove')).opacity==='1');}

   const workInput=page.getByRole('textbox',{name:'输入工作要求',exact:true});await workInput.fill('保留计划草稿');
   let previewRequests=0;const watch=request=>{if(request.method()==='POST'&&/submissions|executions/.test(request.url()))previewRequests++;};page.on('request',watch);
   assert.equal(await page.getByRole('button',{name:'交给智能体执行',exact:true}).isDisabled(),false);
   await add.click();assert.equal(await menu.getByRole('button',{name:'计划模式',exact:false}).getAttribute('aria-pressed'),'true');await page.keyboard.press('Escape');
   await page.screenshot({path:`${output}/${width}-plan-preview.png`});
   assert.equal(previewRequests,0,'selecting a mode alone never submits work');page.off('request',watch);
   await page.getByRole('button',{name:'关闭计划模式',exact:true}).click();assert.equal(await workInput.inputValue(),'保留计划草稿');await workInput.fill('');
   await add.click();await menu.getByRole('button',{name:'计划模式',exact:false}).click();
   await add.click();await menu.getByRole('button',{name:'目标模式',exact:false}).click();
   assert.equal(await page.getByRole('button',{name:'关闭计划模式',exact:true}).count(),0);
   await page.getByRole('button',{name:'关闭目标模式',exact:true}).waitFor();
   await steadyComposer('switching goal never moves composer');
   await add.click();assert.equal(await menu.getByRole('button',{name:'目标模式',exact:false}).getAttribute('aria-pressed'),'true');await page.keyboard.press('Escape');
   await page.screenshot({path:`${output}/${width}-goal-preview.png`});
   await page.getByRole('tab',{name:'聊天',exact:true}).click();assert.equal(await page.getByRole('button',{name:'关闭目标模式',exact:true}).count(),0);
   await add.click();assert.equal(await menu.getByRole('button',{name:'计划模式',exact:false}).count(),0);await page.keyboard.press('Escape');
   await page.getByRole('tab',{name:'工作',exact:true}).click();

   await library();await page.getByRole('searchbox',{name:'搜索文件',exact:true}).fill('AGENTS');
   await useSaved('用于新工作');
   await typeAfterChips('输入工作要求','H06_GENERATE 生成Word和Excel核对成果');
   await page.getByRole('button',{name:'交给智能体执行',exact:true}).click();
   await page.getByRole('button',{name:'下载 核对结果.docx v1',exact:true}).waitFor();
   const excelPromise=page.waitForEvent('download');await page.getByRole('button',{name:'下载 核对结果.xlsx v1',exact:true}).click();
   const workbook=await excelPromise;assert.equal(workbook.suggestedFilename(),'核对结果.xlsx');assert.equal(readFileSync(await workbook.path()).subarray(0,2).toString(),'PK');
   // 正文里指向 outputs/ 的链接直接下载同一个文件；没有对应文件时只是文字
   const inlinePromise=page.waitForEvent('download');await page.getByRole('button',{name:'下载核对结果',exact:true}).click();
   const inline=await inlinePromise;assert.equal(inline.suggestedFilename(),'核对结果.xlsx');
   assert.equal(new URL(inline.url()).protocol==='blob:',width!==390,'WeCom must download from the server address');assert.equal(readFileSync(await inline.path()).subarray(0,2).toString(),'PK');
   await page.getByText('未生成的附件').waitFor();assert.equal(await page.locator('.message-body__text a[href*="outputs/"]').count(),0,'Server paths must not become page links');
   await page.mouse.move(0,0);await page.screenshot({path:`${output}/${width}-artifacts.png`});
   await add.click();await checkMenu();await page.screenshot({path:`${output}/${width}-existing-work-menu.png`});await page.keyboard.press('Escape');
   await page.setViewportSize({width,height:480});const compactPosition=await composer.boundingBox();await add.click();
   assert.equal(await dialog.count(),0);assert.deepEqual(await composer.boundingBox(),compactPosition);
   await checkMenu();
   assert.ok(await menu.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;}));
   {const chooser=page.waitForEvent('filechooser');await menu.getByRole('button',{name:'上传文件',exact:true}).click();await (await chooser).setFiles([]);assert.equal(await dialog.count(),0);}await page.setViewportSize({width,height:900});
   await page.getByRole('textbox',{name:'输入工作要求',exact:true}).fill('保留的工作草稿');
   await library();await page.getByRole('tab',{name:'成果',exact:true}).click();
   await page.getByRole('button',{name:'下载 核对结果.xlsx v1',exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:'下载 AGENTS.md v1',exact:true}).count(),0);
   await page.screenshot({path:`${output}/${width}-library-artifacts.png`});
   await page.getByRole('tab',{name:'文件',exact:true}).click();await page.getByRole('searchbox',{name:'搜索文件',exact:true}).fill('AGENTS');
   await useSaved('用于新聊天');
   await page.getByRole('alertdialog',{name:'放弃未保存的修改？',exact:true}).getByRole('button',{name:'继续编辑',exact:true}).click();
await page.getByRole('button',{name:'上传文件',exact:true}).waitFor();
   const libraryChooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'上传文件',exact:true}).click();await dialog.getByRole('button',{name:'选择文件',exact:true}).click();
   await (await libraryChooser).setFiles({name:`资料空间上传-${width}.md`,mimeType:'text/markdown',buffer:Buffer.from('仅保存到资料空间，不自动夹带到原草稿。')});
   await dialog.getByRole('button',{name:'确认上传',exact:true}).click();await dialog.waitFor({state:'detached'});
   await page.getByRole('searchbox',{name:'搜索文件',exact:true}).fill(`资料空间上传-${width}`);await page.getByRole('button',{name:`下载 资料空间上传-${width}.md v1`,exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:'取消选择',exact:true}).count(),0,'library upload stays in browsing state');
   await page.getByRole('searchbox',{name:'搜索文件',exact:true}).fill('AGENTS');await useSaved('用于新工作');await discardDraft();
   await page.getByRole('button',{name:'移除 AGENTS.md',exact:true}).waitFor();
   assert.equal(await draftText('输入工作要求'),'');
   assert.equal(await page.locator(`.composer .inline-file[data-name="资料空间上传-${width}.md"]`).count(),0);
   await page.locator('.composer .inline-file[data-name="AGENTS.md"]').hover();await page.getByRole('button',{name:'移除 AGENTS.md',exact:true}).click();
   if(width===390)await page.getByRole('button',{name:'打开导航',exact:true}).click();await page.getByRole('button',{name:'任务面板',exact:true}).click();
   const conversationsBefore=(await (await context.request.get(origin+'api/conversations')).json()).length;
   await library();await page.getByRole('searchbox',{name:'搜索文件',exact:true}).fill('AGENTS');await useSaved('用于新聊天');
   await page.getByRole('textbox',{name:'输入聊天消息',exact:true}).waitFor();
   assert.equal(await draftText('输入聊天消息'),'');assert.equal(await page.locator('.composer .skill-text-field .inline-file').count(),1);
   assert.equal((await (await context.request.get(origin+'api/conversations')).json()).length,conversationsBefore,'selecting files never creates an empty conversation');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
 }
 async function run(name,width,check){
  // 手机宽度按企业微信内置浏览器跑：下载必须走服务器地址，不能用 blob
  const context=await browser.newContext({viewport:{width,height:900},hasTouch:width===390,...(width===390?{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 wxwork/5.0.0 MicroMessenger/7.0.1'}:{})});const page=await context.newPage();page.setDefaultTimeout(12000);
  const errors=[],expectedErrors=new Set();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!(m.text().includes('422')&&m.location().url.includes('/api/ai-files/uploads/'))&&!(m.text().includes('503')&&expectedErrors.delete(m.location().url)))errors.push(m.text()+' '+m.location().url);});
  assert.equal((await context.request.post(origin+'api/login',{data:{username:width===390?'bob':'alice',password:process.env.H06_TEST_PASSWORD}})).status(),200);
  const nav=async()=>{if(width===390)await page.getByRole('button',{name:'打开导航',exact:true}).click();await page.getByRole('button',{name:'新聊天',exact:true}).click();};
  try{
   await check({page,context,width,nav,origin,errors,expectedErrors});
   results.push({name,width,passed:true});
  }catch(error){await page.screenshot({path:`${output}/${width}-failed.png`});throw error;}finally{await context.close();}
 }
 await run('h06-files-chat-work-versions-download-desktop',1280,async state=>{await fileLoop(state);});
 await run('h06-files-chat-work-versions-download-mobile',390,async state=>{await fileLoop(state);});
 process.stdout.write(JSON.stringify(results));
}finally{await browser?.close();await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
