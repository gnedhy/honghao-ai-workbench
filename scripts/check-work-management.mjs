import assert from 'node:assert/strict';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {chromium} from 'playwright';

const api=new URL(process.env.WM_TEST_API || '');
assert.equal(api.hostname,'127.0.0.1');
assert.ok(api.port && api.port!=='8000' && process.env.WM_TEST_PASSWORD);
const server=await createServer({configFile:false,logLevel:'silent',plugins:[react()],
  cacheDir:'.scratch/work-management-ui/vite-cache',
  server:{host:'127.0.0.1',port:0,watch:null,hmr:false,proxy:{'/api':api.origin}}});
let browser;
const results=[];
async function scenario(name,fn){await fn();results.push({name,status:'passed'});}
try {
  await server.listen();
  browser=await chromium.launch();
  const page=await browser.newPage({viewport:{width:1600,height:1000}});
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('input[autocomplete=username]').fill('test-admin');
  await page.locator('input[autocomplete=current-password]').fill(process.env.WM_TEST_PASSWORD);
  await page.getByRole('button',{name:'登录',exact:true}).click();
  const nav=page.getByRole('navigation',{name:'主要导航'});
  await scenario('work-management-board-calendar-local-edit',async()=>{
    const today=new Date();
    const monthPrefix=today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0')+'-';
    await nav.getByRole('button',{name:'工作管理'}).click();
    await page.locator('.wm-card').first().waitFor();
    await page.locator('.wm-card').first().dragTo(page.locator('.wm-column').nth(1).locator('header'));
    await page.locator('.wm-column').nth(1).locator('.wm-card').first().waitFor();
    const boardBefore=await page.locator('.wm-board').boundingBox();
    await page.getByRole('button',{name:'新建工作'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal((await page.locator('.wm-board').boundingBox()).width,boardBefore.width);
    assert.equal(await page.locator('.app-shell.has-side-panel').count(),0);
    await dialog.getByLabel('工作名称').fill('验收工作');
    await dialog.getByLabel('新增项目标签').fill('验收项目');
    await dialog.getByLabel('新增项目标签').press('Enter');
    await dialog.getByLabel('开始日期').fill(monthPrefix+'21');
    await dialog.getByLabel('截止日期',{exact:true}).fill(monthPrefix+'25');
    await dialog.getByLabel('优先级').click();
    await dialog.locator('button[data-option="紧急不重要"]').click();
    await dialog.getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('.wm-filter summary').click();
    await page.locator('.wm-filter-row').filter({hasText:'项目标签'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'验收项目'}).click();
    await page.locator('.wm-filter-check').filter({hasText:'仓储改造'}).click();
    assert.equal(await page.locator('.wm-filter[open]').count(),1);
    assert.equal(await page.locator('.wm-filter-check[aria-pressed=true]').count(),2);
    await page.locator('.wm-filter-check').filter({hasText:'仓储改造'}).click();
    await page.locator('.wm-filter summary').click();
    assert.equal(await page.locator('.is-project-day').count(),0);
    await page.getByRole('tab',{name:'日历',exact:true}).click();
    await page.locator('.is-project-day').first().waitFor();
    assert.deepEqual(await page.locator('.is-project-day').evaluateAll(cells=>cells.map(cell=>cell.getAttribute('data-date'))),['21','22','23','24','25'].map(date=>monthPrefix+date));
    const cellHeights=await page.locator('.wm-week > section').evaluateAll(cells=>cells.map(cell=>cell.getBoundingClientRect().height));
    assert.ok(cellHeights.length>0&&cellHeights.every(height=>height===cellHeights[0]&&height>=112&&height<=160));
    const square=await page.locator('.wm-week > section').first().boundingBox();
    assert.ok(Math.abs(square.width-square.height)<=1);
    const unscheduledPanel=await page.getByRole('complementary',{name:'未安排截止日期'}).boundingBox();
    const calendarPanel=await page.locator('.wm-calendar').boundingBox();
    assert.ok(unscheduledPanel.x>=calendarPanel.x+calendarPanel.width&&Math.abs(unscheduledPanel.y-calendarPanel.y)<=1);
    await page.reload();
    await nav.getByRole('button',{name:'工作管理'}).click();
    await page.locator('.wm-card').filter({hasText:'验收工作'}).waitFor();
  });
  console.log(JSON.stringify(results));
} finally {if(browser)await browser.close();await server.close();}
