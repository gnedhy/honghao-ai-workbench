import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {Fragment,Suspense,useEffect,useRef,useState} from 'react';
import {Check,ChevronDown,Database,FileText,Globe,Image,MessageCircle,Pencil} from '../icons';
import './thread.css';
import {fetchExecution,type ConversationExecution} from '../api';
import type {ConversationMessage} from '../types';
import {taskStatusLabel} from '../taskPresentation';

import MessageBody from './LazyMessageBody';
import AnswerEvidence from './AnswerEvidence';
import {foundNote,groupSteps,joinSteps,groupSummary,stepFailed,type RunStep,type StepGroup} from './runSteps';
// 进行中先全部显示，超过这么多行才把最早的收成一行，连这一行在内不再变高
const LIVE_ROWS=8;
// 做完的步骤改成完成的说法：正在核对 → 已核对
const doneText=(text:string)=>text.replace(/正在/g,'已');
/** 后台记的说法换成平常的话 */
const WORDS:Record<string,string>={已查询业务数据:'查了业务系统',业务查询未完成:'这次没查成',已搜索网页:'搜了网页',已读取网页:'读了网页',已查阅网页:'看了网页',网页工具未完成:'网页没打开',已搜索图片:'搜了图片',已执行命令:'运行了命令',命令执行失败:'命令没跑成',已修改文件:'改了文件',文件修改未完成:'文件没改成'};
const plain=(text:string)=>WORDS[text]??text;
const stepText=(step:RunStep)=>step.label??plain(step.text);
type StepState='current'|'stopped'|'failed'|'done';
/** 每一步前面的图标说明这一步在做哪类事 */
const MARKS:Record<string,typeof Check>={business:Database,web:Globe,image:Image,file:Pencil,read:FileText,chat:MessageCircle};
const DOING:Record<string,string>={business:'正在查记录',web:'正在搜网页',image:'正在找图片',file:'正在改文件',read:'正在读资料',chat:'正在翻以前的对话'};
const stepKind=(group:StepGroup)=>group.type&&MARKS[group.type]?group.type:/记忆|以前的对话|补充/.test(group.items[0].text)?'chat':/资料|文件/.test(group.items[0].text)?'read':'';
const mark=(group:StepGroup)=>{const Icon=MARKS[stepKind(group)]??Check;return <Icon size={17/* ds-allow: 尺寸照定稿 */} aria-hidden="true"/>;};
const chevron=<ChevronDown size={14} className="run-activity__chevron" aria-hidden="true"/>;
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
function StepRow({group,state,active}:{group:StepGroup;state:StepState;active:boolean}){
  const {items}=group;const last=items.at(-1)!;const many=items.length>1;const status=last.kind==='status'&&!last.id?.startsWith('query-');
  const summary=many&&!status?groupSummary(group):null;
  // 从第一次起就用统称，接着查时文字不变，只有数字滚动；具体查什么写在下面那句说明里
  const single=group.type!=='business'?stepText(last):last.kind==='tool'?plain(last.text):'正在查业务系统';
  // 只留最新一句，新的换掉旧的；做完后多次查询的结果在明细里逐条看
  const note=active||!many?group.notes.at(-1):undefined;
  const text=summary?plain(summary.text):(state==='current'||state==='stopped'?single:doneText(single));
  const line=<>{mark(group)}<span>{text}{summary&&<span className="run-activity__count"><RollingNumber value={summary.total}/> 次{summary.failed>0&&<span className="run-activity__failed">，<RollingNumber value={summary.failed}/> 次没成</span>}</span>}</span></>;
  if(last.answers)return <details className="run-activity__tool" open><summary className="run-activity__action" data-state={state}>{line}{chevron}</summary>
    <dl className="run-activity__answers">{last.answers.map((answer,index)=><Fragment key={index}><dt>{answer.label}</dt><dd data-skipped={answer.skipped||undefined}>{answer.value}{answer.note&&<small>{answer.note}</small>}</dd></Fragment>)}</dl>
  </details>;
  const row=!many&&!last.detail?<p className="run-activity__action" data-state={state}>{line}</p>:<details className="run-activity__tool"><summary className="run-activity__action" data-state={state}>{line}{chevron}</summary>
    {many?<div className="run-activity__group">{items.map((item,index)=>{
      const own:StepState=index===items.length-1&&(state==='current'||state==='stopped')?state:stepFailed(item)?'failed':'done';
      const row=<>{mark(group)}<span>{foundNote(group,item)??(own==='current'||own==='stopped'?stepText(item):doneText(stepText(item)))}</span></>;
      return item.detail?<details className="run-activity__tool" key={item.seq}><summary className="run-activity__action" data-state={own}>{row}{chevron}</summary><pre className="run-activity__tool-detail">{item.detail}</pre></details>
        :<p className="run-activity__action" data-state={own} key={item.seq}>{row}</p>;
    })}</div>:<pre className="run-activity__tool-detail">{last.detail}</pre>}
  </details>;
  return note?<div>{row}<p className="run-activity__found" key={note.id}>{note.text}</p></div>:row;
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
  const progress=joinSteps(run?.progress??[]);
  // 连续的同类动作合成一行，一行算一步
  const groups=groupSteps(progress);
  const steps=run?groups.length:message.execution_steps??0;
  const shown=choice??(active&&steps>0);
  useEffect(()=>{
    if(shown){wasShown.current=true;setClosing(false);return;}
    if(!wasShown.current)return;
    wasShown.current=false;setClosing(true);
    const timer=window.setTimeout(()=>setClosing(false),260);
    return ()=>window.clearTimeout(timer);
  },[shown]);
  const folded=choice===null&&status!=='waiting'&&(active||closing)&&groups.length>LIVE_ROWS?groups.length-LIVE_ROWS+1:0;
  const doing=DOING[groups.length?stepKind(groups.at(-1)!):''];
  const count=steps?` · ${steps} 步`:'';
  const label=status==='queued'?'排队中，轮到就开始':active&&run?.stop_requested?'正在停下':status==='completed'?`用时${elapsed}${count}`:status==='waiting'?'等你回答':active?run?.output?'正在写':webLabel??doing??(run?.thinking_started?'正在想':run?.phase==='starting'?'正在准备':'正在整理')
    :status==='stopped'?`停下了${count}`:status==='failed'||status==='blocked'?`没做完${count}`:status?taskStatusLabel(status)+count:`过程${count}`;
  const load=async()=>{
    read.current?.abort();const controller=new AbortController();read.current=controller;setLoading(true);setError('');
    try{const value=await fetchExecution(message.conversation_id,message.id,controller.signal,ownerId);if(!controller.signal.aborted){setLoaded(current=>current&&value&&current.event_seq>value.event_seq?current:value);if(!value)setError('没有留下过程');}}
    catch(failure){if(!controller.signal.aborted){if([401,403,404].includes((failure as {status?:number}).status??0))onAccessLost();else setError('过程没有打开，再点一次');}}
    finally{if(read.current===controller)setLoading(false);}
  };
  if(compacting)return <p className="thinking" role="status">正在整理前面聊的</p>;
  const references=active?Array.from(new Map((run?.progress??[]).flatMap(step=>step.references??[]).map(ref=>[ref.url,ref])).values()):[];
  const toggle=()=>{setChoice(!shown);if(shown)read.current?.abort();else if(!run&&!loading)void load();};
  // 查到数据后，回答写出来之前：查询那一行接着转，不另起一行，免得每查一次画面跳一下
  const composing=active&&!run?.output&&!run?.stop_requested&&/^note-.*-found$/.test(progress.at(-1)?.id??'');
  const working=composing||status==='waiting'||active&&!run?.output&&/正在/.test(progress.at(-1)?.text??'')&&progress.at(-1)?.kind!=='message';
  const row=(group:StepGroup,index:number)=>{
    const entry=group.items[0];
    if(entry.kind==='message')return <div className="run-activity__message" key={group.key}><Suspense fallback={<p>{entry.text}</p>}><MessageBody content={entry.text} pending/></Suspense></div>;
    const last=index===groups.length-1;
    const state:StepState=last&&working?'current':last&&!active&&status!=='completed'?'stopped':group.items.every(stepFailed)?'failed':'done';
    return <StepRow group={group} state={state} active={active} key={group.key}/>;
  };
  // 确实没有步骤可看时，这一行只写用时，不能点
  const bare=!active&&!steps&&!progress.length;
  return <><details className="run-activity" open={!bare&&(shown||closing)} data-busy={active&&status!=='waiting'||undefined} data-closing={!shown&&closing||undefined}>
    <summary aria-disabled={bare||undefined} onClick={event=>{event.preventDefault();if(!bare)toggle();}}><span>{label}</span>{!bare&&<ChevronDown size={16} aria-hidden="true"/>}</summary>
    <div className="run-activity__reveal"><div className="run-activity__content">
      {loading&&!run&&<WorkbenchLoading compact title="正在读过程"/>}
      {error&&<p role="alert">{error}<button className="reply-file-link" type="button" onClick={()=>void load()}>再试一次</button></p>}
      {run&&<>
        {progress.length>0?<div className="run-activity__timeline">{folded>0&&<button type="button" className="run-activity__earlier" onClick={()=>setChoice(true)}><Check size={17/* ds-allow: 尺寸照定稿 */} aria-hidden="true"/><span>前面 <RollingNumber value={folded}/> 步已做完</span>{chevron}</button>}{groups.map(row).slice(folded)}</div>:<p className="run-activity__note">{active?'正在做':'这次没有留下过程'}</p>}
                {message.mode==='work'&&run.context_compacting===false&&<p className="run-activity__note">聊得长了，前面的内容已经收拾成要点</p>}
      </>}
    </div></div>
  </details>{references.length>0&&<AnswerEvidence initialOpen data={{state:'none',sources:[],references}}/>}</>;
}
