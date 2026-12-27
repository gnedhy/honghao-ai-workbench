import { ArrowRight } from "lucide-react";
import { useState } from "react";

/** 初始密码或重设后的密码第一次登录：设好新密码才进入。 */
export default function NewPasswordForm({ current, onSubmit, onBack }: { current: string; onSubmit: (password: string) => Promise<string>; onBack: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    if (password.length < 12) { setError("新密码至少 12 位。"); return; }
    if (password === current) { setError("新密码不能与当前密码相同。"); return; }
    if (password !== confirm) { setError("两次新密码不一致，请重新核对。"); return; }
    setSubmitting(true);
    setError("");
    const failure = await onSubmit(password);
    setSubmitting(false);
    setError(failure);
  };
  const field = (label: string, value: string, change: (value: string) => void, autoFocus = false) => <label><span>{label}</span>
    <input type="password" autoComplete="new-password" required maxLength={1000} autoFocus={autoFocus} disabled={submitting} value={value} onChange={event => { change(event.target.value); setError(""); }} /></label>;
  return <form onSubmit={submit} aria-label="设定新密码">
    <p className="login-help">当前是初始或重设后的密码，设定新密码后才能进入。至少 12 位。</p>
    {field("新密码", password, setPassword, true)}
    {field("确认新密码", confirm, setConfirm)}
    {error && <p className="login-error" role="alert">{error}</p>}
    <button className="primary-button" type="submit" disabled={submitting || !password || !confirm}><span>{submitting ? "正在保存" : "保存并登录"}</span><ArrowRight size={16} strokeWidth={1.75} /></button>
    <button className="secondary-button" type="button" disabled={submitting} onClick={onBack}>返回登录</button>
  </form>;
}
