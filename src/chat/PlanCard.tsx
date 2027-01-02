import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Check,ChevronDown,Download} from '../icons';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {PlanConfirm,type PlanActions} from './PlanConfirm';
import {planParts} from './plans';
import './chatWork.css';

export type PlanView={text:string;version:number;state:string|null;download:string;/** 等确认的那一版才有 */confirm?:PlanActions};

/** 聊天里的计划：标题和开头几条，点开看全文；等确认的那一版直接在卡上改或者开始。bare 时外面那张卡已经有标题。 */
export function PlanCard({plan,bare,render}:{plan:PlanView;bare?:boolean;render:(text:string)=>ReactNode}) {
  const [open,setOpen]=useState(false),[clipped,setClipped]=useState(false);
  const excerpt=useRef<HTMLDivElement>(null),{confirm}=plan,{title,body}=planParts(plan.text);
  const label=confirm?`${plan.version>1?`第 ${plan.version} 版`:'计划'}写好了，看过再开始`:[`第 ${plan.version} 版`,plan.state].filter(Boolean).join('，');
  useLayoutEffect(()=>{
    const node=excerpt.current!,watch=new ResizeObserver(()=>setClipped(node.scrollHeight>node.clientHeight+1));
    watch.observe(node);return()=>watch.disconnect();
  },[body]);
  const inside=<>
    <div className="plan-block__text message-body__text" ref={excerpt} data-clipped={clipped||undefined}>{render(body)}</div>
    {clipped&&<button type="button" className="chat-work__more" aria-haspopup="dialog" onClick={()=>setOpen(true)}>看全文<ChevronDown size={14} aria-hidden="true"/></button>}
    {confirm&&<PlanConfirm {...confirm}/>}
    {open&&<DialogPane label={title} className="plan-pane" onClose={()=>setOpen(false)} header={close=><><b>{title}</b><em>{label}</em><span className="pane__gap"/>
      <a className="pane-tool" href={plan.download} download aria-label="下载计划" title="下载"><Download size={20}/></a><PaneClose onClick={close}/></>}>
      <div className="pane__body message-body__text" tabIndex={0} role="region" aria-label="计划正文">{render(body)}</div>
      {confirm&&<div className="plan-pane__foot"><PlanConfirm {...confirm} onExecute={()=>{setOpen(false);confirm.onExecute();}} onRevise={value=>{setOpen(false);confirm.onRevise(value);}}/></div>}
    </DialogPane>}
  </>;
  return bare?inside:<section className="chat-work plan-block" data-state={confirm?'wait':'line'} aria-label={`计划：${title}`}>
    <header>{confirm?<i className="chat-work__dot"/>:<i className="chat-work__check"><Check size={14}/></i>}<button type="button" aria-haspopup="dialog" onClick={()=>setOpen(true)}><strong>{title}</strong><small>{label}</small></button></header>{inside}
  </section>;
}
