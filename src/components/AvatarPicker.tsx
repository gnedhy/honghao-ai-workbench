import { Check, X } from "lucide-react";
import {lessMotion} from '../motion';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { AVATAR_COUNT, avatarUrl } from "./UserAvatar";
import "./AvatarPicker.css";
import { openModal } from "./backStep";

const AVATARS = Array.from({ length: AVATAR_COUNT }, (_, index) => index + 1);

/**
 * 「更换头像」窗口：在 100 个预设头像里挑一个，上方大图预览，按「使用这个头像」才保存。
 * 叠在我的账号上方；手机上从底部弹出。onPick 保存失败时抛出带说明的错误，窗口保持打开。
 */
export function AvatarDialog({ name, current, onPick, onClose }: { name: string; current: number | null | undefined; onPick: (id: number) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  const titleId = useId();
  const [selected, setSelected] = useState(current ?? 1);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState("");
  const changed = selected !== current;

  useEffect(() => {
    const previous = previousFocus.current, element = dialog.current;
    if (element) openModal(element);
    // 打开时让当前头像出现在网格的可见区域里，并把焦点放在它上面。
    const box = grid.current, checked = box?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (box && checked) { box.scrollTop = Math.max(0, checked.offsetTop - (box.clientHeight - checked.offsetHeight) / 2); checked.focus({ preventScroll: true }); }
    return () => { element?.close(); if (previous?.isConnected) previous.focus(); };
  }, []);

  const close = () => {
    if (saving || closing) return;
    if (lessMotion()) return onClose();
    setClosing(true);
    window.setTimeout(onClose, 200);
  };
  const save = async () => {
    if (!changed || saving) return;
    setSaving(true);
    setError("");
    try { await onPick(selected); setSaving(false); onClose(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "头像没有保存，请重试。"); setSaving(false); }
  };

  // 方向键在网格里移动焦点并选中，按列数换行。
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(grid.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const columns = Math.max(1, Math.round(grid.current!.clientWidth / (buttons[0].offsetWidth || 1)));
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -index, End: buttons.length - 1 - index }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = Math.min(buttons.length - 1, Math.max(0, index + step));
    buttons[next].focus();
    setSelected(next + 1);
  };

  return <dialog ref={dialog} className="avatar-dialog" data-closing={closing || undefined} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
    onMouseDown={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }}>
    <header><h2 id={titleId}>更换头像</h2><button className="icon-button" type="button" aria-label="关闭更换头像" disabled={saving} onClick={close}><X size={18} /></button></header>
    <div className="avatar-dialog__preview" aria-live="polite">
      <img src={avatarUrl(selected)} alt={`头像 ${selected}`} decoding="async" />
      <div><strong>{name}</strong><small>{changed ? "新头像预览" : "当前头像"}</small></div>
    </div>
    <div ref={grid} className="avatar-dialog__grid" role="radiogroup" aria-label="选择头像" onKeyDown={move}>
      {AVATARS.map(id => <button key={id} type="button" role="radio" className="avatar-dialog__option" aria-checked={id === selected} aria-label={`头像 ${id}`}
        tabIndex={id === selected ? 0 : -1} disabled={saving} onClick={() => setSelected(id)}>
        <img src={avatarUrl(id)} alt="" loading="lazy" decoding="async" />
        {id === selected && <span className="avatar-dialog__mark" aria-hidden="true"><Check size={14} strokeWidth={1.75} /></span>}
      </button>)}
    </div>
    {error && <p className="login-error" role="alert">{error}</p>}
    <footer className="admin-form-actions">
      <button type="button" className="secondary-button" disabled={saving} onClick={close}>取消</button>
      <button type="button" className="primary-button" disabled={!changed || saving} onClick={() => void save()}>{saving ? "正在保存…" : "使用这个头像"}</button>
    </footer>
  </dialog>;
}
