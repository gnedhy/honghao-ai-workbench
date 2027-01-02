// 五种成果类型的背景图：白瓷小物件，主体靠右，一处黄。画在 300×180 里。
import {useId,type ReactNode} from 'react';
import {kindId} from './airesultsKit';

/* ds-allow: 插画自己的颜色，照定稿 */
type Ink={/** 黄 */y:string;/** 瓷白 */w:string;/** 投影 */s:string};
const line=(x:number,y:number,w:number,c='#DEDDD9',h=5)=><rect x={x} y={y} width={w} height={h} rx={h/2} fill={c}/>;
/** 拼图块：右边凸、上边凸，边长 46 */
const piece=(x:number,y:number,fill:string,shade:string,turn=0)=><g transform={`translate(${x} ${y}) rotate(${turn})`} filter={shade}><path d="M6 0H16.500C14 -3 13.500 -5 13.500 -7A9 9 0 0 1 32.500 -7C32.500 -5 32 -3 29.500 0H40A6 6 0 0 1 46 6V16.500C49 14 51 13.500 53 13.500A9 9 0 0 1 53 32.500C51 32.500 49 32 46 29.500V40A6 6 0 0 1 40 46H6A6 6 0 0 1 0 40V6A6 6 0 0 1 6 0Z" fill={fill}/></g>;
const DRAW:Record<string,(c:Ink)=>ReactNode>={
 skill:c=><g transform="translate(-44 -20) scale(1.22)">{piece(150,92,c.w,c.s)}{piece(200,40,c.y,c.s,12)}{piece(222,98,c.w,c.s)}{piece(268,50,c.w,c.s,-8)}</g>,
 automation:c=><><path d="M112 40H168A22 22 0 0 1 190 62V74A22 22 0 0 0 212 96H310" fill="none" stroke="#fff" strokeWidth="13" strokeLinecap="round" filter={c.s}/><path d="M190 74A22 22 0 0 1 168 96H140A22 22 0 0 0 118 118V190" fill="none" stroke="#fff" strokeWidth="13" filter={c.s}/><path d="M112 40H168A22 22 0 0 1 190 62V74A22 22 0 0 0 212 96H252" fill="none" stroke="#D6D4CF" strokeWidth="4" strokeLinecap="round" strokeDasharray="1 9"/><g filter={c.s}><rect x="90" y="21" width="38" height="38" rx="12" fill={c.w}/><circle cx="252" cy="96" r="22" fill={c.y}/><rect x="172" y="50" width="36" height="36" rx="18" fill={c.w}/></g><path d="m244 96 6 6 11-12" fill="none" stroke="#0d0d0d" strokeWidth="3.500" strokeLinecap="round" strokeLinejoin="round"/><circle cx="190" cy="68" r="6" fill="#DEDDD9"/>{line(100,33,18)}{line(100,42,12)}</>, /* ds-allow: 照定稿 */
 app:c=><><g filter={c.s}><rect x="166" y="16" width="150" height="100" rx="13" fill="#EFEEEB"/></g><g filter={c.s}><rect x="128" y="42" width="150" height="104" rx="13" fill={c.w}/></g><circle cx="142" cy="55" r="3" fill="#DEDDD9"/><circle cx="152" cy="55" r="3" fill="#DEDDD9"/><path d="M128 67H278" stroke="#EFEEEB"/><rect x="140" y="78" width="38" height="56" rx="8" fill="#EFEEEB"/><rect x="188" y="78" width="78" height="26" rx="8" fill={c.y}/>{line(188,113,78)}{line(188,124,52)}</>, /* ds-allow: 照定稿 */
 knowledge:c=><>{[[150,40,-14],[172,32,-5]].map(([x,y,r])=><g key={x} filter={c.s}><rect x={x} y={y} width="78" height="102" rx="11" fill={c.w} transform={`rotate(${r} ${x+39} ${y+102})`}/></g>)}<g transform="rotate(7 240 134)"><g filter={c.s}><rect x="200" y="30" width="80" height="106" rx="11" fill={c.w}/></g><rect x="212" y="43" width="26" height="26" rx="8" fill={c.y}/>{line(212,80,56)}{line(212,92,56)}{line(212,104,34)}{line(246,49,22)}{line(246,60,14)}</g></>,
 agent:c=><><g fill="none" stroke="light-dark(#E8E7E2,#46464D)" strokeWidth="2.500"><circle cx="212" cy="80" r="50"/><circle cx="212" cy="80" r="80" opacity=".8"/><circle cx="212" cy="80" r="112" opacity=".6"/></g><g filter={c.s}><rect x="182" y="54" width="60" height="50" rx="18" fill={c.w}/><path d="M212 54V44" stroke="#fff" strokeWidth="5" strokeLinecap="round"/><circle cx="212" cy="41" r="6" fill={c.y}/></g><rect x="198" y="72" width="7" height="13" rx="3.500" fill="#2b2b2f"/><rect x="219" y="72" width="7" height="13" rx="3.500" fill="#2b2b2f"/><g filter={c.s}><circle cx="164" cy="65" r="9" fill={c.w}/><circle cx="256" cy="105" r="7" fill={c.w}/><circle cx="280" cy="38" r="11" fill={c.w}/><circle cx="148" cy="128" r="11" fill={c.w}/></g></>, /* ds-allow: 照定稿 */
};
const draw=(kind:string,id:string)=>{
 return <><defs><linearGradient id={`${id}w`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff"/><stop offset="1" stopColor="#F8F8F6"/></linearGradient><filter id={`${id}s`} x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="5" stdDeviation="6" floodColor="#3A3220" floodOpacity=".13"/></filter></defs>{(DRAW[kind]??DRAW.skill)({y:'#FFD23F',w:`url(#${id}w)`,s:`url(#${id}s)`})}</>; /* ds-allow: 照定稿 */
};
export function Art({kind}:{kind:string}){
 const id=useId();
 return <svg className="aw-art" aria-hidden="true" viewBox="0 0 300 180" preserveAspectRatio="xMaxYMin slice">{draw(kindId(kind),id)}</svg>;
}

/** 类型的小图标，和插图是同一套东西。 */
const ICON:Record<string,ReactNode>={
 skill:<><path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z"/></>,
 automation:<><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></>,
 app:<><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></>,
 knowledge:<><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></>,
 agent:<><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></>,
};
export const KindIcon=({kind,size=20}:{kind:string;size?:number})=><svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICON[kindId(kind)]??ICON.skill}</svg>;
