import {Suspense,useContext,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowLeft,Search,Archive,BriefcaseBusiness,ChevronDown,ChevronUp,MessageCircle,RefreshCw,Trash2,Undo2} from 'lucide-react';
import {fetchMessages,type ConversationUpdate} from '../api';
import type {Conversation,ConversationMessage,Project} from '../types';
import {ModuleAccess} from '../moduleAccess';
import {SearchField} from '../components/SearchField';
import {DiscardChangesDialog,exitTransitionDuration} from '../components/Interaction';
import {EmptyState,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {useSheetMode} from '../components/sheet';
import {useBackStep} from '../components/backStep';
import {previewLines} from '../personalization/previewText';
import {loadingText,messageText} from './messagePresentation';
import {UserMessage} from './UserMessage';
import {splitQuote} from './quoted';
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

/** 默认只露大概：第一个问题和回复开头放进灰卡片，后面的问题一条一行 */
const LATER=4;
const cut=(text:string,length:number)=>text.length>length?`${text.slice(0,length).replace(/[\s，。、；：,.;:]+$/,'')}…`:text;
// 后面没几个问题时多露几行，不留一大片空白
const replyStart=(content:string,later:number)=>cut(previewLines(loadingText(content),12).join(' ').replace(/([，。、；：！？]) /g,'$1'),100+90*Math.max(0,3-later));
/** 已归档会话：电脑上左边标题、右边内容；手机上先列表、再内容。内容默认只露大概，点「显示内容」看全部。 */
export default function ConversationManagement({ownerId,conversations,projects,state,onUpdate,onDelete,onRetry,onAccessLost,onBusy}:ConversationManagementProps){
  const phone=useSheetMode();const access=useContext(ModuleAccess);
  const [query,setQuery]=useState('');const [selected,setSelected]=useState<string|null>(null);const [opened,setOpened]=useState(false);const [viewing,setViewing]=useState<string|null>(null);const card=useRef<HTMLElement>(null);const before=useRef<number|undefined>(undefined);const growing=useRef<Animation|null>(null);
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
  // 点「收起内容」、换一条会话或再点一次标题，又只露大概
  const full=showing!==null&&showing===viewing;
  useEffect(()=>{if(index>=0)place.current=index;else setSelected(currentId);},[index,currentId]);
  const previewMessages=messages.filter(message=>message.conversation_id===showing);
  const asks=previewMessages.filter(message=>message.role!=='assistant'&&message.role!=='tool'),later=asks.slice(1,1+LATER),reply=previewMessages.find(message=>message.role==='assistant');
  const meta=(row:Conversation)=>[projects.find(project=>project.id===row.project_id)?.title,row.last_message_at&&dayText(row.last_message_at)].filter(Boolean).join(' · ');
  useEffect(()=>{if(phone&&opened)heading.current?.focus({preventScroll:true});},[phone,opened]);
  useEffect(()=>{
    if(!showing)return;
    const controller=new AbortController();setReadState('loading');
    void fetchMessages(showing,controller.signal,ownerId).then(values=>{
      if(!controller.signal.aborted){setMessages(values);setReadState('ready');}
    }).catch(reason=>{if(!controller.signal.aborted){if(onAccessLost(reason))setMessages([]);setReadState('error');}});
    return()=>controller.abort();
  },[showing,ownerId,readRevision,onAccessLost]);
  const fold=(next:string|null)=>{before.current=card.current?.offsetHeight;setViewing(next);};
  // 展开和收起：卡片高度平滑伸缩，按钮跟着底边走，内容淡入；连着点时从当时的高度接着走
  useLayoutEffect(()=>{
    const element=card.current,from=before.current;before.current=undefined;growing.current?.cancel();
    const duration=exitTransitionDuration('--motion-surface');
    if(!element||from===undefined||!duration)return;
    const timing={duration,easing:getComputedStyle(element).getPropertyValue('--ease-out').trim()};
    growing.current=element.animate({height:[`${from}px`,`${element.offsetHeight}px`]},timing);
    element.children[1]?.animate({opacity:[0,1]},timing);
  },[full]);
  useEffect(()=>{stop.current=false;return()=>{stop.current=true;};},[]);
  useBackStep(phone&&opened,()=>{if(!saving)setOpened(false);});
  const open=(row:Conversation)=>{if(row.id===currentId)fold(null);else setViewing(null);setSelected(row.id);setOpened(true);setNotice('');setError('');};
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
  const detail=current&&<section className="archive-detail" ref={card} aria-label="会话内容预览">
    <header>{phone&&<button className="icon-button" type="button" aria-label="返回会话列表" disabled={saving} onClick={()=>setOpened(false)}><ArrowLeft size={16}/></button>}
      <div><h3 ref={heading} tabIndex={-1} title={current.title}>{current.title}</h3><p><span className="archive-tag">{current.mode==='work'?<BriefcaseBusiness size={14} strokeWidth={1.75}/>:<MessageCircle size={14} strokeWidth={1.75}/>}{current.mode==='work'?'工作':'聊天'}</span><span>{meta(current)}</span></p></div>
      {current.owner_id===ownerId?<><button className="secondary-button" type="button" aria-label="恢复会话" disabled={saving} onClick={()=>void change(current)}><Undo2 size={16} aria-hidden="true"/>恢复</button>
        <button className="icon-button" type="button" aria-label="删除会话" data-tooltip="删除" disabled={saving} onClick={()=>setDeleting(current.id)}><Trash2 size={16}/></button></>:<span className="archive-readonly">只读</span>}
    </header>
    {!full&&previewMessages.length>0?<div className="archive-brief fading-scrollbar">
      <div>{asks[0]&&<strong>{cut(splitQuote(messageText(asks[0])).text,80)}</strong>}{reply&&<p>{replyStart(reply.content,later.length)}</p>}</div>
      {later.length>0&&<><p>后来还问了</p>{later.map(message=><span key={message.id}>{cut(splitQuote(messageText(message)).text,26)}</span>)}{asks.length>1+LATER&&<p>还有 {asks.length-1-LATER} 个问题</p>}</>}
    </div>
    :<div className="archive-messages fading-scrollbar" key={current.id} tabIndex={0} role="region" aria-label="会话内容" aria-busy={readState==='loading'}>
      {readState==='loading'&&!previewMessages.length&&<WorkbenchLoading local skeleton="text" title="正在读取会话内容…"/>}
      {readState==='error'&&<PageState error className="settings-state is-error" onRetry={()=>setReadRevision(value=>value+1)}>内容读取失败，请重试。</PageState>}
      {readState==='ready'&&!previewMessages.length&&<EmptyState icon={Archive} className="settings-state" title="暂无会话内容"/>}
      {previewMessages.map(message=>message.role==='assistant'||message.role==='tool'
        ?<div className="chat-turn chat-turn--assistant" key={message.id}><Suspense fallback={<p>{loadingText(message.content)}</p>}><MessageBody content={message.content} sentAt={message.created_at}>{files(message)}</MessageBody></Suspense></div>
        :<UserMessage key={message.id} text={messageText(message)} sentAt={message.created_at}>{files(message)}</UserMessage>)}
    </div>}
    {previewMessages.length>0&&<footer><button className="secondary-button" type="button" onClick={()=>fold(full?null:current.id)}>{full?<ChevronUp size={16} strokeWidth={1.75} aria-hidden="true"/>:<ChevronDown size={16} strokeWidth={1.75} aria-hidden="true"/>}{full?'收起内容':'显示内容'}</button></footer>}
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
