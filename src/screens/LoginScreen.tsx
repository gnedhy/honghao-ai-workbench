import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { fetchWecomLogin } from "../api";
import { BootScreen, finishBoot } from "../components/BootScreen";
import { BrandPair } from "../components/BrandPair";
import { BrickScene } from "../components/BrickScene";
import { PasswordField, TextField } from "../components/PasswordField";
import type { RuntimeEnvironment } from "../types";
import "./login.css";

const NewPasswordForm = lazy(() => import("./NewPasswordForm"));
const ForgotPassword = lazy(() => import("./NewPasswordForm").then(module => ({ default: module.ForgotPassword })));

const studs = {
  light: new URL("../../design-system/assets/brand/dazi-studs-light.webp", import.meta.url).href,
  dark: new URL("../../design-system/assets/brand/dazi-studs-dark.webp", import.meta.url).href,
};
/** 登录前几页共用的画面：角上是标志，左边是内容，右边积木立在凸点底板上。busy 时上面那块先提着 */
function LoginFrame({ label, page, test, busy, children }: { label: string; page: string; test: boolean; busy?: boolean; children: ReactNode }) {
  return <main className="login" aria-label={label} data-page={page}><div className="login__sheet">
    <BrickScene lifted={busy}>{(["light", "dark"] as const).map(mode => <img key={mode} className="login__studs" data-mode={mode} src={studs[mode]} alt="" />)}</BrickScene>
    <div className="login__logos"><BrandPair />{test && <small>测试</small>}</div>
    <div className="login__body" key={page}>{children}</div>
  </div></main>;
}

/** 从企业微信进不来的几种情况；retry 是再打开一次可能就好的。 */
const wecomErrors: Record<string, { text: string; retry?: boolean } | undefined> = {
  wecom_not_member: { text: "这个企业微信账号还不能用搭子，找管理员加进来就行。" },
  wecom_disabled: { text: "你的账号停用了，找管理员恢复。" },
  wecom_needs_binding: { text: "系统里已经有你的账号，还没和企业微信连上，找管理员绑定一下。" },
  wecom_state: { text: "登录过期了，回到企业微信重新打开。", retry: true },
  wecom_failed: { text: "现在连不上企业微信，过一会儿再打开。", retry: true },
};

type LoginScreenProps = {
  environment: RuntimeEnvironment | null;
  notice?: string;
  /** 登录成功返回 null，失败返回状态码和说明。 */
  onLogin: (username: string, password: string, newPassword?: string) => Promise<{ status?: number; message: string } | null>;
};

export function LoginScreen({ environment, notice, onLogin }: LoginScreenProps) {
  const [page, setPage] = useState<"login" | "forgot" | "renew">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [misses, setMisses] = useState({ name: "", count: 0, at: 0 });
  /** 输错太多次被拦下的用户名；换一个用户名还能试。 */
  const [limited, setLimited] = useState("");
  const inWecom = /wxwork/i.test(navigator.userAgent);
  const [wecomError, setWecomError] = useState(() => wecomErrors[new URLSearchParams(window.location.search).get("login_error") ?? ""]);
  const [wecomEnabled, setWecomEnabled] = useState<boolean>();
  const startWecom = useCallback(() => {
    const here = new URL(window.location.href);
    here.searchParams.delete("login_error");
    const next = here.pathname + here.search + here.hash;
    window.location.replace(inWecom ? "/api/auth/wecom/start?next=" + encodeURIComponent(next) : next);
  }, [inWecom]);
  // 在企业微信里打开且没有报错时直接走免登录；登录后回到原来要去的页面。
  const automatic = inWecom && !new URLSearchParams(window.location.search).has("login_error") && !notice;
  const redirecting = wecomEnabled && automatic;
  // 还不知道能否免登录时先不显示登录表单，免得一闪而过
  const waiting = automatic && wecomEnabled !== false;
  useEffect(() => {
    const controller = new AbortController();
    void fetchWecomLogin(controller.signal).then(config => setWecomEnabled(config.enabled)).catch(() => { if (!controller.signal.aborted) setWecomEnabled(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => { if (!waiting) finishBoot(); }, [waiting]);
  useEffect(() => { if (redirecting) startWecom(); }, [redirecting, startWecom]);

  const down = environment === null, blocked = Boolean(limited) && limited === username.trim();
  // 锁定的说明跟着用户名：换走再换回来，还是要说清为什么点不了
  const bad = blocked ? `输错太多次，15 分钟后再试。${wecomEnabled ? "从企业微信进来不受影响。" : ""}` : error;
  useEffect(() => {
    if (!limited) return;
    const timer = setTimeout(() => setLimited(""), 900000);
    return () => clearTimeout(timer);
  }, [limited]);
  const ready = !down && !blocked && Boolean(username.trim()) && Boolean(password) && !submitting;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setSubmitting(true);
    setError("");
    const failure = await onLogin(username.trim(), password);
    if (!failure) return;
    setSubmitting(false);
    if (failure.status === 428) { setPage("renew"); return; }
    // 次数跟着用户名算；隔了 15 分钟，系统那边也重新数
    const name = username.trim(), now = Date.now(), before = misses.name === name && now - misses.at < 900000 ? misses.count : 0;
    const wrong = failure.status === 401 ? before + 1 : before, full = failure.status === 429 || wrong >= 5;
    setMisses({ name, count: wrong, at: now });
    if (full) setLimited(name);
    setError(full ? "" : failure.status === 403 ? /临时密码/.test(failure.message) ? "临时密码过了 24 小时，用不了了。找管理员再给你一个。" : failure.message
      : failure.status === 401 ? `用户名或密码不对，或者账号停用了${wrong > 2 ? `。已经输错 ${wrong} 次，满 5 次要等 15 分钟` : ""}`
      : "没有登录成功，过一会儿再试");
  };
  const back = () => { setPage("login"); setPassword(""); setError(""); };

  if (waiting) return <BootScreen />;
  const test = environment === "test";
  if (wecomError) return <LoginFrame label="登录搭子" page="wecom" test={test}>
    <h1>暂时进不去</h1><p role="alert">{wecomError.text}</p>
    {wecomError.retry && <button className="login__go" type="button" onClick={startWecom}>重新打开</button>}
    <button className="login__more" type="button" onClick={() => setWecomError(undefined)}>用账号密码登录</button>
  </LoginFrame>;
  if (page !== "login") return <LoginFrame label={page === "renew" ? "设一个新密码" : "忘记密码"} page={page} test={test}><Suspense fallback={null}>
    {page === "forgot" ? <ForgotPassword wecom={Boolean(wecomEnabled)} onBack={back} />
      : <NewPasswordForm current={password} onBack={back} onSubmit={async next => { const failure = await onLogin(username.trim(), password, next); return !failure ? "" : failure.status === 422 || failure.status === 429 ? failure.message : "没有保存成功，返回登录再试一次"; }} />}
  </Suspense></LoginFrame>;
  return <LoginFrame label="登录搭子" page="login" test={test} busy={submitting}>
    <h1>有事，<br />找搭子。</h1>
    {notice && <p className="login__notice" role="status">{notice}</p>}
    {wecomEnabled && !inWecom && <p className="login__tip">员工在企业微信工作台点「搭子」，不用密码。<br />管理员在这里用账号登录。</p>}
    <form onSubmit={submit}>
      <TextField label="用户名" name="username" autoComplete="username" value={username} onChange={value => { setUsername(value); setError(""); }} disabled={down} />
      <PasswordField label="密码" name="password" autoComplete="current-password" value={password} onChange={setPassword} disabled={down} />
      {down ? <p className="login__bad" role="alert">服务还没准备好，过一会儿刷新试试</p> : bad && <p className="login__bad" role="alert">{bad}</p>}
      <button className="login__go" type="submit" disabled={!ready}>{submitting ? "正在登录" : "登录"}</button>
      <div className="login__foot"><span>账号由管理员分配</span><button type="button" onClick={() => setPage("forgot")}>忘记密码</button></div>
    </form>
  </LoginFrame>;
}
