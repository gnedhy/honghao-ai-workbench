export interface PreloadIdleDocument {
  querySelector(selectors: string): unknown;
  querySelectorAll(selectors: string): ArrayLike<{ matches(selector: string): boolean }>;
  getAnimations(): ReadonlyArray<{ playState: string; effect?: { getComputedTiming(): { endTime?: unknown } } | null }>;
}

// 弹窗、浮层仍打开，或有非无限时长的过渡/动画正在运行时，图表等大模块同步求值会吞掉过渡中间帧。
export const replyPreloadBlocked = (doc: PreloadIdleDocument = document): boolean => {
  if (doc.querySelector('dialog[open]')) return true;
  for (const item of Array.from(doc.querySelectorAll('[popover]'))) {
    if (item.matches(':popover-open')) return true;
  }
  return doc.getAnimations().some(animation => {
    if (animation.playState !== 'running' && animation.playState !== 'pending') return false;
    const end = animation.effect?.getComputedTiming().endTime;
    return typeof end === 'number' && Number.isFinite(end);
  });
};

export interface PreloadIdleDeps {
  isBlocked: () => boolean;
  requestIdle: (cb: () => void) => () => void;
  setTimer: (cb: () => void, ms: number) => () => void;
}

// 等到界面不繁忙且浏览器进入空闲回调后再执行一次；繁忙期间短间隔重试，返回取消函数。
export const whenUiIdle = (task: () => void, deps: PreloadIdleDeps): (() => void) => {
  let cancelled = false;
  let cancelPending: (() => void) | null = null;
  const attempt = () => {
    if (cancelled) return;
    if (deps.isBlocked()) {
      cancelPending = deps.setTimer(attempt, 250);
      return;
    }
    cancelPending = deps.requestIdle(() => {
      if (cancelled) return;
      if (deps.isBlocked()) { attempt(); return; }
      task();
    });
  };
  attempt();
  return () => { cancelled = true; cancelPending?.(); };
};
