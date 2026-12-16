import test from "node:test";
import assert from "node:assert/strict";
import { confirmWorkbenchLeave } from "../src/components/interactionNavigation.ts";

const EVENT = "workbench-before-leave";
function mount() {
  const target = new EventTarget();
  Object.defineProperty(globalThis, "window", { value: target, configurable: true });
  return target;
}

test("导航按顺序等待编辑器确认，确认之前不继续", async () => {
  const target = mount();
  let approve!: (value: boolean) => void;
  let settled = false;
  target.addEventListener(EVENT, event => (event as CustomEvent).detail.waitUntil(new Promise<boolean>(resolve => { approve = resolve; })));
  const result = confirmWorkbenchLeave().then(value => { settled = true; return value; });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(settled, false);
  approve(true);
  assert.equal(await result, true);
});
test("取消与忙碌阻止原导航，不继续第二个工作台", async () => {
  for (const busy of [true, false]) {
    const target = mount();
    target.addEventListener(EVENT, event => busy ? event.preventDefault() : (event as CustomEvent).detail.waitUntil(Promise.resolve(false)));
    let opened = false;
    if (await confirmWorkbenchLeave()) opened = true;
    assert.equal(opened, false);
  }
});
test("同工作台任一编辑器拒绝均不能离开", async () => {
  const target = mount();
  target.addEventListener(EVENT, event => { (event as CustomEvent).detail.waitUntil(Promise.resolve(true)); (event as CustomEvent).detail.waitUntil(Promise.resolve(false)); });
  assert.equal(await confirmWorkbenchLeave(), false);
  const open = mount();
  open.addEventListener(EVENT, event => (event as CustomEvent).detail.waitUntil(Promise.resolve(true)));
  assert.equal(await confirmWorkbenchLeave(), true);
});
