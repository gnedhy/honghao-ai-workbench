import assert from "node:assert/strict";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { chromium } from "playwright";

// Run: node scripts/check-client-ids.mjs. All business requests are intercepted.
const entry = process.cwd().replaceAll("\\", "/") + "/client-id-check.tsx";
const server = await createServer({ configFile: false, plugins: [react(), {
  name: "client-id-check",
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (req.url.split("?")[0] !== "/client-id-check") return next();
      res.setHeader("Content-Type", "text/html");
      res.end(await server.transformIndexHtml("/client-id-check", '<html><head><title>Client ID check</title></head><body><div id="root"></div><script type="module" src="/client-id-check.tsx"></script></body></html>'));
    });
  },
  resolveId(id) { if (id === "/client-id-check.tsx") return entry; },
  load(id) {
    if (id !== entry) return;
    return `import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {Composer} from '/src/components/Composer';
import {useMessageDraft} from '/src/chat/useMessageDraft';
import '/src/styles.css';
window.submissions=[];
function DraftComposer(){
  const draft=useMessageDraft('id-check',{conversationId:null,projectId:null,mode:'chat'},async (value,stored)=>{
    window.submissions.push({message:value.content,key:value.key});
    if(window.submissions.length===1)throw new Error('synthetic lost acknowledgement');
    stored('accepted-conversation');
  },()=>false);
  return h(Composer,{projects:[],projectSaving:false,compact:true,mode:'聊天',value:draft.value,onChange:draft.setValue,onSubmit:()=>draft.submit(()=>{}),busy:draft.busy});
}
createRoot(document.getElementById('root')).render(h(DraftComposer));`;
  },
}], server: { watch: null, host: "127.0.0.1", port: 0, hmr:false, allowedHosts: ["workbench.test"] } });
await server.listen();
await server.warmupRequest('/client-id-check.tsx');
await server.waitForRequestsIdle();
const port = server.httpServer.address().port;
const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP workbench.test 127.0.0.1", "--no-proxy-server"] });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
try {
  for (const host of ["workbench.test", "127.0.0.1"]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { throw new Error("Unexpected business request " + route.request().url()); });
    const url = `http://${host}:${port}/client-id-check`;
    await page.goto(url);
    assert.equal(await page.evaluate(() => isSecureContext), host === "127.0.0.1");
    assert.equal(await page.evaluate(() => typeof crypto.randomUUID), host === "127.0.0.1" ? "function" : "undefined");
    await page.locator("textarea").fill("重试同一条消息");
    const send = page.getByRole("button", { name: "发送消息", exact: true });
    await send.click();
    await send.click();
    assert.equal(await page.locator("textarea").inputValue(), "");
    await page.locator("textarea").fill("下一条消息");
    await send.click();
    const submissions = await page.evaluate(() => window.submissions);
    assert.deepEqual(submissions.map(row => row.message), ["重试同一条消息", "重试同一条消息", "下一条消息"]);
    submissions.forEach(row => assert.match(row.key, uuid));
    assert.equal(submissions[0].key, submissions[1].key);
    assert.notEqual(submissions[1].key, submissions[2].key);
    assert.deepEqual(errors, []);
    console.log(`PASS ${host}: submission retry IDs`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
