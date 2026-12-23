import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {Fragment,Suspense,useEffect,useRef,useState} from 'react';
import {Check,ChevronRight,FileText,LoaderCircle,Minus} from 'lucide-react';
import {fetchExecution,type ConversationExecution} from '../api';
import type {ConversationMessage} from '../types';
import {taskStatusLabel} from '../taskPresentation';

import MessageBody from './LazyMessageBody';
import AnswerEvidence from './AnswerEvidence';
import {groupSteps,groupSummary,stepFailed,type RunStep,type StepGroup} from './runSteps';
// 进行中先全部显示，超过这么多行才把最早的收成一行，连这一行在内不再变高
const LIVE_ROWS=8;
// 做完的步骤改成完成的说法：正在核对 → 已核对
const doneText=(text:string)=>text.replace(/正在/g,'已');
const stepText=(step:RunStep)=>step.label??(step.text==='已执行命令'?'运行了命令':step.text);
type StepState='current'|'stopped'|'failed'|'done';
const stepMark=(state:StepState)=>state==='current'?<LoaderCircle size={14} className="run-activity__spinner" aria-hidden="true"/>:state==='done'?<Check size={14} aria-hidden="true"/>:<Minus size={14} aria-hidden="true"/>;
const chevron=<ChevronRight size={14} className="run-activity__chevron" aria-hidden="true"/>;
// 数字变了就把旧数字向上滚走，新数字从下面滚进来；文字不动。
// 每次滚动 340ms，再停一下让人看清；这期间来的数先攒着，到点直接滚到最新的，不逐个递进
const ROLL_INTERVAL=600;
function RollingNumber({value}:{value:number}){
  const [shown,setShown]=useState<{now:number;before?:number}>({now:value});
  const rolledAt=useRef(-ROLL_INTERVAL);
  useEffect(()=>{
    if(shown.now===value)return;
    const timer=window.setTimeout(()=>{rolledAt.current=performance.now();setShown({now:value,before:shown.now});},Math.max(0,rolledAt.current+ROLL_INTERVAL-performance.now()));
    return ()=>window.clearTimeout(timer);
  },[value,shown.now]);
  return <span className="run-activity__roll" data-rolling={shown.before===undefined?undefined:''}>
    {shown.before!==undefined&&<span className="run-activity__roll-before" key={'before-'+shown.now} aria-hidden="true">{shown.before}</span>}
    <span className="run-activity__roll-now" key={shown.now}>{shown.now}</span>
  </span>;
}
function StepRow({group,state,work}:{group:StepGroup;state:StepState;work:boolean}){
  const {items}=group;const last=items.at(-1)!;const many=items.length>1;const status=last.kind==='status'&&!last.id?.startsWith('query-');
  const summary=many&&!status?groupSummary(group):null;
  // 工作里从第一次起就用统称，接着查时文字不变，只有数字滚动
  const single=work&&group.type==='business'&&last.kind==='tool'?last.text:stepText(last);
  const text=summary?.text==='已执行命令'?'运行了命令':summary?.text??(state==='current'||state==='stopped'?single:doneText(single));
  const line=<>{stepMark(state)}<span>{text}{summary&&<span className="run-activity__count">共 <RollingNumber value={summary.total}/> 次{summary.failed>0&&<span className="run-activity__failed">，<RollingNumber value={summary.failed}/> 次未完成</span>}</span>}</span></>;
  if(last.answers)return <details className="run-activity__tool" open><summary className="run-activity__action" data-state={state}>{line}{chevron}</summary>
    <dl className="run-activity__answers">{last.answers.map((answer,index)=><Fragment key={index}><dt>{answer.label}</dt><dd data-skipped={answer.skipped||undefined}>{answer.value}{answer.note&&<small>{answer.note}</small>}</dd></Fragment>)}</dl>
  </details>;
  if(!many&&!last.detail)return <p className="run-activity__action" data-state={state}>{line}</p>;
  return <details className="run-activity__tool"><summary className="run-activity__action" data-state={state}>{line}{chevron}</summary>
    {many?<div className="run-activity__group">{items.map((item,index)=>{
      const own:StepState=index===items.length-1&&(state==='current'||state==='stopped')?state:stepFailed(item)?'failed':'done';
      const row=<>{stepMark(own)}<span>{own==='current'||own==='stopped'?stepText(item):doneText(stepText(item))}</span></>;
      return item.detail?<details className="run-activity__tool" key={item.seq}><summary className="run-activity__action" data-state={own}>{row}{chevron}</summary><pre className="run-activity__tool-detail">{item.detail}</pre></details>
        :<p className="run-activity__action" data-state={own} key={item.seq}>{row}</p>;
    })}</div>:<pre className="run-activity__tool-detail">{last.detail}</pre>}
  </details>;
}
export function RunActivity({ownerId,message,liveRun,onAccessLost}:{ownerId:string;message:ConversationMessage;liveRun:ConversationExecution|null;onAccessLost:()=>void}) {
  const [loaded,setLoaded]=useState<ConversationExecution|null>(null);const [loading,setLoading]=useState(false);const [error,setError]=useState('');
  // 没点过时：有步骤就边做边显示，答完自动收起；点过以后听用户的
  const [choice,setChoice]=useState<boolean|null>(null);const [closing,setClosing]=useState(false);const wasShown=useRef(false);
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
  const progress:NonNullable<ConversationExecution['progress']>=[];
  for(const entry of run?.progress??[]){
    const last=entry.kind==='message'?progress.find(row=>row.kind==='message'&&row.id===entry.id):undefined;
    const looked=entry.id?.startsWith('memory-')?progress.findIndex(row=>row.id===entry.id):-1;
    const query=entry.kind==='tool'&&entry.id?progress.findIndex(row=>row.id==='query-'+entry.id):-1;
    if(last)last.text=entry.replace?entry.text:last.text+entry.text;
    else if(looked>=0)progress[looked]={...entry,seq:progress[looked].seq}; // 正在查阅记忆 → 已查阅记忆
    else if(query>=0)progress[query]={...entry}; // 正在查询 → 已查询，留在原位
    else progress.push({...entry});
  }
  // 连续的同类动作合成一行；查询前后的说明文字不算步骤
  const groups=groupSteps(progress);
  const countSteps=(rows:StepGroup[])=>rows.filter(group=>!group.items[0].id?.startsWith('note-')).length;
  const steps=run?countSteps(groups):message.execution_steps??0;
  const shown=choice??(active&&steps>0);
  useEffect(()=>{
    if(shown){wasShown.current=true;setClosing(false);return;}
    if(!wasShown.current)return;
    wasShown.current=false;setClosing(true);
    const timer=window.setTimeout(()=>setClosing(false),260);
    return ()=>window.clearTimeout(timer);
  },[shown]);
  const folded=choice===null&&status!=='waiting'&&(active||closing)&&groups.length>LIVE_ROWS?groups.length-LIVE_ROWS+1:0;
  const earlier=countSteps(groups.slice(0,folded));const hidden=earlier?folded:0;
  const label=status==='queued'?'排队中，可取消等待':active&&run?.stop_requested?'正在停止回复':status==='completed'?`用时${elapsed}${steps?` · ${steps} 步`:''}`:status==='waiting'?'需要用户输入':active?run?.output?'正在回复':webLabel??(run?.thinking_started?'正在思考':run?.phase==='starting'?'准备回复':'正在处理'):status?taskStatusLabel(status):'处理记录';
  const load=async()=>{
    read.current?.abort();const controller=new AbortController();read.current=controller;setLoading(true);setError('');
    try{const value=await fetchExecution(message.conversation_id,message.id,controller.signal,ownerId);if(!controller.signal.aborted){setLoaded(current=>current&&value&&current.event_seq>value.event_seq?current:value);if(!value)setError('该消息没有可读取的处理记录。');}}
    catch(failure){if(!controller.signal.aborted){if([401,403,404].includes((failure as {status?:number}).status??0))onAccessLost();else setError('处理记录读取失败，请重试。');}}
    finally{if(read.current===controller)setLoading(false);}
  };
  if(compacting)return <div className="conversation-retry conversation-compaction" role="status"><span><FileText size={14} aria-hidden="true"/>{message.mode==='work'?'正在精简上下文':'正在整理较早的对话…'}</span></div>;
  const references=active?Array.from(new Map((run?.progress??[]).flatMap(step=>step.references??[]).map(ref=>[ref.url,ref])).values()):[];
  const toggle=()=>{setChoice(!shown);if(shown)read.current?.abort();else if(!run&&!loading)void load();};
  // 查到数据后，回答写出来之前
  const composing=active&&!run?.output&&!run?.stop_requested&&/^note-.*-found$/.test(progress.at(-1)?.id??'');
  const working=composing||status==='waiting'||active&&!run?.output&&/正在/.test(progress.at(-1)?.text??'')&&progress.at(-1)?.kind!=='message';
  const row=(group:StepGroup,index:number)=>{
    const entry=group.items[0];
    if(entry.kind==='message')return <div className="run-activity__message" key={group.key}><Suspense fallback={<p>{entry.text}</p>}><MessageBody content={entry.text} pending/></Suspense></div>;
    const last=index===groups.length-1;
    const state:StepState=last&&working&&!composing?'current':last&&!active&&status!=='completed'?'stopped':group.items.every(stepFailed)?'failed':'done';
    return <StepRow group={group} state={state} work={message.mode==='work'} key={group.key}/>;
  };
  return <><details className="run-activity" open={shown||closing} data-closing={!shown&&closing||undefined}>
    <summary onClick={event=>{event.preventDefault();toggle();}}>{active&&!(shown&&working)?<LoaderCircle size={14} className="run-activity__spinner" aria-hidden="true"/>:null}<span className={active?"ui-shimmer-text":undefined}>{label}</span>{chevron}</summary>
    <div className="run-activity__reveal"><div className="run-activity__content">
      {loading&&!run&&<WorkbenchLoading compact title="正在读取处理记录…"/>}
      {error&&<p role="alert">{error}<button className="secondary-button" type="button" onClick={()=>void load()}>重试读取</button></p>}
      {run&&<>
        {progress.length>0?<div className="run-activity__timeline">{hidden>0&&<button type="button" className="run-activity__earlier" onClick={()=>setChoice(true)}><Check size={14} aria-hidden="true"/><span>已完成前 <RollingNumber value={earlier}/> 步</span>{chevron}</button>}{groups.map(row).slice(hidden)}{composing&&<p className="run-activity__action" data-state="current"><LoaderCircle size={14} className="run-activity__spinner" aria-hidden="true"/><span>正在整理回答</span></p>}</div>:<p className="run-activity__note">{active?'正在处理…':'本次没有可展示的过程记录。'}</p>}
        {run.stop_reason&&<p>{taskStatusLabel(run.status)}，已生成的内容保留。</p>}
        {message.mode==='work'&&run.context_compacting===false&&<p className="run-activity__note">已整理较早的上下文。</p>}
      </>}
    </div></div>
  </details>{references.length>0&&<AnswerEvidence initialOpen data={{state:'none',sources:[],references}}/>}</>;
}
