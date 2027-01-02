import {useSyncExternalStore} from 'react';
import type {ProjectColor,ProjectIcon} from '../types';

/** 刚安排好的那一件（几件一起时是最后一批），主页最上面留一行，点了去看。刷新后就没有了。 */
export type Just={owner:string;title:string;note:string;mark:{icon?:ProjectIcon;color?:ProjectColor}|null;/** 看板上的那张卡片 */task?:string;/** 交给 AI 的，打开那段聊天 */chat?:string};
let now:Just|null=null;
const heard=new Set<()=>void>();
export function keepJust(just:Just){now=just;heard.forEach(tell=>tell());}
export const useJust=(owner:string)=>{
  const just=useSyncExternalStore(tell=>{heard.add(tell);return()=>{heard.delete(tell);};},()=>now);
  return just?.owner===owner?just:null;
};
