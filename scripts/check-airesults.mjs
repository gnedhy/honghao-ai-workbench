import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { signIn } from './signed-in.mjs';

// AI成果共享在真实应用里的提报流程。只连 pytest 提供的隔离接口，不走默认端口，也不代理到正式环境。
const api = new URL(process.env.AIR_TEST_API ?? '');
assert.equal(api.hostname, '127.0.0.1');
assert.ok(api.port && api.port !== '8000');
assert.ok(process.env.AIR_TEST_PASSWORD && process.env.AIR_TEST_PNG);
const base = '/api/workbenches/airesults';
const output = '.scratch/airesults-ui/browser';
mkdirSync(output, { recursive: true });
const png = Buffer.from(process.env.AIR_TEST_PNG, 'base64');
const fields = {
  name: '研发领料单生成',
  problem: '原来按 RD 号手工做领料单，每次 40 分钟；现在说一句话，2 分钟生成。',
  usage: '在 AI 助手里给出 RD 号，核对生成的领料单后导出。',
};

const server = await createServer({ configFile: false, logLevel: 'silent', optimizeDeps: { entries: ['index.html'] }, cacheDir: '.scratch/airesults-ui/vite-cache', plugins: [react(), {
  name: 'airesults-isolated-app',
  configureServer(instance) { instance.middlewares.use(async (req, res, next) => {
    const path = req.url.split('?')[0];
    if (req.method === 'GET' && path === '/api/conversations/activity') return next();
    if (path.startsWith('/api/')) { res.statusCode = 503; res.end('Isolated interception required'); return; }
    if (path !== '/air-app') return next();
    res.setHeader('Content-Type', 'text/html');
    res.end(await instance.transformIndexHtml(path, '<html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>'));
  }); },
}], server: { watch: null, host: '127.0.0.1', port: 0, hmr: false, proxy: { '/api/conversations/activity': api.origin } } });

let browser;
const evidence = [];
try {
  await server.listen();
  // 先把应用和申报表编译好，页面等待时间不算在首次编译上。
  for (const file of ['/src/main.tsx', '/src/workbenches/AiresultsWorkbench.tsx', '/src/workbenches/airesultsMine.tsx']) await server.warmupRequest(file);
  await server.waitForRequestsIdle();
  browser = await chromium.launch({ headless: true });
  const origin = server.resolvedUrls.local[0];

  async function run(name, username, check, go = 'ai-results-submit') {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage(); page.setDefaultTimeout(20000);
    const errors = [], network = [], writes = []; let closing = false;
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') network.push(message.text()); });
    page.on('response', response => { if (response.status() >= 400) network.push(`${response.status()} ${new URL(response.url()).pathname}`); });
    const get = async path => { const r = await context.request.get(new URL(path, api).href); assert.equal(r.status(), 200, await r.text()); return r.json(); };
    assert.equal((await get('/api/health')).environment, 'test');
    const user = await signIn(context.request, api, username, process.env.AIR_TEST_PASSWORD);
    await page.route('**/*', async route => {
      try {
        const req = route.request(), url = new URL(req.url());
        assert.equal(url.origin, new URL(origin).origin);
        if (!url.pathname.startsWith('/api/')) return route.continue();
        // 活动流要一直开着，交给开发服务器转发；其余请求原样转到隔离接口。
        if (req.method() === 'GET' && url.pathname === '/api/conversations/activity') return route.continue();
        if (req.method() !== 'GET' && url.pathname.startsWith(base)) writes.push(`${req.method()} ${url.pathname.slice(base.length)}`);
        return route.fulfill({ response: await route.fetch({ url: new URL(url.pathname + url.search, api).href, headers: { ...req.headers(), origin: api.origin } }) });
      } catch (error) { if (!closing) errors.push(error.message); }
    });
    try {
      // 提报链接和二维码用的就是这个参数；企业微信应用菜单的案例库入口用 ai-results-cases。
      await page.goto(origin + 'air-app?go=' + go);
      await check({ page, get, user, writes });
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `${output}/${name}.png`, fullPage: true });
      evidence.push({ name, status: 'passed', writes: writes.length });
    } catch (error) {
      await page.screenshot({ path: `${output}/${name}-failed.png`, fullPage: true }).catch(() => {});
      writeFileSync(`${output}/${name}-failed.txt`, await page.locator('body').innerText().catch(() => ''));
      writeFileSync(`${output}/${name}-failed-diagnostics.json`, JSON.stringify({ errors, network, writes }, null, 2));
      throw error;
    } finally { closing = true; await context.close(); }
  }

  // 模块顶部的页签。
  const tab = (page, label) => page.getByRole('navigation', { name: 'AI成果共享', exact: true }).getByRole('button', { name: label, exact: true });
  const attach = (pane, label, name) => pane.getByLabel(label, { exact: true }).setInputFiles({ name, mimeType: 'image/png', buffer: png });
  const press = (pane, group, label) => pane.getByRole('group', { name: group, exact: true }).getByRole('button', { name: label, exact: true }).click();

  await run('member-lands-on-form-saves-draft-and-submits', 'air-member', async ({ page, get, user, writes }) => {
    assert.equal(user.scope_levels.airesults, 2);
    const state = await get(base + '/state');
    assert.equal(state.period.stage, 'collecting');
    // 从提报链接进来：直接问「你用 AI 解决了什么」，也可以自己填。
    const pane = page.getByRole('dialog', { name: '提报成果', exact: true });
    await pane.getByRole('heading', { name: '你用 AI 解决了什么？', exact: true }).waitFor();
    assert.equal(await tab(page, '我的提报').getAttribute('aria-current'), 'page');
    assert.deepEqual((await get(base + '/submissions/mine')).current, []);
    await pane.getByRole('button', { name: '自己填', exact: true }).click();

    const name = pane.getByRole('textbox', { name: '叫什么', exact: true });
    await name.waitFor();
    assert.equal(await name.inputValue(), '');
    await name.fill(fields.name);
    await pane.getByRole('textbox', { name: '原来怎么做', exact: true }).fill(fields.problem);
    await pane.getByRole('textbox', { name: '现在怎么做', exact: true }).fill(fields.usage);
    await pane.getByRole('textbox', { name: '省了多少', exact: true }).fill('40 分钟 → 2 分钟');
    await press(pane, '类型', '技能');
    for (const effect of [state.effects[1], state.effects[0]]) await press(pane, '好处', effect);
    await press(pane, '谁在用', '部门里同事');
    await attach(pane, '成果文件', '领料单流程.png');
    await attach(pane, '同事在用的截图', '运行截图.png');
    for (const file of ['领料单流程.png', '运行截图.png']) await pane.getByRole('button', { name: `拿掉${file}`, exact: true }).waitFor();

    // 关掉：自动存成草稿，文字和两类附件都已保存。
    await pane.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByText('都填好了', { exact: true }).waitFor();
    const mine = async () => (await get(base + '/submissions/mine')).current;
    for (let i = 0; i < 50 && (await mine())[0]?.attachments.length !== 2; i++) await page.waitForTimeout(100);
    const [draft, ...rest] = await mine();
    assert.deepEqual(rest, []);
    assert.deepEqual([draft.status, draft.code, draft.name, draft.kinds, draft.problem, draft.effect, draft.reuse_scope, draft.missing],
      ['draft', null, fields.name, ['skill'], fields.problem, `${state.effects[0]}、${state.effects[1]}`, 'department', []]);
    assert.ok(draft.usage.startsWith(fields.usage));
    assert.deepEqual(draft.attachments.map(item => [item.role, item.filename, item.image]).sort(), [['file', '领料单流程.png', true], ['proof', '运行截图.png', true]]);

    // 从草稿接着填，再提交。
    await page.getByRole('button', { name: '去提交', exact: true }).click();
    await pane.getByText('都填好了', { exact: true }).waitFor();
    assert.equal(await pane.getByRole('textbox', { name: '叫什么', exact: true }).inputValue(), fields.name);
    await pane.getByRole('button', { name: '提交', exact: true }).click();
    const done = page.getByRole('dialog', { name: '交上了', exact: true });
    await done.getByText(fields.name).waitFor();
    await done.getByRole('button', { name: '好了', exact: true }).click();
    await page.getByRole('button', { name: '看我交的', exact: true }).waitFor();
    const code = state.period.id + '-001';
    assert.deepEqual((await mine()).map(item => [item.id, item.status, item.code, item.attachments.length]), [[draft.id, 'submitted', code, 2]]);
    assert.equal(writes.filter(item => item === 'POST /submissions').length, 1, '草稿和提交是同一项提报');
  });

  await run('manage-page-only-for-reviewers', 'air-member', async ({ page, user }) => {
    assert.equal(user.scope_levels.airesults, 2);
    await tab(page, '我的提报').waitFor();
    await tab(page, '案例库').waitFor();
    assert.equal(await tab(page, '提报管理').count(), 0);
    assert.equal(await tab(page, '成果评审').count(), 0);
    // 换成评审人再进一次：多出「提报管理」和「成果评审」。
    assert.equal((await signIn(page.context().request, api, 'air-reviewer', process.env.AIR_TEST_PASSWORD)).scope_levels.airesults, 3);
    await page.goto(origin + 'air-app?go=ai-results-cases');
    await tab(page, '提报管理').waitFor();
    await tab(page, '成果评审').waitFor();
  });

  await run('cases-link-lands-on-case-library', 'air-member', async ({ page, writes }) => {
    // 企业微信应用菜单「AI案例库」：直接落在案例库。
    await tab(page, '案例库').waitFor();
    assert.equal(await tab(page, '案例库').getAttribute('aria-current'), 'page');
    assert.equal(await page.getByRole('dialog', { name: '提报成果', exact: true }).count(), 0);
    assert.deepEqual(writes, []);
  }, 'ai-results-cases');

  await run('reviewer-opens-submission-from-manage', 'air-reviewer', async ({ page, writes }) => {
    // 提报管理点一行：内容、附件都能看，但不能改别人的提报。
    await tab(page, '提报管理').click();
    const row = page.locator('.aw-items').getByRole('button').filter({ hasText: fields.name });
    await row.click();
    const pane = page.getByRole('dialog', { name: fields.name, exact: true });
    await pane.getByText(fields.problem, { exact: true }).waitFor();
    for (const text of [fields.usage, '凌四', '领料单流程.png', '运行截图.png']) assert.ok((await pane.innerText()).includes(text), text);
    for (const name of ['修改', '更多操作']) assert.equal(await pane.getByRole('button', { name, exact: true }).count(), 0, name);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${output}/manage-item.png` });
    await page.keyboard.press('Escape');
    await pane.waitFor({ state: 'detached' });
    // 键盘：焦点回到这一行，回车再次打开。
    assert.ok(await row.evaluate(node => node === document.activeElement));
    await page.keyboard.press('Enter');
    await pane.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${output}/manage-item-390.png` });
    assert.deepEqual(writes, []);
  }, 'ai-results-cases');

  await run('reviewer-sees-arrangement', 'air-reviewer', async ({ page, writes }) => {
    // 二维码只管链接和下载；时间和企业微信通知都在「这一期的安排」里，评审人只能看。
    await tab(page, '提报管理').click();
    await page.locator('summary[aria-label="更多操作"]').first().click();
    await page.getByRole('button', { name: '提报二维码', exact: true }).click();
    const qr = page.getByRole('dialog', { name: '提报二维码', exact: true });
    await qr.getByRole('button', { name: '下载二维码', exact: true }).waitFor();
    assert.equal(await qr.getByRole('button', { name: /发到企业微信/ }).count(), 0);
    await page.keyboard.press('Escape');
    await qr.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '这一期的安排', exact: true }).click();
    const plan = page.getByRole('dialog', { name: '12 月期的安排', exact: true });
    for (const step of ['开始提报', '提醒补材料', '截止', '评审', '公布结果', '共享会']) await plan.locator('.aw-steps0 b').filter({ hasText: new RegExp(`^${step}$`) }).first().waitFor();
    await plan.getByText('只有管理员能改，这里可以看', { exact: true }).waitFor();
    await plan.locator('.aw-steps0 button').filter({ hasText: '提醒补材料' }).click();
    // 看到的是换好期次的样子，不能改，也没有发送按钮。
    await plan.getByText('大家收到的样子', { exact: true }).waitFor();
    assert.ok((await plan.locator('.aw-letter').innerText()).includes('12 月期'));
    for (const name of ['现在就发', '加一次提醒', '先发给我看看']) assert.equal(await plan.getByRole('button', { name }).count(), 0, name);
    assert.equal(await plan.getByRole('switch').count(), 0);
    await plan.getByRole('button', { name: '好了', exact: true }).click();
    await plan.waitFor({ state: 'detached' });
    assert.deepEqual(writes, []);
  }, 'ai-results-cases');

  await run('settings-lists-only-running-workbenches', 'test-admin', async ({ page }) => {
    // 已暂停的工作台关闭时不在设置里列出，AI成果共享照常可开关。
    await tab(page, '概览').waitFor();
    await page.locator('.profile-trigger').click();
    await page.getByRole('menuitem', { name: /^设置/ }).click();
    const settings = page.getByRole('dialog', { name: '设置', exact: true });
    await settings.getByRole('button', { name: '功能开关', exact: true }).click();
    await settings.getByRole('switch', { name: /AI成果共享/ }).waitFor();
    for (const name of ['总经办工作台', '采购工作台', '研发工作台', '销售工作台']) assert.equal(await settings.getByText(name, { exact: true }).count(), 0, name);
  }, 'ai-results-cases');

  writeFileSync('.scratch/airesults-ui/browser-results.json', JSON.stringify(evidence, null, 2));
  process.stdout.write(JSON.stringify(evidence));
} finally { await browser?.close(); await server.close(); }
