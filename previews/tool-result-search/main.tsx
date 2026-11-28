import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowUpRight, Database, Search, X} from 'lucide-react';
import {RunActivity} from '../../src/chat/RunActivity';
import AnswerEvidence, {type Evidence} from '../../src/chat/AnswerEvidence';
import MessageBody from '../../src/chat/MessageBody';
import type {ConversationExecution} from '../../src/api';
import type {ConversationMessage} from '../../src/types';
import sample from './example.json';
import '../../src/styles.css';
import './preview.css';

const run = {...sample.run, progress:sample.progress, output:sample.answer} as ConversationExecution;
const message:ConversationMessage = {id:run.input_message_id, conversation_id:run.conversation_id,
  mode:'work', content:sample.question, created_at:run.started_at!, task_id:run.task_id, task_status:'completed'};
const evidence = sample.evidence as Evidence;
const source = evidence.sources[0];
const queryEvent = sample.progress.find(entry => entry.seq === sample.querySeq)!;
const searchable = [source.title,source.records,source.basis,queryEvent.detail].join(' ').toLowerCase();
const time = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(source.queried_at));

function Preview(){
  const [query,setQuery]=useState(source.records);
  const dialog=useRef<HTMLDialogElement>(null);
  const history=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const found=Boolean(query.trim()) && searchable.includes(query.trim().toLowerCase());
  const openSearch=()=>{dialog.current?.showModal();input.current?.select();};
  useEffect(()=>{openSearch();},[]);
  function locate(){
    dialog.current?.close();
    const group=history.current!.querySelector<HTMLDetailsElement>('details.run-activity')!;
    group.open=true;
    const target=[...group.querySelectorAll<HTMLDetailsElement>('details.run-activity__tool')]
      .find(el=>el.querySelector('pre')?.textContent===queryEvent.detail);
    if(!target)return;
    target.open=true;
    target.querySelector('summary')?.focus({preventScroll:true});
    target.scrollIntoView({block:'center',behavior:'instant'});
  }
  return <div className="record-preview">
    <header className="record-bar"><div><strong>{sample.title}</strong><small>工作会话 · 搜索交互预览</small></div>
      <button type="button" className="secondary-button" onClick={openSearch}><Search size={16}/>搜索记录</button></header>
    <main className="record-thread"><p className="record-question">{sample.question}</p>
      <div ref={history}><RunActivity ownerId="preview" liveRun={run} message={message} onAccessLost={()=>{}}/></div>
      <MessageBody content={sample.answer} pending/><AnswerEvidence data={evidence}/>
    </main>
    <dialog className="global-search-dialog" aria-label="搜索查询记录" ref={dialog} onClick={e=>{if(e.target===dialog.current)dialog.current.close();}}>
      <section className="global-search"><div className="global-search__input-row"><Search size={18}/>
        <input ref={input} value={query} maxLength={128} aria-label="搜索工具查询记录" placeholder="搜索原料、价格或来源" onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing && found){e.preventDefault();locate();}}}/>
        <button className="icon-button" aria-label="关闭搜索" onClick={()=>dialog.current?.close()}><X size={17}/></button></div>
        <div className="global-search__scope-row"><strong>工具查询记录</strong><span role="status">{found?'1 条结果':'0 条结果'}</span></div>
        <div className="global-search__results"><div>{found?<button type="button" onClick={locate}>
          <span className="global-search__result-icon"><Database size={16}/></span>
          <span className="global-search__result-copy"><strong>{source.title} · {source.records.toLowerCase().includes(query.trim().toLowerCase()) ? <mark>{source.records}</mark> : source.records}</strong><small>{sample.title} · {time}</small></span>
          <ArrowUpRight size={15} aria-label="定位到查询"/></button>:
          <div className="global-search__empty"><Search size={18}/><strong>{query.trim()?'没有匹配的查询记录':'输入原料、价格或来源'}</strong></div>}</div></div>
      </section>
    </dialog>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);
