import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

/** 手机宽度：下拉菜单、抽屉在此宽度下改为底部面板。与 CSS 的 767px 断点一致。 */
export const SHEET_QUERY = "(max-width: 767px)";

export function useSheetMode() {
  const [sheet, setSheet] = useState(() => typeof matchMedia !== "undefined" && matchMedia(SHEET_QUERY).matches);
  useEffect(() => {
    const media = matchMedia(SHEET_QUERY);
    const update = () => setSheet(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return sheet;
}

/**
 * 底部面板下拉关闭：挂在面板顶部拖拽区。拖动越过面板高度 1/3 或快速下滑即关闭，否则回弹。
 * 拖动位移写在 `translate` 上，与进退场用的 `transform` 分开，关闭动画从手指松开的位置接着走。
 */
export function useSheetDrag(panel: () => HTMLElement | null, onClose: () => void) {
  const state = useRef<{ start: number; last: number; time: number; speed: number; id: number } | null>(null);
  const release = (event: PointerEvent<HTMLElement>, cancelled = false) => {
    const drag = state.current;
    const element = panel();
    if (!drag || drag.id !== event.pointerId || !element) return;
    state.current = null;
    const distance = Math.max(0, event.clientY - drag.start);
    element.style.transition = "";
    if (!cancelled && (distance > element.offsetHeight / 3 || (drag.speed > 0.6 && distance > 8))) {
      onClose();
      // 关闭被拦下（如有未保存内容）时回到原位；已关闭的面板清掉位移，下次打开从头开始。
      setTimeout(() => { element.style.translate = ""; }, 400);
    } else element.style.translate = "";
  };
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      const element = panel();
      if (event.button !== 0 || !element || (event.target as Element).closest("button,a,input,textarea,select,[role=button]")) return;
      state.current = { start: event.clientY, last: event.clientY, time: event.timeStamp, speed: 0, id: event.pointerId };
      event.currentTarget.setPointerCapture(event.pointerId);
      element.style.transition = "none";
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const drag = state.current;
      const element = panel();
      if (!drag || drag.id !== event.pointerId || !element) return;
      const elapsed = event.timeStamp - drag.time;
      if (elapsed > 0) drag.speed = (event.clientY - drag.last) / elapsed;
      drag.last = event.clientY;
      drag.time = event.timeStamp;
      const distance = Math.max(0, event.clientY - drag.start);
      element.style.translate = distance ? `0 ${distance}px` : "";
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => release(event),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => release(event, true),
  };
}

/**
 * 键盘高度：企业微信 iOS 内置浏览器不支持 interactive-widget，键盘弹出时布局视口不变。
 * 用 visualViewport 算出被键盘挡住的高度写进 --keyboard-inset，手机布局据此把输入框留在键盘上方。
 * Android Chrome 已按 resizes-content 缩小布局视口，此时算出为 0，不会重复扣减。
 */
export function useKeyboardInset() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !matchMedia("(pointer: coarse)").matches) return;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const inset = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
        root.style.setProperty("--keyboard-inset", `${inset}px`);
        root.toggleAttribute("data-keyboard", inset > 80);
      });
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      root.style.removeProperty("--keyboard-inset");
      root.removeAttribute("data-keyboard");
    };
  }, []);
}

/**
 * 触屏长按：按住 450ms 不动即触发（Android 同时会发 contextmenu，一并接住），
 * 触发后吞掉随之而来的 click，避免长按完又打开了这一行。
 */
export function useLongPress(onLongPress: (element: HTMLElement) => void) {
  const state = useRef<{ timer: number; x: number; y: number; fired: boolean }>({ timer: 0, x: 0, y: 0, fired: false });
  const fire = (element: HTMLElement) => {
    clearTimeout(state.current.timer);
    state.current.fired = true;
    navigator.vibrate?.(10);
    onLongPress(element);
  };
  const cancel = () => clearTimeout(state.current.timer);
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      // 鼠标右键也会触发 contextmenu 打开菜单；下一次鼠标按下时清掉标记，免得吞掉正常点击。
      if (event.pointerType === "mouse") { state.current.fired = false; return; }
      const element = event.currentTarget;
      state.current = { timer: window.setTimeout(() => fire(element), 450), x: event.clientX, y: event.clientY, fired: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (Math.hypot(event.clientX - state.current.x, event.clientY - state.current.y) > 8) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      if (!state.current.fired) fire(event.currentTarget);
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!state.current.fired) return;
      state.current.fired = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}

/** 手机导航抽屉向左滑关闭：横向位移大于纵向才接管，越过 1/3 宽度或快速左滑即关闭。 */
export function useSwipeClose(enabled: boolean, onClose: () => void) {
  const drag = useRef<{ id: number; x: number; y: number; t: number; dx: number; active: boolean } | null>(null);
  if (!enabled) return {};
  const reset = (element: HTMLElement) => { element.style.transition = ""; element.style.translate = ""; drag.current = null; };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse") return;
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp, dx: 0, active: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const state = drag.current;
      if (!state || state.id !== event.pointerId) return;
      const dx = event.clientX - state.x, dy = event.clientY - state.y;
      if (!state.active) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag.current = null; return; }
        if (dx > -10 || Math.abs(dx) < Math.abs(dy)) return;
        state.active = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.style.transition = "none";
      }
      state.dx = Math.min(0, dx);
      event.currentTarget.style.translate = `${state.dx}px 0`;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const state = drag.current, element = event.currentTarget;
      if (!state?.active) { drag.current = null; return; }
      const speed = -state.dx / Math.max(1, event.timeStamp - state.t);
      if (-state.dx > element.offsetWidth / 3 || speed > 0.6) {
        element.style.transition = "";
        onClose();
        window.setTimeout(() => reset(element), 260);
      } else reset(element);
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => reset(event.currentTarget),
  };
}
