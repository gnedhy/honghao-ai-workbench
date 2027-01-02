import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';
import {signIn} from './signed-in.mjs';
// CI 里偶尔一直等不到动画结束或下一帧，会拖到整个用例超时；这类等待都要有上限，触发时留一行记录
const settleAnimations=async page=>{if(!await page.evaluate(()=>Promise.race([Promise.all(document.getAnimations({subtree:true}).filter(a=>a.effect?.getComputedTiming().iterations!==Infinity&&a.effect.target?.checkVisibility()).map(a=>a.finished.catch(()=>{}))).then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),5000))])))console.error('frame wait capped');};

const api = new URL(process.env.H03_TEST_API ?? '');
assert.equal(api.hostname,'127.0.0.1');
assert.ok(api.port && !['8000','8080'].includes(api.port) && process.env.H03_TEST_PASSWORD);
const output = '.scratch/h03-ui';
mkdirSync(output,{recursive:true});
const server = await createServer({configFile:false,logLevel:'silent',optimizeDeps:{entries:['index.html']},plugins:[react()],
  cacheDir:output+'/vite-cache',server:{watch:null,host:'127.0.0.1',port:0,hmr:false,proxy:{'/api':api.origin}}});
const evidence=[];
let browser;
try {
  await server.listen();
  browser=await chromium.launch({headless:true});
  const origin=server.resolvedUrls.local[0];
  async function run(name, username, width, check) {
    const context=await browser.newContext({viewport:{width,height:1000}});
    const page=await context.newPage();page.setDefaultTimeout(Number(process.env.UI_WAIT)||30000);
    const errors=[];page.on('pageerror',error=>errors.push(error.name));
    await signIn(context.request,origin,username,process.env.H03_TEST_PASSWORD);
    const get=async path=>{const r=await context.request.get(origin+path);assert.equal(r.status(),200);return r.json();};
    try {
      await page.goto(origin);
      await page.locator('#root .app-main, #root main').first().waitFor();
      await check({page,context,get,origin});
      assert.deepEqual(errors,[]);
      // 只等看得见的动画：收起的 <details> 里的动画（如模型菜单的强度文字）播完也不触发 finished，会一直等下去。
      await settleAnimations(page);
      await page.screenshot({path:`${output}/${width}-${name}.png`,fullPage:true});
      evidence.push({name,status:'passed',width});
    } catch(error) {await page.screenshot({path:`${output}/${width}-${name}-failed.png`,fullPage:true});throw error;}
    finally {await context.close();}
  }
  /** 代替模型把一句话认成「交给 AI 的事」，其余都走真实接口 */
  const sortAsWork=(page,title)=>page.route('**/api/conversation-work/sort',route=>route.fulfill({json:{kind:'work',title,questions:[],items:[]}}));
  const openAiWork=async page=>{await page.locator('.sidebar [data-nav="todo"]').click();await page.getByRole('region',{name:'AI工作'}).waitFor();};
  await run('h03-actual-app-task-continuity','h03-alice',1440,async({page,get,origin})=>{
    await sortAsWork(page,'H03 synthetic first goal');
    const draft=page.getByLabel('输入消息',{exact:true});
    await draft.fill('整理 H03 synthetic first goal');await page.locator('.composer__submit:enabled').waitFor();await draft.press('Enter');
    const handOff=page.getByRole('dialog',{name:'交给 AI 的事'});await handOff.waitFor();
    assert.equal((await get('api/tasks')).length,0,'卡片上点了开始才创建');
    await handOff.getByRole('button',{name:'开始',exact:true}).click();await handOff.waitFor({state:'detached'});
    await page.locator('.chat-work').filter({hasText:'H03 synthetic first goal'}).waitFor();
    const tasks=await get('api/tasks');assert.equal(tasks.length,1);
    const conv=(await get('api/conversations')).find(row=>row.id!==tasks[0].conversation_id);
    assert.equal(await page.locator('.conversation-row').count(),1,'AI 在后台做事的那段会话不列在侧栏');
    const create=await page.request.post(origin+'api/projects',{data:{title:'H03 synthetic project'}});
    assert.equal(create.status(),201);
    const project=await create.json();

    // 刷新后从侧栏打开：消息没读到之前不能发，草稿在归到项目、遇到冲突时都留着
    let releaseHistory,historyReceived,releaseAssociation,associationReceived;
    const heldHistory=new Promise(resolve=>{releaseHistory=resolve;}),historyCaptured=new Promise(resolve=>{historyReceived=resolve;});
    const heldAssociation=new Promise(resolve=>{releaseAssociation=resolve;}),associationCaptured=new Promise(resolve=>{associationReceived=resolve;});
    const conversationPath='/api/conversations/'+conv.id;
    let holdHistory=true,holdAssociation=true;
    await page.reload();
    await page.route(url=>url.pathname===conversationPath||url.pathname===conversationPath+'/messages',async route=>{
      const path=new URL(route.request().url()).pathname;
      if(holdHistory&&path===conversationPath+'/messages'&&route.request().method()==='GET'){
        holdHistory=false;const response=await route.fetch();historyReceived();await heldHistory;return route.fulfill({response});
      }
      if(holdAssociation&&path===conversationPath&&route.request().method()==='PATCH'){
        holdAssociation=false;const response=await route.fetch();associationReceived();await heldAssociation;return route.fulfill({response});
      }
      return route.continue();
    });
    await page.locator('.conversation-row').filter({hasText:conv.title}).click();
    await historyCaptured;
    assert.equal(await page.locator('.composer__submit').last().isDisabled(),true);
    releaseHistory();
    await page.locator('.chat-work').filter({hasText:'H03 synthetic first goal'}).waitFor();
    const reply=page.getByLabel('输入消息',{exact:true});await reply.fill('H03 before reassociation');
    const external=await page.request.patch(origin+`api/conversations/${conv.id}`,{data:{project_id:null,revision:conv.revision}});
    assert.equal(external.status(),200);
    const row=()=>page.locator('.sidebar-conversation').filter({hasText:conv.title});
    const selectProject=async choice=>{
      await row().hover();await row().getByLabel(conv.title+'会话操作',{exact:true}).click();
      await page.getByRole('button',{name:'归到项目',exact:true}).click();
      await page.getByRole('button',{name:choice,exact:true}).last().click();
    };
    await selectProject(project.title);await associationCaptured;
    assert.equal(await reply.inputValue(),'H03 before reassociation');
    await reply.fill('H03 after conflict');releaseAssociation();
    await page.getByText('没有改成，再试一次').first().waitFor();
    assert.equal(await reply.inputValue(),'H03 after conflict');
    await selectProject(project.title);
    await page.getByText(`已归到「${project.title}」`).first().waitFor();
    assert.equal((await get('api/conversations')).find(item=>item.id===conv.id).project_id,project.id);
    await page.locator('.project-entry').filter({hasText:conv.title}).waitFor();
    await selectProject('不归项目');
    await page.getByText('已移出项目').first().waitFor();
    assert.equal((await get('api/conversations')).find(item=>item.id===conv.id).project_id,null);
    assert.equal(await reply.inputValue(),'H03 after conflict');
    await reply.fill('');

    const onBoard=async()=>{
      await openAiWork(page);
      const card=page.locator('.wm-card.is-ai').filter({hasText:'H03 synthetic first goal'});await card.waitFor();assert.equal(await card.count(),1);return card;
    };
    await (await onBoard()).click();
    await page.getByRole('dialog',{name:'H03 synthetic first goal'}).getByText('整理 H03 synthetic first goal').waitFor();
    await page.reload();await page.locator('.sidebar__brand').waitFor();await onBoard();
    const after=await get('api/tasks');assert.equal(after.length,1);assert.equal(after[0].id,tasks[0].id);assert.equal(after[0].latest_run,null);
  });
  await run('h03-private-app-reader','h03-bob',390,async({page,get})=>{
    assert.deepEqual(await get('api/tasks'),[]);
    assert.deepEqual(await get('api/conversations'),[]);
    assert.equal(await page.locator('.conversation-entry').count(),0);
    const draft=page.getByLabel('输入消息',{exact:true});await draft.fill('H03 private mobile draft');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  });
  await run('h03-account-ai-grant-with-exit-protection','test-admin',1440,async({page,get})=>{
    await page.locator('.profile-trigger').click();
    await page.getByRole('menuitem',{name:/^设置/}).click();
    const settings=page.getByRole('dialog',{name:'设置',exact:true});
    await settings.getByRole('button',{name:/^用户/}).click();
    await settings.getByRole('button').filter({hasText:'h03-new'}).first().click();
    const chat=settings.getByRole('switch',{name:'聊天',exact:true});
    await chat.click();assert.equal(await chat.getAttribute('aria-checked'),'true');
    await settings.getByRole('button',{name:'关闭',exact:true}).first().click();
    await page.getByRole('button',{name:'继续编辑',exact:true}).click();
    assert.equal(await chat.getAttribute('aria-checked'),'true');
    await settleAnimations(page);
    await page.screenshot({path:output+'/1440-ai-grant-editor.png',fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await chat.scrollIntoViewIfNeeded();
    await chat.focus();await chat.press('Space');
    assert.equal(await chat.getAttribute('aria-checked'),'false');
    await chat.press('Space');assert.equal(await chat.getAttribute('aria-checked'),'true');
    const box=await chat.boundingBox();assert.ok(box && box.x>=0 && box.x+box.width<=390);
    await page.screenshot({path:output+'/390-ai-grant-editor.png',fullPage:true});
    await page.setViewportSize({width:1440,height:1000});
    await settings.getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('.pe-confirm').getByRole('button',{name:'确定',exact:true}).click();
    await page.getByText('权限已保存').first().waitFor();
    assert.equal((await get('api/users')).find(user=>user.username==='h03-new').ai_enabled,true);
  });
  console.log(JSON.stringify(evidence));
} finally {await browser?.close();await server.close();}
