import {chromium} from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({headless:true});
try {
  const page = await browser.newPage();
  await page.goto(process.env.WORK_MANAGEMENT_PREVIEW_URL || 'http://127.0.0.1:5178/work-management.html');
  await page.getByRole('button',{name:'新建工作'}).click();
  await page.getByLabel('工作名称').fill('验收工作');
  await page.getByRole('button',{name:'自己',exact:true}).click();
  await page.getByLabel('负责人').fill('测试人员');
  await page.getByLabel('新子任务').fill('核对');
  await page.getByLabel('新子任务').press('Enter');
  await page.getByLabel('子任务名称').fill('核对');
  const now=new Date();
  const prefix=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-';
  await page.getByLabel('截止日期',{exact:true}).fill(prefix+'01');
  await page.getByLabel('优先级').selectOption('重要且紧急');
  await page.getByLabel('新增项目标签').fill('验收项目');
  await page.getByLabel('新增项目标签').press('Enter');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  const card=page.getByRole('button',{name:/验收工作/});
  await card.waitFor();
  await card.dragTo(page.locator('.wm-column').nth(1).locator('header'));
  await page.locator('.wm-column').nth(1).getByRole('button',{name:/验收工作/}).waitFor();
  await page.getByRole('button',{name:'日历',exact:true}).click();
  const destination=page.locator('.wm-week > section').filter({has:page.getByRole('button',{name:'在 '+prefix+'02 新建'})});
  await page.locator('.wm-event').filter({hasText:'验收工作'}).dragTo(destination);
  await page.locator('.wm-event').filter({hasText:'验收工作'}).click();
  assert.equal(await page.getByLabel('截止日期',{exact:true}).inputValue(),prefix+'02');
  await page.getByRole('button',{name:'取消'}).click();
  await page.getByText('未安排截止日期').waitFor();
  await page.reload();
  await page.getByRole('button',{name:/验收工作/}).waitFor();
  console.log('PASS 工作管理候选页创建、子任务、日历与本地保存');
} finally {
  await browser.close();
}
