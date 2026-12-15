import {ArrowUpRight,ExternalLink,Maximize,Minimize,Minus,SquarePen} from 'lucide-react';
import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {SegmentedControl} from '../components/SegmentedControl';
import type {Conversation,WorkbenchId} from '../types';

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
  label:string; workbenchId?:WorkbenchId; presentation:AssistantView; recent:Conversation[];
  close:()=>void; maximize:()=>void; restore:()=>void; openSession:()=>void;
  start:(draft:string)=>void; reopen:(id:string)=>void;
};
export default function WorkbenchChatLauncher({onOpen,buttonRef,continuing}:{onOpen:()=>void;buttonRef:RefObject<HTMLButtonElement|null>;continuing:boolean}){
  return <button ref={buttonRef} type="button" className="workbench-chat-launcher" onClick={onOpen}><span className="workbench-ai-orb" aria-hidden="true"/>{continuing?'继续问 AI':'问 AI'}</button>;
}
export function WorkbenchChatHeader({context,mode,onModeChange,locked,workEnabled,started,onNew,blocked}:{context:WorkbenchChatContext;mode:'聊天'|'工作';onModeChange:(mode:'聊天'|'工作')=>void;locked:boolean;workEnabled:boolean;started:boolean;onNew:()=>void;blocked:boolean}){
  const full=context.presentation==='full';
  const sizeLabel=full?'还原':'最大化';
  return <header className="workbench-chat-header"><span className="workbench-ai-orb" aria-hidden="true"/><div className="workbench-chat-title"><strong>问 AI</strong><small>{context.label}</small></div>
    {!started?<SegmentedControl value={mode} options={workEnabled?['聊天','工作']:['聊天']} disabled={locked} onChange={onModeChange} label="会话模式"/>:<>
      <button className="workbench-new" aria-label="新会话" title="新会话" disabled={blocked} onClick={onNew}><SquarePen size={16}/><span>新会话</span></button>
      {full&&<button className="icon-button" aria-label="打开完整会话" data-tooltip="打开完整会话" onClick={context.openSession}><ExternalLink size={16}/></button>}
      <button className="icon-button" aria-label={sizeLabel} data-tooltip={sizeLabel} onClick={full?context.restore:context.maximize}>{full?<Minimize size={16}/>:<Maximize size={16}/>}</button></>}
    <button className="icon-button" aria-label="最小化" data-tooltip="最小化" onClick={context.close}><Minus size={16}/></button></header>;
}
// 每个工作台单独配欢迎语和推荐问题；没配的工作台只显示通用标题，不借用别的工作台的问题。
// reads 写明 AI 在该工作台能读到的数据，显示在欢迎语下方；AI成果共享只开放公开数据。
type Welcome={title:string;prompts:string[]};
type WorkbenchWelcome=Record<'聊天'|'工作',Welcome>&{reads:string[];placeholder:string};
const dataWelcome=(subject:string,reads:string[]):WorkbenchWelcome=>({reads,placeholder:`问问${subject}的情况…`,
  聊天:{title:`想了解哪些${subject}信息？`,prompts:[`查看当前${subject}`,`哪些${subject}变化较大？`,`哪些${subject}信息还不完整？`]},
  工作:{title:`需要整理哪些${subject}数据？`,prompts:[`整理${subject}变化清单`,`核对缺少的${subject}信息`,`生成${subject}分析报告`]},
});
const WELCOME:Partial<Record<WorkbenchId,WorkbenchWelcome>>={
  procurement:dataWelcome('原料价格',['原料台账','行情与库存价']),research:dataWelcome('产品成本',['产品成本','配方']),sales:dataWelcome('产品报价',['报价台账']),
  management:{reads:['采购','研发','销售数据'],placeholder:'问问经营数据的情况…',
    聊天:{title:'想了解哪些经营数据？',prompts:['本月经营数据有哪些变化？','哪些原料和产品成本波动最大？','哪些产品报价低于成本？']},
    工作:{title:'需要整理哪些经营数据？',prompts:['生成本月经营简报','整理成本与报价对比清单','列出需要关注的异常数据']},
  },
  airesults:{reads:['已发布案例','概况统计','我的提报'],placeholder:'问问 AI成果共享 的案例和提报…',
    聊天:{title:'想了解哪些 AI 成果？',prompts:['上期有哪些获奖案例？','财务部门有哪些可借鉴的 AI 用法？','帮我把我的用法整理成提报']},
    工作:{title:'需要整理哪些 AI 成果？',prompts:['整理上期获奖案例清单','汇总各部门的 AI 用法','起草一份 AI 成果提报']},
  },
};
export function WorkbenchChatWelcome({context,mode,disabled,onSelect}:{context:WorkbenchChatContext;mode:'聊天'|'工作';disabled:boolean;onSelect:(question:string)=>void}){
  const bench=context.workbenchId?WELCOME[context.workbenchId]:undefined,welcome=bench?.[mode];
  const title=welcome?.title??'有什么可以帮你？',prompts=welcome?.prompts??[];
  return <><h1>{title}</h1>
    {!!bench?.reads.length&&<p className="workbench-chat-reads">可读取{bench.reads.map(name=><span key={name} className="ui-meta-tag"><span>{name}</span></span>)}</p>}
    {prompts.length>0&&<div className="workbench-chat-suggestions">{prompts.map(text=><button key={text} type="button" disabled={disabled} onClick={()=>onSelect(text)}>{text}<ArrowUpRight size={14}/></button>)}</div>}
    {!!context.recent.length&&<section className="workbench-recent" aria-label="最近会话"><h2>最近会话</h2>{[...context.recent].reverse().slice(0,3).map(row=><button key={row.id} type="button" title={row.title} disabled={disabled} onClick={()=>context.reopen(row.id)}><span>{row.title}</span><ArrowUpRight size={14} aria-hidden="true"/></button>)}</section>}</>;
}
export function workbenchPlaceholder(context:WorkbenchChatContext){
  return (context.workbenchId&&WELCOME[context.workbenchId]?.placeholder)||'问问这个工作台的情况…';
}
