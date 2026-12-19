// 打开页面只有一个加载画面：index.html 里的 #boot 从第一刻留到主页或登录页准备好，中间不换样子
export const finishBoot = () => document.getElementById("boot")?.remove();

// 打开之后又需要等待时（如登录过期后重新确认）用同一个样子，样式在 index.html
export function BootScreen() {
  return <div className="boot"><span/><div><p role="status">正在加载…</p></div></div>;
}
