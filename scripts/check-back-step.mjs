// 手机左滑（浏览器后退）：先关弹窗，再逐页返回，退到第一页后不再占历史。
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import {signIn} from './signed-in.mjs';

const api=new URL(process.env.BACK_TEST_API || '');
assert.equal(api.hostname,'127.0.0.1');
assert.ok(api.port && api.port!=='8000' && process.env.BACK_TEST_PASSWORD);
const server=await createServer({configFile:false,logLevel:'silent',plugins:[react()],cacheDir:'.scratch/back-step-ui/vite-cache',
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false,proxy:{'/api':api.origin}}});
const browser=await chromium.launch();
const results=[];
try {
  await server.listen();
  const context=await browser.newContext({viewport:{width:393,height:780},isMobile:true,hasTouch:true});
  await context.addInitScript(()=>{ // 后退那一刻又动历史，iPhone 左滑会卡住，见 backStep.ts
    window.extra=[];let inside=false;
    window.addEventListener('popstate',()=>{inside=true;setTimeout(()=>{inside=false;},0);},true);
    for(const name of ['pushState','go']){const run=History.prototype[name];History.prototype[name]=function(...args){if(inside)window.extra.push(name);return run.apply(this,args);};}
  });
  const page=await context.newPage(),errors=[];
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>errors.push(error.message));
  const home=server.resolvedUrls.local[0];
  await signIn(context.request,home,'test-admin',process.env.BACK_TEST_PASSWORD);
  // 一件今天到期的事，手机「待办」一打开就能看到
  const today=new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
  const seeded=await context.request.put(new URL('/api/workbenches/workmanagement/state',home).href,{data:{known:[],tasks:[{id:'back-task',title:'左滑返回示例任务',stage:'处理中',priority:'重要且紧急',due:today}]}});
  assert.equal(seeded.status(),200,await seeded.text());
  await page.goto(home);
  const at=()=>page.evaluate(()=>history.state?.at??0);
  // 历史格子数会在动画之后收齐
  const depth=async want=>{await page.waitForFunction(value=>(history.state?.at??0)===value,want,{timeout:4000}).catch(async()=>assert.fail(`历史应为 ${want} 格，实际 ${await at()} 格`));
    await page.waitForTimeout(650);assert.equal(await at(),want);};
  const swipe=()=>page.evaluate(()=>history.back());
  const menu=page.locator('.mobile-nav-trigger:visible').first(),sidebar=page.locator('.sidebar');
  const nav=label=>page.locator('.phone-nav').getByRole('button',{name:label,exact:true}).click();
  const tab=label=>page.locator('.page-tabs:visible').getByRole('button',{name:label,exact:true});
  const onTab=label=>page.locator('.page-tabs:visible [aria-current=page]',{hasText:label}).waitFor();
  const onHome=()=>page.locator('.home-greeting:visible').waitFor();
  const onApps=()=>page.locator('.app-card__open:visible').first().waitFor();
  const dialogs=count=>page.waitForFunction(value=>document.querySelectorAll('dialog[open]').length===value,count);
  const box=page.getByLabel('输入消息',{exact:true});
  const ask=page.getByRole('alertdialog');
  const scenario=async(name,fn)=>{try{await fn();assert.deepEqual(await page.evaluate(()=>window.extra),[],'后退那一刻不能再动历史');}catch(error){await page.screenshot({path:'.scratch/back-step-ui/fail.png'}).catch(()=>{});error.message=name+'：'+error.message;throw error;}results.push(name);console.log('通过',name);};
  await onHome();

  await scenario('刚打开时不占历史',()=>depth(0));
  await scenario('侧栏开着时先关侧栏',async()=>{
    await menu.click();await depth(1);await swipe();
    await page.waitForFunction(()=>!document.querySelector('.sidebar.is-open'));await depth(0);
  });
  await scenario('应用里逐级返回到主页',async()=>{
    await nav('应用');await onApps();await depth(1);
    await page.getByRole('button',{name:'打开AI成果共享',exact:true}).click();await onTab('概览');await depth(2);
    await tab('案例库').click();await onTab('案例库');await depth(3);
    await swipe();await onTab('概览');await depth(2);
    await swipe();await onApps();await depth(1);
    await swipe();await onHome();await depth(0);
  });
  await scenario('前进能回到刚离开的页面',async()=>{
    await page.evaluate(()=>history.forward());await onApps();await depth(1);
    await swipe();await onHome();await depth(0);
  });
  await scenario('任务详情先关，没提交先问',async()=>{
    await nav('应用');await onApps();await nav('待办');await onTab('概览');await tab('待办').click();await onTab('待办');await depth(3);
    const card=page.locator('.wm-card:visible',{hasText:'左滑返回示例任务'}).first(),detail=page.locator('dialog.wd');
    await card.click();await detail.waitFor();await depth(4);
    await swipe();await dialogs(0);await onTab('待办');await depth(3);
    await card.click();await detail.waitFor();
    const line=detail.getByRole('textbox',{name:'写一句进展',exact:true});await line.fill('写到一半的进展');
    await swipe();await ask.waitFor();await depth(5);
    await swipe();await ask.waitFor({state:'detached'});
    assert.equal(await line.inputValue(),'写到一半的进展');await depth(4);
    await swipe();await ask.getByRole('button',{name:'不要了',exact:true}).click();await dialogs(0);await onTab('待办');await depth(3);
  });
  await scenario('连着左滑三次回到主页',async()=>{
    await swipe();await onTab('概览');await swipe();await onApps();await swipe();await onHome();
    await depth(0);
  });
  await scenario('设置逐级返回',async()=>{
    await menu.click();await page.locator('.profile-trigger').click();await page.getByRole('menuitem',{name:/^设置/}).click();await dialogs(1);await depth(1);
    await page.getByRole('button',{name:'AI 配置',exact:true}).click();const up=page.locator('.sx-back:visible');await up.waitFor();
    // 弹窗里点进一层不另占历史：左滑等同点返回
    await depth(1);
    await swipe();await up.waitFor({state:'detached'});await dialogs(1);await depth(1);
    await swipe();await dialogs(0);await depth(0);
  });
  await scenario('底部菜单先收起',async()=>{
    await nav('待办');await onTab('概览');await depth(1);
    await page.locator('.page-switch:visible summary').click();await page.locator('.page-switch :popover-open').first().waitFor();await depth(2);
    await swipe();await page.waitForFunction(()=>!document.querySelector('.page-switch[open]'));await onTab('概览');await depth(1);
    await swipe();await onHome();await depth(0);
  });
  await scenario('写了一半离开不丢，发送结果不明时先问',async()=>{
    await nav('待办');await onTab('概览');await nav('主页');await onHome();await depth(2);
    await box.fill('还没发出的话');
    await swipe();await onTab('概览');await depth(1);assert.equal(await ask.count(),0);
    await nav('主页');await onHome();await depth(2);
    await page.waitForFunction(()=>[...document.querySelectorAll('textarea')].some(node=>node.value==='还没发出的话'));
    await page.route('**/api/**',route=>route.request().method()==='POST'&&(route.request().postData()??'').includes('还没发出的话')?route.abort('failed'):route.fallback());
    await page.locator('.composer__submit:visible').click();await page.getByText('这句还没发出去，不会重复发').first().waitFor();
    await swipe();await ask.waitFor();
    await ask.getByRole('button',{name:'留在这里',exact:true}).click();await ask.waitFor({state:'detached'});
    assert.equal(await box.inputValue(),'还没发出的话');await depth(2);
    await swipe();await ask.getByRole('button',{name:'不要了',exact:true}).click();await onTab('概览');await depth(1);
    await page.unroute('**/api/**');
  });
  await scenario('刷新后还能退干净',async()=>{
    await page.reload();await menu.waitFor();await page.waitForTimeout(1500);
    for(let turn=0;turn<4&&await at()>0;turn++){await swipe();await page.waitForTimeout(900);}
    assert.equal(await at(),0);
  });
  const row=sidebar.locator('.conversation-row',{hasText:'引用示例会话'});
  const titled=name=>page.locator(`.screen-header:visible summary[aria-label^="${name}，"]`).waitFor();
  const quote=page.locator('.composer-quote:visible');
  const select=async text=>{
    await page.locator('.conversation-entry--assistant .message-body__text p',{hasText:text}).first().evaluate(node=>{
      const range=document.createRange();range.selectNodeContents(node);const now=getSelection();now.removeAllRanges();now.addRange(range);});
    await page.locator('.selection-bar').waitFor();
  };
  await scenario('选中文字引用后随问题一起发',async()=>{
    await menu.click();await row.first().click();await titled('引用示例会话');await depth(1);
    await select('示例第二段');
    const [bar,text]=await Promise.all([page.locator('.selection-bar').boundingBox(),page.locator('.message-body__text p',{hasText:'示例第二段'}).boundingBox()]);
    assert.ok(bar.x>=0&&bar.x+bar.width<=393&&bar.y>=text.y+text.height,'手机上放在选区下方，不挡系统菜单');
    await page.screenshot({path:'.scratch/back-step-ui/select.png'});
    await page.locator('.selection-bar').getByText('引用',{exact:true}).click();
    await quote.filter({hasText:'示例第二段'}).waitFor();assert.equal(await page.locator('.selection-bar').count(),0);
    let sent='';
    await page.route('**/api/**',route=>{const body=route.request().postData()??'';if(route.request().method()==='POST'&&body.includes('为什么后做')){sent=body;return route.fulfill({status:422,json:{detail:'示例'}});}return route.fallback();});
    await box.fill('为什么后做');await page.screenshot({path:'.scratch/back-step-ui/quote.png'});
    await page.locator('.composer__submit:visible').click();
    await page.getByText('没有发出去，写的字还在').first().waitFor();
    assert.ok(sent.includes('> 示例第二段，说明后做什么。\\n\\n为什么后做'),sent);
    // 没发成功，引用和问题都还在
    await quote.waitFor();assert.equal(await box.inputValue(),'为什么后做');
    await page.unroute('**/api/**');await box.fill('');await page.getByRole('button',{name:'取消引用'}).click();await quote.waitFor({state:'detached'});
  });
  await scenario('另开一段问带着引用，左滑回到原对话',async()=>{
    await select('示例第一段');await page.locator('.selection-bar').getByText('另开一段问',{exact:true}).click();
    await titled('引用示例会话（分支）');await quote.filter({hasText:'示例第一段'}).waitFor();await depth(2);
    assert.equal(await page.locator('.conversation-entry:visible').count(),2);await page.screenshot({path:'.scratch/back-step-ui/side.png'});
    await swipe();await titled('引用示例会话');await quote.waitFor({state:'detached'});await depth(1);
    await swipe();await onHome();await depth(0);
  });
  await scenario('通知卡片打开的第一页就是起点',async()=>{
    await page.goto(home+'?go=team-work');await onTab('待办');await depth(0);
    await tab('概览').click();await onTab('概览');await depth(1);
    await swipe();await onTab('待办');await depth(0);
  });
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,scenarios:results}));
} finally { await browser.close();await server.close(); }
