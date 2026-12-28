// 团队工作的「概览」：团队进展、今天要处理、项目进度、下周到期。数字都来自 workManagementProgress.ts。
import {useId,useMemo,useState} from 'react';
import {CalendarDays,ChevronRight,FolderKanban,ListTodo} from 'lucide-react';
import {DashboardPanel,EmptyState,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {UserAvatar} from '../components/UserAvatar';
import type {CurrentUser} from '../types';
import {beijingDay,shortDate,teamProgress,weekdayOf,type Project,type ProjectRing} from './workManagementProgress';
import {OwnerAvatar,ownedByMe,StageMark,type Work} from './workManagementShared';
import {TODO_ICONS,TodoNote} from './workManagementTodo';
import {OverviewEmpty} from './WorkManagementEmpty';
import {LatePattern,TeamTrendChart} from './WorkManagementTrend';

type Props={rows:Work[];projects:Project[];currentName:string;currentUser?:CurrentUser;loaded:boolean;error:string;onRetry:()=>void;
 onOpenTask:(task:Work)=>void;onRemind?:(task:Work)=>void;onArrange:()=>void;onCalendar:(date:string)=>void;onProjects:(projectId?:string)=>void};
export function WorkManagementOverview({rows,projects,currentName,currentUser,loaded,error,onRetry,onOpenTask,onRemind,onArrange,onCalendar,onProjects}:Props) {
 const data=useMemo(()=>teamProgress(rows,projects),[rows,projects]);
 const [picked,setPicked]=useState('');
 if(!loaded)return error?<PageState error className="wm-state" onRetry={onRetry}><p>{error}</p></PageState>:<WorkbenchLoading local title="正在读取团队工作"/>;
 if(!rows.length)return <OverviewEmpty/>;
 const {trend,todo,rings,nextWeek}=data;
 const avatar=(task:Work)=>!ownedByMe(task,currentName,currentUser)&&<OwnerAvatar work={task} currentName={currentName} currentUser={currentUser}/>;
 const today=beijingDay(new Date()),reminded=(task:Work)=>Boolean(task.reminded)&&beijingDay(new Date(task.reminded!.at))===today;
 const day=nextWeek.days.find(item=>item.date===picked)??nextWeek.days.find(item=>item.tasks.length>0);
 const most=Math.max(1,...nextWeek.days.map(item=>item.tasks.length));
 return <div className="wmo-page">
  {error&&<PageState error className="wmo-stale" onRetry={onRetry}><span>没有刷新成功，下面是上次读到的内容。</span></PageState>}
  <div className="wmo">
  <DashboardPanel className="wmo-panel wmo-trend" aria-labelledby="wmo-trend">
   <header><h2 id="wmo-trend">团队进展</h2><span className="wmo-legend"><span><i className="is-actual"/>实际完成</span><span><i className="is-plan"/>按计划应完成</span></span></header>
   <p className="wmo-big"><strong>{trend.done}</strong> / {trend.total} 件完成</p>
   <p className="wmo-note">{trend.hasDue?<>按计划，今天下班前应完成 {trend.expected} 件</>:'还没有任务定了截止日期'}</p>
   {trend.hasDue?<div className="wmo-chart"><TeamTrendChart trend={trend}/></div>
    :<EmptyState compact icon={CalendarDays} title="任务定了截止日期，这里才有曲线"/>}
   {trend.undated>0&&<p className="wmo-foot">{trend.undated} 件旧任务没有完成时间，按起点计算</p>}
  </DashboardPanel>
  <DashboardPanel className="wmo-panel wmo-todo" aria-labelledby="wmo-todo">
   <header><h2 id="wmo-todo">今天要处理</h2><span className="wmo-count">{todo.length} 件</span></header>
   {todo.length?<ul className="wmo-list">{todo.slice(0,4).map(item=>{const Icon=TODO_ICONS[item.kind];return <li key={item.task.id}><button type="button" onClick={()=>onOpenTask(item.task)}>
     <span className={'wmo-mark is-'+item.kind} aria-hidden="true"><Icon size={18} strokeWidth={1.75}/></span>
     <span className="wmo-text"><strong title={item.task.title}>{item.task.title}</strong><small><TodoNote item={item} owner={!ownedByMe(item.task,currentName,currentUser)}/></small></span></button>
     {onRemind&&item.task.canRemind&&<button type="button" className={'secondary-button wmo-remind'+(reminded(item.task)?' is-sent':'')} aria-label={(reminded(item.task)?'再提醒':'提醒')+item.task.owner+'：'+item.task.title} onClick={()=>onRemind(item.task)}>{reminded(item.task)?'已提醒':'提醒'}</button>}</li>;})}</ul>
    :<EmptyState compact icon={ListTodo} title="今天没有要处理的"/>}
   {todo.length>4&&<button type="button" className="wmo-link wmo-all" onClick={onArrange}>查看全部 {todo.length} 件<ChevronRight size={14} strokeWidth={1.75}/></button>}
  </DashboardPanel>
  <DashboardPanel className="wmo-panel wmo-projects" aria-labelledby="wmo-projects">
   <header><h2 id="wmo-projects">项目进度</h2><span className="wmo-legend"><span><i className="is-done"/>已完成</span><span><i className="is-late"/>到期没完成</span><span><i className="is-later"/>还没到期</span></span>
    <button type="button" className="wmo-link" onClick={()=>onProjects()}>看全部<ChevronRight size={14} strokeWidth={1.75}/></button></header>
   {rings.length?<div className="wmo-rings">{rings.slice(0,3).map(ring=><RingCard key={ring.project.id} ring={ring} onOpen={()=>onProjects(ring.project.id)}/>)}</div>
    :<EmptyState compact icon={FolderKanban} title="还没有项目"/>}
  </DashboardPanel>
  <DashboardPanel className="wmo-panel wmo-week" aria-labelledby="wmo-week">
   <header><h2 id="wmo-week">下周到期</h2><span className="wmo-count">{nextWeek.count} 件</span><button type="button" className="wmo-link" onClick={()=>onCalendar(nextWeek.monday)}>看日历<ChevronRight size={14} strokeWidth={1.75}/></button></header>
   {day?<><div className="wmo-bars">{nextWeek.days.map(item=>{const count=item.tasks.length,name='周'+'一二三四五六日'[weekdayOf(item.date)];return <button type="button" key={item.date} aria-pressed={item.date===day.date}
     aria-label={name+'，'+Number(item.date.slice(5,7))+' 月 '+Number(item.date.slice(8))+' 日，'+count+' 件'} onClick={()=>setPicked(item.date)}>
     <span className="wmo-bar">{count>0&&<b>{count}</b>}<i style={{height:count?Math.max(12,count/most*100)+'%':undefined}}/></span><strong>{name}</strong><small>{shortDate(item.date)}</small></button>;})}</div>
    <div className="wmo-day">{day.tasks.length?<>{day.tasks.slice(0,4).map(task=><button type="button" key={task.id} onClick={()=>onOpenTask(task)}><StageMark stage={task.stage} size={14}/><span title={task.title}>{task.title}</span>{avatar(task)}</button>)}
     {day.tasks.length>4&&<small>还有 {day.tasks.length-4} 件</small>}</>:<small>这天没有到期的任务</small>}</div></>
    :<EmptyState compact icon={CalendarDays} title="下周没有到期的任务"/>}
  </DashboardPanel>
 </div></div>;
}
const RADIUS=84.5,ROUND=2*Math.PI*RADIUS;
/** 一段就是一件任务：先已完成，再到期没完成，最后还没到期；超过 24 件改成三段连续的弧。 */
function RingCard({ring,onOpen}:{ring:ProjectRing<Work>;onOpen:()=>void}) {
 const id=useId().replace(/[^\w-]/g,''),{project,done,late,later,total,daysLeft}=ring;
 const kinds=[['done',done],['late',late],['later',later]] as const;
 const parts=(total>24?kinds.filter(([,count])=>count>0).map(([kind,count])=>({kind,size:count})):kinds.flatMap(([kind,count])=>Array.from({length:count},()=>({kind,size:1}))));
 const gap=parts.length>1?3:0;
 let from=0;
 const summary='已完成 '+done+' 件，到期没完成 '+late+' 件，还没到期 '+later+' 件';
 const content=<>
  <span className="wmo-ring-head"><UserAvatar className="wm-avatar" user={{id:project.ownerUserId||project.id,display_name:project.owner||project.name,avatar_id:project.ownerAvatarId}}/><strong title={project.name}>{project.name}</strong>
   {total>0&&<span className={'wmo-pill'+(late?' is-late':'')}>{late?'差 '+late+' 件':'按计划'}</span>}</span>
  <span className="wmo-ring" role="img" aria-label={summary} data-tooltip={summary}><svg viewBox="0 0 190 190" aria-hidden="true"><defs><LatePattern id={id}/></defs><g transform="rotate(-90 95 95)" fill="none" strokeWidth="21">
   {total===0&&<circle className="is-later" cx="95" cy="95" r={RADIUS}/>}
   {parts.map((part,index)=>{const length=part.size/total*ROUND,offset=from;from+=length;return <circle key={index} className={'is-'+part.kind} cx="95" cy="95" r={RADIUS} stroke={part.kind==='late'?'url(#'+id+')':undefined} strokeDasharray={Math.max(1,length-gap)+' '+ROUND} strokeDashoffset={-offset-gap/2}/>;})}
  </g></svg><span><strong>{done}</strong><small>{total?'完成，共 '+total+' 件':'还没有任务'}</small></span></span>
  <span className="wmo-ring-foot"><strong>{daysLeft<0?'已超 '+-daysLeft+' 天':daysLeft===0?'今天结束':'还有 '+daysLeft+' 天'}</strong><small>{shortDate(project.end)} 结束</small></span>
 </>;
 return <button type="button" className="wmo-ring-card" onClick={onOpen}>{content}</button>;
}
