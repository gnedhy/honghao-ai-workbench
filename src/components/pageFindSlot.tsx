import {useEffect,type ReactNode} from 'react';
/** 页面底部那一栏里留给「搜这一页」的位置，页面自己把输入框放进来。主界面只带这一小块。 */
let slot:HTMLElement|null=null;
const listeners=new Set<()=>void>();
export const findSlot:{get:()=>HTMLElement|null;watch:(listener:()=>void)=>()=>void;/** 按了回车：收走了就回 true，搜索框清空 */said?:(text:string)=>boolean;/** 这一页没有找到，再按回车就去问 AI */none?:()=>void}={
  get:()=>slot,
  watch:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
};
const place=(node:HTMLElement|null)=>{slot=node;listeners.forEach(listener=>listener());};
/** children 是「继续聊」，和搜索框排在一起 */
export const PageFindSlot=({children}:{children?:ReactNode})=><div className="page-find-slot" ref={place}>{children}</div>;
/** 没找到时的「问 AI」，点它或者在搜索框里按回车都行 */
export function AskFound({find,onAsk}:{find:string;onAsk:(text:string)=>void}){
  useEffect(()=>{const go=()=>onAsk(find);findSlot.none=go;return()=>{if(findSlot.none===go)findSlot.none=undefined;};},[find,onAsk]);
  return <button type="button" onClick={()=>onAsk(find)}>问 AI</button>;
}
