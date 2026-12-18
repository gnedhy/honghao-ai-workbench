import { Check } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AVATAR_COUNT, avatarUrl } from "./UserAvatar";
import "./AvatarPicker.css";

const AVATARS = Array.from({ length: AVATAR_COUNT }, (_, index) => index + 1);

/** 从 100 个预设头像里选一个，点选即调用 onPick 保存；保存失败时 onPick 抛出带说明的错误。 */
export function AvatarPicker({ current, onPick }: { current: number | null | undefined; onPick: (id: number) => Promise<void> }) {
  const [saving, setSaving] = useState<number | null>(null);
  const [error, setError] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const focusable = current ?? 1;
  // 打开时让当前头像出现在可见区域里，只滚动网格自身，不带动外层弹窗。
  useEffect(() => {
    const box = grid.current, checked = box?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (box && checked) box.scrollTop = Math.max(0, checked.offsetTop - (box.clientHeight - checked.offsetHeight) / 2);
  }, []);

  const pick = async (id: number) => {
    if (saving !== null || id === current) return;
    setSaving(id);
    setError("");
    try { await onPick(id); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "头像没有保存，请重试。"); }
    finally { setSaving(null); }
  };

  // 方向键在网格里移动焦点，按列数换行。
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(grid.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const columns = Math.max(1, Math.round(grid.current!.clientWidth / (buttons[0].offsetWidth || 1)));
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -index, End: buttons.length - 1 - index }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    buttons[Math.min(buttons.length - 1, Math.max(0, index + step))].focus();
  };

  return <div className="avatar-picker">
    <div ref={grid} className="avatar-picker__grid" role="radiogroup" aria-label="选择头像" aria-busy={saving !== null} onKeyDown={move}>
      {AVATARS.map(id => <button key={id} type="button" role="radio" className="avatar-picker__option" aria-checked={id === current} aria-label={`头像 ${id}`}
        tabIndex={id === focusable ? 0 : -1} data-saving={saving === id || undefined} disabled={saving !== null && saving !== id} onClick={() => void pick(id)}>
        <img src={avatarUrl(id)} alt="" loading="lazy" decoding="async" />
        {id === current && <span className="avatar-picker__mark" aria-hidden="true"><Check size={14} strokeWidth={1.75} /></span>}
      </button>)}
    </div>
    {error && <p className="login-error" role="alert">{error}</p>}
  </div>;
}
