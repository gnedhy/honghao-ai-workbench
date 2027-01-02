import {useState} from 'react';
import {shortDay} from './workManagementShared';
import {addDays,mondayOf,type TeamTrend} from './workManagementProgress';

/** 上周一到下周五：该做完的（虚线）和做完的（实线），中间红的是差的。鼠标停在哪天，或用左右方向键选到哪天，就写那天的数。 */
export function ProgressCurve({trend,week,height}:{trend:TeamTrend;/** 正在看的那一周，底色浅一点 */week:string;height:number}) {
 const w=304,h=height,{days,todayIndex:now}=trend,[at,setAt]=useState<{index:number;left:number}|null>(null);
 const base=Math.min(days[0].plan,days[0].actual??0),top=Math.max(1,...days.map(day=>Math.max(day.plan,day.actual??0)-base)),X=(i:number)=>4+(w-8)*i/18,Y=(v:number)=>h-26-(h-40)*(v-base)/top;
 const line=(points:number[])=>points.map((value,index)=>(index?'L':'M')+X(index).toFixed(1)+' '+Y(value).toFixed(1)).join(''),plan=days.map(day=>day.plan),actual=days.slice(0,now+1).map(day=>day.actual??0);
 const gap='M'+actual.map((_,i)=>X(i)+' '+Y(Math.max(plan[i],actual[i]))).join('L')+'L'+actual.map((value,i)=>X(i)+' '+Y(value)).reverse().join('L')+'Z';
 const from=[mondayOf(days[now].date),days[0].date].includes(week)?days.findIndex(day=>day.date===week):-1;
 const words=(i:number)=>`${shortDay(days[i].date)}　该做完 ${days[i].plan}${days[i].actual===null?'':`，做完 ${days[i].actual}`}`,show=(node:Element,index:number)=>setAt({index,left:X(index)*node.getBoundingClientRect().width/w});
 return <div className="wk-curve"><svg viewBox={`0 0 ${w} ${h}`} height={h} role="slider" tabIndex={0} aria-label={`到今天该做完 ${trend.expected} 件，做完 ${trend.done} 件。左右方向键逐日看`} aria-valuemin={0} aria-valuemax={18} aria-valuenow={at?.index??now} aria-valuetext={words(at?.index??now)} onPointerLeave={()=>setAt(null)} onBlur={()=>setAt(null)}
   onKeyDown={event=>{const from=at?.index??now,to={ArrowLeft:from-1,ArrowRight:from+1,Home:0,End:18}[event.key];if(event.key==='Escape'&&at){event.stopPropagation();setAt(null);}if(to===undefined)return;event.preventDefault();show(event.currentTarget,Math.max(0,Math.min(18,to)));}}
   onPointerMove={event=>{const box=event.currentTarget.getBoundingClientRect(),index=Math.max(0,Math.min(18,Math.round(((event.clientX-box.left)/box.width*w-4)/(w-8)*18)));show(event.currentTarget,index);}}>
   {from>=0&&<rect className="wk-curve__week" x={from?X(from):0} y="0" width={X(4)+(from?-4:4)} height={h-24} rx="8"/>}<path className="wk-curve__base" d={`M4 ${h-24}H${w-4}`}/><path className="wk-curve__gap" d={gap}/><path className="wk-curve__plan" d={line(plan)}/>
   <path className="wk-curve__now" d={`M${X(now)} 4V${h-24}`}/><path className="wk-curve__done" d={line(actual)}/><circle cx={X(now)} cy={Y(actual[now])} r="4.5"/>{at&&<path className="wk-curve__at" d={`M${X(at.index)} 4V${h-24}`}/>}
   <text x="4" y={h-6}>{shortDay(days[0].date)}</text><text x={X(now)} y={h-6} textAnchor="middle" data-now="">今天</text><text x={w-4} y={h-6} textAnchor="end">{shortDay(addDays(days[0].date,18))}</text></svg>
  {at&&<span className="wk-curve__tip" style={{left:at.left,translate:at.index>9?'calc(-100% - 8px)':'8px'}}>{words(at.index)}</span>}</div>;
}
