import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent,type PointerEvent,type ReactNode} from 'react';
import {Check,ChevronLeft,ChevronRight,Clock3,Maximize,Minimize} from 'lucide-react';
import {array,Change,clamp,format,known,loose,records,Status,text,Track} from './visualParts';
import {InPicture} from './replyFiles';
import { openModal } from "../components/backStep";

// ---- 看板外框：标题、时段、全屏。全屏是一块 16:9 的画布，按屏幕放大，内容多就翻页 ----
export const InStage=createContext<{go:(page:number)=>void}|null>(null);
export const FULL='board-full';
const LARGE={w:1280,h:720},SMALL={w:880,h:495};

function Stage({name,look,count,top,note,body,onClose,first}:{name:string;look:string;count:number;first:number;top:(close:()=>void)=>ReactNode;note:ReactNode;body:(page:number,size:typeof LARGE)=>ReactNode;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null),box=useRef<HTMLDivElement>(null),press=useRef<{x:number;y:number}|null>(null);
  const [page,setPage]=useState(first),[fit,setFit]=useState({scale:1,turn:false,small:false});
  const now=Math.min(page,Math.max(0,count-1)),go=(next:number)=>setPage(Math.min(count-1,Math.max(0,next)));
  const close=()=>{if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});onClose();};
  const leave=useRef(close);leave.current=close;
  useLayoutEffect(()=>{
    const element=dialog.current!,area=box.current!;
    openModal(element);
    const measure=()=>{
      const w=area.clientWidth,h=area.clientHeight,flat=Math.min(w/16,h/9),turned=Math.min(h/16,w/9),turn=turned>flat*1.15,unit=turn?turned:flat,small=unit*16<1100;
      setFit({turn,small,scale:unit*16/(small?SMALL:LARGE).w});
    };
    const watch=new ResizeObserver(measure);measure();watch.observe(area);
    // 电脑上用浏览器的全屏；浏览器不允许时就铺满窗口
    if(window.matchMedia('(hover: hover)').matches)void area.requestFullscreen?.().catch(()=>{});
    const left=()=>{if(!document.fullscreenElement)leave.current();};
    document.addEventListener('fullscreenchange',left);
    return ()=>{document.removeEventListener('fullscreenchange',left);watch.disconnect();if(document.fullscreenElement===area)void document.exitFullscreen().catch(()=>{});element.close();};
  },[]);
  const keys=(event:KeyboardEvent)=>{
    const step=({ArrowRight:1,PageDown:1,ArrowLeft:-1,PageUp:-1} as Record<string,number>)[event.key];
    if(step&&!(event.target as HTMLElement).closest('[role=menu]')){event.preventDefault();go(now+step);}
  };
  const up=(event:PointerEvent)=>{
    const from=press.current;press.current=null;if(!from)return;
    const x=event.clientX-from.x,y=event.clientY-from.y,[along,across]=fit.turn?[y,x]:[x,y];
    if(Math.abs(along)>50&&Math.abs(along)>Math.abs(across)*1.5)go(now+(along<0?1:-1));
  };
  const size=fit.small?SMALL:LARGE;
  return <dialog ref={dialog} className="vz-full" aria-label={name} onCancel={event=>{event.preventDefault();close();}} onKeyDown={keys}><div ref={box} className="vz-full__box"
    onPointerDown={event=>{press.current=event.pointerType==='mouse'?null:{x:event.clientX,y:event.clientY};}} onPointerUp={up} onPointerCancel={()=>{press.current=null;}}>
    <div className="vz-stage" data-small={fit.small||undefined} style={{width:size.w,height:size.h,transform:`translate(-50%,-50%) rotate(${fit.turn?90:0}deg) scale(${fit.scale})`}}><InStage value={{go}}><div className="vz-board" data-look={look}>
      {top(close)}<div className="vz-stage__page" key={now}>{body(now,size)}</div>
      <footer className="vz-board__note"><span>{note}</span>{count>1&&<nav aria-label="翻页"><button type="button" aria-label="上一页" disabled={!now} onClick={()=>go(now-1)}><ChevronLeft size={18} strokeWidth={1.75}/></button><b aria-live="polite">{now+1} / {count}</b><button type="button" aria-label="下一页" disabled={now===count-1} onClick={()=>go(now+1)}><ChevronRight size={18} strokeWidth={1.75}/></button></nav>}</footer>
    </div></InStage></div></div></dialog>;
}

export type FrameProps={title:string;scope?:string;asOf?:string;note?:ReactNode;menu?:ReactNode;look?:string;children:(open:(page?:number)=>void)=>ReactNode;pages:number;page:(index:number,size:{w:number;h:number})=>ReactNode;busy?:boolean};
export function Frame({title,scope,asOf,note,menu,look='grid',children,pages,page,busy}:FrameProps) {
  const [full,setFull]=useState<number|null>(null),root=useRef<HTMLElement>(null),still=useContext(InPicture);
  const open=(at=0)=>{if(!busy)setFull(at);};
  const ask=useRef(open);ask.current=open;
  // 回复下方的「全屏」按钮在正文外面，用事件通知
  useEffect(()=>{const element=root.current!,show=()=>ask.current();element.addEventListener(FULL,show);return ()=>element.removeEventListener(FULL,show);},[]);
  const shut=()=>{setFull(null);setTimeout(()=>root.current?.querySelector<HTMLElement>('[data-full]')?.focus({preventScroll:true}));};
  const top=(close?:()=>void)=><header className="vz-board__top"><h3>{title}{scope&&<small>{scope}</small>}</h3>
    {asOf&&<span className="vz-board__asof"><Clock3 size={14} strokeWidth={1.75} aria-hidden="true"/>数据截至 {asOf}</span>}{!still&&menu}
    {!still&&<button type="button" className="vz-board__button" data-full={!close||undefined} disabled={busy} onClick={()=>close?close():open()}>{close?<Minimize size={14} strokeWidth={1.75} aria-hidden="true"/>:<Maximize size={14} strokeWidth={1.75} aria-hidden="true"/>}<span>{close?'退出全屏':'全屏'}</span></button>}</header>;
  return <section ref={root} className="vz-board" data-look={look} aria-label={title} aria-busy={busy||undefined}>{top()}{children(open)}{note&&<footer className="vz-board__note"><span>{note}</span></footer>}
    {full!==null&&<Stage name={title} look={look} count={pages} first={full} top={top} note={note} body={page} onClose={shut}/>}</section>;
}

// ---- 通用看板：模型给数据，版式决定怎么摆 ----
type Element={typeName?:string;props:Record<string,unknown>};
const LOOKS=['grid','day','cards','tiles','focus','compare'];
const WIDE=['Kpis','Stages','Lanes','Gauges'];
/** 一行放一块宽的或两块窄的；落单的窄块占满一行 */
export function rowsOf(blocks:Element[]):Element[][] {
  const rows:Element[][]=[];
  for(const block of blocks){
    const more=records([block.props.more])[0]??{},wide=WIDE.includes(block.typeName??'')||more.wide===true,last=rows[rows.length-1];
    if(!wide&&last?.length===1&&!('wide' in last[0]))last.push(block);
    else rows.push([wide?{...block,wide:true} as Element:block]);
  }
  return rows;
}
/** 按量到的行高分页：放不下就另起一页，字不缩小 */
export function pagesOf(heights:number[],room:number,gap:number):number[][] {
  const pages:number[][]=[];let used=0;
  heights.forEach((height,index)=>{
    if(pages.length&&used+gap+height<=room){pages[pages.length-1].push(index);used+=gap+height;}
    else{pages.push([index]);used=height;}
  });
  return pages;
}
export function Board({title,look,blocks,more,render}:{title:string;look:string;blocks:unknown;more:unknown;render:(value:unknown)=>ReactNode}) {
  const options=records([more])[0]??{},style=LOOKS.includes(look)?look:'grid';
  const rows=rowsOf(array(blocks).filter((block):block is Element=>!!block&&typeof block==='object'&&'props' in block));
  const ruler=useRef<HTMLDivElement>(null),[split,setSplit]=useState<Split|null>(null);
  const Row=({row}:{row:Element[]})=><div className="vz-board__row" data-count={row.length}>{row.map((block,index)=><div className="vz-block" data-kind={block.typeName} key={index}>{render(block)}</div>)}</div>;
  const body=(page:number,size:{w:number;h:number})=>{
    const pages=split?.pages??[rows.map((_,index)=>index)];
    return <><Measure ruler={ruler} size={size} rows={rows.length} onSplit={setSplit}>{rows.map((row,index)=><Row row={row} key={index}/>)}</Measure>
      <div className="vz-board__body" data-look={style} style={{zoom:split?.zoom[page]??1}}>{(pages[page]??[]).map(index=>rows[index]&&<Row row={rows[index]} key={index}/>)}</div></>;
  };
  return <Frame title={title} look={style} scope={text(options.scope)} asOf={text(options.asOf)} note={text(options.note)||undefined} pages={split?.pages.length??1} page={body}>
    {()=><div className="vz-board__body" data-look={style}>{rows.map((row,index)=><Row row={row} key={index}/>)}</div>}</Frame>;
}
type Split={key:string;pages:number[][];zoom:number[]};
/** 看不见的一份，只用来量每行在全屏画布里有多高 */
function Measure({ruler,size,rows,onSplit,children}:{ruler:React.RefObject<HTMLDivElement|null>;size:{w:number;h:number};rows:number;onSplit:(value:Split)=>void;children:ReactNode}) {
  const last=useRef('');
  useLayoutEffect(()=>{
    const element=ruler.current!,room=element.parentElement!;
    const measure=()=>{
      const heights=[...element.children].map(row=>(row as HTMLElement).offsetHeight),key=[room.clientHeight,...heights].join();
      if(key===last.current||!room.clientHeight)return;
      const pages=pagesOf(heights,room.clientHeight-24,10);
      // 内容少的页放大到铺满，只放大不缩小
      last.current=key;onSplit({key,pages,zoom:pages.map(page=>Math.min(1.5,Math.max(1,room.clientHeight*.96/(page.reduce((sum,index)=>sum+heights[index]+10,0)+14))))});
    };
    const watch=new ResizeObserver(measure);measure();for(const row of element.children)watch.observe(row);
    return ()=>watch.disconnect();
  },[ruler,size.w,rows,onSplit]);
  return <div ref={ruler} className="vz-board__body vz-board__ruler" aria-hidden="true" inert>{children}</div>;
}

export function Panel({title,note,children}:{title:string;note?:string;children:ReactNode}) {
  return <><div className="vz-board__head"><h4>{title}{note&&<small>{note}</small>}</h4></div>{children}</>;
}
const split=(value:string)=>{const parts=value.match(/^([+\-−±~约]*\s*\d[\d.,]*)\s*(\D*)$/);return parts?[parts[1],parts[2]]:[value,''];};
const facts=(value:unknown)=>records(value).map(item=>({left:text(item.left),right:text(item.right),tone:known(item.tone)})).filter(item=>item.left);
function Facts({items}:{items:ReturnType<typeof facts>}) {
  return !items.length?null:<dl className="vz-facts">{items.map((item,index)=>{const [value,unit]=split(item.right);return <div key={index} data-tone={item.tone}><dt>{item.left}</dt><dd>{value}{unit&&<small>{unit}</small>}</dd></div>;})}</dl>;
}
// 最重要的一个数：带进度时是实色块，不带时是浅色块加旁边几项
export function Hero({label,value,more}:{label:string;value:string;more:unknown}) {
  const option=records([more])[0]??{},progress=loose(option.progress),change=loose(option.change),note=text(option.note),[main,unit]=split(value);
  return <div className="vz-hero" data-solid={progress!==null||undefined}><div><span>{label}</span><p><b>{main}</b>{unit}</p>{progress!==null&&<Track value={progress}/>}
    {(change!==null||note)&&<em>{change!==null&&<Change value={change} tone={known(option.tone)}/>}{note}</em>}</div><Facts items={facts(option.facts)}/></div>;
}

const STATES={done:'已完成',doing:'进行中',todo:'未开始',late:'延误'} as const;
type State=keyof typeof STATES;
const state=(value:unknown):State=>typeof value==='string'&&value in STATES?value as State:'todo';
export const readStages=(items:unknown)=>records(items).map(item=>({name:text(item.name)||STATES[state(item.state)],value:loose(item.value),state:state(item.state)})).filter(item=>item.value!==null&&item.value>=0);
// 一批事情各到了哪一步：总数、一条进度、各状态多少
export function Stages({items,unit,note}:{items:unknown;unit:string;note:string}) {
  const rows=readStages(items),total=rows.reduce((sum,row)=>sum+row.value!,0),done=rows.filter(row=>row.state==='done').reduce((sum,row)=>sum+row.value!,0);
  return !rows.length?null:<div className="vz-stages"><p><b>{format(done)}</b> / {format(total)} {unit}{rows.find(row=>row.state==='done')?.name}{note&&<span>{note}</span>}</p>
    <div className="vz-stages__bar" aria-hidden="true">{rows.map((row,index)=>row.value!>0&&<i key={index} data-state={row.state} style={{flex:row.value!}}/>)}</div>
    <ul>{rows.map((row,index)=><li key={index}><i data-state={row.state}/>{row.name}<b>{format(row.value)}</b></li>)}</ul></div>;
}
const minutes=(value:unknown)=>{const found=text(value).match(/(\d{1,2}):(\d{2})\s*$/);return found?Number(found[1])*60+Number(found[2]):null;};
export function readLanes(items:unknown) {
  const lanes=records(items).map(item=>({name:text(item.name),bars:records(item.bars).map(bar=>({start:minutes(bar.start),end:minutes(bar.end),state:state(bar.state),label:text(bar.label)})).filter(bar=>bar.start!==null&&bar.end!==null&&bar.end>bar.start) as {start:number;end:number;state:State;label:string}[]})).filter(lane=>lane.name);
  const all=lanes.flatMap(lane=>lane.bars);
  if(!all.length)return null;
  const from=Math.floor(Math.min(...all.map(bar=>bar.start))/60),to=Math.ceil(Math.max(...all.map(bar=>bar.end))/60),step=Math.max(1,Math.ceil((to-from)/6));
  return {lanes,from:from*60,to:to*60,hours:Array.from({length:Math.floor((to-from)/step)+1},(_,index)=>from+index*step)};
}
const clock=(value:number)=>`${Math.floor(value/60)}:${String(value%60).padStart(2,'0')}`;
// 一天的安排：每个位置一行，竖线是现在
export function Lanes({items,now}:{items:unknown;now:unknown}) {
  const data=readLanes(items),mark=minutes(now);
  if(!data)return null;
  const at=(value:number)=>(value-data.from)/(data.to-data.from)*100;
  return <div className="vz-lanes"><div className="vz-lanes__hours" aria-hidden="true"><div>{data.hours.map(hour=><span key={hour} data-near={mark!==null&&Math.abs(at(mark)-at(hour*60))<9||undefined} style={{left:`${at(hour*60)}%`}}>{hour}:00</span>)}</div></div>
    <ul>{data.lanes.map((lane,index)=><li key={index}><span>{lane.name}</span><div>{lane.bars.map((bar,order)=>{const said=`${bar.label&&bar.label+'，'}${clock(bar.start)}–${clock(bar.end)}，${STATES[bar.state]}`;return <i key={order} role="img" aria-label={said} title={said} data-state={bar.state} style={{left:`${at(bar.start)}%`,width:`${at(bar.end)-at(bar.start)}%`}}/>;})}</div></li>)}</ul>
    {mark!==null&&mark>=data.from&&mark<=data.to&&<div className="vz-lanes__now"><u style={{left:`${at(mark)}%`}}><span>现在 {clock(mark)}</span></u></div>}</div>;
}
export const readChecks=(items:unknown)=>records(items).map(item=>({name:text(item.name),done:item.done===true,date:text(item.date)})).filter(item=>item.name);
export function Checklist({items}:{items:unknown}) {
  return <ul className="vz-checks">{readChecks(items).map((item,index)=><li key={index} data-done={item.done||undefined}><i aria-hidden="true">{item.done&&<Check size={14} strokeWidth={1.75}/>}</i><span>{item.name}<span className="sr-only">{item.done?'，已完成':'，未完成'}</span></span><small>{item.date}</small></li>)}</ul>;
}
export const readGauges=(items:unknown)=>records(items).map(item=>({name:text(item.name),value:loose(item.value),target:loose(item.target),unit:text(item.unit),due:loose(item.due),tag:text(item.tag),tone:known(item.tone),facts:facts(item.facts)})).filter(item=>item.name&&item.value!==null);
const RADIUS=30,LENGTH=2*Math.PI*RADIUS;
// 几个同类对象各一格：有计划时画完成率圆环，短线是应到进度
export function Gauges({items}:{items:unknown}) {
  const rows=readGauges(items),due=rows.find(row=>row.due!==null)?.due;
  return !rows.length?null:<><div className="vz-gauges" style={{'--vz-count':Math.min(rows.length,4)} as CSSProperties}>{rows.map((row,index)=>{const rate=row.target?row.value!/row.target*100:null;return <article key={index}><header><h4>{row.name}</h4>{row.tag&&<Status label={row.tag} tone={row.tone}/>}</header>
    {rate===null?<p className="vz-gauges__value"><b>{format(row.value)}</b> {row.unit}</p>:<><div className="vz-gauges__ring"><svg viewBox="0 0 76 76" aria-hidden="true"><circle cx="38" cy="38" r={RADIUS}/>{rate>0&&<circle data-value cx="38" cy="38" r={RADIUS} strokeDasharray={`${clamp(rate)/100*LENGTH} ${LENGTH}`} transform="rotate(-90 38 38)"/>}{row.due!==null&&<line x1="38" y1="14" x2="38" y2="2" transform={`rotate(${clamp(row.due)*3.6} 38 38)`}/>}</svg><b>{format(rate,0)}<small>%</small></b></div>
      <p><b>{format(row.value)}</b> / {format(row.target)} {row.unit}</p></>}<Facts items={row.facts}/></article>;})}</div>
    {due!==null&&due!==undefined&&<p className="vz-gauges__note">圆环上的短线是应到进度 {format(due,1)}%</p>}</>;
}
