// 「待办」的日历：电脑一次看一个月，拖着改日期；手机上面一排日子，下面按天往下看。
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type DragEvent} from 'react';
import {ChevronDown,Maximize,Minimize,Plus,X} from '../icons';
import {useDragCard} from '../components/BoardDrag';
import {PopPanel} from '../components/PopPanel';
import {ProjectMark,projectLook} from '../components/ProjectMark';
import {useSheetMode} from '../components/sheet';
import {lessMotion} from '../motion';
import type {CurrentUser} from '../types';
import {addDays,daysBetween,isTaskOverdue,mondayOf,weekdayOf,type Project} from './workManagementProgress';
import {toast} from '../components/Toaster';
import {mayDrag,mayEdit,ownedByMe,priorityIndex,StageMark,stages,type Stage,type Work} from './workManagementShared';
import {monthStep,monthTitle} from './WorkManagementTools';
import {WorkCard} from './WorkManagementBoard';
import {useCalendarSize} from './calendarSize';

export type Insertion={anchorId:string|null;placement:'before'|'after'};
type Props={rows:Work[];project?:Project;projectName:(work:Work)=>string;today:string;notes:boolean;movable:boolean;currentName:string;currentUser:CurrentUser;month:string;onMonth:(month:string)=>void;/** 从概览点进来要看的那天 */focus:string;onFocused:()=>void;undatedOpen:boolean;onUndatedClose:()=>void;
 onOpen:(work:Work)=>void;onStage:(work:Work,stage:Stage)=>void;onNew:(date:string)=>void;onSchedule:(id:string,date:string)=>void;onUnschedule:(id:string,target:Insertion)=>void};
const WEEK=[...'一二三四五六日'],weekName=(date:string)=>'周'+WEEK[weekdayOf(date)],late=(work:Work)=>isTaskOverdue(work)&&work.stage!=='待验收';
const byStage=(a:Work,b:Work)=>stages.indexOf(a.stage)-stages.indexOf(b.stage)||priorityIndex(a.priority)-priorityIndex(b.priority);
/** 一个月补齐到整周 */
const monthDays=(month:string)=>{const first=mondayOf(month+'-01'),last=addDays(monthStep(month,1)+'-01',-1),count=Math.ceil((daysBetween(first,last)+1)/7)*7;return Array.from({length:count},(_,index)=>addDays(first,index));};
const Mark=({work}:{work:Work})=><StageMark stage={work.stage} dot/>;

export function WorkManagementCalendar(props:Props) {return useSheetMode()?<PhoneCalendar {...props}/>:<WideCalendar {...props}/>;}

/** 一天的，或没定日期的，列成一张单子 */
export function ListPanel({title,rows,today,currentName,currentUser,anchor,onOpen,onClose}:{title:string;rows:Work[];today:string;currentName:string;currentUser:CurrentUser;anchor:()=>Element|null;onOpen:(work:Work)=>void;onClose:()=>void}) {
 return <PopPanel plain sheet label={title} width={320} className="wmc-day" anchor={anchor} onClose={onClose}><h5>{title}</h5>{rows.map(work=><button key={work.id} type="button" onClick={()=>{onClose();onOpen(work);}}><Mark work={work}/><span>{work.title}</span><em data-late={late(work)||undefined}>{ownedByMe(work,currentName,currentUser)?'我':work.owner}，{late(work)?`超 ${daysBetween(work.due,today)} 天`:work.stage}</em></button>)}</PopPanel>;
}

function WideCalendar({rows,project,projectName,today,notes,movable,currentName,currentUser,month,focus,onFocused,undatedOpen,onUndatedClose,onOpen,onStage,onNew,onSchedule,onUnschedule}:Props) {
 const root=useRef<HTMLDivElement>(null),grid=useRef<HTMLDivElement>(null),days=monthDays(month),weeks=days.length/7,size=useCalendarSize(root,grid,currentUser.id,undatedOpen,weeks),tall=size.row,shownMonth=useRef(''),fits=Math.max(1,Math.floor((tall-34)/26)),[day,setDay]=useState<{date:string;at:Element}|null>(null);
 const {start,stop,land,landing}=useDragCard(),held=useRef<string|null>(null),moved=useRef(false),frame=useRef(0),[dragId,setDragId]=useState<string|null>(null),[over,setOver]=useState<string|null>(null),[slot,setSlot]=useState<Insertion|null>(null);
 // 整月放不下时，打开就能看到今天那一行；换到别的月从头看
 useLayoutEffect(()=>{if(!tall||shownMonth.current===month)return;shownMonth.current=month;const box=grid.current!,cell=box.querySelector<HTMLElement>('[data-today]');box.scrollTop=cell&&!cell.dataset.out?cell.offsetTop+cell.offsetHeight-box.clientHeight:0;},[month,tall]);
 useEffect(()=>{if(!focus)return;const cell=grid.current?.querySelector<HTMLElement>(`[data-date="${focus}"]`);cell?.scrollIntoView({block:'nearest'});if(cell&&!lessMotion())cell.animate([{background:'var(--ds-pill)'},{}],{duration:900});onFocused();},[focus,onFocused]);
 const finish=useCallback(()=>{cancelAnimationFrame(frame.current);stop();held.current=null;window.setTimeout(()=>{moved.current=false;},0);setDragId(null);setOver(null);setSlot(null);},[stop]);
 useEffect(()=>{if(held.current&&!landing())finish();},[rows,finish,landing]);
 useEffect(()=>()=>cancelAnimationFrame(frame.current),[]);
 const lift=(event:DragEvent<HTMLElement>,work:Work)=>{if(!movable){event.preventDefault();return;}if(!mayDrag(work)){event.preventDefault();toast('改别人的日期要写原因，点开任务改',{tone:'info'});return;}event.dataTransfer.setData('text/plain',work.id);event.dataTransfer.effectAllowed='move';start(event);held.current=work.id;moved.current=true;frame.current=requestAnimationFrame(()=>setDragId(work.id));};
 const end=()=>{window.setTimeout(()=>{moved.current=false;},0);if(!landing())land(root.current?.querySelector(`[data-work-id="${CSS.escape(held.current??'')}"]`),finish);};
 const open=(work:Work)=>{if(!moved.current)onOpen(work);};
 const undated=rows.filter(work=>!work.due&&work.stage!=='已完成');
 const spot=(column:HTMLElement,y:number):Insertion=>{const cards=[...column.querySelectorAll<HTMLElement>('[data-work-id]')].filter(card=>card.dataset.workId!==held.current),next=cards.find(card=>{const box=card.getBoundingClientRect();return y<box.top+box.height/2;});return next?{anchorId:next.dataset.workId!,placement:'before'}:{anchorId:cards.at(-1)?.dataset.workId??null,placement:'after'};};
 return <div ref={root} className="wmc" style={{'--wmc-tall':tall*weeks+36+'px'} as CSSProperties} data-side={undatedOpen||undefined} data-wide={size.wide||undefined}><div className="wmc-main"><div className="wmc-week">{WEEK.map(name=><span key={name}>周{name}</span>)}</div>
  <div ref={grid} className="wmc-grid" style={{gridAutoRows:tall}}>{days.map(date=>{
   const list=rows.filter(work=>work.due===date).sort(byStage),edge=project&&(project.start===date?'项目开始':project.end===date?'项目结束':''),room=fits-(edge?1:0),shown=list.length>room?Math.max(1,room-1):room;
   return <div key={date} className="wmc-cell" data-date={date} data-out={date.slice(0,7)!==month||undefined} data-rest={weekdayOf(date)>4||undefined} data-today={date===today||undefined} data-over={over===date||undefined}
    onDragEnter={event=>{if(held.current)event.preventDefault();}} onDragOver={event=>{if(!held.current)return;event.preventDefault();event.dataTransfer.dropEffect='move';if(over!==date)setOver(date);}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setOver(old=>old===date?null:old);}}
    onDrop={event=>{event.preventDefault();const id=held.current;finish();if(id)onSchedule(id,date);}}>
    <b>{Number(date.slice(8))}</b><button type="button" className="wmc-new" aria-label={`在 ${date.slice(5)} 新建任务`} onClick={()=>onNew(date)}><Plus size={15/* ds-allow: 尺寸照定稿 */}/></button>
    {edge&&<div className="wmc-edge"><ProjectMark {...projectLook(project.id,project)} size={16}/><span>{edge}</span></div>}
    {list.slice(0,shown).map(work=><div key={work.id} role="button" tabIndex={0} className="wmc-event" data-work-id={work.id} data-done={work.stage==='已完成'||undefined} data-late={late(work)||undefined} data-held={dragId===work.id||undefined} title={work.title} draggable={movable&&mayEdit(work)&&work.stage!=='待验收'&&work.stage!=='已完成'} onDragStart={event=>lift(event,work)} onDragEnd={end} onClick={()=>open(work)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onOpen(work);}}}><Mark work={work}/><span>{work.title}</span></div>)}
    {list.length>shown&&<button type="button" className="wmc-more" onClick={event=>setDay({date,at:event.currentTarget})}>还有 {list.length-shown} 件</button>}
   </div>;})}</div>
   {size.can&&<button type="button" className="wmc-size" aria-label={size.large?'恢复日历大小':'放大日历'} title={size.large?'恢复':'放大'} onClick={size.toggle}>{size.large?<Minimize size={16}/>:<Maximize size={16}/>}</button>}</div>
  {undatedOpen&&<aside id="wm-unscheduled" className="wmc-side" aria-label="没定日期" data-over={slot?'':undefined} onDragEnter={event=>{if(held.current)event.preventDefault();}} onDragOver={event=>{if(!held.current)return;event.preventDefault();event.dataTransfer.dropEffect='move';const next=spot(event.currentTarget,event.clientY);setSlot(old=>old?.anchorId===next.anchorId&&old.placement===next.placement?old:next);}}
    onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))setSlot(null);}} onDrop={event=>{event.preventDefault();const id=held.current,target=spot(event.currentTarget,event.clientY);finish();if(id)onUnschedule(id,target);}}>
   <h5>没定日期<em>{undated.length}</em><button type="button" aria-label="收起" onClick={onUndatedClose}><X size={15/* ds-allow: 尺寸照定稿 */}/></button></h5>
   <div className="wmc-side__list">{undated.map(work=><WorkCard key={work.id} {...{work,today,notes,movable,currentName,currentUser,onStage}} project={projectName(work)} onOpen={open} onDragStart={lift} onDragEnd={end} className={(dragId===work.id?' is-held':'')+(slot?.anchorId===work.id?' is-insert-'+slot.placement:'')}/>)}{!undated.length&&<p>都定好日期了</p>}</div>
   {undated.length>0&&<p>拖到日历上，就定在那天</p>}</aside>}
  {day&&<ListPanel title={`${Number(day.date.slice(5,7))}月${Number(day.date.slice(8))}日 ${weekName(day.date)}`} rows={rows.filter(work=>work.due===day.date).sort(byStage)} {...{today,currentName,currentUser,onOpen}} anchor={()=>day.at} onClose={()=>setDay(null)}/>}
 </div>;
}

function PhoneCalendar({rows,today,currentName,currentUser,month,onMonth,focus,onFocused,onOpen}:Props) {
 const [day,setDay]=useState(()=>focus||(month===today.slice(0,7)?today:month+'-01')),[wide,setWide]=useState(false),[panel,setPanel]=useState<Element|null>(null),strip=useRef<HTMLDivElement>(null),grid=useRef<HTMLDivElement>(null),touch=useRef<{x:number;y:number}|null>(null),ate=useRef(0),tall=useRef(0),turned=useRef(0);
 useEffect(()=>{if(focus){setDay(focus);onMonth(focus.slice(0,7));onFocused();}},[focus,onFocused,onMonth]);
 const shown=wide?month:day.slice(0,7),days=wide?monthDays(month):Array.from({length:7},(_,index)=>addDays(mondayOf(day),index)),undated=rows.filter(work=>!work.due&&work.stage!=='已完成');
 const pick=(date:string)=>{setDay(date);if(!wide||date===today)onMonth(date.slice(0,7));};
 const spread=(next:boolean)=>{if(next===wide)return;tall.current=grid.current?.offsetHeight??0;setWide(next);onMonth(day.slice(0,7));};
 const turn=(step:number)=>{turned.current=step;if(wide){const next=monthStep(month,step);onMonth(next);setDay(next===today.slice(0,7)?today:next+'-01');}else{const monday=addDays(mondayOf(day),step*7),date=monday<=today&&today<addDays(monday,7)?today:monday;setDay(date);onMonth(date.slice(0,7));}};
 useLayoutEffect(()=>{const box=grid.current;if(!box||lessMotion())return;const ease='cubic-bezier(.22,1,.36,1)';
  if(tall.current){box.animate([{height:tall.current+'px',overflow:'hidden'},{height:box.offsetHeight+'px',overflow:'hidden'}],{duration:280,easing:ease});tall.current=0;}
  else if(turned.current){box.animate([{transform:`translateX(${turned.current*60}px)`,opacity:0},{transform:'none',opacity:1}],{duration:240,easing:ease});turned.current=0;}},[wide,day,month]);
 const dated=rows.filter(work=>work.due),behind=day===today&&!wide?[...new Set(dated.filter(late).map(work=>work.due))].sort():[],next=[...new Set(dated.filter(work=>work.due>=day).map(work=>work.due))].sort().slice(0,14);
 const line=(date:string,list:Work[],kind='')=><section key={kind+date} className={'wmc-line '+kind}><div><b>{Number(date.slice(8))}</b><em>{date===today?'今天':(date.slice(0,7)!==day.slice(0,7)?Number(date.slice(5,7))+'月 ':'')+weekName(date)}</em></div><div>{list.sort(byStage).map(work=>{const tag=late(work)?`超 ${daysBetween(work.due,today)} 天`:work.stage==='已完成'?'':work.returned?'已退回':priorityIndex(work.priority)===0?'紧急':'';
  return <button key={work.id} type="button" onClick={()=>onOpen(work)}><span><strong>{work.title}</strong>{tag&&<u data-kind={late(work)?'late':tag==='已退回'?'back':undefined}>{tag}</u>}</span><small><Mark work={work}/>{ownedByMe(work,currentName,currentUser)?'我':work.owner}，{work.stage}</small></button>;})}</div></section>;
 return <div className="wmc-phone"><div ref={strip} className="wmc-strip" onPointerDown={event=>{touch.current={x:event.clientX,y:event.clientY};}} onPointerCancel={()=>{touch.current=null;}} onPointerUp={event=>{const from=touch.current;touch.current=null;if(!from)return;const dx=event.clientX-from.x,dy=event.clientY-from.y;
    if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.3){ate.current=performance.now()+250;turn(dx<0?1:-1);}else if(Math.abs(dy)>30&&Math.abs(dy)>Math.abs(dx)){ate.current=performance.now()+250;spread(dy>0);}}} onClickCapture={event=>{if(performance.now()<ate.current){ate.current=0;event.stopPropagation();event.preventDefault();}}}>
   <div className="wmc-strip__top"><button type="button" aria-expanded={wide} aria-label={monthTitle(shown)+(wide?'，收起':'，看整月')} onClick={()=>spread(!wide)}><span>{monthTitle(shown)}</span><ChevronDown size={18}/></button>{(day!==today||shown!==today.slice(0,7))&&<button type="button" className="wt-today" onClick={()=>{setDay(today);onMonth(today.slice(0,7));}}>今天</button>}<button type="button" className="wmc-strip__none" aria-haspopup="dialog" onClick={event=>setPanel(event.currentTarget)}>没定日期<em>{undated.length}</em></button></div>
   <div className="wmc-strip__week">{WEEK.map(name=><span key={name}>{name}</span>)}</div>
   <div ref={grid} className="wmc-strip__days">{days.map(date=><button key={date} type="button" aria-label={date.slice(5)} aria-pressed={date===day} data-out={date.slice(0,7)!==shown||undefined} data-today={date===today||undefined} onClick={()=>pick(date)}><b>{Number(date.slice(8))}</b><i>{rows.filter(work=>work.due===date).sort(byStage).slice(0,3).map(work=><Mark key={work.id} work={work}/>)}</i></button>)}</div>
   <button type="button" className="wmc-strip__grip" aria-label={wide?'收起':'展开整月'} onClick={()=>spread(!wide)}/></div>
  {behind.map(date=>line(date,dated.filter(work=>work.due===date&&late(work)),'is-late'))}{next.map(date=>line(date,rows.filter(work=>work.due===date),date===today?'is-today':''))}{!behind.length&&!next.length&&<p>这天以后没有任务</p>}
  {panel&&<ListPanel title={`没定日期 ${undated.length} 件`} rows={undated} {...{today,currentName,currentUser,onOpen}} anchor={()=>panel} onClose={()=>setPanel(null)}/>}
 </div>;
}
