import {createPortal} from 'react-dom';
import {useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent} from 'react';
import {CalendarDays, Columns3, Plus, ChevronLeft, ChevronRight, X, ListFilter, UserRound, Tag, Clock, CircleDot, Ellipsis, GripVertical, ChevronUp, ChevronDown, Check, Inbox, SearchX} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import {SegmentedControl} from '../components/SegmentedControl';
import {SearchField} from '../components/SearchField';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState, FormFooter, PageState, WorkbenchLoading} from '../components/WorkbenchLayout';
import {DiscardChangesDialog, useFadingScrollbars, useUnsavedChanges} from '../components/Interaction';
import {UserAvatar} from '../components/UserAvatar';
import {dismissToast, toast} from '../components/Toaster';
import {fetchWorkManagementState, saveWorkManagementState, type WorkManagementApiTask} from '../api';
import type {CurrentUser} from '../types';
import './workManagement.css';

const stages = ['待执行','进行中','待验收','已完成'] as const;
type Stage = typeof stages[number];
function stageClass(s:Stage) {return ({'待执行':'wm-neutral','进行中':'wm-neutral','待验收':'wm-warning','已完成':'wm-success'})[s];}
type Sub = {id?:string; title:string; done:boolean; due:string};
type Work = {id:string; title:string; stage:Stage; owner:string; ownerUserId?:string; start?:string; due:string; priority:string; tags:string; note:string; subs:Sub[]; boardOrder?:number; unscheduledOrder?:number; revision?:number};
type Insertion = {anchorId:string|null; placement:'before'|'after'};
type BoardDrop = Insertion & {stage:Stage};
type FilterKey='owner'|'tag'|'due'|'stage';
type Filters=Record<FilterKey,string[]>;
const emptyFilters=():Filters=>({owner:[],tag:[],due:[],stage:[]});
const filterDims=[{key:'owner',label:'负责人',icon:UserRound},{key:'tag',label:'项目标签',icon:Tag},{key:'due',label:'截止时间',icon:Clock},{key:'stage',label:'状态',icon:CircleDot}] as const;
const priorities=['重要且紧急','重要不紧急','紧急不重要','不重要不紧急'];
function priorityIndex(p:string){return p==='高'?0:p==='中'?1:p==='低'?3:Math.max(0,priorities.indexOf(p));}
function compareWorkPriority(a:Work,b:Work) {
 return priorityIndex(a.priority)-priorityIndex(b.priority)||(a.due||'9999').localeCompare(b.due||'9999');
}
function compareBoardWork(a:Work,b:Work) {
 return (a.boardOrder??Number.MAX_SAFE_INTEGER)-(b.boardOrder??Number.MAX_SAFE_INTEGER)||compareWorkPriority(a,b);
}
function insertionAt(column:HTMLElement,dragId:string,pointerY:number):Insertion {
 const list=column.querySelector<HTMLElement>('.wm-column-list, .wm-unscheduled-list');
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
   {preset('我的工作','owner',currentName)}{preset('本周到期','due','本周到期')}{preset('逾期','due','逾期')}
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
function blank(due=''):Work {return {id:crypto.randomUUID(),title:'',stage:'待执行',owner:'',due,priority:'重要不紧急',tags:'',note:'',subs:[]};}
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
function load():Work[] {try {const raw=localStorage.getItem(key); if(raw===null)return sampleWorks(); const data=JSON.parse(raw); return Array.isArray(data)?data:[];} catch {return [];}}
// 服务端任务与界面任务的互转：接口字段为 snake_case，界面上标签是顿号连接的字符串。
function fromApi(task:WorkManagementApiTask):Work {
 return {id:task.id,title:task.title,stage:(stages as readonly string[]).includes(task.stage)?task.stage as Stage:'待执行',owner:task.owner_name,ownerUserId:task.owner_user_id??undefined,
  start:task.start??undefined,due:task.due??'',priority:task.priority,tags:task.tags.join('、'),note:task.note,
  subs:task.subs.map(sub=>({id:sub.id,title:sub.title,done:sub.done,due:sub.due??''})),
  boardOrder:task.board_order,unscheduledOrder:task.unscheduled_order??undefined,revision:task.revision};
}
function toApi(work:Work) {
 return {id:work.id,title:work.title,stage:work.stage,start:work.start||null,due:work.due||null,
  priority:work.priority,tags:tagsOf(work),note:work.note,owner:work.owner||'',
  subs:work.subs.map(sub=>({id:sub.id,title:sub.title,done:sub.done,due:sub.due||null})),
  board_order:work.boardOrder??0,unscheduled_order:work.unscheduledOrder??null};
}
function OwnerAvatar({work,currentName,currentUser}:{work:Work;currentName:string;currentUser?:CurrentUser}) {
 const name=work.owner||currentName;
 const mine=currentUser&&(work.ownerUserId?work.ownerUserId===currentUser.id:name===currentUser.display_name);
 return <span className="wm-owner" title={name}><UserAvatar className="wm-avatar" user={{id:work.ownerUserId||name,display_name:name,avatar_id:mine?currentUser.avatar_id:null}}/></span>;
}
export function WorkManagementWorkbench({currentName='自己', embedded=false, currentUser}:{currentName?:string; embedded?:boolean; currentUser?:CurrentUser}) {
 const remote=Boolean(currentUser);
 const [rows,setRows]=useState<Work[]>(remote?[]:load);
 const [canEdit,setCanEdit]=useState(!remote);
 const [remoteError,setRemoteError]=useState('');
 const [loaded,setLoaded]=useState(!remote);
 const [view,setView]=useState<'看板'|'日历'>('看板');
 const [month,setMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
 const first=new Date(month.getFullYear(),month.getMonth(),1);
 const daysInMonth=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
 // 日历从周一开始：月初前补齐到周一。
 const leading=(first.getDay()+6)%7;
 const weekCount=Math.ceil((leading+daysInMonth)/7);
 const [query,setQuery]=useState('');
 const [filters,setFilters]=useState<Filters>(emptyFilters);
 const [edit,setEdit]=useState<Work|null>(null);
 const [dayDetails,setDayDetails]=useState<string|null>(null);
 const calendarRef=useRef<HTMLDivElement>(null);
 const [rowHeight,setRowHeight]=useState(128);
 useLayoutEffect(()=>{
  const calendar=calendarRef.current;
  if(!calendar)return;
  const layout=calendar.parentElement;
  if(!layout)return;
  const host=calendar.closest<HTMLElement>('.app-main');
  const measure=()=>{
   const top=calendar.getBoundingClientRect().top;
   const contentTop=host?top-host.getBoundingClientRect().top+host.scrollTop:top+window.scrollY;
   const viewportHeight=host?host.clientHeight:window.innerHeight;
   const weekdayHeight=calendar.querySelector('.wm-weekdays')?.getBoundingClientRect().height??28;
   const horizontalScrollbar=Math.max(0,calendar.offsetHeight-calendar.clientHeight-2);
   const available=viewportHeight-contentTop-weekdayHeight-horizontalScrollbar-24-2;
   // 宽屏为未安排任务保留 240px 列宽及 16px 间距，日期格同时受可用宽高限制。
   const availableWidth=layout.clientWidth-(layout.clientWidth>=1048?256:0)-2;
   const squareSize=Math.floor(Math.min(available/weekCount,availableWidth/7)/4)*4;
   setRowHeight(Math.max(112,Math.min(160,squareSize)));
  };
  measure();
  const observer=new ResizeObserver(measure);
  if(host)observer.observe(host);
  observer.observe(layout);
  window.addEventListener('resize',measure);
  return()=>{observer.disconnect();window.removeEventListener('resize',measure);};
 },[view,weekCount,filters]);
 const [error,setError]=useState('');
 const [fieldErrors,setFieldErrors]=useState<{title?:string;dates?:string;subs?:string}>({});
 const [confirmDelete,setConfirmDelete]=useState(false);
 const [deleting,setDeleting]=useState(false);
 const [dragId,setDragId]=useState<string|null>(null);
 const [boardDrop,setBoardDrop]=useState<BoardDrop|null>(null);
 const [dropDate,setDropDate]=useState<string|null>(null);
 const [newSub,setNewSub]=useState('');
 const [newTag,setNewTag]=useState('');
 const [boardMonth,setBoardMonth]=useState('');
 const [editingOwner,setEditingOwner]=useState(false);
 const rootRef=useRef<HTMLElement>(null);
 useFadingScrollbars(rootRef);
 const [landedId,setLandedId]=useState<string|null>(null);
 const [unscheduledTarget,setUnscheduledTarget]=useState<Insertion|null>(null);
 const [calendarPreview,setCalendarPreview]=useState<HTMLElement|null>(null);
 const [subDrag,setSubDrag]=useState<number|null>(null);
 const undoToast=useRef<number|null>(null);
 const revision=useRef(0);
 const flashTimer=useRef<number|undefined>(undefined);
 const beforeMove=useRef<Map<string,DOMRect>|null>(null);
 const editBaseline=useRef('');
 const allowClose=useRef(false);
 const dirty=Boolean(edit&&(JSON.stringify(edit)!==editBaseline.current||newTag.trim()||newSub.trim()));
 const editable=!remote||canEdit;
 const reload=useCallback(()=>{
  if(!remote)return;
  setRemoteError('');
  fetchWorkManagementState().then(state=>{setRows(state.tasks.map(fromApi));setCanEdit(state.can_edit);setLoaded(true);}).catch((error:Error)=>setRemoteError('工作管理读取失败：'+error.message));
 },[remote]);
 useEffect(()=>{reload();},[reload]);
 const leave=useUnsavedChanges(dirty,false,'本次编辑尚未保存，关闭后将丢弃修改。','workbench-before-leave');
 useEffect(()=>()=>{if(undoToast.current!==null)dismissToast(undoToast.current);window.clearTimeout(flashTimer.current);},[]);
 useLayoutEffect(()=>{
  const previous=beforeMove.current;
  beforeMove.current=null;
  if(!previous||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const timing=getComputedStyle(document.documentElement);
  const easing=timing.getPropertyValue('--ease-press-release').trim()||'ease-out';
  rootRef.current?.querySelectorAll<HTMLElement>('[data-work-id]').forEach(card=>{
   const old=previous.get(card.dataset.workId!);
   if(!old)return;
   const current=card.getBoundingClientRect(),x=old.x-current.x,y=old.y-current.y;
   if(Math.abs(x)>1||Math.abs(y)>1)card.animate([{transform:'translate('+x+'px,'+y+'px)'},{transform:'translate(0,0)'}],{duration:200,easing});
  });
 },[rows]);
 function persist(next:Work[]) {
  if(!remote) {
   try {
    localStorage.setItem(key,JSON.stringify(next));
    revision.current++;
    if(undoToast.current!==null){dismissToast(undoToast.current);undoToast.current=null;}
    setRows(next);setError('');return Promise.resolve(true);
   } catch {setError('本地保存失败，请检查浏览器存储空间。');toast('本地保存失败，请检查浏览器存储空间。',{tone:'error'});return Promise.resolve(false);}
  }
  // 服务端整批保存：known 带上本端读到的版本号；冲突（409）时刷新界面并提示重试。
  const known=rows.map(row=>({id:row.id,revision:row.revision??0}));
  return saveWorkManagementState(next.map(toApi),known).then(state=>{
   revision.current++;
   if(undoToast.current!==null){dismissToast(undoToast.current);undoToast.current=null;}
   setRows(state.tasks.map(fromApi));setCanEdit(state.can_edit);setRemoteError('');setError('');
   return true;
  }).catch(async (error:{status?:number;message:string})=>{
   if(error.status===409) {
    try {const state=await fetchWorkManagementState();setRows(state.tasks.map(fromApi));setCanEdit(state.can_edit);} catch {/* 状态读取失败时保留当前界面 */}
    toast('任务已被其他人更新，界面已刷新，请重试。',{tone:'error'});setError('任务已被其他人更新，请重试。');
   } else {
    toast('保存失败：'+error.message,{tone:'error'});setError('保存失败：'+error.message);
   }
   return false;
  });
 }
 async function commitChange(next:Work[],message:string,id:string) {
  const previous=rows;
  beforeMove.current=new Map(Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-work-id]')??[]).map(card=>[card.dataset.workId!,card.getBoundingClientRect()]));
  if(!await persist(next)){beforeMove.current=null;return;}
  const savedRevision=revision.current;
  setLandedId(id);window.clearTimeout(flashTimer.current);flashTimer.current=window.setTimeout(()=>setLandedId(null),600);
  undoToast.current=toast(message,{action:{label:'撤销',onClick:async()=>{
   if(revision.current!==savedRevision)return;
   if(await persist(previous)){setLandedId(null);toast('已撤销操作。');}
  }}});
 }
 function open(w:Work) {
  const item={...structuredClone(w),owner:w.owner||currentName};
  editBaseline.current=JSON.stringify(item);allowClose.current=false;
  setEdit(item);setConfirmDelete(false);setError('');setFieldErrors({});setNewSub('');setNewTag('');setEditingOwner(false);setSubDrag(null);
 }
 function change<K extends keyof Work>(field:K,value:Work[K]) {
  setEdit(w=>w?{...w,[field]:value}:w);
  const slot=field==='title'?'title':field==='start'||field==='due'?'dates':field==='subs'?'subs':null;
  if(slot)setFieldErrors(errors=>errors[slot]?{...errors,[slot]:undefined}:errors);
 }
 async function save(close:()=>void) {
  if(!edit)return;
  const errors={
   title:edit.title.trim()?undefined:'请填写工作名称。',
   dates:edit.start&&edit.due&&edit.start>edit.due?'开始日期不得晚于截止日期。':undefined,
   subs:edit.subs.some(s=>!s.title.trim())?'子任务名称不能为空。':edit.subs.some(s=>s.due&&edit.due&&s.due>edit.due)?'子任务截止日期不得晚于主任务。':undefined,
  };
  setFieldErrors(errors);
  if(errors.title||errors.dates||errors.subs){setError('');return;}
  const item={...edit,title:edit.title.trim(),tags:[...new Set([...tagsOf(edit),newTag.trim()].filter(Boolean))].join('、'),subs:newSub.trim()?[...edit.subs,{title:newSub.trim(),done:false,due:''}]:edit.subs};
  if(await persist([...rows.filter(r=>r.id!==item.id),item])){allowClose.current=true;toast('工作已保存。');close();}
 }
 const scopeRows=rows.filter(r=>view!=='看板'||!boardMonth||(!r.due&&!r.start)||((r.start||r.due).slice(0,7)<=boardMonth&&(r.due||r.start||'').slice(0,7)>=boardMonth));
 const options:Record<FilterKey,string[]>={owner:[...new Set(scopeRows.map(r=>r.owner||currentName))].sort(),tag:[...new Set(scopeRows.flatMap(tagsOf))].sort(),due:['逾期','今天到期','明天到期','本周到期','未来 7 天','未来 30 天','更晚','无日期'],stage:[...stages]};
 const months=[...new Set([day(month).slice(0,7),...rows.flatMap(r=>[r.start?.slice(0,7),r.due?.slice(0,7)].filter((v):v is string=>Boolean(v)))])].sort().reverse();
 const filtered=rows.filter(r=>(view!=='看板'||!boardMonth||(!r.due&&!r.start)||((r.start||r.due).slice(0,7)<=boardMonth&&(r.due||r.start||'').slice(0,7)>=boardMonth))&&(!filters.tag.length||tagsOf(r).some(t=>filters.tag.includes(t)))&&(!filters.stage.length||filters.stage.includes(r.stage))&&(!filters.owner.length||filters.owner.includes(r.owner||currentName))&&matchesDue(r.due,filters.due)&&[r.title,r.owner,r.tags,r.note].join(' ').toLowerCase().includes(query.toLowerCase())).sort(view==='看板'?compareBoardWork:compareWorkPriority);
 const compareUnscheduled=(a:Work,b:Work)=>
  (a.unscheduledOrder??Infinity)-(b.unscheduledOrder??Infinity)||compareWorkPriority(a,b);
 const unscheduled=filtered.filter(r=>!r.due).sort(compareUnscheduled);
 // 搜索、筛选或看板时间范围把全部工作都排除时，整块显示筛选无结果；没有任何工作时仍显示看板和日历，便于新建。
 const narrowing=Boolean(query.trim())||Object.values(filters).some(values=>values.length>0)||(view==='看板'&&Boolean(boardMonth));
 const noMatch=narrowing&&rows.length>0&&filtered.length===0;
 function clearAll(){setQuery('');setFilters(emptyFilters());setBoardMonth('');}
 const previewWork=calendarPreview?rows.find(r=>r.id===dragId):undefined;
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
  ordered.splice(position,0,{...item,stage:target.stage});
  const oldOrder=[...rows].sort(compareBoardWork).map(row=>row.id);
  if(item.stage===target.stage&&ordered.every((row,index)=>row.id===oldOrder[index]))return;
  await commitChange(ordered.map((row,boardOrder)=>({...row,boardOrder})),item.stage===target.stage?'工作顺序已调整。':'已移至'+target.stage+'。',id);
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
  await commitChange(next,item.due?'已移回未安排事项。':'工作顺序已调整。',id);
 }
 async function schedule(id:string,date:string) {
  const work=rows.find(r=>r.id===id);
  if(!work||work.due===date)return;
  const delta=work.due&&date?Date.parse(date)-Date.parse(work.due):0;
  const shift=(value:string)=>value&&delta?new Date(Date.parse(value)+delta).toISOString().slice(0,10):value;
  const fit=(value:string)=>date&&value&&value>date?date:value;
  const updated={...work,unscheduledOrder:undefined,due:date,start:work.start?fit(shift(work.start)):undefined,subs:work.subs.map(sub=>({...sub,due:fit(shift(sub.due))}))};
  await commitChange(rows.map(r=>r.id===id?updated:r),date?'已安排至 '+date+'。':'已移回未安排事项。',id);
 }
 const clearPreview=useRef<(()=>void)|null>(null);
 useEffect(()=>()=>clearPreview.current?.(),[]);
 function startDrag(event:DragEvent<HTMLElement>,work:Work) {
  event.dataTransfer.setData('text/plain',work.id);event.dataTransfer.effectAllowed='move';
  setDragId(work.id);
  const card=event.currentTarget;
  const board=card.closest<HTMLElement>('.wm-board, .wm-calendar-layout')!;
  const fromDate=card.classList.contains('wm-event');
  const rect=card.getBoundingClientRect();
  const preview=fromDate?document.createElement('article'):card.cloneNode(true) as HTMLElement;
  if(fromDate)setCalendarPreview(preview);
  preview.removeAttribute('data-work-id');
  preview.inert=true;
  preview.className='wm-card wm-drag-preview';
  const panel=board.querySelector<HTMLElement>('.wm-unscheduled > header');
  const width=fromDate?Math.min(panel?.clientWidth||280,320):rect.width;
  preview.style.width=width+'px';
  const offsetX=(event.clientX-rect.left)*width/rect.width;
  const offsetY=event.clientY-rect.top;
  function follow(pointer:MouseEvent) {
   preview.style.transform=`translate3d(${pointer.clientX-offsetX}px, ${pointer.clientY-offsetY}px, 0)`;
  }
  follow(event.nativeEvent);
  // 给浏览器一个已挂载的透明拖动图像，只显示跟随指针的预览卡片。
  const dragImage=document.createElement('canvas');
  dragImage.width=dragImage.height=1;
  preview.append(dragImage);
  document.body.append(preview);
  const updateGap=()=>board.style.setProperty('--wm-insert-gap',preview.offsetHeight*.75+'px');
  updateGap();
  const observer=new ResizeObserver(updateGap);
  observer.observe(preview);
  event.dataTransfer.setDragImage(dragImage,0,0);
  document.addEventListener('dragenter',follow,true);
  document.addEventListener('dragover',follow,true);
  clearPreview.current=()=>{
   document.removeEventListener('dragenter',follow,true);
   document.removeEventListener('dragover',follow,true);
   observer.disconnect();
   preview.remove();
   board.style.removeProperty('--wm-insert-gap');
   clearPreview.current=null;
  };
 }
 function finishDrag() {clearPreview.current?.();setDragId(null);setBoardDrop(null);setDropDate(null);setUnscheduledTarget(null);setCalendarPreview(null);}
 function changeMonth(direction:-1|0|1) {
  const next=direction===0?new Date():new Date(month.getFullYear(),month.getMonth()+direction,1);
  setMonth(new Date(next.getFullYear(),next.getMonth(),1));
 }
 function moveSub(from:number,to:number) {
  if(!edit||from===to||to<0||to>=edit.subs.length)return;
  const next=[...edit.subs];const [item]=next.splice(from,1);next.splice(to,0,item);change('subs',next);
 }
 function addSub() {if(edit&&newSub.trim()){change('subs',[...edit.subs,{title:newSub.trim(),done:false,due:''}]);setNewSub('');}}
 // 日期头 32px，更多入口 28px；按格子高度分配最多三张任务卡的空间。
 const eventGap=rowHeight>=136?4:2;
 const eventHeight=Math.max(20,Math.min(28,Math.floor((rowHeight-32-28-1-eventGap*3)/3)));
 const taskArea=rowHeight-32-4-1;
 const slots=Math.min(3,Math.floor((taskArea+eventGap)/(eventHeight+eventGap)));
 const overflowSlots=Math.min(3,Math.max(1,Math.floor((taskArea+4-28)/(eventHeight+eventGap))));
 const calendarFiltered=Boolean(query.trim())||Object.values(filters).some(values=>values.length>0);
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
    const flatToday=isToday&&(projects.length>0||(calendarFiltered&&daily.length>0));
    const overflow=daily.length>slots;
    const visibleCount=overflow?overflowSlots:daily.length;
    return <section key={date} data-date={date} style={{gridColumn:i+1}} className={[d.getMonth()!==month.getMonth()?'outside':'',dropDate===date?'is-drop-target':'',projects.length?'is-project-day':''].filter(Boolean).join(' ')}
     aria-label={projects.length?date+' · '+projects.join('、'):date}
     onDragOver={e=>{if(dragId){e.preventDefault();e.dataTransfer.dropEffect='move';setDropDate(date);}}}
     onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropDate(null);}}
     onDrop={e=>{e.preventDefault();if(dragId)schedule(dragId,date);finishDrag();}}>
     <div className="wm-day-head"><button type="button" className={'wm-day-number'+(isToday?' wm-today':'')+(flatToday?' is-flat':'')} aria-current={isToday?'date':undefined} aria-label={'查看 '+date+' 事项'} onClick={()=>setDayDetails(date)}>{d.getDate()}</button>{editable&&<button className="icon-button" aria-label={'在 '+date+' 新建'} onClick={()=>open(blank(date))}><Plus size={14} strokeWidth={1.75}/></button>}</div>
     {daily.slice(0,visibleCount).map(r=><article data-work-id={r.id} role="button" tabIndex={0} key={r.id} title={r.title} className={'wm-event '+stageClass(r.stage)+(dragId===r.id?' is-dragging':'')+(landedId===r.id?' is-landed':'')} draggable={editable}
      onDragStart={e=>{if(editable)startDrag(e,r);}} onDragEnd={finishDrag} onClick={()=>open(r)}
      onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r);}}}><i/><span>{r.title}</span></article>)}
     {overflow&&<button type="button" className="wm-day-more icon-button" aria-label={date+' 查看当天全部事项'} title={'还有 '+(daily.length-visibleCount)+' 项'} onClick={()=>setDayDetails(date)}><Ellipsis size={16} strokeWidth={1.75}/><span>{daily.length-visibleCount}</span></button>}
    </section>;
   })}
   {raisedGroups.map(group=><span key={group.first} className="wm-project-halo" style={{gridColumn:(group.first+1)+' / '+(group.last+2)}} aria-hidden="true"/>)}
  </div>;
 }
 const detailDrawer=edit&&<Drawer panel dock={false} backLabel={dayDetails?"返回当天事项":undefined} title="工作详情" beforeClose={()=>allowClose.current||leave.request()} className="wm-drawer" onClose={()=>{setEdit(null);setError("");}}>{close=><form className="wm-form" onSubmit={e=>{e.preventDefault();save(close);}}>
 <section className="wm-detail-head panel-card"><div className="wm-badges"><span className={'ui-status-badge wm-pill '+stageClass(edit.stage)}>{edit.stage}</span>{edit.priority==='高'&&edit.stage!=='已完成'&&<span className="ui-status-badge wm-pill wm-error">高优先</span>}</div>
 <div className="wm-title-field"><span className="wm-field-label" aria-hidden="true">工作名称<em>*</em></span>
 <input className="wm-title-input" aria-label="工作名称" aria-required="true" aria-invalid={Boolean(fieldErrors.title)} aria-describedby={fieldErrors.title?'wm-title-error':undefined} placeholder="输入工作名称" value={edit.title} onChange={e=>change('title',e.target.value)}/>
 {fieldErrors.title&&<small id="wm-title-error" className="wm-field-error" role="alert">{fieldErrors.title}</small>}</div>
 <div className="wm-badges"><button type="button" className="secondary-button wm-meta" onClick={()=>setEditingOwner(true)}>{edit.owner||currentName}</button><span className="wm-meta">{edit.due||'未设截止'}</span><span className="wm-meta">优先级 {priorities[priorityIndex(edit.priority)]}</span></div>
 {editingOwner&&<label className="wm-field">负责人<input autoFocus value={edit.owner} onChange={e=>change('owner',e.target.value)} onBlur={()=>setEditingOwner(false)}/></label>}</section>
 <section className="panel-card wm-field"><h3>说明</h3><AutoNote value={edit.note} onChange={v=>change('note',v)}/></section>
 <section className="wm-field panel-card"><h3>属性</h3><div className="wm-field-grid">
 <div className="wm-control"><span>状态</span><WorkbenchOptionMenu label="状态" value={edit.stage} options={stages.map(s=>({value:s,label:s,icon:<i className={'wm-stage-dot '+stageClass(s)}/>}))} onSelect={s=>change('stage',s as Stage)} side="right"/></div>
 <label>开始日期<input type="date" value={edit.start||''} onChange={e=>change('start',e.target.value)}/></label>
 <label>截止日期<input type="date" aria-invalid={Boolean(fieldErrors.dates)} aria-describedby={fieldErrors.dates?'wm-dates-error':undefined} value={edit.due} onChange={e=>change('due',e.target.value)}/></label>
 {fieldErrors.dates&&<small id="wm-dates-error" className="wm-field-error wm-grid-error" role="alert">{fieldErrors.dates}</small>}
 <div className="wm-control"><span>优先级</span><WorkbenchOptionMenu label="优先级" value={priorities[priorityIndex(edit.priority)]} options={priorities.map(p=>({value:p,label:p,icon:<PriorityMark priority={p}/>}))} onSelect={p=>change('priority',p)} side="right"/></div>
 </div></section>
 <section className="wm-field panel-card"><h3>项目标签</h3><div className="wm-badges">{tagsOf(edit).map(t=><span className="wm-tag" key={t}>{t}<button type="button" aria-label={'移除标签 '+t} onClick={()=>change('tags',tagsOf(edit).filter(x=>x!==t).join('、'))}><X size={14} strokeWidth={1.75}/></button></span>)}</div>
 <input aria-label="新增项目标签" placeholder="输入标签，回车新增" value={newTag} onChange={e=>setNewTag(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addTag();}}}/></section>
 <section className="wm-field panel-card"><h3>子任务 {edit.subs.length>0&&<small>{edit.subs.filter(s=>s.done).length}/{edit.subs.length}</small>}</h3>
 {edit.subs.length>0&&<div className="wm-progress"><span><i style={{width:(edit.subs.filter(s=>s.done).length/edit.subs.length*100)+'%'}}/></span></div>}
 {edit.subs.map((s,i)=><div className={'wm-sub'+(s.done?' is-done':'')+(subDrag===i?' is-dragging':'')} key={i}
  onDragOver={event=>{if(subDrag!==null){event.preventDefault();event.dataTransfer.dropEffect='move';}}} onDrop={event=>{if(subDrag!==null){event.preventDefault();moveSub(subDrag,i);setSubDrag(null);}}}>
  <span className="wm-sub-grip" draggable onDragStart={event=>{event.dataTransfer.setData('text/plain',String(i));event.dataTransfer.effectAllowed='move';setSubDrag(i);}} onDragEnd={()=>setSubDrag(null)} title="拖动调整子任务顺序"><GripVertical size={16} strokeWidth={1.75}/></span>
  <input type="checkbox" aria-label="完成子任务" checked={s.done} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,done:e.target.checked}:x))}/><input className="wm-sub-title" aria-label="子任务名称" value={s.title} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,title:e.target.value}:x))}/><input aria-label="子任务截止日期" type="date" max={edit.due||undefined} value={s.due} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,due:e.target.value}:x))}/>
  <div className="wm-sub-actions"><button className="icon-button" type="button" aria-label="上移子任务" disabled={i===0} onClick={()=>moveSub(i,i-1)}><ChevronUp size={14} strokeWidth={1.75}/></button><button className="icon-button" type="button" aria-label="下移子任务" disabled={i===edit.subs.length-1} onClick={()=>moveSub(i,i+1)}><ChevronDown size={14} strokeWidth={1.75}/></button><button className="icon-button" type="button" aria-label="移除子任务" onClick={()=>change('subs',edit.subs.filter((_,j)=>i!==j))}><X size={14} strokeWidth={1.75}/></button></div></div>)}
 <div className="wm-sub-add"><input aria-label="新子任务" placeholder="添加子任务，回车确认" value={newSub} onChange={e=>setNewSub(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addSub();}}}/><button className="secondary-button" type="button" onClick={addSub}>添加</button></div>
 {fieldErrors.subs?<small className="wm-field-error" role="alert">{fieldErrors.subs}</small>:<small>子任务截止不得晚于主任务截止。</small>}</section>
 {error&&<PageState error className="wm-form-error">{error}</PageState>}
 {!editable&&<p className="wm-notice">当前账号只有查看权限，修改不会被保存。</p>}
 <FormFooter status={null}>{editable&&rows.some(r=>r.id===edit.id)&&<button type="button" className="secondary-button wm-delete" onClick={()=>setConfirmDelete(true)}>删除</button>}<button type="button" className="secondary-button" onClick={close}>取消</button>{editable&&<button className="primary-button" type="submit">保存</button>}</FormFooter>
 {leave.confirmation}
 {confirmDelete&&<DiscardChangesDialog title="删除这项工作？" description={'「'+(edit.title.trim()||'未命名工作')+'」及其子任务将被删除，删除后无法恢复。'} cancelLabel="取消" confirmLabel="删除" disabled={deleting}
  onCancel={()=>setConfirmDelete(false)} onDiscard={async()=>{setDeleting(true);const done=await persist(rows.filter(r=>r.id!==edit.id));setDeleting(false);setConfirmDelete(false);if(done){allowClose.current=true;toast('工作已删除。');close();}}}/>}
 </form>}</Drawer>;
 return <section ref={rootRef} className="wm" aria-label="工作管理">
 {calendarPreview&&previewWork&&createPortal(calendarCard(previewWork),calendarPreview)}
 <header className="wm-head"><div>{!embedded&&<h1>工作管理</h1>}{remote?<p className="wm-notice">数据已保存到服务端，团队内共享。</p>:<p className="wm-notice">预览数据保存在当前浏览器，仅供本机验证。</p>}</div>{editable&&loaded&&<button className="primary-button" onClick={()=>open(blank())}><Plus size={16} strokeWidth={1.75}/> 新建工作</button>}</header>
 <div className="wm-tools">
 <SegmentedControl value={view} options={['看板','日历'] as const} onChange={setView} label="工作管理视图" renderOption={v=><span className="wm-view-option">{v==='看板'?<Columns3 size={16} strokeWidth={1.75}/>:<CalendarDays size={16} strokeWidth={1.75}/>}<span>{v}</span></span>}/>
 <SearchField className="search-field--compact wm-search" label="搜索工作" placeholder="搜索名称、负责人、标签" value={query} onValue={setQuery}/>
 {view==='看板'&&<WorkbenchOptionMenu label="看板时间范围" value={boardMonth} options={[{value:'',label:'全部时间'},...months.map(m=>({value:m,label:m}))]} onSelect={setBoardMonth} side="right" className="wm-range"/>}
 <FilterMenu filters={filters} setFilters={setFilters} options={options} currentName={currentName}/>
 {view==='日历'&&<div className="wm-month" role="group" aria-label="日历月份">
  <button className="icon-button" aria-label="上月" onClick={()=>changeMonth(-1)}><ChevronLeft size={18} strokeWidth={1.75}/></button>
  <strong>{month.getFullYear()} 年 {month.getMonth()+1} 月</strong>
  <button className="icon-button" aria-label="下月" onClick={()=>changeMonth(1)}><ChevronRight size={18} strokeWidth={1.75}/></button>
  <button className="secondary-button" onClick={()=>changeMonth(0)}>今天</button>
 </div>}
 </div>
 {remote&&!loaded?(remoteError?<PageState error className="wm-state" onRetry={reload}><p>{remoteError}</p></PageState>:<WorkbenchLoading local title="正在读取工作管理"/>):
  noMatch?<EmptyState icon={SearchX} title="没有符合条件的工作">当前条件下没有工作，调整搜索或筛选后再看。<div className="wm-empty-actions"><button type="button" className="secondary-button" onClick={clearAll}>清除筛选</button></div></EmptyState>:
  view==='看板'?<div className="wm-board">{stages.map(s=><section key={s} className={'wm-column'+(!filtered.some(r=>r.stage===s)?' is-empty':'')+(boardDrop?.stage===s?' is-drop-target':'')+(boardDrop?.stage===s&&boardDrop.anchorId===null?' is-drop-empty':'')}
 onDragEnter={e=>{if(dragId){e.preventDefault();e.dataTransfer.dropEffect='move';}}}
 onDragOver={e=>{
  if(!dragId)return;
  e.preventDefault();e.dataTransfer.dropEffect='move';
  const target={stage:s,...insertionAt(e.currentTarget,dragId,e.clientY)};
  setBoardDrop(previous=>previous?.stage===target.stage&&previous.anchorId===target.anchorId&&previous.placement===target.placement?previous:target);
 }}
 onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setBoardDrop(previous=>previous?.stage===s?null:previous);}}
 onDrop={e=>{e.preventDefault();if(dragId)move(dragId,{stage:s,...insertionAt(e.currentTarget,dragId,e.clientY)});finishDrag();}}>
 <header><strong className={'ui-status-badge wm-pill '+stageClass(s)}>{s}</strong><span className="wm-count">{filtered.filter(r=>r.stage===s).length} 项</span></header>
 {!filtered.some(r=>r.stage===s)&&<EmptyState compact icon={Inbox} className="wm-column-empty" title={'暂无'+s+'任务'}/>}
 {filtered.some(r=>r.stage===s)&&<div className="wm-column-list fading-scrollbar" role="region" aria-label={s+'工作列表'} tabIndex={0}>
 {filtered.filter(r=>r.stage===s).map(r=><div className="wm-card-shell" key={r.id}><article data-work-id={r.id} role="button" tabIndex={0} className={'wm-card'+(dragId===r.id?' is-dragging':'')+(landedId===r.id?' is-landed':'')+(boardDrop?.stage===s&&boardDrop.anchorId===r.id?' is-insert-'+boardDrop.placement:'')} draggable={editable} onDragStart={e=>{if(editable)startDrag(e,r);}} onDragEnd={finishDrag} onClick={()=>open(r)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r);}}}>
 <span className="wm-card-title"><strong>{r.title}</strong><PriorityMark priority={r.priority}/></span>
 <span className="wm-card-foot"><OwnerAvatar work={r} currentName={currentName} currentUser={currentUser}/>
 {r.tags.split(/[,，、]/).filter(Boolean).map(t=><span className="wm-tag" key={t}>{t}</span>)}
 <span className={'wm-due '+(r.due&&r.stage!=='已完成'&&r.due<day(new Date())?'is-overdue':'')}><CalendarDays size={14} strokeWidth={1.75}/>{r.due?r.due.slice(5).replace('-','/'):'未设'}</span></span>
 {r.subs.length>0&&<span className="wm-progress"><span><i style={{width:(r.subs.filter(x=>x.done).length/r.subs.length*100)+'%'}}/></span><small>{r.subs.filter(x=>x.done).length}/{r.subs.length}</small></span>}
 </article></div>)}
 </div>}
 {editable&&<button className="wm-add" onClick={()=>open({...blank(),stage:s})}><Plus size={14} strokeWidth={1.75}/>新建{s}任务</button>}
 </section>)}</div>:<div className="wm-calendar-layout" style={{'--wm-day-height':rowHeight+'px','--wm-event-height':eventHeight+'px','--wm-event-gap':eventGap===4?'var(--space-1)':'var(--space-0_5)'} as React.CSSProperties}>
 <div ref={calendarRef} className="wm-calendar fading-scrollbar"><div className="wm-weekdays">{['一','二','三','四','五','六','日'].map(d=><strong key={d}>{d}</strong>)}</div>
 <div className="wm-calendar-month-body">{Array.from({length:weekCount},(_,i)=>calendarWeek(dates.slice(i*7,i*7+7)))}</div></div>
 <aside className={'wm-unscheduled'+(unscheduledTarget?' is-drop-target':'')} aria-labelledby="wm-unscheduled-title"
  onDragEnter={event=>{if(dragId)event.preventDefault();}}
  onDragOver={event=>{
   if(!dragId)return;
   event.preventDefault();
   event.dataTransfer.dropEffect='move';
   const target=insertionAt(event.currentTarget,dragId,event.clientY);
   setUnscheduledTarget(previous=>previous?.anchorId===target.anchorId&&previous.placement===target.placement?previous:target);
  }}
  onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setUnscheduledTarget(null);}}
  onDrop={event=>{
   event.preventDefault();
   if(dragId)unscheduleAt(dragId,insertionAt(event.currentTarget,dragId,event.clientY));
   finishDrag();
  }}>
  <header><h2 id="wm-unscheduled-title">未安排截止日期</h2><span className="wm-count">{unscheduled.length} 项</span></header>
  {unscheduled.length===0?<EmptyState compact icon={CalendarDays} title="暂无未安排事项"/>:
    <div className="wm-unscheduled-list fading-scrollbar">{unscheduled.map(r=>
     <div className="wm-card-shell" key={r.id}>
      <article data-work-id={r.id} role="button" tabIndex={0}
       className={'wm-card'+(dragId===r.id?' is-dragging':'')+(landedId===r.id?' is-landed':'')+(unscheduledTarget?.anchorId===r.id?' is-insert-'+unscheduledTarget.placement:'')}
       draggable={editable} onDragStart={e=>{if(editable)startDrag(e,r);}} onDragEnd={finishDrag} onClick={()=>open(r)}
       onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r);}}}>
       {calendarCard(r)}
      </article>
     </div>
    )}</div>}
 </aside>
 </div>}
 {dayDetails?<Drawer panel dock={false} title="当天事项" label={dayDetails} className="wm-drawer" onClose={()=>setDayDetails(null)}>
  <div className="wm-day-list">
   {rows.filter(r=>r.due===dayDetails).sort((a,b)=>priorityIndex(a.priority)-priorityIndex(b.priority)).map(r=><button type="button" className="wm-day-task panel-card" key={r.id} onClick={()=>open(r)}>
    <span className="wm-card-title"><strong>{r.title}</strong><PriorityMark priority={r.priority}/></span>
    <span className="wm-day-task-meta"><span className={'ui-status-badge wm-pill '+stageClass(r.stage)}>{r.stage}</span><span>{r.owner||currentName}</span></span>
    {tagsOf(r).length>0&&<span className="wm-badges">{tagsOf(r).map(tag=><span className="wm-tag" key={tag}>{tag}</span>)}</span>}
   </button>)}
   {!rows.some(r=>r.due===dayDetails)&&<EmptyState compact icon={CalendarDays} title="当天暂无事项"/>}
   {editable&&<button type="button" className="secondary-button" onClick={()=>open(blank(dayDetails))}><Plus size={16} strokeWidth={1.75}/> 新建工作</button>}
  </div>
  {detailDrawer}
 </Drawer>:detailDrawer}

 </section>;
}
