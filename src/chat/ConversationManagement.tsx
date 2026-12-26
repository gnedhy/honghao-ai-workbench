import {Suspense,useContext,useEffect,useRef,useState} from 'react';
import {ArrowLeft,Search,Archive,BriefcaseBusiness,Eye,MessageCircle,RefreshCw,Trash2,Undo2} from 'lucide-react';
import {fetchMessages,type ConversationUpdate} from '../api';
import type {Conversation,ConversationMessage,Project} from '../types';
import {ModuleAccess} from '../moduleAccess';
import {SearchField} from '../components/SearchField';
import {DiscardChangesDialog} from '../components/Interaction';
import {EmptyState,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {useSheetMode} from '../components/sheet';
import {loadingText,messageText} from './messagePresentation';
import {UserMessage} from './UserMessage';
import {FileVersions} from './WorkspaceFiles';
import MessageBody from './LazyMessageBody';
import './ConversationManagement.css';

export type ConversationManagementProps={
  ownerId:string;conversations:Conversation[];projects:Project[];state:'loading'|'ready'|'error';
  onUpdate:(row:Conversation,changes:ConversationUpdate)=>Promise<boolean>;
  onDelete:(row:Conversation)=>Promise<boolean>;
  onRetry:()=>Promise<void>;onAccessLost:(error:unknown)=>boolean;onBusy:(value:boolean)=>void;
};
const dayText=(value:string)=>{const date=new Date(value);return `${date.getFullYear()===new Date().getFullYear()?'':`${date.getFullYear()}年`}${date.getMonth()+1}月${date.getDate()}日`;};

/** 没点「查看内容」时垫在后面的淡淡一段对话：右边是提问，左边是回复；中间让给按钮 */
const BUBBLE='rgb(var(--c-surface-container-high))',REPLY='rgb(var(--c-surface-container))';
const ASKS=[[232,40,48],[312,230,40],[272,522,40],[200,676,48],[296,872,40]];
const LINES=[[112,300],[134,392],[156,356],[178,190],[296,340],[318,392],[340,230],[588,372],[610,392],[632,248],[750,320],[772,392],[794,360],[816,160]];
// 画得比窗格更高，按宽度铺满，两边不会被裁
const COVER=<svg viewBox="0 0 480 960" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><radialGradient id="archive-fade" gradientUnits="userSpaceOnUse" cx="240" cy="480" r="300"><stop offset=".2" stopColor="black"/><stop offset="1" stopColor="white"/></radialGradient><mask id="archive-mask"><rect width="480" height="960" fill="url(#archive-fade)"/></mask></defs>
  <g mask="url(#archive-mask)"><g fill={BUBBLE}>{ASKS.map(([x,y,height])=><rect key={y} x={x} y={y} width={456-x} height={height} rx="16"/>)}</g>
    <g fill={REPLY}>{LINES.map(([y,width])=><rect key={y} x="24" y={y} width={width} height="10" rx="5"/>)}<rect x="24" y="374" width="220" height="68" rx="12"/></g></g>
</svg>;

/** 已归档会话：电脑上左边标题、右边内容；手机上先列表、再内容。内容默认遮着，点「查看内容」才读取。 */
export default function ConversationManagement({ownerId,conversations,projects,state,onUpdate,onDelete,onRetry,onAccessLost,onBusy}:ConversationManagementProps){
  const phone=useSheetMode();const access=useContext(ModuleAccess);
  const [query,setQuery]=useState('');const [selected,setSelected]=useState<string|null>(null);const [opened,setOpened]=useState(false);const [viewing,setViewing]=useState<string|null>(null);const content=useRef<HTMLDivElement>(null);
  const [deleting,setDeleting]=useState<string|null>(null);const [saving,setSaving]=useState(false);
  const busy=useRef(false);const heading=useRef<HTMLHeadingElement>(null);const list=useRef<HTMLDivElement>(null);
  const [clearing,setClearing]=useState<Conversation[]|null>(null);const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
  const stop=useRef(false);const [stopping,setStopping]=useState(false);
  const [error,setError]=useState('');const [notice,setNotice]=useState('');
  const [messages,setMessages]=useState<ConversationMessage[]>([]);
  const [readState,setReadState]=useState<'loading'|'ready'|'error'>('loading');
  const [readRevision,setReadRevision]=useState(0);
  const rows=[...conversations].reverse().filter(row=>row.archived);
  const visible=rows.filter(row=>row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const removable=visible.filter(row=>row.owner_id===ownerId);
  // 打开的那条恢复或删除后，同一位置上的就是相邻一条；一开始位置是 0，也就是默认打开第一条
  const place=useRef(0);const index=visible.findIndex(row=>row.id===selected);
  const current=visible[index<0?Math.min(place.current,visible.length-1):index];
  const currentId=current?.id??null;
  // 全部删除时列表逐条变短，等删完再读内容，不为中间每一条都发请求
  const showing=progress||phone&&!opened?null:currentId;
  // 换一条会话就重新遮上，不自动读内容
  const reading=showing&&showing===viewing?showing:null;
  useEffect(()=>{if(index>=0)place.current=index;else setSelected(currentId);},[index,currentId]);
  const previewMessages=messages.filter(message=>message.conversation_id===reading);
  const meta=(row:Conversation)=>[projects.find(project=>project.id===row.project_id)?.title,row.last_message_at&&dayText(row.last_message_at)].filter(Boolean).join(' · ');
  useEffect(()=>{if(phone&&opened)heading.current?.focus({preventScroll:true});},[phone,opened]);
  useEffect(()=>{
    if(!reading)return;
    const controller=new AbortController();setReadState('loading');
    void fetchMessages(reading,controller.signal,ownerId).then(values=>{
      if(!controller.signal.aborted){setMessages(values);setReadState('ready');}
    }).catch(reason=>{if(!controller.signal.aborted){if(onAccessLost(reason))setMessages([]);setReadState('error');}});
    return()=>controller.abort();
  },[reading,ownerId,readRevision,onAccessLost]);
  useEffect(()=>{if(reading)content.current?.focus({preventScroll:true});},[reading]);
  useEffect(()=>{stop.current=false;return()=>{stop.current=true;};},[]);
  const open=(row:Conversation)=>{if(row.id!==currentId)setViewing(null);setSelected(row.id);setOpened(true);setNotice('');setError('');};
  // 操作的那一行消失后，焦点落到现在打开的标题上，键盘可以接着用
  const refocus=()=>window.setTimeout(()=>{if(document.activeElement===document.body||document.activeElement?.tagName==='DIALOG')list.current?.querySelector<HTMLElement>('[aria-current]')?.focus();});
  const change=async(row:Conversation,permanent=false)=>{
    if(busy.current)return;busy.current=true;setSaving(true);onBusy(true);setError('');setNotice('');
    try{
      if(await (permanent?onDelete(row):onUpdate(row,{archived:false}))){
        setDeleting(null);setOpened(false);setNotice(permanent?'会话已永久删除。':'已恢复，会话已回到侧栏。');
      }
    }catch{setDeleting(null);setError('操作结果未确认，已重新读取列表，请核对后重试。运行中的会话需先停止。');}
    finally{busy.current=false;setSaving(false);onBusy(false);refocus();}
  };
  const clear=async(targets:Conversation[])=>{
    if(busy.current)return;busy.current=true;stop.current=false;setStopping(false);setClearing(null);setSaving(true);onBusy(true);setError('');setNotice('');
    let done=0;let failed=0;
    // 逐个走单个删除接口，保留归属、版本和运行中的检查；某个删不掉时继续删其余的
    for(const row of targets){
      if(stop.current)break;
      setProgress({done:done+failed,total:targets.length});
      try{await onDelete(row);done++;}catch{failed++;}
    }
    const left=targets.length-done-failed;
    setNotice(`已永久删除 ${done} 个会话${failed?`，${failed} 个未能删除，运行中的会话需先停止`:''}${left?`，其余 ${left} 个已保留`:''}。`);
    setProgress(null);busy.current=false;setSaving(false);onBusy(false);
  };
  const retry=()=>void onRetry().catch(()=>{});
  const files=(message:ConversationMessage)=>{
    if(!access.library)return null;
    // 对话里也是这样分的：附件跟着提问，生成的文件跟着回复
    if(message.role==='assistant')return message.run_id?<FileVersions key={message.run_id} owner={ownerId} runId={message.run_id} terminal onAccessLost={onAccessLost}/>:null;
    return message.file_ids?.length?<FileVersions key={message.id} owner={ownerId} ids={message.file_ids} onAccessLost={onAccessLost}/>:null;
  };
  const detail=current&&<section className="archive-detail" aria-label="会话内容预览">
    <header>{phone&&<button className="icon-button" type="button" aria-label="返回会话列表" disabled={saving} onClick={()=>setOpened(false)}><ArrowLeft size={16}/></button>}
      <div><h3 ref={heading} tabIndex={-1} title={current.title}>{current.title}</h3><p><span className="archive-tag">{current.mode==='work'?<BriefcaseBusiness size={14} strokeWidth={1.75}/>:<MessageCircle size={14} strokeWidth={1.75}/>}{current.mode==='work'?'工作':'聊天'}</span><span>{meta(current)}</span></p></div>
      {current.owner_id===ownerId?<><button className="secondary-button" type="button" aria-label="恢复会话" disabled={saving} onClick={()=>void change(current)}><Undo2 size={16} aria-hidden="true"/>恢复</button>
        <button className="icon-button" type="button" aria-label="删除会话" data-tooltip="删除" disabled={saving} onClick={()=>setDeleting(current.id)}><Trash2 size={16}/></button></>:<span className="archive-readonly">只读</span>}
    </header>
    {!reading?<div className="archive-cover">{COVER}<button className="secondary-button" type="button" onClick={()=>setViewing(current.id)}><Eye size={16} strokeWidth={1.75} aria-hidden="true"/>查看内容</button></div>
    :<div className="archive-messages fading-scrollbar" key={current.id} ref={content} tabIndex={0} role="region" aria-label="会话内容" aria-busy={readState==='loading'}>
      {readState==='loading'&&!previewMessages.length&&<WorkbenchLoading local skeleton="text" title="正在读取会话内容…"/>}
      {readState==='error'&&<PageState error className="settings-state is-error" onRetry={()=>setReadRevision(value=>value+1)}>内容读取失败，请重试。</PageState>}
      {readState==='ready'&&!previewMessages.length&&<EmptyState icon={Archive} className="settings-state" title="暂无会话内容"/>}
      {previewMessages.map(message=>message.role==='assistant'||message.role==='tool'
        ?<div className="chat-turn chat-turn--assistant" key={message.id}><Suspense fallback={<p>{loadingText(message.content)}</p>}><MessageBody content={message.content} sentAt={message.created_at}>{files(message)}</MessageBody></Suspense></div>
        :<UserMessage key={message.id} text={messageText(message)} sentAt={message.created_at}>{files(message)}</UserMessage>)}
    </div>}
  </section>;
  const emptyTitle=query.trim()?'没有匹配的会话':'暂无已归档会话';
  return <section className="settings-page conversation-management" aria-label="已归档会话">
    <h2>已归档会话</h2>
    {!(phone&&opened&&current)&&<div className="archive-toolbar">
      <SearchField className="search-field--compact" label="搜索会话名称" value={query} disabled={saving} onValue={value=>{place.current=0;setQuery(value);}}/>
      <span className="archive-count" role={progress?'status':undefined}>{progress?`正在删除 ${progress.done+1} / ${progress.total}`:`共 ${visible.length} 个`}</span>
      <button className="icon-button" type="button" aria-label="刷新会话列表" data-tooltip="刷新" disabled={saving||state==='loading'} onClick={retry}><RefreshCw size={16}/></button>
      {progress?<button className="secondary-button" type="button" disabled={stopping} onClick={()=>{stop.current=true;setStopping(true);}}>{stopping?'正在停止…':'停止'}</button>
        :removable.length>0&&<button className="secondary-button" type="button" disabled={saving||state==='loading'} onClick={()=>setClearing(removable)}>{query.trim()?'删除搜索结果':'全部删除'}</button>}
    </div>}
    {error&&<PageState error className="settings-state is-error">{error}</PageState>}
    {state==='loading'&&!conversations.length&&<WorkbenchLoading local skeleton="list" title="正在读取会话…"/>}
    {state==='error'&&<PageState error className="settings-state is-error" onRetry={retry}>会话列表读取失败，请重试。</PageState>}
    {visible.length>0?<div className="archive-panes">
      {!(phone&&opened)&&<div className="archive-list fading-scrollbar" ref={list} tabIndex={-1} role="region" aria-label="归档会话列表">{visible.map(row=><div className="archive-row" key={row.id}>
        <button type="button" title={row.title} aria-label={`查看会话：${row.title}`} aria-current={!phone&&row.id===currentId||undefined} disabled={saving} onClick={()=>open(row)}>{row.title}</button>
        {row.owner_id===ownerId&&<span className="archive-row__actions"><button className="icon-button" type="button" data-tooltip="恢复" aria-label={`恢复：${row.title}`} disabled={saving} onClick={()=>void change(row)}><Undo2 size={16}/></button>
          <button className="icon-button" type="button" data-tooltip="删除" aria-label={`删除：${row.title}`} disabled={saving} onClick={()=>setDeleting(row.id)}><Trash2 size={16}/></button></span>}
      </div>)}</div>}
      {showing&&detail}
    </div>:state==='ready'&&<EmptyState icon={query.trim()?Search:Archive} className="settings-state" title={emptyTitle}/>}
    {notice&&<p className="archive-notice" role="status">{notice}</p>}
    {clearing&&<DiscardChangesDialog title={`永久删除 ${clearing.length} 个会话？`} description={<>将永久删除{query.trim()?`名称包含“${query.trim()}”的`:'全部'} {clearing.length} 个归档会话，包括其中的消息、关联任务和运行记录，无法恢复。未归档的会话不受影响。</>} cancelLabel="取消" confirmLabel="全部永久删除" onCancel={()=>setClearing(null)} onDiscard={()=>void clear(clearing)}/>}
    {deleting&&<DiscardChangesDialog title="永久删除会话？" description={<>将永久删除“{conversations.find(row=>row.id===deleting)?.title}”的全部消息、关联任务和运行记录，无法恢复。该会话尚未发送的内容也会清除。</>} cancelLabel="取消" confirmLabel="永久删除" disabled={saving} onCancel={()=>setDeleting(null)} onDiscard={()=>{const row=conversations.find(row=>row.id===deleting);if(row)void change(row,true);}}/>}
  </section>;
}
