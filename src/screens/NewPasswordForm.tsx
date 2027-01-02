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
    if (password === current) { setError("新密码不能和现在的一样"); return; }
    setSubmitting(true);
    setError("");
    const failure = await onSubmit(password);
    setSubmitting(false);
    setError(failure);
  };
  return <form onSubmit={submit} aria-label="设一个新密码">
    <h1>设一个新密码</h1>
    <p>你用的是初始密码或临时密码，设好新的才能进去。</p>
    <NewPasswordFields password={password} confirm={confirm} onPassword={value => { setPassword(value); setError(""); }} onConfirm={setConfirm} disabled={submitting} />
    {error && <p className="login__bad" role="alert">{error}</p>}
    <button className="login__go" type="submit" disabled={submitting || !newPasswordReady(password, confirm)}>{submitting ? "正在保存" : "保存并进入"}</button>
    <button className="login__more" type="button" disabled={submitting} onClick={onBack}>返回登录</button>
  </form>;
}

/** 忘记密码：本人从企业微信重设，用不了企业微信的找管理员领临时密码。 */
export function ForgotPassword({ wecom, onBack }: { wecom: boolean; onBack: () => void }) {
  return <>
    <h1>忘记密码</h1>
    {wecom && <section><b>能用企业微信</b><p>在企业微信里打开「搭子」，进「我的账号」，点「重设密码」，不用填原来的密码。</p></section>}
    <section><b>{wecom ? "用不了企业微信" : "联系管理员"}</b><p>{wecom ? "联系管理员，" : ""}确认是本人后会给你临时密码，24 小时内有效，登录后要先设新密码。</p></section>
    <button className="login__more" type="button" autoFocus onClick={onBack}>返回登录</button>
  </>;
}
