import { useState } from "react";
import { copyText } from "../copyText";
import type { ManagedUser } from "../types";
import { DiscardChangesDialog } from "./Interaction";

/** 主管理员给别人重设密码：确认和临时密码都在同一个窗口里，关掉就看不到了。 */
export function TemporaryPassword({ user, disabled, issue }: { user: ManagedUser; disabled: boolean; issue: () => Promise<{ temporary_password: string }> }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const show = (next: boolean) => { setOpen(next); setIssued(""); setCopied(false); setError(""); };
  const confirm = async () => {
    if (saving) return;
    setSaving(true); setError("");
    try { setIssued((await issue()).temporary_password); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "密码重设失败，请重试"); }
    finally { setSaving(false); }
  };
  const copy = async () => {
    setError("");
    try { await copyText(issued); setCopied(true); } catch { setCopied(false); setError("复制失败，请选中密码手动复制"); }
  };
  return <>
    <div className="settings-row"><div><strong>重设密码</strong><p>忘记密码又用不了企业微信时，确认是本人后再给临时密码</p></div>
      <button className="secondary-button" type="button" aria-label="重设密码" disabled={disabled || open} onClick={() => show(true)}>重设</button></div>
    {open && <DiscardChangesDialog title={issued ? `${user.display_name}的临时密码` : `重设${user.display_name}的密码？`}
      description={issued ? "只显示这一次，关掉就看不到了。24 小时内有效，对方登录后须先设定新密码。" : "原密码会立即失效，已有的登录都会退出。"}
      cancelLabel={issued ? "关闭" : "取消"} confirmLabel={issued ? copied ? "已复制" : "复制" : saving ? "正在生成" : "生成临时密码"} intent={issued ? "primary" : "danger"}
      disabled={saving} onCancel={() => show(false)} onDiscard={() => void (issued ? copy() : confirm())}>
      {issued && <code className="temporary-password" role="status">{issued}</code>}
      {error && <span className="login-error temporary-password__error" role="alert">{error}</span>}
    </DiscardChangesDialog>}
  </>;
}
