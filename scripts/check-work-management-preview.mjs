import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({headless:true});
try {
  const page = await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(process.env.WORK_MANAGEMENT_PREVIEW_URL || 'http://127.0.0.1:5178/work-management.html');
  await page.locator('.wm-board').waitFor();
  await page.getByLabel('搜索工作').fill('验收无匹配事项');
  assert.equal(await page.locator('.wm-column.is-empty').count(),4);
  assert.equal(await page.getByText('暂无任务',{exact:true}).count(),0);
  const emptyColumns=await page.locator('.wm-column').evaluateAll(columns=>columns.map(column=>{
    const panel=column.getBoundingClientRect(),heading=column.querySelector('header').getBoundingClientRect();
    const add=column.querySelector('.wm-add').getBoundingClientRect();
    const badge=column.querySelector('.wm-pill');
    return {height:panel.height,topGap:add.top-heading.bottom,bottomGap:panel.bottom-add.bottom,badgeHeight:badge.getBoundingClientRect().height,dotWidth:getComputedStyle(badge,'::before').width};
  }));
  assert.ok(emptyColumns.every(column=>column.topGap<=12&&column.bottomGap>0),'空列的新建入口紧贴标题下方');
  assert.ok(emptyColumns.every(column=>column.badgeHeight===emptyColumns[0].badgeHeight&&column.dotWidth==='6px'),'状态胶囊使用统一规格');
  assert.equal(await page.locator('.wm-column-filler').count(),0);
  await page.getByLabel('搜索工作').fill('');
  const populatedColumns=await page.locator('.wm-column').evaluateAll(columns=>columns.map(column=>column.getBoundingClientRect().height));
  assert.ok(populatedColumns.every((height,index)=>Math.abs(height-emptyColumns[index].height)<=1&&Math.abs(height-populatedColumns[0])<=1),'状态列高度统一，筛选前后保持稳定');
  assert.equal(await page.locator('.wm-column-filler').count(),0);
  const boardBefore=await page.locator('.wm-board').boundingBox();
  await page.getByRole('button',{name:'新建工作'}).click();
  const boardAfter=await page.locator('.wm-board').boundingBox();
  assert.equal(boardAfter.width,boardBefore.width,'打开详情栏不改变看板宽度');
  await page.getByLabel('工作名称').fill('验收工作');
  await page.getByRole('button',{name:'自己',exact:true}).click();
  await page.getByLabel('负责人').fill('测试人员');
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
  await page.getByText('未安排截止日期').waitFor();
  await page.reload();
  await page.locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
  // 点击筛选项文字连续勾选，覆盖实际指针操作中的焦点切换。
  for(const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    await page.reload();
    await page.locator('.wm-board').waitFor();
    await page.locator('.wm-filter summary').click();
    await page.locator('.wm-filter-row').filter({hasText:'项目标签'}).click();
    await page.getByLabel('搜索项目标签').fill('影刀');
    assert.equal(await page.locator('.wm-filter-check').count(),1);
    await page.getByLabel('搜索项目标签').fill('');
    await page.locator('.wm-filter-check').filter({hasText:'影刀 PMC'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'AI成果项目'}).click();
    await page.locator('.wm-filter[open] .wm-filter-check').filter({hasText:'AI成果项目'}).waitFor();
    assert.equal(await page.locator('.wm-filter-check input:checked').count(),2);
    await page.locator('.wm-filter-check').filter({hasText:'影刀 PMC'}).click();
    assert.equal(await page.locator('.wm-filter-check input:checked').count(),1);
    await page.locator('.wm-filter-back').click();
    await page.getByRole('button',{name:'我的工作',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'我的工作',exact:true}).getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'我的工作',exact:true}).click();
    await page.locator('.wm-filter-row').filter({hasText:'状态'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'待执行'}).click();
    assert.equal(await page.locator('.wm-filter[open]').count(),1);
    assert.equal(await page.locator('.wm-filter-count').textContent(),'2');
    assert.equal(await page.locator('.wm-filter-chips').count(),0);
    await page.keyboard.press('Escape');
    await page.locator('.wm-filter[open]').waitFor({state:'detached'});
    if(width===1440){
      await page.locator('.wm-filter summary').click();
      await page.getByRole('heading',{name:'工作管理',exact:true}).click();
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
      const filterBox=await page.locator('.wm-filter summary').boundingBox(),monthBox=await monthControls.boundingBox();
      assert.ok(monthBox.x>filterBox.x+filterBox.width&&Math.abs((monthBox.y+monthBox.height/2)-(filterBox.y+filterBox.height/2))<=1,'月份控制应与筛选同一行且在其右侧');
    }
    const displayedMonth=await monthControls.locator('strong').textContent();
    await monthControls.getByRole('button',{name:'上月'}).click();
    assert.notEqual(await monthControls.locator('strong').textContent(),displayedMonth);
    await monthControls.getByRole('button',{name:'今天'}).click();
    assert.equal(await monthControls.locator('strong').textContent(),displayedMonth);
    const dayCell=page.locator('.wm-week > section').filter({has:page.getByRole('button',{name:'在 '+prefix+'15 新建'})});
    const bounds=await dayCell.boundingBox();
    assert.ok(bounds.height>=112&&bounds.height<=160,'日期格高度须在紧凑范围内');
    assert.ok(Math.abs(bounds.width-bounds.height)<=1,'日期格须为正方形');
    const panel=page.getByRole('complementary',{name:'未安排截止日期'});
    await panel.locator('.wm-card').filter({hasText:'待安排事项'}).waitFor();
    const panelBox=await panel.boundingBox(),calendarBox=await calendar.boundingBox();
    if(width===1440){
      assert.ok(panelBox.x>=calendarBox.x+calendarBox.width&&Math.abs(panelBox.y-calendarBox.y)<=1,'待安排列表位于日历右侧');
      assert.ok(await calendar.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'宽屏日历应完整展示七天');
    }else{
      assert.ok(panelBox.y>=calendarBox.y+calendarBox.height,'手机端待安排列表位于日历下方');
    }
    const heights=await page.locator('.wm-week > section').evaluateAll(cells=>cells.map(cell=>cell.getBoundingClientRect().height));
    assert.ok(heights.every(height=>Math.abs(height-bounds.height)<=1),'所有日期格高度须一致');
    const expectedWeeks=Math.ceil((new Date(now.getFullYear(),now.getMonth(),1).getDay()+new Date(now.getFullYear(),now.getMonth()+1,0).getDate())/7);
    assert.equal(await page.locator('.wm-week').count(),expectedWeeks);
    if(width===1440){
      const initialTaskHeight=await dayCell.locator('.wm-event').first().evaluate(el=>el.getBoundingClientRect().height);
      await page.setViewportSize({width,height:1100});
      await page.waitForFunction(previous=>document.querySelector('.wm-week > section').getBoundingClientRect().height>previous,bounds.height);
      assert.equal(await dayCell.locator('.wm-event').count(),3,'较高日期格仍至多显示三项');
      assert.ok(await dayCell.locator('.wm-event').first().evaluate(el=>el.getBoundingClientRect().height)>initialTaskHeight,'较高日期格为任务卡分配更多空间');
      await page.setViewportSize({width,height:900});
      await page.waitForFunction(previous=>document.querySelector('.wm-week > section').getBoundingClientRect().height===previous,bounds.height);
    }
    const dayLayout=await dayCell.evaluate(cell=>{
      const bounds=cell.getBoundingClientRect(),events=[...cell.querySelectorAll('.wm-event')],more=cell.querySelector('.wm-day-more'),moreBounds=more.getBoundingClientRect();
      return {count:events.length,moreText:more.textContent,lastEventBottom:events.at(-1).getBoundingClientRect().bottom,moreTop:moreBounds.top,moreBottom:moreBounds.bottom,cellBottom:bounds.bottom,rightGap:bounds.right-moreBounds.right};
    });
    assert.ok(dayLayout.count>=2&&dayLayout.count<=3&&dayLayout.moreText===String(7-dayLayout.count)&&dayLayout.lastEventBottom<=dayLayout.moreTop&&Math.abs(dayLayout.moreBottom-dayLayout.cellBottom)<=1&&dayLayout.rightGap<=10,'最多三项任务，更多入口显示准确的折叠数量并固定在右下角');
    const before=await calendar.boundingBox();
    await dayCell.getByRole('button',{name:prefix+'15 查看当天全部事项'}).click();
    const list=page.getByRole('dialog',{name:'当天事项'});
    await list.waitFor();
    assert.equal(await list.locator('.wm-day-task').count(),7);
    const after=await calendar.boundingBox();
    assert.equal(after.width,before.width,'打开侧栏不改变日历宽度');
    assert.equal(after.height,before.height,'打开侧栏不改变日历高度');
    await list.getByRole('button',{name:/同日事项 7/}).click();
    const detail=page.getByRole('dialog',{name:'工作详情'});
    await detail.waitFor();
    assert.equal(await detail.getByLabel('工作名称').inputValue(),'同日事项 7');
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
  const unscheduledCard=page.getByRole('complementary',{name:'未安排截止日期'}).locator('.wm-card').filter({hasText:'待安排事项'});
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
  const edited=page.getByRole('dialog',{name:'工作详情'});
  await edited.getByLabel('工作名称').fill('未保存修改');
  await edited.getByRole('button',{name:'取消'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'继续编辑'}).click();
  assert.equal(await edited.getByLabel('工作名称').inputValue(),'未保存修改');
  await edited.getByRole('button',{name:'取消'}).click();
  await page.getByRole('alertdialog').getByRole('button',{name:'放弃修改'}).click();
  await page.getByRole('dialog',{name:'当天事项'}).getByRole('button',{name:/待安排事项/}).waitFor();
  await page.getByRole('dialog',{name:'当天事项'}).getByRole('button',{name:'关闭详情'}).click();
  await page.getByRole('dialog',{name:'当天事项'}).waitFor({state:'hidden'});
  await page.evaluate(date=>{
    const records=['a','b','c','incoming'].map(id=>({
      id,title:id,stage:'进行中',owner:'测试人员',due:id==='incoming'?date:'',
      priority:'中',tags:'日历排期',note:'',subs:[]
    }));
    localStorage.setItem('ai-work-management-preview-v1',JSON.stringify(records));
  },prefix+'16');
  await page.reload();
  const openCalendar=()=>page.getByRole('tab',{name:'日历',exact:true}).click();
  await openCalendar();
  const pendingOrder=()=>page.locator('.wm-unscheduled-list [data-work-id]').evaluateAll(cards=>cards.map(card=>card.dataset.workId));
  const incoming=await page.locator('.wm-event[data-work-id="incoming"]').boundingBox();
  const anchor=await page.locator('[data-work-id="b"]').boundingBox();
  await page.mouse.move(incoming.x+15,incoming.y+10);
  await page.mouse.down();
  await page.mouse.move(incoming.x+26,incoming.y+10,{steps:4});
  await page.mouse.move(anchor.x+40,anchor.y+14,{steps:12});
  await page.mouse.move(anchor.x+42,anchor.y+14);
  await page.locator('.wm-drag-preview .wm-priority').waitFor();
  assert.equal(await page.locator('.wm-drag-preview .wm-tag').textContent(),'日历排期');
  await page.waitForFunction(()=>{
    const shell=document.querySelector('.wm-unscheduled .is-insert-before')?.parentElement;
    const preview=document.querySelector('.wm-drag-preview');
    return shell?.nextElementSibling&&preview&&Math.abs(parseFloat(getComputedStyle(shell).marginTop)-preview.offsetHeight*.75)<1
      &&[shell,shell.nextElementSibling].every(el=>getComputedStyle(el).transform!=='none');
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
      work('first','第一项','进行中','高'),
      work('second','第二项','进行中','中')
    ]));
  });
  await page.reload();
  await page.locator('.wm-board').waitFor();
  const icons=await page.locator('.wm-view-option > svg').evaluateAll(elements=>elements.map(el=>el.getBoundingClientRect().y));
  assert.ok(Math.abs(icons[0]-icons[1])<1,'看板和日历图标应对齐');
  const source=page.locator('[data-work-id="moving"]');
  const second=page.locator('[data-work-id="second"]');
  const targetColumn=page.locator('.wm-column').nth(1);
  const targetBorder=await targetColumn.evaluate(column=>getComputedStyle(column).borderColor);
  const sourceBox=await source.boundingBox(), secondBox=await second.boundingBox();
  await page.mouse.move(sourceBox.x+30,sourceBox.y+24);
  await page.mouse.down();
  await page.mouse.move(sourceBox.x+42,sourceBox.y+24,{steps:4});
  await page.mouse.move(secondBox.x+30,secondBox.y+8,{steps:12});
  await page.mouse.move(secondBox.x+32,secondBox.y+8);
  await page.locator('[data-work-id="second"].is-insert-before').waitFor();
  assert.equal(await targetColumn.evaluate(column=>getComputedStyle(column).borderColor),targetBorder,'拖动目标列不加深边框');
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('.wm-column.is-drop-target')).boxShadow!=='none');
  await page.waitForFunction(()=>{
    const shell=document.querySelector('.is-insert-before')?.parentElement;
    const source=document.querySelector('.wm-board .is-dragging');
    return shell&&source&&Math.abs(parseFloat(getComputedStyle(shell).marginTop)-source.offsetHeight*.75)<1&&getComputedStyle(shell).transform!=='none';
  });
  assert.equal(await page.locator('.wm-drag-preview').count(),1);
  assert.equal(await source.evaluate(card=>getComputedStyle(card).opacity),'0','拖动时隐藏原卡片文字');
  assert.equal(await page.locator('.wm-drag-trail').count(),0);
  await page.mouse.up();
  await page.locator('.wm-drag-preview').waitFor({state:'detached'});
  const order=()=>page.locator('.wm-column').nth(1).locator('[data-work-id]').evaluateAll(cards=>cards.map(card=>card.dataset.workId));
  assert.deepEqual(await order(),['first','moving','second']);
  await source.dragTo(page.locator('[data-work-id="first"]'),{targetPosition:{x:30,y:8}});
  assert.deepEqual(await order(),['moving','first','second']);
  await page.reload();
  await source.waitFor();
  assert.deepEqual(await order(),['moving','first','second']);
  await source.hover();
  assert.equal(await page.locator('.wm-board .wm-card-actions').count(),0);
  const rightGap=await source.evaluate(card=>card.getBoundingClientRect().right-card.querySelector('.wm-priority').getBoundingClientRect().right);
  assert.ok(rightGap<=16);
  await source.click();
  const boardDetail=page.getByRole('dialog',{name:'工作详情'});
  await boardDetail.getByLabel('工作名称').waitFor();
  await boardDetail.getByRole('button',{name:'取消'}).click();
  await boardDetail.waitFor({state:'hidden'});
  // 今日日期标记随命中筛选回落，筛选未命中及清除筛选时恢复凸起。
  await page.evaluate(({today,other})=>{
    const record=(id,title,due,tags)=>({id,title,stage:'待执行',owner:'测试人员',due,tags,priority:'中',note:'',subs:[]});
    localStorage.setItem('ai-work-management-preview-v1',JSON.stringify([record('today','今日事项',today,'今日项目'),record('other','其他事项',other,'其他项目')]));
  },{today:prefix+String(now.getDate()).padStart(2,'0'),other:prefix+(now.getDate()===1?'02':'01')});
  await page.reload();
  await page.getByRole('tab',{name:'日历',exact:true}).click();
  const today=page.locator('.wm-day-number[aria-current="date"]');
  await today.waitFor();
  const raised=await today.evaluate(el=>({shadow:getComputedStyle(el).boxShadow,radius:getComputedStyle(el).borderRadius,transform:getComputedStyle(el).transform}));
  assert.notEqual(raised.shadow,'none');
  assert.notEqual(raised.transform,'none');
  assert.equal(raised.radius,await page.locator('.wm-day-number:not(.wm-today)').first().evaluate(el=>getComputedStyle(el).borderRadius),'今日与其他日期复用圆角形状');
  await page.locator('.wm-filter summary').click();
  await page.locator('.wm-filter-row').filter({hasText:'项目标签'}).click();
  await page.locator('.wm-filter-check').filter({hasText:'今日项目'}).click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>{const el=document.querySelector('.wm-today');return el.classList.contains('is-flat')&&getComputedStyle(el).boxShadow==='none'&&getComputedStyle(el).transform==='none';});
  assert.equal(await today.locator('xpath=../..').evaluate(el=>el.classList.contains('is-project-day')),true,'命中今日的项目日期格仍然悬浮');
  await page.locator('.wm-filter summary').click();
  await page.getByRole('button',{name:'清除全部筛选',exact:true}).click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>{const el=document.querySelector('.wm-today');return !el.classList.contains('is-flat')&&getComputedStyle(el).boxShadow!=='none';});
  await page.getByLabel('搜索工作').fill('其他事项');
  assert.equal(await today.evaluate(el=>el.classList.contains('is-flat')),false);
  await page.getByLabel('搜索工作').fill('今日事项');
  await page.waitForFunction(()=>document.querySelector('.wm-today').classList.contains('is-flat'));
  assert.deepEqual(errors,[],'交互过程不应产生页面异常');
  console.log('PASS 工作管理创建、子任务、拖动排序、本地保存、自适应日历、当天事项和覆盖式侧栏');
} finally {
  await browser.close();
}
