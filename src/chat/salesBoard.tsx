import {useContext,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type CSSProperties,type KeyboardEvent,type ReactNode} from 'react';
import {Calendar,Check,ChevronDown,CircleDollarSign,Package,ShoppingBag,User} from 'lucide-react';
import {bars,boardOf,falling,figures,groups,moment,percent,PERIODS,rate,remark,wan,type Board,type Department,type Figure,type Period,type Point,type Slots,type Summary} from './boardData';
import {fetchJson} from '../api';
import {Change} from './visualParts';
import {Frame,InStage} from './visualBoard';
import {lessMotion} from '../motion';
import {ReplyMessage} from './replyFiles';

const ICONS={total:CircleDollarSign,orders:Package,average:ShoppingBag,people:User};

// 换时段时大数字从旧值滚到新值；计时器保底，后台标签页里也会停在正确的数上
function Count({value}:{value:string}) {
  const node=useRef<HTMLSpanElement>(null),last=useRef(value);
  useLayoutEffect(()=>{
    const from=Number(last.current.replace(/,/g,'')),to=Number(value.replace(/,/g,'')),element=node.current!;
    if(last.current===value)return;
    last.current=value;
    if(lessMotion()||!Number.isFinite(from)||!Number.isFinite(to))return;
    const digits=(value.split('.')[1]??'').length,began=performance.now();let frame=0;
    const finish=()=>{cancelAnimationFrame(frame);element.textContent=value;};
    const step=(time:number)=>{
      const part=Math.min(1,Math.max(0,(time-began)/420)),eased=1-(1-part)**3;
      element.textContent=part===1?value:(from+(to-from)*eased).toLocaleString('zh-CN',{minimumFractionDigits:digits,maximumFractionDigits:digits});
      if(part<1)frame=requestAnimationFrame(step);
    };
    step(began);const timer=setTimeout(finish,480);
    return ()=>{clearTimeout(timer);finish();};
  },[value]);
  return <span ref={node}>{value}</span>;
}
function Figures({items,against,allowed=true}:{items:Figure[];against:string;allowed?:boolean}) {
  return <dl className="vz-figures" style={{'--vz-count':items.length} as CSSProperties}>{items.map(item=>{const Icon=ICONS[item.key];return <div key={item.key}><dt><i><Icon size={14} strokeWidth={1.75} aria-hidden="true"/></i>{item.name}</dt><dd><b><Count value={item.value}/><small>{item.unit}</small></b></dd>
    <dd>{item.change===null?<span>{allowed?`${against}没有可比的数`:'不与前期比较'}</span>:<><Change value={item.change} tone={Math.abs(item.change)<.05?undefined:item.change>0?'good':'bad'}/><span>较{against}</span></>}</dd></div>;})}</dl>;
}
const Bar=({value,top}:{value:number;top:number})=><div className="vz-track"><i style={{width:`${top>0?Math.max(0,value)/top*100:0}%`}}/></div>;
const Moved=({row,allowed=true}:{row:Department;allowed?:boolean})=>{if(!allowed)return <em>—</em>;const change=rate(row.value,row.base);return <em data-down={row.value<row.base||undefined}>{change===null?(row.value>0?'新增':'—'):percent(change)}</em>;};

// 按天是小方格，按周和按月是整根柱子；写数时每柱标出金额
function Plot({summary,items,grow,labels}:{summary:Summary;items:Point[];grow:boolean;labels?:boolean}) {
  const data=bars(summary,items),[at,setAt]=useState<number|null>(null),root=useRef<HTMLDivElement>(null),top=Math.max(...items.map(item=>item.value));
  const shown=at===null?null:data.bars[at],side=at!==null&&at>=data.bars.length/2;
  return <div ref={root} className="vz-days" data-labels={labels||undefined} data-grow={grow||undefined} data-solid={!data.cell||undefined} style={{'--vz-count':data.bars.length,'--vz-rows':data.rows} as CSSProperties} role="img" aria-label={`${data.title}：${data.bars.map(bar=>`${bar.name} ${wan(bar.value,top)} 万元`).join('；')}`} onPointerLeave={()=>setAt(null)}>
    {data.bars.map((bar,index)=><div key={index} data-open={bar.open||undefined} data-dim={at!==null&&at!==index||undefined} style={{'--vz-at':index} as CSSProperties} onPointerEnter={event=>{if(event.pointerType==='mouse'&&!labels)setAt(index);}} onClick={()=>{if(!labels)setAt(at===index?null:index);}}>
      <div>{data.cell?Array.from({length:bar.cells},(_,order)=><i key={order} style={{'--vz-cell':order} as CSSProperties}/>):<i style={{height:`calc((100% - ${labels?24:0}px) * ${bar.share})`}}/>}{labels&&<b data-none={!bar.value||undefined}>{bar.value?wan(bar.value,top):'–'}</b>}</div><span data-tick={bar.tick||undefined}>{labels||bar.tick?bar.label:''}{!labels&&bar.tick&&data.cell?' 日':''}</span></div>)}
    {shown&&<p className="vz-days__tip" style={side?{right:`${(1-at!/data.bars.length)*100}%`}:{left:`${(at!+1)/data.bars.length*100}%`}}><b>{shown.name}</b><span>实销<b>{wan(shown.value,top)} 万元</b></span><span>占合计<b>{summary.total>0?(shown.value/summary.total*100).toFixed(1):'0'}%</b></span>{shown.open&&<span>未结束</span>}</p>}
  </div>;
}
const Head=({title,note,children}:{title:string;note?:string;children?:ReactNode})=><div className="vz-board__head"><h4>{title}{note&&<small>{note}</small>}</h4>{children}</div>;
const SHOWN=8,PER_PAGE=16,PER_CHART=31;
type View={summary:Summary;items?:Point[];error?:string;retry:()=>void;grow:boolean;now:string};

function Overview({summary,items,error,retry,grow,now,all}:View&{all:()=>void}) {
  const allowed=summary.compare_allowed!==false,{departments,against,total}=summary,top=Math.max(0,...departments.map(row=>row.value)),down=allowed?falling(departments):[],rest=departments.slice(SHOWN),most=Math.max(0,...down.slice(0,4).map(row=>row.base));
  const chart=items&&bars(summary,items),sum=departments.reduce((value,row)=>value+row.value,0);
  return <><Figures items={figures(summary)} against={against} allowed={allowed}/>{!allowed&&<p className="vz-board__compare-note" role="note">比较口径说明：{summary.compare_reason||'当前口径不可比较'}；按系统比较许可，本看板不展示涨跌、差额与红绿趋势。</p>}<div className="vz-sales"><div className="vz-sales__plot"><Head title={chart?.title??(summary.period==='quarter'?'每周实销':summary.period==='year'?'每月实销':'每日实销')} note={chart?.cell?`每格 ${wan(chart.cell)} 万元`:chart?'万元':undefined}>{summary.open&&chart&&<span className="vz-board__key"><i/>未结束</span>}</Head>
      {items?<Plot key={summary.period} summary={summary} items={items} grow={grow}/>:<div className="vz-days vz-days--wait" role="status">{error?<button type="button" className="vz-board__button" onClick={retry}>没查到，点此重试</button>:'正在查每段的金额…'}</div>}</div>
    <div className="vz-sales__down">{allowed?<><Head title={`比${against}下降最多`}>{down.length>0&&<button type="button" onClick={all}>列出全部</button>}</Head>
      {down.length?<table><thead><tr><th>部门</th><th>{now}</th><th>{against}</th><th>差额</th><th>变化</th></tr></thead><tbody>{down.slice(0,4).map(row=><tr key={row.name}><td>{row.name}</td><td data-name={now}>{wan(row.value,most)} 万</td><td data-name={against}>{wan(row.base,most)} 万</td><td>{wan(row.value-row.base,most).replace('-','−')} 万</td><td data-down>{percent(rate(row.value,row.base))}</td></tr>)}</tbody></table>:<p>没有部门下降</p>}</>:<><Head title="前期对比已隐藏"/><p>当前期间不满足系统比较许可，不展示部门前期金额、差额与变化百分比。</p></>}</div>
    <div className="vz-sales__side"><Head title="部门排名" note={`共 ${departments.length} 个`}>{departments.length>0&&<button type="button" onClick={all}>列出全部</button>}</Head>
      <ol>{departments.slice(0,SHOWN).map((row,index)=><li key={index}><div><span>{row.name}</span><Moved row={row} allowed={allowed}/><b>{wan(row.value,top)}</b></div><Bar value={row.value} top={top}/></li>)}</ol>
      <dl>{rest.length>0&&<div><dt>其他 {rest.length} 个部门</dt><dd>{wan(rest.reduce((value,row)=>value+row.value,0),top)}</dd></div>}{Math.abs(total-sum)>=100&&<div><dt>未归到部门</dt><dd>{wan(total-sum,top)}</dd></div>}<div><dt>合计（万元）</dt><dd>{wan(total)}</dd></div></dl></div></div></>;
}
function Departments({summary,from,now}:{summary:Summary;from:number;now:string}) {
  const allowed=summary.compare_allowed!==false,rows=summary.departments.slice(from,from+PER_PAGE),top=Math.max(0,...summary.departments.map(row=>row.value)),half=Math.max(8,Math.ceil(rows.length/2));
  return <><Head title="全部部门" note={`共 ${summary.departments.length} 个，单位万元`}/><div className="vz-all">{[rows.slice(0,half),rows.slice(half)].map((part,side)=>part.length>0&&<table key={side}><thead><tr><th/><th>部门</th><th/><th>{now}</th>{allowed&&<><th>{summary.against}</th><th>变化</th></>}</tr></thead><tbody>{part.map((row,index)=><tr key={index}><td>{from+side*half+index+1}</td><td>{row.name}</td><td><Bar value={row.value} top={top}/></td><td>{wan(row.value,top)}</td>{allowed&&<><td>{wan(row.base,top)}</td><td><Moved row={row} allowed={allowed}/></td></>}</tr>)}</tbody></table>)}</div></>;
}
function Days({summary,items,error,retry,grow}:View) {
  const parts=items?groups(summary,items):[],title=items?bars(summary,items).title:'每段实销';
  return <><Head title={title} note="万元">{summary.open&&items&&<span className="vz-board__key"><i/>未结束</span>}</Head>
    {items?<><dl className="vz-weeks" style={{'--vz-count':parts.length} as CSSProperties}>{parts.map((part,index)=><div key={index}><dt>{part.name}</dt><dd>{wan(part.value,Math.max(...parts.map(item=>item.value)))}<small>万元</small></dd></div>)}</dl><Plot key={summary.period} summary={summary} items={items} grow={grow} labels/></>
      :<div className="vz-days vz-days--wait">{error?<button type="button" className="vz-board__button" onClick={retry}>没查到，点此重试</button>:'正在查每段的金额…'}</div>}</>;
}

// 时段菜单：没查好的变灰转圈；点了就等着，查到自动换；关上菜单就不等了
function Periods({value,slots,onPick,onRetry}:{value:Period;slots:Slots;onPick:(period:Period)=>void;onRetry:(period:Period)=>void}) {
  const [open,setOpen]=useState(false),[want,setWant]=useState<Period|null>(null),root=useRef<HTMLDivElement>(null);
  const shut=()=>{setOpen(false);setWant(null);};
  const button=()=>root.current?.querySelector('button')?.focus({preventScroll:true});
  const arrived=want&&slots[want]?.state==='ready';
  useEffect(()=>{if(!arrived||!want)return;onPick(want);setOpen(false);setWant(null);root.current?.querySelector('button')?.focus({preventScroll:true});},[arrived,want,onPick]);
  useEffect(()=>{if(!open)return;
    const outside=(event:globalThis.PointerEvent)=>{if(!root.current?.contains(event.target as Node))shut();};
    document.addEventListener('pointerdown',outside);return ()=>document.removeEventListener('pointerdown',outside);},[open]);
  useEffect(()=>{if(open)root.current?.querySelector<HTMLElement>('[aria-checked=true]')?.focus({preventScroll:true});},[open]);
  const keys=(event:KeyboardEvent)=>{
    if(!open)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();shut();button();}
    const step=event.key==='ArrowDown'?1:event.key==='ArrowUp'?-1:0;
    if(step){event.preventDefault();const all=[...root.current!.querySelectorAll<HTMLElement>('[role=menuitemradio]')];all[(all.indexOf(document.activeElement as HTMLElement)+step+all.length)%all.length]?.focus();}
  };
  const pick=(period:Period)=>{
    const slot=slots[period];
    if(slot?.state==='ready'){if(period!==value)onPick(period);shut();button();return;}
    if(slot?.state==='failed')onRetry(period);
    setWant(period);
  };
  return <div ref={root} className="vz-periods" onKeyDown={keys}><button type="button" className="vz-board__button" aria-haspopup="menu" aria-expanded={open} onClick={()=>open?shut():setOpen(true)}><Calendar size={14} strokeWidth={1.75} aria-hidden="true"/>{PERIODS.find(item=>item.id===value)!.name}<ChevronDown size={14} strokeWidth={1.75} aria-hidden="true"/></button>
    {open&&<div role="menu" aria-label="换时段">{PERIODS.map(({id,name})=>{const slot=slots[id],state=id===value?'now':slot?.state??'loading';return <button key={id} type="button" role="menuitemradio" aria-checked={id===value} data-state={state} data-want={want===id||undefined} onClick={()=>pick(id)}>{name}{state==='now'?<Check size={14} strokeWidth={1.75} aria-hidden="true"/>:state==='loading'?<small><i aria-hidden="true"/>加载中</small>:state==='failed'&&<small>没查到，点此重试</small>}</button>;})}</div>}</div>;
}

const none=()=>()=>{},empty:Slots={};
export function SalesBoard({period:first,department}:{period:Period;department:string}) {
  const {id,pending}=useContext(ReplyMessage),board:Board|null=id?boardOf(id,department,fetchJson):null;
  const slots=useSyncExternalStore(board?.watch??none,board?.read??(()=>empty)),[period,setPeriod]=useState(first),[grow,setGrow]=useState(false);
  useEffect(()=>{board?.start(first);},[board,first]);
  const slot=slots[period],summary=slot?.summary,retry=()=>{if(period===first)board?.start(first);else void board?.load(period);};
  if(!summary){
    const state=pending||board&&slot?.state!=='failed'?'正在准备销售看板…':board?null:'销售看板请到原会话里查看。';
    return <Frame title="销售看板" pages={1} page={()=>null} busy>{()=><div className="vz-board__wait" role="status">{state??<>{slot?.error}<button type="button" className="vz-board__button" onClick={retry}>没查到，点此重试</button></>}</div>}</Frame>;
  }
  const now=PERIODS.find(item=>item.id===period)!.name,view:View={summary,items:slot.items,error:slot.state==='failed'?slot.error:undefined,retry,grow,now};
  const lists=Math.max(1,Math.ceil(summary.departments.length/PER_PAGE)),charts=Math.max(1,Math.ceil((slot.items?.length??0)/PER_CHART));
  const page=(index:number)=>index===0?<InPage {...view}/>:index<=lists?<Departments summary={summary} from={(index-1)*PER_PAGE} now={now}/>:<Days {...view}/>;
  return <Frame title={`${summary.title}销售看板`} scope={summary.scope} asOf={moment(summary.as_of)} note={remark(summary,slot.items)} pages={1+lists+charts} page={page}
    menu={<Periods value={period} slots={slots} onPick={next=>{setGrow(true);setPeriod(next);}} onRetry={next=>void board!.load(next)}/>}>{open=><Overview {...view} all={()=>open(1)}/>}</Frame>;
}
function InPage(view:View){const stage=useContext(InStage)!;return <Overview {...view} all={()=>stage.go(1)}/>;}
