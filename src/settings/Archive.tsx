import {Suspense,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {fetchMessages,type ConversationUpdate} from '../api';
import MessageBody from '../chat/LazyMessageBody';
import {loadingText,messageText} from '../chat/messagePresentation';
import {splitQuote} from '../chat/quoted';
import {FileVersions} from '../chat/WorkspaceFiles';
import {MoreMenu} from '../components/MoreMenu';
import {useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {ArchiveBox,ChevronDown,ChevronUp,RotateCw,Search,X} from '../icons';
import {ModuleAccess} from '../moduleAccess';
import {previewLines} from '../personalization/previewText';
import type {Conversation,ConversationMessage,Project} from '../types';
import {Extra,Fail,None,Sure,Tools,Wait,Warn} from './frame';
import {say,sayBad} from './stack';
import {useStack} from './ui';
import './archive.css';

export type ConversationManagementProps={
  ownerId:string;conversations:Conversation[];projects:Project[];state:'loading'|'ready'|'error';
  onUpdate:(row:Conversation,changes:ConversationUpdate)=>Promise<boolean>;
  onDelete:(row:Conversation)=>Promise<boolean>;
  onRetry:()=>Promise<void>;onAccessLost:(error:unknown)=>boolean;
};
/** 近 11 个月的不写年份，不会和今年同月的弄混 */
const recent=(date:Date)=>Date.now()-date.getTime()<335*864e5;
const dayText=(value:string)=>{const date=new Date(value),pad=(part:number)=>String(part).padStart(2,'0');return `${recent(date)?'':`${date.getFullYear()}-`}${pad(date.getMonth()+1)}-${pad(date.getDate())}`;};
const timeOf=(row:Conversation)=>row.last_message_at??'';
/** 这周的放一起，往前按月分。 */
const groupOf=(value:string)=>{
  if(!value)return '更早';
  const date=new Date(value),week=new Date();week.setHours(0,0,0,0);week.setDate(week.getDate()-(week.getDay()+6)%7);
  return date>=week?'本周':`${recent(date)?'':`${date.getFullYear()} 年 `}${date.getMonth()+1} 月`;
};
const cut=(text:string,length:number)=>text.length>length?`${text.slice(0,length).replace(/[\s，。、；：,.;:]+$/,'')}…`:text;
const LATER=4;
const UNSURE='操作结果无法确认，列表已重新读取，请核对后重试。正在运行的聊天需先停止。';
const GONE='聊天记录将永久删除，无法恢复。';

/** 归档的聊天：左边挑一个，右边看个大概，再决定恢复还是删掉。 */
export function ArchivedChats({ownerId,conversations,projects,state,onUpdate,onDelete,onRetry,onAccessLost}:ConversationManagementProps) {
  const {busy,setBusy,top,push,pop}=useStack(),phone=useSheetMode();
  const [query,setQuery]=useState(''),[opened,setOpened]=useState<string|null>(null),[reading,setReading]=useState(false);
  const [deleting,setDeleting]=useState<Conversation|null>(null),[clearing,setClearing]=useState<Conversation[]|null>(null),[progress,setProgress]=useState<{at:number;total:number}|null>(null),[stopping,setStopping]=useState(false);
  const working=useRef(false),stop=useRef(false);
  useEffect(()=>{stop.current=false;return()=>{stop.current=true;};},[]);
  const typed=query.trim(),word=typed.toLocaleLowerCase(),rows=conversations.filter(row=>row.archived).sort((a,b)=>timeOf(b).localeCompare(timeOf(a))),shown=rows.filter(row=>row.title.toLocaleLowerCase().includes(word)),removable=shown.filter(row=>row.owner_id===ownerId);
  const picked=phone?rows.find(row=>row.id===top?.arg):shown.find(row=>row.id===opened)??shown[0];
  const gone=phone&&!!top&&!picked;useEffect(()=>{if(gone)pop(true);},[gone,pop]);
  const run=async(work:()=>Promise<void>)=>{
    if(working.current)return;
    working.current=true;setBusy(true);
    try{await work();}catch{sayBad(UNSURE);}finally{working.current=false;setBusy(false);}
  };
  // 做完以后接着看下面一个
  const next=(row:Conversation)=>{const at=shown.indexOf(row);setOpened((shown[at+1]??shown[at-1])?.id??null);};
  const restore=(row:Conversation)=>run(async()=>{
    if(!await onUpdate(row,{archived:false}))return;
    if(row===picked)next(row);
    toast('已恢复到侧栏',{action:{label:'撤销',onClick:()=>void onUpdate({...row,archived:false,revision:row.revision+1},{archived:true}).catch(()=>sayBad(UNSURE))}});
  });
  const remove=(row:Conversation)=>run(async()=>{try{if(await onDelete(row)){if(row===picked)next(row);say('已永久删除');}}finally{setDeleting(null);}});
  const clear=(targets:Conversation[])=>run(async()=>{
    stop.current=false;setStopping(false);setClearing(null);setOpened(null);
    let done=0,failed=0;
    // 一个个删，保留归属和运行中的检查；删不掉的跳过，接着删别的
    for(const row of targets){
      if(stop.current)break;
      setProgress({at:done+failed+1,total:targets.length});
      try{await onDelete(row);done++;}catch{failed++;}
    }
    setProgress(null);
    const left=targets.length-done-failed;
    (failed?sayBad:say)(`${left?`已停止，删除了 ${done} 个，其余保留`:`已删除 ${done} 个`}${failed?`；${failed} 个未删除，正在运行的需先停止`:''}`);
  });
  const again=()=>{setReading(true);void onRetry().catch(()=>{}).finally(()=>setReading(false));};
  const about=(row:Conversation)=>[row.mode==='work'?'AI工作':'聊天',projects.find(project=>project.id===row.project_id)?.title].filter(Boolean).join(' · ');
  const mark=(title:string):ReactNode=>{const at=word?title.toLocaleLowerCase().indexOf(word):-1;return at<0?title:<>{title.slice(0,at)}<mark>{title.slice(at,at+word.length)}</mark>{title.slice(at+word.length)}</>;};
  const wipe=word?`删除这 ${removable.length} 个`:'全部删除';
  const dialogs=<>{deleting&&<Sure title={`永久删除「${cut(deleting.title,24)}」？`} note={`${GONE}AI 生成的成果和你上传的文件仍保留在资料库。`} yes="永久删除" busy={busy} onClose={()=>setDeleting(null)} onYes={()=>void remove(deleting)}/>}
    {clearing&&<Sure title={word?`永久删除名称包含「${typed}」的 ${clearing.length} 个聊天？`:`永久删除全部 ${clearing.length} 个归档的聊天？`} note={`${GONE}AI 生成的成果、你上传的文件和未归档的聊天不受影响。`} yes="永久删除" onClose={()=>setClearing(null)} onYes={()=>void clear(clearing)}/>}</>;
  if(phone&&top)return picked?<div className="sx-page ar-detail"><div><h2>{picked.title}</h2><small>{[about(picked),picked.last_message_at&&dayText(picked.last_message_at)].filter(Boolean).join(' · ')}</small></div>
    <section className="sx-card"><Look key={picked.id} row={picked} ownerId={ownerId} onAccessLost={onAccessLost}/></section>
    <footer>{picked.owner_id===ownerId?<><button type="button" className="sx-btn" disabled={busy} onClick={()=>setDeleting(picked)}>永久删除</button><button type="button" className="sx-btn is-main" disabled={busy} onClick={()=>void restore(picked)}>恢复</button></>:<small>此聊天属于其他成员，仅可查看</small>}</footer>{dialogs}</div>:null;
  if(state==='loading'&&!conversations.length)return <div className="sx-card sx-fill"><Wait>正在读取归档的聊天</Wait></div>;
  if(state==='error'&&!rows.length)return <div className="sx-card sx-fill"><Fail title="归档的聊天无法读取" onAction={again}/></div>;
  if(!rows.length)return <div className="sx-card sx-fill"><None icon={ArchiveBox} title="暂无归档的聊天" note="在侧栏聊天的「更多」中选择「归档」，即可在此查看"/></div>;
  let group='';
  const list=<div className="ar-list">
    <label className="ar-find"><Search size={18} aria-hidden="true"/><input type="search" aria-label="搜索聊天名称" placeholder="搜索聊天名称" value={query} disabled={busy} onChange={event=>{setQuery(event.target.value);setOpened(null);}}/>{query&&<button type="button" aria-label="清空搜索" onClick={()=>setQuery('')}><X size={16}/></button>}</label>
    <div className="ar-rows">{shown.map(row=>{const now=groupOf(timeOf(row)),first=now!==group;group=now;return [first&&!word&&<small key={now}>{now}</small>,
      <div key={row.id} className="ar-row" data-on={!phone&&row===picked||undefined}><button type="button" aria-current={!phone&&row===picked||undefined} onClick={()=>phone?push({id:'chat',arg:row.id,title:''}):setOpened(row.id)}><span title={row.title}>{mark(row.title)}</span><time>{row.last_message_at&&dayText(row.last_message_at)}</time><small>{about(row)}</small></button>
        {!phone&&row.owner_id===ownerId&&<span><button type="button" disabled={busy} aria-label={`恢复：${row.title}`} onClick={()=>void restore(row)}>恢复</button><button type="button" disabled={busy} aria-label={`永久删除：${row.title}`} onClick={()=>setDeleting(row)}>删除</button></span>}</div>];})}
      {!shown.length&&phone&&<None title="没有符合的聊天" note="可更换关键词后再搜索"/>}</div></div>;
  return <div className="sx-page sx-page--fill">
    <Extra>{rows.length} 个</Extra>
    <Tools>{phone?<MoreMenu label="更多" align="r" options={[{value:'again',label:'刷新'},...(removable.length&&!progress?[{value:'wipe',label:wipe}]:[])]} onSelect={value=>value==='again'?again():setClearing(removable)}/>
      :<><button type="button" className="sx-icon" aria-label="刷新" title="刷新" disabled={busy||reading} onClick={again}><RotateCw size={18} className={reading?'sx-spin':''}/></button>{removable.length>0&&!progress&&<button type="button" className="sx-btn" disabled={busy||state==='loading'} onClick={()=>setClearing(removable)}>{wipe}</button>}</>}</Tools>
    {state==='error'&&<Warn action="重新加载" onAction={again}>归档的聊天无法更新，当前显示的是上次读取的内容。</Warn>}
    {progress&&phone?<div className="sx-card ar-progress"><Progress {...progress} stopping={stopping} onStop={()=>{stop.current=true;setStopping(true);}}/></div>
      :phone?list:<div className="sx-card ar">{list}<div className="ar-look">{progress?<div className="ar-progress"><Progress {...progress} stopping={stopping} onStop={()=>{stop.current=true;setStopping(true);}}/></div>
        :picked?<><header><div><h3>{picked.title}</h3><small>{[about(picked),picked.last_message_at&&dayText(picked.last_message_at)].filter(Boolean).join(' · ')}</small></div>{picked.owner_id===ownerId?<><button type="button" className="sx-btn" disabled={busy} onClick={()=>void restore(picked)}>恢复</button><button type="button" className="sx-btn" disabled={busy} onClick={()=>setDeleting(picked)}>永久删除</button></>:<small>仅可查看</small>}</header><Look key={picked.id} row={picked} ownerId={ownerId} onAccessLost={onAccessLost}/></>
        :<None icon={Search} title="没有符合的聊天" note="可更换关键词后再搜索"/>}</div></div>}
    {dialogs}
  </div>;
}
const Progress=({at,total,stopping,onStop}:{at:number;total:number;stopping:boolean;onStop:()=>void})=><div role="status"><h3>正在删除 {at} / {total}</h3><p>已删除的无法恢复。停止后，未删除的会保留。</p><i><b style={{width:`${at/total*100}%`}}/></i><button type="button" className="sx-btn" disabled={stopping} onClick={onStop}>{stopping?'正在停止':'停止'}</button></div>;

/** 一个聊天的大概：第一个问题、回复开头、后续提问；点「查看全部」看完整内容。 */
function Look({row,ownerId,onAccessLost}:{row:Conversation;ownerId:string;onAccessLost:(error:unknown)=>boolean}) {
  const {library}=useContext(ModuleAccess),[messages,setMessages]=useState<ConversationMessage[]|null>(null),[failed,setFailed]=useState(false),[again,setAgain]=useState(0),[whole,setWhole]=useState(false),box=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const controller=new AbortController();setFailed(false);
    void fetchMessages(row.id,controller.signal,ownerId).then(value=>{if(!controller.signal.aborted)setMessages(value);}).catch(reason=>{if(!controller.signal.aborted){onAccessLost(reason);setFailed(true);}});
    return()=>controller.abort();
  },[row.id,ownerId,again,onAccessLost]);
  if(failed)return <Fail title="聊天内容无法读取" onAction={()=>setAgain(value=>value+1)}/>;
  if(!messages)return <Wait/>;
  if(!messages.length)return <None title="此聊天没有内容"/>;
  const asks=messages.filter(message=>message.role!=='assistant'&&message.role!=='tool'),later=asks.slice(1,1+LATER),reply=messages.find(message=>message.role==='assistant');
  const said=(message:ConversationMessage)=>splitQuote(messageText(message)).text;
  const files=(message:ConversationMessage)=>!library?null:message.role==='assistant'
    ?message.run_id?<FileVersions key={message.run_id} owner={ownerId} runId={message.run_id} terminal onAccessLost={onAccessLost}/>:null
    :message.file_ids?.length?<FileVersions key={message.id} owner={ownerId} ids={message.file_ids} onAccessLost={onAccessLost}/>:null;
  return <><div ref={box} className="ar-text" tabIndex={-1}>{whole?messages.map(message=>message.role==='assistant'||message.role==='tool'
      ?<div key={message.id} className="st-md"><Suspense fallback={<p>{loadingText(message.content)}</p>}><MessageBody pending still content={message.content} sentAt={message.created_at}>{files(message)}</MessageBody></Suspense></div>
      :<div key={message.id}><p className="ar-said">{said(message)}</p>{files(message)}</div>)
    :<>{asks[0]&&<p className="ar-said">{cut(said(asks[0]),120)}</p>}{reply&&<p className="ar-reply">{previewLines(loadingText(reply.content).replace(/^\s*\|.*$/gm,''),16).join(' ').replace(/([，。、；：！？]) /g,'$1')}</p>}
      {later.length>0&&<div className="ar-later"><small>后续提问</small>{later.map(message=><p key={message.id}>{cut(said(message),60)}</p>)}{asks.length>1+LATER&&<small>另有 {asks.length-1-LATER} 个问题</small>}</div>}</>}</div>
    <button type="button" className="ar-whole" aria-expanded={whole} onClick={()=>{setWhole(!whole);if(box.current)box.current.scrollTop=0;}}>{whole?<>收起<ChevronUp size={16}/></>:<>查看全部<ChevronDown size={16}/></>}</button></>;
}
