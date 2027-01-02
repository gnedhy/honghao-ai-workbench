// AI工作的任务详情：外框和团队工作同一个。看做到哪了，回答、停止、退回、通过、接着做都在这里。
import {Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState,type KeyboardEvent} from 'react';
import {fetchMessages,steerExecution,type ConversationExecution,type TaskRun} from '../api';
import {fetchJson,workspaceJson} from '../api';
import {createClientId} from '../clientId';
import {Answer} from '../chat/ChatWork';
import {ExecutionQuestion} from '../chat/ExecutionQuestion';
import FilePreview,{useFileActions} from '../chat/FilePreview';
import MessageBody from '../chat/LazyMessageBody';
import {hasFace,readFace} from '../chat/fileContent';
import {fileName,formatOf,momentText,previewUrl,sizeText} from '../chat/fileFacts';
import {listFileVersions,type FileVersion} from '../chat/fileVersions';
import {besidesPlan,planParts} from '../chat/plans';
import {groupSteps,stepFailed,groupSummary,joinSteps} from '../chat/runSteps';
import {useConversationExecution} from '../chat/useConversationExecution';
import {useTaskRuns} from '../chat/useTaskRuns';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {DoneButton} from '../components/DoneButton';
import {fileGlyph} from '../components/FileIcons';
import {useUnsavedChanges} from '../components/Interaction';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {useSheetDrag,useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {Check,FileText,Talk,MoreDots,RotateCw,X} from '../icons';
import type {ConversationMessage} from '../types';
import {historyOf,lineOf,planSteps,type AiMove,type AiRow,whenText} from './aiState';
import {longReason} from '../taskPresentation';
import {useCardDialog} from './cardDialog';
import {StageMark} from './workManagementShared';
import './workManagementTask.css';
import './aiWork.css';

type Lost=(error:unknown)=>boolean;
const gone=(error:unknown)=>[401,403].includes((error as {status?:number}).status??0);
const entered=(event:KeyboardEvent)=>event.key==='Enter'&&!event.nativeEvent.isComposing&&!event.shiftKey;
export type AiTaskActions={
  /** 开始、继续、停止、通过。成了返回 true。 */onMove:(row:AiRow,move:AiMove)=>Promise<boolean>;
  /** 说一句，马上接着做 */onTell:(row:AiRow,text:string,mode:'default'|'plan'|'execute',run?:string)=>Promise<boolean>;
  onExtend:(row:AiRow,text:string,answer:string,files:string[])=>void;onSource:(row:AiRow)=>void;onReload:()=>Promise<void>;onLost:Lost};

export function AiTask({row,owner,source,chat,library,actions,onClose}:{row:AiRow;owner:string;/** 来自哪段聊天 */source:string;/** 聊天能不能用 */chat:boolean;library:boolean;actions:AiTaskActions;onClose:()=>void}) {
  const {task,state}=row,phone=useSheetMode(),writable=chat&&row.mine;
  const [held,setHeld]=useState<AiRow|null>(null),shown=held??row,at=shown.state;
  const [mode,setMode]=useState<'back'|'change'|null>(null),[said,setSaid]=useState(''),[line,setLine]=useState(''),[busy,setBusy]=useState(false);
  const history=useTaskRuns(task.id,error=>void actions.onLost(error),owner),runs=history.rows.filter(run=>run.task_id===task.id),latest=runs.find(run=>run.phase!=='ended')??runs.at(-1);
  // 说过的话：换了一次运行就重读
  const [messages,setMessages]=useState<ConversationMessage[]>([]),[failed,setFailed]=useState(false),[turn,setTurn]=useState(0);
  const lost=useRef(actions.onLost);lost.current=actions.onLost;
  useEffect(()=>{const stop=new AbortController();setFailed(false);
    fetchMessages(task.conversation_id,stop.signal,owner).then(rows=>{if(!stop.signal.aborted)setMessages(rows.filter(item=>item.task_id===task.id||item.run_id));}).catch(error=>{if(!stop.signal.aborted&&!(gone(error)&&lost.current(error)))setFailed(true);});
    return()=>stop.abort();},[task.conversation_id,task.id,owner,latest?.id,latest?.phase,turn]);
  const reload=useRef(()=>{});reload.current=()=>{history.reload();void actions.onReload().catch(()=>{});};
  const live=useConversationExecution(owner,task.conversation_id,latest?.input_message_id,()=>reload.current(),error=>void actions.onLost(error)),run:ConversationExecution|null=live.run&&live.run.id===latest?.id?live.run:null;
  const first=messages.find(item=>item.task_id===task.id&&item.role==='user'),answers=useMemo(()=>new Map(messages.filter(item=>item.role==='assistant'&&item.run_id).map(item=>[item.run_id!,item])),[messages]);
  const answer=latest?answers.get(latest.id):undefined,plan=answer?.plan??(state==='plan'?run?.plan:null),written=answer?.content??latest?.output??'';
  const result=plan?besidesPlan(written,plan)??written:written;
  const lines=useMemo(()=>historyOf(runs,messages),[runs,messages]);

  /* —— 做出来的文件 —— */
  const files=useRunFiles(library&&(at==='review'||at==='done')?task.latest_run:null,owner,actions.onLost),fileActions=useFileActions(owner,actions.onLost),[open,setOpen]=useState<FileVersion|null>(null),[old,setOld]=useState<TaskRun|null>(null);

  /* —— 开和关 —— */
  const {dialog,panel,lit,place,shut}=useCardDialog({id:task.id,phone,onClose});
  useLayoutEffect(place,[place,shown.stage,mode]);
  const leave=useUnsavedChanges(Boolean(said.trim()||line.trim()),false,'','workbench-before-leave',{title:'写的内容还没提交',confirm:'不要了',cancel:'接着写'});
  const out=async()=>{if(await leave.request())shut();},cancel=async()=>{if(await leave.request()){setSaid('');setMode(null);}};
  const drag=useSheetDrag(()=>panel.current,()=>void out());
  const enter=(next:'back'|'change')=>{setMode(next);requestAnimationFrame(()=>panel.current?.querySelector('textarea')?.focus({preventScroll:true}));};
  /** 按钮打完勾之前，面板停在原来的样子 */
  const hold=async(act:()=>Promise<boolean>)=>{setHeld(row);setBusy(true);const done=await act();setBusy(false);if(!done)setHeld(null);else{setSaid('');setLine('');}return done;};
  const stop=async()=>{setBusy(true);if(await actions.onMove(row,'stop')){setLine('');reload.current();}setBusy(false);};

  /* —— 说一句 —— */
  const question=at==='ask'?run?.question:null,single=question?.questions.length===1?question.questions[0]:null,[keep,setKeep]=useState(false);
  const reply=async(values:Record<string,string[]>)=>{
    try{await fetchJson(`/api/conversations/${task.conversation_id}/executions/${run!.id}/answer`,workspaceJson('POST',{question_id:question!.id,answers:values,remember:keep},owner));toast('AI 接着做了');live.reconcile();await actions.onReload();return true;}
    catch(error){if(!actions.onLost(error))toast((error as {status?:number}).status===409?'这个问题已经回答过了':'回答还没送到，再试一次',{tone:'error'});return false;}
  };
  const steer=async()=>{
    const text=line.trim();if(!text||!run)return;setBusy(true);
    try{await steerExecution(task.conversation_id,run.id,text,createClientId(),owner);setLine('');setTurn(n=>n+1);toast('AI 收到了');}
    catch(error){if(!actions.onLost(error))toast('没有送到，再试一次',{tone:'error'});}
    finally{setBusy(false);}
  };
  const extend=()=>{const text=line.trim();if(!text)return;setLine('');shut();actions.onExtend(row,text,result,files.map(file=>file.id));};
  const input=(hint:string,onEnter:()=>void)=><label className="wd-log"><input aria-label={hint} placeholder={hint} maxLength={4000} enterKeyHint="send" autoComplete="off" value={line} disabled={busy} onChange={event=>setLine(event.target.value)} onKeyDown={event=>{if(entered(event)){event.preventDefault();onEnter();}}}/></label>;
  const main=(word:string,act:()=>Promise<boolean>,disabled=false)=><DoneButton disabled={busy||disabled} onDo={()=>hold(act)} onDone={shut}>{word}</DoneButton>;
  const press=()=>panel.current?.querySelector<HTMLButtonElement>('.wd-foot .done-button')?.click();
  const footer=!row.mine?null:!chat&&at!=='review'?<footer className="wd-foot"><p className="wd-none">聊天现在用不了，稍后再来处理</p></footer>
    :at==='new'?<footer className="wd-foot is-even">{main('开始任务',()=>actions.onMove(row,'start'))}</footer>
    :at==='queue'?<footer className="wd-foot is-even"><button type="button" disabled={busy||!latest} onClick={()=>void stop()}>取消排队</button></footer>
    :at==='run'?<footer className="wd-foot">{input('补充一句',()=>void steer())}{line.trim()?<button type="button" className="is-main" disabled={busy} onClick={()=>void steer()}>发送</button>:<button type="button" disabled={busy||!latest||Boolean(run?.stop_requested)} onClick={()=>void stop()}>{run?.stop_requested?'正在停':'停止'}</button>}</footer>
    :at==='ask'?!question||single?<footer className="wd-foot">{input('回答 AI',press)}{main('发送',()=>reply({[single!.id]:[line.trim()]}),!line.trim()||!single)}</footer>:null
    :at==='plan'?<footer className="wd-foot is-even"><button type="button" disabled={busy} onClick={()=>enter('change')}>改计划</button>{main('开始做',()=>actions.onTell(row,'','execute',latest?.id),!latest)}</footer>
    :at==='review'?<footer className="wd-foot is-even">{chat&&<button type="button" disabled={busy} onClick={()=>enter('back')}>退回</button>}{main('通过',()=>actions.onMove(row,'accept'))}</footer>
    :at==='done'?<footer className="wd-foot">{input('接着让 AI 做什么',extend)}<button type="button" className="is-main" disabled={busy||!line.trim()} onClick={extend}>延伸任务</button></footer>
    :<footer className="wd-foot">{input('补充一句，不写也行',press)}{main('继续做',()=>line.trim()?actions.onTell(row,line.trim(),'default'):actions.onMove(row,'resume'))}</footer>;
  const steps=run&&(at==='run'||at==='ask'||at==='fail'||at==='stop')?groupSteps(joinSteps(run.progress??[])).filter(step=>step.type||step.items[0].kind!=='message'):[];
  const why=at==='ask'?single?single.question:question?'':run||live.error?task.question??'AI 在等你回答':task.question??'':at==='plan'?'计划写好了，看过再开始。':at==='fail'?longReason(task.stop_reason):'';
  const list=plan&&at==='plan'?planSteps(planParts(plan).body):null;
  const more=[...(chat?[{value:'source',label:'看来源聊天',icon:<Talk size={20}/>}]:[]),{value:'again',label:'重新读取',icon:<RotateCw size={20}/>}];
  return <dialog ref={dialog} className="wd is-ai" aria-label={row.title} onCancel={event=>{event.preventDefault();if(event.target===event.currentTarget)void(mode?cancel():out());}} onClick={event=>{if(event.target===event.currentTarget)void out();}}>
    <div ref={lit} className="wd-lit" aria-hidden="true" inert/>
    <div ref={panel} className="wd-panel" tabIndex={-1}>
      <header className="wd-head" {...(phone?drag:{})}>{mode?<b>{mode==='back'?'退回':'改计划'}</b>:<span className="wd-stage"><StageMark stage={shown.stage} dot/>{shown.stage}{at==='queue'?<em>排队中</em>:at==='stop'?<em>已停止</em>:null}</span>}
        <span>{!mode&&<WorkbenchOptionMenu label="更多" value="" className="wd-more" align="r" display={<MoreDots size={20}/>} options={more} onSelect={value=>{if(value==='source'){shut();actions.onSource(row);}else{history.reload();live.reconcile();setTurn(n=>n+1);void actions.onReload().then(()=>toast('已经是最新的'),()=>toast('没刷新出来，再试一次',{tone:'error'}));}}}/>}<button type="button" aria-label="关闭" onClick={()=>void(mode?cancel():out())}><X size={20}/></button></span></header>
      {mode?<><div className="wd-body"><h2>{row.title}</h2><section><h3>要改哪里</h3><textarea aria-label="要改哪里" placeholder="写清要改什么，AI 照着改" maxLength={4000} value={said} disabled={busy} onChange={event=>setSaid(event.target.value)}/></section></div>
        <footer className="wd-foot"><button type="button" onClick={()=>void cancel()}>取消</button>{mode==='back'?main('退回给 AI',()=>actions.onTell(row,said.trim(),'default'),!said.trim()):main('让 AI 改计划',()=>actions.onTell(row,said.trim(),'plan'),!said.trim())}</footer></>
      :<><div className="wd-body"><h2>{row.title}</h2>
        <div className="wd-chips">{row.project&&<span className="wd-chip">{row.project}</span>}{source&&(chat?<button type="button" className="wd-chip" onClick={()=>{shut();actions.onSource(row);}}><span>{`来自聊天「${source}」`}</span></button>:<span className="wd-chip"><span>{`来自聊天「${source}」`}</span></span>)}{!row.mine&&<span className="wd-chip">只能看</span>}</div>
        <p className="wd-by">{momentText(task.created_at)+' 交给 AI'}</p>
        {why&&<section><h3>待跟进原因</h3><p className="wd-text">{why}</p>{single&&<Choices options={(single.options??[]).map(option=>option.label)} value={line} disabled={busy} remember={question!.can_remember?keep:undefined} onRemember={setKeep} onPick={setLine} onYours={()=>void hold(()=>reply({[single.id]:[]})).then(done=>done&&shut())}/>}</section>}
        {question&&!single&&writable&&<section><h3>待跟进原因</h3><div className="chat-work"><ExecutionQuestion key={question.id} run={run!} owner={owner} bare onAnswered={()=>{live.reconcile();void actions.onReload().catch(()=>{});}} onAccessLost={actions.onLost}/></div></section>}
        {(at==='review'||at==='done')&&<section className="wd-box"><h3>完成情况<small>{latest?.ended_at?whenText(latest.ended_at):''}</small></h3>
          {result?<Answer><Suspense fallback={result}><MessageBody pending still content={result}/></Suspense></Answer>:failed?null:history.state==='ready'&&latest?<p className="wd-none">没有写说明</p>:<Waiting/>}
          <Results files={files} owner={owner} onOpen={setOpen}/></section>}
        {at==='plan'&&<section><h3>计划</h3>{list?<ol className="wd-plan">{list.map((text,index)=><li key={index}>{text}</li>)}</ol>:plan?<Suspense fallback={plan}><MessageBody pending still content={plan}/></Suspense>:<Waiting/>}</section>}
        <section><h3>要求</h3><Suspense fallback={<p>{task.objective}</p>}><MessageBody pending still content={first?.content??task.objective}/></Suspense></section>
        {steps.length>0&&<section><h3>步骤</h3>{steps.map((step,index)=>{const last=index===steps.length-1,now=at==='run'&&last,{text}=groupSummary(step),done=!now&&!step.items.every(stepFailed)&&(!last||text.startsWith('已')); // 停在半路的那一步没有做完
          return <div key={step.key} className="wd-step" data-done={done||undefined}>{now?<i className="ai-ring" role="img" aria-label="正在做"/>:done?<i><Check size={12/* ds-allow: 尺寸照定稿 */}/></i>:<i/>}<span className="wd-step__text">{text}</span></div>;})}</section>}
        {at==='run'&&!steps.length&&<section><h3>步骤</h3><div className="wd-step"><i className="ai-ring" role="img" aria-label="正在做"/><span className="wd-step__text">{lineOf(row)}</span></div></section>}
        {lines.length>0&&<section><h3>进展</h3><ol className="wd-logs">{lines.map((entry,index)=><li key={index}><i/><div>{entry.run&&entry.run.id!==latest?.id?<button type="button" className="ai-log" data-tooltip="看这一次写的" onClick={()=>setOld(entry.run!)}>{entry.text}</button>:<span>{entry.text}</span>}</div><time>{whenText(entry.at)}</time></li>)}</ol></section>}
        {(failed||history.state==='error')&&<p className="ai-failed" role="alert">前面说过的没读出来<button type="button" onClick={()=>{history.reload();setTurn(n=>n+1);}}>再试</button></p>}
      </div>{footer}</>}
    </div>
    {open&&<FilePreview plain key={open.id} file={open} owner={owner} actions={fileActions} onAccessLost={actions.onLost} onClose={()=>setOpen(null)}/>}
    {old&&<OldRun run={old} library={library} answer={answers.get(old.id)?.content??old.output} title={row.title} owner={owner} onOpen={setOpen} onLost={actions.onLost} onClose={()=>setOld(null)}/>}
    {leave.confirmation}
  </dialog>;
}

const Waiting=()=><p className="ai-waiting" role="status" aria-label="正在读取"><i/><i/></p>;
/** 问的有现成的选项：点了就写进下面的输入框 */
function Choices({options,value,disabled,remember,onRemember,onPick,onYours}:{options:string[];value:string;disabled:boolean;remember?:boolean;onRemember:(on:boolean)=>void;onPick:(text:string)=>void;onYours:()=>void}) {
  return <><div className="ai-choices">{options.map(option=><button key={option} type="button" aria-pressed={value===option} disabled={disabled} onClick={()=>onPick(value===option?'':option)}>{option}</button>)}<button type="button" disabled={disabled} onClick={onYours}>你来定</button></div>
    {remember!==undefined&&<button type="button" className="ai-keep" role="checkbox" aria-checked={remember} onClick={()=>onRemember(!remember)}><i>{remember&&<Check size={12/* ds-allow: 尺寸照定稿 */}/>}</i>以后都按这个</button>}</>;
}
function useRunFiles(run:string|null,owner:string,onLost:Lost) {
  const [rows,setRows]=useState<FileVersion[]>([]),lost=useRef(onLost);lost.current=onLost;
  useEffect(()=>{setRows([]);if(!run)return;const stop=new AbortController();
    listFileVersions('run_id='+encodeURIComponent(run),owner,stop.signal).then(files=>{if(!stop.signal.aborted)setRows(files);}).catch(error=>{if(!stop.signal.aborted)lost.current(error);});return()=>stop.abort();},[run,owner]);
  return rows;
}
/** 成果：先看到第一个文件的开头，下面一行一个文件 */
function Results({files,owner,onOpen}:{files:FileVersion[];owner:string;onOpen:(file:FileVersion)=>void}) {
  const face=files.find(file=>hasFace(file)||fileGlyph(formatOf(file))==='image'),box=useRef<HTMLSpanElement>(null),[ready,setReady]=useState(false),image=face&&fileGlyph(formatOf(face))==='image';
  useEffect(()=>{setReady(false);if(!face||image)return;let on=true;void readFace(face,owner).then(part=>{if(on&&part?.childNodes.length){box.current?.replaceChildren(part.cloneNode(true));setReady(true);}});return()=>{on=false;};},[face,image,owner]);
  if(!files.length)return null;
  return <div className="ai-results">{face&&<button type="button" className="ai-face" data-kind={formatOf(face)} data-ready={ready||undefined} aria-label={'打开'+fileName(face.path)} onClick={()=>onOpen(face)}>{image?<img src={previewUrl(face,owner)} alt="" onLoad={()=>setReady(true)}/>:<span ref={box} className={'file-text is-'+formatOf(face)}/>}</button>}
    {files.map(file=><button key={file.id} type="button" className="ai-file" onClick={()=>onOpen(file)}><FileText size={16}/><b>{fileName(file.path)}</b><em>{sizeText(file.size_bytes)}</em><s>打开</s></button>)}</div>;
}
/** 前几次写的：从进展里点开看 */
function OldRun({run,answer,title,owner,library,onOpen,onLost,onClose}:{run:TaskRun;answer:string;title:string;owner:string;library:boolean;onOpen:(file:FileVersion)=>void;onLost:Lost;onClose:()=>void}) {
  const files=useRunFiles(library?run.id:null,owner,onLost);
  return <DialogPane label={title+'，以前写的'} className="file-pane is-plain ai-old" onClose={onClose} header={close=><><FileText size={20}/><b>{title}</b><em>{run.ended_at?momentText(run.ended_at):''}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
    <div className="pane__body" tabIndex={0}><Suspense fallback={answer}><MessageBody pending still content={answer||'这一次没有写下内容。'}/></Suspense><Results files={files} owner={owner} onOpen={onOpen}/></div></DialogPane>;
}
