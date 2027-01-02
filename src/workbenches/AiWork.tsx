// 「AI工作」：交给 AI 的事。骨架、卡片样式和团队工作一样，这里是 AI 的状态、操作和筛选。
import {useEffect,useLayoutEffect,useMemo,useRef,useState,type DragEvent} from 'react';
import {createPortal} from 'react-dom';
import {undoAcceptance} from '../api';
import {Search} from '../icons';
import {useSheetMode} from '../components/sheet';
import {Blank} from '../components/Blank';
import {toast} from '../components/Toaster';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {arrive,outline} from '../components/settle';
import {beijingDay} from './workManagementProgress';
import type {Conversation,Project,TaskItem} from '../types';
import {lineOf,MOVE_TEXT,moveOf,ONLY,pressing,refusal,rowOf,STAGE,TAG,timeOf,type AiMove,type AiRow,type AiState} from './aiState';
import {performMove,tell} from './aiMoves';
import {continueWork} from './aiArrival';
import {AiTask,type AiTaskActions} from './AiWorkTask';
import {StageBoard,type BoardGroup} from './StageBoard';
import {AiTools,ALWAYS,countOf,NOTHING,spanOf,type Find,type Span} from './WorkManagementTools';
import {stages,type Stage} from './workManagementShared';
import './workManagement.css';
import './aiWork.css';

type CardProps={row:AiRow;now:number;movable:boolean;onOpen:(row:AiRow)=>void;onDragStart?:(event:DragEvent<HTMLElement>,row:AiRow)=>void;onDragEnd?:()=>void};
function AiCard({row,now,movable,onOpen,onDragStart,onDragEnd}:CardProps) {
 const tag=TAG[row.state],line=lineOf(row);
 return <article data-work-id={row.id} role="button" tabIndex={0} aria-label={row.title} className={'wm-card is-ai'} draggable={Boolean(onDragStart)&&movable}
  onDragStart={event=>onDragStart?.(event,row)} onDragEnd={onDragEnd} onClick={()=>onOpen(row)} onKeyDown={event=>{if(event.target===event.currentTarget&&(event.key==='Enter'||event.key===' ')){event.preventDefault();onOpen(row);}}}>
  {(row.project||tag)&&<span className="wm-card-top"><span title={row.project||undefined}>{row.project}</span>{tag&&<em>{tag}</em>}</span>}
  <strong className="wm-card-name" title={row.title}>{row.title}</strong>
  <span className="wm-card-foot">{row.state==='run'&&<i className="ai-ring" role="img" aria-label="正在做"/>}<span title={line||undefined}>{line}</span><time>{timeOf(row,now)}</time></span>
 </article>;
}

const memo={tab:-1};
const SAID:Record<AiMove,string>={start:'AI 开始做了',resume:'AI 接着做了',stop:'已停止，随时能接着做',accept:'已通过，放进「已完成」'};
const THEN:Record<AiMove,AiState>={start:'run',resume:'run',stop:'stop',accept:'done'};
type Props={owner:string;tasks:TaskItem[];projects:Project[];conversations:Conversation[];state:'loading'|'ready'|'error';slot:HTMLElement|null;chat:boolean;library:boolean;
 /** 从通知、搜索点进来的那一件 */target:{id:string}|null;onReached:()=>void;onReload:()=>Promise<unknown>;onSaved:(task:TaskItem)=>void;onSource:(task:TaskItem)=>void;onLost:(error:unknown)=>boolean};
export function AiWork({owner,tasks,projects,conversations,state,slot,chat,library,target,onReached,onReload:readAll,onSaved,onSource,onLost:lost}:Props) {
 // 事情已经做成、只是列表没刷出来时，不能说没做成
 const phone=useSheetMode(),latest=useRef(state);latest.current=state;
 /** 重新读一遍；没读出来要告诉调用的地方 */
 const read=async()=>{await readAll();await new Promise(done=>setTimeout(done,60));if(latest.current==='error')throw new Error('没刷新出来');};
 const onReload=()=>readAll().catch(()=>{});
 // 只是这一件没了，不用把人送走
 const onLost=(error:unknown)=>{if((error as {status?:number}).status!==404)return lost(error);setOpenId(null);toast('这件事已经不在了',{tone:'info'});void onReload();return true;};
 const [find,setFind]=useState<Find>(NOTHING),[span,setSpan]=useState<Span>(ALWAYS),[openId,setOpenId]=useState<string|null>(null);
 // 松手以后先放过去，后台说好了再换成真的
 const [going,setGoing]=useState<{id:string;move:AiMove}|null>(null),root=useRef<HTMLElement>(null),today=beijingDay(new Date());
 const [now,setNow]=useState(Date.now);useEffect(()=>{setNow(Date.now());const timer=setInterval(()=>setNow(Date.now()),30_000);return()=>{clearInterval(timer);};},[tasks]);
 const names=useMemo(()=>new Map(projects.map(row=>[row.id,row.title])),[projects]);
 const rows=useMemo(()=>tasks.map(task=>{const row=rowOf(task,task.project_id?names.get(task.project_id)??'':'',owner),next=going?.id===row.id?THEN[going.move]:row.state;return next===row.state?row:{...row,state:next,stage:STAGE[next]};})
  .sort((a,b)=>(b.task.moved_at??b.task.created_at).localeCompare(a.task.moved_at??a.task.created_at)),[tasks,names,owner,going]);
 const word=find.query.trim().toLowerCase(),range=spanOf(span,today),narrowing=countOf(find)>0||span.kind!=='all';
 const shown=rows.filter(row=>{const day=beijingDay(new Date(row.task.moved_at??row.task.created_at));
  return (!word||(row.title+' '+row.project+' '+(row.task.objective??'')).toLowerCase().includes(word))&&(!find.project||row.project===find.project)&&(!find.due||row.state===find.due)&&(!range||day>=range[0]&&day<=range[1]);});
 const busy=tasks.some(task=>['queued','running','waiting'].includes(task.status)),reload=useRef(onReload);reload.current=onReload;
 useEffect(()=>{if(!busy)return;const timer=setInterval(()=>{if(document.visibilityState==='visible')void reload.current();},1500);return()=>clearInterval(timer);},[busy]);
 // 没刷新出来：旧内容留着，上面说停在几点
 const [readAt,setReadAt]=useState('');useEffect(()=>{if(state==='ready')setReadAt(new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}));},[state,tasks]);

 const undo=async(task:TaskItem)=>{try{onSaved(await undoAcceptance(task,owner));}catch(error){if(!onLost(error))toast('没有撤销，再试一次',{tone:'error'});}};
 const failed=(error:unknown,text:string)=>{if(!onLost(error)){toast(text,{tone:'error'});void onReload();}return false;};
 const move=async(row:AiRow,kind:AiMove)=>{
  setGoing({id:row.id,move:kind});
  try{
   const saved=await performMove(row.task,kind,owner);if(saved)onSaved(saved);await onReload();
   toast(row.state==='queue'?'已取消排队':SAID[kind],saved?{action:{label:'撤销',onClick:()=>void undo(saved)}}:{});return true;
  }catch(error){return failed(error,`没有${MOVE_TEXT[kind].slice(0,2)}成功，再试一次`);}
  finally{setGoing(null);}
 };
 const actions:AiTaskActions={onMove:move,onSource:row=>onSource(row.task),onReload:read,onLost,
  onTell:async(row,text,mode,run)=>{try{await tell(row.task,text,mode,owner,run);await onReload();toast(mode==='plan'?'AI 去改计划了':mode==='execute'?'AI 开始做了':row.state==='review'?'已退回，AI 接着改':'AI 接着做了');return true;}catch(error){return failed(error,'没有送到，再试一次');}},
  onExtend:(row,text,answer,files)=>continueWork(text,{title:row.title,chat:row.task.origin_conversation_id??null,project:row.task.project_id,material:answer,files})};

 /* 从通知、搜索进来：换到它那一格，滚过去，打开 */
 const [board,setBoard]=useState(0),known=target&&rows.find(row=>row.id===target.id);
 const reach=useRef(()=>{});reach.current=()=>{if(!target||state==='loading')return;onReached();if(!known){toast('这件事已经不在了',{tone:'info'});return;}
  setFind(NOTHING);setSpan(ALWAYS);memo.tab=stages.indexOf(known.stage);setBoard(n=>n+1);
  requestAnimationFrame(()=>requestAnimationFrame(()=>{root.current?.querySelector(`[data-work-id="${CSS.escape(known.id)}"]`)?.scrollIntoView({block:'center',inline:'center'});setOpenId(known.id);}));};
 useEffect(()=>reach.current(),[target,state]);
 // 灰块换成真卡片
 const loaded=state==='ready'||tasks.length>0,waiting=useRef<Element|null>(null);
 useLayoutEffect(()=>{if(loaded){if(waiting.current)arrive(waiting.current);waiting.current=null;}else waiting.current=outline(root.current?.querySelector('.waiting.is-board'));},[loaded]);

 const groups=(all:AiRow[]):BoardGroup<AiRow>[]=>[{name:'等你验收',rows:all.filter(row=>row.state==='review')},{name:'等你跟进',rows:all.filter(row=>row.stage==='待跟进'&&pressing(row))},{name:'你停下的',ahead:true,rows:all.filter(row=>row.state==='stop')}];
 const open=openId?rows.find(row=>row.id===openId):undefined,source=open&&(conversations.find(row=>row.id===(open.task.origin_conversation_id??open.task.conversation_id))?.title??'');
 const stale=state==='error'&&tasks.length>0&&<div className="ai-stale" role="status"><span>没刷新出来，内容停在 {readAt||'刚才'}</span><button type="button" onClick={()=>void read().then(()=>toast('已经是最新的'),()=>toast('没刷新出来，再试一次',{tone:'error'}))}>再试一次</button></div>,
  none=narrowing&&!shown.length?<Blank icon={<Search size={24}/>} title="没有符合条件的任务" action={<button type="button" onClick={()=>{setFind(NOTHING);setSpan(ALWAYS);}}>清除筛选</button>}>换个条件，或者看全部</Blank>:undefined;
 return <section ref={root} className="wm is-board is-ai" aria-label="AI工作">
  {slot&&loaded&&createPortal(<div className="wt"><AiTools {...{span,find,today}} onSpan={setSpan} onFind={setFind} dues={ONLY} projects={[...new Set(rows.map(row=>row.project).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'))}/></div>,slot)}
  {!phone&&stale}
  {!loaded?state==='error'?<Blank icon={<Search size={24}/>} title="没有读出来" action={<button type="button" onClick={()=>void onReload()}>再试</button>}>网络可能断了一下</Blank>:<WorkbenchLoading skeleton="board" title="正在读取 AI工作"/>
   :<StageBoard key={board} none={none} notice={stale} {...{rows:shown,memo,groups}} movable narrowed={narrowing} may={(row:AiRow,to:Stage)=>Boolean(moveOf(row,to,chat))} refuse={refusal} release={(to,row)=>`松开，${MOVE_TEXT[moveOf(row,to,chat)!]}`} moveText={(to,row)=>MOVE_TEXT[moveOf(row,to,chat)!]}
     onOpen={row=>setOpenId(row.id)} onStage={(row,to)=>{const kind=moveOf(row,to,chat);if(kind)void move(row,kind);}}
     card={(row,{named:_,...drawn})=><AiCard {...{row,now}} movable={!going} {...drawn}/>}/>}
  {open&&<AiTask key={open.id} row={open} {...{owner,chat,library,actions}} source={source??''} onClose={()=>setOpenId(null)}/>}
 </section>;
}
