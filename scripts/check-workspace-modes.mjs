import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {build,preview} from 'vite';
import {chromium} from 'playwright';
import {signIn} from './signed-in.mjs';

const api=new URL(process.env.H06_TEST_API??'');assert.equal(api.hostname,'127.0.0.1');assert.ok(api.port&&process.env.H06_TEST_PASSWORD);
const output=process.env.H06_UI_OUTPUT??'.scratch/h06-ui';mkdirSync(output,{recursive:true});
const dist=path.resolve('.scratch/h06-modes-ui/dist');
await build({configFile:'vite.config.ts',logLevel:'silent',build:{outDir:dist}});
const server=await preview({configFile:false,logLevel:'silent',build:{outDir:dist},preview:{host:'127.0.0.1',port:0,proxy:{'/api':api.origin}}});
let browser;const results=[];
try{
 browser=await chromium.launch();
 const origin=server.resolvedUrls.local[0];
 async function modeLoop({page,context,width,origin,errors}){
   const draft=page.getByLabel('输入消息',{exact:true}),add=page.getByLabel('添加',{exact:true}),options=page.locator('.workspace-file-menu>div button[data-option]');
   const narrow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'页面不横向溢出');
   // 手机上插件在主页的「+」里进不了侧栏，聊天里也没有底部导航
   const plugins=async()=>{
     if(width!==390)return page.locator('.sidebar [data-nav="plugins"]').click();
     await add.click();await options.filter({hasText:'技能'}).click();await page.locator('.workspace-file-menu>div button').filter({hasText:'管理技能'}).click();
   };
   const home=async()=>{
     await page.evaluate(()=>document.activeElement?.blur());
     if(width!==390)await page.locator('.sidebar [data-nav="home"]').click();
     else await page.getByRole('button',{name:'新聊天',exact:true}).click();
     await draft.waitFor();
   };
   const openChat=async title=>{
     if(width===390){await home();await page.getByRole('button',{name:'打开导航',exact:true}).click();}
     await page.locator('.conversation-row').filter({hasText:title}).click();
   };
   await page.goto(origin);await draft.waitFor();
   await plugins();
   const given=page.locator('.library-group').filter({has:page.getByRole('heading',{name:'自带的'})}).locator('.skill-card');
   await given.first().waitFor();
   assert.deepEqual((await given.locator('.skill-card__open').allTextContents()).sort(),['PDF 文件','做技能','文档技能','演示文稿']);
   assert.equal(await given.getByRole('switch').count(),0,'自带技能关不掉');
   await given.locator('.skill-card__open',{hasText:'文档技能'}).click();
   const detail=page.getByRole('dialog',{name:'文档技能'});
   await detail.getByText('自带的，一直能用').waitFor();
   assert.equal(await detail.getByRole('switch').count(),0);
   await detail.getByRole('button',{name:'关闭',exact:true}).click();await detail.waitFor({state:'detached'});
   // 有 MCP 权限的员工：只列出授权的服务，重新测试只测这一个
   await page.locator('.page-tabs button',{hasText:'连接器'}).click();
   const service=page.locator('.link-card:not(.is-wide)');await service.first().waitFor();
   assert.deepEqual(await service.locator('.link-card__open').allTextContents(),['客户管理']);
   await service.locator('.link-card__open').click();
   const connection=page.getByRole('dialog',{name:'客户管理',exact:true});
   await connection.locator('b[title="crm_query"]').waitFor();
   for(const text of ['能查，都正常','检测过','能查什么','检测经过'])assert.ok((await connection.innerText()).includes(text),text);
   const retest=page.waitForResponse(r=>r.url().includes('/api/mcp-connections?')&&r.url().includes('refresh=true'));
   await connection.getByRole('button',{name:'再测一次',exact:true}).click();
   assert.deepEqual((await (await retest).json()).map(row=>row.name),['CRM']);
   await narrow();
   await connection.getByRole('button',{name:'关闭',exact:true}).click();await connection.waitFor({state:'hidden'});

   // 选技能：挂在「+」旁边，拿掉以后写着的字还在
   await page.locator(width===390?'.page-home':'.sidebar [data-nav="home"]').click();await draft.waitFor();
   await draft.fill('甲乙');
   await add.click();await options.filter({hasText:'技能'}).click();
   await page.locator('.workspace-file-menu>div button').filter({hasText:'文档技能'}).click();
   const tag=page.locator('.composer__tag');await tag.filter({hasText:'文档技能'}).waitFor();
   assert.equal(await draft.inputValue(),'甲乙');
   await page.getByRole('button',{name:'不用文档技能',exact:true}).click();await tag.waitFor({state:'detached'});
   assert.equal(await draft.inputValue(),'甲乙');await draft.fill('');

   // 计划模式：先问、再出计划、确认后才执行
   let title='核对格式计划';
   await page.route('**/api/conversation-work/sort',route=>route.fulfill({json:{kind:'work',title,questions:[],items:[]}}));
   const handOver=async(mode,text)=>{
     await add.click();await options.filter({hasText:mode+'模式'}).click();await draft.fill(text);
     await page.getByRole('button',{name:'发送',exact:true}).click();
     const card=page.getByRole('dialog',{name:'交给 AI 的事'});await card.getByText(mode+'模式').waitFor();
     const sent=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/api/conversation-work'));
     await card.getByRole('button',{name:'开始',exact:true}).click();
     return (await sent).postDataJSON().execution_mode;
   };
   assert.equal(await handOver('计划','H06_PLAN_TWO'),'plan');
   const form=page.locator('.ask-form');
   await form.getByRole('group',{name:'使用哪种格式？',exact:true}).waitFor();
   await page.reload();await draft.waitFor();
   if(width===390)await page.getByRole('button',{name:'打开导航',exact:true}).click();
   const row=page.locator('.conversation-row').filter({hasText:title});
   await row.locator('.sidebar-needs-input').waitFor();
   await row.click();
   await form.getByRole('group',{name:'需要多详细？',exact:true}).waitFor();
   const table=form.getByRole('button',{name:/^表格/});await table.click();assert.equal(await table.getAttribute('aria-pressed'),'true');
   const custom=form.getByRole('textbox',{name:'需要多详细？自己写'});
   await custom.fill('详细核对后附一句结论');
   await page.setViewportSize({width,height:560});
   const next=form.getByRole('button',{name:'接着做',exact:true});await next.scrollIntoViewIfNeeded();
   assert.ok(await next.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),'矮屏幕上也点得到');
   await page.setViewportSize({width,height:900});
   await page.screenshot({path:`${output}/${width}-plan-question.png`});
   const answered=page.waitForRequest(r=>r.method()==='POST'&&r.url().endsWith('/answer'));
   await custom.press('Enter');
   assert.deepEqual((await answered).postDataJSON().answers,{format:['表格'],detail:['详细核对后附一句结论']});
   const plan=page.locator('.plan-block, .chat-work').filter({hasText:'计划写好了，看过再开始'}).first();await plan.waitFor();
   assert.equal(await page.getByRole('button',{name:'通过',exact:true}).count(),0,'计划还没确认，没有可验收的结果');
   await page.getByRole('button',{name:'改计划',exact:true}).click();
   await page.getByRole('textbox',{name:'计划要改哪里'}).waitFor();
   await page.getByRole('button',{name:'取消',exact:true}).click();
   await narrow();await page.screenshot({path:`${output}/${width}-plan.png`});
   const execute=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/submissions'));
   await page.getByRole('button',{name:'按这个做',exact:true}).click();assert.equal((await (await execute).json()).message.execution_mode,'default');
   await page.getByText('做好了，等你验收').waitFor();
   // 做事的那段会话里看得到过程中说的话
   await page.locator('.chat-work header button').first().click();
   await page.locator('.run-activity summary').first().click();
   await page.getByText('我先确认报告格式，再整理计划。',{exact:true}).waitFor();
   await page.getByText('需要先了解你的偏好。',{exact:true}).waitFor();
   assert.equal(await page.getByText('模型未提供可展示的思考摘要。',{exact:true}).count(),0);

   // 目标模式：停下能接着做
   await home();title='目标核对';
   assert.equal(await handOver('目标','H06_GOAL LONG'),'goal');
   // 卡片刚出现时点第一下可能还打不开
   const goal=page.locator('.chat-work').filter({hasText:title});
   await goal.getByText('AI 正在做').waitFor();
   for(let tries=0;tries<5&&await goal.count();tries++){await goal.locator('header button').first().click();await goal.waitFor({state:'detached',timeout:1500}).catch(()=>{});}
   await page.getByText('目标：进行中',{exact:true}).waitFor({state:'attached'});
   await page.locator('.composer__tag').getByText('目标 · 进行中',{exact:true}).waitFor();
   await page.getByRole('button',{name:'停止执行',exact:true}).click();
   const paused=page.locator('.thread-note').filter({hasText:'目标已暂停'});await paused.waitFor();
   await page.screenshot({path:`${output}/${width}-goal-paused.png`});
   const resumed=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/submissions'));
   await paused.getByRole('button',{name:'接着做',exact:true}).click();assert.equal((await (await resumed).json()).message.execution_mode,'goal');
   await page.getByText('目标：已完成',{exact:true}).waitFor({state:'attached',timeout:30000});
   await narrow();
   await openChat('核对格式计划');await page.locator('.chat-work').filter({hasText:'核对格式计划'}).waitFor();
   assert.deepEqual(errors,[]);
 }
 async function run(name,width,check){
  const context=await browser.newContext({viewport:{width,height:900},hasTouch:width===390});const page=await context.newPage();page.setDefaultTimeout(12000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text()+' '+m.location().url);});
  await signIn(context.request,origin,width===390?'bob':'alice',process.env.H06_TEST_PASSWORD);
  try{
   await check({page,context,width,origin,errors});
   results.push({name,width,passed:true});
  }catch(error){await page.screenshot({path:`${output}/${width}-failed.png`});throw error;}finally{await context.close();}
 }
 await run('h06-modes-desktop',1280,async state=>{await modeLoop(state);});
 await run('h06-modes-mobile',390,async state=>{await modeLoop(state);});
 process.stdout.write(JSON.stringify(results));
}finally{await browser?.close();await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
