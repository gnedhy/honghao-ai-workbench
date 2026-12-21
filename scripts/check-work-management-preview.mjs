import {chromium} from 'playwright';

const browser = await chromium.launch({headless:true});
try {
  const page = await browser.newPage();
  await page.goto(process.env.WORK_MANAGEMENT_PREVIEW_URL || 'http://127.0.0.1:5178/work-management.html');
  await page.getByRole('button',{name:'新建工作'}).click();
  await page.getByLabel('工作名称').fill('验收工作');
  await page.getByLabel('负责人').fill('测试人员');
  await page.getByRole('button',{name:'添加子任务'}).click();
  await page.getByLabel('子任务名称').fill('核对');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.getByRole('button',{name:/验收工作/}).waitFor();
  await page.getByRole('button',{name:'日历',exact:true}).click();
  await page.getByText('未安排截止日期').waitFor();
  await page.reload();
  await page.getByRole('button',{name:/验收工作/}).waitFor();
  console.log('PASS 工作管理候选页创建、子任务、日历与本地保存');
} finally {
  await browser.close();
}
