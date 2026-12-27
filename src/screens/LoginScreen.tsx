import { ArrowRight, CircleAlert, Eye, EyeOff, MessageCircle, UserRound } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { fetchWecomLogin } from "../api";
import "../components/DirectoryControls.css";

const wecomErrors: Record<string, string> = {
  wecom_not_member: "你的企业微信账号不在本应用的可见范围内，请联系管理员。",
  wecom_disabled: "你的账号已停用，请联系管理员。",
  wecom_needs_binding: "系统里已有你的账号，但还没有和企业微信关联，请联系管理员绑定后再进入。",
  wecom_state: "登录已过期，请回到企业微信工作台重新打开。",
  wecom_failed: "暂时连不上企业微信，请稍后重新打开。",
};
import { BootScreen, finishBoot } from "../components/BootScreen";
import { BrandMark } from "../components/BrandMark";
import type { RuntimeEnvironment } from "../types";

const NewPasswordForm = lazy(() => import("./NewPasswordForm"));
const ForgotPassword = lazy(() => import("./NewPasswordForm").then(module => ({ default: module.ForgotPassword })));
const loginFailed = "用户名或密码不正确，或账号已停用。";

type LoginScreenProps = {
  environment: RuntimeEnvironment | null;
  notice?: string;
  /** 登录成功返回 null，失败返回状态码和说明。 */
  onLogin: (username: string, password: string, newPassword?: string) => Promise<{ status?: number; message: string } | null>;
};

export function LoginScreen({ environment, notice, onLogin }: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [renewing, setRenewing] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [misses, setMisses] = useState(0);
  const inWecom = /wxwork/i.test(navigator.userAgent);
  const [wecomError] = useState(() => wecomErrors[new URLSearchParams(window.location.search).get("login_error") ?? ""] ?? "");
  const [wecomEnabled, setWecomEnabled] = useState<boolean>();
  // 在企业微信里打开且没有报错时直接走免登录；登录后回到原来要去的页面。
  const automatic = inWecom && !wecomError && !notice;
  const redirecting = wecomEnabled && automatic;
  // 还不知道能否免登录时先不显示登录表单，免得一闪而过
  const waiting = automatic && wecomEnabled !== false;
  useEffect(() => {
    const controller = new AbortController();
    void fetchWecomLogin(controller.signal).then(config => setWecomEnabled(config.enabled)).catch(() => { if (!controller.signal.aborted) setWecomEnabled(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => { if (!waiting) finishBoot(); }, [waiting]);
  useEffect(() => {
    if (redirecting) window.location.replace("/api/auth/wecom/start?next=" + encodeURIComponent(window.location.pathname + window.location.search + window.location.hash));
  }, [redirecting]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (environment === null || !username.trim() || !password || submitting) return;
    setSubmitting(true);
    setError("");
    const failure = await onLogin(username.trim(), password);
    setSubmitting(false);
    if (failure?.status === 428) setRenewing(true);
    else if (failure) {
      if (failure.status === 401) setMisses(count => count + 1);
      setError(failure.status === 403 || failure.status === 429 ? failure.message : loginFailed);
    }
  };

  if (waiting) return <BootScreen />;
  return (
    <main className="login-screen">
      <header className="login-masthead"><strong>AI小组</strong><span>企业智能运营工作台</span></header>
      <section className="login-card" aria-label="登录 AI小组">
        <div className="login-brand"><BrandMark /><h1>{renewing ? "设定新密码" : forgot ? "忘记密码" : "登录 AI小组"}</h1>{environment === "test" && <span className="environment-badge">测试</span>}</div>
        {renewing ? <Suspense fallback={null}><NewPasswordForm current={password} onBack={() => { setPassword(""); setRenewing(false); }}
          onSubmit={async next => { const failure = await onLogin(username.trim(), password, next); return !failure ? "" : failure.status === 422 || failure.status === 429 ? failure.message : "没有保存成功，请返回登录后重试。"; }} /></Suspense> : forgot ? <Suspense fallback={null}><ForgotPassword wecom={Boolean(wecomEnabled)} onBack={() => { setForgot(false); setMisses(0); setError(""); }} /></Suspense> : <>
        {notice && <p className="login-help" role="status">{notice}</p>}
        {wecomError ? <div className="login-wecom" role="alert"><CircleAlert size={18} strokeWidth={1.75} /><p>{wecomError}</p></div> : wecomEnabled && !inWecom && <>
          <div className="login-wecom"><MessageCircle size={18} strokeWidth={1.75} /><strong>员工从企业微信打开</strong><small className="personal-profile__role">无需密码</small></div>
          <p className="login-divider">管理员账号登录</p>
        </>}
        <form onSubmit={submit}>
          <label><span>用户名</span><input name="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} disabled={environment === null} autoFocus /></label>
          <div className="login-password">
            <label htmlFor="login-password">密码</label>
            <div className="login-password__field">
              <input id="login-password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={environment === null} />
              <button type="button" className="icon-button" aria-label="显示密码" aria-pressed={showPassword} disabled={environment === null} onClick={() => setShowPassword(value => !value)}>
                {showPassword ? <EyeOff size={18} strokeWidth={1.75}/> : <Eye size={18} strokeWidth={1.75}/>}
              </button>
            </div>
          </div>
          {environment === null ? <p className="login-error" role="alert">请检查服务启动状态后刷新页面。</p> : error && <p className="login-error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={environment === null || !username.trim() || !password || submitting}><span>{environment === null ? "服务未就绪" : submitting ? "正在登录" : "登录"}</span><ArrowRight size={16} strokeWidth={1.75} /></button>
        </form>
        {misses >= 3 && <p className="login-help" role="status">已输错 {misses} 次，累计 5 次会暂停 15 分钟。{wecomEnabled ? "可以从企业微信重设密码，或联系主管理员。" : "可以联系主管理员。"}</p>}
        <button className="login-forgot__entry" type="button" onClick={() => setForgot(true)}>忘记密码？</button>
        <p className="login-help"><UserRound size={14} strokeWidth={1.75} />账号由管理员分配</p>
        </>}
      </section>
    </main>
  );
}
