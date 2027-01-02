import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import {signIn} from './signed-in.mjs';

const api=new URL(process.env.H04_TEST_API ?? '');
assert.equal(api.hostname,'127.0.0.1');
assert.ok(api.port && !['8000','8080'].includes(api.port) && process.env.H04_TEST_PASSWORD);
const output='.scratch/h04-ui';mkdirSync(output,{recursive:true});
const server=await createServer({configFile:false,logLevel:'silent',optimizeDeps:{entries:['index.html']},plugins:[react()],
  cacheDir:output+'/vite-cache',server:{watch:null,host:'127.0.0.1',port:0,hmr:false,proxy:{'/api':api.origin}}});
let browser;const evidence=[];
try {
  await server.listen();browser=await chromium.launch({headless:true});
  const origin=server.resolvedUrls.local[0];
  async function run(name,width,check) {
    const context=await browser.newContext({viewport:{width,height:900}});
    const page=await context.newPage();page.setDefaultTimeout(Number(process.env.UI_WAIT)||30000);const errors=[];
    page.on('pageerror',error=>errors.push(error.name));
    // 失败时把现场写进输出：CI 上看不到页面，只有超时提示查不出原因
    const trail=[];page.on('framenavigated',frame=>trail.push('打开 '+new URL(frame.url()).pathname));
    page.on('response',response=>{const path=new URL(response.url()).pathname;if(path.startsWith('/api/'))trail.push(`${response.request().method()} ${path} ${response.status()}`);});
    await signIn(context.request,origin,'alice',process.env.H04_TEST_PASSWORD);
    const get=async path=>{const response=await context.request.get(origin+path);assert.equal(response.status(),200);return response.json();};
    try {
      await page.goto(origin);await page.getByLabel('输入消息',{exact:true}).waitFor();
      await check({page,context,get});
      assert.deepEqual(errors,[]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:`${output}/${width}-${name}.png`,fullPage:true});
      evidence.push({name,status:'passed',width});
    } catch(error) {
      const state=await page.evaluate(()=>({dialogs:[...document.querySelectorAll('dialog')].map(node=>node.innerText.slice(0,200)),text:document.body.innerText.slice(-600)})).catch(reason=>String(reason));
      console.error(JSON.stringify({name,errors,state,trail:trail.slice(-25)},null,1));
      await page.screenshot({path:`${output}/${width}-${name}-failed.png`,fullPage:true});throw error;}
    finally {await context.close();}
  }
  const option=(page,name)=>page.locator('[popover]:popover-open button[data-option]').filter({hasText:name}).click();
  const settle=page=>page.evaluate(()=>Promise.race([Promise.all(document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))),new Promise(resolve=>setTimeout(resolve,5000))]));
  const send=async(page,text)=>{
    await page.getByLabel('输入消息',{exact:true}).fill(text);
    await page.locator('.composer__submit').click();
    await page.locator('.conversation-entry').filter({hasText:text}).waitFor();
  };
  // 旧的工作会话还在侧栏里，和聊天一样点开
  const openFirst=page=>page.locator('.sidebar .conversation-row').filter({hasText:'H04 synthetic first'}).click();
  await run('h04-actual-app-execute-and-reconcile',1440,async({page,context,get})=>{
    let failConfig=true;
    await page.route('**/api/conversations/runtime-status',route=>failConfig
      ? route.fulfill({status:503,json:{detail:'Synthetic config read failure'}}) : route.continue());
    // Seed two accepted pending inputs to keep the ordering check explicit.
    // Normal submit now starts the accepted input automatically.
    const firstReply=await context.request.post(origin+'api/conversation-submissions',{data:{title:'H04 synthetic first',project_id:null,mode:'work',content:'H04 synthetic first',submission_key:crypto.randomUUID()}});
    assert.equal(firstReply.status(),201);const first=await firstReply.json();
    assert.equal((await context.request.post(origin+`api/conversations/${first.conversation.id}/submissions`,{data:{mode:'work',content:'H04 synthetic supplement',submission_key:crypto.randomUUID()}})).status(),201);
    await page.reload();await openFirst(page);
    await page.getByRole('alert').filter({hasText:'AI 暂时用不了'}).waitFor();
    failConfig=false;
    await page.getByRole('button',{name:'再看一次',exact:true}).click();
    await page.getByRole('button',{name:'重试',exact:true}).waitFor();
    await page.getByLabel('选先做哪一句',{exact:true}).click();
    await option(page,'H04 synthetic first');
    let failRefresh=true;
    await page.route('**/api/tasks',route=>failRefresh && route.request().method()==='GET'
      ? route.fulfill({status:503,json:{detail:'Synthetic read failure'}}) : route.continue());
    await page.getByRole('button',{name:'重试',exact:true}).click();
    await page.locator('.conversation-state').filter({hasText:'已完成'}).waitFor();
    await page.getByRole('alert').filter({hasText:'写好了，但没有读出来'}).waitFor();
    failRefresh=false;
    await page.getByRole('button',{name:'再看一次',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'写好了，但没有读出来'}).waitFor({state:'hidden'});
    await page.locator('.chat-turn--assistant').filter({hasText:'synthetic runtime reply'}).waitFor();
    assert.equal(await page.locator('.chat-turn--assistant').filter({hasText:'synthetic runtime reply'}).count(),1);
    // 线上是 http，浏览器不开放剪贴板接口；复制按钮仍要真的能粘贴出来
    await page.evaluate(()=>Object.defineProperty(window,'isSecureContext',{value:false,configurable:true}));
    await page.getByRole('button',{name:'复制回复',exact:true}).click();
    await page.getByText('已复制',{exact:true}).first().waitFor();
    await page.evaluate(()=>{const box=document.createElement('textarea');box.id='paste-check';document.body.append(box);box.focus();});
    await page.keyboard.press('Control+V');
    assert.equal(await page.locator('#paste-check').inputValue(),'synthetic runtime reply');
    await page.evaluate(()=>document.getElementById('paste-check').remove());
    await page.getByLabel('选先做哪一句',{exact:true}).click();
    await option(page,'H04 synthetic supplement');
    let releaseTasks;
    const heldTasks=new Promise(resolve=>{releaseTasks=resolve;});
    let oldSnapshot;
    const captured=new Promise(resolve=>{oldSnapshot=resolve;});
    await page.route('**/api/tasks',async route=>{
      if(route.request().method()!=='GET')return route.continue();
      const response=await route.fetch();const rows=await response.json();
      if(rows.some(task=>task.status==='review')){
        oldSnapshot(rows);await heldTasks;
      }
      await route.fulfill({response,json:rows});
    });
    await page.getByRole('button',{name:'重试',exact:true}).click();
    await page.locator('.conversation-state').filter({hasText:'已完成'}).waitFor();
    const oldRows=await captured;
    await send(page,'LONG H04 next accepted while old refresh pending');
    await page.locator('.composer').getByRole('button',{name:'停止执行',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'停止执行',exact:true}).count(),1);
    assert.ok(await page.locator('.conversation-state').evaluate(node=>node.classList.contains('sr-only')));
    releaseTasks();
    await page.waitForTimeout(300);
    await page.locator('.conversation-entry').filter({hasText:'LONG H04 next accepted while old refresh pending'}).waitFor();
    const tasks=await get('api/tasks');assert.equal(tasks.length,1);assert.equal(tasks[0].status,'running');
    assert.ok(tasks[0].revision>oldRows[0].revision);
    // 待办里的 AI工作看得到它在做，从详情回到那段对话再停
    await page.locator('.sidebar [data-nav="todo"]').click();
    const card=page.getByRole('region',{name:'AI工作'}).locator('.wm-card.is-ai').filter({hasText:'H04 synthetic first'});
    await card.click();
    const detail=page.getByRole('dialog',{name:'H04 synthetic first'});
    await detail.getByRole('button',{name:'停止',exact:true}).waitFor();
    await detail.getByLabel('更多',{exact:true}).click();
    await option(page,'看来源聊天');
    await page.getByRole('button',{name:'停止执行',exact:true}).click();
    await page.locator('p.conversation-state, .thread-note').filter({hasText:'停下了'}).waitFor();
    const runs=await get(`api/tasks/${tasks[0].id}/runs`);assert.equal(runs.length,3);
    assert.deepEqual(runs.map(run=>run.status),['completed','completed','stopped']);
    assert.ok(!await page.locator('.conversation-screen').textContent().then(text=>text.includes('synthetic-thread')));
  });
  // 图表回复生成图片：没有剪贴板接口也能得到一张完整的图
  await run('reply-image-from-chat',1440,async({page})=>{
    const chart='销售额逐月上升。\n\n```visual ocean\nroot = Card([t, l])\nt = BarChart(["一月", "二月"], [Series("销售额", [12, 18])])\nl = LineChart(["一月", "二月", "三月"], [Series("回款", [9, 14, 12]), Series("开票", [8, 11, 15])])\n```\n\n| 产品 | 数量 |\n| --- | --- |\n| 样例甲 | 12 |';
    await page.route('**/api/conversations/*/messages',async route=>{
      if(route.request().method()!=='GET')return route.continue();
      const response=await route.fetch();const rows=await response.json();
      await route.fulfill({response,json:rows.map(row=>row.role==='assistant'?{...row,content:chart}:row)});
    });
    await openFirst(page);
    // 页面一滚菜单就收起：先让按钮滚到位、图表画完，过两帧再点开
    const picture=async()=>{
      await page.locator('.reply-visual svg').first().waitFor();await settle(page);
      const more=page.getByLabel('更多',{exact:true}).last();await more.scrollIntoViewIfNeeded();
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      await more.click();await option(page,'生成图片');
    };
    await picture();
    const dialog=page.getByRole('dialog',{name:'图片已生成',exact:true});await dialog.waitFor();
    const size=await dialog.locator('img').evaluate(async image=>{await image.decode();return [image.naturalWidth,image.naturalHeight];});
    assert.equal(size[0],1360);assert.ok(size[1]>600);
    const saved=page.waitForEvent('download');await dialog.getByRole('button',{name:'下载',exact:true}).click();
    assert.match((await saved).suggestedFilename(),/^H04 synthetic (first|supplement)\.png$|^LONG H04 .*\.png$/);
    await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
    // 界面是深色时，图片仍和浅色下的一样，界面本身不变
    const shot=dialog.locator('img');
    const pixels=()=>shot.evaluate(async image=>{await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const paint=canvas.getContext('2d');paint.drawImage(image,0,0);return {size:[canvas.width,canvas.height],data:[...paint.getImageData(0,0,canvas.width,canvas.height).data].filter((_,index)=>index%29===0)};});
    const again=async()=>{await picture();await dialog.waitFor();const value=await pixels();if(process.env.REPLY_IMAGE_DIR)writeFileSync(`${process.env.REPLY_IMAGE_DIR}/${await page.evaluate(()=>document.documentElement.className||'light')}.png`,Buffer.from((await shot.getAttribute('src')).split(',')[1],'base64'));await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});return value;};
    const light=await again();await page.evaluate(()=>document.documentElement.classList.add('dark'));const dark=await again();
    assert.deepEqual(dark.size,light.size);
    assert.ok(dark.data.filter((value,index)=>Math.abs(value-light.data[index])>24).length<light.data.length/2000);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.reply-visual')).color),'rgb(244, 244, 245)');
    await page.evaluate(()=>document.documentElement.classList.remove('dark'));
  });
  // 有帮助、需改进各一个按钮；来源每一项用同一行模板
  await run('feedback-buttons-and-sources',1440,async({page})=>{
    const base={price_dates:[],units:[],basis:'合成',inherited:false,queried_at:'2026-12-01T02:00:00Z'};
    // 反馈接口核对来源：转发时换成接口自己的地址，校验仍然生效
    await page.route('**/api/feedback/answers/*',async route=>{const url=new URL(route.request().url());
      await route.fulfill({response:await route.fetch({url:new URL(url.pathname+url.search,api).href,headers:{...route.request().headers(),origin:api.origin}})});});
    await page.route('**/api/feedback/answers/*/evidence',route=>route.fulfill({json:{state:'incomplete',failed_queries:0,
      sources:[{...base,scope:'crm',title:'CRM',subject:'拜访记录',records:'样例公司',coverage:'complete',complete:true},
        {...base,scope:'mes',title:'MES',subject:'设备产出记录',records:'',coverage:'partial',complete:true}],
      references:[{url:'https://example.com/a',title:'样例网页',site:'example.com'}]}}));
    await openFirst(page);
    const up=page.getByRole('button',{name:'有帮助',exact:true}).last(),down=page.getByRole('button',{name:'需改进',exact:true}).last();
    const pressed=(button,value)=>button.and(page.locator(`[aria-pressed="${value}"]`)).waitFor();
    const saved=()=>page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().includes('/api/feedback/answers/'));
    let done=saved();await up.click();assert.equal((await done).status(),200);
    await pressed(up,true);
    // 问题点必选，补充说明选填
    await down.click();
    const panel=page.getByRole('dialog',{name:'哪里要改进',exact:true});await panel.waitFor();
    await settle(page);
    assert.ok(await panel.evaluate(node=>{const box=node.getBoundingClientRect();return box.top>=0&&box.left>=0&&box.bottom<=innerHeight&&box.right<=innerWidth;}));
    assert.equal(await panel.getByRole('button',{name:'提交',exact:true}).isDisabled(),true);
    await panel.getByRole('button',{name:'内容不对',exact:true}).click();
    done=saved();await panel.getByRole('button',{name:'提交',exact:true}).click();
    const response=await done;assert.equal(response.status(),200);
    assert.deepEqual(response.request().postDataJSON(),{vote:'down',reason:'内容不准确',note:''});
    await panel.waitFor({state:'detached'});await pressed(down,true);await pressed(up,false);
    // 再点一次撤销
    done=saved();await down.click();assert.equal((await done).status(),200);
    await pressed(down,false);
    await page.locator('.answer-evidence').last().click();
    const rows=page.locator('.answer-sources').last().locator('li');await rows.first().waitFor();
    assert.deepEqual(await rows.locator('b').allTextContents(),['拜访记录','设备产出记录','样例网页']);
    assert.match(await rows.nth(0).locator('small').textContent(),/^CRM · 样例公司 · 已取全/);
    assert.match(await rows.nth(1).locator('small').textContent(),/^MES · 只查了一部分/);
    assert.equal(await rows.nth(2).getByRole('link').getAttribute('href'),'https://example.com/a');
  });
  await run('h04-actual-app-disconnect-stop-and-revoke',390,async({page,context,get})=>{
    let disconnected=false;
    await page.route('**/api/conversations/*/executions/*/events?*',route=>{
      if(!disconnected){disconnected=true;return route.abort('connectionclosed');}
      return route.continue();
    });
    await send(page,'LONG H04 synthetic cancellation');
    await page.locator('.chat-turn--assistant').filter({hasText:'synthetic'}).waitFor();
    const list=await get('api/conversations');const current=list.find(row=>row.title.startsWith('LONG H04'));
    assert.ok(current);
    const active=()=>get(`api/conversations/${current.id}/active-execution`);
    const before=await active();assert.ok(before);
    const input=page.getByLabel('输入消息',{exact:true});
    await input.fill('H04 running supplement');
    assert.equal(await page.getByRole('button',{name:'发送',exact:true}).count(),0);
    await page.getByRole('button',{name:'补充一句',exact:true}).waitFor();
    const steered=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/steer'));
    await input.press('Enter');
    assert.deepEqual(await (await steered).json(),{accepted:true});
    await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='');
    await input.fill('H04 next draft');
    const stop=page.getByRole('button',{name:'停止执行',exact:true});
    assert.equal(await stop.count(),1);
    await stop.click();
    await page.locator('.thread-note').filter({hasText:'停下了'}).waitFor();
    assert.equal(await input.inputValue(),'H04 next draft');
    assert.equal(await stop.count(),0);
    assert.equal(await page.getByRole('button',{name:'发送',exact:true}).isEnabled(),true);
    assert.equal(await active(),null);
    const messages=await get(`api/conversations/${current.id}/messages`);
    assert.deepEqual(messages.filter(row=>row.role==='user'&&row.run_id===before.id).map(row=>row.content),['H04 running supplement']);
    assert.equal(messages.filter(row=>row.role==='user'&&!row.run_id).length,1);
    assert.equal(disconnected,true);
    await input.fill('');
    const admin=await browser.newContext();
    try {
      await signIn(admin.request,origin,'test-admin',process.env.H04_TEST_PASSWORD);
      const users=await (await admin.request.get(origin+'api/users')).json();
      const alice=users.find(user=>user.username==='alice');
      await send(page,'LONG H04 synthetic revocation');
      await page.getByRole('button',{name:'停止执行',exact:true}).waitFor();
      assert.equal((await active()).status,'running');
      assert.equal((await admin.request.patch(origin+`api/users/${alice.id}`,{data:{ai_enabled:false}})).status(),200);
      await page.getByRole('main',{name:'登录搭子',exact:true}).waitFor();
      assert.equal(await page.locator('.conversation-entry').count(),0);
      assert.equal((await context.request.get(origin+'api/conversations')).status(),401);
    } finally {await admin.close();}
  });
  console.log(JSON.stringify(evidence));
} finally {await browser?.close();await server.close();}
