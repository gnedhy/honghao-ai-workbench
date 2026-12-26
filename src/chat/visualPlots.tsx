import {useState,type CSSProperties,type PointerEvent,type ReactNode} from 'react';
import {TriangleAlert} from 'lucide-react';
import {array,Chip,clamp,Fit,format,known,loose,records,scale,short,text,Track,wide,type Tone} from './visualParts';
import {clock,date,DAY,HOUR,lasting,monday,period,readTime,stamp} from './visualTime';

// 第二批图形：热力图、控制图、漏斗、排期、时间轴、前后对比、步骤说明。约定同 visualParts
type Fields=Record<string,unknown>;
const place=(from:number,to?:number)=>({left:`${clamp(from)}%`,...(to!==undefined&&{width:`${clamp(to)-clamp(from)}%`})} as CSSProperties);

// 热力图：颜色越深数值越大，数字直接写在格子里
export const readHeat=(props:Fields)=>({columns:array(props.columns).map(text),rows:records(props.rows).map(row=>({name:text(row.name),values:array(row.values).map(loose)})).filter(row=>row.name)});
// 每日数量排成日历：一行一周，星期几由页面按日期算
export function readDays(value:unknown):ReturnType<typeof readHeat> {
  const days=new Map(records(value).flatMap(item=>{const time=readTime(item.date),count=loose(item.value);return time&&count!==null?[[Math.floor(time.at/DAY)*DAY,count] as const]:[];}));
  const weeks=[...new Set([...days.keys()].map(monday))].sort((a,b)=>a-b),rows=weeks.length?Array.from({length:Math.min(60,(weeks[weeks.length-1]-weeks[0])/(7*DAY)+1)},(_,index)=>weeks[0]+index*7*DAY):[];
  return {columns:['周一','周二','周三','周四','周五','周六','周日'],rows:rows.map(start=>({name:`${date(start)} 起`,values:Array.from({length:7},(_,index)=>days.get(start+index*DAY)??null)}))};
}
export function Heat({data,unit}:{data:ReturnType<typeof readHeat>;unit?:string}) {
  const {columns,rows}=data,values=rows.flatMap(row=>row.values).filter(value=>value!==null),low=Math.min(...values),span=Math.max(...values)-low||1;
  if(!values.length||!columns.length)return null;
  return <div className="vz-panel vz-heat"><div className="vz-heat__scroll"><table style={{'--vz-count':columns.length} as CSSProperties}><thead><tr><th/>{columns.map((name,index)=><th key={index} scope="col">{name}</th>)}</tr></thead>
    <tbody>{rows.map((row,index)=><tr key={index}><th scope="row">{row.name}</th>{columns.map((_,at)=>{const value=row.values[at]??null;return <td key={at} data-empty={value===null||undefined} style={value===null?undefined:{'--vz-heat':(.07+(value-low)/span*.55).toFixed(3)} as CSSProperties}>{value===null?'':short(value)}</td>;})}</tr>)}</tbody></table></div>
    <p className="vz-heat__key" aria-hidden="true">{format(low)}<i/>{format(low+(values.length>1?span:0))}{unit&&` ${unit}`}</p></div>;
}

// 控制图：上下限、目标和中心画成横线，超出上下限的点标红
export const readControl=(props:Fields)=>{
  const more=records([props.limits])[0]??{},labels=array(props.labels).map(text),values=array(props.values).map(loose).slice(0,labels.length||undefined);
  const upper=loose(more.upper),lower=loose(more.lower);
  return {labels,values,upper,lower,center:loose(more.center),target:loose(more.target),name:text(more.targetName)||'目标',high:array(more.max).map(loose),low:array(more.min).map(loose),
    out:values.flatMap((value,index)=>value!==null&&((upper!==null&&value>upper)||(lower!==null&&value<lower))?[index]:[])};
};
const PLOT=224,HEAD=16,BASE=24;
export function Control({data}:{data:ReturnType<typeof readControl>}) {
  const [at,setAt]=useState<number|null>(null),{labels,values,out}=data,count=values.length;
  const found=values.filter(value=>value!==null);
  if(!found.length||count<2)return null;
  const marks=([['上限',data.upper,'limit'],[data.name,data.target,'target'],['中心',data.center,'center'],['下限',data.lower,'limit']] as [string,number|null,string][]).flatMap(([name,value,kind])=>value===null?[]:[{name,value,kind}]);
  const band=values.flatMap((_,index)=>{const top=data.high[index]??null,bottom=data.low[index]??null;return top===null||bottom===null?[]:[{index,top,bottom}];});
  const all=[...found,...marks.map(mark=>mark.value),...band.flatMap(item=>[item.top,item.bottom])],low=Math.min(...all),high=Math.max(...all);
  const ticks=scale(low>=0&&low/high<.4?0:low,high),floor=ticks[0],top=ticks[ticks.length-1],active=at!==null&&at<count?at:null;
  const left=Math.max(...ticks.map(tick=>wide(short(tick))))+10,right=Math.max(14,...marks.map(mark=>wide(`${mark.name} ${format(mark.value)}`)+10));
  return <Fit height={PLOT} className="vz-control" label={[...marks.map(mark=>`${mark.name} ${format(mark.value)}`),...values.map((value,index)=>`${labels[index]??index+1} ${format(value)}${out.includes(index)?'（超限）':''}`)].join('；')}
    legend={(out.length>0||band.length>1)&&<div className="vz-legend">{out.length>0&&<span data-kind="out"><i/>超出上下限 {out.length} 个</span>}{band.length>1&&<span data-kind="band"><i/>最低到最高</span>}</div>}>{width=>{
    const gap=(width-left-right)/(count-1),x=(index:number)=>left+index*gap,y=(value:number)=>HEAD+(top-value)/(top-floor||1)*(PLOT-HEAD-BASE);
    const every=Math.max(1,Math.ceil((Math.max(...labels.map(wide),0)+10)/gap));
    // 横线名称写在右侧，挨得太近时往下错开
    const names=marks.map(mark=>({...mark,y:y(mark.value)})).sort((a,b)=>a.y-b.y);names.forEach((mark,index)=>{if(index)mark.y=Math.max(mark.y,names[index-1].y+15);});
    const runs:number[][]=[];values.forEach((value,index)=>{if(value===null)return;const run=runs[runs.length-1];if(run&&run[run.length-1]===index-1)run.push(index);else runs.push([index]);});
    const point=(event:PointerEvent<SVGSVGElement>)=>setAt(Math.min(count-1,Math.max(0,Math.round((event.clientX-event.currentTarget.getBoundingClientRect().left-left)/gap))));
    return <><svg width={width} height={PLOT} aria-hidden="true" onPointerMove={point} onPointerDown={point} onPointerLeave={()=>setAt(null)}>
      {ticks.map(tick=><g key={tick}><line className="vz-grid" x1={left} x2={width-right} y1={y(tick)} y2={y(tick)}/><text x={left-8} y={y(tick)+4} textAnchor="end">{short(tick)}</text></g>)}
      {band.length>1&&<polygon className="vz-band" points={[...band.map(item=>`${x(item.index)},${y(item.top)}`),...[...band].reverse().map(item=>`${x(item.index)},${y(item.bottom)}`)].join(' ')}/>}
      {marks.map(mark=><line key={mark.name} className="vz-limit" data-kind={mark.kind} x1={left} x2={width-right} y1={y(mark.value)} y2={y(mark.value)}/>)}
      {names.map(mark=><text key={mark.name} x={width-right+8} y={mark.y+4}>{mark.name} {format(mark.value)}</text>)}
      {active!==null&&<line className="vz-cursor" x1={x(active)} x2={x(active)} y1={HEAD} y2={PLOT-BASE}/>}
      {runs.map((run,index)=><polyline key={index} points={run.map(item=>`${x(item)},${y(values[item]!)}`).join(' ')}/>)}
      {values.map((value,index)=>value!==null&&(count<=40||out.includes(index)||index===active)&&<circle key={index} data-out={out.includes(index)||undefined} cx={x(index)} cy={y(value)} r={out.includes(index)||index===active?5:3.5}/>)}
      {/* 相邻的超限点只写一个数，免得叠在一起 */}
      {out.filter((index,order)=>!order||(index-out[order-1])*gap>34).map(index=><text className="vz-strong" key={index} x={x(index)} y={data.lower!==null&&values[index]!<data.lower?y(values[index]!)+18:y(values[index]!)-9} textAnchor="middle">{format(values[index])}</text>)}
      {labels.map((label,index)=>index<count&&(count-1-index)%every===0&&<text key={index} x={x(index)} y={PLOT-4} textAnchor="middle">{label}</text>)}
    </svg>{active!==null&&<div className="vz-tip" data-side={x(active)>width/2?'left':undefined} style={{left:x(active)}}><span>{labels[active]}</span><div><b>{format(values[active])}</b></div></div>}</>;
  }}</Fit>;
}

// 漏斗：右侧是从上一步走到这一步的比例。后一步比前一步多，说明不是同一批数据逐步减少，就不写比例
export const readFunnel=(items:unknown)=>{
  const rows=records(items).map(item=>({name:text(item.name),value:loose(item.value)})).filter((item):item is {name:string;value:number}=>!!item.name&&item.value!==null&&item.value>=0);
  const steps=rows.every((row,index)=>!index||row.value<=rows[index-1].value);
  return rows.map((row,index)=>({...row,rate:steps&&index&&rows[index-1].value?row.value/rows[index-1].value*100:null}));
};
export function Funnel({items,unit}:{items:unknown;unit?:string}) {
  const rows=readFunnel(items),max=Math.max(...rows.map(row=>row.value))||1,rates=rows.flatMap(row=>row.rate===null?[]:[row.rate]),worst=rates.length>1&&new Set(rates).size>1?Math.min(...rates):null;
  return !rows.length?null:<div className="vz-panel vz-funnel">{rates.length>0&&<p>右侧为上一步转化率</p>}<ol>{rows.map((row,index)=><li key={index}><span>{row.name}</span><div><i style={{width:`${row.value/max*100}%`,opacity:1-index/rows.length*.55}}/></div><b>{format(row.value)}{unit&&<small>{unit}</small>}</b>
    <em>{row.rate!==null&&<Chip tone={row.rate===worst?'warn':undefined}>{format(row.rate,1)}%</Chip>}</em></li>)}</ol></div>;
}

// 只写日期的结束日包含当天；没有结束时间的是里程碑
export const readGantt=(items:unknown)=>records(items).flatMap(item=>{
  const start=readTime(item.start),end=readTime(item.end),name=text(item.name);
  if(!name||!start)return [];
  const until=end&&end.at+(end.day?DAY:0),bar=until!==null&&until>start.at;
  return [{name,from:start.at,to:bar?until:null,progress:loose(item.progress),status:text(item.status),tone:known(item.tone),span:bar?lasting(start.at,until):'',period:bar?period(start,end!):stamp(start)}];
});
export function Gantt({items,today}:{items:unknown;today:unknown}) {
  const rows=readGantt(items);
  if(!rows.length)return null;
  const from=Math.min(...rows.map(row=>row.from)),to=Math.max(...rows.map(row=>row.to??row.from),from+HOUR),size=to-from,at=(time:number)=>(time-from)/size*100;
  const step=[HOUR,2*HOUR,3*HOUR,6*HOUR,12*HOUR,DAY,2*DAY,3*DAY,7*DAY,14*DAY,28*DAY,56*DAY,91*DAY,182*DAY,365*DAY].find(value=>size/value<=6)??size/5;
  // 天以上的刻度从起始日排，小时刻度对齐整点
  const first=step<DAY?Math.ceil(from/step)*step:Math.ceil(from/DAY)*DAY,ticks=Array.from({length:Math.max(0,Math.floor((to-first)/step)+1)},(_,index)=>first+index*step).filter(tick=>at(tick)<95);
  const now=readTime(today),line=now&&now.at+(now.day?DAY/2:0),shown=line!==null&&line>=from&&line<=to;
  const grid=<>{ticks.map(tick=><s key={tick} style={place(at(tick))}/>)}{shown&&<u style={place(at(line))}/>}</>;
  return <div className="vz-panel vz-gantt">{(shown||rows.some(row=>row.to===null))&&<p>{[shown&&`虚线为${now!.day?'今天':'现在'}`,rows.some(row=>row.to===null)&&'菱形为时间点'].filter(Boolean).join(' · ')}</p>}
    <div className="vz-gantt__axis" aria-hidden="true"><div>{ticks.map(tick=><span key={tick} data-first={at(tick)<4||undefined} style={place(at(tick))}>{step<DAY&&tick%DAY?clock(tick):date(tick)}</span>)}</div></div>
    <ul>{rows.map((row,index)=><li key={index}><span>{row.name}<small>{row.period}</small></span><div>{grid}{row.to===null?<b style={place(at(row.from))}/>:<i data-tone={row.tone} data-part={row.progress!==null||undefined} style={{...place(at(row.from),at(row.to)),'--vz-done':`${clamp(row.progress??100)}%`} as CSSProperties}/>}</div>
      <em>{row.status?<Chip tone={row.tone}>{row.status}</Chip>:row.progress!==null?`${format(row.progress,0)}%`:row.span}</em></li>)}</ul></div>;
}

// 时间轴：行程、客户跟进记录
export const readMoments=(items:unknown)=>records(items).map(item=>({time:text(item.time),title:text(item.title),detail:text(item.text),icon:text(item.icon),tone:known(item.tone),tags:array(item.tags).map(text).filter(Boolean)})).filter(item=>item.title);
export const Tags=({items}:{items:string[]})=>!items.length?null:<div className="vz-tags">{items.map((tag,index)=><span key={index}>{tag}</span>)}</div>;
export function Moments({items,icon}:{items:unknown;icon:(name:string)=>ReactNode}) {
  const rows=readMoments(items);
  return !rows.length?null:<ol className="vz-panel vz-moments">{rows.map((row,index)=><li key={index} data-tone={row.tone}><time>{row.time}</time><i data-icon={!!row.icon||undefined}>{row.icon?icon(row.icon):row.tone==='bad'||row.tone==='warn'?<TriangleAlert size={14} strokeWidth={1.75}/>:null}</i><div><b>{row.title}</b>{row.detail&&<p>{row.detail}</p>}<Tags items={row.tags}/></div></li>)}</ol>;
}

// 前后对比：空心点是之前，实心点是之后
export const readShift=(items:unknown)=>records(items).map(item=>({name:text(item.name),before:loose(item.before),after:loose(item.after)})).filter((item):item is {name:string;before:number;after:number}=>!!item.name&&item.before!==null&&item.after!==null);
export function Shift({items,names,unit,rise}:{items:unknown;names:[string,string];unit?:string;rise:unknown}) {
  const rows=readShift(items),values=rows.flatMap(row=>[row.before,row.after]);
  if(!rows.length)return null;
  const ticks=scale(Math.min(0,...values),Math.max(0,...values)),low=ticks[0],span=ticks[ticks.length-1]-low||1,at=(value:number)=>(value-low)/span*100;
  return <div className="vz-panel vz-shift"><div className="vz-legend"><span data-kind="before"><i/>{names[0]}</span><span><i/>{names[1]}</span></div><ul>{rows.map((row,index)=>{
    const gap=Number((row.after-row.before).toPrecision(12)),tone:Tone=gap&&(rise==='good'||rise==='bad')?((gap>0)===(rise==='good')?'good':'bad'):undefined;
    return <li key={index}><span>{row.name}</span><div><i style={place(at(Math.min(row.before,row.after)),at(Math.max(row.before,row.after)))}/><u data-kind="before" style={place(at(row.before))}/><u style={place(at(row.after))}/></div><b><small>{format(row.before)} → </small>{format(row.after)}{unit&&<small>{unit}</small>}</b><em><Chip tone={tone}>{gap===0?'持平':`${gap>0?'+':'−'}${format(Math.abs(gap))}`}</Chip></em></li>;})}</ul></div>;
}

// 主次原因：从多到少，右侧是累计占比
export const readCauses=(items:unknown)=>{
  const rows=records(items).map(item=>({name:text(item.name),value:loose(item.value)})).filter((item):item is {name:string;value:number}=>!!item.name&&item.value!==null&&item.value>=0),sum=rows.reduce((total,row)=>total+row.value,0);
  let run=0;return rows.map(row=>({...row,total:sum?(run+=row.value)/sum*100:0}));
};
export function Causes({items,unit}:{items:unknown;unit?:string}) {
  const rows=readCauses(items),max=Math.max(...rows.map(row=>row.value))||1;
  return !rows.length?null:<div className="vz-panel vz-causes"><p>右侧为累计占比</p><ul className="vz-rank">{rows.map((row,index)=><li key={index}><div className="vz-rank__head"><span>{row.name}</span><b>{format(row.value)}{unit&&<small>{unit}</small>}</b><em>{format(row.total,1)}%</em></div><Track value={row.value/max*100}/></li>)}</ul></div>;
}
export const readStep=(value:unknown)=>{const more=records([value])[0]??{};return {time:text(more.time),tags:array(more.tags).map(text).filter(Boolean)};};
