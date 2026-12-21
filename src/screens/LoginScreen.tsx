import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchWecomLogin, fetchWecomQr } from "../api";
import "../components/DirectoryControls.css";

const wecomErrors: Record<string, string> = {
  wecom_not_member: "你的企业微信账号不在本应用的可见范围内，请联系管理员。",
  wecom_disabled: "你的账号已停用，请联系管理员。",
  wecom_needs_binding: "系统里已有你的账号，但还没有和企业微信关联，请联系管理员绑定后再进入。",
  wecom_state: "登录已过期，请重新扫码，或回到企业微信重新打开。",
  wecom_failed: "暂时连不上企业微信，请稍后再试。",
};
import { BootScreen, finishBoot } from "../components/BootScreen";
import { BrandMark } from "../components/BrandMark";
import type { RuntimeEnvironment } from "../types";

// 登录后回到原来要去的页面（如提报链接 ?go=ai-results-submit），去掉上次的登录报错。
function nextPath() {
  const search = new URLSearchParams(window.location.search);
  search.delete("login_error");
  const query = search.toString();
  return window.location.pathname + (query ? "?" + query : "") + window.location.hash;
}

// 登录流程的 state 10 分钟失效，提前换一张二维码。
const QR_REFRESH_MS = 9 * 60 * 1000;

// 企业微信官方 Web 登录面板：电脑上扫码，或已登录企业微信桌面端时一键登录；成功后整页跳到登录回调。
function WecomQrPanel() {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [failure, setFailure] = useState<number>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    setState("loading");
    setFailure(undefined);
    const controller = new AbortController();
    let unmount: (() => void) | undefined;
    const timer = window.setTimeout(() => setRound(value => value + 1), QR_REFRESH_MS);
    Promise.all([fetchWecomQr(nextPath(), controller.signal), import("@wecom/jssdk")]).then(([params, ww]) => {
      if (controller.signal.aborted || !host.current) return;
      const panel = ww.createWWLoginPanel({
        el: host.current,
        params: { login_type: ww.WWLoginType.corpApp, ...params, redirect_type: ww.WWLoginRedirectType.top, panel_size: ww.WWLoginPanelSizeType.small },
        onLoginFail: error => { setFailure(error.errCode); setState("failed"); },
      });
      unmount = () => panel.unmount();
      panel.el.addEventListener("load", () => setState(value => value === "loading" ? "ready" : value), { once: true });
    }).catch(() => { if (!controller.signal.aborted) setState("failed"); });
    return () => { controller.abort(); window.clearTimeout(timer); unmount?.(); };
  }, [round]);
  return (
    <section className="login-qr" aria-label="企业微信扫码登录" aria-busy={state === "loading"}>
      <div ref={host} className="login-qr__panel" hidden={state === "failed"} />
      {state === "loading" && <p className="login-qr__status" role="status">正在加载企业微信二维码…</p>}
      {state === "failed" && <p className="login-qr__status" role="alert"><span>二维码没有加载出来{failure !== undefined && <>（错误码 <span className="num">{failure}</span>）</>}。<br /><a href={"/api/auth/wecom/start?qr=1&next=" + encodeURIComponent(nextPath())}>打开企业微信登录页</a></span></p>}
    </section>
  );
}

type LoginScreenProps = {
  environment: RuntimeEnvironment | null;
  notice?: string;
  onLogin: (username: string, password: string) => Promise<boolean>;
};

export function LoginScreen({ environment, notice, onLogin }: LoginScreenProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(false);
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
    if (redirecting) window.location.replace("/api/auth/wecom/start?next=" + encodeURIComponent(nextPath()));
  }, [redirecting]);
  // 普通浏览器里（电脑或手机）直接显示企业微信二维码，扫码后按成员身份登录；账号密码登录收起，留给本地管理员应急。
  const [passwordMode, setPasswordMode] = useState(false);
  const qrLogin = wecomEnabled === true && !inWecom && !passwordMode;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (environment === null || !username.trim() || !password || submitting) return;
    setSubmitting(true);
    setError(false);
    const succeeded = await onLogin(username.trim(), password);
    setSubmitting(false);
    if (!succeeded) setError(true);
  };

  if (waiting) return <BootScreen />;
  return (
    <main className="login-screen">
      <header className="login-masthead"><strong>AI小组</strong><span>企业智能运营工作台</span></header>
      <section className="login-card" aria-label="登录 AI小组">
        <div className="login-brand"><BrandMark /><h1>登录 AI小组</h1>{environment === "test" && <span className="environment-badge">测试</span>}</div>
        {notice && <p className="login-help" role="status">{notice}</p>}
        {wecomError && <p className="login-wecom" role="alert">{wecomError}</p>}
        {qrLogin ? <WecomQrPanel /> : <form onSubmit={submit}>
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
          {environment === null ? <p className="login-error" role="alert">请检查服务启动状态后刷新页面。</p> : error && <p className="login-error" role="alert">用户名或密码不正确，或账号已停用。</p>}
          <button className="primary-button" type="submit" disabled={environment === null || !username.trim() || !password || submitting}><span>{environment === null ? "服务未就绪" : submitting ? "正在登录" : "登录"}</span><ArrowRight size={16} strokeWidth={1.75} /></button>
        </form>}
        {wecomEnabled && !inWecom
          ? <p className="login-help"><button type="button" className="login-switch" onClick={() => setPasswordMode(value => !value)}>{passwordMode ? "返回企业微信扫码登录" : "管理员账号密码登录"}</button></p>
          : <p className="login-help">账号由管理员分配</p>}
      </section>
    </main>
  );
}
