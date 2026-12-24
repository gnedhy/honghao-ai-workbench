import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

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
  for (const file of ['/src/main.tsx', '/src/workbenches/AiresultsWorkbench.tsx', '/src/workbenches/airesultsSubmit.tsx']) await server.warmupRequest(file);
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
    const send = async (path, data) => { const r = await context.request.post(new URL(path, api).href, { data }); assert.equal(r.status(), 200, await r.text()); return r.json(); };
    const get = async path => { const r = await context.request.get(new URL(path, api).href); assert.equal(r.status(), 200, await r.text()); return r.json(); };
    assert.equal((await get('/api/health')).environment, 'test');
    const user = await send('/api/login', { username, password: process.env.AIR_TEST_PASSWORD });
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

  // 侧栏里 AI成果共享 的页面按钮在「工作台」一行下面的分组里。
  const sidebarPage = (page, label) => page.getByRole('group', { name: 'AI成果共享', exact: true }).getByRole('button', { name: label, exact: true });
  const menu = (page, label) => page.locator('details').filter({ has: page.locator(`summary[aria-label="${label}"]`) });
  async function choose(page, label, option) {
    await menu(page, label).locator('summary').click();
    await menu(page, label).getByRole('button', { name: option, exact: true }).click();
    assert.ok((await menu(page, label).locator('summary').innerText()).includes(option));
  }
  const attach = (page, label, name) => page.locator('.air-field').filter({ hasText: label }).locator('input[type=file]').setInputFiles({ name, mimeType: 'image/png', buffer: png });

  await run('member-lands-on-form-saves-draft-and-submits', 'air-member', async ({ page, get, user, writes }) => {
    assert.equal(user.scope_levels.airesults, 2);
    const state = await get(base + '/state');
    assert.equal(state.period.stage, 'collecting');
    // 从提报链接进来：直接是空白申报表。
    await page.getByRole('heading', { name: 'AI成果申报表', exact: true }).waitFor();
    assert.equal(await sidebarPage(page, '我的提报').getAttribute('aria-current'), 'page');
    const name = page.getByRole('textbox', { name: '成果名称' });
    assert.equal(await name.inputValue(), '');
    assert.deepEqual((await get(base + '/submissions/mine')).current, []);

    await name.fill(fields.name);
    const kind = page.getByRole('checkbox', { name: new RegExp('^' + state.kinds.skill) });
    await kind.press('Space'); assert.ok(await kind.isChecked());
    await page.getByRole('textbox', { name: /成果解决了什么工作问题/ }).fill(fields.problem);
    await page.getByRole('textbox', { name: /成果如何使用/ }).fill(fields.usage);
    for (const effect of [state.effects[1], state.effects[0]]) {
      const box = page.getByRole('checkbox', { name: effect, exact: true });
      await box.press('Space'); assert.ok(await box.isChecked());
    }
    await choose(page, '成果目前的复用范围是什么？', state.reuse_scopes.department);
    await attach(page, '请提供成果文件', '领料单流程.png');
    await attach(page, '请提供成果佐证材料', '运行截图.png');
    await page.getByRole('button', { name: '移除 领料单流程.png', exact: true }).waitFor();
    await page.getByRole('button', { name: '移除 运行截图.png', exact: true }).waitFor();
    assert.deepEqual(writes, [], '填写和选文件不写入，存草稿时才保存');

    // 存草稿：回到「我的提报」，这一项是草稿，文字和两类附件都已保存。
    await page.getByRole('button', { name: '存草稿', exact: true }).click();
    const current = page.getByRole('region', { name: /^本期提报/ });
    const row = current.getByRole('button', { name: new RegExp(fields.name) });
    await row.waitFor();
    assert.ok((await row.innerText()).includes('草稿') && (await row.innerText()).includes('填好了，还没提交'));
    const [draft] = (await get(base + '/submissions/mine')).current;
    assert.deepEqual([draft.status, draft.code, draft.name, draft.kinds, draft.problem, draft.usage, draft.effect, draft.reuse_scope, draft.missing],
      ['draft', null, fields.name, ['skill'], fields.problem, fields.usage, `${state.effects[0]}、${state.effects[1]}`, 'department', []]);
    assert.deepEqual(draft.attachments.map(item => [item.role, item.filename, item.image]).sort(), [['file', '领料单流程.png', true], ['proof', '运行截图.png', true]]);

    // 从草稿继续填写，再提交。
    await row.click();
    await page.getByRole('dialog').getByRole('button', { name: '继续填写', exact: true }).click();
    await page.getByRole('heading', { name: '继续填写', exact: true }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: '成果名称' }).inputValue(), fields.name);
    await page.getByRole('button', { name: '提交', exact: true }).click();
    const code = state.period.id + '-001';
    const banner = page.getByRole('status').filter({ hasText: `已提交「${fields.name}」` });
    await banner.waitFor();
    assert.ok((await banner.innerText()).includes(code));
    const submittedRow = current.getByRole('button', { name: new RegExp(fields.name) });
    await submittedRow.waitFor();
    assert.ok((await submittedRow.innerText()).includes('已提交') && (await submittedRow.innerText()).includes(code));
    const mine = (await get(base + '/submissions/mine')).current;
    assert.deepEqual(mine.map(item => [item.id, item.status, item.code, item.attachments.length]), [[draft.id, 'submitted', code, 2]]);
    assert.equal(writes.filter(item => item === 'POST /submissions').length, 1, '草稿和提交是同一项提报');
  });

  await run('manage-page-only-in-reviewer-sidebar', 'air-member', async ({ page, user }) => {
    assert.equal(user.scope_levels.airesults, 2);
    await sidebarPage(page, '我的提报').waitFor();
    await sidebarPage(page, '案例库').waitFor();
    assert.equal(await sidebarPage(page, '提报管理').count(), 0);
    assert.equal(await sidebarPage(page, '成果评审').count(), 0);
    // 换成评审人再进一次：多出「提报管理」。
    const login = await page.context().request.post(new URL('/api/login', api).href, { data: { username: 'air-reviewer', password: process.env.AIR_TEST_PASSWORD } });
    assert.equal(login.status(), 200); assert.equal((await login.json()).scope_levels.airesults, 3);
    await page.reload();
    await sidebarPage(page, '我的提报').waitFor();
    await sidebarPage(page, '提报管理').waitFor();
    // 成果评审：还在征集时说明什么时候可以开始。
    await sidebarPage(page, '成果评审').click();
    await page.getByText('现在没有要评审的期次', { exact: true }).waitFor();
  });

  await run('cases-link-lands-on-case-library', 'air-member', async ({ page, writes }) => {
    // 企业微信应用菜单「AI案例库」：直接落在案例库。
    await sidebarPage(page, '案例库').waitFor();
    assert.equal(await sidebarPage(page, '案例库').getAttribute('aria-current'), 'page');
    assert.equal(await page.getByRole('heading', { name: 'AI成果申报表', exact: true }).count(), 0);
    assert.deepEqual(writes, []);
  }, 'ai-results-cases');

  await run('reviewer-opens-submission-from-manage', 'air-reviewer', async ({ page, writes }) => {
    // 提报管理点一行：打开和「我的提报」同一个预览侧栏，内容、附件都能看，但不能改别人的提报。
    await sidebarPage(page, '提报管理').click();
    const row = page.locator('.air-mgr-page tbody tr').filter({ hasText: fields.name });
    await row.click();
    const drawer = page.getByRole('dialog', { name: fields.name, exact: true });
    await drawer.getByText(fields.problem, { exact: true }).waitFor();
    for (const text of [fields.usage, '凌四', '领料单流程.png', '运行截图.png']) assert.ok((await drawer.innerText()).includes(text), text);
    for (const name of ['修改', '撤回提报']) assert.equal(await drawer.getByRole('button', { name, exact: true }).count(), 0, name);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${output}/manage-drawer.png` });
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    // 键盘：焦点回到这一行，回车再次打开。
    assert.ok(await row.evaluate(node => node === document.activeElement));
    await page.keyboard.press('Enter');
    await drawer.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${output}/manage-drawer-390.png` });
    assert.deepEqual(writes, []);
  });

  await run('reviewer-sees-notice-settings', 'air-reviewer', async ({ page, get, writes }) => {
    // 提报二维码只管链接和下载；企业微信通知在期次设置里，四条各有状态、查看/编辑和测试发送。
    await sidebarPage(page, '提报管理').click();
    await page.getByRole('button', { name: '提报二维码', exact: true }).click();
    const qr = page.getByRole('dialog', { name: '提报二维码', exact: true });
    await qr.getByRole('button', { name: '下载二维码', exact: true }).waitFor();
    assert.equal(await qr.getByRole('button', { name: /发到企业微信/ }).count(), 0);
    await qr.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('button', { name: '期次设置', exact: true }).click();
    const drawer = page.locator('.air-psettings');
    const rows = drawer.locator('.air-notice');
    await rows.first().waitFor();
    assert.deepEqual(await rows.locator('.air-notice__main strong').allTextContents(), ['开启征集通知', '提报提醒', '截止前补充提醒', '结果发布通知']);
    assert.equal(await rows.getByRole('button', { name: '测试', exact: true }).count(), 4);
    // 评审人只能查看内容；预览里的 {期次} 换成了实际期次。
    const period = (await get(base + '/state')).period;
    const nudge = rows.nth(1);
    await nudge.getByRole('button', { name: '查看', exact: true }).click();
    assert.ok(await nudge.getByRole('textbox').first().getAttribute('readonly') !== null);
    assert.match(await nudge.locator('.air-notice__preview strong').textContent(), new RegExp(`${Number(period.id.slice(5))} 月期`));
    // 立即发送在抽屉上再开一层；隔离环境没配企业微信，发不了；Esc 只关这一层。
    await nudge.getByRole('button', { name: '立即发送', exact: true }).click();
    const layer = page.getByRole('dialog', { name: '立即发送提报提醒', exact: true });
    await layer.getByText('企业微信还没有配置，暂时不能发送。').waitFor();
    assert.equal((await get(base + `/periods/${period.id}/recipients`)).can_send, false);
    assert.ok(await layer.getByRole('button', { name: '发给全员', exact: true }).isDisabled());
    await page.keyboard.press('Escape');
    await layer.waitFor({ state: 'detached' });
    assert.ok(await drawer.isVisible());
    // 测试先选试发给谁；没配企业微信时发不了。
    await rows.nth(2).getByRole('button', { name: '测试', exact: true }).click();
    const tester = page.getByRole('dialog', { name: '测试「截止前补充提醒」', exact: true });
    await tester.getByText('企业微信还没有配置，暂时不能测试。').waitFor();
    await tester.getByRole('textbox', { name: '搜索收件人' }).waitFor();
    assert.ok(await tester.getByRole('button', { name: '发送测试', exact: true }).isDisabled());
    await page.keyboard.press('Escape');
    await tester.waitFor({ state: 'detached' });
    assert.deepEqual(writes, []);
  });

  await run('settings-lists-only-running-workbenches', 'test-admin', async ({ page }) => {
    // 已暂停的工作台关闭时不在设置里列出，AI成果共享照常可开关。
    await page.locator('.air-root').first().waitFor();
    await page.locator('.profile-trigger').click();
    await page.getByRole('menuitem', { name: /系统设置/ }).click();
    const settings = page.getByRole('dialog', { name: '系统设置', exact: true });
    await settings.getByRole('button', { name: '常规设置', exact: true }).click();
    const group = settings.locator('section.settings-group').filter({ has: page.getByRole('button', { name: '工作台', exact: true }) }).first();
    await group.getByRole('button', { name: '工作台', exact: true }).click();
    await group.getByRole('switch', { name: 'AI成果共享启用' }).waitFor();
    for (const name of ['总经办工作台', '采购工作台', '研发工作台', '销售工作台']) assert.equal(await group.getByText(name, { exact: true }).count(), 0, name);
    assert.equal(await group.locator('.module-setting-row').count(), 2);
    assert.equal(await group.locator('.module-setting-row').filter({ hasText: 'AI成果共享' }).count(), 1);
    assert.equal(await group.locator('.module-setting-row').filter({ hasText: '工作管理' }).count(), 1);
  });

  writeFileSync('.scratch/airesults-ui/browser-results.json', JSON.stringify(evidence, null, 2));
  process.stdout.write(JSON.stringify(evidence));
} finally { await browser?.close(); await server.close(); }
