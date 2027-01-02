import {arrive,outline,refresh} from '../components/settle';
import {lessMotion} from '../motion';
import {createPortal} from 'react-dom';
import {useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Search} from '../icons';
import {onDemand} from '../components/onDemand';
import {Blank,NotRead} from '../components/Blank';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {useFadingScrollbars} from '../components/Interaction';
import {HeaderCreate} from '../components/TopBar';
import {ModuleAccess} from '../moduleAccess';
import {dismissToast, toast} from '../components/Toaster';
import {fetchWorkManagementState, remindWorkTask, saveWorkManagementState, type WorkManagementState, type WorkNotices, type WorkPerson} from '../api';
import type {CurrentUser,WorkManagementPage} from '../types';
import {arrival,blank,toApi,WORK_SAVED,fromApi,mayMove,priorityIndex,projectFromApi,reviewAsk,type Stage,type Work} from './workManagementShared';
import {beijingDay,weekdayOf,type Project} from './workManagementProgress';
import {ALWAYS,EVERYONE,facesOf,inSpan,isWho,matches,nobody,NOTHING,ONGOING,Stale,TaskTools,useNotes,WhoPanel,WhoPicker,type Find,type Span,type View,type Who} from './WorkManagementTools';
import {MAKE_PROJECT,openProjectCard,planDay,type ProjectAsk} from './projectAsk';
import {WorkManagementBoard,type Drop} from './WorkManagementBoard';
import type {Insertion} from './WorkManagementCalendar';
import type {TaskMode} from './WorkManagementTask';
import './workbenchNav.css';
// 各页的样式放在一起下载，比每页一个小文件总体积小。
import './workManagement.css';
import './workManagementOverview.css';
import './workManagementProjects.css';
import './workManagementWeekly.css';

function compareWorkPriority(a:Work,b:Work) {
 return priorityIndex(a.priority)-priorityIndex(b.priority)||(a.due||'9999').localeCompare(b.due||'9999');
}
function compareBoardWork(a:Work,b:Work) {
 return (a.boardOrder??Number.MAX_SAFE_INTEGER)-(b.boardOrder??Number.MAX_SAFE_INTEGER)||compareWorkPriority(a,b);
}
const viewKey='honghao-team-work-view';
function savedView():View {try {return localStorage.getItem(viewKey)==='日历'?'日历':'看板';} catch {return '看板';}}
/** 挪一张卡会给整列重新编号，别人刚动过的任务也算在内。撞上时把自己真正改的几件接到最新的上面；同一件被别人改过就接不上，返回 null。 */
const said=(row:Work)=>JSON.stringify({...toApi(row),board_order:0});
function rebase(next:Work[],before:Work[],fresh:Work[]):Work[]|null {
 const old=new Map(before.map(row=>[row.id,row])),now=new Map(fresh.map(row=>[row.id,row])),kept=new Set(next.map(row=>row.id));
 const mine=new Set(next.filter(row=>{const was=old.get(row.id);return !was||said(was)!==said(row);}).map(row=>row.id));
 if(before.some(row=>(mine.has(row.id)||!kept.has(row.id))&&now.get(row.id)?.revision!==row.revision))return null;
 return [...next.flatMap(row=>{if(mine.has(row.id))return [row];const last=now.get(row.id);return last?[{...last,boardOrder:row.boardOrder}]:[];}),...fresh.filter(row=>!old.has(row.id))];
}
type Props={currentName?:string; currentUser:CurrentUser; actionSlot?:HTMLElement|null; page?:WorkManagementPage; onPageChange?:(page:WorkManagementPage)=>void};
const Overview=onDemand(()=>import('./WorkManagementOverview').then(module=>module.WorkManagementOverview),<WorkbenchLoading title="正在加载概览"/>);
const Projects=onDemand(()=>import('./WorkManagementProjects').then(module=>module.WorkManagementProjects),<WorkbenchLoading skeleton="list" title="正在加载项目进度"/>);
const ProjectTools=onDemand(()=>import('./WorkManagementProjects').then(module=>module.ProjectTools));
const WorkManagementCalendar=onDemand(()=>import('./WorkManagementCalendar').then(module=>module.WorkManagementCalendar),<WorkbenchLoading skeleton="text" title="正在加载日历"/>);
const ProjectCard=onDemand(()=>import('./ProjectCard').then(module=>module.default));
const Weekly=onDemand(()=>import('./WorkManagementWeekly').then(module=>module.WorkManagementWeekly),<WorkbenchLoading skeleton="text" title="正在加载每周总结"/>);
// 新建、详情和验收的弹窗在一个文件里，进入工作安排后先悄悄下载好。
const taskModule=()=>import('./WorkManagementTask');
const TaskDialog=onDemand(()=>taskModule().then(module=>module.TaskDialog));
const RemindPanel=onDemand(()=>taskModule().then(module=>module.RemindPanel));
// 四页共用这个入口。任务的读取、详情和保存只有一份，各页只换中间的内容。
export function WorkManagementWorkbench({currentName='自己',currentUser,actionSlot,page='arrange',onPageChange}:Props) {
 const [rows,setRows]=useState<Work[]>([]);
 const [projects,setProjects]=useState<Project[]>([]);
 const [projectFocus,setProjectFocus]=useState<string>();
 const [people,setPeople]=useState<WorkPerson[]>([]);
 const [notices,setNotices]=useState<WorkNotices>({submitted:false,withdrawn:false,result:false,assigned:false,reminded:false});
 // 从卡片上点提交、退回，打开详情就是写那一句
 const [asking,setAsking]=useState<{mode:TaskMode;to:Stage}|null>(null);
 const [reminding,setReminding]=useState<{work:Work;at:Element|null}|null>(null),[atNodes,setAtNodes]=useState(false);
 const told=useRef<WorkManagementState['notice']>(null);
 const [remoteError,setRemoteError]=useState('');
 const [loaded,setLoaded]=useState(false);
 const [view,setViewState]=useState<View>(savedView);
 function setView(next:View) {setViewState(next);if(next==='日历')setSpan(ALWAYS);else setFind(old=>({...old,stage:''}));try {localStorage.setItem(viewKey,next);} catch {/* 存储不可用时只在本次有效 */}}
 const [month,setMonth]=useState(()=>beijingDay(new Date()).slice(0,7));
 const [calendarFocus,setCalendarFocus]=useState('');
 const [find,setFind]=useState<Find>(NOTHING),[span,setSpan]=useState<Span>(ALWAYS),[who,setWho]=useState<Who>(EVERYONE),[projectPick,setProjectPick]=useState(ONGOING),[notes,setNotes]=useNotes(),[projectAsk,setProjectAsk]=useState<ProjectAsk|null>(null);
 const [edit,setEdit]=useState<Work|null>(null);
 const [unscheduledOpen,setUnscheduledOpen]=useState(false);
 const [saving,setSaving]=useState(false);
 // 有底部输入框时，新建任务从那里写一句
 const composed=useContext(ModuleAccess).chat;
 const rootRef=useRef<HTMLElement>(null);
 useFadingScrollbars(rootRef);
 const undoToast=useRef<number|null>(null);
 const revision=useRef(0);
 const movable=!saving;
 const rowsRef=useRef(rows);
 useLayoutEffect(()=>{rowsRef.current=rows;},[rows]);
 const applyState=useCallback((state:WorkManagementState)=>{setRows(state.tasks.map(fromApi));setProjects(state.projects.map(projectFromApi));setPeople(state.people);setNotices(state.notices);},[]);
 const reload=useCallback(()=>{
  setRemoteError('');
  const readAt=revision.current;
  // 读取途中有过保存时，以保存返回的为准。
  fetchWorkManagementState().then(state=>{if(revision.current===readAt)applyState(state);setLoaded(true);}).catch((error:Error)=>setRemoteError('团队工作没有读出来：'+error.message));
 },[applyState]);
 // 换页时在后台刷新一次，旧内容先留着。
 useEffect(()=>{reload();},[reload,page]);
 useEffect(()=>{if(page!=='projects')setProjectFocus(undefined);},[page]);
 // 各页共用外层滚动区，换页从头看起。
 useEffect(()=>{rootRef.current?.parentElement?.scrollTo(0,0);},[page]);
 useEffect(()=>{const timer=window.setTimeout(()=>void Promise.all([WhoPanel.preload(),WorkManagementCalendar.preload(),TaskDialog.preload(),RemindPanel.preload()]),1500);return()=>window.clearTimeout(timer);},[]);
 useEffect(()=>()=>{if(undoToast.current!==null)dismissToast(undoToast.current);},[]);
 // before：保存失败时恢复到的列表；先显示结果再保存的操作会传入改动前的列表。
 function persist(next:Work[],before=rowsRef.current,again=2):Promise<boolean> {
  // 只发改过的那几件，别人同时在改别的任务就不会撞上；known 里有、这次没发的，服务端当作删掉。
  const old=new Map(before.map(row=>[row.id,JSON.stringify(toApi(row))])),kept=new Set(next.map(row=>row.id)),changed=next.filter(row=>JSON.stringify(toApi(row))!==old.get(row.id)),touched=new Set(changed.map(row=>row.id));
  const known=before.filter(row=>touched.has(row.id)||!kept.has(row.id)).map(row=>({id:row.id,revision:row.revision??0}));
  return saveWorkManagementState(changed.map(toApi),known).then(state=>{
   revision.current++;
   if(undoToast.current!==null){dismissToast(undoToast.current);undoToast.current=null;}
   applyState(state);told.current=state.notice;setRemoteError('');
   return true;
  }).catch(async (error:{status?:number;message:string})=>{
   if(error.status===409) {
    try {
     const state=await fetchWorkManagementState(),fresh=state.tasks.map(fromApi),rebased=again?rebase(next,before,fresh):null;
     if(rebased)return persist(rebased,fresh,again-1);
     applyState(state);
    } catch {setRows(before);}
    toast('刚有人改过这件，已经换成最新的，再改一次',{tone:'error'});
   } else {
    setRows(before);
    const staged=next.some(row=>before.some(old=>old.id===row.id&&old.stage!==row.stage)),offline=error instanceof TypeError;
    toast((staged?'没提交成功，':'没存上，')+error.message,offline?{tone:'error',action:{label:'再试一次',onClick:()=>void persist(next,before).then(done=>{if(done)announce('存好了');})}}:{tone:'error'});
   }
   return false;
  });
 }
 /** 保存后的提示，带上企业微信发给了谁、没送达谁。 */
 function announce(message:string,options:Parameters<typeof toast>[1]={}) {
  const {sent=[],failed=[]}=told.current??{};told.current=null;
  return toast(message+(sent.length?'已用企业微信通知'+sent.join('、')+'。':'')+(failed.length?'企业微信没有送达'+failed.join('、')+'，自己说一声。':''),failed.length?{...options,tone:'info'}:options);
 }
 async function commitChange(next:Work[],message:string,wait=false) {
  if(saving&&!wait)return false;
  const previous=rows;
  setSaving(true);
  // 松手后立刻显示新位置，服务端拒绝时再恢复。
  setRows(next);
  const saved=await persist(next,previous);
  setSaving(false);
  if(!saved)return false;
  const savedRevision=revision.current;
  // 撤销后的状态自己没权限改回去的，不给撤销。
  const undoable=next.every(row=>{const old=previous.find(item=>item.id===row.id);return !old||old.stage==='待验收'&&row.stage==='已完成'&&old.canReview!==false||!reviewAsk(old,row.stage,notices)&&mayMove({...old,stage:row.stage},old.stage);});
  if(message)undoToast.current=announce(message,!undoable?{}:{action:{label:'撤销',onClick:async()=>{
   if(revision.current!==savedRevision)return;
   if(await persist(previous))toast('撤销了');
  }}});
  return true;
 }
 function open(w:Work,toNodes=false) {
  // 新任务的负责人先是自己，要由上一级验收。
  const item={...structuredClone(w),owner:w.owner||currentName,...(!w.revision?{ownerUserId:currentUser.id,owner:currentUser.display_name,canReview:false}:{})};
  setEdit(item);setAtNodes(toNodes);setAsking(null);
 }
 /** 打开日历并翻到某天所在的周；不改用户记住的看板或日历。 */
 const showCalendar=useCallback((date:string)=>{setViewState('日历');setMonth(date.slice(0,7));setCalendarFocus(date);},[]);
 useEffect(()=>{if(arrival.calendarDate){const date=arrival.calendarDate;arrival.calendarDate=undefined;showCalendar(date);}},[showCalendar]);
 useEffect(()=>{window.addEventListener(WORK_SAVED,reload);return()=>window.removeEventListener(WORK_SAVED,reload);},[reload]);
 // 从别处带着要看的人、项目或草稿过来：读完一次就清掉
 const toPerson=()=>{if(!loaded||!arrival.person)return;const name=arrival.person;arrival.person=undefined;clearAll();const face=faces.find(item=>item.name===name);if(face)setWho({kind:'person',id:face.id,name});};
 const toProject=()=>{if(!loaded||!arrival.project||!projects.some(project=>project.id===arrival.project))return;setProjectFocus(arrival.project);arrival.project=undefined;setProjectPick(ONGOING);setWho(EVERYONE);};
 const toDraft=()=>{if(!loaded||!arrival.draft)return;const draft=arrival.draft;arrival.draft=undefined;open({...blank(),...draft});};
 const land=useRef(()=>{});land.current=()=>{toPerson();toProject();toDraft();};
 useEffect(()=>land.current());
 useEffect(()=>{
  if(!loaded||!arrival.taskId)return;
  const {taskId,atNodes:toNodes}=arrival;arrival.taskId=undefined;
  const show=(list:Work[])=>{const task=list.find(row=>row.id===taskId);if(task)open(task,toNodes);return Boolean(task);};
  if(show(rows))return;
  // 刚分来的任务可能还没到本页，先刷新一次
  const readAt=revision.current;
  void fetchWorkManagementState().then(state=>{if(revision.current===readAt)applyState(state);if(!show(state.tasks.map(fromApi)))toast('这件任务已经删除，或者不在你能看到的范围里。',{tone:'info'});}).catch((error:Error)=>toast('任务没有读到：'+error.message,{tone:'error'}));
 });
 useEffect(()=>{
  if(!loaded||page!=='arrange'||!arrival.pulse)return;
  const card=rootRef.current?.querySelector<HTMLElement>('[data-work-id="'+CSS.escape(arrival.pulse)+'"]');if(!card)return;
  arrival.pulse=undefined;
  card.scrollIntoView({block:'nearest',inline:'nearest'});
  if(!lessMotion())card.animate([{transform:'none'},{transform:'scale(1.045)',boxShadow:'var(--ds-shadow-float)'},{transform:'none'}],{duration:520,delay:260,easing:'ease-in-out'});
 });
 const focused=useCallback(()=>setCalendarFocus(''),[]);
 const projectName=(work:Work)=>projects.find(project=>project.id===work.projectId)?.name??'';
 const today=beijingDay(new Date()),faces=useMemo(()=>facesOf(people,rows,currentUser),[people,rows,currentUser]);
 const departmentOf=useCallback((id:string|undefined)=>faces.find(face=>face.id===id)?.department??'',[faces]);
 // 看谁的：四页一起变
 const seen=useMemo(()=>rows.filter(work=>isWho(work,who,currentUser)),[rows,who,currentUser]);
 const filtered=seen.filter(work=>(view!=='看板'||inSpan(work,span,today))&&matches(work,find,projectName(work),today,view==='日历'));
 const compareUnscheduled=(a:Work,b:Work)=>
  (a.unscheduledOrder??Infinity)-(b.unscheduledOrder??Infinity)||compareWorkPriority(a,b);
 const unscheduled=filtered.filter(r=>!r.due).sort(compareUnscheduled);
 const narrowing=find!==NOTHING&&Object.values(find).some(Boolean)||view==='看板'&&span.kind!=='all';
 const noMatch=narrowing&&seen.length>0&&filtered.length===0;
 function clearAll(){setFind(NOTHING);setSpan(ALWAYS);}
 async function move(id:string,target:Drop,extra:Partial<Work>={},message='') {
  const item=rows.find(row=>row.id===id);
  if(!item)return;
  const ordered=rows.filter(row=>row.id!==id).sort(compareBoardWork);
  const anchor=target.anchorId?ordered.findIndex(row=>row.id===target.anchorId):-1;
  const lastInStage=ordered.reduce((last,row,index)=>row.stage===target.stage?index:last,-1);
  const position=anchor>=0?anchor+Number(target.placement==='after'):lastInStage>=0?lastInStage+1:ordered.length;
  ordered.splice(position,0,{...item,...extra,stage:target.stage,followUp:target.stage==='待跟进'?item.followUp:''});
  const oldOrder=[...rows].sort(compareBoardWork).map(row=>row.id),crossed=item.stage!==target.stage;
  if(!crossed&&ordered.every((row,index)=>row.id===oldOrder[index]))return false;
  if(!crossed&&item.needsReason){toast('别人任务的先后改不了',{tone:'info'});return false;}
  const saved=commitChange(ordered.map((row,boardOrder)=>({...row,boardOrder})),message||(crossed?item.stage==='待验收'&&target.stage==='已完成'?'已通过，放进「已完成」':'已移到「'+target.stage+'」':'顺序换好了'),Boolean(message));
  if(crossed)rootRef.current?.querySelector('[data-stage="'+target.stage+'"] .wm-column-list')?.scrollTo({top:0});
  return saved;
 }
 // 换列时放到目标列最上面，和提示框的位置一致。
 function moveToStage(id:string,stage:Stage,extra?:Partial<Work>,message?:string) {
  const first=rows.filter(row=>row.stage===stage&&row.id!==id).sort(compareBoardWork)[0];
  return move(id,{stage,anchorId:first?.id??null,placement:'before'},extra,message);
 }
 function askToStage(work:Work,stage:Stage) {
  const ask=reviewAsk(work,stage,notices);
  if(ask&&ask.kind!=='withdraw'){open(work);setAsking({mode:ask.kind,to:stage});}else void moveToStage(work.id,stage,{},ask?'已撤回，回到「'+stage+'」':'');
 }
 /** 发送提醒：送达了才算提醒过。没发成时写的内容还在。 */
 async function remind(work:Work,note:string) {
  try {
   const state=await remindWorkTask(work.id,note,work.revision??0),failed=state.notice?.failed.length;
   revision.current++;applyState(state);
   toast(failed?'企业微信没有送达'+work.owner+'，自己说一声':'已提醒'+work.owner,failed?{tone:'info'}:{});return true;
  } catch(reason) {
   toast('没有发出去：'+(reason as Error).message,{tone:'error'});
   if((reason as {status?:number}).status===409){reload();return true;}
   return false;
  }
 }
 /** 没人负责的，在概览里直接交给一个人；要写原因的去详情里改 */
 const assign=(work:Work,person:WorkPerson)=>{if(work.needsReason)open(work);else void commitChange(rows.map(row=>row.id===work.id?{...work,owner:person.name,ownerUserId:person.id}:row),'已交给'+(person.id===currentUser.id?'自己':person.name));};
 const remindFrom=(work:Work)=>setReminding({work,at:document.activeElement});
 async function unscheduleAt(id:string,target:Insertion) {
  const item=rows.find(row=>row.id===id);
  if(!item)return;
  const ordered=rows.filter(row=>!row.due&&row.id!==id).sort(compareUnscheduled);
  const anchor=ordered.findIndex(row=>row.id===target.anchorId);
  const position=anchor<0?ordered.length:anchor+Number(target.placement==='after');
  ordered.splice(position,0,item);
  const ranks=new Map(ordered.map((row,index)=>[row.id,index]));
  const next=rows.map(row=>ranks.has(row.id)?{...row,due:'',unscheduledOrder:ranks.get(row.id)}:row);
  await commitChange(next,item.due?'已去掉日期':'顺序换好了');
 }
 async function schedule(id:string,date:string) {
  const work=rows.find(r=>r.id===id);
  if(!work||work.due===date)return;
  // 没做的节点跟着挪，做过的日期不变。
  const delta=work.due&&date?Date.parse(date)-Date.parse(work.due):0;
  const shift=(value:string)=>value&&delta?new Date(Date.parse(value)+delta).toISOString().slice(0,10):value;
  const fit=(value:string)=>date&&value&&value>date?date:value;
  const updated={...work,unscheduledOrder:undefined,due:date,start:work.start?fit(shift(work.start)):undefined,subs:work.subs.map(sub=>sub.done||work.canLog===false?sub:{...sub,due:fit(shift(sub.due))})};
  await commitChange(rows.map(r=>r.id===id?updated:r),date?'已改到 '+date.slice(5)+' 周'+'一二三四五六日'[weekdayOf(date)]+(delta&&work.subs.some(sub=>!sub.done&&sub.due)?'，步骤一起挪了':''):'已去掉日期');
 }
 const projectForm=(project?:Project|null):ProjectAsk=>({form:project?{...project}:{name:'',owner:currentUser.display_name,ownerUserId:currentUser.id,start:today,end:'',ended:false},people,names:projects.filter(item=>item.id!==project?.id).map(item=>item.name)});
 // 底部输入框里说「新建一个项目」
 useEffect(()=>{
  const make=(event:Event)=>{if(!people.length)return;event.preventDefault();openProjectCard({...projectForm(),said:(event as CustomEvent<string>).detail});};
  window.addEventListener(MAKE_PROJECT,make);return()=>window.removeEventListener(MAKE_PROJECT,make);
 });
 const seenAs=who.kind==='all'?'':who.kind+(who.kind==='person'?who.id:who.name),scene=[seenAs,month,projectPick.view].join('|'),drawn=useRef(scene);
 useLayoutEffect(()=>{if(drawn.current!==scene){drawn.current=scene;refresh(rootRef.current);}},[scene]);
 /* 看板读到以后，灰块换成真卡片 */
 const waiting=useRef<Element|null>(null);
 useLayoutEffect(()=>{if(loaded){if(waiting.current)arrive(waiting.current);waiting.current=null;}else waiting.current=page==='arrange'?outline(rootRef.current?.querySelector('.waiting.is-board')):null;},[loaded,page]);
 const taskDialog=edit&&<TaskDialog key={edit.id+(asking?.mode??'')} item={edit} stored={rows.find(row=>row.id===edit.id)} people={people} projects={projects} me={currentUser} mode={asking?.mode} back={asking?.mode==='return'?asking.to:undefined} atNodes={atNodes} onRemind={notices.reminded?remind:undefined}
  onClose={()=>{setEdit(null);setAsking(null);}} onSave={(work,message)=>commitChange(rowsRef.current.map(row=>row.id===work.id?work:row),message,true)}
  onCreate={async work=>{const done=await persist([...rowsRef.current,work]);if(done)announce('已安排');return done;}} onStage={(work,stage,extra,message)=>Promise.resolve(moveToStage(work.id,stage,{...work,...extra},message)).then(Boolean)}
  onDelete={async work=>{const done=await persist(rowsRef.current.filter(row=>row.id!==work.id));if(done)toast('已删除');return done;}}/>;
 const none=noMatch?<Blank icon={<Search size={24}/>} title="没有符合条件的任务" action={<button type="button" onClick={clearAll}>清除筛选</button>}>换个条件，或者看全部</Blank>:undefined;
 return <section ref={rootRef} className={'wm is-'+page+(page==='arrange'&&view==='看板'?' is-board':page==='arrange'&&view==='日历'?' is-calendar':'')} aria-label="团队工作">
  {actionSlot&&loaded&&createPortal(<div className="wt">
  {page==='projects'&&<ProjectTools value={projectPick} onChange={next=>{setProjectPick(next);setProjectFocus(undefined);}}/>}
  {page==='arrange'&&<TaskTools {...{view,span,find,today,notes}} onView={setView} onSpan={setSpan} onFind={setFind} onNotes={setNotes} projects={[...new Set(seen.map(projectName).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'))}
   month={month} onMonth={setMonth} undated={unscheduled.filter(work=>work.stage!=='已完成').length} undatedOpen={unscheduledOpen} onUndated={()=>setUnscheduledOpen(open=>!open)}
   canReview={rows.some(work=>work.canReview)} canGive={rows.some(work=>work.canAssign||nobody(work))}/>}
  {!composed&&<HeaderCreate label="新建任务" onClick={()=>open(blank())}/>}
  <WhoPicker who={who} faces={faces} onWho={next=>{setWho(next);setProjectFocus(undefined);}}/>{who.kind!=='all'&&<span className="wt-name" aria-hidden="true">{who.name}</span>}
 </div>,actionSlot)}
 {page==='overview'&&<Overview {...{rows:seen,projects,people,who,faces,currentName,currentUser,departmentOf,loaded}} error={remoteError} onRetry={reload}
  onOpenTask={open} onStage={askToStage} onSchedule={(id,date)=>void schedule(id,date)} onAssign={assign} onRemind={notices.reminded?remindFrom:undefined} onWho={next=>{setWho(next);rootRef.current?.parentElement?.scrollTo(0,0);}} onWeekly={()=>onPageChange?.('weekly')}
  onFind={next=>{setSpan(ALWAYS);setFind({...NOTHING,due:next.due??'',stage:next.stage??''});setViewState('看板');onPageChange?.('arrange');}}
  onCalendar={date=>{showCalendar(date);onPageChange?.('arrange');}} onProjects={id=>{setProjectPick(ONGOING);setProjectFocus(id);onPageChange?.('projects');}}/>}
 {page==='projects'&&<Projects rows={rows} projects={projects} currentName={currentName} currentUser={currentUser} wide={new Set(faces.map(face=>face.department)).size>1} who={who} {...projectPick} loaded={loaded} error={remoteError} focusId={projectFocus} mayCreate={people.length>0} departmentOf={departmentOf} onRetry={reload} onOpenTask={open}
  onEdit={project=>{const ask=projectForm(project);if(composed)openProjectCard(ask);else setProjectAsk(ask);}}/>}
 {projectAsk&&createPortal(<div className="page-dock" data-at="foot"><div className="page-composer" data-card=""><ProjectCard ask={projectAsk} me={currentUser} onClose={()=>setProjectAsk(null)}/></div></div>,document.querySelector('.app-shell')??document.body)}
 {page==='weekly'&&<Weekly rows={rows} projects={projects} who={who} currentName={currentName} currentUser={currentUser} loaded={loaded} error={remoteError} onRetry={reload} onOpenTask={open} onArrange={()=>onPageChange?.('arrange')}/>}
 {page==='arrange'&&<>
 {loaded&&remoteError&&<Stale onRetry={reload}/>}
 {!loaded?(remoteError?<NotRead onRetry={reload}/>:view==='看板'?<WorkbenchLoading skeleton="board" title="正在读取团队工作"/>:<div className="wm"><WorkbenchLoading skeleton="text" title="正在读取团队工作"/></div>):
  none&&view!=='看板'?none:
  view==='看板'?<WorkManagementBoard scene={seenAs} none={none} {...{rows:filtered,projectName,today,notes,movable,notices,currentName,currentUser}} narrowed={narrowing} onOpen={open} onStage={askToStage} onOrder={(id,target)=>void move(id,target)}/>
  :<WorkManagementCalendar {...{rows:filtered,projectName,today,notes,movable,currentName,currentUser,month}} project={projects.find(item=>item.name===find.project)} onMonth={setMonth} focus={calendarFocus} onFocused={focused} undatedOpen={unscheduledOpen} onUndatedClose={()=>setUnscheduledOpen(false)}
   onOpen={open} onStage={askToStage} onNew={date=>{if(composed)planDay(date);else open(blank(date));}} onSchedule={(id,date)=>void schedule(id,date)} onUnschedule={(id,target)=>void unscheduleAt(id,target)}/>}</>}
 {taskDialog}
 {reminding&&<RemindPanel work={reminding.work} anchor={()=>reminding.at} onClose={()=>setReminding(null)} onSend={note=>remind(reminding.work,note)}/>}
 </section>;
}
