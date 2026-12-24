import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowUpRight,Award,Database,FileText,Globe} from 'lucide-react';
import {fetchJson} from '../api';
import type {WebReference,WorkbenchId} from '../types';
export type {WebReference};
import './AnswerEvidence.css';

export type Evidence={denied_queries?:number;failed_queries?:number;no_business_calls?:boolean;state:'none'|'complete'|'incomplete';references?:WebReference[];sources:{scope:WorkbenchId|'crm'|'mes';title:string;/** 查的是什么，例如「拜访记录」 */subject?:string;records:string;queried_at:string;price_dates:string[];units:string[];basis:string;coverage?:string;complete:boolean;inherited:boolean}[]};
export type Evaluation={expected:string;included_at:string};
type Source=Evidence['sources'][number];
const STATES:Record<string,string>={complete:'已取全',empty:'没有匹配记录',partial:'只查了一部分',ambiguous_customer:'客户没有确定',customer_not_found:'没找到这个客户'};
const time=(value:string)=>new Date(value).toLocaleString('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const day=(value?:string)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric'}):'';
/** 所有来源共用的一行：图标、名称、范围、时间，右侧是状态或打开箭头。新增来源类型时只填这些内容，不另写排版。 */
function SourceRow({icon,name,scope,when,state,warn,href,onOpen}:{icon:ReactNode;name:string;scope?:string;when?:string;state?:string;warn?:boolean;href?:string;onOpen?:()=>void}){
 const body=<><span className="answer-source__icon" aria-hidden="true">{icon}</span><span className="answer-source__main"><strong>{name}</strong>{(scope||when)&&<span className="answer-source__meta">{scope&&<span>{scope}</span>}{when&&<span>{when}</span>}</span>}</span>{(state||href||onOpen)&&<span className="answer-source__side">{state&&<span data-warn={warn||undefined}>{state}</span>}{(href||onOpen)&&<ArrowUpRight size={14} aria-hidden="true"/>}</span>}</>;
 return <li>{href?<a className="answer-source" href={href} target="_blank" rel="noopener noreferrer">{body}</a>:onOpen?<button type="button" className="answer-source" onClick={onOpen}>{body}</button>:<div className="answer-source">{body}</div>}</li>;
}
function sourceRow(source:Source,onOpenSource?:(scope:WorkbenchId)=>void){
 const {scope,subject,coverage,complete}=source,system=scope==='crm'||scope==='mes';
 // AI成果共享的范围以查询对象开头，名称里已经有了就不再重复
 const range=subject&&source.records.startsWith(subject)?source.records.slice(subject.length).replace(/^ · /,''):source.records;
 return {icon:system?<Database size={16}/>:<Award size={16}/>,name:[source.title,subject].filter(Boolean).join(' · '),scope:range,
  when:time(source.queried_at)+' 查询'+(source.inherited?' · 沿用前文':''),
  state:!complete?'数值无法还原':coverage?STATES[coverage]??'范围没有确认':'',warn:!complete||!!coverage&&coverage!=='complete'&&coverage!=='empty',
  onOpen:onOpenSource&&!system?()=>onOpenSource(scope as WorkbenchId):undefined};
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
 const value=data??loaded,count=value?value.sources.length+(value.references?.length||0):0;
 // 对话里后台读完依据后，若没有任何来源、参考链接，也没有「未完成」「权限受限」要提醒，就不显示按钮：点开只会是一句空话。
 // 反馈详情等直接传入 data 的地方照常显示，供核对。
 if(!data&&loaded&&!count&&!loaded.denied_queries&&!loaded.failed_queries)return null;
 return <details ref={root} className="answer-evidence" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary aria-label={count?`查看来源，共 ${count} 项`:'查看来源'}>来源{count>0&&<span className="answer-evidence__count" aria-hidden="true">{count}</span>}</summary>{open&&<div className="answer-evidence-content">
 {!value&&!error&&<p role="status">正在读取依据…</p>}{error&&<p role="alert">{error}<button type="button" className="source-link" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
 {count>0&&<ul>{value!.sources.map((source,index)=><SourceRow key={index} {...sourceRow(source,onOpenSource)}/>)}
  {value!.references?.map(ref=><SourceRow key={ref.url} href={ref.url} name={ref.title} icon={ref.site?<Globe size={16}/>:<FileText size={16}/>} scope={ref.site??'资料库文件'} when={day(ref.date)}/>)}</ul>}
 {Boolean(value?.sources.length)&&<p>数据按查询时间为准，现在的记录可能已经更新。</p>}
 {Boolean(value?.denied_queries)&&<p>本轮有 {value!.denied_queries} 次业务查询因权限受限。</p>}
 {Boolean(value?.failed_queries)&&<p>本轮有 {value!.failed_queries} 次业务查询未完成，可展开处理记录查看。</p>}
 {value?.no_business_calls&&<p>本轮未调用业务查询工具。</p>}
 {!value?.references?.length&&value?.state==='none'&&!value.no_business_calls&&!value.failed_queries&&!value.denied_queries&&<p>缺少可核对的业务查询记录。</p>}
 </div>}</details>;
}
