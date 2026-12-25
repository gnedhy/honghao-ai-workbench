import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';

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
    const page=await context.newPage();const errors=[];
    page.on('pageerror',error=>errors.push(error.name));
    // 失败时把现场写进输出：CI 上看不到页面，只有超时提示查不出原因
    const trail=[];page.on('framenavigated',frame=>trail.push('打开 '+new URL(frame.url()).pathname));
    page.on('response',response=>{const path=new URL(response.url()).pathname;if(path.startsWith('/api/'))trail.push(`${response.request().method()} ${path} ${response.status()}`);});
    assert.equal((await context.request.post(origin+'api/login',{data:{username:'alice',password:process.env.H04_TEST_PASSWORD}})).status(),200);
    const get=async path=>{const response=await context.request.get(origin+path);assert.equal(response.status(),200);return response.json();};
    try {
      await page.goto(origin);await page.locator('.sidebar__brand').waitFor();
      if(width<600)await page.getByRole('button',{name:'打开导航',exact:true}).click();
      await page.getByRole('button',{name:'新聊天',exact:true}).click();
      assert.equal(await page.getByRole('tab',{name:'聊天',exact:true}).getAttribute('aria-selected'),'true');
      await page.getByRole('tab',{name:'工作',exact:true}).click();
      await check({page,context,get});
      assert.deepEqual(errors,[]);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.screenshot({path:`${output}/${width}-${name}.png`,fullPage:true});
      evidence.push({name,status:'passed',width});
    } catch(error) {
      const state=await page.evaluate(()=>({dialogs:[...document.querySelectorAll('dialog')].map(node=>node.innerText.slice(0,200)),feedback:[...document.querySelectorAll('.answer-feedback-menu')].map(node=>`${node.querySelector('[data-vote]')?.dataset.vote??'-'} ${node.checkVisibility()?'显示':'隐藏'}`),text:document.body.innerText.slice(-600)})).catch(reason=>String(reason));
      console.error(JSON.stringify({name,errors,state,trail:trail.slice(-25)},null,1));
      await page.screenshot({path:`${output}/${width}-${name}-failed.png`,fullPage:true});throw error;}
    finally {await context.close();}
  }
  const send=async(page,text)=>{
    await page.getByLabel('输入工作要求',{exact:true}).fill(text);
    await page.getByRole('button',{name:'交给智能体执行',exact:true}).click();
    await page.locator('.conversation-entry').filter({hasText:text}).waitFor();
  };
  await run('h04-actual-app-execute-and-reconcile',1440,async({page,context,get})=>{
    let failConfig=true;
    await page.route('**/api/conversations/runtime-status',route=>failConfig
      ? route.fulfill({status:503,json:{detail:'Synthetic config read failure'}}) : route.continue());
    // Seed two accepted pending inputs to keep the H04 ordering check explicit.
    // H05's normal submit now starts the accepted input automatically.
    const firstReply=await context.request.post(origin+'api/conversation-submissions',{data:{title:'H04 synthetic first',project_id:null,mode:'work',content:'H04 synthetic first',submission_key:crypto.randomUUID()}});
    assert.equal(firstReply.status(),201);const first=await firstReply.json();
    assert.equal((await context.request.post(origin+`api/conversations/${first.conversation.id}/submissions`,{data:{mode:'work',content:'H04 synthetic supplement',submission_key:crypto.randomUUID()}})).status(),201);
    await page.reload();await page.getByRole('button',{name:'H04 synthetic first',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'AI 执行配置读取失败'}).waitFor();
    failConfig=false;
    await page.getByRole('button',{name:'重新读取执行状态',exact:true}).click();
    await page.getByRole('button',{name:'重试',exact:true}).waitFor();
    await page.getByLabel('选择待执行消息',{exact:true}).click();
    await page.getByRole('button',{name:'H04 synthetic first',exact:true}).last().click();
    let failRefresh=true;
    await page.route('**/api/tasks',route=>failRefresh && route.request().method()==='GET'
      ? route.fulfill({status:503,json:{detail:'Synthetic read failure'}}) : route.continue());
    await page.getByRole('button',{name:'重试',exact:true}).click();
    await page.locator('.conversation-state').filter({hasText:'已完成'}).waitFor();
    await page.getByRole('alert').filter({hasText:'正文与任务读取失败'}).waitFor();
    failRefresh=false;
    await page.getByRole('button',{name:'重新读取执行状态',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'正文与任务读取失败'}).waitFor({state:'hidden'});
    await page.locator('.chat-turn--assistant').filter({hasText:'synthetic runtime reply'}).waitFor();
    assert.equal(await page.locator('.chat-turn--assistant').filter({hasText:'synthetic runtime reply'}).count(),1);
    // 线上是 http，浏览器不开放剪贴板接口；复制按钮仍要真的能粘贴出来
    await page.evaluate(()=>Object.defineProperty(window,'isSecureContext',{value:false,configurable:true}));
    await page.getByRole('button',{name:'复制回复',exact:true}).click();
    await page.getByRole('status').getByText('已复制',{exact:true}).waitFor();
    await page.evaluate(()=>{const box=document.createElement('textarea');box.id='paste-check';document.body.append(box);box.focus();});
    await page.keyboard.press('Control+V');
    assert.equal(await page.locator('#paste-check').inputValue(),'synthetic runtime reply');
    await page.evaluate(()=>document.getElementById('paste-check').remove());
    await page.getByLabel('选择待执行消息',{exact:true}).click();
    await page.getByRole('button',{name:'H04 synthetic supplement',exact:true}).click();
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
    await page.getByRole('button',{name:'任务面板',exact:true}).click();
    await page.getByRole('group',{name:'显示方式'}).getByRole('button',{name:'列表',exact:true}).click();
    await page.locator('.task-board').waitFor();
    await page.locator('.task-table .task-status').filter({hasText:'执行中'}).waitFor();
    await page.locator('.task-table').getByRole('button',{name:'查看任务：H04 synthetic first',exact:true}).click();
    await page.getByRole('button',{name:'查看对话',exact:true}).click();
    await page.getByRole('button',{name:'停止执行',exact:true}).click();
    await page.locator('p.conversation-state').filter({hasText:'已停止'}).waitFor();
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
    await page.getByRole('button',{name:'H04 synthetic first',exact:true}).click();
    await page.getByRole('button',{name:'生成图片',exact:true}).first().click();
    const dialog=page.getByRole('dialog',{name:'图片已生成',exact:true});await dialog.waitFor();
    const size=await dialog.locator('img').evaluate(async image=>{await image.decode();return [image.naturalWidth,image.naturalHeight];});
    assert.equal(size[0],1360);assert.ok(size[1]>600);
    const saved=page.waitForEvent('download');await dialog.getByRole('button',{name:'下载图片',exact:true}).click();
    assert.match((await saved).suggestedFilename(),/^AI小组回复.*\.png$/);
    await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
    // 界面是深色时，图片仍和浅色下的一样，界面本身不变
    const shot=dialog.locator('img');
    const pixels=()=>shot.evaluate(async image=>{await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const paint=canvas.getContext('2d');paint.drawImage(image,0,0);return {size:[canvas.width,canvas.height],data:[...paint.getImageData(0,0,canvas.width,canvas.height).data].filter((_,index)=>index%29===0)};});
    const again=async()=>{await page.getByRole('button',{name:'生成图片',exact:true}).first().click();await dialog.waitFor();const value=await pixels();if(process.env.REPLY_IMAGE_DIR)writeFileSync(`${process.env.REPLY_IMAGE_DIR}/${await page.evaluate(()=>document.documentElement.className||'light')}.png`,Buffer.from((await shot.getAttribute('src')).split(',')[1],'base64'));await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});return value;};
    const light=await again();await page.evaluate(()=>document.documentElement.classList.add('dark'));const dark=await again();
    assert.deepEqual(dark.size,light.size);
    assert.ok(dark.data.filter((value,index)=>Math.abs(value-light.data[index])>24).length<light.data.length/2000);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.reply-visual')).color),'rgb(244, 244, 245)');
    await page.evaluate(()=>document.documentElement.classList.remove('dark'));
  });
  // 点赞点踩合成一个菜单，来源各类型用同一行模板
  await run('feedback-menu-and-sources',1440,async({page})=>{
    const base={price_dates:[],units:[],basis:'合成',inherited:false,queried_at:'2026-12-01T02:00:00Z'};
    // 反馈接口核对来源：转发时换成接口自己的地址，校验仍然生效
    await page.route('**/api/feedback/answers/*',async route=>{const url=new URL(route.request().url());
      await route.fulfill({response:await route.fetch({url:new URL(url.pathname+url.search,api).href,headers:{...route.request().headers(),origin:api.origin}})});});
    await page.route('**/api/feedback/answers/*/evidence',route=>route.fulfill({json:{state:'incomplete',failed_queries:0,
      sources:[{...base,scope:'crm',title:'CRM',subject:'拜访记录',records:'样例公司',coverage:'complete',complete:true},
        {...base,scope:'mes',title:'MES',subject:'设备产出记录',records:'',coverage:'partial',complete:true}],
      references:[{url:'https://example.com/a',title:'样例网页',site:'example.com'}]}}));
    await page.getByRole('button',{name:'H04 synthetic first',exact:true}).click();
    const menu=page.locator('.answer-feedback-menu').last(),trigger=menu.locator('> summary');
    const choose=async name=>{await trigger.click();await menu.getByRole('button',{name,exact:true}).click();};
    const saved=()=>page.waitForResponse(response=>response.request().method()==='PUT'&&response.url().includes('/api/feedback/answers/'));
    await trigger.click();
    assert.ok(await menu.locator('> div').evaluate(panel=>{const box=panel.getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight&&box.right<=innerWidth;}));
    await page.keyboard.press('Escape');
    let done=saved();await choose('有帮助');assert.equal((await done).status(),200);
    await menu.locator('[data-vote="up"]').waitFor();
    // 问题点必选，补充说明选填
    await choose('需改进');
    const dialog=page.getByRole('dialog',{name:'哪里需要改进？',exact:true});await dialog.waitFor();
    assert.equal(await dialog.getByLabel('补充说明',{exact:true}).count(),0);
    await dialog.getByRole('button',{name:'内容不准确',exact:true}).click();
    await dialog.getByLabel('补充说明',{exact:true}).waitFor();
    done=saved();await dialog.getByRole('button',{name:'提交反馈',exact:true}).click();
    const response=await done;assert.equal(response.status(),200);
    assert.deepEqual(response.request().postDataJSON(),{vote:'down',reason:'内容不准确',note:''});
    await dialog.waitFor({state:'detached'});await menu.locator('[data-vote="down"]').waitFor();
    done=saved();await choose('撤销评价');assert.equal((await done).status(),200);
    await menu.locator('[data-vote]').waitFor({state:'detached'});
    const sources=page.locator('.answer-evidence').last();await sources.locator('> summary').click();await sources.locator('.answer-source').first().waitFor();
    assert.deepEqual(await sources.locator('.answer-source > header strong').allTextContents(),['CRM','MES','网页']);assert.deepEqual(await sources.locator('.answer-source__name').allTextContents(),['拜访记录','设备产出记录','样例网页']);
    assert.equal(await sources.locator('[data-warn]').textContent(),'只查了一部分');
  });
  await run('h04-actual-app-disconnect-stop-and-revoke',390,async({page,context,get})=>{
    let disconnected=false;
    await page.route('**/api/conversations/*/executions/*/events?*',route=>{
      if(!disconnected){disconnected=true;return route.abort('connectionclosed');}
      return route.continue();
    });
    await send(page,'LONG H04 synthetic cancellation');
    await page.locator('.chat-turn--assistant').filter({hasText:'synthetic'}).waitFor();
    const tasks=await get('api/tasks');const current=tasks.find(task=>task.objective==='LONG H04 synthetic cancellation');
    assert.ok(current);
    const before=await get(`api/tasks/${current.id}/runs`);assert.equal(before.length,1);
    const input=page.getByLabel('输入工作要求',{exact:true});
    await page.getByPlaceholder('补充本轮要求…').fill('H04 running supplement');
    assert.equal(await page.getByRole('button',{name:'交给智能体执行',exact:true}).count(),0);
    const steered=page.waitForResponse(response=>response.request().method()==='POST'&&response.url().endsWith('/steer'));
    await input.press('Enter');
    assert.deepEqual(await (await steered).json(),{accepted:true});
    await page.waitForFunction(()=>document.querySelector('.composer textarea')?.value==='');
    await input.fill('H04 next draft');
    assert.equal(await page.locator('.composer').getByRole('button',{name:'停止执行',exact:true}).count(),1);
    await page.getByRole('button',{name:'停止执行',exact:true}).click();
    await page.locator('p.conversation-state').filter({hasText:'已停止'}).waitFor();
    assert.equal(await input.inputValue(),'H04 next draft');
    assert.equal(await page.locator('.composer').getByRole('button',{name:'停止执行',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'交给智能体执行',exact:true}).isEnabled(),true);
    const after=await get(`api/tasks/${current.id}/runs`);assert.equal(after.length,1);assert.equal(after[0].id,before[0].id);assert.equal(after[0].status,'stopped');
    const messages=await get(`api/conversations/${current.conversation_id}/messages`);
    assert.deepEqual(messages.filter(row=>row.role==='user'&&row.run_id===before[0].id).map(row=>row.content),['H04 running supplement']);
    assert.equal(disconnected,true);
    await page.getByLabel('输入工作要求',{exact:true}).fill('');
    const admin=await browser.newContext();
    try {
      assert.equal((await admin.request.post(origin+'api/login',{data:{username:'test-admin',password:process.env.H04_TEST_PASSWORD}})).status(),200);
      const users=await (await admin.request.get(origin+'api/users')).json();
      const alice=users.find(user=>user.username==='alice');
      await send(page,'LONG H04 synthetic revocation');
      await page.waitForFunction(async id=>{
        const rows=await fetch(`/api/tasks/${id}/runs`).then(response=>response.json());
        return Array.isArray(rows) && rows.length===2 && rows.at(-1).status==='running';
      },current.id);
      assert.equal((await admin.request.patch(origin+`api/users/${alice.id}`,{data:{ai_enabled:false}})).status(),200);
      await page.getByRole('region',{name:'登录 AI小组',exact:true}).waitFor();
      assert.equal(await page.locator('.conversation-entry').count(),0);
      assert.equal((await context.request.get(origin+'api/conversations')).status(),401);
    } finally {await admin.close();}
  });
  console.log(JSON.stringify(evidence));
} finally {await browser?.close();await server.close();}
