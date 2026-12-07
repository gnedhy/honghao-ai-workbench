import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {chromium,expect} from 'playwright/test';

const origin=new URL(process.env.MEETING_TEST_ORIGIN);
assert.equal(origin.hostname,'127.0.0.1');
assert.ok(origin.port && process.env.MEETING_TEST_PASSWORD);
const out=process.env.MEETING_EVIDENCE || '.scratch/meeting-browser';
mkdirSync(out,{recursive:true});
const browser=await chromium.launch();
const results=[];
const measurements={};
const prefix='合成试点 '+new Date().toTimeString().slice(0,8);
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const dialog=p=>p.getByRole('dialog').last();
const content=p=>p.locator('article.meeting-page');
async function shot(p,name){await p.screenshot({path:out+'/'+name+'.png',animations:'disabled'});}
async function danger(p,name,file){
  const modal=p.getByRole('alertdialog');
  const confirm=button(await modal.count()?modal:dialog(p),name);
  await expect(confirm).toHaveCSS('color','rgb(180, 35, 24)');
  await expect(confirm).toHaveCSS('border-radius','9px');
  assert.ok((await confirm.boundingBox()).height>=38);
  await shot(p,file);
}
async function fullRow(p){
  const row=content(p).locator('table:has(tbody tr)').first();
  const [width,parent,scroll]=await row.evaluate(el=>[el.parentElement.clientWidth,el.parentElement.parentElement.clientWidth,el.scrollWidth]);
  assert.ok(width>=280 && Math.abs(width-parent+48)<=2 && scroll>=width);
  const wrap=row.locator('..');
  await wrap.hover();
  await p.mouse.wheel(scroll,0);
  await expect.poll(()=>wrap.evaluate(el=>el.scrollLeft+el.clientWidth)).toBeGreaterThanOrEqual(scroll-1);
  await wrap.evaluate(el=>el.scrollLeft=0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  return width;
}
async function seekNativeTimeline(p){
  const player=dialog(p).locator('audio');
  await player.scrollIntoViewIfNeeded();
  const cdp=await p.context().newCDPSession(p);
  try {
    const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
    function timeline(node){
      if(node.attributes?.includes('-webkit-media-controls-timeline'))return node;
      for(const child of [...node.children??[],...node.shadowRoots??[]]){
        const match=timeline(child);if(match)return match;
      }
    }
    const {model}=await cdp.send('DOM.getBoxModel',{nodeId:timeline(root).nodeId});
    assert.ok(model.width>=100,'Native seek bar must remain usable after the drawer slides in');
    const [x,y,right]=model.content;
    await p.mouse.click(x+(right-x)*0.7,y+model.height/2);
    await expect.poll(()=>player.evaluate(el=>el.currentTime)).toBeGreaterThan(20);
    measurements.nativeSeekWidth=model.width;
  } finally { await cdp.detach(); }
}
async function run(name,fn){await fn();results.push(name);console.log('PASS',name);}
async function enter(who){
  const ctx=await browser.newContext({viewport:{width:1280,height:860}});
  const p=await ctx.newPage();p.setDefaultTimeout(12000);
  await p.goto(origin.href);
  await p.getByLabel('用户名').fill('pilot-'+who);
  await p.getByLabel('密码',{exact:true}).fill(process.env.MEETING_TEST_PASSWORD);
  await button(p,'登录').click();
  await button(p,'进入会议助手').click();
  return p;
}
async function navigate(p,name){const menu=button(p,'打开导航');if(await menu.isVisible())await menu.click();await p.getByRole('button',{name:name==='项目概览'?/^项目概览/:name,exact:name!=='项目概览'}).click();}
async function tasks(p){await navigate(p,'项目待办');await content(p).getByText('已派出待办',{exact:true}).waitFor();}
async function open(p,name){await button(p.locator('.meeting-row'),name).click();await dialog(p).waitFor();}
async function choose(p,label,member){await dialog(p).locator('summary').and(p.getByLabel(label,{exact:true})).click();await button(dialog(p),member).click();}
async function listen(p,scope){const player=scope.locator('audio');await scope.getByRole('button',{name:/回听原话 0:08/}).click();await expect.poll(()=>player.evaluate(el=>!el.paused&&el.currentTime>=8.5&&el.currentTime<14)).toBe(true);await player.evaluate(el=>el.pause());await expect(scope.getByText('录音暂时无法播放，请重试',{exact:true})).toHaveCount(0);}
async function close(p){await button(dialog(p),'关闭').click();await expect(p.getByRole('dialog')).toHaveCount(0);}
async function createDraft(p,title,complete=true){
  await content(p).getByRole('button',{name:'记为分工'}).nth(1).click();
  await dialog(p).getByLabel('事项标题').fill(title);
  if(complete){
    await choose(p,'承接方式','先确认承接');await choose(p,'负责人','试点owner');await choose(p,'验收人','试点review');
    await dialog(p).getByLabel('截止日期').fill('2026-12-08');
  }
  await button(dialog(p),'保存分工').click();await expect(p.getByRole('dialog')).toHaveCount(0);
}
const snapshot=async p=>p.evaluate(async()=>{const r=await fetch('/api/workbenches/meetings');return (await r.json()).tasks;});
try {
  const org=await enter('org'), second=await enter('second');
  let first=prefix+' 清单', other=prefix+' 复核';
  await run('meeting-import-cue-and-manual-drafts',async()=>{
    await button(content(org),'导入会议').click();const d=dialog(org);
    await d.getByLabel('会议名称').fill(prefix+' 启动会');await d.getByLabel('会议日期').fill('2026-11-29');
    await d.getByLabel(/逐字稿/).setInputFiles('tests/fixtures/meeting-pilot/cues.json');await d.getByLabel(/录音/).setInputFiles('tests/fixtures/meeting-pilot/pilot.wav');
    await button(d,'导入').click();await listen(org,content(org));await shot(org,'01-import-listen');
    await expect(content(org).getByRole('navigation')).toHaveCount(0);
    await expect(button(org,'会议记录')).toHaveAttribute('aria-current','page');
    const cue=content(org).locator('[data-cue]').nth(1);
    assert.equal(await cue.evaluate(el=>getComputedStyle(el).borderLeftColor),await cue.evaluate(el=>getComputedStyle(el).color));
    const draftLink=button(cue,'记为分工'),listenLink=cue.getByRole('button',{name:/回听原话/});
    assert.ok(Math.abs((await draftLink.boundingBox()).y-(await listenLink.boundingBox()).y)<20);
    await shot(org,'v06-record-navigation-v07-inline-cue');
    await org.setViewportSize({width:375,height:812});
    assert.ok(Math.abs((await draftLink.boundingBox()).y-(await listenLink.boundingBox()).y)<2);
    await org.setViewportSize({width:1280,height:860});
    await createDraft(org,first);await createDraft(org,other);await createDraft(org,prefix+' 待补全',false);
    await tasks(org);await tasks(second);
  });
  await run('meeting-two-organizers-conflict',async()=>{
    await open(org,first);await open(second,first);await listen(org,dialog(org));
    await button(dialog(org),'删除草稿').click();await danger(org,'确认删除','v02-delete-draft');
    await expect(org.locator('button').filter({hasText:'确认删除'})).toHaveCount(1);
    await expect(org.locator('dialog footer button[type=submit]')).toHaveText('保存分工');
    await button(org.getByRole('alertdialog'),'取消删除').click();
    const old=first;first+=' 已核对';await dialog(org).getByLabel('事项标题').fill(first);await button(dialog(org),'保存分工').click();
    await dialog(second).getByLabel('事项标题').fill(old+' 后存');
    const conflict=second.waitForResponse(r=>r.url().includes('/drafts/')&&r.request().method()==='PUT');
    await button(dialog(second),'保存分工').click();assert.equal((await conflict).status(),409);
    await expect(dialog(second).getByRole('alert')).toContainText('已被他人修改');await shot(second,'02-conflict');
    await button(dialog(second),'重新加载').click();await button(second,'放弃修改').click();
    await open(second,first);await expect(dialog(second).getByLabel('事项标题')).toHaveValue(first);await close(second);
  });
  await run('meeting-stale-second-batch-rollback',async()=>{
    const dispatch=button(content(org),'派给他们');
    await expect(dispatch).toHaveCSS('background-color','rgb(37, 39, 42)');
    await expect(dispatch).toHaveCSS('color','rgb(255, 255, 255)');
    await expect(button(org,'项目待办')).toHaveAttribute('aria-current','page');
    await shot(org,'v03-dispatch-primary');await dispatch.click();
    const d=dialog(org);
    const chosen=d.getByRole('checkbox');
    const check=d.getByRole('checkbox',{name:new RegExp(first)});
    const label=check.locator('..');
    await expect(check).toHaveCSS('width','18px');await expect(check).toHaveCSS('height','18px');
    await label.click({position:{x:35,y:(await label.boundingBox()).height/2}});await expect(check).not.toBeChecked();
    await check.focus();await check.press('Space');await expect(check).toBeChecked();
    await shot(org,'v01-clarify-keyboard');
    await org.setViewportSize({width:390,height:844});
    const incomplete=d.getByRole('checkbox',{name:new RegExp(prefix+' 待补全')});
    await expect(incomplete).toBeDisabled();
    const incompleteText=incomplete.locator('..').locator('span');
    const box=await incomplete.boundingBox(),caption=await incompleteText.boundingBox();
    assert.ok(box.x+box.width<=caption.x && box.y<caption.y+caption.height && box.y+box.height>caption.y);
    const complete=button(incomplete.locator('../..'),'补全分工');
    assert.ok((await complete.boundingBox()).width<150);
    await incomplete.scrollIntoViewIfNeeded();await shot(org,'v01-mobile-clarify');
    await complete.click();await button(org,'放弃修改').click();
    await expect(dialog(org).getByLabel('事项标题')).toHaveValue(prefix+' 待补全');
    await button(dialog(org),'删除草稿').click();await danger(org,'确认删除','v02-mobile-delete-draft');
    await button(org.getByRole('alertdialog'),'确认删除').click();await expect(org.getByRole('dialog')).toHaveCount(0);
    await org.setViewportSize({width:1280,height:860});await dispatch.click();
    for(const c of await chosen.all()) if(await c.isEnabled()) await c.setChecked((await c.locator('..').innerText()).includes(prefix));
    const labels=await d.locator('label:has(input:checked)').allTextContents();
    assert.equal(labels.length,2);
    const last=labels[1].includes(first)?first:other;
    await open(second,last);await dialog(second).getByLabel('事项标题').fill(last+' 二审');await button(dialog(second),'保存分工').click();
    await expect(second.getByRole('dialog')).toHaveCount(0);
    const before=(await snapshot(second)).filter(t=>t.title.startsWith(prefix));
    const reply=org.waitForResponse(r=>r.url().endsWith('/drafts/dispatch'));await button(d,'派给他们').click();assert.equal((await reply).status(),409);
    const after=(await snapshot(org)).filter(t=>t.title.startsWith(prefix));assert.deepEqual(after,before);
    assert.ok(after.every(t=>t.status==='draft'));await shot(org,'03-batch-rollback');
    await button(dialog(org),'重新加载').click();if(await button(org,'放弃修改').isVisible())await button(org,'放弃修改').click();
    if(last===first)first+=' 二审';else other+=' 二审';
    await button(content(org),'派给他们').click();for(const c of await dialog(org).getByRole('checkbox').all())if(await c.isEnabled())await c.setChecked((await c.locator('..').innerText()).includes(first));
    await button(dialog(org),'派给他们').click();await expect(org.getByRole('dialog')).toHaveCount(0);
    const rows=await snapshot(org);assert.equal(rows.find(t=>t.title===first).status,'pending');assert.equal(rows.find(t=>t.title===other).status,'draft');
    const segments=content(org).getByLabel('事项筛选');
    measurements.desktopFilterWidth=(await segments.boundingBox()).width;
    assert.ok(measurements.desktopFilterWidth<=420);
    assert.ok((await segments.getByRole('button').first().boundingBox()).height>=34);
    assert.equal(await segments.evaluate(el=>getComputedStyle(el,'::before').borderRadius),'6px');
    assert.equal(await content(org).locator('.meeting-row b').first().evaluate(el=>getComputedStyle(el,'::before').width),'6px');
    await shot(org,'v05-desktop-filter-status');
    await shot(org,'04-dispatched');
  });
  await run('meeting-mobile-feedback-and-discard',async()=>{
    const owner=await enter('owner');await owner.setViewportSize({width:390,height:844});
    await navigate(owner,'项目概览');
    const overview=content(owner);
    assert.ok(await overview.evaluate(el=>el.scrollHeight>el.clientHeight&&getComputedStyle(el).overflowY==='auto'));
    await overview.hover();await owner.mouse.wheel(0,1500);await expect.poll(()=>overview.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
    await navigate(owner,'会议记录');measurements.mobileRecordWidth=await fullRow(owner);await shot(owner,'v04-mobile-records');await tasks(owner);
    measurements.mobileTaskWidth=await fullRow(owner);await shot(owner,'v04-mobile-tasks-v05-filter');
    const segments=content(owner).getByLabel('事项筛选');await button(segments,'与我有关').click();
    assert.deepEqual(await segments.evaluate(el=>['--segment-count','--segment-index'].map(k=>getComputedStyle(el).getPropertyValue(k).trim())),['4','3']);
    await open(owner,first);await listen(owner,dialog(owner));await choose(owner,'处理方式','确认承接');await dialog(owner).locator('button[type=submit]').click();
    await open(owner,first);await choose(owner,'处理方式','反馈进展');await dialog(owner).getByLabel('说明').fill('合成清单复核中');
    await seekNativeTimeline(owner);
    const submitBox=await dialog(owner).locator('button[type=submit]').boundingBox();
    assert.ok(submitBox.y>=0&&submitBox.y+submitBox.height<=owner.viewportSize().height);
    await shot(owner,'v04-mobile-feedback-audio');
    await button(dialog(owner),'关闭').click();await expect(owner.getByText('关闭后，本次未保存的内容将不会保留。',{exact:true})).toBeVisible();await shot(owner,'05-mobile-unsaved');await button(owner,'继续编辑').click();await expect(dialog(owner).getByLabel('说明')).toHaveValue('合成清单复核中');
    await owner.keyboard.press('Escape');await button(owner,'放弃修改').click();await expect(owner.getByRole('dialog')).toHaveCount(0);
    await open(owner,first);await choose(owner,'处理方式','反馈进展');
    await expect(dialog(owner).getByLabel('说明')).toHaveValue('');await dialog(owner).getByLabel('说明').fill('合成清单复核中');
    await dialog(owner).locator('button[type=submit]').click();await open(owner,first);const feedback=dialog(owner).getByText(/合成清单复核中/);await expect(feedback).toBeVisible();await feedback.scrollIntoViewIfNeeded();await shot(owner,'06-mobile-saved');
    await choose(owner,'处理方式','我做完了');await dialog(owner).getByLabel('说明').fill('已完成逐项复核');await dialog(owner).locator('button[type=submit]').click();await expect(owner.getByRole('dialog')).toHaveCount(0);
  });
  await run('meeting-independent-acceptance',async()=>{
    const reviewer=await enter('review');await tasks(reviewer);await open(reviewer,first);await listen(reviewer,dialog(reviewer));
    await expect(dialog(reviewer).getByLabel('处理方式',{exact:true})).toBeVisible();
    await choose(reviewer,'处理方式','退回补充');await danger(reviewer,'退回补充','v02-return');
    await dialog(reviewer).getByLabel('说明').fill('补充合成清单');await dialog(reviewer).locator('button[type=submit]').click();
    const owner=await enter('owner');await tasks(owner);await open(owner,first);await choose(owner,'处理方式','我做完了');
    await dialog(owner).getByLabel('说明').fill('已补充');await dialog(owner).locator('button[type=submit]').click();
    await open(reviewer,first);await choose(reviewer,'处理方式','通过验收');await dialog(reviewer).locator('button[type=submit]').click();await open(reviewer,first);await expect(dialog(reviewer).getByText('已关闭',{exact:true})).toBeVisible();await shot(reviewer,'07-accepted');
  });
  await run('meeting-text-only-and-warm-reload',async()=>{
    await navigate(org,'会议记录');await button(content(org),'导入会议').click();
    const d=dialog(org);
    await d.getByLabel('会议名称').fill(prefix+' 文字会');await d.getByLabel('会议日期').fill('2026-11-29');
    await d.getByLabel(/逐字稿/).setInputFiles({name:'meeting.txt',mimeType:'text/plain',buffer:Buffer.from('整理合成验收记录')});
    await button(d,'导入').click();await expect(content(org).getByText('整理合成验收记录')).toBeVisible();
    await expect(content(org).locator('audio')).toHaveCount(0);await expect(content(org).getByText(/回听原话/)).toHaveCount(0);
    const before=await org.evaluate(()=>performance.getEntriesByType('resource').map(r=>r.name).filter(s=>/MeetingsWorkbench-.*\.js/.test(s)));
    assert.equal(new Set(before).size,1);await org.reload();await button(org,'进入会议助手').click();
    await navigate(org,'会议记录');await openRecordAfterReload();await button(content(org),'删除会议').click();
    await danger(org,'确认删除','v02-delete-meeting');await button(dialog(org),'确认删除').click();
    await expect(content(org).locator('.meeting-row').filter({hasText:prefix+' 文字会'})).toHaveCount(0);
    async function openRecordAfterReload(){
      await content(org).locator('.meeting-row').filter({hasText:prefix+' 文字会'}).click();
      await expect(content(org).getByText('整理合成验收记录')).toBeVisible();
      const after=await org.evaluate(()=>performance.getEntriesByType('resource').map(r=>r.name));
      assert.ok(after.includes(before[0]));await shot(org,'08-text-warm-reload');
    }
  });
  writeFileSync(out+'/results.json',JSON.stringify({origin:origin.origin,results,measurements},null,2));
} finally {await browser.close();}
