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
writeFileSync(path.join(source, 'entry.tsx'), `import {createElement as h,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import '../../../src/styles.css';
const fixture=${JSON.stringify(policy.fixture)};
const code=i=>'P'+String(i).padStart(5,'0');
const materials=Array.from({length:fixture.procurementRows},(_,i)=>({id:'material-'+i,code:code(i),name:'合成原料 '+code(i),unit:'kg',latest_price:'4',published_price:'4',inventory_price:'12',inventory_quantity:'100',price_date:'2026-10-01',updated_at:'2026-10-01T00:00:00Z'}));
const products=Array.from({length:fixture.salesProducts},(_,i)=>({id:'research:recipe:'+i,code:code(i),name:code(i),source:'research',department:'合成研发',status:'ready',latest_cost:'4',inventory_cost:'12',special_allocation:false,source_version:'fixed-1'}));
const data={materials:[],read_page:{mode:'summary',total:materials.length,scope_total:materials.length,page:1,page_size:50,version:'fixed'},issues:[],batches:[],current_update:null,scheduled_update:null,editors:[],departments:[],metrics:{material_count:materials.length,open_issue_count:0,missing_price_count:0,published_batch_count:0},working_state:{status:'ready',latest_import:null},next_action:'',capabilities:{can_edit:false,can_activate:false,can_manage_grants:false,can_cancel_round:false,can_manage_catalog:false}};
const noop=()=>{};function Picker({component}){const [selected,setSelected]=useState(products[0]);useEffect(()=>{document.querySelector('summary[aria-label="选择产品及成本口径"]')?.click()},[]);return h(component,{products:[],remote:true,selected,basis:'latest',cost:'4',onSelect:product=>{setSelected(product);window.perfSelected=product.code}})};
const kind=new URLSearchParams(location.search).get('kind');
const root=createRoot(document.getElementById('root'));
// Workbench screens load after the shell, just as they do in the application.
async function mount(){
  if(kind==='procurement'){
    const {ProcurementMaterials}=await import('../../../src/workbenches/ProcurementMaterials');
    root.render(h(ProcurementMaterials,{data,accessLevel:2,onOpenDepartmentMaterial:noop,startInEdit:false,onEditStarted:noop,onRefresh:async()=>{},onSaved:noop,onCreate:noop,onImport:noop,onPublish:noop,onPageChange:noop,focusPending:false,locateCode:''}));
  }else if(kind==='research'){
    const {ResearchWorkbench}=await import('../../../src/workbenches/ResearchWorkbench');
    root.render(h(ResearchWorkbench,{accessLevel:2,userId:'performance-fixture',view:'full',page:'products',onPageChange:noop,onEnter:noop}));
  }else if(kind==='airesults'){
    const {AiresultsWorkbench}=await import('../../../src/workbenches/AiresultsWorkbench');
    root.render(h(AiresultsWorkbench,{accessLevel:2,currentUser:{id:'performance-fixture'},view:'full',page:'cases',onPageChange:noop,onEnter:noop}));
  }else{
    const {SalesProductPicker}=await import('../../../src/workbenches/SalesProductPicker');
    root.render(h(Picker,{component:SalesProductPicker}));
  }
}
void mount();`);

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
const readyTarget = kind => kind === 'sales' ? { selector: '[data-cost-option]', count: 100 } : kind === 'airesults' ? { selector: '.air-case', count: policy.fixture.airesultsCases } : { selector: 'tbody tr', count: 50 };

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
          if(url.pathname==='/api/workbenches/sales/read/catalog'&&request.method()==='GET') {
            const all=Array.from({length:policy.fixture.salesProducts},(_,i)=>({id:'research:recipe:'+i,code:'P'+String(i).padStart(5,'0'),name:'P'+String(i).padStart(5,'0'),source:'research',department:'合成研发',status:'ready',latest_cost:'4',inventory_cost:'12',special_allocation:false,source_version:'fixed-1'}));
            const matches=all.filter(row=>row.code.includes(url.searchParams.get('search')||''));
            const number=Number(url.searchParams.get('page')||1),size=Number(url.searchParams.get('page_size')||50);
            assert.equal(size,50);assert.equal(url.searchParams.get('source'),'research');
            const products=matches.slice((number-1)*size,number*size);requestLog.at(-1).rows=products.length;
            return route.fulfill({json:{products,total:matches.length,page:number,departments:['合成研发']}});
          }
          if(url.pathname==='/api/workbenches/procurement/overview'&&request.method()==='GET') {
            assert.equal(url.searchParams.get('read_mode'),'ledger','Daily table must use bounded ledger reads');
            const filters=JSON.parse(url.searchParams.get('filters')||'{}');
            const all=Array.from({length:policy.fixture.procurementRows},(_,i)=>({id:'material-'+i,code:'P'+String(i).padStart(5,'0'),name:'合成原料 P'+String(i).padStart(5,'0'),unit:'kg',latest_price:'4',published_price:'4',inventory_price:'12',inventory_quantity:'100',price_date:'2026-10-01',updated_at:'2026-10-01T00:00:00Z'}));
            const matches=all.filter(row=>row.code.includes(filters.search||''));
            const number=Number(url.searchParams.get('page')||1),size=Number(url.searchParams.get('page_size')||50);
            requestLog.at(-1).rows=matches.slice((number-1)*size,number*size).length;
            assert.equal(size,50); assert.ok(number>=1); if(number>1)assert.equal(filters.version,'fixed');
            return route.fulfill({json:{materials:matches.slice((number-1)*size,number*size),read_page:{mode:'ledger',total:matches.length,scope_total:all.length,page:number,page_size:size,version:'fixed'},issues:[],batches:[],current_update:null,scheduled_update:null,editors:[],departments:[],metrics:{material_count:all.length,open_issue_count:0,missing_price_count:0,published_batch_count:0},working_state:{status:'ready',latest_import:null},next_action:'',capabilities:{can_edit:false,can_activate:false,can_manage_grants:false,can_cancel_round:false,can_manage_catalog:false}}});
          }
          if(url.pathname==='/api/workbenches/research/pages/products'&&request.method()==='GET') {
            const all=Array.from({length:policy.fixture.researchRows},(_,i)=>({id:'recipe:'+i,name:'P'+String(i).padStart(5,'0'),owner:'合成负责人',yield:'1',lines:0,revision:1,latest_cost:'4',inventory_cost:'12',status:'ready',change:{percent:null},has_draft:false}));
            const matches=all.filter(row=>row.name.includes(url.searchParams.get('search')||''));
            const number=Number(url.searchParams.get('page')||1),size=Number(url.searchParams.get('page_size')||50);
            assert.ok(size>0&&size<=200);
            return route.fulfill({json:{items:matches.slice((number-1)*size,number*size),total:matches.length,scope_total:all.length,page:number,page_size:size,owners:['合成负责人'],creation_owners:[],department_names:[],departments:[],pending:false}});
          }
          const reply = {
            '/api/workbenches/procurement/preferences': { ledger_columns: ['unit','latest_price','inventory_price','change','status'], history_view: 'batches', ledger_view: 'paged', ledger_page_size: 50 },
            ...(kind === 'airesults' ? airReplies : {}),
          }[url.pathname];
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
        if (kind === 'procurement' && index === 0) {
          await page.route('**/api/workbenches/procurement/overview?**', route => route.fulfill({ status: 403, json: { detail: '权限已撤销' } }));
          await page.getByRole('textbox', { name: '搜索原料', exact: true }).fill('');
          await page.getByRole('alert').filter({ hasText: '原料台账读取失败' }).waitFor();
          assert.equal(await page.locator('tbody tr').count(), 0, 'Denied refresh clears retained rows');
        }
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
  async function ledger(page, ready, filtered, paged, searchLabel, rows) {
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 50);
    await page.waitForFunction(() => Number.isFinite(window.perfReadyMs));
    ready.push(await page.evaluate(() => window.perfReadyMs));
    assert.ok((await page.locator('tbody tr').first().innerText()).includes('P00000'));
    const next = page.getByRole('button', { name: '下一页', exact: true });
    await next.evaluate(element => element.setAttribute('data-perf-trigger', 'page'));
    await page.evaluate(observeDOMMeasurement, { trigger: '[data-perf-trigger=page]', event: 'click', selector: 'tbody tr', count: 50, text: 'P00050', property: 'perfPageMs' });
    if (searchLabel === '搜索原料') await page.evaluate(() => { window.perfTable = document.querySelector('table'); });
    await next.click();
    await page.waitForFunction(() => document.querySelector('tbody tr')?.textContent.includes('P00050'));
    assert.equal(await page.locator('tbody tr').count(), 50);
    await page.waitForFunction(() => Number.isFinite(window.perfPageMs));
    paged.push(await page.evaluate(() => window.perfPageMs));
    if (searchLabel === '搜索原料') assert.ok(await page.evaluate(() => window.perfTable === document.querySelector('table')), 'Paging preserves the mounted table');
    const code = 'P' + String(rows - 1).padStart(5, '0'), input = page.getByRole('textbox', { name: searchLabel, exact: true });
    await measureFilter(page, input, code, 'tbody tr', 1);
    assert.equal(await page.locator('tbody tr').count(), 1); assert.ok((await page.locator('tbody').innerText()).includes(code));
    filtered.push(await page.evaluate(() => window.perfFilterMs));
  }
  async function measureFilter(page, input, value, selector, count) {
    await input.evaluate(element => element.setAttribute('data-perf-trigger', 'filter'));
    await page.evaluate(observeDOMMeasurement, { trigger: '[data-perf-trigger=filter]', event: 'input', selector, count, text: value, property: 'perfFilterMs' });
    await input.fill(value);
    await page.waitForFunction(() => Number.isFinite(window.perfFilterMs));
  }
  await scenario('procurement-large-ledger', 'procurement', async (page, ready, filtered, paged) => ledger(page, ready, filtered, paged, '搜索原料', policy.fixture.procurementRows));
  await scenario('research-large-ledger', 'research', async (page, ready, filtered, paged) => ledger(page, ready, filtered, paged, '搜索产品内编', policy.fixture.researchRows));
  await scenario('sales-large-catalog', 'sales', async (page, ready, filtered) => {
    await page.waitForFunction(() => document.querySelectorAll('[data-cost-option]').length === 100);
    await page.waitForFunction(() => Number.isFinite(window.perfReadyMs));
    ready.push(await page.evaluate(() => window.perfReadyMs));
    assert.ok((await page.getByLabel('台账分页').innerText()).includes('2000 条'));
    await page.getByRole('button',{name:'下一页',exact:true}).click();
    await page.getByRole('button',{name:'P00050 行情优先 4.00 元每千克',exact:true}).waitFor();
    const code = 'P' + String(policy.fixture.salesProducts - 1).padStart(5, '0');
    await measureFilter(page, page.getByRole('searchbox'), code, '[data-cost-option]', 2);
    filtered.push(await page.evaluate(() => window.perfFilterMs));
    await page.getByRole('button', { name: code + ' 行情优先 4.00 元每千克', exact: true }).click();
    assert.equal(await page.evaluate(() => window.perfSelected), code);
  });
  await scenario('airesults-case-library', 'airesults', async (page, ready, filtered) => {
    const total = policy.fixture.airesultsCases;
    await page.waitForFunction(count => document.querySelectorAll('.air-case').length === count, total);
    await page.waitForFunction(() => Number.isFinite(window.perfReadyMs));
    ready.push(await page.evaluate(() => window.perfReadyMs));
    assert.ok((await page.locator('.air-case').first().innerText()).includes('C00000'));
    const code = 'C' + String(total - 1).padStart(5, '0');
    await measureFilter(page, page.getByRole('textbox', { name: '搜索成果', exact: true }), code, '.air-case', 1);
    filtered.push(await page.evaluate(() => window.perfFilterMs));
    assert.equal(await page.locator('.air-case').count(), 1); assert.ok((await page.locator('.air-case').innerText()).includes(code));
  });
  writeFileSync(path.join(directory, 'browser.json'), JSON.stringify({ schema: 1, kind: 'browser', browser: browser.version(), fixture: policy.fixture, metrics, samples, browserPath: 'Browser plugin not available; existing Playwright Chromium harness' }, null, 2) + '\n');
  enforceMetrics(metrics, policy, 'browser.');
  console.log('PASS production-browser performance budgets ' + JSON.stringify(metrics));
} finally { await browser?.close(); await new Promise(resolve => server ? server.httpServer.close(resolve) : resolve()); }
