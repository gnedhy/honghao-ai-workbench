import {useEffect,useState} from 'react';
import {ChevronDown,FileText} from 'lucide-react';
import {fetchJson} from '../api';
import type {WorkbenchId} from '../types';
import './AnswerEvidence.css';

export type Evidence={state:'none'|'complete'|'incomplete';references?:{url:string;title:string;site?:string}[];sources:{scope:WorkbenchId|'crm'|'mes';title:string;records:string;queried_at:string;price_dates:string[];units:string[];basis:string;complete:boolean;inherited:boolean}[]};
export type Evaluation={expected:string;included_at:string};
export default function AnswerEvidence({messageId,data,onAccessLost,onOpenSource}:{messageId?:string;data?:Evidence;onAccessLost?:()=>void;onOpenSource?:(scope:WorkbenchId)=>void}){
 const [open,setOpen]=useState(false),[loaded,setLoaded]=useState<Evidence|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{if(!open||data||!messageId)return;const controller=new AbortController();setLoaded(null);setError('');
  const read=()=>fetchJson<Evidence>(`/api/feedback/answers/${encodeURIComponent(messageId)}/evidence`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setLoaded(value)}).catch(e=>{if(controller.signal.aborted)return;setLoaded(null);setError(e.message);if([401,403,404].includes(e.status))onAccessLost?.()});
  void read();window.addEventListener('focus',read);return()=>{controller.abort();window.removeEventListener('focus',read)};
 },[messageId,open,data,retry,onAccessLost]);
 const value=data??loaded;
 return <details className="answer-evidence" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary><FileText size={14}/>查看依据{value&&<small>{value.sources.length+(value.references?.length||0)} 项来源</small>}<ChevronDown size={13}/></summary>{open&&<div className="answer-evidence-content">
 {!value&&!error&&<p role="status">正在读取依据…</p>}{error&&<p role="alert">{error}<button type="button" className="source-link" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
 {value?.sources.map((source,i)=><section key={i}><strong>{source.title}{source.records&&` · ${source.records}`}</strong><small>{source.inherited?'沿用前文读取的依据':'回答时读取的记录'}</small><dl><div><dt>查询时间</dt><dd>{new Date(source.queried_at).toLocaleString('zh-CN',{hour12:false})}</dd></div>{source.price_dates.length>0&&<div><dt>价格日期</dt><dd>{source.price_dates.join('、')}</dd></div>}<div><dt>数据口径</dt><dd>{source.basis}</dd></div>{source.units.length>0&&<div><dt>计价单位</dt><dd>{source.units.join('、')}</dd></div>}</dl><p>{source.complete?'这份依据对应当时读取的数据，当前记录可能已经更新。':'旧记录缺少完整查询结果，仅能确认来源，不能还原当时数值。'}</p>{onOpenSource&&source.scope!=='crm'&&source.scope!=='mes'&&<button className="source-link" type="button" onClick={()=>onOpenSource(source.scope as WorkbenchId)}>打开{source.title} ↗</button>}</section>)}
 {value?.references?.map(ref=><section key={ref.url}><a className="source-link" href={ref.url} target="_blank" rel="noopener noreferrer">{ref.title} ↗</a>{ref.site&&<small>{ref.site}</small>}</section>)}
 {!value?.references?.length&&value?.state==='none'&&<p>本回答没有可核对的业务读取记录，不代表已验证数据。</p>}
 </div>}</details>;
}
