import {useId,useLayoutEffect,useRef,useState,type CSSProperties,type PointerEvent,type ReactNode} from 'react';
import {TrendingDown,TrendingUp} from '../icons';

// 回复里自己画的图形：模型只给数据，这里负责画法。模型少写或写错某一项时只跳过那一项，不影响其余内容
export type Row={category:string}&Record<string,string|number|null>;
type Fields=Record<string,unknown>;
export type Tone='good'|'bad'|'warn'|'lead'|undefined;

export const array=(value:unknown)=>Array.isArray(value)?value:[];
export const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:null;
export const loose=(value:unknown)=>{if(typeof value!=='string')return number(value);const read=parseFloat(value.replace(/[,\s]/g,'').replace(/[−–]/g,'-').replace(/^[+↑]/,'').replace(/^↓/,'-'));return number(read);};
export const text=(value:unknown)=>typeof value==='string'||typeof value==='number'?String(value):'';
export const format=(value:number|null,digits=2)=>value===null?'—':value.toLocaleString('zh-CN',{maximumFractionDigits:digits});
export const records=(value:unknown)=>array(value).filter((item):item is Fields=>!!item&&typeof item==='object'&&!Array.isArray(item));
const numbers=(value:unknown)=>array(value).map(loose).filter(item=>item!==null);
export const known=(value:unknown):Tone=>value==='good'||value==='bad'||value==='warn'?value:undefined;
export const keysOf=(data:Row[])=>[...new Set(data.flatMap(Object.keys))].filter(key=>key!=='category');
export const describe=(data:Row[],keys:string[])=>data.map(row=>`${row.category} ${keys.map(key=>(keys.length>1?key+' ':'')+format(number(row[key]))).join('，')}`).join('；');
export const color=(index:number)=>({'--vz-color':`var(--vz-series-${index+1})`} as CSSProperties);
export const clamp=(value:number)=>Math.min(100,Math.max(0,value));

export function Legend({keys}:{keys:string[]}) {
  return keys.length<2?null:<div className="vz-legend">{keys.map((key,index)=><span key={key} style={color(index)}><i/>{key}</span>)}</div>;
}
export const Chip=({tone,children}:{tone?:Tone;children:ReactNode})=><span className="vz-chip" data-tone={tone}>{children}</span>;
// 涨跌标签：箭头只表示方向；是好是坏由模型注明，没注明就保持灰色
export function Change({value,tone}:{value:number;tone?:Tone}) {
  const Icon=value<0?TrendingDown:TrendingUp;
  return <Chip tone={tone}>{value===0?'持平':<><Icon size={14} aria-hidden="true"/><span className="sr-only">{value<0?'下降':'上升'}</span>{format(Math.abs(value),1)}%</>}</Chip>;
}
export const Track=({value,mark}:{value:number;mark?:number|null})=><div className="vz-track"><i style={{width:`${clamp(value)}%`}}/>{mark!==null&&mark!==undefined&&<u style={{left:`${clamp(mark)}%`}}/>}</div>;

export function Spark({values}:{values:number[]}) {
  if(values.length<2)return null;
  const low=Math.min(...values),span=Math.max(...values)-low||1;
  const points=values.map((value,index)=>[4+index*76/(values.length-1),28-(value-low)/span*22]),line=points.map(point=>point.join()).join(' '),last=points[points.length-1];
  return <svg className="vz-spark" viewBox="0 0 84 34" role="img" aria-label={`走势 ${values.map(value=>format(value)).join('、')}`}><polygon points={`4,34 ${line} 80,34`}/><polyline points={line}/><circle cx={last[0]} cy={last[1]} r="3.5"/></svg>;
}

export type Metric={label:string;value:string;change?:number|null;tone?:Tone;note?:string;trend?:number[];progress?:number|null};
// 指标条：数值大、单位小
export function Metrics({items}:{items:Metric[]}) {
  return <dl className="vz-metrics" data-count={items.length} style={{'--vz-count':items.length} as CSSProperties}>{items.map((item,index)=>{
    const parts=item.value.match(/^([+\-−±~约↑↓]*\s*\d[\d.,]*)\s*(\D*)$/);
    return <div key={index}><dt>{item.label}</dt>
      <dd className="vz-metrics__value" data-text={!parts||undefined} data-long={!!parts&&item.value.length>8||undefined}><span>{parts?parts[1]:item.value}{parts?.[2]&&<small>{parts[2]}</small>}</span>{item.trend&&<Spark values={item.trend}/>}</dd>
      {number(item.progress)!==null&&<dd><Track value={item.progress!}/></dd>}
      {(number(item.change)!==null||item.note)&&<dd className="vz-metrics__note">{number(item.change)!==null&&<Change value={item.change!} tone={item.tone}/>}{item.note&&<span data-extra={number(item.change)!==null||undefined}>{item.note}</span>}</dd>}
    </div>;
  })}</dl>;
}
export const readMetric=(props:Fields):Metric=>{
  const more=records([props.more])[0]??{};
  return {label:text(props.label),value:text(props.value),change:loose(more.change),tone:known(more.tone),note:text(more.note),trend:numbers(more.trend),progress:loose(more.progress)};
};

// 排名：一条一行，右边写涨跌和数值
export const readRank=(items:unknown)=>records(items).map(item=>({name:text(item.name),value:loose(item.value),change:loose(item.change),tone:known(item.tone)})).filter(item=>item.name&&item.value!==null);
export function Rank({items,unit}:{items:unknown;unit?:string}) {
  const rows=readRank(items),max=Math.max(...rows.map(row=>Math.abs(row.value!)))||1;
  return !rows.length?null:<ul className="vz-panel vz-rank">{rows.map((row,index)=><li key={index}><div className="vz-rank__head"><span>{row.name}</span>{row.change!==null&&<Change value={row.change} tone={row.tone}/>}<b>{format(row.value)}{unit&&<small>{unit}</small>}</b></div><Track value={Math.abs(row.value!)/max*100}/></li>)}</ul>;
}

// 计划完成：竖线是按日历应到的进度
export const readPlan=(items:unknown)=>records(items).map(item=>({name:text(item.name),value:loose(item.value),target:loose(item.target)})).filter(item=>item.name&&item.value!==null&&item.target!==null&&item.target>0);
export const planState=(rate:number,due:number|null):{label:string;tone:Tone}=>{
  if(due===null)return {label:`${format(rate,1)}%`,tone:rate>=100?'good':undefined};
  const gap=Math.round((rate-due)*10)/10;
  return gap===0?{label:'按进度',tone:'good'}:{label:`${gap>0?'超前':'落后'} ${format(Math.abs(gap),1)} 个点`,tone:gap>0?'good':gap<=-10?'bad':'warn'};
};
export function Plan({items,unit,due}:{items:unknown;unit?:string;due:unknown}) {
  const mark=loose(due),rows=readPlan(items);
  return !rows.length?null:<div className="vz-panel vz-plan">{mark!==null&&<p>竖线为应到进度 {format(mark,1)}%</p>}<ul className="vz-rank">{rows.map((row,index)=>{const rate=row.value!/row.target!*100,state=planState(rate,mark);return <li key={index}>
    <div className="vz-rank__head"><span>{row.name}</span><Chip tone={state.tone}>{state.label}</Chip><b>{format(row.value)} / {format(row.target)}{unit&&<small>{unit}</small>}</b></div><Track value={rate} mark={mark}/></li>;})}</ul></div>;
}

// 方案对比卡：推荐项描边，单项最好的用绿色
export function Compare({items}:{items:Fields[]}) {
  return !items.length?null:<div className="vz-compare" data-count={items.length}>{items.map((item,index)=>{
    const more=records([item.more])[0]??{},tag=text(more.tag),parts=text(item.value).match(/^([¥￥]?\s*\d[\d.,]*)\s*(.*)$/);
    return <section className="vz-panel" key={index} data-pick={more.pick===true||undefined}><header><span>{text(item.name)}</span>{tag&&<Chip tone={more.pick===true?'lead':undefined}>{tag}</Chip>}</header>
      {text(item.value)&&<b className="vz-compare__value" data-text={!parts||undefined}>{parts?parts[1]:text(item.value)}{parts?.[2]&&<small>{parts[2]}</small>}</b>}
      <dl data-long={records(item.rows).some(row=>text(row.right).length>7)||undefined}>{records(item.rows).map((row,at)=><div key={at}><dt>{text(row.left)}</dt><dd data-best={row.best===true||undefined}>{text(row.right)}</dd></div>)}</dl></section>;
  })}</div>;
}

// 图按容器实际宽度画，字号不随宽度缩放
export function Fit({height,label,className='',legend,children}:{height:number;label:string;className?:string;legend?:ReactNode;children:(width:number)=>ReactNode}) {
  const box=useRef<HTMLDivElement>(null),[width,setWidth]=useState(0);
  useLayoutEffect(()=>{const measure=()=>setWidth(box.current?.clientWidth??0);measure();const watch=new ResizeObserver(measure);watch.observe(box.current!);return ()=>watch.disconnect();},[]);
  return <div className={`vz-panel ${className}`} role="img" aria-label={label}>{legend}<div className="vz-plot" ref={box} style={{height}}>{width>0&&children(width)}</div></div>;
}
export const short=(value:number)=>Math.abs(value)>=1e8?`${format(value/1e8)}亿`:Math.abs(value)>=1e4?`${format(value/1e4)}万`:format(value);
// 刻度取整齐的数，大约四格
export function scale(low:number,high:number) {
  const rough=(high-low||Math.abs(high)||1)/4,power=10**Math.floor(Math.log10(rough)),step=[1,2,2.5,5,10].map(size=>size*power).find(size=>size>=rough*.999)!;
  const from=Math.floor(low/step+1e-9),to=Math.max(Math.ceil(high/step-1e-9),from+1);
  return Array.from({length:to-from+1},(_,index)=>Number(((from+index)*step).toPrecision(12)));
}
export const wide=(value:string)=>[...value].reduce((sum,letter)=>sum+(letter.charCodeAt(0)>255?12:7),0);

const LINE=214,TOP=10,FOOT=24;
// 折线：末端直接写数值，手指或鼠标划过时显示那一期的全部数值
export function Lines({data}:{data:Row[]}) {
  const id=useId(),[at,setAt]=useState<number|null>(null),keys=keysOf(data),count=data.length;
  const values=data.flatMap(row=>keys.map(key=>number(row[key]))).filter(value=>value!==null);
  const low=Math.min(...values),high=Math.max(...values);
  // 数值都离零很远时放大看起伏，这时不填充面积，免得误导大小
  const zoomed=low>0&&low/high>.75,ticks=scale(zoomed?low:Math.min(0,low),Math.max(high,zoomed?high:0)),floor=ticks[0],top=ticks[ticks.length-1];
  const ends=keys.map((key,index)=>{const last=data.reduce((found,row,position)=>number(row[key])===null?found:position,-1);return {key,index,last,value:last<0?null:number(data[last][key])};});
  const left=Math.max(...ticks.map(tick=>wide(short(tick))))+10,right=Math.max(...ends.map(end=>wide(format(end.value))))+16;
  const active=at!==null&&at<count?at:null;
  return <Fit height={LINE} label={describe(data,keys)} className="vz-lines" legend={<Legend keys={keys}/>}>{width=>{
    const gap=(width-left-right)/(count-1),x=(index:number)=>left+index*gap,y=(value:number)=>TOP+(top-value)/(top-floor)*(LINE-TOP-FOOT);
    const every=Math.max(1,Math.ceil((Math.max(...data.map(row=>wide(String(row.category))))+12)/gap));
    // 末端数值挨得太近时上下错开
    const labels=ends.filter(end=>end.value!==null).map(end=>({...end,y:y(end.value!)})).sort((a,b)=>a.y-b.y);
    labels.forEach((label,index)=>{if(index)label.y=Math.max(label.y,labels[index-1].y+15);});
    const over=(labels[labels.length-1]?.y??0)-(LINE-FOOT);if(over>0)labels.forEach(label=>{label.y-=over;});
    const point=(event:PointerEvent<SVGSVGElement>)=>setAt(Math.min(count-1,Math.max(0,Math.round((event.clientX-event.currentTarget.getBoundingClientRect().left-left)/gap))));
    return <><svg width={width} height={LINE} aria-hidden="true" onPointerMove={point} onPointerDown={point} onPointerLeave={()=>setAt(null)}>
      {ticks.map(tick=><g key={tick}><line className="vz-grid" x1={left} x2={width-right} y1={y(tick)} y2={y(tick)}/><text x={left-8} y={y(tick)+4} textAnchor="end">{short(tick)}</text></g>)}
      {active!==null&&<line className="vz-cursor" x1={x(active)} x2={x(active)} y1={TOP} y2={LINE-FOOT}/>}
      {ends.map(({key,index,last,value})=>{
        // 缺数的地方断开，不连成线
        const runs:number[][]=[];data.forEach((row,position)=>{if(number(row[key])===null)return;const run=runs[runs.length-1];if(run&&run[run.length-1]===position-1)run.push(position);else runs.push([position]);});
        const path=(run:number[])=>run.map(position=>`${x(position)},${y(number(data[position][key])!)}`).join(' ');
        return <g key={key} style={color(index)}>
          {index===0&&low>=0&&<><defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{stopColor:'var(--vz-fill,var(--vz-color))',stopOpacity:`var(--vz-fill-top,${zoomed?0:.2})`}}/><stop offset="1" style={{stopColor:'var(--vz-fill,var(--vz-color))',stopOpacity:'var(--vz-fill-end,0)'}}/></linearGradient></defs>{runs.map((run,part)=><polygon key={part} points={`${x(run[0])},${y(floor)} ${path(run)} ${x(run[run.length-1])},${y(floor)}`} fill={`url(#${id})`}/>)}</>}
          {runs.map((run,part)=>run.length>1?<polyline key={part} points={path(run)}/>:<circle key={part} cx={x(run[0])} cy={y(number(data[run[0]][key])!)} r="3"/>)}
          {value!==null&&<circle cx={x(last)} cy={y(value)} r="5"/>}
          {active!==null&&active!==last&&number(data[active][key])!==null&&<circle cx={x(active)} cy={y(number(data[active][key])!)} r="5"/>}
        </g>;})}
      {labels.map(label=><text className="vz-strong" key={label.key} x={x(label.last)+11} y={label.y+4}>{format(label.value)}</text>)}
      {data.map((row,index)=>(count-1-index)%every===0&&<text key={index} x={x(index)} y={LINE-4} textAnchor="middle">{row.category}</text>)}
    </svg>
    {active!==null&&<div className="vz-tip" data-side={x(active)>width/2?'left':undefined} style={{left:x(active)}}><span>{data[active].category}</span>{keys.map((key,index)=><div key={key} style={color(index)}><i/>{keys.length>1&&<span>{key}</span>}<b>{format(number(data[active][key]))}</b></div>)}</div>}</>;
  }}</Fit>;
}

// 瀑布图：从起点一步步加减到终点。起点、终点和每一步都按模型给的数画
export function readBridge(props:Fields) {
  const end=(value:unknown)=>{const item=records([value])[0];return item&&loose(item.value)!==null?{name:text(item.name),value:loose(item.value)!}:null;};
  return {from:end(props.from),to:end(props.to),steps:records(props.steps).map(item=>({name:text(item.name),value:loose(item.value)})).filter(item=>item.name&&item.value!==null) as {name:string;value:number}[]};
}
const BRIDGE=224;
export function Bridge({data,rise}:{data:ReturnType<typeof readBridge>;rise:unknown}) {
  const {from,to,steps}=data;
  if(!from||!steps.length)return null;
  let level=from.value;
  // 同一张图里小数位数一致
  const digits=Math.min(2,Math.max(...[from.value,...steps.map(step=>step.value),to?.value??0].map(value=>(String(value).split('.')[1]??'').length)));
  const show=(value:number)=>value.toLocaleString('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits});
  const bars=[{name:from.name,start:0,end:from.value,kind:'from',label:show(from.value)},
    ...steps.map(step=>{const start=level;level+=step.value;return {name:step.name,start,end:level,kind:rise==='good'||rise==='bad'?((step.value>0)===(rise==='good')?'good':'bad'):step.value>0?'up':'down',label:`${step.value>0?'+':step.value<0?'−':''}${show(Math.abs(step.value))}`};}),
    ...(to?[{name:to.name,start:0,end:to.value,kind:'to',label:show(to.value)}]:[])];
  const levels=[from.value,...bars.slice(1).map(bar=>bar.end)],peak=Math.max(...levels),dip=Math.min(...levels);
  // 增减相对总数很小时，把起止两根柱子截短，让每一步看得清，并在图上注明
  const cut=dip>0&&dip/peak>.8&&peak>dip,high=Math.max(0,peak),low=cut?dip-(peak-dip)*.7:Math.min(0,dip);
  const judged=rise==='good'||rise==='bad',up=judged?(rise==='good'?'good':'bad'):'up',down=judged?(rise==='good'?'bad':'good'):'down';
  return <Fit height={BRIDGE} className="vz-bridge" label={bars.map(bar=>`${bar.name} ${bar.label}`).join('；')} legend={<div className="vz-legend"><span data-kind={up}><i/>增加</span><span data-kind={down}><i/>减少</span>{cut&&<span>起止柱已截短</span>}</div>}>{width=>{
    const slot=width/bars.length,size=Math.min(44,slot*.62),y=(value:number)=>22+(high-value)/(high-low||1)*(BRIDGE-22-24-(low<0?14:0)),base=Math.max(0,low);
    // 名称放不下时截短，完整名称仍在朗读文字里
    const fit=(name:string)=>{let out='';for(const letter of name){if(wide(out+letter)>slot-2)return out.slice(0,-1)+'…';out+=letter;}return out;};
    return <svg width={width} height={BRIDGE} aria-hidden="true"><line className="vz-axis" x1="0" x2={width} y1={y(base)} y2={y(base)}/>{bars.map((bar,index)=>{
      const left=index*slot+(slot-size)/2,head=y(Math.max(bar.start,bar.end)),tail=y(Math.max(base,Math.min(bar.start,bar.end))),whole=bar.kind==='from'||bar.kind==='to';
      return <g key={index} data-kind={bar.kind}><rect x={left} y={head} width={size} height={Math.max(tail-head,2)} rx="4"/>{cut&&whole&&<path className="vz-cut" d={`M${left-3} ${tail-14}l${size+6} -8`}/>}{index<bars.length-1&&<line className="vz-link" x1={left+size} x2={left+slot} y1={y(bar.end)} y2={y(bar.end)}/>}
        <text className="vz-strong" x={left+size/2} y={head-7} textAnchor="middle">{bar.label}</text><text x={left+size/2} y={BRIDGE-4} textAnchor="middle">{fit(bar.name)}</text></g>;})}</svg>;
  }}</Fit>;
}

export const Status=({label,tone}:{label:unknown;tone:unknown})=>text(label)?<Chip tone={known(tone)}>{text(label)}</Chip>:null;
export const Trend=({values}:{values:unknown})=><Spark values={numbers(values)}/>;
export const BarCell=({value,max}:{value:unknown;max:number})=>{const read=loose(value);return read===null?<>{text(value)}</>:<span className="vz-cell-bar">{text(value)||format(read)}<Track value={Math.abs(read)/max*100}/></span>;};
export const barMax=(values:unknown)=>Math.max(...numbers(values).map(Math.abs),0)||1;
