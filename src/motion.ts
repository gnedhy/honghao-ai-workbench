import {useSyncExternalStore} from 'react';

export type Motion='standard'|'less';
/** 只存在这台设备上；没选过时跟着系统的「减少动态效果」走 */
const MOTION_KEY='honghao-motion';
const QUERY=/\(prefers-reduced-motion:\s*(reduce|no-preference)\)/g;
const browser=typeof window!=='undefined'&&typeof window.matchMedia==='function';
const system=browser?window.matchMedia('(prefers-reduced-motion: reduce)'):null;
const listeners=new Set<()=>void>();
const parse=(value:string|null):Motion|null=>value==='standard'||value==='less'?value:null;
const read=()=>{try{return parse(window.localStorage.getItem(MOTION_KEY));}catch{return null;}};
let choice:Motion|null=browser?read():null;

/** 现在要不要减弱动效；脚本里的动画都问这里，不直接查系统设置 */
export const lessMotion=()=>choice?choice==='less':!!system?.matches;

/** 样式里已经按系统设置写好了两套，选过以后把条件换成固定成立或不成立，不另写一套减弱样式 */
const written=new WeakMap<CSSMediaRule,string>();
function tune(rules:CSSRuleList){
  for(const rule of rules){
    if(rule instanceof CSSMediaRule){
      const text=written.get(rule)??rule.media.mediaText;
      if(text.includes('prefers-reduced-motion')){
        written.set(rule,text);
        rule.media.mediaText=choice?text.replace(QUERY,(_,value)=>(value==='reduce')===(choice==='less')?'(min-width: 0px)':'(max-width: 0px)'):text;
      }
    }
    if('cssRules' in rule)tune(rule.cssRules as CSSRuleList);
  }
}
const tuneSheet=(sheet:CSSStyleSheet|null)=>{try{if(sheet)tune(sheet.cssRules);}catch{/* 读不到的外部样式不处理 */}};
function apply(){
  const playing=new Set(document.getAnimations());
  for(const sheet of document.styleSheets)tuneSheet(sheet);
  // 换规则会让已经打开的弹窗和页面重播入场动画，看着像闪了一下：新冒出来的直接到结束状态，一直循环的不动
  for(const animation of document.getAnimations())if(!playing.has(animation)&&animation.effect?.getComputedTiming().endTime!==Infinity)animation.finish();
  listeners.forEach(listener=>listener());
}
export function setMotion(value:Motion){
  choice=value;
  try{window.localStorage.setItem(MOTION_KEY,value);}catch{/* 存不下时只在这次打开期间有效 */}
  apply();
}
const subscribe=(listener:()=>void)=>{listeners.add(listener);return ()=>{listeners.delete(listener);};};
export const useMotion=()=>useSyncExternalStore(subscribe,():Motion=>lessMotion()?'less':'standard');

if(browser){
  if(choice)apply();
  // 各页面的样式用到才加载，加载好再处理
  new MutationObserver(records=>{if(choice)for(const {addedNodes} of records)for(const node of addedNodes){
    if(node instanceof HTMLStyleElement)tuneSheet(node.sheet);
    else if(node instanceof HTMLLinkElement&&node.rel==='stylesheet'){if(node.sheet)tuneSheet(node.sheet);else node.addEventListener('load',()=>tuneSheet(node.sheet),{once:true});}
  }}).observe(document.head,{childList:true});
  system!.addEventListener('change',()=>listeners.forEach(listener=>listener()));
  // 同一台设备开着的其他页面一起变
  window.addEventListener('storage',event=>{if(event.key===MOTION_KEY){choice=parse(event.newValue);apply();}});
}
