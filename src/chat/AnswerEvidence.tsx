import {useEffect,useRef,useState} from 'react';
import {ChevronDown,FileText} from 'lucide-react';
import {fetchJson} from '../api';
import type {WebReference,WorkbenchId} from '../types';
export type {WebReference};
import './AnswerEvidence.css';

export type Evidence={denied_queries?:number;failed_queries?:number;no_business_calls?:boolean;state:'none'|'complete'|'incomplete';references?:WebReference[];sources:{scope:WorkbenchId|'crm'|'mes';title:string;records:string;queried_at:string;price_dates:string[];units:string[];basis:string;coverage?:string;complete:boolean;inherited:boolean}[]};
export type Evaluation={expected:string;included_at:string};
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
 const value=data??loaded,count=value?value.sources.length+(value.references?.length||0):0;
 // 对话里后台读完依据后，若没有任何来源、参考链接，也没有「未完成」「权限受限」要提醒，就不显示按钮：点开只会是一句空话。
 // 反馈详情等直接传入 data 的地方照常显示，供核对。
 if(!data&&loaded&&!count&&!loaded.denied_queries&&!loaded.failed_queries)return null;
 return <details ref={root} className="answer-evidence" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary aria-label={count?`查看来源，共 ${count} 项`:'查看来源'}><FileText size={14}/>来源{count>0&&<span className="header-count answer-evidence__count" aria-hidden="true">{count}</span>}<ChevronDown size={14}/></summary>{open&&<div className="answer-evidence-content">
 {!value&&!error&&<p role="status">正在读取依据…</p>}{error&&<p role="alert">{error}<button type="button" className="source-link" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
 {value?.sources.map((source,i)=><section key={i}><strong>{source.title}{source.records&&` · ${source.records}`}</strong><small>{source.inherited?'沿用前文读取的依据':'回答时读取的记录'}</small><dl><div><dt>查询时间</dt><dd>{new Date(source.queried_at).toLocaleString('zh-CN',{hour12:false})}</dd></div>{source.price_dates.length>0&&<div><dt>价格日期</dt><dd>{source.price_dates.join('、')}</dd></div>}<div><dt>数据口径</dt><dd>{source.basis}</dd></div>{source.units.length>0&&<div><dt>计价单位</dt><dd>{source.units.join('、')}</dd></div>}</dl><p>{source.coverage==='partial'?'仅查询了部分范围，详细覆盖见数据口径。':source.coverage==='empty'?'本次在授权范围内未命中。':source.coverage==='unknown'?'现有记录无法确认查询覆盖范围。':source.complete?'这份依据对应当时读取的数据，当前记录可能已经更新。':'旧记录缺少完整查询结果，仅能确认来源，不能还原当时数值。'}</p>{onOpenSource&&source.scope!=='crm'&&source.scope!=='mes'&&<button className="source-link" type="button" onClick={()=>onOpenSource(source.scope as WorkbenchId)}>打开{source.title} ↗</button>}</section>)}
 {value?.references?.map(ref=><section key={ref.url}><a className="source-link" href={ref.url} target="_blank" rel="noopener noreferrer">{ref.title} ↗</a>{ref.site&&<small>{ref.site}{ref.date&&Number.isFinite(Date.parse(ref.date))?' · '+new Date(ref.date).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):''}</small>}</section>)}
 {Boolean(value?.denied_queries)&&<p>本轮有 {value!.denied_queries} 次业务查询因权限受限。</p>}
 {Boolean(value?.failed_queries)&&<p>本轮有 {value!.failed_queries} 次业务查询未完成，可展开处理记录查看。</p>}
 {value?.no_business_calls&&<p>本轮未调用业务查询工具。</p>}
 {!value?.references?.length&&value?.state==='none'&&!value.no_business_calls&&!value.failed_queries&&!value.denied_queries&&<p>缺少可核对的业务查询记录。</p>}
 </div>}</details>;
}
