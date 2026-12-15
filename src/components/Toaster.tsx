import { useEffect, useRef, useSyncExternalStore } from "react";
import { CircleAlert, CircleCheck, Info } from "lucide-react";

/*
 * 轻提示（Tone toaster）：操作结果的短暂确认，几秒后自动消失。
 * 就地报错仍写在字段或卡片旁；需要用户处理的问题不用轻提示。
 * 容器是 popover="manual"，每次有新提示都重新置顶，模态对话框打开时也显示在最上层。
 */
export type ToastTone = "success" | "error" | "info";
export type ToastAction = { label: string; onClick: () => void };
type ToastItem = { id: number; message: string; tone: ToastTone; action?: ToastAction; duration: number; closing: boolean };

const EXIT_MS = 120;
const MAX_VISIBLE = 3;
let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => { items = [...items]; listeners.forEach(listener => listener()); };

export function toast(message: string, options: { tone?: ToastTone; action?: ToastAction; duration?: number } = {}) {
  const id = nextId++;
  items.push({ id, message, tone: options.tone ?? "success", action: options.action, duration: options.duration ?? (options.action ? 5000 : 3000), closing: false });
  const overflow = items.filter(item => !item.closing).length - MAX_VISIBLE;
  if (overflow > 0) items.filter(item => !item.closing).slice(0, overflow).forEach(item => dismissToast(item.id));
  emit();
  return id;
}

export function dismissToast(id: number) {
  const item = items.find(entry => entry.id === id);
  if (!item || item.closing) return;
  item.closing = true;
  emit();
  window.setTimeout(() => { items = items.filter(entry => entry.id !== id); emit(); }, EXIT_MS);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => items;

export function Toaster() {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  const host = useRef<HTMLDivElement>(null);
  const newest = list.at(-1)?.id;
  const empty = list.length === 0;
  useEffect(() => {
    const node = host.current;
    if (!node || typeof node.showPopover !== "function") return;
    if (empty) { if (node.matches(":popover-open")) node.hidePopover(); return; }
    // 重新置顶：排在此刻已打开的对话框之上。
    if (node.matches(":popover-open")) node.hidePopover();
    node.showPopover();
  }, [newest, empty]);
  return <div ref={host} className="ui-toaster" popover="manual" aria-live="polite">
    {list.map(item => <ToastCard key={item.id} item={item}/>)}
  </div>;
}

function ToastCard({ item }: { item: ToastItem }) {
  const timer = useRef<number | undefined>(undefined);
  const start = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => dismissToast(item.id), item.duration); };
  useEffect(() => { timer.current = window.setTimeout(() => dismissToast(item.id), item.duration); return () => window.clearTimeout(timer.current); }, [item.id, item.duration]);
  const Icon = item.tone === "error" ? CircleAlert : item.tone === "info" ? Info : CircleCheck;
  return <div className="ui-toast" role={item.tone === "error" ? "alert" : "status"} data-tone={item.tone} data-closing={item.closing || undefined}
    onPointerEnter={() => window.clearTimeout(timer.current)} onPointerLeave={start} onFocus={() => window.clearTimeout(timer.current)} onBlur={start}>
    <Icon size={16} strokeWidth={1.75} aria-hidden="true"/>
    <span>{item.message}</span>
    {item.action && <button type="button" onClick={() => { item.action?.onClick(); dismissToast(item.id); }}>{item.action.label}</button>}
  </div>;
}
