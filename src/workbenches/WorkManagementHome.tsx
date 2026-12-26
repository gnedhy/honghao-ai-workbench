// 工作台首页的「团队工作」面板。外壳用 AI成果共享首页卡片的类名（airesults.css），数字与概览同一套算法。
import {useCallback,useEffect,useState} from 'react';
import {ArrowRight,CalendarDays,ChartLine,ChevronRight,ListTodo} from 'lucide-react';
import {fetchWorkManagementState} from '../api';
import {WORK_ROLE_LABELS,type CurrentUser,type WorkManagementPage} from '../types';
import {shortDate,teamProgress,weekdayOf,type DueDay,type TeamProgress} from './workManagementProgress';
import {arrival,fromApi,projectFromApi,type Work} from './workManagementShared';
import {TeamTrendChart} from './WorkManagementTrend';
import {TODO_ICONS,TodoNote} from './workManagementTodo';
import './airesults.css';
import './workManagementHome.css';

type State={data:TeamProgress<Work>;empty:boolean};
export function WorkManagementHome({currentUser,onOpen}:{currentUser:CurrentUser;onOpen:(page:WorkManagementPage)=>void}) {
 const [state,setState]=useState<State|null>(null);
 const [failed,setFailed]=useState(false);
 const read=useCallback((signal?:AbortSignal)=>{
  setFailed(false);
  fetchWorkManagementState(signal).then(result=>setState({data:teamProgress(result.tasks.map(fromApi),result.projects.map(projectFromApi)),empty:!result.tasks.length})).catch(()=>{if(!signal?.aborted)setFailed(true);});
 },[]);
 useEffect(()=>{const control=new AbortController();read(control.signal);return()=>control.abort();},[read]);
 const level=currentUser.scope_levels.workmanagement??2;
 return <div className="air-page air-home">
  <article className="air-launch air-launch--rich wb-card" aria-label="团队工作">
   <header className="wb-card__head">
    <div className="wb-card__title">
     <div className="wb-card__eyebrow"><span>AI 项目组</span><span className="wb-dot" aria-hidden="true"/><span>指定人员可用</span><span className={'wb-role'+(level>=3?' wb-role--strong':'')}>{WORK_ROLE_LABELS[level]}</span></div>
     <h2>团队工作</h2>
     <p>排任务、跟项目进度，每周总结由 AI 先写一稿。</p>
    </div>
    <div className="wb-card__actions"><button type="button" className="primary-button wb-enter" onClick={()=>onOpen('overview')}>进入<ArrowRight size={16} strokeWidth={1.75}/></button></div>
   </header>
   {state?<Tiles {...state} onOpen={onOpen}/>:failed?<div className="wmh-failed" role="alert"><span>数据没有读出来</span><button type="button" className="secondary-button" onClick={()=>read()}>重试</button></div>
    :<div className="air-launch__tiles air-launch__tiles--4" role="status" aria-label="正在读取团队工作"><div className="air-tile air-tile--wide wmh-trend is-loading"/><div className="air-tile air-tile--glass is-loading"/><div className="air-tile air-tile--glass is-loading"/></div>}
  </article>
 </div>;
}
function Tiles({data,empty,onOpen}:State&{onOpen:(page:WorkManagementPage)=>void}) {
 const {trend,todo,nextWeek}=data,first=todo[0],Icon=first&&TODO_ICONS[first.kind];
 const calendar=()=>{arrival.calendarDate=nextWeek.monday;onOpen('arrange');};
 const say='团队进展，'+trend.total+' 件完成 '+trend.done+' 件'+(trend.hasDue?'，按计划今天应完成 '+trend.expected+' 件'+(trend.behind?'，还差 '+trend.behind+' 件':''):'');
 return <div className="air-launch__tiles air-launch__tiles--4">
  <button type="button" className="air-tile air-tile--wide wmh-trend" aria-label={empty?'团队进展，还没有任务':say} onClick={()=>onOpen('overview')}>
   {!empty&&<><span className="wmh-curve"><TeamTrendChart trend={trend} backdrop/></span>
    <span className="wmh-dates" aria-hidden="true"><span>{shortDate(trend.days[0].date)}</span><b style={{left:trend.todayIndex/18*100+'%'}}>今天</b><span>{shortDate(trend.days[18].date)}</span></span></>}
   <span className="wmh-lead"><span className="air-tile__label"><ChartLine size={14} strokeWidth={1.75}/>团队进展</span>
    {empty?<><strong>还没有任务</strong><small>新建第一件任务后，这里显示进展</small></>:<><strong><span className="num air-tile__big">{trend.done}</span> / {trend.total} 件完成</strong>
     <small>{trend.hasDue?<>按计划，今天应完成 {trend.expected} 件</>:'任务定了截止日期，这里才有计划'}</small></>}</span>
  </button>
  <div className="air-tile air-tile--glass wmh-todo">
   <button type="button" className="wmh-cover" aria-label={'今天要处理，'+todo.length+' 件，查看全部'} onClick={()=>onOpen('overview')}/>
   <span className="air-tile__label"><ListTodo size={14} strokeWidth={1.75}/>今天要处理</span>
   <strong><span className="num air-tile__big">{todo.length}</span> 件</strong>
   {first?<button type="button" className="air-doc" onClick={()=>{arrival.taskId=first.task.id;onOpen('overview');}}><span className={'air-doc__icon is-'+first.kind}><Icon size={16} strokeWidth={1.75}/></span><span><strong title={first.task.title}>{first.task.title}</strong><small><TodoNote item={first}/></small></span></button>
    :<span className="wmh-none">今天没有要处理的</span>}
   <span className="air-tile__foot" aria-hidden="true">{todo.length?<>查看全部 {todo.length} 件</>:'看概览'}<ChevronRight size={14} strokeWidth={1.75}/></span>
  </div>
  <button type="button" className="air-tile air-tile--glass wmh-week" aria-label={'下周到期，'+nextWeek.count+' 件，看日历'} onClick={calendar}>
   <span className="air-tile__label"><CalendarDays size={14} strokeWidth={1.75}/>下周到期</span>
   <strong><span className="num air-tile__big">{nextWeek.count}</span> 件</strong>
   {nextWeek.count?<WeekBlocks days={nextWeek.days}/>:<span className="wmh-none">下周没有到期的任务</span>}
   <span className="air-tile__foot">看日历<ChevronRight size={14} strokeWidth={1.75}/></span>
  </button>
 </div>;
}
/** 一个方块是一件任务；四件以内按原高，再多按最多的那天等比压矮，超过十件改成一根实心柱。 */
function WeekBlocks({days}:{days:DueDay<Work>[]}) {
 const most=Math.max(...days.map(day=>day.tasks.length)),first=days.find(day=>day.tasks.length)?.date,full=42;
 const height=most>4?(full-(most-1)*2)/most:9;
 return <span className="wmh-blocks" aria-hidden="true">{days.map(({date,tasks})=><span key={date} className={date===first?'is-first':undefined}>
  <span>{tasks.length===0?<i className="is-none"/>:most>10?<i style={{height:Math.max(4,tasks.length/most*full)}}/>:tasks.map(task=><i key={task.id} style={{height}}/>)}</span>
  <small>{'一二三四五六日'[weekdayOf(date)]}</small></span>)}</span>;
}
