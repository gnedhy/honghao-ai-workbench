import {useSyncExternalStore} from 'react';

export type ColorMode='light'|'dark'|'system';
/** 只存在这台设备上。index.html 里有一段同样规则的脚本，在样式到齐前先切好，避免先白后黑闪一下 */
const COLOR_MODE_KEY='honghao-color-mode';
const root=document.documentElement;
const systemDark=window.matchMedia('(prefers-color-scheme: dark)');
/** 手机浏览器顶栏的颜色，浅色值和深色值都写在 index.html */
const bar=document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
const lightBar=bar?.content??'';
const listeners=new Set<()=>void>();
const parse=(value:string|null):ColorMode=>value==='dark'||value==='system'?value:'light';
const read=()=>{try{return parse(window.localStorage.getItem(COLOR_MODE_KEY));}catch{return 'light';}};
let mode:ColorMode=read();

function apply(){
  const dark=mode==='dark'||mode==='system'&&systemDark.matches;
  root.classList.toggle('dark',dark);
  if(bar)bar.content=dark?bar.dataset.dark??lightBar:lightBar;
  listeners.forEach(listener=>listener());
}
export function setColorMode(value:ColorMode){
  mode=value;
  try{window.localStorage.setItem(COLOR_MODE_KEY,value);}catch{/* 存不下时只在这次打开期间有效 */}
  apply();
}
const subscribe=(listener:()=>void)=>{listeners.add(listener);return ()=>{listeners.delete(listener);};};
export const useColorMode=()=>useSyncExternalStore(subscribe,()=>mode);
/** 现在实际显示的是不是深色，跟随系统时也算好了 */
export const useDark=()=>useSyncExternalStore(subscribe,()=>root.classList.contains('dark'));

apply();
systemDark.addEventListener('change',apply);
// 同一台设备开着的其他页面一起变
window.addEventListener('storage',event=>{if(event.key===COLOR_MODE_KEY){mode=parse(event.newValue);apply();}});
