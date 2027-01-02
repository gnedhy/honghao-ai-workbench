import {useEffect, useLayoutEffect, useRef} from "react";
import {confirmWorkbenchLeave} from "./interactionNavigation";

/**
 * 手机左滑（浏览器后退）逐级返回。整个系统是同一个网页，浏览器自己不知道换过页，
 * 所以每换一页、每开一层弹窗，就在浏览器的历史里占一格；后退一格时，先关最上面一层，没有弹窗再回上一页。
 * 格子只用来数数，去哪一页由这里的 pages 决定；多了少了由 settle 补齐。
 */
type Step = {key: unknown; back: () => void; alive?: () => boolean; leaving?: boolean};
export type Page = {key: string};

let steps: Step[] = [];
let pages: Page[] = []; // 走过的页面，最近的在最后
let ahead: Page[] = []; // 退回来以后，电脑上还能「前进」到的页面
let now: Page | null = null;
let owner = "";
let show: ((page: Page) => void) | null = null;
let usable: (page: Page) => boolean = () => true;
let landing = false; // 正在按后退或前进换页，换过去不算新的一页
let turning = false; // 正在问要不要放弃没保存的内容
let touched = false; // 打开后自动跳转的不算一页，点过才开始记
let at = Number(window.history.state?.at) || 0;
let going: ReturnType<typeof setTimeout> | null = null;
let trim: ReturnType<typeof setTimeout> | undefined;
let queued = false;
let popping = false; // 后退那一刻不能再动历史：iPhone 左滑会盖着旧页面的截图，这时又记一格，要等 3 秒才撤

const wanted = () => (show ? pages.length : 0) + steps.filter(step => !step.leaving).length;
const mark = () => ({at, owner, pages});

function settle() {
  queued = false;
  steps = steps.filter(step => !step.alive || step.alive());
  // 正在回上一页时先不动历史：换完页格子正好对上；这时又弹出确认框才需要给它占一格
  if (going || popping || turning && !steps.some(step => !step.leaving)) return;
  while (at < wanted()) { at++; window.history.pushState(mark(), ""); }
  clearTimeout(trim);
  // 多出来的格子等一下再收：关一层接着开另一层时不用来回折腾
  if (at > wanted()) trim = setTimeout(() => {
    const extra = at - wanted();
    if (going || extra <= 0) { sync(); return; }
    going = setTimeout(() => { going = null; }, 1000);
    window.history.go(-extra);
  }, 300);
}
function sync() { if (!queued) { queued = true; queueMicrotask(settle); } }

function add(step: Step) {
  steps.forEach(row => { row.leaving = false; });
  steps = [...steps.filter(row => row.key !== step.key), step];
  sync();
}
function drop(key: unknown) { steps = steps.filter(step => step.key !== key); sync(); }

function visit(page: Page) { landing = true; show!(page); setTimeout(() => { landing = false; }, 300); }

async function turn(back: boolean) {
  const from = back ? pages : ahead;
  while (from.length && (!usable(from.at(-1)!) || from.at(-1)!.key === now?.key)) from.pop();
  if (!show || !from.length || turning) return;
  turning = true;
  try {
    if (!await confirmWorkbenchLeave() || !show) return;
    const page = from.pop();
    if (!page) return;
    if (now) (back ? ahead : pages).push(now);
    visit(page);
  } finally { turning = false; sync(); }
}

function back() {
  steps = steps.filter(step => !step.alive || step.alive());
  const top = steps.filter(step => !step.leaving).at(-1);
  if (!top) { void turn(true); return; }
  top.leaving = true;
  top.back();
  // 还开着，说明没让关（正在保存），或者只是退回了弹窗里的上一级
  setTimeout(() => { top.leaving = false; sync(); }, 500);
}

window.addEventListener("popstate", event => {
  popping = true;
  setTimeout(() => { popping = false; sync(); }, 0);
  const to = Number(event.state?.at) || 0, backward = to < at;
  at = to;
  if (going) { clearTimeout(going); going = null; }
  else if (backward) back();
  else void turn(false);
  sync();
});
const touch = () => { touched = true; };
window.addEventListener("pointerdown", touch, {capture: true, once: true});
window.addEventListener("keydown", touch, {capture: true, once: true});

// 连着按 Esc，浏览器会不问页面、直接关掉弹窗，页面还以为它开着。所以不让浏览器关，由这里告诉最上面那层。
window.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector('[popover="auto"]:popover-open')) return;
  const top = steps.map(step => step.key).filter((key): key is HTMLDialogElement => key instanceof HTMLDialogElement && key.open && key.isConnected).at(-1);
  if (!top) return;
  event.preventDefault();
  top.dispatchEvent(new Event("cancel", {cancelable: true}));
});

/** 打开模态弹窗，代替 showModal：左滑时等同按 Esc；叠在另一层上、带「返回」的抽屉（data-step-back）等同点返回。 */
export function openModal(element: HTMLDialogElement) {
  element.showModal();
  add({key: element, alive: () => element.open && element.isConnected, back: () => {
    const inner = [...element.querySelectorAll<HTMLButtonElement>("[data-step-back]")].filter(button => button.closest("dialog") === element).at(-1);
    if (inner) inner.click();
    else element.dispatchEvent(new Event("cancel", {cancelable: true}));
  }});
  element.addEventListener("close", sync, {once: true});
}

/** 不是弹窗的一层（侧栏、底部菜单、列表里点开的一项）：active 时左滑执行 onBack。 */
export function useBackStep(active: boolean, onBack: () => void) {
  const latest = useRef(onBack), key = useRef({});
  useLayoutEffect(() => { latest.current = onBack; });
  useEffect(() => {
    if (!active) return;
    const id = key.current;
    add({key: id, back: () => latest.current()});
    return () => drop(id);
  }, [active]);
}

/**
 * 主界面用：page.key 变了就是换了一页。open 回到某一页，can 判断那一页还在不在（会话删了、模块关了就跳过）。
 * same 为真时，key 变了也还算同一页（新聊天发出第一句后变成会话）。
 */
export function useBackPages<P extends Page>(user: string, ready: boolean, page: P, same: (from: P) => boolean, open: (page: P) => void, can: (page: P) => boolean) {
  const latest = useRef({open, can});
  useLayoutEffect(() => { latest.current = {open, can}; });
  useEffect(() => {
    if (owner !== user) {
      const saved = window.history.state;
      // 刷新以后接着用原来的记录
      pages = !owner && saved?.owner === user && Array.isArray(saved.pages) ? saved.pages : [];
      ahead = []; now = null; owner = user;
    }
    show = row => latest.current.open(row as P);
    usable = row => latest.current.can(row as P);
    sync();
    return () => { show = null; sync(); };
  }, [user]);
  useEffect(() => {
    if (!ready) return;
    if (now && now.key !== page.key) {
      if (landing) landing = false;
      else if (touched && !same(now as P)) { pages.push(now); ahead = []; }
    }
    now = page;
    sync();
  });
}
