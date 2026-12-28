// 选日期：起止日期共用一个日历，节点只选一天。不用浏览器自带的日期框。
import {useState,type ReactNode} from 'react';
import {ChevronLeft,ChevronRight,X} from 'lucide-react';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {beijingDay,weekdayOf,addDays} from './workManagementProgress';
import {dayText} from './workManagementShared';
import './workManagementTask.css';

function Calendar({start='',end='',focus,onPick}:{start?:string;end?:string;focus:string;onPick:(date:string)=>void}) {
 const today=beijingDay(new Date());
 const [month,setMonth]=useState((focus||today).slice(0,7));
 const first=month+'-01',next=addDays(first,31).slice(0,7),turn=(to:string)=>setMonth(to.slice(0,7));
 const days=Array.from({length:31},(_,index)=>addDays(first,index)).filter(date=>date.slice(0,7)===month);
 return <>
  <div className="wm-cal-month"><button type="button" className="icon-button" aria-label="上个月" onClick={()=>turn(addDays(first,-1))}><ChevronLeft size={16} strokeWidth={1.75}/></button>
   <strong>{Number(month.slice(0,4))}年{Number(month.slice(5))}月</strong><button type="button" className="icon-button" aria-label="下个月" onClick={()=>turn(next)}><ChevronRight size={16} strokeWidth={1.75}/></button></div>
  <div className="wm-cal-days">{[...'一二三四五六日'].map(name=><small key={name}>{name}</small>)}
   {days.map((date,index)=><button type="button" key={date} data-day={date} style={index?undefined:{gridColumnStart:weekdayOf(date)+1}} aria-label={dayText(date)} aria-current={date===today?'date':undefined} aria-pressed={date===start||date===end}
    className={start&&end&&start<end&&date>=start&&date<=end?date===start?'is-start':date===end?'is-end':'is-mid':undefined} onClick={()=>onPick(date)}><span>{Number(date.slice(8))}</span></button>)}</div>
 </>;
}
/** 起止日期：一个格子、一个日历，打开先选截止，点「开始」再选开始。 */
export function DatesMenu({start='',due,disabled,display,onChange}:{start?:string;due:string;disabled?:boolean;display:ReactNode;onChange:(start:string,due:string)=>void}) {
 const [side,setSide]=useState<'start'|'due'>('due'),[opened,setOpened]=useState(0);
 function pick(date:string) {
  // 开始晚于截止时，后选的算数，另一头清空。
  if(side==='due')onChange(start&&start>date?'':start,date);
  else {onChange(date,due&&due<date?'':due);if(!due||due<date)setSide('due');}
 }
 const box=(name:'start'|'due',label:string,value:string)=><span className={side===name?'is-on':undefined}>
  <button type="button" aria-pressed={side===name} aria-label={label+'日期'} onClick={()=>setSide(name)}>{label}<b>{value&&dayText(value)}</b></button>
  {value&&<button type="button" aria-label={'清除'+label+'日期'} onClick={()=>{setSide(name);onChange(name==='start'?'':start,name==='due'?'':due);}}><X size={14} strokeWidth={1.75}/></button>}</span>;
 return <WorkbenchOptionMenu label="起止日期" value="" options={[]} onSelect={()=>{}} onOpen={()=>{setSide('due');setOpened(count=>count+1);}} side="right" keepOpenOnContentChange className="wm-dates" disabled={disabled} display={display}>
  <div className="wm-cal"><div className="wm-cal-ends">{box('start','开始',start)}{box('due','截止',due)}</div><Calendar key={opened} start={start||due} end={due||start} focus={due||start} onPick={pick}/></div>
 </WorkbenchOptionMenu>;
}
export function DayMenu({value,label,display,onChange}:{value:string;label:string;display:ReactNode;onChange:(date:string)=>void}) {
 const [opened,setOpened]=useState(0);
 return <WorkbenchOptionMenu label={label} value="" options={[]} onSelect={()=>{}} onOpen={()=>setOpened(count=>count+1)} side="right" keepOpenOnContentChange className="wm-dates wm-day-pick" display={display}>
  <div className="wm-cal" onClick={event=>{if((event.target as Element).closest('[data-day]')){const menu=event.currentTarget.closest('details');if(menu)menu.open=false;}}}><Calendar key={opened} start={value} end={value} focus={value} onPick={onChange}/></div>
 </WorkbenchOptionMenu>;
}
