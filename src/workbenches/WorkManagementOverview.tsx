// 团队工作的「概览」：一句结论、四个数、项目、待办、本周。一线、主管、管理层看到的说法和本周那块不一样。数字都来自 workManagementProgress.ts。
import {Rolling,RollingBar} from '../components/Rolling';
import {useMemo,useState,type ReactNode} from 'react';
import {GoRight,Folder,List} from '../icons';
import type {WorkPerson} from '../api';
import {Blank,NotRead} from '../components/Blank';
import {PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {useSheetMode} from '../components/sheet';
import type {CurrentUser} from '../types';
import {ListPanel} from './WorkManagementCalendar';
import {PersonMenu} from './WorkManagementPeople';
import {addDays,beijingDay,briefOf,daysBetween,isLate,isUrgent,stuckOf,unitsOf,weekdayOf,type Project,type ProjectBrief,type UnitBrief} from './workManagementProgress';
import {ownerKey,type DueKey,type Face,type Who} from './WorkManagementTools';
import {mayDrag,mayMove,ownedByMe,StageMark,type Stage,type Work} from './workManagementShared';
import {DayPanel} from './WorkManagementTask';

/** 点数字、人名后去「待办」看哪些。 */
export type Jump={who?:Who;due?:DueKey;stage?:Stage};
type Props={rows:Work[];projects:Project[];people:WorkPerson[];who:Who;faces:Face[];currentName:string;currentUser:CurrentUser;departmentOf:(id:string|undefined)=>string;loaded:boolean;error:string;onRetry:()=>void;
 onOpenTask:(task:Work)=>void;onStage:(task:Work,to:Stage)=>void;onSchedule:(id:string,date:string)=>void;onAssign:(task:Work,person:WorkPerson)=>void;onRemind?:(task:Work)=>void;
 onFind:(find:Jump)=>void;onWho:(who:Who)=>void;onCalendar:(date:string)=>void;onProjects:(projectId?:string)=>void;onWeekly:()=>void};
const TODO_SHOWN=4,PROJECTS_SHOWN=3,/** 差到几件算「明显慢了」 */SLOW=5,/** 管理层只看超了几天以上的 */STALE=5;
const Bad=({children}:{children:ReactNode})=><span className="wo-bad">{children}</span>;
const near=(date:string,today:string)=>{const days=daysBetween(today,date);return !date?'随时':days===0?'今天':days===1?'明天':days<0?'超 '+-days+' 天':date.slice(5);};
const dayName=(date:string)=>'周'+'一二三四五六日'[weekdayOf(date)];
const lateBy=(work:Work,today:string)=>'超 '+daysBetween(work.due,today)+' 天';
const joined=(parts:ReactNode[])=>parts.filter(Boolean).map((part,index)=><span key={index}>{index>0&&'，'}{part}</span>);

export function WorkManagementOverview(props:Props) {
 const {rows,projects,who,currentUser,currentName,departmentOf,loaded,error,onRetry,onFind,onProjects,onWeekly}=props;
 const today=beijingDay(new Date()),phone=useSheetMode(),level=currentUser.scope_levels.workmanagement??2;
 const brief=useMemo(()=>briefOf(rows,projects,today),[rows,projects,today]),units=useMemo(()=>unitsOf(brief.scope,today),[brief,today]);
 if(!loaded)return error?<NotRead onRetry={onRetry}/>:<WorkbenchLoading skeleton="list" title="正在读取团队工作"/>;
 const view=level<=2||who.kind==='person'?'one':who.kind==='department'||level===3||units.length<2?'team':'all';
 const me=level<=2||who.kind==='person'&&who.id===currentUser.id,name=me?'我':who.kind==='person'?who.name:'';
 const {open,done,behind,late,dueToday,dueWeek,ahead,undated,review,toReview,nobody}=brief,oldest=late[0],slow=units.filter(unit=>unit.behind>=SLOW);
 const gap=phone&&<br/>;
 const mine=brief.projects.filter(item=>item.total>0||(view==='one'?item.project.ownerUserId===(who.kind==='person'?who.id:currentUser.id)&&who.kind==='all':who.kind==='all'||departmentOf(item.project.ownerUserId)===(who.kind==='department'?who.name:'')));
 const slowProjects=mine.filter(item=>item.behind>0).length;
 const [head,say]:[ReactNode,ReactNode]=!rows.length?['还没有任务','在下面写一句，就能安排第一件。']
  :view==='one'?[late.length?me?<>先做超期的 <Bad>{late.length} 件</Bad></>:<>{name}有 <Bad>{late.length} 件</Bad>超期</>:dueToday.length?'今天要做完 '+dueToday.length+' 件':me?'手上没有超期的':name+'没有超期的',
    <>{oldest&&<>{oldest.title}，已{lateBy(oldest,today)}。{gap}</>}本周还有 {dueWeek.length} 件到期。</>]
  :view==='all'?[slow.length?<><Bad>{slow.length} 个部门</Bad>明显慢了</>:'各部门基本按计划',
    <>{units[0].behind>0&&units.filter(unit=>unit.behind).slice(0,2).map(unit=>unit.name+'差 '+unit.behind+' 件').join('，')+'。'}{gap}{units.length>2&&slow.length>0&&'另外几个基本按计划。'}</>]
  :[behind?<>比计划慢 <Bad>{behind} 件</Bad></>:'都在按计划走',<>到今天该做完 {done+behind} 件，做完了 {done} 件。{gap}{oldest&&'卡得最久的是'+oldest.title+'，已'+lateBy(oldest,today)+'。'}</>];
 const canReview=toReview.length>0||rows.some(work=>work.canReview);
 const numbers:[string,number,boolean,()=>void][]=view==='one'?[['超期',late.length,true,()=>onFind({due:'overdue'})],['今天到期',dueToday.length,false,()=>onFind({due:'today'})],['本周到期',dueWeek.length,false,()=>onFind({due:'week'})],['被退回',open.filter(work=>work.returned).length,true,()=>onFind({due:'returned'})]]
  :view==='all'?[['慢了的项目',slowProjects,true,()=>onProjects()],['超一周的',late.filter(work=>daysBetween(work.due,today)>7).length,true,()=>onFind({due:'overdue'})],['等你验收',toReview.length,false,()=>onFind({due:'review'})],['没人负责',nobody.length,true,()=>onFind({due:'nobody'})]]
  :[['超期',late.length,true,()=>onFind({due:'overdue'})],['今天到期',dueToday.length,false,()=>onFind({due:'today'})],canReview?['等你验收',toReview.length,false,()=>onFind({due:'review'})]:['待验收',review.length,false,()=>onFind({stage:'待验收'})],['没定日期',undated.length,false,()=>onFind({due:'undated'})]];
 const orphans=nobody.filter(work=>!late.includes(work)&&!toReview.includes(work));
 const todo=view==='one'?[...late,...dueToday,...ahead,...undated]:view==='team'?[...late,...dueToday.filter(work=>!orphans.includes(work)),...orphans,...toReview]:[...late.filter(work=>daysBetween(work.due,today)>=STALE||nobody.includes(work)),...orphans,...toReview];
 return <div className="wo">
  {error&&<PageState error className="wo-stale" onRetry={onRetry}><span>没有刷新成功，下面是上次读到的内容。</span></PageState>}
  <header className="wo-lead"><div><h2>{head}</h2><p>{say}</p></div>
   <div className="wo-numbers">{numbers.map(([label,count,bad,go])=><button type="button" key={label} onClick={go}><Rolling as="strong" name={label} className={bad&&count?'wo-bad':undefined} value={count}/><span>{label}</span></button>)}</div></header>
  <Panel name="项目" note={(view==='one'?name+'参与的 '+mine.length+' 个':view==='team'?mine.length+' 个':mine.length+' 个，'+slowProjects+' 个慢了')+'，竖线是今天'} more="全部" onMore={()=>onProjects()}>
   {mine.slice(0,PROJECTS_SHOWN).map(item=><ProjectRow key={item.project.id} {...{item,today,currentName,currentUser}} place={view==='all'?departmentOf(item.project.ownerUserId):''} withOwner={view==='team'} me={view==='one'&&me} onOpen={()=>onProjects(item.project.id)}/>)}
   {!mine.length&&<Blank icon={<Folder size={24}/>} title="还没有项目">到「项目」里新建一个</Blank>}</Panel>
  <Panel name="待办" note={view==='one'?name+'手上 '+open.length+' 件':view==='team'?'要你处理 '+todo.length+' 件':'要你定 '+todo.length+' 件'} more="全部" onMore={()=>onFind({})}>
   {todo.slice(0,TODO_SHOWN).map(work=><TodoRow key={work.id} {...props} work={work} today={today} view={view} me={me} projectName={projects.find(item=>item.id===work.projectId)?.name??''}/>)}
   {!todo.length&&<Blank icon={<List size={24}/>} title="没有要处理的">有事要你定时会出现在这里</Blank>}</Panel>
  {view==='one'?<Panel wide name="本周" note={'还有 '+(dueWeek.length+dueToday.length)+' 件到期'} more="看周报" onMore={onWeekly}><MyWeek {...props} rows={brief.scope} today={today} phone={phone}/></Panel>
   :view==='team'?<TeamWeek {...props} rows={open} today={today} phone={phone}/>
   :<Panel wide name="本周" note={units[0].behind?units[0].name+'最慢':'都按计划'} more="看周报" onMore={onWeekly}><Units {...{units,today,phone}} onPick={department=>props.onWho({kind:'department',name:department})}/></Panel>}
 </div>;
}

function Panel({name,note,more,wide,onMore,children}:{name:string;note:string;more:string;wide?:boolean;onMore:()=>void;children:ReactNode}) {
 return <section className={'wo-panel'+(wide?' is-wide':'')} aria-label={name}><h3><span>{name}</span><em>{note}</em><button type="button" aria-label={name+'，'+more} onClick={onMore}>{more}<GoRight size={16}/></button></h3>{children}</section>;
}
/** 黑色是做完的，红色是该做完还没做完的，竖线是今天走到哪。 */
function Bar({done,behind,at}:{done:number;behind:number;at:number}) {
 const black=done?behind?at*done/(done+behind):at:0;
 return <span className="wo-bar" aria-hidden="true"><span><RollingBar width={black}/>{behind>0&&<i className="is-late" style={{width:Math.max(0,at-black)+'%'}}/>}</span>{at>0&&<b style={{left:Math.min(100,at)+'%'}}/>}</span>;
}
function ProjectRow({item,today,currentName,currentUser,place,withOwner,me,onOpen}:{item:ProjectBrief<Work>;today:string;currentName:string;currentUser:CurrentUser;/** 管理层看的，前面写哪个部门 */place:string;withOwner:boolean;me:boolean;onOpen:()=>void}) {
 const {project,done,behind,total,at}=item,starts=daysBetween(today,project.start),left=daysBetween(today,project.end),stuck=stuckOf(item.tasks,today);
 return <button type="button" className="wo-project" onClick={onOpen}>
  <span className="wo-project__name"><strong>{project.name}</strong><small>{done} / {total}</small>
   <em>{joined([behind?<Bad key="behind">差 {behind} 件</Bad>:total>0&&'按计划',starts>0?project.start.slice(5)+' 开始':left<0?<Bad key="late">超 {-left} 天</Bad>:'还有 '+left+' 天'])}</em></span>
  <span className="wo-project__note">{place&&place+'，'}{!stuck?total?'没有卡住的':'还没有任务':stuck.kind==='late'?<>{me?'先做':'卡在'}：{stuck.task.title}，{stuck.task.ownerLeft?<Bad key="nobody">没人负责</Bad>:lateBy(stuck.task,today)}</>
   :stuck.kind==='review'?'卡在：'+stuck.task.title+'，等你验收':'下一件：'+stuck.task.title+'，'+(withOwner?(ownedByMe(stuck.task,currentName,currentUser)?'我':stuck.task.owner)+'，':'')+near(stuck.task.due,today)}</span>
  <Bar done={done} behind={behind} at={starts>0?0:at}/></button>;
}
function TodoRow({work,today,view,me,projectName,people,currentName,currentUser,onOpenTask,onStage,onSchedule,onAssign,onRemind}:Props&{work:Work;today:string;view:'one'|'team'|'all';me:boolean;projectName:string}) {
 const [picking,setPicking]=useState<Element|null>(null);
 const mine=ownedByMe(work,currentName,currentUser),name=mine?'我':work.owner,late=isLate(work,today),review=work.stage==='待验收'&&work.canReview,lost=work.needsOwner||work.ownerLeft,days=daysBetween(today,work.due||today);
 const told=Boolean(work.reminded)&&beijingDay(new Date(work.reminded!.at))===today,tag=work.stage==='待验收'?'':work.returned?'已退回':isUrgent(work)?'紧急':'',said=work.followUp||[...work.subs].reverse().find(sub=>sub.done&&!sub.step)?.title;
 const when=late?<Bad>{lateBy(work,today)}</Bad>:view==='one'?!work.due?'没定日期':near(work.due,today)+(days>1?' ':'')+'到期':days===0&&work.due?<Bad>今天到期</Bad>:near(work.due,today);
 const lead=view==='one'?'':view==='team'?name:work.department??'';
 return <div className="wo-row"><button type="button" onClick={()=>onOpenTask(work)}><b>{work.title}</b>
   <small>{joined(review?[name,'等你验收']:lost?[lead,<Bad key="nobody">没人负责</Bad>,said||(work.ownerLeft&&'原负责人已离职')]:[lead,when,tag,view==='one'?projectName:said||'还没有进展'])}</small></button>
  {review?<button type="button" className="wo-act" onClick={()=>onOpenTask(work)}>去验收</button>
   :lost?work.canAssign!==false&&<PersonMenu people={people} name="指派" label={'指派：'+work.title} onSelect={person=>onAssign(work,person)}/>
   :mine&&(view!=='one'||me)?<>{work.canLog!==false&&<button type="button" className="wo-act" onClick={()=>onOpenTask(work)}>记进展</button>}{mayMove(work,'待验收')&&<button type="button" className="wo-act" onClick={()=>onStage(work,'待验收')}>提交验收</button>}</>
   :<>{late&&mayDrag(work)&&<button type="button" className="wo-act" onClick={event=>setPicking(event.currentTarget)}>改日期</button>}
     {onRemind&&work.canRemind&&<button type="button" className="wo-act" aria-label={(told?'再提醒':'提醒')+work.owner+'：'+work.title} onClick={()=>onRemind(work)}>{told?'已提醒':'提醒'}</button>}</>}
  {picking&&<DayPanel label="改日期" value={work.due} anchor={picking} onPick={date=>onSchedule(work.id,date)} onClose={()=>setPicking(null)}/>}</div>;
}
/** 一个人的本周：哪天有什么，后面是下周还有几件 */
function MyWeek({rows,today,phone,onOpenTask,onCalendar}:Props&{today:string;phone:boolean}) {
 const days=Array.from({length:7},(_,index)=>addDays(today,index)),on=(date:string)=>rows.filter(work=>work.due===date),next=rows.filter(work=>work.stage!=='已完成'&&work.due>days[6]&&work.due<=addDays(today,13)).length;
 const head=(date:string,index:number)=><><b>{Number(date.slice(8))}</b>{index?dayName(date):'今天'}</>;
 return phone?<>{days.map((date,index)=>on(date).length>0&&<div className="wo-day" key={date}><em>{head(date,index)}</em><span>{on(date).map((work,at)=><span key={work.id}>{at>0&&'、'}<button type="button" onClick={()=>onOpenTask(work)}>{work.title}</button></span>)}</span></div>)}
   <button type="button" className="wo-day" onClick={()=>onCalendar(addDays(today,7))}><em>下周</em><span>还有 {next} 件到期</span><small>看日历</small></button></>
  :<div className="wo-days">{days.map((date,index)=><div key={date}><h4 className={index?undefined:'is-now'}>{head(date,index)}</h4>{on(date).slice(0,4).map(work=><button type="button" key={work.id} onClick={()=>onOpenTask(work)}><StageMark stage={work.stage} dot/>{work.title}</button>)}</div>)}
   <button type="button" onClick={()=>onCalendar(addDays(today,7))}><h4>下周</h4><strong>{next} 件</strong><span>到期，看日历</span></button></div>;
}
/** 一组人的本周：每人一行，超期一格，后面七天 */
function TeamWeek({rows,today,phone,faces,who,currentName,currentUser,onOpenTask,onWho,onWeekly}:Props&{today:string;phone:boolean}) {
 const [list,setList]=useState<{rows:Work[];at:Element}|null>(null),days=Array.from({length:7},(_,index)=>addDays(today,index)),last=days[6];
 const people=[...new Set(rows.filter(work=>!work.ownerLeft).map(work=>ownerKey(work,currentUser)))].map(id=>{const own=rows.filter(work=>ownerKey(work,currentUser)===id),face=faces.find(item=>item.id===id);return {id,face:face?.name??own[0].owner,name:id===currentUser.id?'我':face?.name??own[0].owner,own,soon:own.filter(work=>work.due&&work.due<=last).length};})
  .sort((a,b)=>b.soon-a.soon||b.own.length-a.own.length||a.name.localeCompare(b.name,'zh-CN'));
 const cell=(key:string,own:Work[],bad=false)=><div key={key}>{own.length>0&&(phone?<button type="button" className={'wo-count'+(bad?' is-late':own.length>1?' is-two':'')} aria-label={own.map(work=>work.title).join('、')} onClick={event=>{if(own.length>1)setList({rows:own,at:event.currentTarget});else onOpenTask(own[0]);}}>{own.length}</button>
   :<><button type="button" className={bad?'wo-bad':undefined} title={own[0].title} onClick={()=>onOpenTask(own[0])}>{own[0].title}</button>{own.length>1&&<button type="button" className="wo-rest" aria-label={'这一格共 '+own.length+' 件'} onClick={event=>setList({rows:own,at:event.currentTarget})}>+{own.length-1}</button>}</>)}</div>;
 return <Panel wide name="本周" note={people[0]?.soon?(people[0].name==='我'?'你':people[0].name)+'最忙，有 '+people[0].soon+' 件':'没有到期的'} more="看周报" onMore={onWeekly}>
  <div className="wo-team"><div className="wo-team__head"/><div className="wo-team__head">超期</div>{days.map((date,index)=><div key={date} className={'wo-team__head'+(index?'':' is-now')}><b>{Number(date.slice(8))}</b><span>{phone?dayName(date).slice(1):index?dayName(date):'今天'}</span></div>)}
   {people.map(person=><div className="wo-team__row" key={person.id}><button type="button" className="wo-team__name" onClick={()=>onWho({kind:'person',id:person.id,name:person.face||currentName})}><span title={person.name}>{person.name}</span><small>共 {person.own.length} 件</small></button>
    {cell('late',person.own.filter(work=>Boolean(work.due)&&work.due<today),true)}{days.map(date=>cell(date,person.own.filter(work=>work.due===date)))}</div>)}</div>
  {list&&<ListPanel title={list.rows.length+' 件'} rows={list.rows} {...{today,currentName,currentUser}} onOpen={onOpenTask} anchor={()=>list.at} onClose={()=>setList(null)}/>}{who.kind==='all'&&!people.length&&<p className="wo-none">没有在做的任务</p>}</Panel>;
}
/** 管理层的本周：每个部门一行，点了只看这个部门 */
function Units({units,today,phone,onPick}:{units:UnitBrief<Work>[];today:string;phone:boolean;onPick:(name:string)=>void}) {
 const stuck=(unit:UnitBrief<Work>)=>unit.oldest&&<>{unit.oldest.title}，{unit.oldest.ownerLeft?<Bad key="nobody">没人负责</Bad>:lateBy(unit.oldest,today)}</>,behind=(unit:UnitBrief<Work>)=>unit.behind?<Bad>差 {unit.behind} 件</Bad>:'按计划',bar=(unit:UnitBrief<Work>)=><Bar done={unit.done} behind={unit.behind} at={unit.total?(unit.done+unit.behind)/unit.total*100:0}/>;
 return phone?<>{units.map(unit=><button type="button" className="wo-project" key={unit.name} onClick={()=>onPick(unit.name)}><span className="wo-project__name"><strong>{unit.name}</strong><small>{unit.done} / {unit.total}</small><em>{behind(unit)}，本周到期 {unit.week} 件</em></span>
   <span className="wo-project__note">{unit.oldest?<>卡在：{stuck(unit)}</>:'没有卡住的'}</span>{bar(unit)}</button>)}</>
  :<div className="wo-units"><div className="wo-units__row is-head">{['部门','做完 / 全部','比计划','超期','本周到期','卡得最久的',''].map((name,index)=><span key={index}>{name}</span>)}</div>
   {units.map(unit=><button type="button" className="wo-units__row" key={unit.name} onClick={()=>onPick(unit.name)}><span title={unit.name}><i>{unit.name}</i></span><span className="wo-units__bar">{bar(unit)}<small>{unit.done} / {unit.total}</small></span><span>{behind(unit)}</span><span>{unit.late?<Bad>{unit.late} 件</Bad>:'没有'}</span><span>{unit.week} 件</span><span><u>{stuck(unit)??'没有卡住的'}</u></span><span><GoRight size={16}/></span></button>)}</div>;
}
