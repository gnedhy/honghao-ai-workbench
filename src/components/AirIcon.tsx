import {useId} from 'react';
import './airIcon.css';

/** AI成果共享的图标：三根柱子，星星在最高的那根上。应用卡片和通知用同一个 */
export function AirIcon(){
  const id=useId();
  return <svg className="air-icon" viewBox="0 0 100 100" aria-hidden="true"><defs>
    <radialGradient id={`${id}b`} cx=".2" cy="-.1" r="1.35"><stop offset="0" stopColor="#fff"/><stop offset=".45" stopColor="#FCFCFB"/><stop offset="1" stopColor="#EDEDE9"/></radialGradient>{/* ds-allow: 应用图标自带的颜色 */}
    <linearGradient id={`${id}m`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#C6C3BC"/><stop offset="1" stopColor="#D9D7D1"/></linearGradient>{/* ds-allow: 应用图标自带的颜色 */}
    <linearGradient id={`${id}w`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#DAD8D2"/><stop offset="1" stopColor="#E6E4DF"/></linearGradient>{/* ds-allow: 应用图标自带的颜色 */}
    <filter id={`${id}s`} x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="2.5" stdDeviation="2.6" floodColor="#CE9E1E" floodOpacity=".3"/></filter></defs>{/* ds-allow: 应用图标自带的颜色 */}
    <rect width="100" height="100" fill={`url(#${id}b)`}/>
    <path d="M13 102V69a7 7 0 0 1 7-7h9a7 7 0 0 1 7 7V102Z" fill={`url(#${id}w)`}/><path d="M38.5 102V54a7 7 0 0 1 7-7h9a7 7 0 0 1 7 7V102Z" fill={`url(#${id}m)`}/><path d="M64 102V78a7 7 0 0 1 7-7h9a7 7 0 0 1 7 7V102Z" fill={`url(#${id}w)`}/>
    <path d="M50.49 9.17Q53.88 22.12 66.83 25.51Q69.19 26 66.83 26.49Q53.88 29.88 50.49 42.83Q50 45.19 49.51 42.83Q46.12 29.88 33.17 26.49Q30.81 26 33.17 25.51Q46.12 22.12 49.51 9.17Q50 6.81 50.49 9.17Z" fill="#FFD23F" filter={`url(#${id}s)`}/></svg>; // ds-allow: 应用图标自带的颜色
}

/** 图标上那颗星，单独放在小地方用。line 是导航和菜单里的线条样子，dark 是黄底上的黑色 */
export const AirStar=({look}:{look?:'line'|'dark'})=><path transform="translate(-.4 -.4) scale(.62)" d="M20.49 3.17Q23.88 16.12 36.83 19.51Q39.19 20 36.83 20.49Q23.88 23.88 20.49 36.83Q20 39.19 19.51 36.83Q16.12 23.88 3.17 20.49Q.81 20 3.17 19.51Q16.12 16.12 19.51 3.17Q20 .81 20.49 3.17Z" fill={look==='line'?'none':look==='dark'?'currentColor':'#FFD23F'} stroke={look==='line'?'currentColor':'none'} strokeWidth="2.900" strokeLinejoin="round"/>; // ds-allow: 搭子黄
