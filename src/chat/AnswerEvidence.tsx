import {lessMotion} from '../motion';
import {useEffect,useRef,useState} from 'react';
import {Award,Database,FileText,Globe,MessageCircle} from '../icons';
import {fetchJson} from '../api';
import type {PastChat,WebReference,WorkbenchId} from '../types';
export type {WebReference};
import {sourceCards,type Evidence} from './sourceCards';
export type {Evidence};

export type Evaluation={expected:string;included_at:string};
const ICONS={system:Database,results:Award,web:Globe,file:FileText};
export default function AnswerEvidence({chats=[],openable,onOpenChat,messageId,data,onAccessLost,onOpenSource,initialOpen=false}:{/** 这次翻看过的以前对话 */chats?:PastChat[];openable?:(id:string)=>boolean;onOpenChat?:(id:string)=>void;initialOpen?:boolean;messageId?:string;data?:Evidence;onAccessLost?:()=>void;onOpenSource?:(scope:WorkbenchId)=>void}){
 const [open,setOpen]=useState(initialOpen),[loaded,setLoaded]=useState<Evidence|null>(null),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 // 按钮进入视口时先读取一次依据，以便直接显示来源数量；展开后再随窗口聚焦刷新。
 const root=useRef<HTMLButtonElement>(null),[seen,setSeen]=useState(false);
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
 const value=data??loaded,cards=value?sourceCards(value):[],count=cards.reduce((total,card)=>total+card.lines.length,chats.length);
 // 对话里后台读完依据后，若没有任何来源、参考链接，也没有「未完成」「权限受限」要提醒，就不显示按钮：点开只会是一句空话。
 // 反馈详情等直接传入 data 的地方照常显示，供核对。
 if(!data&&loaded&&!count&&!loaded.denied_queries&&!loaded.failed_queries)return null;
 return <><button ref={root} type="button" className="answer-evidence" aria-expanded={open} aria-label={count?`查看来源，共 ${count} 项`:'查看来源'} onClick={()=>{setOpen(value=>!value);
   // 展开以后刚好露出来就行，不把这条回答推走
   if(!open)setTimeout(()=>{const list=root.current?.parentElement?.querySelector('.answer-sources'),page=root.current?.closest<HTMLElement>('.work-thread__messages');if(!list||!page)return;const over=list.getBoundingClientRect().bottom+20-page.getBoundingClientRect().bottom;if(over>0)page.scrollBy({top:over,behavior:lessMotion()?'instant':'smooth'});},lessMotion()?0:260);
  }}>来源{count>0&&` ${count}`}</button>{open&&<div className="answer-sources">
  {count>0&&<ul>{cards.flatMap(card=>{const Icon=ICONS[card.kind];return card.lines.map((line,index)=>{
    const body=<><Icon size={20} aria-hidden="true"/><span><b title={line.name}>{line.name}</b><small>{[card.kind!=='web'&&card.title,line.scope,line.count&&`${line.count} 次`,line.state,card.when].filter(Boolean).join(' · ')}</small></span></>;
    return <li key={card.key+index}>{line.href?<a href={line.href} target="_blank" rel="noopener noreferrer">{body}</a>:onOpenSource&&card.kind==='results'?<button type="button" onClick={()=>onOpenSource(card.key as WorkbenchId)}>{body}</button>:<div>{body}</div>}</li>;});})}{chats.map(chat=>{const body=<><MessageCircle size={20} aria-hidden="true"/><span><b title={chat.title}>{chat.title}</b><small>聊天 · {chat.date.replace(new Date().getFullYear()+'-','')}</small></span></>;return <li key={chat.id}>{openable?.(chat.id)?<button type="button" onClick={()=>onOpenChat?.(chat.id)}>{body}</button>:<div>{body}</div>}</li>;})}</ul>}
  {!value&&!error&&Boolean(messageId)&&<p role="status">正在读取来源…</p>}{error&&<p role="alert">{error}<button type="button" onClick={()=>setRetry(n=>n+1)}>重试</button></p>}
  {count>0&&<p>内容按查询时间为准，现在可能已经更新</p>}
  {Boolean(value?.sources.length)&&!cards.length&&<p>这次只看了能查哪些内容，没有查到具体数据。</p>}
  {Boolean(value?.denied_queries)&&<p>有 {value!.denied_queries} 次查询因为没有权限没查成。</p>}
  {Boolean(value?.failed_queries)&&<p>有 {value!.failed_queries} 次查询没有完成，可以展开上面的过程看。</p>}
  {value?.no_business_calls&&<p>这次没有查业务系统。</p>}
  {!value?.references?.length&&value?.state==='none'&&!value.no_business_calls&&!value.failed_queries&&!value.denied_queries&&<p>没有可以核对的查询记录。</p>}
 </div>}</>;
}
