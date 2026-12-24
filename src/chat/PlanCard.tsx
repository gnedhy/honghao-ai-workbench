import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Download,ListChecks,Maximize2} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import {planParts} from './plans';

export type PlanView={text:string;version:number;state:string|null;download:string;/** 预览窗口打开或关闭时通知会话，收起后面重复的确认卡片 */onReading:(open:boolean)=>void;confirm?:(close:()=>void)=>ReactNode};

/** 计划全文；下方还有内容时，靠近底部渐隐，与会话正文靠近输入框的效果一致。 */
function PlanBody({children}:{children:ReactNode}) {
  const body=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const node=body.current!;
    const sync=()=>node.style.setProperty('--fade-bottom',Math.max(0,Math.min(40,node.scrollHeight-node.clientHeight-node.scrollTop))+'px');
    const observer=new ResizeObserver(sync);observer.observe(node);
    node.addEventListener('scroll',sync,{passive:true});
    return()=>{observer.disconnect();node.removeEventListener('scroll',sync);};
  },[]);
  return <div ref={body} className="plan-reader__body fading-scrollbar message-body__text" tabIndex={0} role="region" aria-label="计划正文">{children}</div>;
}

/** 会话里的计划卡片：标题加开头几行，点开在预览窗口看全文；待确认的那版可以在窗口里调整或执行。 */
export function PlanCard({plan,render}:{plan:PlanView;render:(text:string)=>ReactNode}) {
  const [open,setOpen]=useState(false);const [clipped,setClipped]=useState(false);
  const excerpt=useRef<HTMLDivElement>(null);
  const {onReading}=plan;
  useEffect(()=>{if(!open)return;onReading(true);return()=>onReading(false);},[open,onReading]);
  const {title,body}=planParts(plan.text);
  const label=[`第 ${plan.version} 版`,plan.state].filter(Boolean).join(' · ');
  useLayoutEffect(()=>{
    const node=excerpt.current!;
    const observer=new ResizeObserver(()=>setClipped(node.scrollHeight>node.clientHeight+1));
    observer.observe(node);
    return()=>observer.disconnect();
  },[body]);
  return <>
    <section className="plan-card" aria-label={`计划：${title}`}>
      <header><ListChecks size={16} strokeWidth={1.75} aria-hidden="true"/><h3>{title}</h3><small>{label}</small>
        <button type="button" className="icon-button" aria-haspopup="dialog" aria-label={`查看完整计划：${title}`} data-tooltip="查看完整计划" onClick={()=>setOpen(true)}><Maximize2 size={14}/></button></header>
      <div className="plan-card__excerpt message-body__text" ref={excerpt} data-clipped={clipped||undefined} inert>{render(body)}</div>
    </section>
    {open&&<Drawer expandable title={title} label={label} className="file-reader plan-reader" closeLabel="关闭预览" onClose={()=>setOpen(false)}
      titleAction={<a className="icon-button" href={plan.download} download aria-label="下载计划" data-tooltip="下载 .md"><Download size={16}/></a>}>
      {close=><><PlanBody>{render(body)}</PlanBody>{plan.confirm?.(close)}</>}
    </Drawer>}
  </>;
}
