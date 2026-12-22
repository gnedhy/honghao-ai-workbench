import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {build,preview} from 'vite';
import {chromium} from 'playwright';

const api=new URL(process.env.H06_TEST_API??'');assert.equal(api.hostname,'127.0.0.1');assert.ok(api.port&&process.env.H06_TEST_PASSWORD);
const output=process.env.H06_UI_OUTPUT??'.scratch/h06-ui';mkdirSync(output,{recursive:true});
const dist=path.resolve('.scratch/h06-modes-ui/dist');
await build({configFile:'vite.config.ts',logLevel:'silent',build:{outDir:dist}});
const server=await preview({configFile:false,logLevel:'silent',build:{outDir:dist},preview:{host:'127.0.0.1',port:0,proxy:{'/api':api.origin}}});
let browser;const results=[];
try{
 browser=await chromium.launch();
 const origin=server.resolvedUrls.local[0];
 async function modeLoop({page,context,width,nav,origin,errors}){
   await page.goto(origin);await page.locator('.sidebar__brand').waitFor();
   if(width===390)await page.getByRole('button',{name:'打开导航',exact:true}).click();
   await page.getByRole('button',{name:'插件',exact:true}).click();
   const builtins=page.locator('.skills-row').filter({has:page.locator('.skills-status--on[data-builtin]')});
   await builtins.first().waitFor();
   assert.deepEqual((await builtins.locator('strong').allTextContents()).sort(),['Documents','PDF','Presentations','Skill Creator']);
   await builtins.filter({hasText:'Documents'}).click();
   const detail=page.getByRole('dialog',{name:'技能详情'});
   await detail.getByRole('heading',{name:'Documents'}).waitFor();
   assert.equal(await detail.getByRole('switch').count(),0);
   await detail.getByRole('button',{name:'关闭详情',exact:true}).click();
   // 有 MCP 权限的员工：只列出授权的服务，详情和管理员一样，重新测试只测这一个服务。
   await page.getByRole('tab',{name:'MCP',exact:true}).click();
   const service=page.locator('.plugin-connections .skills-row');await service.first().waitFor();
   assert.deepEqual(await service.locator('strong').allTextContents(),['CRM']);
   await service.click();
   const connection=page.getByRole('dialog',{name:'CRM 连接详情',exact:true});
   await connection.getByText('crm_query',{exact:true}).waitFor();
   for(const text of ['运行正常','上次检测','连接测试','工具检测'])assert.ok((await connection.innerText()).includes(text),text);
   const retest=page.waitForResponse(r=>r.url().includes('/api/mcp-connections?')&&r.url().includes('refresh=true'));
   await connection.getByRole('button',{name:'重新测试',exact:true}).click();
   assert.deepEqual((await (await retest).json()).map(row=>row.name),['CRM']);
   await connection.getByRole('button',{name:'关闭详情',exact:true}).click();await connection.waitFor({state:'hidden'});
   const add=page.getByLabel('添加文件',{exact:true}),menu=page.locator('.workspace-file-menu>div');
   await nav();await page.getByRole('tab',{name:'工作',exact:true}).click();
   const draft=page.getByRole('textbox',{name:'输入工作要求',exact:true});
   await draft.fill('甲乙');await draft.press('ArrowLeft');
   await add.click();await menu.getByRole('button',{name:'选择技能',exact:true}).click();
   const picker=page.getByRole('dialog',{name:'选择技能'});
   const names=picker.locator('.skills-row strong');
   await names.filter({hasText:/^Documents$/}).waitFor();
   const positions=await names.evaluateAll(items=>items.map(item=>item.getBoundingClientRect().left));
   assert.ok(positions.length>=4&&positions.every(x=>x===positions[0]),'抽屉中的技能名称应单列对齐');
   await picker.getByRole('textbox',{name:'搜索技能'}).fill('Documents');
   await picker.getByRole('button',{name:/Documents/}).press('Enter');
   const picked=draft.getByRole('button',{name:'移除技能 Documents',exact:true});
   await picked.waitFor();assert.equal(await draft.textContent(),'甲Documents乙');
   await picked.click();assert.equal(await draft.inputValue(),'甲乙');
   await add.click();await menu.getByRole('button',{name:'计划模式',exact:false}).click();
   await draft.fill('H06_PLAN_TWO');
   const planSubmit=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/api/conversation-submissions'));
   await page.getByRole('button',{name:'交给智能体执行',exact:true}).click();assert.equal((await (await planSubmit).json()).message.execution_mode,'plan');
   await page.getByRole('group',{name:'使用哪种格式？',exact:true}).waitFor();
   await page.getByText('我先确认报告格式，再整理计划。',{exact:true}).waitFor();
   await page.getByText('需要先了解你的偏好。',{exact:true}).waitFor();
   assert.equal(await page.locator('.chat-turn--assistant').count(),0);
   await page.reload();
   if(width===390)await page.getByRole('button',{name:'打开导航',exact:true}).click();
   await page.locator('.sidebar-needs-input').first().waitFor();
   await page.getByRole('button',{name:'H06_PLAN_TWO 需要用户输入',exact:true}).click();
   await page.getByRole('group',{name:'使用哪种格式？',exact:true}).waitFor();
   assert.equal(await page.locator('.work-thread__messages .execution-questions').count(),0);
   assert.equal(await page.locator('.conversation-composer').count(),0);
   assert.equal(await page.locator('.execution-questions textarea').count(),0);
   await page.getByText('我先确认报告格式，再整理计划。',{exact:true}).waitFor();
   assert.equal(await page.getByText('模型未提供可展示的思考摘要。',{exact:true}).count(),0);
   await page.screenshot({path:`${output}/${width}-native-plan-question.png`});
   await page.getByRole('button',{name:'1 表格',exact:false}).click();
   await page.getByRole('group',{name:'需要多详细？',exact:true}).waitFor();
   const custom=page.getByRole('textbox',{name:'内容深度：补充回答'});
   await custom.fill('详细核对后附一句结论');
   await page.getByRole('button',{name:'收起问题',exact:true}).click();
   assert.equal(await page.locator('.conversation-composer').count(),1);
   await page.getByRole('button',{name:'需要用户输入 · 继续回答',exact:true}).click();
   assert.equal(await custom.inputValue(),'详细核对后附一句结论');
   await page.setViewportSize({width,height:560});
   assert.ok(await page.locator('.execution-questions').evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));
   assert.ok(await page.getByRole('button',{name:'发送',exact:true}).isVisible());
   await page.setViewportSize({width,height:900});
   await page.screenshot({path:`${output}/${width}-plan-question-step2.png`});
   await custom.press('Enter');
   const confirm=page.getByRole('button',{name:'确认计划并执行',exact:true});await confirm.waitFor();
   const executeSubmit=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/submissions'));
   await confirm.click();assert.equal((await (await executeSubmit).json()).message.execution_mode,'default');
   await page.waitForFunction(()=>!document.querySelector('.composer button[aria-label="停止执行"]'));
   await nav();await page.getByRole('tab',{name:'工作',exact:true}).click();
   await add.click();await menu.getByRole('button',{name:'目标模式',exact:false}).click();
   await page.getByRole('textbox',{name:'输入工作要求',exact:true}).fill('H06_GOAL LONG');
   await page.getByRole('button',{name:'交给智能体执行',exact:true}).click();
   await page.getByText('目标：进行中',{exact:true}).waitFor();
   await page.getByRole('button',{name:'停止执行',exact:true}).click();
   await page.getByRole('button',{name:'继续目标',exact:true}).waitFor();
   await page.screenshot({path:`${output}/${width}-native-goal-paused.png`});
   await page.getByRole('button',{name:'继续目标',exact:true}).click();
   await page.getByText('目标：已完成',{exact:true}).waitFor({timeout:20000});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

   assert.deepEqual(errors,[]);
 }
 async function run(name,width,check){
  const context=await browser.newContext({viewport:{width,height:900},hasTouch:width===390});const page=await context.newPage();page.setDefaultTimeout(12000);
  const errors=[],expectedErrors=new Set();page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!(m.text().includes('422')&&m.location().url.includes('/api/ai-files/uploads/'))&&!(m.text().includes('503')&&expectedErrors.delete(m.location().url)))errors.push(m.text()+' '+m.location().url);});
  assert.equal((await context.request.post(origin+'api/login',{data:{username:width===390?'bob':'alice',password:process.env.H06_TEST_PASSWORD}})).status(),200);
  const nav=async()=>{if(width===390)await page.getByRole('button',{name:'打开导航',exact:true}).click();await page.getByRole('button',{name:'新聊天',exact:true}).click();};
  try{
   await check({page,context,width,nav,origin,errors,expectedErrors});
   results.push({name,width,passed:true});
  }catch(error){await page.screenshot({path:`${output}/${width}-failed.png`});throw error;}finally{await context.close();}
 }
 await run('h06-modes-desktop',1280,async state=>{await modeLoop(state);});
 await run('h06-modes-mobile',390,async state=>{await modeLoop(state);});
 process.stdout.write(JSON.stringify(results));
}finally{await browser?.close();await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
