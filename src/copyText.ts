// 剪贴板接口只在 https 和本机地址开放；线上是 http，企业微信里也一样，这时退回旧的复制方式。
export function copyText(text:string){
  if(window.isSecureContext&&navigator.clipboard?.writeText)return navigator.clipboard.writeText(text);
  const active=document.activeElement as HTMLElement|null;
  const area=document.createElement('textarea');
  area.value=text;area.readOnly=true;area.className='sr-only';
  (active?.closest('dialog')??document.body).appendChild(area);
  area.focus({preventScroll:true});area.select();area.setSelectionRange(0,text.length);
  const ok=document.execCommand('copy');
  area.remove();
  // 焦点还给原来的位置，靠焦点显示的操作栏才不会消失
  active?.focus({preventScroll:true});
  return ok?Promise.resolve():Promise.reject(new Error('copy'));
}
