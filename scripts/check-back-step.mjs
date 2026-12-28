// 手机左滑（浏览器后退）：先关弹窗，再逐页返回，退到第一页后不再占历史。
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';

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
  const page=await context.newPage(),errors=[];
  page.setDefaultTimeout(15000);
  page.on('pageerror',error=>errors.push(error.message));
  const home=server.resolvedUrls.local[0];
  await page.goto(home);
  await page.locator('input[autocomplete=username]').fill('test-admin');
  await page.locator('input[autocomplete=current-password]').fill(process.env.BACK_TEST_PASSWORD);
  await page.getByRole('button',{name:'登录',exact:true}).click();
  const at=()=>page.evaluate(()=>history.state?.at??0);
  // 历史格子数会在动画之后收齐
  const depth=async want=>{await page.waitForFunction(value=>(history.state?.at??0)===value,want,{timeout:4000}).catch(async()=>assert.fail(`历史应为 ${want} 格，实际 ${await at()} 格`));
    await page.waitForTimeout(650);assert.equal(await at(),want);};
  const swipe=()=>page.evaluate(()=>history.back());
  const title=text=>page.locator('.app-main:visible .screen-header, .app-main:visible header').filter({hasText:text}).first().waitFor();
  const menu=page.locator('.mobile-nav-trigger:visible').first(),sidebar=page.locator('.sidebar');
  const nav=async label=>{await menu.click();await sidebar.locator('.primary-nav').getByText(label,{exact:true}).first().click();};
  const dialogs=count=>page.waitForFunction(value=>document.querySelectorAll('dialog[open]').length===value,count);
  const scenario=async(name,fn)=>{try{await fn();}catch(error){await page.screenshot({path:'.scratch/back-step-ui/fail.png'}).catch(()=>{});error.message=name+'：'+error.message;throw error;}results.push(name);console.log('通过',name);};
  await menu.waitFor();

  await scenario('刚打开时不占历史',()=>depth(0));
  await scenario('侧栏开着时先关侧栏',async()=>{
    await menu.click();await depth(1);await swipe();
    await page.waitForFunction(()=>!document.querySelector('.sidebar.is-open'));await depth(0);
  });
  await scenario('工作台逐级返回到聊天',async()=>{
    await nav('工作台');await title('工作台');await depth(1);
    await page.getByRole('button',{name:'进入',exact:true}).nth(1).click();await title('团队工作');await depth(2);
    await menu.click();await sidebar.locator('.workbench-page-row',{hasText:'工作安排'}).click();await title('工作安排');await depth(3);
    await swipe();await title('概览');await depth(2);
    await swipe();await title('工作台');await page.getByRole('button',{name:'进入',exact:true}).first().waitFor();await depth(1);
    await swipe();await title('新聊天');await depth(0);
  });
  await scenario('前进能回到刚离开的页面',async()=>{
    await page.evaluate(()=>history.forward());await title('工作台');await depth(1);
    await swipe();await title('新聊天');await depth(0);
  });
  await scenario('任务详情先关，没保存先问',async()=>{
    await nav('工作台');await page.getByRole('button',{name:'进入',exact:true}).nth(1).click();
    await menu.click();await sidebar.locator('.workbench-page-row',{hasText:'工作安排'}).click();await title('工作安排');await depth(3);
    const add=page.getByRole('button',{name:'新建任务'}).first();
    await add.click();await dialogs(1);await depth(4);
    await swipe();await dialogs(0);await title('工作安排');await depth(3);
    await add.click();await page.getByLabel('任务名称').first().fill('左滑返回示例');
    await swipe();await page.getByRole('alertdialog').waitFor();await depth(5);
    await swipe();await page.getByRole('alertdialog').waitFor({state:'detached'});
    assert.equal(await page.getByLabel('任务名称').first().inputValue(),'左滑返回示例');await depth(4);
    await swipe();await page.getByRole('button',{name:'放弃修改'}).click();await dialogs(0);await title('工作安排');await depth(3);
  });
  await scenario('连着左滑三次回到聊天',async()=>{
    for(const name of ['概览','工作台','新聊天']){await swipe();await title(name);}
    await depth(0);
  });
  await scenario('系统设置逐级返回',async()=>{
    await menu.click();await page.locator('.profile-trigger').click();await page.locator('.profile-menu').getByText('系统设置').click();await dialogs(1);await depth(1);
    await page.locator('.settings-dialog nav button',{hasText:'AI 配置'}).click();await page.locator('.settings-back').waitFor();await depth(2);
    await swipe();await page.locator('.settings-back').waitFor({state:'detached'});await dialogs(1);await depth(1);
    await swipe();await dialogs(0);await depth(0);
  });
  await scenario('底部菜单先收起',async()=>{
    await nav('任务面板');await title('任务面板');await depth(1);
    await page.locator('.task-panel-menu summary').first().click();await page.locator('.task-panel-menu :popover-open').first().waitFor();await depth(2);
    await swipe();await page.waitForFunction(()=>!document.querySelector('.task-panel-menu[open]'));await depth(1);
    await swipe();await title('新聊天');await depth(0);
  });
  await scenario('没发出的草稿先问，留下就不走',async()=>{
    await nav('任务面板');await title('任务面板');
    await nav('新聊天');await title('新聊天');await depth(2);
    const box=page.locator('.conversation-composer textarea, .conversation-composer [contenteditable=true]').first();
    await box.click();await page.keyboard.type('还没发出的话');
    await swipe();await page.getByRole('alertdialog').waitFor();
    await page.getByRole('button',{name:'继续编辑'}).click();await page.getByRole('alertdialog').waitFor({state:'detached'});
    await title('新聊天');assert.equal(await box.evaluate(node=>node.value??node.textContent),'还没发出的话');await depth(2);
    await swipe();await page.getByRole('button',{name:'放弃修改'}).click();await title('任务面板');await depth(1);
  });
  await scenario('刷新后还能退干净',async()=>{
    await page.reload();await menu.waitFor();await page.waitForTimeout(1500);
    for(let turn=0;turn<4&&await at()>0;turn++){await swipe();await page.waitForTimeout(900);}
    assert.equal(await at(),0);
  });
  const row=page.locator('.sidebar .conversation-row',{hasText:'引用示例会话'});
  const select=async text=>{
    await page.locator('.conversation-entry--assistant .message-body__text p',{hasText:text}).first().evaluate(node=>{
      const range=document.createRange();range.selectNodeContents(node);const now=getSelection();now.removeAllRanges();now.addRange(range);});
    await page.locator('.selection-bar').waitFor();
  };
  await scenario('选中文字引用后随问题一起发',async()=>{
    await menu.click();await row.first().click();await title('引用示例会话');await depth(1);
    await select('示例第二段');
    const [bar,text]=await Promise.all([page.locator('.selection-bar').boundingBox(),page.locator('.message-body__text p',{hasText:'示例第二段'}).boundingBox()]);
    assert.ok(bar.x>=0&&bar.x+bar.width<=393&&bar.y>=text.y+text.height,'手机上放在选区下方，不挡系统菜单');
    await page.screenshot({path:'.scratch/back-step-ui/select.png'});
    await page.locator('.selection-bar').getByText('引用',{exact:true}).click();
    await page.locator('.composer-quote',{hasText:'示例第二段'}).waitFor();assert.equal(await page.locator('.selection-bar').count(),0);
    let sent='';
    await page.route('**/api/**',route=>{const body=route.request().postData()??'';if(route.request().method()==='POST'&&body.includes('为什么后做')){sent=body;return route.fulfill({status:422,json:{detail:'示例'}});}return route.continue();});
    const box=page.locator('.conversation-composer textarea, .conversation-composer [contenteditable=true]').first();
    await box.fill('为什么后做');await page.screenshot({path:'.scratch/back-step-ui/quote.png'});
    await page.locator('.composer__submit').click();
    await page.getByText('提交未被接受').first().waitFor();
    assert.ok(sent.includes('> 示例第二段，说明后做什么。\\n\\n为什么后做'),sent);
    // 没发成功，引用和问题都还在
    await page.locator('.composer-quote').waitFor();assert.equal(await box.evaluate(node=>node.value??node.textContent),'为什么后做');
    await page.unroute('**/api/**');await box.fill('');await page.getByRole('button',{name:'取消引用'}).click();await page.locator('.composer-quote').waitFor({state:'detached'});
  });
  await scenario('支线对话带着引用，左滑回到原对话',async()=>{
    await select('示例第一段');await page.locator('.selection-bar').getByText('在支线对话中提问').click();
    await title('引用示例会话');await page.locator('.composer-quote',{hasText:'示例第一段'}).waitFor();await depth(2);
    assert.equal(await page.locator('.conversation-entry').count(),2);await page.screenshot({path:'.scratch/back-step-ui/side.png'});
    await swipe();await page.locator('.composer-quote').waitFor({state:'detached'});await depth(1);
    await swipe();await title('新聊天');await depth(0);
  });
  await scenario('通知卡片打开的第一页就是起点',async()=>{
    await page.goto(home+'?go=team-work');await title('工作安排');await depth(0);
    await menu.click();await sidebar.locator('.workbench-page-row',{hasText:'概览'}).click();await title('概览');await depth(1);
    await swipe();await title('工作安排');await depth(0);
  });
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,scenarios:results}));
} finally { await browser.close();await server.close(); }
