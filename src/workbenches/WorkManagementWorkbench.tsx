import {createPortal} from 'react-dom';
import {lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent} from 'react';
import {CalendarClock, CalendarDays, Columns3, Plus, ChevronLeft, ChevronRight, X, ListFilter, UserRound, Tag, Clock, CircleDot, GripVertical, ChevronUp, ChevronDown, Check, CircleCheck, Inbox, SearchX, CalendarOff, Undo2, Play, RotateCcw, Pause, ClipboardCheck, type LucideIcon} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import {type DropTone,DragCardLabel,DragSlot,DropHint,dropColumnClass,glide,useDragCard} from '../components/BoardDrag';
import {SegmentedControl} from '../components/SegmentedControl';
import {SearchField} from '../components/SearchField';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState, FormFooter, PageState, WorkbenchLoading} from '../components/WorkbenchLayout';
import {DiscardChangesDialog, useFadingScrollbars, useUnsavedChanges} from '../components/Interaction';
import {HeaderCreate} from '../components/TopBar';
import {createClientId} from '../clientId';
import {dismissToast, toast} from '../components/Toaster';
import {fetchWorkManagementState, saveWorkManagementState, type WorkManagementState, type WorkNotices, type WorkPerson} from '../api';
import type {CurrentUser,WorkManagementPage} from '../types';
import {arrival,fromApi,mayDrag,mayEdit,mayMove,OwnerAvatar,ownedByMe,priorities,priorityIndex,projectFromApi,reviewAsk,reviewNote,StageMark,stages,type Stage,type Work} from './workManagementShared';
import {addDays,beijingDay,mondayOf,shortDate,type Project} from './workManagementProgress';
import {PersonMenu} from './WorkManagementPeople';
import './workbenchNav.css';
// 各页的样式放在一起下载，比每页一个小文件总体积小。
import './workManagement.css';
import './workManagementTrend.css';
import './workManagementOverview.css';
import './workManagementProjects.css';
import './workManagementWeekly.css';
import './workManagementEmpty.css';

function stageClass(s:Stage) {return ({'待执行':'wm-neutral','处理中':'wm-neutral','待跟进':'wm-warning','待验收':'wm-warning','已完成':'wm-success'})[s];}
type Insertion = {anchorId:string|null; placement:'before'|'after'};
type BoardDrop = Insertion & {stage:Stage};
type FilterKey='owner'|'tag'|'due'|'stage';
type Filters=Record<FilterKey,string[]>;
const emptyFilters=():Filters=>({owner:[],tag:[],due:[],stage:[]});
const filterDims=[{key:'owner',label:'负责人',icon:UserRound},{key:'tag',label:'项目标签',icon:Tag},{key:'due',label:'截止时间',icon:Clock},{key:'stage',label:'状态',icon:CircleDot}] as const;
function compareWorkPriority(a:Work,b:Work) {
 return priorityIndex(a.priority)-priorityIndex(b.priority)||(a.due||'9999').localeCompare(b.due||'9999');
}
function compareBoardWork(a:Work,b:Work) {
 return (a.boardOrder??Number.MAX_SAFE_INTEGER)-(b.boardOrder??Number.MAX_SAFE_INTEGER)||compareWorkPriority(a,b);
}
// 未定日期列表按指针位置让出空位。
function insertionAt(column:HTMLElement,dragId:string,pointerY:number):Insertion {
 const list=column.querySelector<HTMLElement>('.wm-unscheduled-list');
 const origin=list?list.getBoundingClientRect().top-list.scrollTop:0;
 const cards=Array.from(column.querySelectorAll<HTMLElement>('[data-work-id]')).filter(card=>card.dataset.workId!==dragId);
 let gap=0;
 const next=cards.find(card=>{
  const shell=card.parentElement!;
  gap+=parseFloat(getComputedStyle(shell).marginTop);
  return pointerY<origin+shell.offsetTop-gap+shell.offsetHeight/2;
 });
 return next?{anchorId:next.dataset.workId!,placement:'before'}:{anchorId:cards.at(-1)?.dataset.workId??null,placement:'after'};
}
// 看板列内换顺序：灰块跟着落点走，按「灰块不占位」时其他卡片的位置和手里卡片的上沿比较，避免来回跳。
function reorderAt(column:HTMLElement,dragId:string,cardTop:number):Insertion {
 const list=column.querySelector<HTMLElement>('.wm-column-list');
 const slots=Array.from(list?.children??[]).map(slot=>({slot:slot as HTMLElement,id:slot.querySelector<HTMLElement>('[data-work-id]')!.dataset.workId!})).sort((a,b)=>a.slot.offsetTop-b.slot.offsetTop);
 const own=slots.find(item=>item.id===dragId)?.slot;
 const others=slots.filter(item=>item.id!==dragId);
 if(!list||!own||!others.length)return {anchorId:null,placement:'after'};
 const space=own.offsetHeight+parseFloat(getComputedStyle(list).rowGap);
 const origin=list.getBoundingClientRect().top-list.scrollTop;
 const next=others.find(({slot})=>cardTop<origin+slot.offsetTop-(own.offsetTop<slot.offsetTop?space:0)+slot.offsetHeight/2);
 return next?{anchorId:next.id,placement:'before'}:{anchorId:others.at(-1)!.id,placement:'after'};
}
type DropAction={hint:string;release:string;icon:LucideIcon;tone:DropTone};
// hint 是拿起后写在能放的列里的，release 是对准后写在手里卡片底部的。
function dropAction(work:Work,to:Stage):DropAction {
 const from=work.stage;
 if(from==='待验收'&&to!=='已完成')return work.canReview===false?{hint:'放过来撤回',release:'松开撤回验收',icon:Undo2,tone:'idle'}:{hint:'放过来退回',release:'松开退回',icon:Undo2,tone:'idle'};
 if(to==='待执行')return {hint:'放回待执行',release:'松开放回',icon:Undo2,tone:'idle'};
 if(to==='待跟进')return {hint:'放过来跟进',release:'松开标为待跟进',icon:Pause,tone:'attention'};
 if(to==='待验收')return {hint:'放过来提交',release:'松开提交验收',icon:ClipboardCheck,tone:'review'};
 if(to==='已完成')return from==='待验收'?{hint:'放过来通过',release:'松开验收通过',icon:CircleCheck,tone:'done'}:{hint:'放过来完成',release:'松开标为完成',icon:CircleCheck,tone:'done'};
 if(from==='待跟进')return {hint:'放回来继续',release:'松开继续处理',icon:Play,tone:'active'};
 if(from==='已完成')return {hint:'放回来重做',release:'松开重新打开',icon:RotateCcw,tone:'active'};
 return {hint:'放过来开始',release:'松开就开始',icon:Play,tone:'active'};
}
const viewKey='honghao-team-work-view';
type View='看板'|'日历';
function savedView():View {try {return localStorage.getItem(viewKey)==='日历'?'日历':'看板';} catch {return '看板';}}
function PriorityMark({priority}:{priority:string}) {
 const index=priorityIndex(priority);
 const [x,y]=([[15,5],[5,5],[15,15],[5,15]] as const)[index];
 return <span className={'wm-priority wm-priority-'+index} title={priorities[index]} aria-label={priorities[index]}>
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1v18M1 10h18" fill="none" stroke="currentColor" strokeWidth="1.5"/><circle cx={x} cy={y} r="3" fill="currentColor"/></svg>
 </span>;
}
function DueGroup(due:string){if(!due)return '无日期';const today=day(new Date());if(due<today)return '逾期';if(due===today)return '今天到期';const next=new Date();next.setDate(next.getDate()+1);if(due===day(next))return '明天到期';next.setDate(next.getDate()+6);if(due<=day(next))return '未来 7 天';next.setDate(next.getDate()+23);return due<=day(next)?'未来 30 天':'更晚';}
function matchesDue(due:string,choices:string[]) {
 if(!choices.length||choices.includes(DueGroup(due)))return true;
 if(!due||!choices.includes('本周到期'))return false;
 const monday=new Date();monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
 const sunday=new Date(monday);sunday.setDate(sunday.getDate()+6);
 return day(monday)<=due&&due<=day(sunday);
}
function FilterMenu({filters,setFilters,options,currentName}:{filters:Filters;setFilters:(f:Filters)=>void;options:Record<FilterKey,string[]>;currentName:string}) {
 const [dim,setDim]=useState<FilterKey|null>(null);
 const [tagSearch,setTagSearch]=useState('');
 const count=Object.values(filters).flat().length;
 function toggle(k:FilterKey,v:string){setFilters({...filters,[k]:filters[k].includes(v)?filters[k].filter(x=>x!==v):[...filters[k],v]});}
 const selected=filterDims.find(d=>d.key===dim);
 const values=dim?[...new Set([...filters[dim],...options[dim]])].filter(v=>dim!=='tag'||v.toLowerCase().includes(tagSearch.trim().toLowerCase())):[];
 const preset=(label:string,k:FilterKey,v:string)=><button type="button" data-option={'preset-'+v} key={label} className="wm-filter-preset" aria-pressed={filters[k].includes(v)} onClick={()=>toggle(k,v)}>{label}{filters[k].includes(v)&&<Check size={14}/>}</button>;
 return <WorkbenchOptionMenu label="筛选" value="" options={[]} onSelect={()=>{}} onOpen={()=>{setDim(null);setTagSearch('');}} side="right" keepOpenOnContentChange className="wm-filter"
  display={<><ListFilter size={16} strokeWidth={1.75}/> 筛选 {count>0&&<span className="wm-filter-count">{count}</span>}</>}>
  {selected&&dim?<>
   <button type="button" data-option="back" className="wm-filter-back" onClick={()=>{setDim(null);setTagSearch('');}}><span className="workbench-option-label"><ChevronLeft size={14}/><span>{selected.label}</span></span></button>
   {dim==='tag'&&<SearchField label="搜索项目标签" value={tagSearch} onValue={setTagSearch} className="search-field--compact wm-filter-search"/>}
   {values.length?values.map(v=><button type="button" data-option={v} className="wm-filter-check" key={v} aria-pressed={filters[dim].includes(v)} onClick={()=>toggle(dim,v)}>{v}{filters[dim].includes(v)&&<Check size={14}/>}</button>):<EmptyState inline icon={SearchX} title="暂无可选项"/>}
  </>:<>
   {preset('我的任务','owner',currentName)}{preset('本周到期','due','本周到期')}{preset('逾期','due','逾期')}
   <hr className="wm-filter-divider"/>
   {filterDims.map(({key,label,icon:Icon})=><button type="button" data-option={key} className="wm-filter-row" key={key} onClick={()=>setDim(key)}>
    <span className="workbench-option-label"><Icon size={16} strokeWidth={1.75}/><span>{label}{filters[key].length>0&&<small className="workbench-option-description">{filters[key].join('、')}</small>}</span></span><ChevronRight size={14}/></button>)}
  </>}
  {count>0&&<><hr className="wm-filter-divider"/><button type="button" data-option="clear" className="wm-filter-clear" onClick={()=>{setFilters(emptyFilters());setDim(null);}}>清除全部筛选</button></>}
 </WorkbenchOptionMenu>;
}
function tagsOf(w:Work) {return [...new Set((w.tags||'').split(/[,，、]/).map(t=>t.trim()).filter(Boolean))];}
function AutoNote({value,onChange}:{value:string;onChange:(v:string)=>void}) {
 const ref=useRef<HTMLTextAreaElement>(null);
 useLayoutEffect(()=>{
  const el=ref.current;if(!el)return;
  const resize=()=>{el.style.height='0px';el.style.height=(el.scrollHeight+2)+'px';};
  resize();
  let width=el.clientWidth;
  let frame=0;
  const observer=new ResizeObserver(()=>{if(el.clientWidth!==width){width=el.clientWidth;cancelAnimationFrame(frame);frame=requestAnimationFrame(resize);}});
  observer.observe(el);
  return()=>{observer.disconnect();cancelAnimationFrame(frame);};
 },[value]);
 return <textarea ref={ref} aria-label="说明" rows={1} placeholder="背景、交付要求、验收口径…" value={value} onChange={e=>onChange(e.target.value)}/>;
}
const key = 'ai-work-management-preview-v1';
function day(d:Date) { return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); }
function blank(due=''):Work {return {id:createClientId(),title:'',stage:'待执行',owner:'',due,priority:'重要不紧急',tags:'',note:'',subs:[]};}
function sampleWorks():Work[] {
 const items: [string,string,string,string][] = [
  ['仓库盘点流程现场调研','2026-12-21','高','到示例仓库旁听盘点流程，记录现有表单和交接节点；当天整理调研纪要，列出可自动化的环节。'],
  ['仓储改造需求清单交付','2026-12-22','高','整理两份材料：①现有工具清单，标注用途、维护人和可复用程度；②数据现状说明，列出已有接口和缺失字段。'],
  ['仓储改造方案评审配合','2026-12-25','高','跟进方案初稿，答复数据与流程问题；初稿出来后从数据可行性角度给评审意见。'],
  ['项目周会 + 周报','2026-12-25','中','周五下午参加项目周会，提交本周周报，对齐下周计划。'],
  ['季度成果评审配合','2026-12-25','中','按评审会安排准备材料，配合评审流程，结果出来后更新台账。'],
  ['培训系统课程反馈跟进','2026-12-25','高','跟进课程反馈需求的开发排期，拿到处理人或预计完成时间。'],
  ['内部平台：任务看板模块开发','2026-12-25','高','基于原型完成看板模块开发，周内达到可演示状态，下周进入联调和验收。'],
  ['售后工单自动提醒方案初稿','2026-12-24','高','周四前出初稿，写清触发条件、通知对象、提醒频次和实现方式。'],
  ['样品寄送台账整理','2026-12-25','低','和需求方确认台账字段口径，再决定是否增加汇总视图。'],
 ];
 const projects=['仓储改造','仓储改造','仓储改造','仓储改造','内部平台','培训系统','内部平台','客户服务','样品管理'];
 return items.map(([title,due,priority,note],i)=>({id:'sample-work-'+(i+1),title,due,start:i===4?'2026-12-01':i===2?'2026-12-21':due,priority,note,stage:'待执行',owner:'',tags:projects[i],subs:[]}));
}
function load():Work[] {try {const raw=localStorage.getItem(key); if(raw===null)return sampleWorks(); const data=JSON.parse(raw); return Array.isArray(data)?data.map((work:Work)=>(work.stage as string)==='进行中'?{...work,stage:'处理中'}:work):[];} catch {return [];}}
function toApi(work:Work) {
 return {id:work.id,title:work.title,stage:work.stage,start:work.start||null,due:work.due||null,
  priority:work.priority,tags:tagsOf(work),note:work.note,follow_up:work.followUp??'',edit_reason:work.editReason??'',owner_id:work.ownerUserId??null,
  project_id:work.projectId??null,
  subs:work.subs.map(sub=>({id:sub.id,title:sub.title,done:sub.done,due:sub.due||null})),
  board_order:work.boardOrder??0,unscheduled_order:work.unscheduledOrder??null};
}
function isOverdue(work:Work) {return Boolean(work.due)&&work.stage!=='已完成'&&work.due<day(new Date());}
type Props={currentName?:string; embedded?:boolean; currentUser?:CurrentUser; actionSlot?:HTMLElement|null; view?:'preview'|'full'; page?:WorkManagementPage; onPageChange?:(page:WorkManagementPage)=>void; onEnter?:()=>void};
const Overview=lazy(()=>import('./WorkManagementOverview').then(module=>({default:module.WorkManagementOverview})));
const Projects=lazy(()=>import('./WorkManagementProjects').then(module=>({default:module.WorkManagementProjects})));
const Weekly=lazy(()=>import('./WorkManagementWeekly').then(module=>({default:module.WorkManagementWeekly})));
const Notices=lazy(()=>import('./WorkManagementNotices').then(module=>({default:module.WorkManagementNotices})));
const Home=lazy(()=>import('./WorkManagementHome').then(module=>({default:module.WorkManagementHome})));
// 四页共用这个入口。任务的读取、详情和保存只有一份，各页只换中间的内容。
export function WorkManagementWorkbench({view='full',page='arrange',onEnter,...props}:Props) {
 if(view==='preview')return props.currentUser?<Suspense fallback={<WorkbenchLoading local title="正在加载团队工作"/>}><Home currentUser={props.currentUser} onOpen={target=>{props.onPageChange?.(target);onEnter?.();}}/></Suspense>:null;
 return <WorkPages page={page} {...props}/>;
}
function WorkPages({currentName='自己', embedded=false, currentUser, actionSlot, page, onPageChange}:Omit<Props,'view'|'onEnter'>&{page:WorkManagementPage}) {
 const remote=Boolean(currentUser);
 const [rows,setRows]=useState<Work[]>(remote?[]:load);
 const [projects,setProjects]=useState<Project[]>([]);
 const [projectFocus,setProjectFocus]=useState<string>();
 const [people,setPeople]=useState<WorkPerson[]>([]);
 const [notices,setNotices]=useState<WorkNotices>({submitted:false,withdrawn:false,result:false,assigned:false});
 // 提交验收、撤回前先问一次；确认后才真正保存。
 const [asking,setAsking]=useState<{work:Work;to:Stage;go:()=>void}|null>(null);
 const told=useRef<WorkManagementState['notice']>(null);
 const [remoteError,setRemoteError]=useState('');
 const [loaded,setLoaded]=useState(!remote);
 const [view,setViewState]=useState<View>(savedView);
 function setView(next:View) {setViewState(next);try {localStorage.setItem(viewKey,next);} catch {/* 存储不可用时只在本次有效 */}}
 const [month,setMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
 const first=new Date(month.getFullYear(),month.getMonth(),1);
 const daysInMonth=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
 // 日历从周一开始：月初前补齐到周一。
 const leading=(first.getDay()+6)%7;
 const weekCount=Math.ceil((leading+daysInMonth)/7);
 const [calendarFocus,setCalendarFocus]=useState('');
 const [query,setQuery]=useState('');
 const [filters,setFilters]=useState<Filters>(emptyFilters);
 const [edit,setEdit]=useState<Work|null>(null);
 const [dayDetails,setDayDetails]=useState<string|null>(null);
 const [unscheduledOpen,setUnscheduledOpen]=useState(false);
 const [error,setError]=useState('');
 const [fieldErrors,setFieldErrors]=useState<{title?:string;dates?:string;subs?:string;reason?:string}>({});
 const [confirmDelete,setConfirmDelete]=useState(false);
 const [deleting,setDeleting]=useState(false);
 const [dragId,setDragId]=useState<string|null>(null);
 const [boardDrop,setBoardDrop]=useState<BoardDrop|null>(null);
 const [dragHeight,setDragHeight]=useState(0);
 const dragging=useRef<{id:string;offsetY:number}|null>(null);
 const dragFrame=useRef(0);
 const justDragged=useRef(false);
 const [heldCard,setHeldCard]=useState<HTMLElement|null>(null);
 const {start:startCard,stop:stopCard,land:landCard,landing}=useDragCard();
 const [saving,setSaving]=useState(false);
 const [dropDate,setDropDate]=useState<string|null>(null);
 const [newSub,setNewSub]=useState('');
 const [newTag,setNewTag]=useState('');
 const [boardMonth,setBoardMonth]=useState('');
 const rootRef=useRef<HTMLElement>(null);
 useFadingScrollbars(rootRef);
 const [landedId,setLandedId]=useState<string|null>(null);
 const [unscheduledTarget,setUnscheduledTarget]=useState<Insertion|null>(null);
 const [calendarPreview,setCalendarPreview]=useState<HTMLElement|null>(null);
 const [subDrag,setSubDrag]=useState<number|null>(null);
 const undoToast=useRef<number|null>(null);
 const revision=useRef(0);
 const flashTimer=useRef<number|undefined>(undefined);
 const editBaseline=useRef('');
 const allowClose=useRef(false);
 const dirty=Boolean(edit&&(JSON.stringify(edit)!==editBaseline.current||newTag.trim()||newSub.trim()));
 const movable=!saving;
 const rowsRef=useRef(rows);
 useLayoutEffect(()=>{rowsRef.current=rows;},[rows]);
 const applyState=useCallback((state:WorkManagementState)=>{setRows(state.tasks.map(fromApi));setProjects(state.projects.map(projectFromApi));setPeople(state.people);setNotices(state.notices);},[]);
 const reload=useCallback(()=>{
  if(!remote)return;
  setRemoteError('');
  const readAt=revision.current;
  // 读取途中有过保存时，以保存返回的为准。
  fetchWorkManagementState().then(state=>{if(revision.current===readAt)applyState(state);setLoaded(true);}).catch((error:Error)=>setRemoteError('团队工作读取失败：'+error.message));
 },[remote,applyState]);
 // 换页时在后台刷新一次，旧内容先留着。
 useEffect(()=>{reload();},[reload,page]);
 useEffect(()=>{if(page!=='projects')setProjectFocus(undefined);},[page]);
 const leave=useUnsavedChanges(dirty,false,'本次编辑尚未保存，关闭后将丢弃修改。','workbench-before-leave');
 useEffect(()=>()=>{if(undoToast.current!==null)dismissToast(undoToast.current);window.clearTimeout(flashTimer.current);},[]);
 // before：保存失败时恢复到的列表；先显示结果再保存的操作会传入改动前的列表。
 function persist(next:Work[],before=rowsRef.current) {
  if(!remote) {
   try {
    localStorage.setItem(key,JSON.stringify(next));
    revision.current++;
    if(undoToast.current!==null){dismissToast(undoToast.current);undoToast.current=null;}
    setRows(next);setError('');return Promise.resolve(true);
   } catch {setError('本地保存失败，请检查浏览器存储空间。');toast('本地保存失败，请检查浏览器存储空间。',{tone:'error'});return Promise.resolve(false);}
  }
  // 服务端整批保存：known 带上本端读到的版本号；冲突（409）时刷新界面并提示重试。
  const known=before.map(row=>({id:row.id,revision:row.revision??0}));
  return saveWorkManagementState(next.map(toApi),known).then(state=>{
   revision.current++;
   if(undoToast.current!==null){dismissToast(undoToast.current);undoToast.current=null;}
   applyState(state);told.current=state.notice;setRemoteError('');setError('');
   return true;
  }).catch(async (error:{status?:number;message:string})=>{
   if(error.status===409) {
    try {applyState(await fetchWorkManagementState());} catch {setRows(before);}
    toast('任务已被其他人更新，界面已刷新，请重试。',{tone:'error'});setError('任务已被其他人更新，请重试。');
   } else {
    setRows(before);
    toast('保存失败：'+error.message,{tone:'error'});setError('保存失败：'+error.message);
   }
   return false;
  });
 }
 /** 保存后的提示，带上企业微信发给了谁、没送达谁。 */
 function announce(message:string,options:Parameters<typeof toast>[1]={}) {
  const {sent=[],failed=[]}=told.current??{};told.current=null;
  return toast(message+(sent.length?'已用企业微信通知'+sent.join('、')+'。':'')+(failed.length?'企业微信没有送达'+failed.join('、')+'，请自己说一声。':''),failed.length?{...options,tone:'info'}:options);
 }
 async function commitChange(next:Work[],message:string,id:string) {
  if(saving)return false;
  const previous=rows;
  setSaving(true);
  // 松手后立刻显示新位置，服务端拒绝时再恢复。
  if(remote)setRows(next);
  const saved=await persist(next,previous);
  setSaving(false);
  if(!saved)return false;
  const savedRevision=revision.current;
  setLandedId(id);window.clearTimeout(flashTimer.current);flashTimer.current=window.setTimeout(()=>setLandedId(null),600);
  // 撤销后的状态自己没权限改回去的，不给撤销。
  const undoable=next.every(row=>{const old=previous.find(item=>item.id===row.id);return !old||!reviewAsk(old,row.stage,notices)&&mayMove({...old,stage:row.stage},old.stage);});
  undoToast.current=announce(message,!undoable?{}:{action:{label:'撤销',onClick:async()=>{
   if(revision.current!==savedRevision)return;
   if(await persist(previous)){setLandedId(null);toast('已撤销操作。');}
  }}});
  return true;
 }
 function open(w:Work) {
  if(justDragged.current)return;
  // 新任务的负责人先是自己，要由上一级验收。
  const item={...structuredClone(w),owner:w.owner||currentName,...(remote&&!w.revision?{ownerUserId:currentUser!.id,owner:currentUser!.display_name,canReview:false}:{})};
  editBaseline.current=JSON.stringify(item);allowClose.current=false;
  setEdit(item);setConfirmDelete(false);setError('');setFieldErrors({});setNewSub('');setNewTag('');setSubDrag(null);
 }
 function change<K extends keyof Work>(field:K,value:Work[K]) {
  setEdit(w=>w?{...w,[field]:value}:w);
  const slot=field==='title'?'title':field==='start'||field==='due'?'dates':field==='subs'?'subs':field==='editReason'?'reason':null;
  if(slot)setFieldErrors(errors=>errors[slot]?{...errors,[slot]:undefined}:errors);
 }
 async function save(close:()=>void,asked=false) {
  if(!edit)return;
  const errors={
   title:edit.title.trim()?undefined:'请填写任务名称。',
   dates:edit.start&&edit.due&&edit.start>edit.due?'开始日期不得晚于截止日期。':undefined,
   subs:edit.subs.some(s=>!s.title.trim())?'子任务名称不能为空。':edit.subs.some(s=>s.due&&edit.due&&s.due>edit.due)?'子任务截止日期不得晚于主任务。':undefined,
   reason:asksReason&&!edit.editReason?.trim()?'请填写修改原因。':undefined,
  };
  setFieldErrors(errors);
  if(errors.title||errors.dates||errors.subs||errors.reason){setError('');if(errors.reason)requestAnimationFrame(()=>document.querySelector<HTMLElement>('.wm-form [aria-label="修改原因"]')?.focus());return;}
  if(!asked&&remote&&stageBase&&reviewAsk(stageBase,edit.stage,notices)){setAsking({work:{...stageBase,title:edit.title.trim()},to:edit.stage,go:()=>void save(close,true)});return;}
  const item={...edit,title:edit.title.trim(),tags:[...new Set([...tagsOf(edit),newTag.trim()].filter(Boolean))].join('、'),subs:newSub.trim()?[...edit.subs,{title:newSub.trim(),done:false,due:''}]:edit.subs};
  if(await persist([...rows.filter(r=>r.id!==item.id),item])){allowClose.current=true;announce('任务已保存。');close();}
 }
 /** 打开日历并翻到某天所在的周；不改用户记住的看板或日历。 */
 const showCalendar=useCallback((date:string)=>{setViewState('日历');setMonth(new Date(Number(date.slice(0,4)),Number(date.slice(5,7))-1,1));setCalendarFocus(date);},[]);
 useEffect(()=>{if(arrival.calendarDate){const date=arrival.calendarDate;arrival.calendarDate=undefined;showCalendar(date);}},[showCalendar]);
 useEffect(()=>{
  if(!loaded||!arrival.taskId)return;
  const task=rows.find(row=>row.id===arrival.taskId);arrival.taskId=undefined;
  if(task)open(task);else toast('这件任务已经删除，或者不在你能看到的范围里。',{tone:'info'});
 });
 useEffect(()=>{
  if(!calendarFocus||page!=='arrange'||!loaded)return;
  rootRef.current?.querySelector('[data-date="'+calendarFocus+'"]')?.scrollIntoView({block:'center'});setCalendarFocus('');
 },[calendarFocus,page,loaded]);
 const scopeRows=rows.filter(r=>view!=='看板'||!boardMonth||(!r.due&&!r.start)||((r.start||r.due).slice(0,7)<=boardMonth&&(r.due||r.start||'').slice(0,7)>=boardMonth));
 const options:Record<FilterKey,string[]>={owner:[...new Set(scopeRows.map(r=>r.owner||currentName))].sort(),tag:[...new Set(scopeRows.flatMap(tagsOf))].sort(),due:['逾期','今天到期','明天到期','本周到期','未来 7 天','未来 30 天','更晚','无日期'],stage:[...stages]};
 const months=[...new Set([day(month).slice(0,7),...rows.flatMap(r=>[r.start?.slice(0,7),r.due?.slice(0,7)].filter((v):v is string=>Boolean(v)))])].sort().reverse();
 const filtered=rows.filter(r=>(view!=='看板'||!boardMonth||(!r.due&&!r.start)||((r.start||r.due).slice(0,7)<=boardMonth&&(r.due||r.start||'').slice(0,7)>=boardMonth))&&(!filters.tag.length||tagsOf(r).some(t=>filters.tag.includes(t)))&&(!filters.stage.length||filters.stage.includes(r.stage))&&(!filters.owner.length||filters.owner.includes(r.owner||currentName))&&matchesDue(r.due,filters.due)&&[r.title,r.owner,r.tags,r.note].join(' ').toLowerCase().includes(query.toLowerCase())).sort(view==='看板'?compareBoardWork:compareWorkPriority);
 const compareUnscheduled=(a:Work,b:Work)=>
  (a.unscheduledOrder??Infinity)-(b.unscheduledOrder??Infinity)||compareWorkPriority(a,b);
 const unscheduled=filtered.filter(r=>!r.due).sort(compareUnscheduled);
 // 搜索、筛选或看板时间范围把全部工作都排除时，整块显示筛选无结果；没有任何任务时仍显示看板和日历，便于新建。
 const narrowing=Boolean(query.trim())||Object.values(filters).some(values=>values.length>0)||(view==='看板'&&Boolean(boardMonth));
 const noMatch=narrowing&&rows.length>0&&filtered.length===0;
 function clearAll(){setQuery('');setFilters(emptyFilters());setBoardMonth('');}
 const previewWork=calendarPreview?rows.find(r=>r.id===dragId):undefined;
 function boardCard(work:Work) {
  const tags=tagsOf(work),done=work.subs.filter(sub=>sub.done).length;
  const waiting=work.stage==='待跟进'&&work.followUp,urgent=priorityIndex(work.priority)===0&&work.stage!=='已完成';
  const reviewable=movable&&work.canReview!==false&&work.stage==='待验收',withdrawable=movable&&work.canWithdraw===true&&!work.canReview,draggable=movable&&(mayDrag(work)||work.canReview===true);
  return <article data-work-id={work.id} role="button" tabIndex={0} aria-label={work.title} className={'wm-card'+(landedId===work.id?' is-landed':'')+(reviewable||withdrawable?' has-review':'')} draggable={draggable}
   onDragStart={event=>startDrag(event,work)} onDragEnd={endBoardDrag} onClick={()=>open(work)}
   onKeyDown={event=>{if(event.target===event.currentTarget&&(event.key==='Enter'||event.key===' ')){event.preventDefault();open(work);}}}>
   {(tags.length>0||waiting||urgent)&&<span className="wm-card-top">
    {tags.length>0&&<span className="wm-card-tags"><span className="ui-meta-tag" title={tags.join('、')}><span>{tags[0]}</span></span>{tags.length>1&&<small title={tags.join('、')}>+{tags.length-1}</small>}</span>}
    {waiting?<span className="ui-status-badge wm-pill wm-warning wm-reason" title={work.followUp}><span>{work.followUp}</span></span>
     :urgent&&<span className="ui-status-badge wm-pill wm-error" title={priorities[0]}>紧急</span>}
   </span>}
   <strong className="wm-card-name" title={work.title}>{work.title}</strong>
   <span className="wm-card-bottom">
    <span className={'wm-due'+(isOverdue(work)?' is-overdue':work.due?'':' is-unset')}>{isOverdue(work)?<CalendarClock size={14} strokeWidth={1.75} aria-hidden="true"/>:<CalendarDays size={14} strokeWidth={1.75} aria-hidden="true"/>}{work.due?work.due.slice(5).replace('-','/'):'未定日期'}</span>
    {!ownedByMe(work,currentName,currentUser)&&<OwnerAvatar work={work} currentName={currentName} currentUser={currentUser}/>}
    {(reviewable||withdrawable)&&<span className="wm-review">{(withdrawable?[['撤回','处理中']] as const:[['退回','处理中'],['通过','已完成']] as const).map(([label,stage])=><button key={label} type="button" className="secondary-button" aria-label={label+'：'+work.title} onClick={event=>{event.stopPropagation();askToStage(work,stage);}}>{label}</button>)}</span>}
   </span>
   {work.subs.length>0&&<span className="wm-progress"><span><i style={{width:done/work.subs.length*100+'%'}}/></span><small>{done}/{work.subs.length}</small></span>}
  </article>;
 }
 function calendarCard(work:Work) {
  return <>
   <span className="wm-card-title"><strong>{work.title}</strong><PriorityMark priority={work.priority}/></span>
   <span className="wm-card-foot">
    <OwnerAvatar work={work} currentName={currentName} currentUser={currentUser}/>
    <span className={'ui-status-badge wm-pill '+stageClass(work.stage)}>{work.stage}</span>
    {tagsOf(work).map(tag=><span key={tag} className="wm-tag">{tag}</span>)}
   </span>
  </>;
 }
 const timelines=filters.tag.map(tag=>{
  const group=filtered.filter(r=>tagsOf(r).includes(tag));
  const starts=group.map(r=>r.start||r.due).filter(Boolean).sort();
  const ends=group.map(r=>r.due||r.start).filter(Boolean).sort();
  return {tag,start:starts[0]||'',end:ends.at(-1)||''};
 }).filter(t=>t.start&&t.end);
 function addTag(){if(!edit||!newTag.trim())return;const next=[...new Set([...tagsOf(edit),newTag.trim()])];change('tags',next.join('、'));setNewTag('');}
 const start=new Date(first);start.setDate(1-leading);
 const dates=Array.from({length:weekCount*7},(_,i)=>{const d=new Date(start);d.setDate(start.getDate()+i);return d;});
 async function move(id:string,target:BoardDrop) {
  const item=rows.find(row=>row.id===id);
  if(!item)return;
  const ordered=rows.filter(row=>row.id!==id).sort(compareBoardWork);
  const anchor=target.anchorId?ordered.findIndex(row=>row.id===target.anchorId):-1;
  const lastInStage=ordered.reduce((last,row,index)=>row.stage===target.stage?index:last,-1);
  const position=anchor>=0?anchor+Number(target.placement==='after'):lastInStage>=0?lastInStage+1:ordered.length;
  ordered.splice(position,0,{...item,stage:target.stage,followUp:target.stage==='待跟进'?item.followUp:''});
  const oldOrder=[...rows].sort(compareBoardWork).map(row=>row.id);
  if(item.stage===target.stage&&ordered.every((row,index)=>row.id===oldOrder[index]))return;
  const crossed=item.stage!==target.stage;
  const saved=commitChange(ordered.map((row,boardOrder)=>({...row,boardOrder})),crossed?'已移至'+target.stage+'。':'任务顺序已调整。',id);
  if(crossed)rootRef.current?.querySelector('[data-stage="'+target.stage+'"] .wm-column-list')?.scrollTo({top:0});
  await saved;
 }
 // 换列时放到目标列最上面，和提示框的位置一致。
 function moveToStage(id:string,stage:Stage) {
  const first=rows.filter(row=>row.stage===stage&&row.id!==id).sort(compareBoardWork)[0];
  return move(id,{stage,anchorId:first?.id??null,placement:'before'});
 }
 function askToStage(work:Work,stage:Stage) {
  if(remote&&reviewAsk(work,stage,notices))setAsking({work,to:stage,go:()=>void moveToStage(work.id,stage)});else void moveToStage(work.id,stage);
 }
 async function unscheduleAt(id:string,target:Insertion) {
  const item=rows.find(row=>row.id===id);
  if(!item)return;
  const ordered=rows.filter(row=>!row.due&&row.id!==id).sort(compareUnscheduled);
  const anchor=ordered.findIndex(row=>row.id===target.anchorId);
  const position=anchor<0?ordered.length:anchor+Number(target.placement==='after');
  ordered.splice(position,0,item);
  const ranks=new Map(ordered.map((row,index)=>[row.id,index]));
  const next=rows.map(row=>ranks.has(row.id)?{...row,due:'',unscheduledOrder:ranks.get(row.id)}:row);
  await commitChange(next,item.due?'已移到未定日期。':'任务顺序已调整。',id);
 }
 async function schedule(id:string,date:string) {
  const work=rows.find(r=>r.id===id);
  if(!work||work.due===date)return;
  const delta=work.due&&date?Date.parse(date)-Date.parse(work.due):0;
  const shift=(value:string)=>value&&delta?new Date(Date.parse(value)+delta).toISOString().slice(0,10):value;
  const fit=(value:string)=>date&&value&&value>date?date:value;
  const updated={...work,unscheduledOrder:undefined,due:date,start:work.start?fit(shift(work.start)):undefined,subs:work.subs.map(sub=>({...sub,due:fit(shift(sub.due))}))};
  await commitChange(rows.map(r=>r.id===id?updated:r),date?'已安排至 '+date+'。':'已移到未定日期。',id);
 }
 function startDrag(event:DragEvent<HTMLElement>,work:Work) {
  if(!movable){event.preventDefault();return;}
  event.dataTransfer.setData('text/plain',work.id);event.dataTransfer.effectAllowed='move';
  const card=event.currentTarget;
  // 日历里的短条拖起来换成完整卡片，内容用 portal 填入。
  const fromDate=card.classList.contains('wm-event');
  const layout=card.closest<HTMLElement>('.wm-calendar-layout');
  const started=startCard(event,{
   blank:fromDate?{className:'wm-card',width:280}:undefined,
   onHeight:layout?height=>layout.style.setProperty('--wm-insert-gap',height*.75+'px'):undefined,
  });
  if(fromDate)setCalendarPreview(started.preview);
  dragging.current={id:work.id,offsetY:started.offsetY};justDragged.current=true;
  // 起拖这一帧不能改原卡片的布局，否则浏览器会取消拖动。
  dragFrame.current=requestAnimationFrame(()=>{setDragHeight(started.height);setHeldCard(started.preview);setDragId(work.id);});
 }
 const finishDrag=useCallback(()=>{
  cancelAnimationFrame(dragFrame.current);stopCard();dragging.current=null;
  window.setTimeout(()=>{justDragged.current=false;},0);
  setDragId(null);setHeldCard(null);setBoardDrop(null);setDropDate(null);setUnscheduledTarget(null);setCalendarPreview(null);
 },[stopCard]);
 // 拖动途中列表刷新或卡片消失时，原卡片可能收不到结束事件，这里统一清掉；正滑向落点的让它滑完。
 useEffect(()=>{if(dragging.current&&!landing())finishDrag();},[rows,finishDrag,landing]);
 // 没放成时，看板卡片滑回原位再收起。
 function endBoardDrag() {
  window.setTimeout(()=>{justDragged.current=false;},0);
  if(!landing())landCard(homeSlot(),finishDrag);
 }
 useEffect(()=>()=>cancelAnimationFrame(dragFrame.current),[]);
 function boardTarget(stage:Stage,column:HTMLElement,pointerY:number):BoardDrop|null {
  const current=dragging.current,item=current&&rows.find(row=>row.id===current.id);
  if(!current||!item||!mayMove(item,stage))return null;
  return item.stage===stage?{stage,...reorderAt(column,current.id,pointerY-current.offsetY)}:{stage,anchorId:null,placement:'before'};
 }
 const homeSlot=()=>rootRef.current?.querySelector('.drag-slot.is-active');
 function dropOnBoard(stage:Stage,column:HTMLElement,pointerY:number) {
  const id=dragging.current?.id,target=boardTarget(stage,column,pointerY);
  const item=rows.find(row=>row.id===id),crossed=Boolean(item&&item.stage!==stage);
  if(item&&!mayMove(item,stage))toast(item.stage==='待验收'||stage==='已完成'||item.ownerLeft?reviewNote(item):'这不是你的任务，打开后填写修改原因才能改。',{tone:'info'});
  // 要先确认的，卡片滑回原位等着。
  landCard(id&&target&&crossed&&!(remote&&item&&reviewAsk(item,stage,notices))?column.querySelector('.drop-hint'):homeSlot(),()=>{
   finishDrag();
   if(id&&target){if(crossed)askToStage(item!,stage);else void move(id,target);}
  });
 }
 function changeMonth(direction:-1|0|1) {
  const next=direction===0?new Date():new Date(month.getFullYear(),month.getMonth()+direction,1);
  setMonth(new Date(next.getFullYear(),next.getMonth(),1));
 }
 function moveSub(from:number,to:number) {
  if(!edit||from===to||to<0||to>=edit.subs.length)return;
  const next=[...edit.subs];const [item]=next.splice(from,1);next.splice(to,0,item);change('subs',next);
 }
 function addSub() {if(edit&&newSub.trim()){change('subs',[...edit.subs,{title:newSub.trim(),done:false,due:''}]);setNewSub('');}}
 const boardDrag=view==='看板'?rows.find(row=>row.id===dragId):undefined;
 function calendarWeek(week:Date[]) {
  const dailyProjects=week.map(date=>timelines.filter(t=>t.start<=day(date)&&day(date)<=t.end).map(t=>t.tag));
  const raisedGroups:{first:number;last:number}[]=[];
  dailyProjects.forEach((projects,index)=>{
   if(!projects.length)return;
   const previous=raisedGroups.at(-1);
   if(previous&&previous.last===index-1)previous.last=index;
   else raisedGroups.push({first:index,last:index});
  });
  return <div className="wm-week" key={day(week[0])}>
   {week.map((d,i)=>{
    const date=day(d);
    const daily=filtered.filter(r=>r.due===date);
    const projects=dailyProjects[i];
    const isToday=date===day(new Date());
    // 一天最多显示两项，多出的收进「还有 N 项」。
    const visible=daily.length>2?daily.slice(0,2):daily;
    return <section key={date} data-date={date} style={{gridColumn:i+1}} className={[d.getMonth()!==month.getMonth()?'outside':'',dropDate===date?'is-drop-target':'',projects.length?'is-project-day':''].filter(Boolean).join(' ')}
     aria-label={projects.length?date+' · '+projects.join('、'):date}
     onDragOver={e=>{if(dragging.current){e.preventDefault();e.dataTransfer.dropEffect='move';setDropDate(date);}}}
     onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropDate(null);}}
     onDrop={e=>{e.preventDefault();const id=dragging.current?.id;finishDrag();if(id)void schedule(id,date);}}>
     <div className="wm-day-head"><button type="button" className={'wm-day-number'+(isToday?' wm-today':'')} aria-current={isToday?'date':undefined} aria-label={'查看 '+date+' 事项'} onClick={()=>setDayDetails(date)}>{d.getDate()}</button><button type="button" className="wm-day-add" aria-label={'在 '+date+' 新建'} onClick={()=>open(blank(date))}><Plus size={14} strokeWidth={1.75}/>新建</button></div>
     {visible.map(r=><article data-work-id={r.id} role="button" tabIndex={0} key={r.id} title={r.title} className={'wm-event'+(daily.length>2?' is-single':'')+(r.stage==='已完成'?' is-done':isOverdue(r)?' is-overdue':'')+(dragId===r.id?' is-dragging':'')+(landedId===r.id?' is-landed':'')} draggable={movable&&mayDrag(r)}
      onDragStart={e=>startDrag(e,r)} onDragEnd={finishDrag} onClick={()=>open(r)}
      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r);}}}><StageMark stage={r.stage} size={14}/><span>{r.title}</span></article>)}
     {daily.length>2&&<button type="button" className="wm-day-more" aria-label={date+' 查看当天全部事项'} onClick={()=>setDayDetails(date)}>还有 {daily.length-2} 项</button>}
    </section>;
   })}
   {raisedGroups.map(group=><span key={group.first} className="wm-project-halo" style={{gridColumn:(group.first+1)+' / '+(group.last+2)}} aria-hidden="true"/>)}
  </div>;
 }
 const editStored=rows.find(row=>row.id===edit?.id),own=!editStored||mayEdit(editStored),stageBase=editStored??(edit?{...edit,stage:'待执行' as Stage}:undefined);
 const reassigned=Boolean(edit&&editStored&&edit.ownerUserId!==editStored.ownerUserId),assignable=people.some(person=>person.id!==(editStored??edit)?.ownerUserId)&&(!editStored||editStored.canAssign===true);
 const stageChoices=stageBase?stages.filter(stage=>mayMove(stageBase,stage,true)&&(!reassigned||stage!=='待验收'&&stage!=='已完成'||stage===stageBase.stage)):[];
 // 高层改别人的任务：指派、通过、退回以外的改动要写原因。
 const contentOf=(work:Work)=>JSON.stringify([work.title,work.note,work.start||'',work.due,work.priority,work.tags,work.projectId??'',work.followUp??'',work.subs]);
 const asksReason=Boolean(edit&&editStored?.needsReason&&(newTag.trim()||newSub.trim()||contentOf(edit)!==contentOf(editStored)||edit.stage!==editStored.stage&&editStored.stage!=='待验收'&&edit.stage!=='已完成'));
 const submitted=editStored&&(editStored.stage==='待验收'||editStored.stage==='已完成');
 const ask=asking&&reviewAsk(asking.work,asking.to,notices);
 const askDialog=asking&&ask&&<DiscardChangesDialog intent="primary" title={ask.title} description={<><strong>{asking.work.title}</strong><br/>{ask.text}</>} cancelLabel="取消" confirmLabel={ask.action} onCancel={()=>setAsking(null)} onDiscard={()=>{setAsking(null);asking.go();}}/>;
 const detailDrawer=edit&&<Drawer panel dock={false} backLabel={dayDetails?"返回当天事项":undefined} title="任务详情" beforeClose={()=>allowClose.current||leave.request()} className="wm-drawer" onClose={()=>{setEdit(null);setError("");}}>{close=><form className="wm-form" onSubmit={e=>{e.preventDefault();save(close);}}>
 <section className="wm-detail-head panel-card"><div className="wm-badges"><span className={'ui-status-badge wm-pill '+stageClass(edit.stage)}>{edit.stage}</span>{edit.priority==='高'&&edit.stage!=='已完成'&&<span className="ui-status-badge wm-pill wm-error">高优先</span>}</div>
 <div className="wm-title-field"><span className="wm-field-label" aria-hidden="true">任务名称<em>*</em></span>
 <input className="wm-title-input" aria-label="任务名称" aria-required="true" aria-invalid={Boolean(fieldErrors.title)} aria-describedby={fieldErrors.title?'wm-title-error':undefined} placeholder="输入任务名称" disabled={!own} value={edit.title} onChange={e=>change('title',e.target.value)}/>
 {fieldErrors.title&&<small id="wm-title-error" className="wm-field-error" role="alert">{fieldErrors.title}</small>}</div>
 <div className="wm-badges"><span className="wm-meta">{edit.owner||currentName}{edit.department&&!reassigned&&' · '+edit.department}</span><span className="wm-meta">{edit.due||'未设截止'}</span><span className="wm-meta">优先级 {priorities[priorityIndex(edit.priority)]}</span></div>
 {editStored?.edited&&<p className="wm-notice">{shortDate(beijingDay(editStored.edited.at))} {editStored.edited.by}改了{editStored.edited.changes.join('、')}：{editStored.edited.reason}</p>}</section>
 <fieldset className="wm-parts" disabled={!own}><section className="panel-card wm-field"><h3>说明</h3><AutoNote value={edit.note} onChange={v=>change('note',v)}/></section></fieldset>
 <section className="wm-field panel-card"><h3>属性</h3><div className="wm-field-grid">
 {remote&&<div className="wm-control"><span>负责人</span>{assignable?<PersonMenu people={people} value={edit.ownerUserId} name={edit.owner} label={editStored?'指派给':'负责人'} onSelect={person=>setEdit(work=>work&&{...work,owner:person.name,ownerUserId:person.id})}/>:<strong>{edit.owner}</strong>}</div>}
 {editStored?.ownerLeft&&!reassigned&&<small className="wm-grid-note is-warning">负责人已离职或没有账号，{assignable?'请重新指派。':'等上级重新指派。'}</small>}
 {reassigned&&<small className="wm-grid-note">保存后指派给{edit.owner}，任务归到{people.find(person=>person.id===edit.ownerUserId)?.department||'对方的部门'}。</small>}
 {!reassigned&&editStored?.assigned&&<small className="wm-grid-note">{shortDate(beijingDay(editStored.assigned.at))} {editStored.assigned.by}{editStored.assigned.from?'从'+editStored.assigned.from+'换过来':'指派'}</small>}
 {people.length>1&&submitted&&editStored.stage==='待验收'&&<small className="wm-grid-note">已提交验收，退回后才能重新指派。</small>}
 <div className="wm-control"><span>状态</span><WorkbenchOptionMenu label="状态" value={edit.stage} disabled={stageChoices.length<2} options={stageChoices.map(s=>({value:s,label:s,icon:<StageMark stage={s} size={14}/>}))} onSelect={s=>change('stage',s as Stage)} side="right"/></div>
 {remote&&edit.canReview===false&&edit.stage==='待验收'&&editStored&&<small className="wm-grid-note">{editStored.reviewers?.length?'由'+editStored.reviewers.join('、')+'通过后才算完成。':reviewNote(editStored)}</small>}
 {edit.stage==='待跟进'&&<label>待跟进原因<input maxLength={30} disabled={!own} placeholder="如：等物业回复" value={edit.followUp??''} onChange={e=>change('followUp',e.target.value)}/></label>}
 <label>开始日期<input type="date" disabled={!own} value={edit.start||''} onChange={e=>change('start',e.target.value)}/></label>
 <label>截止日期<input type="date" disabled={!own} aria-invalid={Boolean(fieldErrors.dates)} aria-describedby={fieldErrors.dates?'wm-dates-error':undefined} value={edit.due} onChange={e=>change('due',e.target.value)}/></label>
 {fieldErrors.dates&&<small id="wm-dates-error" className="wm-field-error wm-grid-error" role="alert">{fieldErrors.dates}</small>}
 <div className="wm-control"><span>优先级</span><WorkbenchOptionMenu label="优先级" disabled={!own} value={priorities[priorityIndex(edit.priority)]} options={priorities.map(p=>({value:p,label:p,icon:<PriorityMark priority={p}/>}))} onSelect={p=>change('priority',p)} side="right"/></div>
 {remote&&<div className="wm-control"><span>所属项目</span><WorkbenchOptionMenu label="所属项目" disabled={!own} value={edit.projectId??''} options={[{value:'',label:'不归项目'},...projects.filter(p=>!p.ended||p.id===edit.projectId).map(p=>({value:p.id,label:p.name}))]} onSelect={id=>change('projectId',id||undefined)} side="right"/></div>}
 </div></section>
 <fieldset className="wm-parts" disabled={!own}>
 <section className="wm-field panel-card"><h3>项目标签</h3><div className="wm-badges">{tagsOf(edit).map(t=><span className="wm-tag" key={t}>{t}<button type="button" aria-label={'移除标签 '+t} onClick={()=>change('tags',tagsOf(edit).filter(x=>x!==t).join('、'))}><X size={14} strokeWidth={1.75}/></button></span>)}</div>
 <input aria-label="新增项目标签" placeholder="输入标签，回车新增" value={newTag} onChange={e=>setNewTag(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addTag();}}}/></section>
 <section className="wm-field panel-card"><h3>子任务 {edit.subs.length>0&&<small>{edit.subs.filter(s=>s.done).length}/{edit.subs.length}</small>}</h3>
 {edit.subs.length>0&&<div className="wm-progress"><span><i style={{width:(edit.subs.filter(s=>s.done).length/edit.subs.length*100)+'%'}}/></span></div>}
 {edit.subs.map((s,i)=><div className={'wm-sub'+(s.done?' is-done':'')+(subDrag===i?' is-dragging':'')} key={i}
  onDragOver={event=>{if(subDrag!==null){event.preventDefault();event.dataTransfer.dropEffect='move';}}} onDrop={event=>{if(subDrag!==null){event.preventDefault();moveSub(subDrag,i);setSubDrag(null);}}}>
  <span className="wm-sub-grip" draggable={own} onDragStart={event=>{event.dataTransfer.setData('text/plain',String(i));event.dataTransfer.effectAllowed='move';setSubDrag(i);}} onDragEnd={()=>setSubDrag(null)} title="拖动调整子任务顺序"><GripVertical size={16} strokeWidth={1.75}/></span>
  <input type="checkbox" aria-label="完成子任务" checked={s.done} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,done:e.target.checked}:x))}/><input className="wm-sub-title" aria-label="子任务名称" value={s.title} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,title:e.target.value}:x))}/><input aria-label="子任务截止日期" type="date" max={edit.due||undefined} value={s.due} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,due:e.target.value}:x))}/>
  <div className="wm-sub-actions"><button className="icon-button" type="button" aria-label="上移子任务" disabled={i===0} onClick={()=>moveSub(i,i-1)}><ChevronUp size={14} strokeWidth={1.75}/></button><button className="icon-button" type="button" aria-label="下移子任务" disabled={i===edit.subs.length-1} onClick={()=>moveSub(i,i+1)}><ChevronDown size={14} strokeWidth={1.75}/></button><button className="icon-button" type="button" aria-label="移除子任务" onClick={()=>change('subs',edit.subs.filter((_,j)=>i!==j))}><X size={14} strokeWidth={1.75}/></button></div></div>)}
 <div className="wm-sub-add"><input aria-label="新子任务" placeholder="添加子任务，回车确认" value={newSub} onChange={e=>setNewSub(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addSub();}}}/><button className="secondary-button" type="button" onClick={addSub}>添加</button></div>
 {fieldErrors.subs?<small className="wm-field-error" role="alert">{fieldErrors.subs}</small>:<small>子任务截止不得晚于主任务截止。</small>}</section>
 </fieldset>
 {error&&<PageState error className="wm-form-error">{error}</PageState>}
 {asksReason?<section className="wm-field panel-card"><h3 className="wm-reason-title">修改原因<em>*</em></h3>
  <input aria-label="修改原因" aria-required="true" maxLength={200} placeholder="如：客户要求提前交货" aria-invalid={Boolean(fieldErrors.reason)} aria-describedby={fieldErrors.reason?'wm-reason-error':undefined} value={edit.editReason??''} onChange={e=>change('editReason',e.target.value)}/>
  {fieldErrors.reason&&<small id="wm-reason-error" className="wm-field-error" role="alert">{fieldErrors.reason}</small>}</section>
 :editStored?.needsReason&&<p className="wm-notice">这不是你的任务。指派和验收可以直接做，改内容要写原因。</p>}
 <FormFooter status={null}>{editStored&&editStored.canDelete!==false&&own&&(editStored.stage!=='待验收'||editStored.canReview!==false)&&<button type="button" className="secondary-button wm-delete" onClick={()=>setConfirmDelete(true)}>删除</button>}<button type="button" className="secondary-button" onClick={close}>取消</button><button className="primary-button" type="submit">保存</button></FormFooter>
 {leave.confirmation}{askDialog}
 {confirmDelete&&<DiscardChangesDialog title="删除这项任务？" description={'「'+(edit.title.trim()||'未命名任务')+'」及其子任务将被删除，删除后无法恢复。'} cancelLabel="取消" confirmLabel="删除" disabled={deleting}
  onCancel={()=>setConfirmDelete(false)} onDiscard={async()=>{setDeleting(true);const done=await persist(rows.filter(r=>r.id!==edit.id));setDeleting(false);setConfirmDelete(false);if(done){allowClose.current=true;toast('任务已删除。');close();}}}/>}
 </form>}</Drawer>;
 return <section ref={rootRef} className={'wm'+(embedded&&page==='arrange'&&view==='看板'?' is-board':'')} aria-label="团队工作">
 {calendarPreview&&previewWork&&createPortal(calendarCard(previewWork),calendarPreview)}
 {actionSlot&&loaded&&(page==='overview'||page==='arrange')&&createPortal(<div className="wmr-head-end">{page==='arrange'&&currentUser?.is_system_admin&&<Suspense fallback={null}><Notices onSaved={reload}/></Suspense>}<HeaderCreate label="新建任务" onClick={()=>open(blank())}/></div>,actionSlot)}
 {!embedded&&<header className="wm-head"><div><h1>团队工作</h1><p className="wm-notice">预览数据保存在当前浏览器，仅供本机验证。</p></div><HeaderCreate label="新建任务" onClick={()=>open(blank())}/></header>}
 {page==='overview'&&<Suspense fallback={<WorkbenchLoading local title="正在加载概览"/>}><Overview rows={rows} projects={projects} currentName={currentName} currentUser={currentUser} loaded={loaded} error={remoteError} onRetry={reload}
  onOpenTask={open} onArrange={()=>onPageChange?.('arrange')} onCalendar={date=>{showCalendar(date);onPageChange?.('arrange');}} onProjects={id=>{setProjectFocus(id);onPageChange?.('projects');}}/></Suspense>}
 {page==='projects'&&<Suspense fallback={<WorkbenchLoading local skeleton="list" title="正在加载项目进度"/>}><Projects rows={rows} projects={projects} people={people} currentName={currentName} currentUser={currentUser} loaded={loaded} error={remoteError} focusId={projectFocus} actionSlot={actionSlot} onRetry={reload} onOpenTask={open}
  onState={state=>{revision.current++;applyState(state);}}/></Suspense>}
 {page==='weekly'&&<Suspense fallback={<WorkbenchLoading local skeleton="text" title="正在加载每周总结"/>}><Weekly rows={rows} currentName={currentName} currentUser={currentUser} loaded={loaded} error={remoteError} actionSlot={actionSlot} onRetry={reload} onOpenTask={open} onArrange={()=>onPageChange?.('arrange')}/></Suspense>}
 {page==='arrange'&&<><div className="wm-tools">
 <SearchField className="search-field--compact wm-search" label="搜索任务" placeholder="搜索名称、负责人、标签" value={query} onValue={setQuery}/>
 {view==='看板'?<WorkbenchOptionMenu label="看板月份" display={'月份：'+(boardMonth||'全部')} value={boardMonth} options={[{value:'',label:'全部'},...months.map(m=>({value:m,label:m}))]} onSelect={setBoardMonth} side="right" className="wm-range"/>
 :<div className="wm-month" role="group" aria-label="日历月份"><div className="wm-month-box">
  <button type="button" className="icon-button" aria-label="上月" onClick={()=>changeMonth(-1)}><ChevronLeft size={16} strokeWidth={1.75}/></button>
  <strong>{month.getFullYear()}年{month.getMonth()+1}月</strong>
  <button type="button" className="icon-button" aria-label="下月" onClick={()=>changeMonth(1)}><ChevronRight size={16} strokeWidth={1.75}/></button></div>
  <button type="button" className="secondary-button" onClick={()=>changeMonth(0)}>今天</button>
 </div>}
 <FilterMenu filters={filters} setFilters={setFilters} options={options} currentName={currentName}/>
 <div className="wm-tools-end">
  {view==='日历'&&<button type="button" className="secondary-button wm-unscheduled-toggle" aria-expanded={unscheduledOpen} aria-controls="wm-unscheduled" onClick={()=>setUnscheduledOpen(open=>!open)}><CalendarOff size={16} strokeWidth={1.75}/>未定日期<span>{unscheduled.length}</span></button>}
  <SegmentedControl value={view} options={['看板','日历'] as const} onChange={setView} label="工作安排视图" renderOption={v=><span className="wm-view-option">{v==='看板'?<Columns3 size={16} strokeWidth={1.75}/>:<CalendarDays size={16} strokeWidth={1.75}/>}<span>{v}</span></span>}/>
 </div>
 </div>
 {remote&&!loaded?(remoteError?<PageState error className="wm-state" onRetry={reload}><p>{remoteError}</p></PageState>:<WorkbenchLoading local title="正在读取团队工作"/>):
  noMatch?<EmptyState icon={SearchX} title="没有符合条件的任务">当前条件下没有任务，调整搜索或筛选后再看。<div className="wm-empty-actions"><button type="button" className="secondary-button" onClick={clearAll}>清除筛选</button></div></EmptyState>:
  view==='看板'?<div className="wm-board" data-drag-board="">{heldCard&&boardDrag&&<DragCardLabel card={heldCard} action={boardDrop&&boardDrop.stage!==boardDrag.stage?dropAction(boardDrag,boardDrop.stage):null}/>}{stages.map(s=>{
   const cards=filtered.filter(r=>r.stage===s);
   const over=boardDrop?.stage===s;
   const receiving=Boolean(boardDrag&&boardDrag.stage!==s&&mayMove(boardDrag,s));
   const action=boardDrag&&receiving?dropAction(boardDrag,s):null;
   let reordering=false;
   // 列内换顺序时只改显示次序，不挪动正在拖的卡片节点。
   let shown=cards.map(r=>r.id);
   if(boardDrag&&!receiving&&over&&boardDrop.anchorId){
    shown=shown.filter(id=>id!==boardDrag.id);
    shown.splice(shown.indexOf(boardDrop.anchorId)+Number(boardDrop.placement==='after'),0,boardDrag.id);
    reordering=shown.some((id,index)=>id!==cards[index].id);
   }
   return <section key={s} data-stage={s} className={'wm-column'+dropColumnClass(receiving?over?'target':'open':boardDrag&&boardDrag.stage!==s?'closed':null)}
    onDragEnter={e=>{if(dragging.current){e.preventDefault();e.dataTransfer.dropEffect='move';}}}
    onDragOver={e=>{
     const target=boardTarget(s,e.currentTarget,e.clientY);
     // 不能放的列也接住，松手后说明原因。
     if(dragging.current)e.preventDefault();
     if(!target)return;
     e.dataTransfer.dropEffect='move';
     if(landing()||boardDrop?.stage===target.stage&&boardDrop.anchorId===target.anchorId&&boardDrop.placement===target.placement)return;
     // 同列换顺序时其他卡片滑开；换列由凹槽撑开。
     if(target.anchorId)glide(e.currentTarget,()=>setBoardDrop(target));else setBoardDrop(target);
    }}
    onDragLeave={e=>{if(!landing()&&!e.currentTarget.contains(e.relatedTarget as Node))setBoardDrop(previous=>previous?.stage===s?null:previous);}}
    onDrop={e=>{e.preventDefault();dropOnBoard(s,e.currentTarget,e.clientY);}}>
    <header><span className="wm-column-title"><StageMark stage={s}/><strong>{s}</strong></span><span className="wm-column-count">{cards.length}</span></header>
    {action&&<DropHint icon={action.icon} hint={action.hint} active={over} height={dragHeight}/>}
    {cards.length===0&&!receiving&&<EmptyState compact icon={Inbox} className="wm-column-empty" title={'暂无'+s+'任务'}/>}
    {cards.length>0&&<div className="wm-column-list fading-scrollbar" role="region" aria-label={s+'任务列表'} tabIndex={0}>
     {cards.map(r=><DragSlot key={r.id} active={dragId===r.id} target={reordering} style={{order:shown.indexOf(r.id)}}>{boardCard(r)}</DragSlot>)}
    </div>}
    {s==='待执行'&&<button type="button" className="wm-add" onClick={()=>open({...blank(),stage:s})}><Plus size={14} strokeWidth={1.75}/>新建{s}任务</button>}
   </section>;
  })}</div>:<div className={'wm-calendar-layout'+(unscheduledOpen?' has-unscheduled':'')}>
 <div className="wm-calendar-main">
  <div className="wm-calendar fading-scrollbar"><div className="wm-weekdays">{['周一','周二','周三','周四','周五','周六','周日'].map(d=><strong key={d}>{d}</strong>)}</div>
  <div className="wm-calendar-month-body">{Array.from({length:weekCount},(_,i)=>calendarWeek(dates.slice(i*7,i*7+7)))}</div></div>
  <div className="wm-legend" aria-label="状态图例"><span><StageMark stage="待执行"/>待执行</span><span><StageMark stage="处理中"/>处理中</span><span><StageMark stage="待跟进"/>待跟进、待验收</span><span><StageMark stage="已完成" size={14}/>已完成</span></div>
 </div>
 {unscheduledOpen&&<aside id="wm-unscheduled" className={'wm-unscheduled'+(unscheduledTarget?' is-drop-target':'')} aria-labelledby="wm-unscheduled-title"
  onDragEnter={event=>{if(dragging.current)event.preventDefault();}}
  onDragOver={event=>{
   const current=dragging.current;
   if(!current)return;
   event.preventDefault();
   event.dataTransfer.dropEffect='move';
   const target=insertionAt(event.currentTarget,current.id,event.clientY);
   setUnscheduledTarget(previous=>previous?.anchorId===target.anchorId&&previous.placement===target.placement?previous:target);
  }}
  onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setUnscheduledTarget(null);}}
  onDrop={event=>{
   event.preventDefault();
   const id=dragging.current?.id;
   const target=id?insertionAt(event.currentTarget,id,event.clientY):null;
   finishDrag();
   if(id&&target)void unscheduleAt(id,target);
  }}>
  <header><h2 id="wm-unscheduled-title">未定日期</h2><button type="button" className="icon-button" aria-label="收起未定日期" onClick={()=>setUnscheduledOpen(false)}><X size={16} strokeWidth={1.75}/></button></header>
  {unscheduled.length===0?<EmptyState compact icon={CalendarDays} title="没有未定日期的任务"/>:
    <div className="wm-unscheduled-list fading-scrollbar">{unscheduled.map(r=>
     <div className="wm-card-shell" key={r.id}>
      <article data-work-id={r.id} role="button" tabIndex={0}
       className={'wm-card'+(dragId===r.id?' is-dragging':'')+(landedId===r.id?' is-landed':'')+(unscheduledTarget?.anchorId===r.id?' is-insert-'+unscheduledTarget.placement:'')}
       draggable={movable&&mayDrag(r)} onDragStart={e=>startDrag(e,r)} onDragEnd={finishDrag} onClick={()=>open(r)}
       onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r);}}}>
       {calendarCard(r)}
      </article>
     </div>
    )}</div>}
 </aside>}
 </div>}</>}
 {dayDetails?<Drawer panel dock={false} title="当天事项" label={dayDetails} className="wm-drawer" onClose={()=>setDayDetails(null)}>
  <div className="wm-day-list">
   {rows.filter(r=>r.due===dayDetails).sort((a,b)=>priorityIndex(a.priority)-priorityIndex(b.priority)).map(r=><button type="button" className="wm-day-task panel-card" key={r.id} onClick={()=>open(r)}>
    <span className="wm-card-title"><strong>{r.title}</strong><PriorityMark priority={r.priority}/></span>
    <span className="wm-day-task-meta"><span className={'ui-status-badge wm-pill '+stageClass(r.stage)}>{r.stage}</span><span>{r.owner||currentName}</span></span>
    {tagsOf(r).length>0&&<span className="wm-badges">{tagsOf(r).map(tag=><span className="wm-tag" key={tag}>{tag}</span>)}</span>}
   </button>)}
   {!rows.some(r=>r.due===dayDetails)&&<EmptyState compact icon={CalendarDays} title="当天暂无事项"/>}
   <button type="button" className="secondary-button" onClick={()=>open(blank(dayDetails))}><Plus size={16} strokeWidth={1.75}/> 新建任务</button>
  </div>
  {detailDrawer}
 </Drawer>:detailDrawer}
 {!edit&&askDialog}

 </section>;
}
