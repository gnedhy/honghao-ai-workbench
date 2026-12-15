import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {Suspense,useEffect,useRef,useState} from 'react';
import {ChevronRight,FileText,LoaderCircle,Terminal,MessageCircle} from 'lucide-react';
import {fetchExecution,type ConversationExecution} from '../api';
import type {ConversationMessage} from '../types';
import {taskStatusLabel} from '../taskPresentation';

import MessageBody from './LazyMessageBody';
import AnswerEvidence from './AnswerEvidence';
const chevron=<ChevronRight size={14} className="run-activity__chevron" aria-hidden="true"/>;
export function RunActivity({ownerId,message,liveRun,onAccessLost}:{ownerId:string;message:ConversationMessage;liveRun:ConversationExecution|null;onAccessLost:()=>void}) {
  const [loaded,setLoaded]=useState<ConversationExecution|null>(null);const [loading,setLoading]=useState(false);const [error,setError]=useState('');
  const read=useRef<AbortController|null>(null);
  useEffect(()=>()=>{read.current?.abort();read.current=null;},[]);
  if(liveRun?.phase==='ended'&&loaded?.event_seq!==liveRun.event_seq)setLoaded(liveRun);
  const run=liveRun??loaded;const status=run?.status??message.execution_status;
  const started=run?.started_at??message.execution_started_at;const ended=run?.ended_at??message.execution_ended_at;
  const duration=started&&ended?Date.parse(ended)-Date.parse(started):NaN;
  const seconds=Number.isFinite(duration)?Math.max(0,Math.round(duration/1000)):null;
  const active=status==='queued'||status==='running'||status==='waiting';
  const elapsed=seconds===null?'':seconds<1?' 不到 1 秒':seconds<60?` ${seconds} 秒`:` ${Math.floor(seconds/60)} 分 ${seconds%60} 秒`;
  const compacting=active&&run?.context_compacting&&!run.stop_requested;
  const webStep=run?.progress?.at(-1);
  const webLabel=webStep?.id==='public-web'?webStep.text:undefined;
  const label=status==='queued'?'排队中，可取消等待':active&&run?.stop_requested?'正在停止回复':status==='completed'?`用时${elapsed}`:status==='waiting'?'需要用户输入':active?run?.output?'正在回复':webLabel??(run?.thinking_started?'正在思考':run?.phase==='starting'?'准备回复':'正在处理'):status?taskStatusLabel(status):'处理记录';
  const progress:NonNullable<ConversationExecution['progress']>=[];
  for(const entry of run?.progress??[]){
    const last=entry.kind==='message'?progress.find(row=>row.kind==='message'&&row.id===entry.id):undefined;
    if(last)last.text=entry.replace?entry.text:last.text+entry.text;
    else progress.push({...entry});
  }
  const load=async()=>{
    read.current?.abort();const controller=new AbortController();read.current=controller;setLoading(true);setError('');
    try{const value=await fetchExecution(message.conversation_id,message.id,controller.signal,ownerId);if(!controller.signal.aborted){setLoaded(current=>current&&value&&current.event_seq>value.event_seq?current:value);if(!value)setError('该消息没有可读取的处理记录。');}}
    catch(failure){if(!controller.signal.aborted){if([401,403,404].includes((failure as {status?:number}).status??0))onAccessLost();else setError('处理记录读取失败，请重试。');}}
    finally{if(read.current===controller)setLoading(false);}
  };
  if(compacting)return <div className="conversation-retry conversation-compaction" role="status"><span><FileText size={14} aria-hidden="true"/>{message.mode==='work'?'正在精简上下文':'正在整理较早的对话…'}</span></div>;
  const references=active?Array.from(new Map((run?.progress??[]).flatMap(step=>step.references??[]).map(ref=>[ref.url,ref])).values()):[];
  return <><details className="run-activity" onToggle={event=>{if(event.currentTarget.open){if(!run&&!loading)void load();}else read.current?.abort();}}>
    <summary>{active?<LoaderCircle size={14} className="run-activity__spinner" aria-hidden="true"/>:null}<span className={active?"ui-shimmer-text":undefined}>{label}</span>{chevron}</summary>
    <div className="run-activity__content">
      {loading&&!run&&<WorkbenchLoading compact title="正在读取处理记录…"/>}
      {error&&<p role="alert">{error}<button className="secondary-button" type="button" onClick={()=>void load()}>重试读取</button></p>}
      {run&&<>
        {progress.length>0?<div className="run-activity__timeline">{progress.map(entry=>entry.kind==='message'?<div key={entry.seq}><Suspense fallback={<p>{entry.text}</p>}><MessageBody content={entry.text} pending/></Suspense></div>:entry.kind==='tool'&&entry.detail?<details className="run-activity__tool" key={entry.seq}><summary className="run-activity__action"><Terminal size={14} aria-hidden="true"/><span>{entry.text==='已执行命令'?'运行了命令':entry.text}</span>{chevron}</summary><pre className="run-activity__tool-detail">{entry.detail}</pre></details>:<p className="run-activity__action" key={entry.seq}>{entry.kind==='tool'?<Terminal size={14} aria-hidden="true"/>:<MessageCircle size={14} aria-hidden="true"/>}{entry.text}</p>)}</div>:<p className="run-activity__note">{active?'正在处理…':'本次没有可展示的过程记录。'}</p>}
        {run.stop_reason&&<p>{taskStatusLabel(run.status)}，已生成的内容保留。</p>}
        {message.mode==='work'&&run.context_compacting===false&&<p className="run-activity__note">已整理较早的上下文。</p>}
      </>}

    </div>
  </details>{references.length>0&&<AnswerEvidence initialOpen data={{state:'none',sources:[],references}}/>}</>;
}
