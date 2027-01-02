import {createElement, useEffect, useState, type ComponentType, type ReactNode} from "react";
import {toast} from "./Toaster";

/**
 * 打开时才下载的页面：下载好就直接显示，没到之前显示 fallback。
 * 不用 lazy + Suspense：占位一旦出现，React 会把正文压到 300ms 之后才放出来，文件已在手机上也要白等。
 * 下载失败时：有占位的是一整页，和 lazy 一样抛给外层的错误边界；没有占位的是弹窗、菜单这类，提示一句并关上，不连累正在看的页面。
 * preload 可以提前下载。
 */
export function onDemand<P extends object>(load: () => Promise<ComponentType<P>>, fallback: ReactNode | ((props: P) => ReactNode) = null) {
  let ready: ComponentType<P> | undefined;
  const fetchPage = () => load().then(page => { ready = page; });
  function OnDemand(props: P) {
    const [, setArrived] = useState(false);
    const [failure, setFailure] = useState<{error: unknown} | null>(null);
    useEffect(() => {
      if (ready) { setArrived(true); return; }
      let live = true;
      fetchPage().then(() => { if (live) setArrived(true); }, (error: unknown) => { if (!live) return; setFailure({error}); if (fallback === null) toast("没有打开，刷新页面再试", {tone: "error", action: {label: "刷新", onClick: () => location.reload()}}); });
      return () => { live = false; };
    }, []);
    const close = (props as {onClose?: () => void}).onClose, missed = Boolean(failure) && fallback === null;
    useEffect(() => { if (missed) close?.(); }, [missed, close]);
    if (missed) return null;
    if (failure) throw failure.error;
    if (ready) return createElement(ready, props);
    return typeof fallback === "function" ? fallback(props) : fallback;
  }
  return Object.assign(OnDemand, {preload: () => fetchPage().catch(() => {/* 打开时再下载 */})});
}
