export function pollVisible(refresh: () => void, interval: number, signal: AbortSignal) {
  refresh();
  const timer = window.setInterval(refresh, interval);
  document.addEventListener("visibilitychange", refresh, {signal});
  signal.addEventListener("abort", () => clearInterval(timer), {once: true});
}
