import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({headless:true});
try {
  const page = await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(process.env.WORK_MANAGEMENT_PREVIEW_URL || 'http://127.0.0.1:5178/work-management.html');
  await page.locator('.wm-board').waitFor();
  await page.getByLabel('搜索任务').fill('验收无匹配事项');
  await page.getByText('没有符合条件的任务',{exact:true}).waitFor();
  assert.equal(await page.locator('.wm-board').count(),0,'搜索无结果时以空状态代替看板');
  await page.getByRole('button',{name:'清除筛选'}).click();
  await page.locator('.wm-board').waitFor();
  assert.equal(await page.getByLabel('搜索任务').inputValue(),'');
  await page.getByLabel('搜索任务').fill('验收无匹配事项');
  await page.getByLabel('搜索任务').fill('');
  await page.locator('.wm-board').waitFor();
  const emptyColumns=await page.locator('.wm-column').evaluateAll(columns=>columns.map(column=>column.getBoundingClientRect().height));
  const populatedColumns=await page.locator('.wm-column').evaluateAll(columns=>columns.map(column=>column.getBoundingClientRect().height));
  assert.ok(populatedColumns.every((height,index)=>Math.abs(height-emptyColumns[index])<=1&&Math.abs(height-populatedColumns[0])<=1),'状态列高度统一，筛选前后保持稳定');
  assert.equal(await page.locator('.wm-column-filler').count(),0);
  const boardBefore=await page.locator('.wm-board').boundingBox();
  await page.getByRole('button',{name:'新建任务'}).click();
  const boardAfter=await page.locator('.wm-board').boundingBox();
  assert.equal(boardAfter.width,boardBefore.width,'打开详情栏不改变看板宽度');
  await page.getByLabel('任务名称').fill('验收工作');
  await page.getByLabel('新子任务').fill('核对');
  await page.getByLabel('新子任务').press('Enter');
  await page.getByLabel('子任务名称').fill('核对');
  await page.getByLabel('新子任务').fill('整理');
  await page.getByLabel('新子任务').press('Enter');
  await page.getByRole('button',{name:'上移子任务'}).nth(1).click();
  assert.deepEqual(await page.getByLabel('子任务名称').evaluateAll(inputs=>inputs.map(input=>input.value)),['整理','核对']);
  await page.locator('.wm-sub-grip').first().dragTo(page.locator('.wm-sub').nth(1));
  assert.deepEqual(await page.getByLabel('子任务名称').evaluateAll(inputs=>inputs.map(input=>input.value)),['核对','整理']);
  const now=new Date();
  const prefix=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-';
  await page.getByLabel('截止日期',{exact:true}).fill(prefix+'01');
  await page.getByLabel('优先级').click();
    await page.locator('button[data-option="重要且紧急"]').click();
  await page.getByLabel('新增项目标签').fill('验收项目');
  await page.getByLabel('新增项目标签').press('Enter');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  const card=page.locator('.wm-card').filter({hasText:'验收工作'});
  await card.waitFor();
  await card.dragTo(page.locator('.wm-column').nth(1).locator('header'));
  await page.locator('.wm-column').nth(1).locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
  await page.getByRole('tab',{name:'日历',exact:true}).click();
  const destination=page.locator('.wm-week > section').filter({has:page.getByRole('button',{name:'在 '+prefix+'02 新建'})});
  await page.locator('.wm-event').filter({hasText:'验收工作'}).dragTo(destination);
  await page.locator('.wm-event').filter({hasText:'验收工作'}).click();
  assert.equal(await page.getByLabel('截止日期',{exact:true}).inputValue(),prefix+'02');
  await page.getByRole('button',{name:'取消'}).click();
  await page.getByRole('button',{name:/^未定日期/}).click();
  await page.getByRole('complementary',{name:'未定日期'}).waitFor();
  await page.reload();
  await page.locator('.wm-calendar').waitFor();
  assert.equal(await page.getByRole('complementary',{name:'未定日期'}).count(),0,'未定日期默认收起');
  await page.getByRole('tab',{name:'看板',exact:true}).click();
  await page.reload();
  await page.locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
  // 点击筛选项文字连续勾选，覆盖实际指针操作中的焦点切换。
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    await page.reload();
    await page.locator('.wm-board').waitFor();
    await page.locator('.wm-filter summary').click();
    await page.locator('.wm-filter-row').filter({hasText:'项目标签'}).click();
    await page.getByLabel('搜索项目标签').fill('仓储');
    assert.equal(await page.locator('.wm-filter-check').count(),1);
    await page.getByLabel('搜索项目标签').fill('');
    await page.locator('.wm-filter-check').filter({hasText:'仓储改造'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'内部平台'}).click();
    await page.locator('.wm-filter[open] .wm-filter-check').filter({hasText:'内部平台'}).waitFor();
    assert.equal(await page.locator('.wm-filter-check[aria-pressed=true]').count(),2);
    await page.locator('.wm-filter-check').filter({hasText:'仓储改造'}).click();
    assert.equal(await page.locator('.wm-filter-check[aria-pressed=true]').count(),1);
    await page.locator('.wm-filter-back').click();
    await page.getByRole('button',{name:'我的任务',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'我的任务',exact:true}).getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'我的任务',exact:true}).click();
    await page.locator('.wm-filter-row').filter({hasText:'状态'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'待执行'}).click();
    assert.equal(await page.locator('.wm-filter[open]').count(),1);
    assert.equal(await page.locator('.wm-filter-count').textContent(),'2');
    assert.equal(await page.locator('.wm-filter-chips').count(),0);
    await page.keyboard.press('Escape');
    await page.locator('.wm-filter[open]').waitFor({state:'detached'});
    if(width===1440){
      await page.locator('.wm-filter summary').click();
      await page.getByRole('heading',{name:'团队工作',exact:true}).click();
      await page.locator('.wm-filter[open]').waitFor({state:'detached'});
    }
  }
  // 独立预览内构造同日七项，验证自适应日期格、溢出列表和覆盖式侧栏。
  await page.evaluate(date=>{
    const tasks=Array.from({length:7},(_,index)=>({id:`overflow-${index}`,title:`同日事项 ${index+1}`,stage:'待执行',owner:'测试人员',start:index===0?date.slice(0,-2)+'09':date,due:date,priority:'中',tags:'验收项目',note:'',subs:[]}));
    tasks.push({id:'unscheduled',title:'待安排事项',stage:'待执行',owner:'测试人员',start:'',due:'',priority:'中',tags:'',note:'',subs:[]});
    localStorage.setItem('ai-work-management-preview-v1',JSON.stringify(tasks));
  },prefix+'15');
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    await page.reload();
    await page.getByRole('tab',{name:'日历',exact:true}).click();
    const calendar=page.locator('.wm-calendar');
    const monthControls=page.getByRole('group',{name:'日历月份'});
    assert.equal(await page.locator('.wm-tools').getByRole('group',{name:'日历月份'}).count(),1);
    if(width===1440){
      const searchBox=await page.locator('.wm-search').boundingBox(),monthBox=await monthControls.boundingBox(),filterBox=await page.locator('.wm-filter summary').boundingBox(),viewBox=await page.getByRole('tablist',{name:'工作安排视图'}).boundingBox();
      assert.ok(searchBox.x<monthBox.x&&monthBox.x<filterBox.x&&filterBox.x<viewBox.x&&Math.abs(searchBox.y-viewBox.y)<=2,'工具栏依次为搜索、月份、筛选，视图切换在最右');
    }
    const displayedMonth=await monthControls.locator('strong').textContent();
    await monthControls.getByRole('button',{name:'上月'}).click();
    assert.notEqual(await monthControls.locator('strong').textContent(),displayedMonth);
    await monthControls.getByRole('button',{name:'今天'}).click();
    assert.equal(await monthControls.locator('strong').textContent(),displayedMonth);
    const dayCell=page.locator('.wm-week > section').filter({has:page.getByRole('button',{name:'在 '+prefix+'15 新建'})});
    const bounds=await dayCell.boundingBox();
    assert.equal(bounds.height,136,'日期格固定 136 高');
    if(width===1440)assert.ok(await calendar.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'宽屏日历应完整展示七天');
    const heights=await page.locator('.wm-week > section').evaluateAll(cells=>cells.map(cell=>cell.getBoundingClientRect().height));
    assert.ok(heights.every(height=>height===136),'所有日期格高度须一致');
    const expectedWeeks=Math.ceil(((new Date(now.getFullYear(),now.getMonth(),1).getDay()+6)%7+new Date(now.getFullYear(),now.getMonth()+1,0).getDate())/7);
    assert.equal(await page.locator('.wm-week').count(),expectedWeeks);
    assert.equal(await dayCell.locator('.wm-event').count(),2,'任务多时只显示两项');
    assert.equal(await dayCell.locator('.wm-day-more').textContent(),'还有 5 项');
    assert.ok(await dayCell.evaluate(cell=>cell.scrollHeight<=cell.clientHeight),'日期格内容不被截断');
    if(width===1440){
      const add=dayCell.getByRole('button',{name:'在 '+prefix+'15 新建'});
      await page.mouse.move(2,2);await page.waitForFunction(el=>getComputedStyle(el).opacity==='0',await add.elementHandle());
      await dayCell.hover();await page.waitForFunction(el=>getComputedStyle(el).opacity==='1',await add.elementHandle());
    }
    const toggle=page.getByRole('button',{name:/^未定日期/}),panel=page.getByRole('complementary',{name:'未定日期'});
    assert.equal(await toggle.locator('span').textContent(),'1');
    await toggle.click();
    await panel.locator('.wm-card').filter({hasText:'待安排事项'}).waitFor();
    const panelBox=await panel.boundingBox(),calendarBox=await calendar.boundingBox();
    if(width===1440)assert.ok(panelBox.x>=calendarBox.x+calendarBox.width&&Math.abs(panelBox.y-calendarBox.y)<=1,'未定日期列表位于日历右侧');
    else assert.ok(panelBox.y+panelBox.height<=calendarBox.y,'窄屏未定日期列表位于日历上方');
    await toggle.click();await panel.waitFor({state:'detached'});
    const before=await calendar.boundingBox();
    await dayCell.getByRole('button',{name:prefix+'15 查看当天全部事项'}).click();
    const list=page.getByRole('dialog',{name:'当天事项'});
    await list.waitFor();
    assert.equal(await list.locator('.wm-day-task').count(),7);
    const after=await calendar.boundingBox();
    assert.equal(after.width,before.width,'打开侧栏不改变日历宽度');
    assert.equal(after.height,before.height,'打开侧栏不改变日历高度');
    await list.getByRole('button',{name:/同日事项 7/}).click();
    const detail=page.getByRole('dialog',{name:'任务详情'});
    await detail.waitFor();
    assert.equal(await detail.getByLabel('任务名称').inputValue(),'同日事项 7');
    await detail.getByRole('button',{name:'返回当天事项'}).click();
    await list.waitFor();
    await list.getByRole('button',{name:'关闭详情'}).click();
    await list.waitFor({state:'hidden'});
    const unaffected=page.locator('[data-date="'+prefix+'16"]');
    const readAppearance=()=>unaffected.evaluate(cell=>{
      const style=getComputedStyle(cell),dateStyle=getComputedStyle(cell.querySelector('.wm-day-number'));
      return {background:style.backgroundColor,border:style.borderColor,radius:style.borderRadius,shadow:style.boxShadow,transform:style.transform,opacity:style.opacity,dateColor:dateStyle.color};
    });
    const standardAppearance=await readAppearance();
    const calendarTop=()=>calendar.evaluate(el=>el.getBoundingClientRect().top-el.closest('.wm').getBoundingClientRect().top);
    const calendarBeforeFilter=await calendarTop();
    await page.locator('.wm-filter summary').click();
    await page.locator('.wm-filter-row').filter({hasText:'项目标签'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'验收项目'}).click();
    await page.keyboard.press('Escape');
    const raisedDates=await page.locator('.is-project-day').evaluateAll(cells=>cells.map(cell=>cell.getAttribute('data-date')));
    assert.deepEqual(raisedDates,Array.from({length:7},(_,i)=>prefix+String(9+i).padStart(2,'0')));
    assert.equal(await page.locator('.wm-project-line').count(),0);
    const halos=await page.locator('.wm-week').evaluateAll(weeks=>weeks.every(week=>{
      const dates=[...week.querySelectorAll('.is-project-day')];
      const shadows=[...week.querySelectorAll('.wm-project-halo')];
      if(!dates.length)return shadows.length===0;
      if(shadows.length!==1)return false;
      const shadow=getComputedStyle(shadows[0]);
      return shadow.gridColumnStart===getComputedStyle(dates[0]).gridColumnStart&&Number(shadow.gridColumnEnd)===Number(getComputedStyle(dates.at(-1)).gridColumnStart)+1&&shadow.filter!=='none';
    }));
    assert.ok(halos,'相邻命中日期须共享连续的渐变阴影');
    assert.deepEqual(await readAppearance(),standardAppearance,'未命中的日期外观不应改变');
    assert.notEqual(await page.locator('.is-project-day').first().evaluate(cell=>getComputedStyle(cell,'::before').boxShadow),'none');
    const raisedBorders=await page.locator('.is-project-day').evaluateAll(cells=>cells.map(cell=>getComputedStyle(cell,'::before').borderColor));
    assert.equal(new Set(raisedBorders).size,1,'日历悬浮日期统一使用浅灰边框');
    assert.equal(await page.locator('.wm-filter-chips').count(),0);
    assert.ok(Math.abs(await calendarTop()-calendarBeforeFilter)<=1,'筛选不应占用额外行高');
    await page.locator('.wm-filter summary').click();
    await page.getByRole('button',{name:'清除全部筛选',exact:true}).click();
    assert.equal(await page.locator('.is-project-day').count(),0);
    await page.keyboard.press('Escape');
  }
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:/^未定日期/}).click();
  const unscheduledCard=page.getByRole('complementary',{name:'未定日期'}).locator('.wm-card').filter({hasText:'待安排事项'});
  const scheduledDay=page.locator('[data-date="'+prefix+'16"]');
  await unscheduledCard.dragTo(scheduledDay);
  await scheduledDay.locator('.wm-event').filter({hasText:'待安排事项'}).waitFor();
  assert.equal(await unscheduledCard.count(),0);
  await scheduledDay.locator('.wm-event').filter({hasText:'待安排事项'}).dragTo(page.locator('.wm-unscheduled > header'));
  await unscheduledCard.waitFor();
  assert.equal(await page.locator('.wm-unscheduled .wm-card-actions').count(),0,'未安排任务卡不显示重复的快捷菜单');
  const priorityRightGap=await unscheduledCard.evaluate(card=>card.getBoundingClientRect().right-card.querySelector('.wm-priority').getBoundingClientRect().right);
  assert.ok(priorityRightGap<=16,'未安排任务优先级标志与卡片右内边距对齐');
  await page.locator('.ui-toast:not([data-closing])').getByRole('button',{name:'撤销',exact:true}).click();
  await scheduledDay.locator('.wm-event').filter({hasText:'待安排事项'}).waitFor();
  await scheduledDay.getByRole('button',{name:'查看 '+prefix+'16 事项'}).click();
  await page.getByRole('dialog',{name:'当天事项'}).getByRole('button',{name:/待安排事项/}).waitFor();
  await page.getByRole('dialog',{name:'当天事项'}).getByRole('button',{name:/待安排事项/}).click();
  const edited=page.getByRole('dialog',{name:'任务详情'});
  await edited.getByLabel('任务名称').fill('未保存修改');
  await edited.getByRole('button',{name:'取消'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'继续编辑'}).click();
  assert.equal(await edited.getByLabel('任务名称').inputValue(),'未保存修改');
  await edited.getByRole('button',{name:'取消'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'放弃修改'}).click();
  await page.getByRole('dialog',{name:'当天事项'}).getByRole('button',{name:/待安排事项/}).waitFor();
  await page.getByRole('dialog',{name:'当天事项'}).getByRole('button',{name:'关闭详情'}).click();
  await page.getByRole('dialog',{name:'当天事项'}).waitFor({state:'hidden'});
  await page.evaluate(date=>{
    const records=['a','b','c','incoming'].map(id=>({
      id,title:id,stage:'处理中',owner:'测试人员',due:id==='incoming'?date:'',
      priority:'中',tags:'日历排期',note:'',subs:[]
    }));
    localStorage.setItem('ai-work-management-preview-v1',JSON.stringify(records));
  },prefix+'16');
  await page.reload();
  const openCalendar=async()=>{await page.getByRole('tab',{name:'日历',exact:true}).click();await page.getByRole('button',{name:/^未定日期/}).click();};
  await openCalendar();
  const pendingOrder=()=>page.locator('.wm-unscheduled-list [data-work-id]').evaluateAll(cards=>cards.map(card=>card.dataset.workId));
  const incoming=await page.locator('.wm-event[data-work-id="incoming"]').boundingBox();
  const anchor=await page.locator('[data-work-id="b"]').boundingBox();
  await page.mouse.move(incoming.x+15,incoming.y+10);
  await page.mouse.down();
  await page.mouse.move(incoming.x+26,incoming.y+10,{steps:4});
  await page.mouse.move(anchor.x+40,anchor.y+14,{steps:12});
  await page.mouse.move(anchor.x+42,anchor.y+14);
  await page.locator('.drag-card .wm-priority').waitFor();
  assert.equal(await page.locator('.drag-card .wm-tag').textContent(),'日历排期');
  await page.waitForFunction(()=>{
    const shell=document.querySelector('.wm-unscheduled .is-insert-before')?.parentElement;
    const preview=document.querySelector('.drag-card');
    return shell?.nextElementSibling&&preview&&Math.abs(parseFloat(getComputedStyle(shell).marginTop)-preview.offsetHeight*.75)<1
      &&[shell,shell.nextElementSibling].every(el=>getComputedStyle(el).transform==='none');
  },null,{timeout:4000});
  await page.mouse.up();
  assert.deepEqual(await pendingOrder(),['a','incoming','b','c']);
  await page.reload();
  await openCalendar();
  assert.deepEqual(await pendingOrder(),['a','incoming','b','c']);
  // 验证跨状态插入和同列调整后的顺序与视觉提示一致，刷新也能保留。
  await page.setViewportSize({width:1440,height:900});
  await page.evaluate(()=>{
    const work=(id,title,stage,priority)=>({id,title,stage,priority,owner:'测试人员',due:'',tags:'',note:'',subs:[]});
    localStorage.setItem('ai-work-management-preview-v1',JSON.stringify([
      work('moving','待移动事项','待执行','低'),
      work('first','第一项','处理中','高'),
      work('second','第二项','处理中','中')
    ]));
  });
  await page.getByRole('tab',{name:'看板',exact:true}).click();
  await page.reload();
  await page.locator('.wm-board').waitFor();
  const icons=await page.locator('.wm-view-option > svg').evaluateAll(elements=>elements.map(el=>el.getBoundingClientRect().y));
  assert.ok(Math.abs(icons[0]-icons[1])<1,'看板和日历图标应对齐');
  const source=page.locator('.wm-board [data-work-id="moving"]');
  const targetColumn=page.locator('[data-stage="处理中"]');
  const grab=async card=>{const box=await card.boundingBox();await page.mouse.move(box.x+30,box.y+24);await page.mouse.down();await page.mouse.move(box.x+42,box.y+24,{steps:4});await page.locator('.drag-card').waitFor();return box;};
  const sourceBox=await grab(source),targetBox=await targetColumn.boundingBox();
  const token=(name,alpha)=>page.evaluate(([key,value])=>{const probe=document.body.appendChild(document.createElement('i'));probe.style.color='rgb(var(--c-'+key+')'+(value?' / '+value:'')+')';const color=getComputedStyle(probe).color;probe.remove();return color;},[name,alpha]);
  const primary=await token('primary'),tint=await token('primary-tint');
  const look=()=>page.evaluate(()=>{
    const size=el=>{const box=el.getBoundingClientRect();return [Math.round(box.width),Math.round(box.height)];};
    const style=(el,...keys)=>keys.map(key=>getComputedStyle(el)[key]);
    const card=document.querySelector('.drag-card'),slot=document.querySelector('.drag-slot.is-active'),label=card?.querySelector('.drag-card__label'),target=document.querySelector('.drop-column.is-target');
    return {card:size(card),slot:size(slot),matrix:new DOMMatrix(getComputedStyle(card).transform).b,hidden:getComputedStyle(slot.firstElementChild).opacity,cards:document.querySelectorAll('.drag-card').length,
      label:label&&[label.textContent,size(label)[1]],outline:style(card,'outlineColor')[0],
      target:target&&[target.dataset.stage,...style(target,'outlineStyle','outlineWidth','outlineColor','backgroundColor')],
      open:[...document.querySelectorAll('.drop-column.is-open')].map(el=>el.dataset.stage+':'+el.querySelector('.drop-hint').textContent+':'+size(el.querySelector('.drop-hint'))[1]+':'+getComputedStyle(el).outlineStyle),
      gap:[...document.querySelectorAll('.drop-hint.is-active')].map(el=>[el.textContent,size(el)[1]])};
  });
  await page.locator('.drop-column.is-open').first().waitFor();await page.waitForTimeout(220);
  const lifted=await look();
  assert.deepEqual(lifted.card,[Math.round(sourceBox.width),Math.round(sourceBox.height)],'手里的卡片和原卡片一样大');
  assert.deepEqual(lifted.slot,lifted.card,'原位置留同样大小的灰块');
  assert.equal(lifted.matrix,0,'手里的卡片不倾斜');assert.equal(lifted.hidden,'0');assert.equal(lifted.cards,1);
  assert.equal(lifted.label,null);assert.equal(lifted.target,null);assert.notEqual(lifted.outline,primary);
  assert.deepEqual(lifted.open,['处理中:放过来开始:44:dashed','待跟进:放过来跟进:44:dashed','待验收:放过来提交:44:dashed','已完成:放过来完成:44:dashed']);
  const header=targetColumn.locator('header'),headerTop=(await header.boundingBox()).y;
  await page.mouse.move(targetBox.x+60,targetBox.y+120,{steps:12});await page.mouse.move(targetBox.x+62,targetBox.y+120);
  await page.locator('[data-stage="处理中"].is-target').waitFor();await page.waitForTimeout(220);
  const aimed=await look();
  assert.deepEqual(aimed.label,['松开就开始',40]);assert.equal(aimed.outline,primary);assert.deepEqual(aimed.card,lifted.card,'变黄后卡片大小不变');
  assert.deepEqual(aimed.target,['处理中','solid','2px',primary,tint]);assert.deepEqual(aimed.gap,[['',lifted.card[1]]],'提示换成一张卡片高的空位');
  assert.equal(aimed.open.length,3,'没对准的列不变');assert.equal((await header.boundingBox()).y,headerTop,'边框变粗时列头不动');
  // 移开、移出窗口：黄色和「松开…」消失；再按 Esc，全部拖动状态清掉。
  const calm=async()=>{await page.waitForFunction(()=>!document.querySelector('.drop-column.is-target, .drag-card__label, .drop-hint.is-active'));};
  await page.mouse.move(targetBox.x+60,targetBox.y-30,{steps:6});await calm();
  await page.mouse.move(targetBox.x+60,targetBox.y+120,{steps:6});await page.mouse.move(targetBox.x+64,targetBox.y+125,{steps:2});await page.locator('.drag-card__label').waitFor();
  await page.mouse.move(-20,-20,{steps:3});await calm();
  await page.keyboard.press('Escape');await page.mouse.up();
  await page.locator('.drag-card').waitFor({state:'detached'});
  assert.equal(await page.locator('.drop-hint, .drag-slot.is-active, .drop-column.is-open').count(),0,'取消拖动后清掉全部拖动状态');
  await grab(source);await page.mouse.move(-20,-20,{steps:6});await page.mouse.up();
  await page.locator('.drag-card').waitFor({state:'detached'});
  assert.equal(await page.locator('.drop-hint, .drag-slot.is-active, .drop-column.is-open').count(),0,'拖出窗口松手后清掉全部拖动状态');
  await source.dragTo(targetColumn.locator('header'));
  const order=()=>targetColumn.locator('.drag-slot').evaluateAll(slots=>slots.sort((a,b)=>a.offsetTop-b.offsetTop).map(slot=>slot.firstElementChild.dataset.workId));
  await page.waitForFunction(()=>document.querySelectorAll('[data-stage="处理中"] .drag-slot').length===3);
  assert.deepEqual(await order(),['moving','first','second'],'换列后放在最上面，和提示框位置一致');
  assert.equal(await page.getByRole('dialog').count(),0,'拖完不打开详情');
  const last=await page.locator('[data-work-id="second"]').boundingBox();
  await grab(source);await page.mouse.move(last.x+42,last.y+last.height-4,{steps:14});await page.mouse.move(last.x+42,last.y+last.height+20,{steps:4});
  await page.waitForFunction(()=>{const slots=[...document.querySelectorAll('[data-stage="处理中"] .drag-slot')].sort((a,b)=>a.offsetTop-b.offsetTop);return slots.at(-1).classList.contains('is-active');});
  assert.equal(await targetColumn.locator('.drop-hint').count(),0,'同列换顺序不显示提示框');
  assert.equal(await page.locator('.drag-slot.is-active.is-target').count(),1,'同列换顺序时空位变黄色虚线');
  assert.equal(await page.locator('.drop-column.is-target, .drag-card__label').count(),0,'同列换顺序时整列不变黄、不写字');
  await page.mouse.up();
  assert.deepEqual(await order(),['first','second','moving']);
  await page.reload();
  await source.waitFor();
  assert.deepEqual(await order(),['first','second','moving']);
  await source.hover();
  assert.equal(await page.locator('.wm-board .wm-card-actions').count(),0);
  assert.equal(await source.locator('.wm-priority').count(),0,'看板卡片不显示四象限图标');
  assert.equal(await source.locator('.wm-due').textContent(),'未定日期');
  await source.click();
  const boardDetail=page.getByRole('dialog',{name:'任务详情'});
  await boardDetail.getByLabel('任务名称').waitFor();
  await boardDetail.getByRole('button',{name:'取消'}).click();
  await boardDetail.waitFor({state:'hidden'});
  // 今天用浅灰圆角底加粗，筛选前后不变。
  await page.evaluate(({today,other})=>{
    const record=(id,title,due,tags)=>({id,title,stage:'待执行',owner:'测试人员',due,tags,priority:'中',note:'',subs:[]});
    localStorage.setItem('ai-work-management-preview-v1',JSON.stringify([record('today','今日事项',today,'今日项目'),record('other','其他事项',other,'其他项目')]));
  },{today:prefix+String(now.getDate()).padStart(2,'0'),other:prefix+(now.getDate()===1?'02':'01')});
  await page.reload();
  await page.getByRole('tab',{name:'日历',exact:true}).click();
  const today=page.locator('.wm-day-number[aria-current="date"]');
  await today.waitFor();
  const mark=()=>today.evaluate(el=>{const style=getComputedStyle(el);return {background:style.backgroundColor,shadow:style.boxShadow,weight:style.fontWeight};});
  const plain=await mark();
  assert.equal(plain.shadow,'none');assert.equal(plain.weight,'700');assert.notEqual(plain.background,'rgba(0, 0, 0, 0)');
  await page.getByLabel('搜索任务').fill('今日事项');
  assert.equal(await page.locator('.wm-event').count(),1);
  await page.getByRole('tab',{name:'看板',exact:true}).click();
  assert.equal(await page.getByLabel('搜索任务').inputValue(),'今日事项','切换视图保留搜索和筛选');
  assert.equal(await page.locator('.wm-board .wm-card').count(),1);
  assert.deepEqual(errors,[],'交互过程不应产生页面异常');
  console.log('PASS 团队工作创建、子任务、拖动改状态与排序、本地保存、日历、未定日期、当天事项和覆盖式侧栏');
} finally {
  await browser.close();
}
