import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./colorMode";
import { lessMotion } from "./motion";
import { fetchCurrentUser, fetchServiceHealth, login, logout } from "./api";
import { LoginScreen } from "./screens/LoginScreen";
import { BootScreen, finishBoot } from "./components/BootScreen";
import { Toaster } from "./components/Toaster";
import { TooltipLayer } from "./components/Tooltip";
import "@fontsource/commissioner/400.css";
import "@fontsource/commissioner/500.css";
import "@fontsource/commissioner/600.css";
import "@fontsource/schibsted-grotesk/600.css";
import "@fontsource/schibsted-grotesk/700.css";
import "@fontsource/source-code-pro/500.css";
import "./styles.css";
import type { ServiceHealth } from "./api";
import type { CurrentUser } from "./types";

function Root() {
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => { root.dataset.inputModality = "pointer"; };
    const keyboard = (event: KeyboardEvent) => {
      if (["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Enter", " "].includes(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const typing = event.target instanceof HTMLElement && (event.target.matches("input,textarea") || event.target.isContentEditable);
        if (event.key === "Tab" || !typing) root.dataset.inputModality = "keyboard";
      }
    };
    // Safari／企业微信 iOS 点按钮时不给按钮焦点，焦点落回 body。菜单靠「焦点离开就关」收起，
    // 这样按下菜单项那一刻菜单已关、点击被吞（系统设置点了进不去）。按下时主动把焦点给按钮，和 Chrome 一致。
    // 已有焦点的按钮（如菜单自动聚焦的第一项「我的账号」）也要拦默认行为，否则 Safari 会清掉它的焦点。
    const focusPressed = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("button:not(:disabled),summary") : null;
      if (!target || event.button !== 0 || target.closest("[inert]")) return;
      // 可拖卡片的正文按钮要保留默认行为，拦了就拖不起来。
      if (target.matches('[draggable="true"] > button')) return;
      // 搜索条上的「+」要让光标留在搜索框里，见 PageFind。
      if (target.matches('.page-find__lead')) return;
      event.preventDefault();
      if (target !== document.activeElement) target.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keyboard, true);
    window.addEventListener("mousedown", focusPressed, true);
    return () => {
      window.removeEventListener("mousedown", focusPressed, true);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keyboard, true);
      delete root.dataset.inputModality;
    };
  }, []);
  const [user, setUser] = useState<CurrentUser | null>();
  const [loginNotice, setLoginNotice] = useState("");
  const [health, setHealth] = useState<ServiceHealth | null>();

  useEffect(() => {
    const controller = new AbortController();
    void fetchCurrentUser(controller.signal).then(setUser).catch(() => { if (!controller.signal.aborted) setUser(null); });
    void fetchServiceHealth(controller.signal).then(setHealth).catch(() => { if (!controller.signal.aborted) setHealth(null); });
    return () => controller.abort();
  }, []);

  if (user === undefined || health === undefined) return <BootScreen />;
  if (user === null) {
    return <LoginScreen environment={health?.environment ?? null} notice={loginNotice} onLogin={async (username, password, newPassword) => {
      try {
        const next = await login(username, password, newPassword);
        // 登录页先淡出，再换成主页
        if (!lessMotion()) await document.querySelector(".login")?.animate({ opacity: [1, 0] }, { duration: 180, fill: "forwards" }).finished.catch(() => {});
        setUser(next);
        setLoginNotice("");
        return null;
      } catch (failure) {
        return failure as Error & { status?: number };
      }
    }} />;
  }
  return <App currentUser={user} initialHealth={health} onUserChanged={next => setUser(now => now?.id === next.id ? { ...now, ...next } : next)} onPasswordChanged={() => { setLoginNotice("密码改好了，重新登录一次"); setUser(null); }} onSessionInvalid={()=>{setUser(undefined);void fetchCurrentUser().then(setUser).catch(()=>{setLoginNotice("登录过期了，重新登录一下。");setUser(null);});}} onLogout={async () => { try { await logout(); } finally { setUser(null); } }} />;
}

// 没有被接住的错误会让整个页面变空白，改为显示说明和重新打开；样式在 index.html
const showCrash = (error: unknown) => {
  console.error(error);
  finishBoot();
  const page = document.createElement("main"), body = document.createElement("div"), logo = document.createElement("img"), title = document.createElement("h1"), text = document.createElement("p"), button = document.createElement("button");
  page.className = "boot";
  logo.src = new URL("../design-system/assets/brand/dazi-mark.webp", import.meta.url).href;
  logo.alt = "";
  title.textContent = "页面出了问题";
  text.setAttribute("role", "alert");
  text.textContent = "重新打开就好，已经发出去的内容不受影响。";
  button.type = "button";
  button.className = "main";
  button.textContent = "重新打开";
  button.onclick = () => location.reload();
  body.append(logo, title, text, button);
  page.append(body);
  // React 报错之后还会清空一次页面，等它清完再显示
  setTimeout(() => document.getElementById("root")!.replaceChildren(page));
};

const start = () => createRoot(document.getElementById("root")!, { onUncaughtError: showCrash }).render(
  <StrictMode>
    <Root />
    <Toaster />
    <TooltipLayer />
  </StrictMode>,
);
// 正式构建里样式不阻塞画面（vite.config.ts），先显示 index.html 的“正在打开”，样式到齐再启动
const styles = document.querySelector<HTMLLinkElement>("#app-styles");
const ready = () => { styles!.media = "all"; start(); };
if (!styles) start();
else if (styles.sheet) ready();
else styles.addEventListener("load", ready, { once: true });
