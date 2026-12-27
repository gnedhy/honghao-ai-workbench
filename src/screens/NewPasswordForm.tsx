import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { NewPasswordFields, newPasswordReady } from "../components/NewPasswordFields";

/** 初始密码或临时密码第一次登录：设好新密码才进入。 */
export default function NewPasswordForm({ current, onSubmit, onBack }: { current: string; onSubmit: (password: string) => Promise<string>; onBack: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || !newPasswordReady(password, confirm)) return;
    if (password === current) { setError("新密码不能与当前密码相同。"); return; }
    setSubmitting(true);
    setError("");
    const failure = await onSubmit(password);
    setSubmitting(false);
    setError(failure);
  };
  return <form onSubmit={submit} aria-label="设定新密码">
    <p className="login-help">你用的是初始或临时密码，设定新密码后才能进入。</p>
    <NewPasswordFields password={password} confirm={confirm} onPassword={value => { setPassword(value); setError(""); }} onConfirm={setConfirm} disabled={submitting} autoFocus />
    {error && <p className="login-error" role="alert">{error}</p>}
    <button className="primary-button" type="submit" disabled={submitting || !newPasswordReady(password, confirm)}><span>{submitting ? "正在保存" : "保存并登录"}</span><ArrowRight size={16} strokeWidth={1.75} /></button>
    <button className="secondary-button" type="button" disabled={submitting} onClick={onBack}>返回登录</button>
  </form>;
}

/** 忘记密码：本人从企业微信重设，用不了企业微信的找主管理员领临时密码。 */
export function ForgotPassword({ wecom, onBack }: { wecom: boolean; onBack: () => void }) {
  return <div className="login-forgot">
    {wecom && <section><h2>有企业微信</h2><p>手机或电脑上都可以：打开 AI小组，进入“我的账号”，点“重设密码”。不需要原密码。</p></section>}
    <section><h2>{wecom ? "用不了企业微信" : "联系主管理员"}</h2><p>{wecom ? "联系主管理员，" : ""}确认是本人后领取临时密码，24 小时内有效，登录后设定新密码。</p></section>
    <button className="secondary-button" type="button" autoFocus onClick={onBack}>返回登录</button>
  </div>;
}
