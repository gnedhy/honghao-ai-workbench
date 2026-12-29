import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';

// Standalone browser regression: renders real <SalesBoard> with intercepted board API payloads.
const entry = path.resolve('.scratch/sb-guard/entry.tsx').replaceAll('\\', '/');
mkdirSync('.scratch/sb-guard', { recursive: true });
const entryCode = `
import {createRoot} from 'react-dom/client';
import {SalesBoard} from '/src/chat/salesBoard';
import {summaryText} from '/src/chat/boardData';
import {ReplyMessage} from '/src/chat/replyFiles';
import '/src/chat/ReplyVisual.css';
import '/src/chat/ReplyPanels.css';
fetch('/__fixture__/both').then(r=>r.json()).then(({off,on})=>{
  window.__textOff=summaryText(off);
  window.__textOn=summaryText(on);
  createRoot(document.getElementById('root')).render([
    <ReplyMessage key="a" value={{id:'msg-off'}}><SalesBoard period="month" department=""/></ReplyMessage>,
    <ReplyMessage key="b" value={{id:'msg-on'}}><SalesBoard period="month" department=""/></ReplyMessage>,
  ]);
});
`;
const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  cacheDir: '.scratch/sb-guard/vite-cache',
  plugins: [react(), {
    name: 'sb-guard-entry',
    enforce: 'pre',
    configureServer(instance) {
      instance.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?')[0] === '/sb-guard') {
          res.setHeader('Content-Type', 'text/html');
          res.end(await instance.transformIndexHtml('/sb-guard', `<html><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`));
          return;
        }
        if (req.url?.startsWith('/__fixture__/both')) {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ off: fixtures.off, on: fixtures.on }));
          return;
        }
        next();
      });
    },
    resolveId(id) { if (id === entry || id === '/sb-guard-entry.tsx') return entry; },
    load(id) { if (id === entry) return entryCode; },
  }],
  server: { watch: null, host: '127.0.0.1', port: 0, hmr: false },
});

const baseSummary = {
  period: 'month', title: '12 月', against: '上月同期', scope: '全公司',
  start: '2026-12-01', end: '2026-12-28', base_start: '2026-11-01', base_end: '2026-11-28',
  open: true, as_of: '2026-12-28T16:00:00+00:00', orders: 80, people: 12, total: 4861000,
  base: { total: 4500000, orders: 100, people: 10 },
  departments: [{ name: '销售一部', value: 3000000, base: 2800000 }, { name: '销售二部', value: 1861000, base: 1700000 }],
};
const fixtures = {
  off: { ...baseSummary, compare_allowed: false, compare_reason: '销退关联水位非最新且存在候选扣减' },
  on: { ...baseSummary, compare_allowed: true, compare_reason: '' },
};
const systemChrome = '/opt/honghao-releases/chromium-ea4ad6c/chromium-1243/chrome-linux64/chrome';
const chosenChrome = process.env.SB_GUARD_CHROMIUM || (existsSync(systemChrome) ? systemChrome : undefined);
const launchOpts = { headless: true, ...(chosenChrome ? { executablePath: chosenChrome } : {}) };

const evidence = [];
let browser;
async function scenario(id, fn) {
  const started = performance.now();
  try {
    await fn();
    evidence.push({ id, status: 'passed', ms: Math.round(performance.now() - started) });
  } catch (error) {
    evidence.push({ id, status: 'failed', error: String(error?.message || error) });
    throw error;
  }
}

try {
  await server.listen();
  browser = await chromium.launch(launchOpts);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/api/feedback/answers/*/board?*', async route => {
    const url = new URL(route.request().url());
    const isOff = url.pathname.includes('/msg-off/');
    const part = url.searchParams.get('part') || 'summary';
    if (part === 'summary') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(isOff ? fixtures.off : fixtures.on) });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ items: [{ start: '2026-12-01', end: '2026-12-01', value: 1200000 }] }),
    });
  });
  const page = await context.newPage();
  await page.goto(new URL('/sb-guard', server.resolvedUrls.local[0]).href);
  await page.locator('section.vz-board').nth(1).locator('.vz-figures').waitFor();

  await scenario('sales-board-hides-compare-when-disallowed', async () => {
    const board = page.locator('section.vz-board').nth(0);
    await board.getByText('不与前期比较').first().waitFor();
    const text = await board.innerText();
    assert.ok(text.includes('比较口径说明'), text);
    assert.ok(text.includes('销退关联水位非最新'), text);
    assert.ok(text.includes('前期对比已隐藏'), text);
    assert.ok(!text.includes('下降最多'), text);
    assert.ok(!text.includes('%'), 'disallowed board must not render any percentage in text: ' + text);
    assert.ok(!text.includes('同比') && !text.includes('环比'), text);
    const copied = await page.evaluate(() => window.__textOff);
    assert.ok(!copied.includes('%'), copied);
    assert.ok(!copied.includes('变化'), copied);
    assert.ok(copied.includes('不输出跨期差额与增长率'), copied);
    assert.ok((await board.locator('.vz-track').count()) >= 2, 'department bars must still render');
  });

  await scenario('sales-board-shows-compare-when-allowed', async () => {
    const board = page.locator('section.vz-board').nth(1);
    await board.getByText('比').first().waitFor();
    const text = await board.innerText();
    assert.ok(text.includes('比') && text.includes('下降最多'), text);
    assert.ok(/[+%−-]/.test(text) && text.includes('%'), text);
    const copied = await page.evaluate(() => window.__textOn);
    assert.ok(copied.includes('变化') && copied.includes('%'), copied);
    assert.ok(!copied.includes('不输出跨期差额与增长率'), copied);
  });

  await browser.close();
  browser = null;
  await server.close();
  console.log(JSON.stringify(evidence));
} finally {
  if (browser) await browser.close();
  await server.close().catch(() => {});
}
