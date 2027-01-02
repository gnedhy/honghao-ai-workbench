// 「待办」的「项目」：一行一个项目，左边进展和卡在哪，右边时间条，点开看任务；手机一张卡一个项目。
import {useEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Check,ChevronLeft,ChevronRight,Folder,MoreDots,Plus} from '../icons';
import {Blank,NotRead} from '../components/Blank';
import {DiscardChangesDialog} from '../components/Interaction';
import {ProjectMark,projectLook} from '../components/ProjectMark';
import {PopPanel} from '../components/PopPanel';
import {useSheetMode} from '../components/sheet';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {toast} from '../components/Toaster';
import {saveWorkManagementProject} from '../api';
import type {CurrentUser} from '../types';
import {addDays,beijingDay,daysBetween,mondayOf,type Project} from './workManagementProgress';
import {projectFromApi,StageMark,WORK_SAVED,type Work} from './workManagementShared';
import {FilterIcon,FindField,isWho,nobody,ownerKey,Stale,type ProjectPick,type ProjectView,type Who} from './WorkManagementTools';

type Props={rows:Work[];projects:Project[];currentUser:CurrentUser;currentName:string;/** 一次看好几个部门时，第二行写部门 */wide:boolean;who:Who;view:ProjectView;query:string;loaded:boolean;error:string;focusId?:string;/** 能不能新建 */mayCreate:boolean;departmentOf:(owner:string|undefined)=>string;
 onRetry:()=>void;onOpenTask:(task:Work)=>void;onEdit:(project?:Project)=>void};
type Item={project:Project;tasks:Work[];mine?:Work[];done:number;behind:number};
const WEEKS=8,DAYS=WEEKS*7,short=(date:string)=>date.slice(5);
const isDone=(work:Work)=>work.stage==='已完成',isLate=(work:Work,today:string)=>!isDone(work)&&work.stage!=='待验收'&&Boolean(work.due)&&work.due<today,isDue=(work:Work,today:string)=>!isDone(work)&&Boolean(work.due)&&work.due<=today;
const byDue=(a:Work,b:Work)=>(a.due||'9999').localeCompare(b.due||'9999')||a.title.localeCompare(b.title,'zh-CN');
const near=(due:string,today:string)=>{if(!due)return '随时';const far=daysBetween(today,due);return far===0?'今天':far===1?'明天':far<0?`超 ${-far} 天`:short(due);};
const Red=({children}:{children:ReactNode})=><span className="pjs-red">{children}</span>;

/** 结束或重新打开，能撤销 */
async function onEnd(project:Project) {
 const change=async(item:Project,ended:boolean)=>{const state=await saveWorkManagementProject({...item,ended});window.dispatchEvent(new Event(WORK_SAVED));return state.projects.map(projectFromApi).find(row=>row.id===item.id);};
 try {
  const saved=await change(project,!project.ended);
  toast(project.ended?'已重新打开':'已结束「'+project.name+'」',project.ended||!saved?{tone:'success'}:{tone:'success',action:{label:'撤销',onClick:()=>void change(saved,false).catch((error:Error)=>toast('没有撤销：'+error.message,{tone:'error'}))}});
 } catch(reason) {toast('没有保存：'+(reason as Error).message,{tone:'error'});window.dispatchEvent(new Event(WORK_SAVED));}
}
export function WorkManagementProjects({rows,projects,currentUser,currentName,wide,who,view,query,loaded,error,focusId,mayCreate,departmentOf,onRetry,onOpenTask,onEdit}:Props) {
 const phone=useSheetMode(),today=beijingDay(new Date()),home=addDays(mondayOf(today),-14),[from,setFrom]=useState(home);
 const [opened,setOpened]=useState<string|null>(focusId??null),[doneOpen,setDoneOpen]=useState(''),[ending,setEnding]=useState<Project|null>(null),root=useRef<HTMLDivElement>(null);
 useEffect(()=>{setOpened(focusId??null);},[focusId,who,view]);
 useEffect(()=>{if(loaded&&focusId)root.current?.querySelector('[data-project="'+CSS.escape(focusId)+'"]')?.scrollIntoView({block:'nearest'});},[loaded,focusId]);
 const word=query.trim().toLowerCase();
 const items=useMemo(()=>projects.map((project):Item|null=>{
  if(word&&![project.name,project.owner,project.ownerUserId===currentUser.id?'我':''].join(' ').toLowerCase().includes(word))return null;
  const own=rows.filter(work=>work.projectId===project.id),mine=who.kind==='person'?own.filter(work=>ownerKey(work,currentUser)===who.id):undefined,tasks=who.kind==='department'?own.filter(work=>isWho(work,who,currentUser)):own;
  if(who.kind==='person'&&!mine!.length||who.kind==='department'&&!tasks.length&&departmentOf(project.ownerUserId)!==who.name)return null;
  return {project,tasks,mine,done:tasks.filter(isDone).length,behind:tasks.filter(work=>isDue(work,today)).length};
 }).filter((item):item is Item=>Boolean(item)&&(view==='ended'?item!.project.ended:!item!.project.ended&&(view==='open'||item!.tasks.some(work=>isLate(work,today))||item!.project.id===focusId)))
  .sort((a,b)=>b.behind-a.behind||Number(!a.tasks.length)-Number(!b.tasks.length)||a.project.end.localeCompare(b.project.end)||a.project.name.localeCompare(b.project.name,'zh-CN')),[projects,rows,who,view,word,today,currentUser,departmentOf,focusId]);
 const shown=opened??items[0]?.project.id??'',flip=(id:string)=>{setOpened(shown===id?'':id);setDoneOpen('');};
 const name=(id:string|undefined,text:string)=>id===currentUser.id||!id&&text===currentName||!text?'我':text;
 const gap=(item:Item)=>item.behind?<Red>差 {item.behind} 件</Red>:item.tasks.length&&!item.project.ended?'按计划':'';
 const left=({project}:Item)=>project.ended?'已结束':project.start>today?`${short(project.start)} 开始`:project.end<today?<Red>超 {daysBetween(project.end,today)} 天</Red>:`还有 ${daysBetween(today,project.end)} 天`;
 const second=(item:Item)=>{
  if(who.kind==='person'&&item.mine){const late=item.mine.filter(work=>isLate(work,today)).length;return <><b>{who.name} {item.mine.filter(isDone).length} / {item.mine.length}</b>，{late?<Red>超期 {late} 件</Red>:'按计划'}</>;}
  const open=item.tasks.filter(work=>!isDone(work)).sort(byDue),stuck=open.find(work=>isLate(work,today)),wait=open.find(work=>work.stage==='待验收'&&work.canReview&&isDue(work,today)),next=open.find(work=>work.stage!=='待验收'&&work.due),place=wide&&departmentOf(item.project.ownerUserId);
  return <>{place||(item.project.owner?'负责人是'+name(item.project.ownerUserId,item.project.owner):'没人负责')}{'　'}{stuck?<>卡在：{stuck.title}，{nobody(stuck)?<Red>没人负责</Red>:`超 ${daysBetween(stuck.due,today)} 天`}</>:wait?`卡在：${wait.title}，等你验收`:next?`下一件：${next.title}，${near(next.due,today)}`:item.tasks.length?'没有卡住的':'还没有任务'}</>;
 };
 const empty=word?<Blank icon={<Folder size={24}/>} title="没有找到">换个名字，或到「筛选」里看别的项目</Blank>:<Blank whole={view==='open'} icon={<Folder size={24}/>} title={view==='ended'?'还没有结束的项目':view==='late'?'没有超期的项目':'还没有项目'}>{view==='open'?mayCreate?'新建一个，把任务和资料放在一起':'有人把任务放进项目后会出现在这里':'到「进行中」看别的项目'}</Blank>;
 const more=(project:Project)=>project.canEdit&&<WorkbenchOptionMenu label={project.name+'：更多'} value="" className="pjs-more" display={<MoreDots size={phone?20:18}/>} options={project.ended?[{value:'end',label:'重新打开'}]:[{value:'edit',label:'编辑项目'},{value:'end',label:'结束项目'}]} onSelect={value=>{if(value==='edit')onEdit(project);else if(project.ended)void onEnd(project);else setEnding(project);}}/>;
 const unfinished=ending?rows.filter(work=>work.projectId===ending.id&&!isDone(work)).length:0;
 const sure=ending&&createPortal(<DiscardChangesDialog at={root.current?.querySelector(`[data-project="${CSS.escape(ending.id)}"] .pjs-more > summary`)} title={`结束「${ending.name}」？`} description={`${unfinished?`还有 ${unfinished} 件没做完。`:''}任务都留着，之后在「已结束」里可以重新打开。`} cancelLabel="取消" confirmLabel="结束" onCancel={()=>setEnding(null)} onDiscard={()=>{setEnding(null);void onEnd(ending);}}/>,document.querySelector('.app-shell')??document.body);
 const mark=(project:Project)=><ProjectMark {...projectLook(project.id,project)} size={24}/>;
 const lists=(item:Item)=>({open:item.tasks.filter(work=>!isDone(work)).sort(byDue),done:item.tasks.filter(isDone).sort((a,b)=>(b.completedAt??'').localeCompare(a.completedAt??''))});
 if(!loaded)return error?<NotRead onRetry={onRetry}/>:<WorkbenchLoading skeleton="list" title="正在读取项目"/>;
 const stale=error&&<Stale onRetry={onRetry}/>;
 const create=view==='open'&&mayCreate&&<button type="button" className="pjs-new" onClick={()=>onEdit()}><Plus size={18}/>新建项目</button>;

 if(phone)return <div ref={root} className="pjs-cards">{stale}{items.map(item=>{
  const {project}=item,length=daysBetween(project.start,project.end)+1,at=Math.max(0,Math.min(100,(daysBetween(project.start,today)+.5)/length*100)),black=item.done?item.behind?at*item.done/(item.done+item.behind):at:0,running=project.start<=today&&project.end>=today,on=shown===project.id,{open,done}=lists(item);
  const row=(work:Work,quiet=false)=><button key={work.id} type="button" className="pjs-line" data-quiet={quiet||undefined} onClick={()=>onOpenTask(work)}><StageMark stage={work.stage} dot/><span>{work.title}</span><small>{name(work.ownerUserId,work.owner)}</small><em data-late={!quiet&&isLate(work,today)||undefined}>{quiet?work.due?short(work.due):'':near(work.due,today)}</em></button>;
  return <section key={project.id} className="pjs-card" data-project={project.id} data-fold={project.id} aria-label={project.name}>
   <button type="button" className="pjs-card__head" aria-expanded={on} onClick={()=>flip(project.id)}>
    <span className="pjs-card__top">{mark(project)}<strong>{project.name}</strong><i>{item.done} / {item.tasks.length}</i><em>{gap(item)||left(item)}</em></span><span className="pjs-card__say">{second(item)}</span>
    <span className="pjs-card__bar"><span><u style={{width:`${item.behind?at:0}%`}}/><s style={{width:`${black}%`}}/></span>{running&&<q style={{left:`${at}%`}}/>}</span>
    <span className="pjs-card__ends"><span>{at<24&&project.start<=today?'':short(project.start)}</span>{running&&<b style={{left:`${Math.max(6,Math.min(94,at))}%`}}>今天</b>}<span>{at>80?'':short(project.end)}</span></span></button>
   {on&&<div className="pjs-card__list">{open.map(work=>row(work))}{done.length>0&&<><button type="button" className="pjs-line" data-quiet="" aria-expanded={doneOpen===project.id} onClick={()=>setDoneOpen(doneOpen===project.id?'':project.id)}>已完成 {done.length} 件</button>{doneOpen===project.id&&done.map(work=>row(work,true))}</>}
     <div className="pjs-line" data-quiet="">{project.owner?'负责人是'+name(project.ownerUserId,project.owner):'没人负责'}{more(project)}</div></div>}
  </section>;})}{!items.length&&empty}{create}{sure}</div>;

 const end=addDays(from,DAYS),percent=(date:string,half=0)=>(daysBetween(from,date)+half)/DAYS*100,inside=from<=today&&today<end,now=inside&&<span className="pjs-now" style={{left:`${percent(today,.5)}%`}}/>;
 const bar=(start:string,stop:string,style:CSSProperties|undefined,inner?:ReactNode)=>{const a=start<from?from:start,b=addDays(stop,1)>end?end:addDays(stop,1);return b<=a?null:<div className="pjs-bar" style={{left:`${percent(a)}%`,width:`${daysBetween(a,b)/DAYS*100}%`,...style}}>{inner}</div>;};
 return <div ref={root} className="pjs">{stale}
  <div className="pjs-grid pjs-head"><div>项目</div><div className="pjs-track">{Array.from({length:WEEKS},(_,index)=>index*7).map(offset=>{const date=addDays(from,offset),far=daysBetween(today,date);return far>-6&&far<4.1||offset>42?null:<span key={date} data-near={far<0&&far>-9||undefined} style={{left:`${percent(date)}%`}}>{short(date)}</span>;})}{inside&&<b style={{left:`${percent(today,.5)}%`}}>今天</b>}</div></div>
  <div className="pjs-move">{from!==home&&<button type="button" className="wt-today" data-turn={from<home?1:-1} onClick={()=>setFrom(home)}>今天</button>}<button type="button" aria-label="往前四周" data-turn="-1" onClick={()=>setFrom(addDays(from,-28))}><ChevronLeft size={18}/></button><button type="button" aria-label="往后四周" data-turn="1" onClick={()=>setFrom(addDays(from,28))}><ChevronRight size={18}/></button></div>
  {items.map(item=>{
   const {project}=item,on=shown===project.id,{open,done}=lists(item),a=project.start<from?from:project.start,stop=addDays(project.end,1),b=stop>end?end:stop,span=daysBetween(a,b),past=daysBetween(project.start,today)+.5,black=item.done?item.behind?past*item.done/(item.done+item.behind):Math.min(past,daysBetween(project.start,stop)):0;
   const share=(days:number)=>`${Math.max(0,Math.min(100,(days-daysBetween(project.start,a))/span*100))}%`;
   const row=(work:Work,quiet=false)=>{const late=!quiet&&isLate(work,today);return <button key={work.id} type="button" className="pjs-grid pjs-task" data-quiet={quiet||undefined} onClick={()=>onOpenTask(work)}><span className="pjs-cell"><StageMark stage={work.stage} dot/><span className="pjs-title" title={work.title}>{work.title}</span><span className="pjs-owner">{name(work.ownerUserId,work.owner)}</span><span className="pjs-day" data-late={late||undefined}>{quiet?work.due?short(work.due):'':near(work.due,today)}</span></span>
     <span className="pjs-track">{now}{!quiet&&work.due&&bar(work.start||work.due,work.due,undefined,late?<u style={{width:'100%'}}/>:undefined)}</span></button>;};
   return <section key={project.id} className="pjs-item" data-project={project.id} data-fold={project.id} aria-label={project.name}>
    <div className="pjs-grid pjs-row"><button type="button" className="pjs-cell" aria-expanded={on} onClick={()=>flip(project.id)}><ChevronRight size={18}/>{mark(project)}<span className="pjs-text"><span className="pjs-first"><strong title={project.name}>{project.name}</strong><i>{item.done} / {item.tasks.length}</i><em>{gap(item)}{gap(item)&&'，'}{left(item)}</em></span><span className="pjs-second">{second(item)}</span></span></button>{more(project)}
     <div className="pjs-track">{now}{bar(project.start,project.end,undefined,<><u style={{width:item.behind?share(past):0}}/><s style={{width:project.start<=today?share(black):0}}/></>)}{stop>from&&stop<addDays(from,52)&&<div className="pjs-end" style={{left:`calc(${percent(stop)}% + 8px)`}}>{short(project.end)}</div>}</div></div>
    {on&&<div className="pjs-tasks">{open.map(work=>row(work))}
     {done.length>0&&<><button type="button" className="pjs-grid pjs-task" data-quiet="" aria-expanded={doneOpen===project.id} onClick={()=>setDoneOpen(doneOpen===project.id?'':project.id)}><span className="pjs-cell"><ChevronRight size={18}/>已完成 {done.length} 件</span><span className="pjs-track">{now}</span></button>{doneOpen===project.id&&done.map(work=>row(work,true))}</>}
     {!item.tasks.length&&<p>还没有任务，在下面说一句就能安排</p>}</div>}
   </section>;})}
  {!items.length&&empty}{create}{sure}
 </div>;
}

/** 项目页：按名称、负责人找；进行中、有超期的、已结束 */
export function ProjectTools({value,onChange}:{value:ProjectPick;onChange:(value:ProjectPick)=>void}) {
 const [open,setOpen]=useState(false),button=useRef<HTMLButtonElement>(null);
 return <><FilterIcon button={button} count={[value.view!=='open',value.query.trim()].filter(Boolean).length} open={open} onOpen={()=>setOpen(true)}/>
  {open&&<PopPanel plain sheet label="筛选项目" className="wt-choices" width={240} anchor={()=>button.current} onClose={()=>setOpen(false)}>
   <FindField label="按名称、负责人找" value={value.query} onChange={query=>onChange({...value,query})}/>
   {([['open','进行中'],['late','有超期的'],['ended','已结束']] as const).map(([key,name])=><button key={key} type="button" aria-pressed={key===value.view} onClick={()=>{setOpen(false);onChange({...value,view:key});}}>{name}{key===value.view&&<Check size={18}/>}</button>)}
  </PopPanel>}</>;
}
