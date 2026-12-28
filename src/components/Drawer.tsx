import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { ArrowLeft, X } from "lucide-react";
import { LibraryIcon } from './FileIcons';
import { exitTransitionDuration, useExitTransition } from "./Interaction";
import { useSheetDrag, useSheetMode } from "./sheet";
import { openModal } from "./backStep";
import styles from "./WorkbenchSurface.module.css";
import "./DrawerPanel.css";

export function Drawer({ title, label, titleAction, children, onClose, onBack, restoreFocus, backLabel, beforeClose, busy = false, className = "", bodyClassName = "", expandable = false, closeIcon, closeLabel = "关闭详情", panel = false, dock = true, mobileSheet = true, still }: {
  expandable?: boolean; title: string; label?: string; titleAction?: ReactNode; children: ReactNode | ((requestClose: () => void) => ReactNode);
  onClose: () => void; onBack?: () => void; restoreFocus?: () => HTMLElement | null; backLabel?: string; beforeClose?: () => boolean | Promise<boolean>; busy?: boolean;
  className?: string; bodyClassName?: string; closeLabel?: string; closeIcon?: string;
  /** 会话侧栏样式（灰底、紧凑标题、副标题在下）；工作台内的抽屉保持原样。 */
  panel?: boolean;
  /** 侧栏模式下，false 让侧栏覆盖主内容，不占应用网格宽度。 */
  dock?: boolean;
  /** 手机宽度下以底部面板呈现（默认）。全屏预览、自带布局的编辑器传 false。 */
  mobileSheet?: boolean;
  /** 同一个位置换内容（如详情切到编辑）：enter 打开时不滑入，both 关闭时也直接换走。 */
  still?: "enter" | "both";
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  const restore = useRef(restoreFocus);
  restore.current = restoreFocus;
  const checking = useRef(false);
  const appear = useRef(still); // 只看打开那一刻
  const exitAction = useRef(onClose);
  // 宽屏时侧栏与「会话详情」一样停靠在右侧、与内容并排，不遮挡会话；窄屏仍以遮罩方式覆盖。
  const [docked] = useState(() => panel && dock && window.matchMedia("(min-width: 1180px)").matches);
  const sheet = useSheetMode() && mobileSheet && !expandable && !docked;
  const { closing, close: finishClose } = useExitTransition(() => exitAction.current(), sheet ? "--motion-sheet-exit" : "--motion-exit");
  useLayoutEffect(() => {
    const previous = previousFocus.current;
    const element = dialog.current;
    const shell = docked ? document.querySelector<HTMLElement>(".app-shell") : null;
    if (docked) {
      element?.show();
      if (shell) { shell.dataset.sidePanels = String(Number(shell.dataset.sidePanels ?? 0) + 1); shell.classList.add("has-side-panel"); }
    } else if (element && appear.current) {
      element.dataset.still = "";
      openModal(element);
      // 先按不带过渡算一次样式，再放开，之后关闭和拖动照常有动画。
      void getComputedStyle(element).transform; void getComputedStyle(element, "::backdrop").opacity;
      delete element.dataset.still;
    } else if (element) openModal(element);
    return () => {
      element?.close();
      if (shell) {
        const left = Number(shell.dataset.sidePanels ?? 1) - 1;
        if (left > 0) shell.dataset.sidePanels = String(left);
        else { delete shell.dataset.sidePanels; shell.classList.remove("has-side-panel"); }
      }
      const target = restore.current?.();
      (target?.isConnected ? target : previous?.isConnected ? previous : null)?.focus({ preventScroll: true });
    };
  }, [docked]);
  const close = async (action = onClose) => {
    if (busy || checking.current || closing) return;
    checking.current = true;
    try { if (!beforeClose || await beforeClose()) { if (expandable && document.fullscreenElement === dialog.current?.firstElementChild) await document.exitFullscreen(); if (still === "both") action(); else { exitAction.current = action; finishClose(); } } }
    finally { checking.current = false; }
  };
  const drag = useSheetDrag(() => dialog.current, () => void close());
  const [expanded, setExpanded] = useState(false);
  const resizing = useRef<DOMRect | null>(null);
  const growing = useRef<Animation | null>(null);
  const resize = (next: boolean) => { resizing.current = dialog.current?.getBoundingClientRect() ?? null; setExpanded(next); };
  // 窗口与铺满页面之间平滑过渡；键盘操作和减弱动态效果时直接切换
  useLayoutEffect(() => {
    const element = dialog.current, from = resizing.current;
    resizing.current = null;
    const duration = exitTransitionDuration("--motion-surface");
    if (!element || !from || document.documentElement.dataset.inputModality === "keyboard" || !duration) return;
    const to = element.getBoundingClientRect();
    if (Math.abs(to.width - from.width) + Math.abs(to.height - from.height) < 1) return;
    const size = (rect: DOMRect) => ({ width: `${rect.width}px`, height: `${rect.height}px`, maxWidth: "100%", maxHeight: "100dvh" });
    growing.current = element.animate([size(from), size(to)], { duration, easing: getComputedStyle(element).getPropertyValue("--ease-dialog").trim() });
  }, [expanded]);
  const toggleFullscreen = async () => {
    // The Fullscreen API accepts the modal's content but rejects the dialog element.
    const surface = dialog.current!.firstElementChild as HTMLElement;
    if (expanded) {
      if (document.fullscreenElement === surface) await document.exitFullscreen();
      else resize(false);
    } else {
      surface.onfullscreenchange = () => { if (document.fullscreenElement !== surface) resize(false); };
      // 先铺满页面再尝试系统全屏：有的内嵌浏览器收到请求后既不成功也不报错
      flushSync(() => resize(true));
      try { await growing.current?.finished; await surface.requestFullscreen(); } catch { /* 系统全屏不可用时保持铺满页面 */ }
    }
  };
  const heading = <div>{label && <span>{label}</span>}<div className={styles.drawerTitle}><h2>{title}</h2>{expandable && <button type="button" className="icon-button preview-expand" aria-label={expanded ? "退出全屏" : "全屏预览"} data-tooltip={expanded ? "退出全屏" : "全屏预览"} aria-pressed={expanded} onClick={toggleFullscreen}><LibraryIcon name={expanded?'minimize':'maximize'} size={16}/></button>}{titleAction}</div></div>;
  const content = <>
    {sheet && <div className={styles.sheetGrip} {...drag}><span aria-hidden="true"/></div>}
    <header inert={closing} className={styles.drawerHeader} {...(sheet ? drag : {})}>{backLabel ? <div className={styles.drawerHeadingWithBack}><button className="icon-button" type="button" data-step-back aria-label={backLabel} data-tooltip={backLabel} disabled={busy || closing} onClick={() => void close(onBack)}><ArrowLeft size={18}/></button>{heading}</div> : heading}<button autoFocus className="icon-button" type="button" aria-label={closeLabel} data-tooltip={closeLabel} disabled={busy || closing} onClick={() => void close()}>{closeIcon ? <LibraryIcon name={closeIcon} size={18}/> : <X size={18}/>}</button></header>
    <div inert={closing} className={`${styles.drawerBody} ${bodyClassName}`}>{typeof children === "function" ? children(() => void close()) : children}</div>
  </>;
  const view = <dialog ref={dialog} className={`${styles.drawer} ${styles.drawerDialog} ${panel ? "drawer-panel" : ""} ${docked ? "drawer-panel--docked" : ""} ${className} ${closing ? styles.closing : ""}`} data-sheet={sheet || undefined} aria-label={title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (expanded) void toggleFullscreen(); else void close(); }}
    onKeyDown={docked ? event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); void close(); } } : undefined}
    onMouseDown={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) void close();
    }}>
    {expandable ? <div>{content}</div> : content}
  </dialog>;
  // 停靠的侧栏不进顶层，挂到 body 下，免得被带模糊或变换的祖先（如输入框）当成定位容器。
  return docked ? createPortal(view, document.body) : view;
}
