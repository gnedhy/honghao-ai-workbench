import {ArrowUpRight,ExternalLink,Maximize,Minimize,Minus,SquarePen} from 'lucide-react';
import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {SegmentedControl} from '../components/SegmentedControl';
import type {Conversation} from '../types';

export type AssistantView='closed'|'floating'|'modal'|'full'|'session';
// Measure before changing views so a second click can reverse a moving window.
export function useAssistantWindow(){
  const [view,setView]=useState<AssistantView|null>(null);
  const host=useRef<HTMLDivElement>(null);
  const launcher=useRef<HTMLButtonElement>(null);
  const origin=useRef<{rect:DOMRect;opening:boolean}|null>(null);
  function move(next:AssistantView|null){
    const panel=host.current?.firstElementChild;
    const from=panel&&getComputedStyle(panel).visibility==='visible'?panel:launcher.current;
    origin.current=from&&next&&next!=='session'&&view!=='session'?{rect:from.getBoundingClientRect(),opening:from===launcher.current}:null;
    setView(next);
  }
  useLayoutEffect(()=>{
    const panel=host.current?.firstElementChild;
    const from=origin.current;
    origin.current=null;
    if(!from||!panel||!view||view==='session'||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const closing=view==='closed';
    const bounds=panel.getBoundingClientRect();
    const to=closing?launcher.current?.getBoundingClientRect():bounds;
    if(!to||!bounds.width||!bounds.height)return;
    const docking=closing||from.opening;
    const duration=docking?220:280;
    const frame=(rect:DOMRect,opacity:number)=>({
      transformOrigin:'0 0',visibility:'visible',opacity,
      transform:`translate(${rect.x-bounds.x}px,${rect.y-bounds.y}px) scale(${rect.width/bounds.width},${rect.height/bounds.height})`,
    });
    const motion=panel.animate([frame(from.rect,from.opening?0.25:1),frame(to,closing?0:1)],{duration,easing:getComputedStyle(panel).getPropertyValue('--ease-out').trim()});
    const content=Array.from(panel.children,child=>child.animate({opacity:closing?[1,0,0]:[0,0,1]},duration));
    return ()=>{motion.cancel();for(const fade of content)fade.cancel();};
  },[view]);
  return {view,move,host,launcher};
}
export type WorkbenchChatContext={
  label:string; presentation:AssistantView; recent:Conversation[];
  close:()=>void; maximize:()=>void; restore:()=>void; openSession:()=>void;
  start:(draft:string)=>void; reopen:(id:string)=>void;
};
export default function WorkbenchChatLauncher({onOpen,buttonRef,continuing}:{onOpen:()=>void;buttonRef:RefObject<HTMLButtonElement|null>;continuing:boolean}){
  return <button ref={buttonRef} type="button" className="workbench-chat-launcher" onClick={onOpen}><span className="workbench-ai-orb" aria-hidden="true"/>{continuing?'继续问 AI':'问 AI'}</button>;
}
export function WorkbenchChatHeader({context,mode,onModeChange,locked,workEnabled,started,onNew,blocked}:{context:WorkbenchChatContext;mode:'聊天'|'工作';onModeChange:(mode:'聊天'|'工作')=>void;locked:boolean;workEnabled:boolean;started:boolean;onNew:()=>void;blocked:boolean}){
  const full=context.presentation==='full';
  const sizeLabel=full?'还原':'最大化';
  return <header className="workbench-chat-header"><span className="workbench-ai-orb" aria-hidden="true"/><div className="workbench-chat-title"><strong>{started?(mode==='聊天'?'工作台问答':'工作台任务'):'问 AI'}</strong><small>{context.label}</small></div>
    {!started?<SegmentedControl value={mode} options={workEnabled?['聊天','工作']:['聊天']} disabled={locked} onChange={onModeChange} label="会话模式"/>:<>
      <button className="workbench-new" aria-label="新会话" title="新会话" disabled={blocked} onClick={onNew}><SquarePen size={16}/><span>新会话</span></button>
      <button className="icon-button" aria-label="打开完整会话" title="打开完整会话" onClick={context.openSession}><ExternalLink size={16}/></button>
      <button className="icon-button" aria-label={sizeLabel} title={sizeLabel} onClick={full?context.restore:context.maximize}>{full?<Minimize size={16}/>:<Maximize size={16}/>}</button></>}
    <button className="icon-button" aria-label="最小化" title="最小化" onClick={context.close}><Minus size={16}/></button></header>;
}
export function WorkbenchChatWelcome({context,mode,disabled,onSelect}:{context:WorkbenchChatContext;mode:'聊天'|'工作';disabled:boolean;onSelect:(question:string)=>void}){
  const label=context.label;
  const subject=label.includes('原料')||label.includes('采购')?'原料价格':label.includes('成本')||label.includes('研发')?'产品成本':'产品报价';
  const prompts=mode==='聊天'?[`查看当前${subject}`,`哪些${subject}变化较大？`,`哪些${subject}信息还不完整？`]:[`整理${subject}变化清单`,`核对缺少的${subject}信息`,`生成${subject}分析报告`];
  return <><h1>{mode==='聊天'?`想了解哪些${subject}信息？`:`需要整理哪些${subject}数据？`}</h1><div className="workbench-chat-suggestions">{prompts.map(text=><button key={text} type="button" disabled={disabled} onClick={()=>onSelect(text)}>{text}<ArrowUpRight size={14}/></button>)}</div>
    {!!context.recent.length&&<details className="workbench-recent"><summary>最近会话</summary><div>{context.recent.map(row=><button key={row.id} title={row.title} disabled={disabled} onClick={()=>context.reopen(row.id)}>{row.title}</button>)}</div></details>}</>;
}
