import { ArrowUp, Square } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { AccessList, type AccessItem, type AccessMark } from "./AccessList";
import { useExitTransition, useMeasuredContent } from "./Interaction";
import { useSheetMode } from "./sheet";
import { toast } from "./Toaster";
import { UserAvatar } from "./UserAvatar";
import { openModal } from "./backStep";

export type AccessNoticeText = { title: string; text: string };

/** 按这次的改动写通知；管理员可以再改。 */
export function noticeFor(items: AccessItem[], marks: Record<string, AccessMark>): AccessNoticeText {
  const names = (kind: AccessMark["kind"]) => items.filter(item => marks[item.id]?.kind === kind);
  const added = names("added").map(item => item.role ? `${item.name}（${item.role}）` : item.name);
  const changed = names("changed").map(item => `${item.name}（${marks[item.id].note ?? `${marks[item.id].from} → ${marks[item.id].to}`}）`);
  const removed = names("removed").map(item => item.name);
  const lines = [
    ...(added.length ? ["新增：" + added.join("、")] : []),
    ...(changed.length ? ["调整：" + changed.join("、")] : []),
    ...(removed.length ? ["取消：" + removed.join("、")] : []),
  ];
  return {
    title: "你的工作台权限有更新",
    text: (lines.length ? ["管理员调整了你在 AI小组 的权限。", ...lines] : ["管理员更新了你在 AI小组 的权限设置。"]).join("\n") + "\n全部权限可在「我的账号」查看。",
  };
}

/** 「AI 修改」点开后原位变成的输入框：空着直接发就是按标题改正文，写了要求就按要求改。 */
function AiAsk({ busy, disabled, onSend, onStop, onClose }: { busy: boolean; disabled: boolean; onSend: (ask: string) => Promise<boolean>; onStop: () => void; onClose: () => void }) {
  const phone = useSheetMode();
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!phone) input.current?.focus(); }, [phone]);
  const send = async () => { if (!busy && !disabled && await onSend(text.trim())) setText(""); };
  return <div className="access-ai-ask" data-busy={busy || undefined}>
    <span className={"workbench-ai-orb" + (busy ? " is-busy" : "")} aria-hidden="true" />
    <input ref={input} aria-label="让 AI 怎么改通知" placeholder={busy ? "正在改…" : "按标题改正文，也可以写要求"} value={text} readOnly={busy} maxLength={500}
      onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") { event.preventDefault(); void send(); }
        if (event.key === "Escape" && !text && !busy) { event.preventDefault(); event.stopPropagation(); onClose(); }
      }} />
    {busy ? <button type="button" className="round-action primary-button composer__submit" aria-label="停止修改" onClick={onStop}><Square size={16} strokeWidth={1.75} fill="currentColor" aria-hidden="true" /></button>
      : <button type="button" className="round-action primary-button composer__submit" aria-label="让 AI 修改" disabled={disabled} onClick={() => void send()}><ArrowUp size={18} strokeWidth={2} aria-hidden="true" /></button>}
  </div>;
}

/** 弹窗离屏幕上下边的最小距离，和通知展开到编辑、AI 修改时最多变长多少。 */
const EDGE = 24;
const NOTICE_ROOM = 300;

type Target = { id: string; display_name: string; avatar_id?: number | null; wecom_userid?: string | null };

export function AccessConfirmDialog({ user, department, items, marks, selfBound, onTest, onRevise, onCancel, onConfirm }: {
  user: Target; department: string; items: AccessItem[]; marks: Record<string, AccessMark>;
  /** 当前管理员自己绑定了企业微信，才能「发给我试试」。 */
  selfBound: boolean;
  /** 只发给当前管理员自己。 */
  onTest: (notice: AccessNoticeText) => Promise<void>;
  /** 以标题为准改写，要求可以为空；只返回改完的样子。 */
  onRevise: (notice: AccessNoticeText, ask: string, signal: AbortSignal) => Promise<AccessNoticeText>;
  onCancel: () => void;
  /** 返回 true 时关闭弹窗；失败时留在弹窗里。 */
  onConfirm: (notice: AccessNoticeText | null) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const exit = useExitTransition(onCancel);
  const [saving, setSaving] = useState(false);
  const [notify, setNotify] = useState(false);
  const [notice, setNotice] = useState(() => noticeFor(items, marks));
  const [draft, setDraft] = useState<AccessNoticeText | null>(null);
  const [asking, setAsking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [aiError, setAiError] = useState("");
  const [testing, setTesting] = useState(false);
  const stopper = useRef<AbortController | null>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const { contentRef, height } = useMeasuredContent();
  const bound = Boolean(user.wecom_userid);
  const editing = draft !== null;
  const draftChanged = editing && (draft.title !== notice.title || draft.text !== notice.text);
  const count = (kind: AccessMark["kind"]) => Object.values(marks).filter(mark => mark.kind === kind).length;
  const busy = saving || thinking;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    openModal(element);
    // 打开时居中；下面不够展开通知就往上让，但不高过背后的设置窗口。顶部定好后不再动，展开时权限格子才不会跳。
    const closedHeight = element.offsetHeight;
    const place = () => {
      const behind = element.parentElement?.closest("dialog")?.getBoundingClientRect().top ?? 0;
      const top = Math.min((window.innerHeight - closedHeight) / 2, window.innerHeight - EDGE - closedHeight - NOTICE_ROOM);
      element.style.setProperty("--access-confirm-top", `${Math.round(Math.max(EDGE, behind, top))}px`);
    };
    // 手机弹出键盘也会触发 resize，正在输入时不挪位置。
    const onResize = () => { if (!element.contains(document.activeElement) || !document.activeElement?.matches("input:not([type=checkbox]), textarea")) place(); };
    place();
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("resize", onResize); element.close(); stopper.current?.abort(); };
  }, []);
  useEffect(() => { if (editing) titleInput.current?.focus({ preventScroll: true }); }, [editing]);

  const close = () => { if (!saving) { stopper.current?.abort(); exit.close(); } };
  const stopEditing = () => { stopper.current?.abort(); setDraft(null); setAsking(false); setAiError(""); };
  const revise = async (ask: string) => {
    if (!draft) return false;
    const stop = new AbortController(); stopper.current = stop;
    setThinking(true); setAiError("");
    try {
      const next = await onRevise(draft, ask, stop.signal);
      setDraft(next);
      return true;
    } catch (error) {
      if (!stop.signal.aborted) setAiError(error instanceof Error ? error.message : "AI 修改失败，请重试");
      return false;
    } finally { setThinking(false); }
  };
  const tryOnMe = async () => {
    if (testing) return;
    if (!selfBound) { toast("你的账号没有绑定企业微信，不能试发", { tone: "error" }); return; }
    setTesting(true);
    try { await onTest(notice); toast("已发给你自己，请在企业微信里查看"); }
    catch (error) { toast(error instanceof Error ? error.message : "试发失败", { tone: "error" }); }
    finally { setTesting(false); }
  };
  const confirm = async () => {
    if (saving || (notify && editing)) return;
    setSaving(true);
    const done = await onConfirm(notify && bound ? notice : null).catch(() => false);
    setSaving(false);
    if (done) exit.close();
  };

  return <dialog ref={dialog} className="access-confirm" data-closing={exit.closing || undefined} inert={exit.closing} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (asking && !thinking) return; close(); }}
    onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    <header className="access-confirm__person">
      <UserAvatar user={user} className="admin-user-mark access-confirm__avatar" />
      <div><h2 id={titleId}><span className="sr-only">确认权限：</span>{user.display_name}</h2><p>{department}</p></div>
    </header>
    <div className="access-confirm__body">
      <div className="access-confirm__heading"><h3>功能权限</h3><span className="access-confirm__counts">新增 <b>{count("added")}</b>、调整 <b>{count("changed")}</b>、取消 <b>{count("removed")}</b></span></div>
      <AccessList items={items} marks={marks} className="access-confirm__grid" />
      <div className="settings-group-collapse access-notice__collapse" data-open={notify && bound} style={{ height: notify && bound ? height : 0 }} aria-hidden={!(notify && bound)} inert={!(notify && bound)}>
        <div ref={contentRef}>
          <section className="access-notice" aria-label="企业微信通知内容" data-editing={editing || undefined}>
            <div className="access-notice__head">
              <span className="access-notice__label">通知内容</span>
              <span className="access-notice__ops">{editing
                ? <><button type="button" className="secondary-button" disabled={thinking} onClick={stopEditing}>取消</button>
                  <button type="button" className="primary-button" disabled={!draftChanged || thinking || !draft.title.trim() || !draft.text.trim()} onClick={() => { setNotice({ title: draft.title.trim(), text: draft.text.trim() }); stopEditing(); }}>保存内容</button></>
                : <><button type="button" className="secondary-button" disabled={saving} onClick={() => setDraft(notice)}>编辑</button>
                  <button type="button" className="secondary-button" disabled={saving || testing} data-tooltip="只发给你自己，看看效果" onClick={() => void tryOnMe()}>{testing ? "正在发送…" : "发给我试试"}</button></>}
              </span>
            </div>
            {editing ? <div className="access-notice__edit">
              <input ref={titleInput} aria-label="通知标题" value={draft.title} maxLength={128} readOnly={thinking} onChange={event => setDraft({ ...draft, title: event.target.value })} />
              <textarea aria-label="通知正文" rows={5} value={draft.text} maxLength={512} readOnly={thinking} onChange={event => setDraft({ ...draft, text: event.target.value })} />
              <div className="access-notice__ai">{asking
                ? <AiAsk busy={thinking} disabled={!draft.title.trim() || !draft.text.trim()} onSend={revise} onStop={() => stopper.current?.abort()} onClose={() => { setAsking(false); setAiError(""); }} />
                : <button type="button" className="secondary-button access-notice__ai-open" onClick={() => setAsking(true)}><span className="workbench-ai-orb access-notice__orb" aria-hidden="true" />AI 修改</button>}
                {aiError && <small className="access-notice__note" role="status">{aiError}</small>}
              </div>
            </div> : <div className="access-notice__preview"><strong>{notice.title}</strong><p>{notice.text}</p></div>}
          </section>
        </div>
      </div>
    </div>
    <footer className="access-confirm__footer">
      <label className="access-confirm__notify" data-disabled={!bound || undefined}>
        <input type="checkbox" checked={notify && bound} disabled={!bound || busy} onChange={event => { setNotify(event.target.checked); if (!event.target.checked) stopEditing(); }} />
        <span>发送企业微信通知{!bound && <small>未绑定企业微信，不能发送</small>}</span>
      </label>
      <div className="admin-form-actions">
        <button type="button" className="secondary-button" disabled={saving} onClick={close}>返回</button>
        <button type="button" className="primary-button" disabled={busy || (notify && editing)} onClick={() => void confirm()}>{saving ? "正在保存…" : "确定"}</button>
      </div>
    </footer>
  </dialog>;
}
