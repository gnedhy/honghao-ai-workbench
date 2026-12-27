import { useState } from "react";
import { issueTemporaryPassword } from "../api";
import { copyText } from "../copyText";
import type { ManagedUser } from "../types";
import { DiscardChangesDialog } from "./Interaction";
import { toast } from "./Toaster";

/** 主管理员给别人重设密码：确认后就地显示临时密码，离开这个账号就看不到了。 */
export function TemporaryPassword({ user, disabled }: { user: ManagedUser; disabled: boolean }) {
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState("");
  const issue = async () => {
    if (saving) return;
    setSaving(true);
    try { setIssued((await issueTemporaryPassword(user.id)).temporary_password); }
    catch (failure) { toast(failure instanceof Error ? failure.message : "密码重设失败，请重试"); }
    finally { setSaving(false); setAsking(false); }
  };
  const copy = async () => { try { await copyText(issued); toast("临时密码已复制"); } catch { toast("复制失败，请手动选中复制"); } };
  return <>
    <div className="settings-row"><div><strong>重设密码</strong>{issued ? <><p><code className="temporary-password">{issued}</code></p><p role="status">只显示这一次，24 小时内有效。对方登录后须先设定新密码</p></> : <p>忘记密码又用不了企业微信时，确认是本人后再给临时密码</p>}</div>
      {issued ? <button className="secondary-button" type="button" onClick={() => void copy()}>复制</button> : <button className="secondary-button" type="button" aria-label="重设密码" disabled={disabled || saving} onClick={() => setAsking(true)}>重设</button>}</div>
    {asking && <DiscardChangesDialog title={`重设${user.display_name}的密码？`} description="原密码会立即失效，已有的登录都会退出。" cancelLabel="取消" confirmLabel="生成临时密码" disabled={saving} onCancel={() => setAsking(false)} onDiscard={() => void issue()} />}
  </>;
}
