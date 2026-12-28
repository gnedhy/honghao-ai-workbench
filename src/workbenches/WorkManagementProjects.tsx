// 团队工作的「项目进度」：每个项目一行，左边是负责人、进度、下一步，右边是时间条，点开看任务。
import {useEffect,useMemo,useRef,useState,type CSSProperties,type MouseEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {CalendarClock,CalendarDays,Check,ChevronDown,ChevronLeft,ChevronRight,CircleCheck,Ellipsis,FolderKanban,ListFilter,SearchX} from 'lucide-react';
import {saveWorkManagementProject,type WorkManagementState,type WorkPerson} from '../api';
import {Drawer} from '../components/Drawer';
import {useUnsavedChanges} from '../components/Interaction';
import {SearchField} from '../components/SearchField';
import {toast} from '../components/Toaster';
import {HeaderCreate} from '../components/TopBar';
import {UserAvatar} from '../components/UserAvatar';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState,FormFooter,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import type {CurrentUser} from '../types';
import {addDays,beijingDay,daysBetween,isUrgent,mondayOf,projectSummary,shortDate,timeBar,type Project} from './workManagementProgress';
import {OwnerAvatar,ownedByMe,rangeText,StageMark,type Work} from './workManagementShared';
import {DatesMenu} from './workManagementDates';
import {PersonMenu} from './WorkManagementPeople';

const STATUSES=['进行中','有到期没完成的','已结束'] as const;
type Range={from:string;weeks:number;today:string;width:number};
type Draft={id?:string;name:string;owner:string;ownerUserId?:string;start:string;end:string;ended:boolean;revision?:number};
type Props={rows:Work[];projects:Project[];people:WorkPerson[];currentName:string;currentUser?:CurrentUser;loaded:boolean;error:string;focusId?:string;actionSlot?:HTMLElement|null;
 onRetry:()=>void;onOpenTask:(task:Work)=>void;onState:(state:WorkManagementState)=>void};

export function WorkManagementProjects({rows,projects,people,currentName,currentUser,loaded,error,focusId,actionSlot,onRetry,onOpenTask,onState}:Props) {
 const today=beijingDay(new Date()),home=addDays(mondayOf(today),-14);
 const [from,setFrom]=useState(home),[query,setQuery]=useState(''),[owners,setOwners]=useState<string[]>([]),[statuses,setStatuses]=useState<string[]>(['进行中']);
 const [opened,setOpened]=useState<string[]|null>(focusId?[focusId]:null),[doneOpen,setDoneOpen]=useState<string[]>([]),[draft,setDraft]=useState<Draft|null>(null);
 const root=useRef<HTMLDivElement>(null),[width,setWidth]=useState(1100);
 useEffect(()=>{
  const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
  observer.observe(root.current!);return()=>observer.disconnect();
 },[]);
 useEffect(()=>{if(loaded&&focusId)root.current?.querySelector('[data-project="'+CSS.escape(focusId)+'"]')?.scrollIntoView({block:'center'});},[loaded,focusId]);
 const all=useMemo(()=>projects.map(project=>projectSummary(project,rows,today)).sort((a,b)=>a.project.end.localeCompare(b.project.end)||a.project.name.localeCompare(b.project.name,'zh-CN')),[projects,rows,today]);
 // 从概览点进来的项目一定要看得到，不受默认筛选影响。
 const shown=all.filter(({project,late})=>(!query.trim()||(project.name+' '+project.owner).toLowerCase().includes(query.trim().toLowerCase()))&&(!owners.length||owners.includes(project.owner))
  &&(!statuses.length||statuses.includes(project.ended?'已结束':'进行中')||!project.ended&&late>0&&statuses.includes('有到期没完成的')));
 const expanded=opened??shown.slice(0,1).map(item=>item.project.id);
 const flip=(list:string[],id:string)=>list.includes(id)?list.filter(item=>item!==id):[...list,id];
 // 宽时时间线在右侧；窄了放到项目行的第二行。右侧放不下八周时最少留五周。
 const stacked=width<860,side=width<1100?560:680,line=stacked?width-32:width-side;
 const range:Range={from,today,width:line,weeks:stacked?8:Math.min(8,Math.max(5,Math.floor(line/50)))};
 const last=addDays(from,range.weeks*7-1),crossed=from.slice(0,4)!==last.slice(0,4);
 // 窄的时候只写后一个年份，工具行放得下。
 const monthName=(date:string)=>(crossed&&(width>=700||date===last)?date.slice(0,4)+'年':'')+Number(date.slice(5,7))+'月';
 const changed=owners.length+(statuses.join()==='进行中'?0:Math.max(1,statuses.length));
 const clear=()=>{setQuery('');setOwners([]);setStatuses(['进行中']);};
 const create=()=>setDraft({name:'',owner:currentUser?.display_name??currentName,ownerUserId:currentUser?.id,start:today,end:'',ended:false});
 const finish=async(project:Project)=>{
  try {onState(await saveWorkManagementProject({...project,ended:!project.ended}));toast(project.ended?'项目已重新打开。':'项目已结束。');}
  catch(reason) {toast('没有保存：'+(reason as Error).message,{tone:'error'});onRetry();}
 };
 const check=(label:string,on:boolean,toggle:()=>void)=><button type="button" data-option={label} className="wm-filter-check" key={label} aria-pressed={on} onClick={toggle}>{label}{on&&<Check size={14}/>}</button>;
 return <div ref={root} className={'wmp'+(stacked?' is-stacked':'')} style={{'--wmp-side':side+'px','--wmp-weeks':range.weeks} as CSSProperties}>
  {actionSlot&&loaded&&createPortal(<HeaderCreate label="新建项目" onClick={create}/>,actionSlot)}
  <div className="wm-tools">
   <SearchField className="search-field--compact wm-search" label="搜索项目" placeholder="搜索项目、负责人" value={query} onValue={setQuery}/>
   <div className="wm-month" role="group" aria-label="时间范围"><div className="wm-month-box">
    <button type="button" className="icon-button" aria-label="往前 4 周" onClick={()=>setFrom(addDays(from,-28))}><ChevronLeft size={16} strokeWidth={1.75}/></button>
    <strong>{monthName(from)}{from.slice(0,7)!==last.slice(0,7)&&'至'+monthName(last)}</strong>
    <button type="button" className="icon-button" aria-label="往后 4 周" onClick={()=>setFrom(addDays(from,28))}><ChevronRight size={16} strokeWidth={1.75}/></button></div>
    <button type="button" className="secondary-button" onClick={()=>setFrom(home)}>今天</button>
   </div>
   <WorkbenchOptionMenu label="筛选" value="" options={[]} onSelect={()=>{}} side="right" keepOpenOnContentChange className="wm-filter"
    display={<><ListFilter size={16} strokeWidth={1.75}/> 筛选 {changed>0&&<span className="wm-filter-count">{changed}</span>}</>}>
    {STATUSES.map(status=>check(status,statuses.includes(status),()=>setStatuses(flip(statuses,status))))}
    <hr className="wm-filter-divider"/>
    {[...new Set(projects.map(project=>project.owner).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN')).map(owner=>check(owner,owners.includes(owner),()=>setOwners(flip(owners,owner))))}
    {changed>0&&<><hr className="wm-filter-divider"/><button type="button" data-option="clear" className="wm-filter-clear" onClick={clear}>恢复默认筛选</button></>}
   </WorkbenchOptionMenu>
  </div>
  {loaded&&error&&<PageState error className="wmp-stale" onRetry={onRetry}><span>没有刷新成功，下面是上次读到的内容。</span></PageState>}
  {!loaded?error?<PageState error className="wm-state" onRetry={onRetry}><p>{error}</p></PageState>:<WorkbenchLoading local skeleton="list" title="正在读取项目"/>
   :!projects.length?<EmptyState icon={FolderKanban} title="还没有项目"><button type="button" className="secondary-button" onClick={create}>新建项目</button></EmptyState>
   :!shown.length?<EmptyState icon={SearchX} title="没有符合条件的项目"><button type="button" className="secondary-button" onClick={clear}>清除筛选</button></EmptyState>
   :<div className="wmp-table">
    {!stacked&&<div className="wmp-head"><span>项目</span><span>进度</span><span>下一步</span><Axis {...range}/></div>}
    {shown.map(({project,total,done,next,others,finished})=>{
     const bar=timeBar(from,range.weeks,project.start,project.end);
     const open=expanded.includes(project.id),toggle=()=>setOpened(flip(expanded,project.id));
     return <section key={project.id} data-project={project.id} aria-label={project.name}>
      <div className="wmp-row wmp-project" onClick={toggle}>
       <div className="wmp-name"><button type="button" className="icon-button" aria-expanded={open} aria-label={(open?'收起 ':'展开 ')+project.name} onClick={event=>{event.stopPropagation();toggle();}}><ChevronRight size={16} strokeWidth={1.75}/></button>
        <span><strong title={project.name}>{project.name}</strong><small><UserAvatar className="wm-avatar" user={{id:project.ownerUserId||project.id,display_name:project.owner||project.name,avatar_id:project.ownerAvatarId}}/><span>{project.owner||'未定负责人'}</span>{project.ended&&<em>已结束</em>}</small></span>
        {project.canEdit&&<div className="wmp-more" onClick={event=>event.stopPropagation()}><WorkbenchOptionMenu label={project.name+' 更多操作'} value="" side="right" display={<Ellipsis size={16} strokeWidth={1.75}/>} options={[{value:'edit',label:'编辑'},{value:'end',label:project.ended?'重新打开':'结束项目'}]}
         onSelect={value=>{if(value==='edit')setDraft({...project});else void finish(project);}}/></div>}</div>
       <div className="wmp-progress">{total>0?<><span><i style={{width:done/total*100+'%'}}/></span><b>{done}/{total}</b></>:<b>0 件</b>}</div>
       <div className="wmp-next">{next?<button type="button" onClick={event=>{event.stopPropagation();onOpenTask(next);}}><strong title={next.title}>{next.title}</strong><span><Due task={next} today={today} icon/><Tag task={next}/></span></button>:<span className="wmp-none">{total?'全部完成':'还没有任务'}</span>}</div>
       <Lane range={range} start={project.start} end={project.end} name={project.name} axis={stacked} label/>
       <div className="wmp-ends" style={bar?{paddingLeft:'min('+bar.left+'%, 100% - 84px)',paddingRight:'min('+(100-bar.left-bar.width)+'%, 100% - 84px - '+Math.min(bar.left,70)+'%)'}:undefined}><span>{shortDate(project.start)}</span><span>{shortDate(project.end)}</span></div>
      </div>
      <div className="ui-collapse" data-open={open} inert={!open}><div>
       {others.map(task=><TaskRow key={task.id} task={task} range={range} onOpen={onOpenTask} avatar={!ownedByMe(task,currentName,currentUser)&&<OwnerAvatar work={task} currentName={currentName} currentUser={currentUser}/>}/>)}
       {finished.length>0&&<><button type="button" className="wmp-done" aria-expanded={doneOpen.includes(project.id)} onClick={()=>setDoneOpen(flip(doneOpen,project.id))}><CircleCheck size={16} strokeWidth={1.75}/>已完成 {finished.length} 项<ChevronDown size={14} strokeWidth={1.75}/></button>
        <div className="ui-collapse" data-open={doneOpen.includes(project.id)} inert={!doneOpen.includes(project.id)}><div>{finished.map(task=><TaskRow key={task.id} task={task} range={range} onOpen={onOpenTask} avatar={!ownedByMe(task,currentName,currentUser)&&<OwnerAvatar work={task} currentName={currentName} currentUser={currentUser}/>}/>)}</div></div></>}
       {!others.length&&!finished.length&&<p className="wmp-empty">{next?'没有其他任务':'还没有任务，在任务详情的「所属项目」里选它就会出现在这里'}</p>}
      </div></div>
     </section>;})}
   </div>}
  {draft&&<ProjectDrawer draft={draft} people={people} onClose={()=>setDraft(null)} onState={onState} onConflict={onRetry}/>}
 </div>;
}
const place=(range:Range,date:string)=>daysBetween(range.from,date)/(range.weeks*7)*100;
/** 上排月份和「今天」，下排每周一的日期；月份和「今天」挤在一起时，月份排到它右边。 */
function Axis(range:Range) {
 const {from,weeks,today,width}=range,now=place(range,today)+50/(weeks*7),beside=(at:number)=>{const gap=(at-now)*width/100;return gap>-52&&gap<24?now+24/width*100:at;};
 const months=Array.from({length:weeks*7},(_,index)=>addDays(from,index)).filter((date,index)=>index===0?Number(date.slice(8))<22:date.endsWith('-01'));
 return <div className="wmp-axis wmp-lines" aria-hidden="true">
  {months.map(date=><b key={date} style={{left:beside(place(range,date))+'%'}}>{Number(date.slice(5,7))}月</b>)}
  {Array.from({length:weeks},(_,index)=>index).map(index=><span key={index} style={{left:index/weeks*100+'%'}}>{Number(addDays(from,index*7).slice(8))}</span>)}
  {now>0&&now<100&&<><i className="wmp-now" style={{left:now+'%'}}/><em style={{left:now+'%'}}>今天</em></>}
 </div>;
}
function Lane({range,start,end,name,label=false,axis=false}:{range:Range;start:string;end:string;name:string;label?:boolean;axis?:boolean}) {
 const now=place(range,range.today)+50/(range.weeks*7),bar=start||end?timeBar(range.from,range.weeks,start||end,end||start):null;
 return <div className="wmp-lane">{axis&&<Axis {...range}/>}<div className="wmp-lines">
  {now>0&&now<100&&<i className="wmp-now" style={{left:now+'%'}}/>}
  {bar?<><span className={'wmp-bar'+(label?'':' is-task')+(bar.cutStart?' is-cut-start':'')+(bar.cutEnd?' is-cut-end':'')} style={{left:bar.left+'%',width:bar.width+'%'}} data-tooltip={name+'，'+(start&&end&&start!==end?start+' 至 '+end:end||start)}/>
   {label&&<small className={bar.left+bar.width>100-44/range.width*100?'is-inside':undefined} style={bar.left+bar.width>100-44/range.width*100?{right:100-bar.left-bar.width+'%'}:{left:bar.left+bar.width+'%'}}>{shortDate(end)}</small>}</>
   :!start&&!end&&<small className="is-unset">未定日期</small>}
 </div></div>;
}
function Due({task,today,icon=false}:{task:Work;today:string;icon?:boolean}) {
 const done=task.stage==='已完成',date=done?task.completedAt?beijingDay(task.completedAt):'':task.due,late=!done&&Boolean(task.due)&&task.due<today,Icon=late?CalendarClock:CalendarDays;
 return <span className={'wmp-due'+(late?' is-late':'')}>{icon&&(date||!done)&&<Icon size={14} strokeWidth={1.75} aria-hidden="true"/>}{date?shortDate(date):done?'':'未定日期'}</span>;
}
/** 一次只放一个：待跟进写原因，待验收，其余紧急的写「紧急」。 */
function Tag({task}:{task:Work}) {
 const [text,tone]=task.stage==='待跟进'?[task.followUp||'待跟进','warning']:task.stage==='待验收'?['待验收','warning']:isUrgent(task)?['紧急','error']:[];
 return text?<span className={'ui-status-badge wm-pill wm-'+tone} title={text}><span>{text}</span></span>:null;
}
function TaskRow({task,range,avatar,onOpen}:{task:Work;range:Range;avatar:ReactNode;onOpen:(task:Work)=>void}) {
 const done=task.stage==='已完成',open=(event:MouseEvent)=>{event.stopPropagation();onOpen(task);};
 return <button type="button" className={'wmp-row wmp-task'+(done?' is-done':'')} onClick={open}>
  <span className="wmp-title" title={task.title}>{task.title}</span>
  <span className="wmp-facts"><Due task={task} today={range.today} icon/><span className="wmp-stage"><StageMark stage={task.stage} size={14}/>{task.stage}</span>{avatar}{!done&&isUrgent(task)&&<span className="ui-status-badge wm-pill wm-error">紧急</span>}</span>
  <Lane range={range} start={task.start??''} end={task.due} name={task.title}/>
 </button>;
}
function ProjectDrawer({draft,people,onClose,onState,onConflict}:{draft:Draft;people:WorkPerson[];onClose:()=>void;onState:(state:WorkManagementState)=>void;onConflict:()=>void}) {
 const [form,setForm]=useState(draft),[errors,setErrors]=useState<Partial<Record<'name'|'start'|'end',string>>>({}),[failure,setFailure]=useState(''),[saving,setSaving]=useState(false);
 const saved=useRef(false),leave=useUnsavedChanges(JSON.stringify(form)!==JSON.stringify(draft),saving,'项目还没有保存，关闭后将丢弃修改。','workbench-before-leave');
 const save=async(close:()=>void)=>{
  const found={name:form.name.trim()?undefined:'请填写项目名称。',start:form.start?undefined:'请选择开始日期。',end:!form.end?'请选择结束日期。':form.start&&form.end<form.start?'结束日期不能早于开始日期。':undefined};
  setErrors(found);setFailure('');
  if(Object.values(found).some(Boolean))return;
  setSaving(true);
  try {onState(await saveWorkManagementProject(form));saved.current=true;toast('项目已保存。');close();}
  catch(reason) {setFailure('没有保存：'+(reason as Error).message);if((reason as {status?:number}).status===409)onConflict();}
  finally {setSaving(false);}
 };
 const problem=(key:'name'|'start'|'end')=>errors[key]&&<small id={'wmp-'+key+'-error'} className="wm-field-error" role="alert">{errors[key]}</small>;
 return <Drawer panel dock={false} title={draft.id?'编辑项目':'新建项目'} className="wm-drawer" beforeClose={()=>saved.current||leave.request()} busy={saving} onClose={onClose}>{close=><form className="wm-form" noValidate onSubmit={event=>{event.preventDefault();void save(close);}}>
  <section className="wm-field panel-card wmp-fields"><label>项目名称<input value={form.name} maxLength={60} autoFocus aria-required="true" aria-invalid={Boolean(errors.name)} aria-describedby={errors.name?'wmp-name-error':undefined} onChange={event=>{setForm({...form,name:event.target.value});setErrors({...errors,name:undefined});}}/>{problem('name')}</label><div className="wm-control"><span>负责人</span>{people.length>1?<PersonMenu people={people} value={form.ownerUserId} name={form.owner||'选择负责人'} onSelect={person=>setForm({...form,owner:person.name,ownerUserId:person.id})}/>:<strong>{form.owner}</strong>}</div>
   <div className={'wm-control'+(errors.start||errors.end?' is-invalid':'')}><span>起止日期</span><DatesMenu start={form.start} due={form.end} onChange={(start,end)=>{setForm({...form,start,end});setErrors({...errors,start:undefined,end:undefined});}} display={<>{rangeText(form.start,form.end)||'选日期'}<CalendarDays size={16} strokeWidth={1.75}/></>}/>{problem('start')}{problem('end')}</div></section>
  {failure&&<PageState error className="wm-form-error">{failure}</PageState>}
  <FormFooter status={null}><button type="button" className="secondary-button" onClick={close}>取消</button><button type="submit" className="primary-button" disabled={saving}>保存</button></FormFooter>
  {leave.confirmation}
 </form>}</Drawer>;
}
