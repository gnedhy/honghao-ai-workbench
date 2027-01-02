// 选日期：起止日期共用一个日历，节点只选一天。不用浏览器自带的日期框。
import {useState,type ReactNode} from 'react';
import {ChevronLeft,ChevronRight} from '../icons';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {beijingDay,weekdayOf,addDays} from './workManagementProgress';
import {dayText} from './workManagementShared';
import './workManagementTask.css';

export function Calendar({start='',end='',focus,onPick}:{start?:string;end?:string;focus:string;onPick:(date:string)=>void}) {
 const today=beijingDay(new Date());
 const [month,setMonth]=useState((focus||today).slice(0,7));
 const first=month+'-01',next=addDays(first,31).slice(0,7),turn=(to:string)=>setMonth(to.slice(0,7));
 const days=Array.from({length:31},(_,index)=>addDays(first,index)).filter(date=>date.slice(0,7)===month);
 return <>
  <div className="wm-cal-month"><strong>{Number(month.slice(0,4))}年{Number(month.slice(5))}月</strong><button type="button" className="icon-button" aria-label="上个月" onClick={()=>turn(addDays(first,-1))}><ChevronLeft size={18}/></button>
   <button type="button" className="icon-button" aria-label="下个月" onClick={()=>turn(next)}><ChevronRight size={18}/></button></div>
  <div className="wm-cal-days">{[...'一二三四五六日'].map(name=><small key={name}>{name}</small>)}
   {days.map((date,index)=><button type="button" key={date} data-day={date} data-weekend={weekdayOf(date)>4||undefined} style={index?undefined:{gridColumnStart:weekdayOf(date)+1}} aria-label={dayText(date)} aria-current={date===today?'date':undefined} aria-pressed={date===start||date===end}
    className={start&&end&&start<end&&date>=start&&date<=end?date===start?'is-start':date===end?'is-end':'is-mid':undefined} onClick={()=>onPick(date)}><span>{Number(date.slice(8))}</span></button>)}</div>
 </>;
}

/** 卡片上的日期：先给几个常用的，要别的日子再翻日历。 */
export function QuickDay({value,label,display,none='随时',disabled,onChange}:{value:string;label:string;display:ReactNode;/** 不要日期那一行怎么说 */none?:string;disabled?:boolean;onChange:(date:string)=>void}) {
 const [more,setMore]=useState(false),today=beijingDay(new Date()),friday=addDays(today,(4-weekdayOf(today)+7)%7);
 const near=[[today,'今天'],[addDays(today,1),'明天'],...(friday>addDays(today,1)?[[friday,'本周五']]:[]),['none',none]];
 return <WorkbenchOptionMenu label={label} value={value||'none'} disabled={disabled} options={near.map(([day,name])=>({value:day,label:name}))} onSelect={day=>onChange(day==='none'?'':day)} onOpen={()=>setMore(false)} keepOpenOnContentChange className={more?'wm-dates quick-day':'quick-day'} display={display}
  footer={more?undefined:<button type="button" data-option="more" onClick={()=>setMore(true)}>选别的日期</button>}>
  {more?<div className="wm-cal" onClick={event=>{if((event.target as Element).closest('[data-day]')){const menu=event.currentTarget.closest('details');if(menu)menu.open=false;}}}><Calendar start={value} end={value} focus={value} onPick={onChange}/></div>:undefined}
 </WorkbenchOptionMenu>;
}
export function DayMenu({value,label,display,onChange}:{value:string;label:string;display:ReactNode;onChange:(date:string)=>void}) {
 const [opened,setOpened]=useState(0);
 return <WorkbenchOptionMenu label={label} value="" options={[]} onSelect={()=>{}} onOpen={()=>setOpened(count=>count+1)} keepOpenOnContentChange className="wm-dates wm-day-pick" display={display}>
  <div className="wm-cal" onClick={event=>{if((event.target as Element).closest('[data-day]')){const menu=event.currentTarget.closest('details');if(menu)menu.open=false;}}}><Calendar key={opened} start={value} end={value} focus={value} onPick={onChange}/></div>
 </WorkbenchOptionMenu>;
}
