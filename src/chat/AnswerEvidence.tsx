import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Award,Database,FileText,Globe} from 'lucide-react';
import {fetchJson} from '../api';
import type {WebReference,WorkbenchId} from '../types';
export type {WebReference};
import {sourceCards,type Evidence,type SourceCard} from './sourceCards';
export type {Evidence};
import './AnswerEvidence.css';

export type Evaluation={expected:string;included_at:string};
// 日期段单独包起来，窄屏换行时不从日期中间断开
const DATES=/(\d{4}-\d\d-\d\d(?: 至 \d{4}-\d\d-\d\d)?)/;
const ICONS={system:Database,results:Award,web:Globe,file:FileText};
/** 所有来源共用的卡片：上面是系统名和查询时间，下面每种内容一行。新增来源类型时只在 sourceCards 里填内容，不另写排版。 */
function Card({card,onOpen}:{card:SourceCard;onOpen?:()=>void}){
 const Icon=ICONS[card.kind];
 return <section className="answer-source" aria-label={card.title}><header><Icon size={16} aria-hidden="true"/><strong>{card.title}</strong>{card.when&&<span>{card.when}</span>}
  {onOpen&&<button type="button" className="source-link" onClick={onOpen}>打开<ArrowUpRight size={14} aria-hidden="true"/></button>}</header>
  <ul>{card.lines.map((line,index)=>{const body=<><span className="answer-source__name">{line.name}{line.count&&<small>{line.count} 次</small>}</span>{line.scope&&<span className="answer-source__scope">{line.scope.split(DATES).map((text,part)=>part%2?<time key={part}>{text}</time>:text)}</span>}
   {line.href?<ArrowUpRight size={14} aria-hidden="true"/>:line.state&&<span className="answer-source__state" data-warn={line.warn||undefined}>{line.state}</span>}</>;
   return <li key={index}>{line.href?<a href={line.href} target="_blank" rel="noopener noreferrer">{body}</a>:<div>{body}</div>}</li>})}</ul></section>;
}
export default function AnswerEvidence({messageId,data,onAccessLost,onOpenSource,initialOpen=false}:{initialOpen?:boolean;messageId?:string;data?:Evidence;onAccessLost?:()=>void;onOpenSource?:(scope:WorkbenchId)=>void}){
 const [open,setOpen]=useState(initialOpen),[loaded,setLoaded]=useState<Evidence|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 // 按钮进入视口时先读取一次依据，以便直接显示来源数量；展开后再随窗口聚焦刷新。
 const root=useRef<HTMLDetailsElement>(null),[seen,setSeen]=useState(false);
 // 父组件每次渲染都会传入新的 onAccessLost；放进 ref，避免它变化时重复读取依据。
 const accessLost=useRef(onAccessLost);accessLost.current=onAccessLost;
 useEffect(()=>{const node=root.current;if(seen||data||!messageId||!node)return;
  if(typeof IntersectionObserver==='undefined'){setSeen(true);return;}
  const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setSeen(true);observer.disconnect();}},{rootMargin:'200px'});
  observer.observe(node);return()=>observer.disconnect();
 },[seen,data,messageId]);
 useEffect(()=>{if(!(open||seen)||data||!messageId)return;const controller=new AbortController();setError('');
  const read=()=>fetchJson<Evidence>(`/api/feedback/answers/${encodeURIComponent(messageId)}/evidence`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setLoaded(value)}).catch(e=>{if(controller.signal.aborted)return;setLoaded(null);
   // 后台预读用于显示数量、决定是否隐藏：失败时静默，按钮保持「来源」；用户展开后再按原流程报错或处理权限失效。
   if(!open)return;setError(e.message);if([401,403,404].includes(e.status))accessLost.current?.()});
  void read();if(open)window.addEventListener('focus',read);return()=>{controller.abort();window.removeEventListener('focus',read)};
 },[messageId,open,seen,data,retry]);
 const value=data??loaded,cards=value?sourceCards(value):[],count=cards.reduce((total,card)=>total+card.lines.length,0);
 // 对话里后台读完依据后，若没有任何来源、参考链接，也没有「未完成」「权限受限」要提醒，就不显示按钮：点开只会是一句空话。
 // 反馈详情等直接传入 data 的地方照常显示，供核对。
 if(!data&&loaded&&!count&&!loaded.denied_queries&&!loaded.failed_queries)return null;
 return <details ref={root} className="answer-evidence" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary aria-label={count?`查看来源，共 ${count} 项`:'查看来源'}>来源{count>0&&<span className="answer-evidence__count" aria-hidden="true">{count}</span>}</summary>{open&&<div className="answer-evidence-content">
 {!value&&!error&&<p role="status">正在读取依据…</p>}{error&&<p role="alert">{error}<button type="button" className="source-link" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
 {cards.map(card=><Card key={card.key} card={card} onOpen={onOpenSource&&card.kind==='results'?()=>onOpenSource(card.key as WorkbenchId):undefined}/>)}
 {cards.some(card=>card.when)&&<p>数据按查询时间为准，现在的记录可能已经更新。</p>}
 {Boolean(value?.sources.length)&&!cards.length&&<p>本轮只看了可查内容的目录，没有查到具体数据。</p>}
 {Boolean(value?.denied_queries)&&<p>本轮有 {value!.denied_queries} 次业务查询因权限受限。</p>}
 {Boolean(value?.failed_queries)&&<p>本轮有 {value!.failed_queries} 次业务查询未完成，可展开处理记录查看。</p>}
 {value?.no_business_calls&&<p>本轮未调用业务查询工具。</p>}
 {!value?.references?.length&&value?.state==='none'&&!value.no_business_calls&&!value.failed_queries&&!value.denied_queries&&<p>缺少可核对的业务查询记录。</p>}
 </div>}</details>;
}
