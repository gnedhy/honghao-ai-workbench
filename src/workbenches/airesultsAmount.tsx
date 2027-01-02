// 概览里的「AI 成果」：几个总数和一张折线。累计按期看，选一期就按天看，虚线是上一期。
import {useLayoutEffect,useRef,useState} from 'react';
import {Panel} from '../components/Pop';
import {useAir,type AirHistory} from './airesultsData';
import {mmdd,Picks} from './airesultsKit';
import {FilterButton,monthText} from './airesultsRanking';

const path=(points:[number,number][])=>points.map(([x,y],i)=>`${i?'L':'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
type Series={/** 横轴上的字，和要写出来的几格 */names:string[];a:number[];b:number[];a_name:string;b_name:string;daily:boolean;label:string};
function Lines({s}:{s:Series}){
 const box=useRef<HTMLDivElement>(null),[wide,setWide]=useState(0),[at,setAt]=useState<number|null>(null);
 useLayoutEffect(()=>{const element=box.current!,watch=new ResizeObserver(()=>setWide(Math.round(element.clientWidth)));setWide(Math.round(element.clientWidth));watch.observe(element);return()=>watch.disconnect();},[]);
 const n=s.names.length,h=wide<400?190:206,top=Math.max(1,...s.a,...s.b),step=[1,2,5,10,20,50,100,200,500].find(v=>top/v<=4)??1000,max=Math.ceil(top*1.08/step)*step;
 const left=32,right=wide<400?16:30,high=24,low=h-28,pad=s.daily?8:24,x=(i:number)=>left+pad+(n<2?(wide-right-left-pad*2)/2:(wide-right-left-pad*2)*i/(n-1)),y=(v:number)=>low-(low-high)*v/max;
 const pa=s.a.map((v,i)=>[x(i),y(v)] as [number,number]),pb=s.b.map((v,i)=>[x(i),y(v)] as [number,number]),la=s.a.length-1,lb=s.b.length-1,cell=n<2?wide:x(1)-x(0);
 // 横轴写得下几格就写几格
 const every=Math.max(1,Math.ceil((s.daily?62:44)/Math.max(1,cell))),ticks=s.names.flatMap((_,i)=>i%every===0?[i]:[]);
 const mark=(i:number)=>{const v=s.b[i],up=s.daily&&v>=(s.a[i]??s.a[la]??0),near=!up&&y(v)+20>low-4;return {x:x(i)+(near?8:0),y:y(v)+(near?4:up?-10:20),textAnchor:near?'start' as const:'middle' as const};};
 return <div ref={box} className="aw-line" onPointerLeave={()=>setAt(null)}>{wide>40&&<svg width={wide} height={h} viewBox={`0 0 ${wide} ${h}`} role="img" aria-label={s.label}>
  <defs><linearGradient id="aw-under" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--ds-accent)" stopOpacity=".26"/><stop offset="1" stopColor="var(--ds-accent)" stopOpacity="0"/></linearGradient></defs>
  {Array.from({length:Math.round(max/step)+1},(_,i)=>i*step).map(v=><g key={v}><path className="is-grid" d={`M${left} ${y(v)}H${wide-right}`}/><text x={left-9} y={y(v)+4} fontSize={12} textAnchor="end">{v}</text></g>)}
  {pa.length>1&&<path d={`${path(pa)}L${x(la)} ${low}L${x(0)} ${low}Z`} fill="url(#aw-under)"/>}
  {pb.length>1&&<path className="is-b" data-daily={s.daily||undefined} d={path(pb)}/>}{pa.length>1&&<path className="is-a" d={path(pa)}/>}
  {at!=null&&at<=Math.max(la,lb)&&<path className="is-at" d={`M${x(at)} 20V${low}`}/>}
  {!s.daily&&pb.map(([cx,cy],i)=><circle key={i} className="is-b" cx={cx} cy={cy} r={3.5}/>)}
  {pa.map(([cx,cy],i)=>(!s.daily||i===la)&&<circle key={i} className="is-a" cx={cx} cy={cy} r={i===la?6:4.5}/>)}
  {pa.map(([cx,cy],i)=>(!s.daily||i===la)&&<text key={i} className={i===la?'is-last':'is-mid'} x={cx} y={cy-12} fontSize={i===la?15:13} textAnchor="middle">{s.a[i]}</text>)}
  {lb>=0&&(s.daily||s.b[lb]!==s.a[lb])&&<text className="is-mid" {...mark(lb)} fontSize={13}>{s.b[lb]}</text>}
  {ticks.map(i=><text key={i} x={x(i)} y={h-6} fontSize={13} textAnchor="middle">{s.names[i]}</text>)}
  {s.names.map((name,i)=><rect key={name} x={x(i)-cell/2} y={0} width={cell} height={h} fill="transparent" onPointerEnter={()=>setAt(i)}/>)}</svg>}
  {at!=null&&(s.a[at]!=null||s.b[at]!=null)&&<div className="aw-line__tip" style={{left:Math.min(wide-116,x(at)+12)}}><small>{s.names[at]}</small>{s.a[at]!=null&&<span>{s.a_name}<b>{s.a[at]}</b></span>}{s.b[at]!=null&&<span>{s.b_name}<b>{s.b[at]}</b></span>}</div>}
 </div>;
}

const SPAN=6;
export function Amount(){
 const air=useAir(),{history,library}=air.overview,[picked,setPicked]=useState(''),[panel,setPanel]=useState(false);
 const at=history.findIndex(row=>row.id===picked),one:AirHistory|undefined=history[at],prev=history[at-1],sum=(rows:AirHistory[],key:'submitted'|'awarded')=>rows.reduce((n,row)=>n+(row[key]??0),0);
 let series:Series,figures:[string,number|string,string][];
 if(one){
  const days=Math.max(one.daily.length,prev?.daily.length??0,1),names=Array.from({length:days},(_,i)=>`第 ${i+1} 天`);
  series={names,a:one.daily,b:prev?.daily??[],a_name:monthText(one.id),b_name:prev?monthText(prev.id):'',daily:true,label:`${monthText(one.id)}提报到 ${one.submitted} 项`};
  const close=air.periods.find(p=>p.id===one.id)?.closes_at;
  figures=[['提报',one.submitted,'项'],prev?['上一期',prev.submitted,'项']:['上一期','没有',''],['提报的人',one.submitters,'人'],one.awarded!=null?['获奖',one.awarded,'项']:close?['截止',mmdd(close),'']:['获奖','还没公布','']];
 }else{
  const shown=history.slice(-SPAN),from=history.length-shown.length,out=shown.filter(row=>row.published).length;
  const a=shown.map((_,i)=>sum(history.slice(0,from+i+1),'submitted')),b=shown.slice(0,shown.map(row=>row.published).lastIndexOf(true)+1).map((_,i)=>sum(history.slice(0,from+i+1),'awarded'));
  series={names:shown.map(row=>monthText(row.id)),a,b:out?b:[],a_name:'提报',b_name:'获奖',daily:false,label:`累计提报 ${a.join('、')} 项，累计获奖 ${b.join('、')} 项`};
  figures=[['一共提报',sum(history,'submitted'),'项'],['获奖',library.awarded,'项'],['案例库里',library.total,'项'],['办完了',history.filter(row=>row.published).length,'期']];
 }
 return <section className="aw-box aw-amount"><h3>AI 成果{history.length>0&&<span className="aw-legend"><span><i/>{series.a_name}</span>{series.b.length>0&&<span><i className="is-b" data-daily={series.daily||undefined}/>{series.b_name}</span>}</span>}<FilterButton count={one?1:0} onClick={()=>setPanel(true)}/></h3>
  <div className="aw-totals">{figures.map(([name,n,unit])=><span key={name}>{name}<b className={typeof n==='string'?'is-text':'aw-num'}>{n}{unit&&<small>{unit}</small>}</b></span>)}</div>
  {history.length?<Lines s={series}/>:<p className="aw-note">有人提报后，这里显示每期的数量。</p>}
  {panel&&<Panel bare title="筛选" width={312} clear=".aw-amount" className="aw-pop" onClose={()=>setPanel(false)}><b>哪一期</b><Picks label="哪一期" on={picked} onPick={setPicked} options={[{id:'',label:'累计'},...[...history].reverse().map(row=>({id:row.id,label:monthText(row.id)}))]}/></Panel>}
 </section>;
}
