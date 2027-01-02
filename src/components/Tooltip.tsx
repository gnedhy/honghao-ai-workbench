import { useEffect, useRef, useState } from "react";

/*
 * 提示框（Tone tooltip）：给图标按钮、帮助图标补一句说明。
 * 用法：在触发元素上写 data-tooltip="说明文字"（仍要有 aria-label 或可见文字，提示框不承担无障碍名称）。
 * 全局只有一个浮层：悬停 500ms 或键盘聚焦后出现；刚关掉 300ms 内移到下一个触发点立即出现。
 * 浮层是 popover="manual"，模态对话框打开时也在最上层。
 */
const OPEN_DELAY = 500;
const WARM_MS = 300;
const GAP = 6;

type Tip = { text: string; x: number; y: number; side: "top" | "bottom" | "right" };

export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [closing, setClosing] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastClosed = useRef(0);

  useEffect(() => {
    const place = (node: HTMLElement): Tip | null => {
      const text = node.dataset.tooltip?.trim();
      if (!text) return null;
      const rect = node.getBoundingClientRect();
      // 收起的侧栏：写在图标右边，不压住上下的图标
      const folded = node.closest(".sidebar.is-folded");
      if (folded) return { text, x: folded.getBoundingClientRect().right + 10, y: rect.top + rect.height / 2, side: "right" };
      const side = rect.top > 48 ? "top" : "bottom";
      return { text, x: rect.left + rect.width / 2, y: side === "top" ? rect.top - GAP : rect.bottom + GAP, side };
    };
    const show = (node: HTMLElement) => {
      window.clearTimeout(timer.current);
      const open = () => { const next = place(node); if (!next) return; trigger.current = node; setClosing(false); setTip(next); };
      if (Date.now() - lastClosed.current < WARM_MS || trigger.current) open();
      else timer.current = window.setTimeout(open, OPEN_DELAY);
    };
    const hide = () => {
      window.clearTimeout(timer.current);
      if (!trigger.current) return;
      trigger.current = null; lastClosed.current = Date.now(); setClosing(true);
      timer.current = window.setTimeout(() => { setTip(null); setClosing(false); }, 110);
    };
    const target = (event: Event) => (event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tooltip]") : null);
    const over = (event: PointerEvent) => { if (event.pointerType === "touch") return; const node = target(event); if (node && node !== trigger.current) show(node); else if (!node) hide(); };
    const focus = (event: FocusEvent) => { if (matchMedia("(hover: none)").matches) return; const node = target(event); if (node && document.documentElement.dataset.inputModality !== "pointer") show(node); };
    const blur = (event: FocusEvent) => { if (target(event) === trigger.current) hide(); };
    // 触屏没有悬停：纯说明图标（data-tooltip-tap）点一下就显示，点别处收起；写 "brief" 的（无文字的开关）点完报一下结果，自己收起。
    const tap = (event: MouseEvent) => {
      const node = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tooltip-tap]") : null;
      if (!node) return;
      window.clearTimeout(timer.current);
      // 等页面更新完再取说明：方向键切换时，点击那一刻说明还是旧的
      timer.current = window.setTimeout(() => {
        const next = place(node); if (!next) return;
        trigger.current = node; setClosing(false); setTip(next);
        if (node.dataset.tooltipTap === "brief") timer.current = window.setTimeout(hide, 1600);
      });
    };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") hide(); };
    document.addEventListener("pointerover", over);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", blur);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", key);
    document.addEventListener("click", tap);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", blur);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", key);
      document.removeEventListener("click", tap);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  useEffect(() => {
    const node = host.current;
    if (!node || typeof node.showPopover !== "function") return;
    if (!tip) { if (node.matches(":popover-open")) node.hidePopover(); return; }
    if (node.matches(":popover-open")) node.hidePopover();
    node.showPopover();
    // 贴着视口边缘时往里收。
    const width = node.offsetWidth;
    const left = Math.min(Math.max(8, tip.side === "right" ? tip.x : tip.x - width / 2), window.innerWidth - width - 8);
    node.style.left = `${left}px`;
  }, [tip]);

  return <div ref={host} className="ui-tooltip" popover="manual" role="tooltip" data-side={tip?.side} data-closing={closing || undefined}
    style={tip ? { top: tip.side === "top" ? undefined : `${tip.y}px`, bottom: tip.side === "top" ? `${window.innerHeight - tip.y}px` : undefined } : undefined}>
    {tip?.text}
  </div>;
}
