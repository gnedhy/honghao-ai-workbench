import { useCallback, useEffect, useLayoutEffect, useRef, useState, useId, type ReactNode } from "react";
import { Pop } from "./Pop";

export function useFadingScrollbars(container: { current: HTMLElement | null }) {
  useEffect(() => {
    const body = container.current;
    if (!body) return;
    const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
    const reveal = (event: Event) => {
      let element = event.target instanceof HTMLElement ? event.target : null;
      while (element) {
        const style=getComputedStyle(element);
        if (element.scrollHeight > element.clientHeight && /auto|scroll/.test(style.overflowY) || element.scrollWidth > element.clientWidth && /auto|scroll/.test(style.overflowX)) {
          clearTimeout(timers.get(element));
          element.dataset.scrolling = "true";
          const target = element;
          timers.set(target, setTimeout(() => { delete target.dataset.scrolling; timers.delete(target); }, 3000));
          break;
        }
        if (element === body) break;
        element = element.parentElement;
      }
    };
    body.addEventListener("scroll", reveal, true);
    body.addEventListener("wheel", reveal, { capture: true, passive: true });
    return () => {
      body.removeEventListener("scroll", reveal, true);
      body.removeEventListener("wheel", reveal, true);
      timers.forEach((timer, element) => { clearTimeout(timer); delete element.dataset.scrolling; });
    };
  }, [container]);
}

/** 做之前问一句：挨着刚点的按钮，一句标题、一句说明、两个按钮。删除和放弃是红的，其余是黄的。 */
export function DiscardChangesDialog({ at, onCancel, onDiscard, title = "放弃没保存的修改？", description = "离开以后，刚改的不会保留。", cancelLabel = "继续编辑", confirmLabel = "放弃修改", disabled = false, confirmDisabled = false, children, intent = "danger" }: { at?: Element | null; onCancel: () => void; onDiscard: () => void; title?: string; description?: ReactNode; cancelLabel?: string; confirmLabel?: string; disabled?: boolean; confirmDisabled?: boolean; children?: ReactNode; intent?: "danger" | "primary" }) {
  const titleId = useId(), descriptionId = useId();
  const danger = intent === "danger" && /删除|放弃|不要/.test(confirmLabel);
  return <Pop role="alertdialog" labelledBy={titleId} describedBy={description ? descriptionId : undefined} width={300} busy={disabled} at={at} onClose={onCancel} className="pop--sure settings-discard-dialog">
    <h2 id={titleId}>{title}</h2>
    {description && <p id={descriptionId}>{description}</p>}{children}
    <div className="pop__acts"><button autoFocus type="button" disabled={disabled} onClick={onCancel}>{cancelLabel}</button><button type="button" className={danger ? "is-danger" : "is-main"} disabled={disabled || confirmDisabled} onClick={onDiscard}>{confirmLabel}</button></div>
  </Pop>;
}

export function useUnsavedChanges(dirty: boolean, busy: boolean, description: string, eventName?: string, words?: {title: string; confirm: string; cancel: string}) {
  const [pending, setPending] = useState(false);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const request = useCallback(() => {
    if (busy || resolver.current) return Promise.resolve(false);
    if (!dirty) return Promise.resolve(true);
    setPending(true);
    return new Promise<boolean>(resolve => { resolver.current = resolve; });
  }, [busy, dirty]);
  const finish = (value: boolean) => { const resolve = resolver.current; resolver.current = null; setPending(false); resolve?.(value); };
  useEffect(() => () => { resolver.current?.(false); resolver.current = null; }, []);
  useEffect(() => {
    if (!eventName) return;
    const leave = (event: Event) => {
      if (!dirty && !busy) return;
      const waitUntil = (event as CustomEvent<{ waitUntil?: (promise: Promise<boolean>) => void }>).detail?.waitUntil;
      if (waitUntil) waitUntil(request()); else event.preventDefault();
    };
    const unload = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener(eventName, leave);
    window.addEventListener("beforeunload", unload);
    return () => { window.removeEventListener(eventName, leave); window.removeEventListener("beforeunload", unload); };
  }, [dirty, busy, eventName, request]);
  return { request, confirmation: pending && <DiscardChangesDialog title={words?.title} confirmLabel={words?.confirm} cancelLabel={words?.cancel} description={description} disabled={busy} onCancel={() => finish(false)} onDiscard={() => finish(true)}/> };
}

export function useUnloadGuard(dirty: boolean, busy?: {current: boolean}) {
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (dirty || busy?.current) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, busy]);
}

export function useMeasuredContent(active = true) {
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!active || !element) return;
    // Layout height must not include the parent dialog's entrance scale.
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  return { contentRef, height };
}
