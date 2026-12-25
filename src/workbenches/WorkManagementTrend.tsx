// 团队进展曲线：概览里带坐标轴和逐日提示；首页面板里当背景（backdrop），只有线。
// 用原生 SVG 画：图表库的曲线组件压缩后有 90 多 KiB，超出总体积上限。
import {useEffect,useId,useRef,useState,type KeyboardEvent,type PointerEvent} from 'react';
import {shortDate,trendTicks,type TeamTrend} from './workManagementProgress';
import './workManagementTrend.css';

type Dot=[number,number];
const WEEKDAYS=['周一','周二','周三','周四','周五','周六','周日'];
/** 单调平滑曲线（与常见图表库的 monotone 相同）：不会画出比数据更高或更低的弯。 */
function curve(dots:Dot[],start='M') {
 if(!dots.length)return '';
 const steps=dots.slice(1).map(([x,y],index)=>({h:x-dots[index][0],s:(y-dots[index][1])/(x-dots[index][0])}));
 const inner=dots.map((_,index)=>{
  const before=steps[index-1],after=steps[index];
  if(!before||!after)return 0;
  const mean=(before.s*after.h+after.s*before.h)/(before.h+after.h);
  return (Math.sign(before.s)+Math.sign(after.s))*Math.min(Math.abs(before.s),Math.abs(after.s),Math.abs(mean)/2);
 });
 const last=dots.length-1,slope=inner.map((value,index)=>steps.length<2?steps[0]?.s??0:index===0?(3*steps[0].s-inner[1])/2:index===last?(3*steps[last-1].s-inner[last-1])/2:value);
 return start+dots[0].join()+steps.map(({h},index)=>{const [x,y]=dots[index],[toX,toY]=dots[index+1];return 'C'+[x+h/3,y+slope[index]*h/3,toX-h/3,toY-slope[index+1]*h/3,toX,toY].map(value=>Math.round(value*100)/100).join();}).join('');
}
/** 斜线底纹：到期没完成。圆环和进展曲线共用。 */
export function LatePattern({id}:{id:string}) {
 return <pattern id={id} className="wmt-late" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7"/><rect width="2.5" height="7"/></pattern>;
}
export function TeamTrendChart({trend,backdrop=false}:{trend:TeamTrend;backdrop?:boolean}) {
 const id=useId().replace(/[^\w-]/g,''),{days,todayIndex,behind,hasDue}=trend;
 const box=useRef<HTMLDivElement>(null),[{width,height},setSize]=useState({width:0,height:0}),[picked,setPicked]=useState<number|null>(null);
 useEffect(()=>{
  const observer=new ResizeObserver(([entry])=>setSize({width:entry.contentRect.width,height:entry.contentRect.height}));
  observer.observe(box.current!);return()=>observer.disconnect();
 },[]);
 const high=(index:number)=>Math.max(days[index].actual??0,hasDue?days[index].plan:0);
 const top=Math.max(1,...days.map(day=>high(day.index))),ticks=trendTicks(top),ceiling=ticks[ticks.length-1];
 // 首页面板不从 0 起，从第一天稍下方开始；文字在左上角，左半边的线压在下方，不穿过文字。
 const start=Math.min(days[0].actual??0,hasDue?days[0].plan:Infinity),floor=start-Math.max(.4,(top-start)*.12);
 const left=Math.max(...days.slice(0,11).map(day=>high(day.index)));
 const [low,limit]=backdrop?[floor,Math.max(top+(top-floor)*.25,floor+(left-floor)/.3)]:[0,ceiling];
 const area=backdrop?{left:0,right:width,top:0,bottom:height}:{left:28,right:width-12,top:8,bottom:height-34};
 const x=(index:number)=>area.left+(area.right-area.left)*index/18,y=(value:number)=>area.bottom-(area.bottom-area.top)*(value-low)/(limit-low);
 const past=days.slice(0,todayIndex+1),actual=past.map((day):Dot=>[x(day.index),y(day.actual??0)]),plan=past.map((day):Dot=>[x(day.index),y(high(day.index))]);
 const now=actual[todayIndex],due=plan[todayIndex],line=curve(actual),pill=54+String(behind).length*8;
 // 没有落后的日子，计划线和实际线重合，被实际线盖住；只有落后的那一段看得见。
 const short=hasDue&&past.some(day=>day.plan>(day.actual??0));
 const day=picked===null?undefined:days[picked];
 const say=(index:number)=>{const item=days[index],gap=item.actual===null?0:item.plan-item.actual;
  return shortDate(item.date)+' '+WEEKDAYS[index%7]+(item.actual===null?'':'，实际完成 '+item.actual+' 件')+'，按计划应完成 '+item.plan+' 件'+(gap>0?'，还差 '+gap+' 件':'');};
 const keys=(event:KeyboardEvent)=>{
  const from=picked??todayIndex,to={ArrowLeft:from-1,ArrowRight:from+1,Home:0,End:18}[event.key];
  if(event.key==='Escape')setPicked(null);
  if(to===undefined)return;
  event.preventDefault();setPicked(Math.min(18,Math.max(0,to)));
 };
 const point=(event:PointerEvent)=>{const at=(event.clientX-event.currentTarget.getBoundingClientRect().left-area.left)/(area.right-area.left)*18;setPicked(Math.min(18,Math.max(0,Math.round(at))));};
 const reading=backdrop?{'aria-hidden':true}:{role:'slider',tabIndex:0,'aria-label':'团队进展，左右方向键逐日查看','aria-valuemin':0,'aria-valuemax':18,'aria-valuenow':picked??todayIndex,'aria-valuetext':say(picked??todayIndex),
  onKeyDown:keys,onFocus:()=>setPicked(current=>current??todayIndex),onBlur:()=>setPicked(null),onPointerMove:point,onPointerDown:point,onPointerLeave:()=>setPicked(null)};
 return <div ref={box} className={'wmt'+(backdrop?' is-backdrop':'')} {...reading}>
  {width>0&&<svg width={width} height={height} aria-hidden="true">
   <defs><LatePattern id={id+'late'}/><linearGradient id={id+'fill'} className="wmt-fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>
   {!backdrop&&<>
    {[5,12].map(from=><g key={from}><rect className="wmt-weekend" x={x(from-.5)} y={area.top} width={x(2)-x(0)} height={area.bottom-area.top}/><text className="wmt-faint" x={x(from+.5)} y={area.top+15} textAnchor="middle">周末</text></g>)}
    {ticks.map(value=><g key={value}><line className="wmt-grid" x1={area.left} x2={area.right} y1={y(value)} y2={y(value)}/><text x={area.left-8} y={y(value)} dy=".35em" textAnchor="end">{value}</text></g>)}
    {days.filter(item=>item.index!==todayIndex&&(item.index===18||item.index%7===0&&Math.abs(item.index-todayIndex)>1)).map(({index,date})=><text key={index} x={x(index)} y={area.bottom+20} textAnchor={index===0?'start':index===18?'end':'middle'}>{shortDate(date)}</text>)}
    <g className="wmt-today" transform={'translate('+x(todayIndex)+' '+(area.bottom+5)+')'}><rect x="-20" width="40" height="22" rx="6"/><text y="15" textAnchor="middle">今天</text></g></>}
   <line className="wmt-now" x1={x(todayIndex)} x2={x(todayIndex)} y1={backdrop?Math.min(now[1],due[1]):area.top} y2={area.bottom}/>
   {hasDue&&<path className="wmt-rest" d={curve(days.slice(todayIndex).map((item):Dot=>[x(item.index),y(item.plan)]))}/>}
   <g className="wmt-lines">
    <path d={line+'L'+now[0]+','+area.bottom+'L'+area.left+','+area.bottom+'Z'} fill={'url(#'+id+'fill)'}/>
    {short&&<><path d={curve(plan)+curve([...actual].reverse(),'L')+'Z'} fill={'url(#'+id+'late)'}/><path className="wmt-plan" d={curve(plan)}/></>}
    <path className="wmt-actual" d={line}/>
   </g>
   {!backdrop&&past.filter(item=>item.finished>0&&item.index!==todayIndex).map(item=><circle key={item.index} className="wmt-dot" cx={x(item.index)} cy={actual[item.index][1]} r="4"/>)}
   {backdrop&&<circle className="wmt-halo" cx={now[0]} cy={now[1]} r="11"/>}
   <circle className={'wmt-dot is-today'} cx={now[0]} cy={now[1]} r="6"/>
   {behind>0&&<><circle className="wmt-due" cx={due[0]} cy={due[1]} r="4.5"/>
    <g className="wmt-pill" transform={'translate('+(now[0]+12)+' '+(now[1]+due[1])/2+')'}><rect y="-13" width={pill} height="26" rx="13"/><text x={pill/2} dy=".35em" textAnchor="middle">还差 {behind} 件</text></g></>}
   {day&&<line className="wmt-cursor" x1={x(day.index)} x2={x(day.index)} y1={area.top} y2={area.bottom}/>}
  </svg>}
  {day&&<div className="wmt-tip" style={day.index>9?{right:width-x(day.index)+12}:{left:x(day.index)+12}}><strong>{shortDate(day.date)} {WEEKDAYS[day.index%7]}</strong>
   {day.actual!==null&&<span>实际完成 <b>{day.actual}</b> 件</span>}<span>按计划应完成 <b>{day.plan}</b> 件</span>{day.actual!==null&&day.plan>day.actual&&<span className="is-short">还差 <b>{day.plan-day.actual}</b> 件</span>}</div>}
 </div>;
}
