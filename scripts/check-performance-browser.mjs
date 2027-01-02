import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build, preview } from 'vite';
import { chromium } from 'playwright';
import { observeDOMMeasurement } from './performance-dom.mjs';
import { loadPolicy, validatePolicy, summarize, enforceMetrics } from './performance-budget.mjs';

const policy = loadPolicy(), { workbenches } = JSON.parse(readFileSync('scripts/workbench-contracts.json', 'utf8'));
validatePolicy(policy, workbenches);
const directory = path.resolve('.scratch/performance-budget'), source = path.join(directory, 'browser-source'), output = path.join(directory, 'browser-dist');
assert.ok(path.relative(process.cwd(), output).startsWith('.scratch' + path.sep), 'Generated build must stay inside workspace scratch');
mkdirSync(source, { recursive: true });
writeFileSync(path.join(source, 'index.html'), '<!doctype html><html><head><title>Workbench performance fixture</title></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>');
writeFileSync(path.join(source, 'entry.tsx'), `import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {PageFindSlot} from '../../../src/components/pageFindSlot';
import '../../../src/styles.css';
const kind=new URLSearchParams(location.search).get('kind');
const noop=()=>{};
// 主样式先按 print 下载，真页面由 main.tsx 切成生效，这里也要切
document.querySelector('#app-styles')?.setAttribute('media','all');
const root=createRoot(document.getElementById('root'));
const actionSlot=document.body.appendChild(document.createElement('div'));
// Workbench screens load after the shell, just as they do in the application.
async function mount(){
  if(kind==='airesults'){
    const {AiresultsWorkbench}=await import('../../../src/workbenches/AiresultsWorkbench');
    root.render(h('div',null,h('div',{className:'page-dock','data-at':'foot'},h(PageFindSlot)),h(AiresultsWorkbench,{accessLevel:2,currentUser:{id:'performance-fixture',display_name:'合成用户'},page:'cases',onPageChange:noop,actionSlot})));
  }
  if(kind==='workmanagement'){
    const {WorkManagementWorkbench}=await import('../../../src/workbenches/WorkManagementWorkbench');
    root.render(h(WorkManagementWorkbench,{currentUser:{id:'performance-fixture',display_name:'合成用户'},currentName:'合成用户',page:'arrange',onPageChange:noop,actionSlot}));
  }
}
void mount();`);

// 团队工作：任务一次读回，看板一次渲染全部任务，搜索在页面内完成。
const wmStages = ['待执行','处理中','待跟进','待验收','已完成'];
const wmTasks = Array.from({ length: policy.fixture.workmanagementTasks }, (_, i) => ({
  id: 'wm-' + i, title: '合成工作 W' + String(i).padStart(5, '0'), stage: wmStages[i % wmStages.length], start: null, due: null,
  priority: '重要不紧急', tags: ['合成'], note: '', follow_up: '', owner_user_id: 'wm-owner-' + (i % 20), owner_name: '合成负责人' + (i % 20), board_order: i, unscheduled_order: null, revision: 1, subs: [],
}));
const wmReplies = { '/api/workbenches/workmanagement/state': { tasks: wmTasks, projects: [], level: 4, people: [], notices: { submitted: false, withdrawn: false, result: false, assigned: false, reminded: false } } };

// AI成果共享：一期已发布的案例库，全部成果一次读回，搜索在页面内完成。
const airKinds = { skill: '技能', automation: '自动化／工作流', app: '应用／系统', knowledge: '知识库', agent: '智能体' };
const airPeriod = { id: '2026-11', label: '11 月期', year: 2026, stage: 'published', opens_at: '2026-10-31T16:00:00+00:00', closes_at: '2026-11-20T15:59:00+00:00', soon_days: 3, closed_tip: '', closing_soon: false,
  review_started_at: '2026-11-24T01:12:00+00:00', published_at: '2026-11-27T03:12:00+00:00', notify: { open: false, remind: false, publish: false }, notify_sent: { open: null, remind: null, publish: null }, share: { at: null, place: '', done: false } };
const airCases = Array.from({ length: policy.fixture.airesultsCases }, (_, i) => {
  const code = 'C' + String(i).padStart(5, '0');
  return { id: 'case-' + i, code: '2026-11-' + String(i + 1).padStart(3, '0'), period_id: airPeriod.id, name: '合成成果 ' + code, owner_name: '合成提报人', department: '合成部门', department_path: '合成中心 / 合成部门',
    reuse_scope: 'department', main_kind: Object.keys(airKinds)[i % 5], sub_kinds: [], tier: i % 10 < 3 ? i % 10 + 1 : null, recommended: i % 7 === 0, share_order: null,
    before_text: '原来手工整理，每次半小时', after_text: '现在自动生成，每次两分钟', effect_text: '每周省两小时', pictures: [], decks: [], rank: null,
    problem: '原来手工整理', usage: '上传原表后自动生成', effect: '节省时间、提升效率', method_text: '固定步骤', playbook: null };
});
const airReplies = {
  '/api/workbenches/airesults/state': { level: 2, period: airPeriod, kinds: airKinds, effects: ['节省时间、提升效率'], reuse_scopes: { department: '部门内其他同事使用' }, limits: { file_bytes: 20000000, files_per_role: 10, extensions: ['.png'], deck_extensions: ['.pdf'] } },
  '/api/workbenches/airesults/periods': [airPeriod],
  '/api/workbenches/airesults/overview': { period: airPeriod, level: 2, current: { submitted: 0, submitters: 0, departments: 0, daily: [] }, previous: null, mine: { submitted: 0, drafts: 0 }, latest: [],
    library: { total: airCases.length, awarded: 0, recommended: 0, latest_period: airPeriod.id, latest_added: airCases.length }, leaderboard: [] },
  '/api/workbenches/airesults/cases': { periods: [{ ...airPeriod, cases: airCases.length }], items: airCases, kinds: airKinds, tiers: { 1: '一档', 2: '二档', 3: '三档' } },
  '/api/workbenches/airesults/submissions/mine': { period: airPeriod, current: [], past: [] },
};
const readyTarget = kind => ({ airesults: { selector: '.aw-type', count: Object.keys(airKinds).length }, workmanagement: { selector: '.wm-card', count: policy.fixture.workmanagementTasks } })[kind];

let server, browser;
const metrics = {}, samples = {};
try {
  await build({
    configFile: path.resolve('vite.config.ts'), root: source, logLevel: 'error',
    build: {
      outDir: output, emptyOutDir: true,
      // Retain the application's lazy boundaries when the bundler assigns shared
      // chart dependencies. Only the fixture is mounted and makes requests.
      rolldownOptions: {
        input: [path.join(source, 'index.html'), path.resolve('src/App.tsx')],
        preserveEntrySignatures: 'allow-extension',
      },
    },
  });
  server = await preview({ configFile: false, root: source, build: { outDir: output }, preview: { host: '127.0.0.1', port: 0, proxy: {} }, plugins: [{ name: 'reject-unmocked-api', configurePreviewServer(instance) { instance.middlewares.use((req, res, next) => { if (req.url.startsWith('/api/')) { res.statusCode = 503; res.end('Synthetic interception required'); } else next(); }); } }] });
  const origin = server.resolvedUrls.local[0];
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  browser = await chromium.launch({ headless: true });
  async function scenario(name, kind, flow) {
    const ready = [], filtered = [], paged = [], requestCounts = [], requestSamples = [];
    for (let index = 0; index < policy.fixture.browserSamples; index++) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
      try {
        const page = await context.newPage(); page.setDefaultTimeout(15000);
        const session = await context.newCDPSession(page); await session.send('Emulation.setCPUThrottlingRate', { rate: policy.fixture.cpuSlowdown });
        const errors = [], unexpected = [], requestLog = []; let requests = 0;
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        await page.route('**/*', async route => {
          const request = route.request(), url = new URL(request.url());
          if (url.origin !== new URL(origin).origin) { unexpected.push('external'); return route.abort(); }
          if (!url.pathname.startsWith('/api/')) return route.continue();
          requests++; requestLog.push({path:url.pathname,query:url.search,method:request.method()});
          const reply = (kind === 'airesults' ? airReplies : wmReplies)[url.pathname];
          if (request.method() !== 'GET' || !reply) { unexpected.push(url.pathname); return route.abort(); }
          return route.fulfill({ json: reply });
        });
        await page.addInitScript(observeDOMMeasurement, { ...readyTarget(kind), property: 'perfReadyMs' });
        await page.goto(origin + '?kind=' + kind);
        assert.equal(await page.title(), 'Workbench performance fixture');
        assert.equal(new URL(page.url()).searchParams.get('kind'), kind);
        try {
          await flow(page, ready, filtered, paged);
        } catch (error) {
          if (errors.length) throw new Error(name + ': ' + errors.join('; '), { cause: error });
          throw error;
        }
        assert.equal(await page.locator('vite-error-overlay').count(), 0);
        assert.deepEqual(errors, [], name + ': console/runtime errors'); assert.deepEqual(unexpected, [], name + ': unexpected requests');
        requestCounts.push(requests); requestSamples.push(requestLog);
        if (index === 0) await page.screenshot({ path: path.join(directory, `${kind}.png`), fullPage: false });
      } finally { await context.close(); }
    }
    const mount = summarize(ready, policy.fixture.browserSamples), input = summarize(filtered, policy.fixture.browserSamples);
    metrics[`browser.${kind}.readyMedianMs`] = mount.median; metrics[`browser.${kind}.readyMaxMs`] = mount.max;
    metrics[`browser.${kind}.filterMedianMs`] = input.median; metrics[`browser.${kind}.filterMaxMs`] = input.max;
    metrics[`browser.${kind}.requests`] = Math.max(...requestCounts); samples[kind] = { ready, filtered, requestCounts, requestSamples };
    if (policy.paginationModules.includes(kind)) {
      const paging = summarize(paged, policy.fixture.browserSamples);
      metrics[`browser.${kind}.pageMedianMs`] = paging.median; metrics[`browser.${kind}.pageMaxMs`] = paging.max;
      samples[kind].paged = paged;
    }
  }
  async function measureFilter(page, input, value, selector, count) {
    await input.evaluate(element => element.setAttribute('data-perf-trigger', 'filter'));
    await page.evaluate(observeDOMMeasurement, { trigger: '[data-perf-trigger=filter]', event: 'input', selector, count, text: value, property: 'perfFilterMs' });
    await input.fill(value);
    await page.waitForFunction(() => Number.isFinite(window.perfFilterMs));
  }
  await scenario('airesults-case-library', 'airesults', async (page, ready, filtered) => {
    const total = policy.fixture.airesultsCases;
    // 首屏每种类型一张卡，搜索后才逐项列出；总数写在「全部」上
    await page.waitForFunction(() => Number.isFinite(window.perfReadyMs));
    ready.push(await page.evaluate(() => window.perfReadyMs));
    assert.equal(await page.locator('.aw-tabs button').first().innerText(), '全部' + total);
    const code = 'C' + String(total - 1).padStart(5, '0');
    await measureFilter(page, page.getByRole('searchbox', { name: '搜成果、提报人、做法', exact: true }), code, '.aw-mini', 1);
    filtered.push(await page.evaluate(() => window.perfFilterMs));
    assert.equal(await page.locator('.aw-mini').count(), 1); assert.ok((await page.locator('.aw-mini').innerText()).includes(code));
  });
  await scenario('workmanagement-board', 'workmanagement', async (page, ready, filtered) => {
    const total = policy.fixture.workmanagementTasks;
    await page.waitForFunction(count => document.querySelectorAll('.wm-card').length === count, total);
    await page.waitForFunction(() => Number.isFinite(window.perfReadyMs));
    ready.push(await page.evaluate(() => window.perfReadyMs));
    assert.ok((await page.locator('.wm-card').first().innerText()).includes('W00000'));
    const code = 'W' + String(total - 1).padStart(5, '0');
    await page.getByRole('button', { name: '筛选', exact: true }).click();
    await measureFilter(page, page.getByPlaceholder('按名称、项目筛'), code, '.wm-card', 1);
    filtered.push(await page.evaluate(() => window.perfFilterMs));
    assert.equal(await page.locator('.wm-card').count(), 1); assert.ok((await page.locator('.wm-card').innerText()).includes(code));
  });
  writeFileSync(path.join(directory, 'browser.json'), JSON.stringify({ schema: 1, kind: 'browser', browser: browser.version(), fixture: policy.fixture, metrics, samples, browserPath: 'Browser plugin not available; existing Playwright Chromium harness' }, null, 2) + '\n');
  enforceMetrics(metrics, policy, 'browser.');
  console.log('PASS production-browser performance budgets ' + JSON.stringify(metrics));
} finally { await browser?.close(); await new Promise(resolve => server ? server.httpServer.close(resolve) : resolve()); }
