// 「待办」标题右边的工具：看板和日历、时间、月份、筛选、看谁的。四页共用。
import {useMemo,useRef,useState,type ReactNode} from 'react';
import {Check,ChevronDown,ChevronLeft,ChevronRight,Filter,X} from '../icons';
import {PopPanel} from '../components/PopPanel';
import {useSheetMode} from '../components/sheet';
import {onDemand} from '../components/onDemand';
import type {WorkPerson} from '../api';
import type {CurrentUser} from '../types';
import {addDays,isLate,isTaskOverdue,isUrgent,mondayOf,weekdayOf} from './workManagementProgress';
import {StageMark,stages,type Work} from './workManagementShared';
import {EVERYONE,Head,type Face,type Who} from './workWho';
import './workManagementTools.css';

export {EVERYONE,type Face,type Who};
export const WhoPanel=onDemand(()=>import('./WhoPanel').then(module=>module.default));

export type View='看板'|'日历';
export type Span={kind:'all'|'week'|'month'|'range';step:number;from:string;to:string};
export type DueKey='overdue'|'today'|'week'|'review'|'returned'|'nobody'|'undated';
export type Find={query:string;project:string;due:string;stage:string};
export type ProjectView='open'|'late'|'ended';
export const ALWAYS:Span={kind:'all',step:0,from:'',to:''},NOTHING:Find={query:'',project:'',due:'',stage:''};
const DUES:[string,string][]=[['overdue','超期'],['today','今天到期'],['week','本周到期'],['review','等我验收'],['returned','已退回'],['nobody','没人负责'],['undated','没定日期']];

const short=(date:string)=>date.slice(5);
export const monthTitle=(month:string)=>`${Number(month.slice(0,4))}年${Number(month.slice(5,7))}月`;
export const monthStep=(month:string,step:number)=>{const at=Number(month.slice(0,4))*12+Number(month.slice(5,7))-1+step;return `${Math.floor(at/12)}-${String(at%12+1).padStart(2,'0')}`;};
const monthEnd=(month:string)=>addDays(monthStep(month,1)+'-01',-1);
/** 选中的时间从哪天到哪天；没限制时是 null */
export function spanOf(span:Span,today:string):[string,string]|null {
 if(span.kind==='week'){const monday=addDays(mondayOf(today),span.step*7);return [monday,addDays(monday,6)];}
 if(span.kind==='month'){const month=monthStep(today,span.step);return [month+'-01',monthEnd(month)];}
 return span.kind==='range'&&span.from?[span.from,span.to||span.from]:null;
}
const spanText=(range:[string,string])=>`${short(range[0])} 至 ${short(range[1])}`;
const NEAR:Record<string,string>={'-1':'上周',0:'本周',1:'下周'};
function spanLabel(span:Span,today:string) {
 const range=spanOf(span,today);
 return !range?'全部时间':span.kind==='week'?NEAR[span.step]??spanText(range):span.kind==='month'?span.step?monthTitle(range[0]):'本月':span.to?spanText(range):short(span.from);
}
/** 时间：截止在这段里的；包含今天时，超期的也留着。没定日期的一直在。 */
export function inSpan(work:Work,span:Span,today:string) {
 const range=spanOf(span,today);
 return !range||!work.due||work.due>=range[0]&&work.due<=range[1]||range[0]<=today&&range[1]>=today&&isTaskOverdue(work);
}
export const nobody=(work:Work)=>work.stage!=='已完成'&&Boolean(work.ownerLeft);
/** 写「紧急」「重要」就按优先级找；「不紧急」里也有这两个字，不能直接比。 */
const byPriority=(work:Work,word:string)=>word==='紧急'?isUrgent(work):word==='重要'?work.priority.startsWith('重要'):work.priority===word;
export function matches(work:Work,find:Find,projectName:string,today:string,withStage=false) {
 const word=find.query.trim().toLowerCase(),open=work.stage!=='已完成';
 if(word&&!byPriority(work,word)&&![work.title,projectName,work.owner,work.note].join(' ').toLowerCase().includes(word))return false;
 if(find.project&&find.project!==projectName||withStage&&find.stage&&find.stage!==work.stage)return false;
 switch(find.due) {
  case 'overdue':return isLate(work,today);
  case 'today':return open&&work.stage!=='待验收'&&work.due===today;
  case 'week':return open&&work.due>=today&&work.due<=addDays(today,6);
  case 'review':return work.stage==='待验收'&&work.canReview===true;
  case 'returned':return open&&Boolean(work.returned);
  case 'nobody':return nobody(work);
  case 'undated':return open&&!work.due;
  default:return true;
 }
}
export const countOf=(find:Find,withStage=false)=>[find.query.trim(),find.project,find.due,withStage&&find.stage].filter(Boolean).length;

/* —— 同事：能安排的人，加上任务里出现的人 —— */
export const ownerKey=(work:Work,me:CurrentUser)=>work.ownerUserId||(work.owner?'name:'+work.owner:me.id);
export function facesOf(people:WorkPerson[],rows:Work[],me:CurrentUser):Face[] {
 const all=new Map<string,Face>();
 for(const person of people)all.set(person.id,{id:person.id,name:person.name,department:person.department,avatar:person.id===me.id?me.avatar_id:person.avatar_id});
 for(const work of rows){const id=ownerKey(work,me);if(!all.has(id)&&work.owner)all.set(id,{id,name:work.owner,department:work.department??''});}
 return [...all.values()].sort((a,b)=>Number(b.id===me.id)-Number(a.id===me.id)||a.department.localeCompare(b.department,'zh-CN')||a.name.localeCompare(b.name,'zh-CN'));
}
export const isWho=(work:Work,who:Who,me:CurrentUser)=>who.kind==='all'||(who.kind==='person'?ownerKey(work,me)===who.id:work.department===who.name);


/** 标题右边那叠头像：点开选部门或人；选了以后写名字，叉掉就看全部。只看得到自己的人没有这个。 */
export function WhoPicker({who,faces,onWho}:{who:Who;faces:Face[];onWho:(who:Who)=>void}) {
 const phone=useSheetMode(),button=useRef<HTMLButtonElement>(null),[open,setOpen]=useState(false);
 if(faces.length<2)return null;
 const shown=who.kind==='department'?faces.filter(face=>face.department===who.name):who.kind==='person'?faces.filter(face=>face.id===who.id):faces;
 const few=phone?shown.slice(0,1):who.kind==='department'?shown.slice(0,2):shown.length>4?shown.slice(0,3):shown,rest=shown.length-few.length;
 return <>
  <button ref={button} type="button" className={'wt-who'+(phone?' is-phone':who.kind==='person'?' is-one':who.kind==='department'?' is-group':'')} aria-haspopup="dialog" aria-expanded={open} aria-label={who.kind==='all'?'选择看谁的工作':'正在看'+who.name+'的工作，点开换人'} data-tooltip={who.kind==='all'&&!phone?'选择看谁的工作':undefined} onClick={()=>setOpen(true)}>
   {few.map(face=><Head key={face.id} face={face}/>)}{(who.kind==='all'||phone)&&rest>0&&<b>+{rest}</b>}{who.kind!=='all'&&!phone&&<span>{who.name}</span>}
  </button>
  {who.kind!=='all'&&!phone&&<button type="button" className="wt-who-off" aria-label="看全部" onClick={()=>onWho(EVERYONE)}><X size={14}/></button>}
  {open&&<WhoPanel who={who} faces={faces} anchor={()=>button.current} onWho={onWho} onClose={()=>setOpen(false)}/>}
 </>;
}
/* —— 小零件 —— */
export function Segments<T extends string>({label,value,items,className='',onChange}:{label:string;value:T;items:readonly (readonly [T,string])[];className?:string;onChange:(value:T)=>void}) {
 return <div className={'wt-seg '+className} role="group" data-glide={label==='查看方式'?'view':'x'} aria-label={label}>{items.map(([key,name])=><button key={key} type="button" aria-pressed={key===value} onClick={()=>onChange(key)}>{name}</button>)}</div>;
}
const VIEWS=[['看板','看板'],['日历','日历']] as const;
function SpanFields({span,today,onSpan}:{span:Span;today:string;onSpan:(span:Span)=>void}) {
 const [month,setMonth]=useState(()=>(span.from||today).slice(0,7)),range=spanOf(span,today);
 const days=useMemo(()=>{const last=Number(monthEnd(month).slice(8));return Array.from({length:last},(_,index)=>`${month}-${String(index+1).padStart(2,'0')}`);},[month]);
 const pick=(date:string)=>onSpan(!span.from||span.to?{...span,from:date,to:''}:date<span.from?{...span,from:date,to:span.from}:{...span,to:date});
 return <div className="wt-span">
  <Segments label="时间" className="is-wide" value={span.kind} items={[['all','全部'],['week','周'],['month','月'],['range','自选']]} onChange={kind=>onSpan({...ALWAYS,kind})}/>
  {(span.kind==='week'||span.kind==='month')&&range&&<div className="wt-step"><button type="button" aria-label="往前" onClick={()=>onSpan({...span,step:span.step-1})}><ChevronLeft size={18}/></button>
   <b>{span.kind==='week'?NEAR[span.step]:span.step?'':'本月'}<em>{span.kind==='week'?spanText(range):monthTitle(range[0])}</em></b><button type="button" aria-label="往后" onClick={()=>onSpan({...span,step:span.step+1})}><ChevronRight size={18}/></button></div>}
  {span.kind==='range'&&<><div className="wt-month"><b>{monthTitle(month)}</b><button type="button" aria-label="上个月" onClick={()=>setMonth(monthStep(month,-1))}><ChevronLeft size={18}/></button><button type="button" aria-label="下个月" onClick={()=>setMonth(monthStep(month,1))}><ChevronRight size={18}/></button></div>
   <div className="wt-days">{[...'一二三四五六日'].map(name=><em key={name}>{name}</em>)}{days.map((date,index)=><span key={date} style={index?undefined:{gridColumnStart:weekdayOf(date)+1}} data-today={date===today||undefined}
     data-at={date===span.from&&(!span.to||span.to===span.from)?'one':date===span.from?'start':date===span.to?'end':span.to&&date>span.from&&date<span.to?'in':undefined} data-edge={weekdayOf(date)===0?'l':weekdayOf(date)===6?'r':undefined}><button type="button" aria-label={short(date)} aria-pressed={date===span.from||date===span.to} onClick={()=>pick(date)}>{Number(date.slice(8))}</button></span>)}</div>
   <p>{!span.from?'点开始那天，再点结束那天':!span.to?`从 ${short(span.from)} 开始，再点结束那天`:`${spanText([span.from,span.to])}，共 ${Math.round((Date.parse(span.to)-Date.parse(span.from))/864e5)+1} 天`}</p></>}
 </div>;
}
function FilterIcon({count,open,onOpen,button}:{count:number;open:boolean;onOpen:()=>void;button:React.RefObject<HTMLButtonElement|null>}) {
 return <button ref={button} type="button" className="wt-filter" data-on={count||undefined} aria-haspopup="dialog" aria-expanded={open} aria-label={count?`筛选，已选 ${count} 项`:'筛选'} data-tooltip="筛选" onClick={onOpen}><Filter size={20}/></button>;
}

/** 项目页：进行中、有超期的、已结束 */
export function ProjectTools({value,onChange}:{value:ProjectView;onChange:(value:ProjectView)=>void}) {
 const [open,setOpen]=useState(false),button=useRef<HTMLButtonElement>(null);
 return <><FilterIcon button={button} count={value==='open'?0:1} open={open} onOpen={()=>setOpen(true)}/>
  {open&&<PopPanel plain sheet label="筛选项目" className="wt-choices" width={180} anchor={()=>button.current} onClose={()=>setOpen(false)}>
   {([['open','进行中'],['late','有超期的'],['ended','已结束']] as const).map(([key,name])=><button key={key} type="button" aria-pressed={key===value} onClick={()=>{setOpen(false);onChange(key);}}>{name}{key===value&&<Check size={18}/>}</button>)}
  </PopPanel>}</>;
}

export type TaskToolsProps={view:View;onView:(view:View)=>void;span:Span;onSpan:(span:Span)=>void;find:Find;onFind:(find:Find)=>void;projects:string[];today:string;
 month:string;onMonth:(month:string)=>void;undated:number;undatedOpen:boolean;onUndated:()=>void;notes:boolean;onNotes:(on:boolean)=>void;canReview:boolean;canGive:boolean};
/** 待办页：电脑摆出看板和日历、时间或月份、筛选；手机都收在筛选里 */
export function TaskTools({view,onView,span,onSpan,find,onFind,projects,today,month,onMonth,undated,undatedOpen,onUndated,notes,onNotes,canReview,canGive}:TaskToolsProps) {
 const phone=useSheetMode(),calendar=view==='日历',[open,setOpen]=useState<'time'|'filter'|''>(''),button=useRef<HTMLButtonElement>(null),time=useRef<HTMLButtonElement>(null);
 return <>
  {/* 随看板、日历变的放在切换器左边，切换时它和右边的都不动 */}
  {!phone&&<>{calendar?<><div className="wt-nav">{month!==today.slice(0,7)&&<button type="button" className="wt-today" onClick={()=>onMonth(today.slice(0,7))}>今天</button>}<button type="button" aria-label="上个月" onClick={()=>onMonth(monthStep(month,-1))}><ChevronLeft size={16}/></button><span>{monthTitle(month)}</span><button type="button" aria-label="下个月" onClick={()=>onMonth(monthStep(month,1))}><ChevronRight size={16}/></button></div>
     <button type="button" className="wt-undated" aria-expanded={undatedOpen} aria-controls="wm-unscheduled" onClick={onUndated}>没定日期<em>{undated}</em></button></>
   :<button ref={time} type="button" className="wt-time" data-on={span.kind!=='all'||undefined} aria-haspopup="dialog" aria-expanded={open==='time'} onClick={()=>setOpen('time')}><span>{spanLabel(span,today)}</span><ChevronDown size={16}/></button>}
   <Segments label="查看方式" value={view} items={VIEWS} onChange={onView}/></>}
  <FilterIcon button={button} count={countOf(find,calendar)+(phone&&!calendar&&span.kind!=='all'?1:0)} open={open==='filter'} onOpen={()=>setOpen('filter')}/>
  {open==='time'&&<PopPanel plain label="时间" className="wt-time-panel" width={320} anchor={()=>time.current} onClose={()=>setOpen('')}><SpanFields span={span} today={today} onSpan={onSpan}/></PopPanel>}
  {open==='filter'&&<PopPanel plain sheet label="筛选" className="wt-filters" width={320} anchor={()=>button.current} onClose={()=>setOpen('')}>
   <FilterFields {...{phone,calendar,view,onView,span,onSpan,find,onFind,projects,today,notes,onNotes,canReview,canGive}}/>
  </PopPanel>}
 </>;
}
function FilterFields({phone,calendar,view,onView,span,onSpan,find,onFind,projects,today,notes,onNotes,canReview,canGive,dues}:Pick<TaskToolsProps,'view'|'onView'|'span'|'onSpan'|'find'|'onFind'|'projects'|'today'|'notes'|'onNotes'|'canReview'|'canGive'>&{phone:boolean;calendar:boolean;/** AI工作自己的「只看」；给了就没有查看方式和显示进展 */dues?:[string,string][]}) {
 const [open,setOpen]=useState(''),count=countOf(find,calendar);
 const group=(key:string,name:string,value:ReactNode,on:boolean,body:ReactNode)=><div className="wt-fold" data-open={open===key||undefined} key={key}><button type="button" className="wt-row" aria-expanded={open===key} onClick={()=>setOpen(open===key?'':key)}>{name}<em data-on={on||undefined}>{value}</em>{!phone&&<ChevronDown size={16}/>}</button><div inert={open!==key}><div><div>{body}</div></div></div></div>;
 const choices=(key:'stage'|'project'|'due',name:string,items:[string,ReactNode][])=>{const value=items.find(item=>item[0]===find[key]);
  return group(key,name,value?key==='stage'?value[0]:value[1]:'全部',Boolean(value),<div className="wt-choice">{([['','全部'],...items] as [string,ReactNode][]).map(([id,label])=><button key={id} type="button" aria-pressed={find[key]===id} onClick={()=>onFind({...find,[key]:find[key]===id?'':id})}>{label}</button>)}</div>);};
 const switcher=<button type="button" className="wt-row wt-switch" role="switch" aria-checked={notes} onClick={()=>onNotes(!notes)}>显示进展<i/></button>;
 return <>
  <label className="wt-find"><input type="text" placeholder="按名称、项目筛" aria-label="按名称、项目筛" enterKeyHint="search" value={find.query} onChange={event=>onFind({...find,query:event.target.value})}/>{find.query&&<button type="button" aria-label="清空" onClick={()=>onFind({...find,query:''})}><X size={16}/></button>}</label>
  {phone&&!dues&&<div className="wt-row">查看方式<Segments label="查看方式" className="is-end" value={view} items={VIEWS} onChange={onView}/></div>}
  {phone&&!calendar&&!dues&&switcher}
  {phone&&!calendar&&group('time','时间',span.kind==='all'?'全部':spanLabel(span,today),span.kind!=='all',<SpanFields span={span} today={today} onSpan={onSpan}/>)}
  {calendar&&choices('stage','状态',stages.map(stage=>[stage,<><StageMark stage={stage} dot/>{stage}</>]))}
  {choices('project','项目',projects.map(name=>[name,name]))}
  {choices('due','只看',dues??DUES.filter(([key])=>(key!=='review'||canReview)&&(key!=='nobody'||canGive)))}
  {!phone&&!calendar&&!dues&&switcher}
  {(count>0||phone&&span.kind!=='all')&&<button type="button" className="wt-clear" onClick={()=>{onFind(NOTHING);onSpan(ALWAYS);}}>清除筛选</button>}
 </>;
}

/** AI工作：只有时间和筛选，没有日历 */
export function AiTools({span,onSpan,find,onFind,projects,today,dues}:Pick<TaskToolsProps,'span'|'onSpan'|'find'|'onFind'|'projects'|'today'>&{dues:[string,string][]}) {
 const phone=useSheetMode(),[open,setOpen]=useState<'time'|'filter'|''>(''),button=useRef<HTMLButtonElement>(null),time=useRef<HTMLButtonElement>(null),none=()=>{};
 return <>
  {!phone&&<button ref={time} type="button" className="wt-time" data-on={span.kind!=='all'||undefined} aria-haspopup="dialog" aria-expanded={open==='time'} onClick={()=>setOpen('time')}><span>{spanLabel(span,today)}</span><ChevronDown size={16}/></button>}
  <FilterIcon button={button} count={countOf(find)+(phone&&span.kind!=='all'?1:0)} open={open==='filter'} onOpen={()=>setOpen('filter')}/>
  {open==='time'&&<PopPanel plain label="时间" className="wt-time-panel" width={320} anchor={()=>time.current} onClose={()=>setOpen('')}><SpanFields span={span} today={today} onSpan={onSpan}/></PopPanel>}
  {open==='filter'&&<PopPanel plain sheet label="筛选" className="wt-filters" width={320} anchor={()=>button.current} onClose={()=>setOpen('')}>
   <FilterFields {...{phone,span,onSpan,find,onFind,projects,today,dues}} calendar={false} view="看板" onView={none} notes={false} onNotes={none} canReview={false} canGive={false}/></PopPanel>}
 </>;
}

/** 记住「显示进展」 */
export function useNotes():[boolean,(on:boolean)=>void] {
 const [on,setOn]=useState(()=>{try{return localStorage.getItem('honghao-team-work-notes')!=='0';}catch{return true;}});
 return [on,next=>{setOn(next);try{localStorage.setItem('honghao-team-work-notes',next?'1':'0');}catch{/* 存不了就只在这次有效 */}}];
}