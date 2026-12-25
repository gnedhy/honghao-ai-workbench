// 由设计预览 previews/ai-results/main.tsx 迁入；数据来自 airesultsData 的 useAir()。
import {Fragment,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {Pause,Play,Presentation,ClipboardCheck,Megaphone,ArrowRight,CalendarDays,ChevronLeft,Clock,ChevronRight,ClipboardList,MessageSquareReply,FileText,FileUp,Inbox,Library,PenLine,Settings,Trophy,Upload,Users,ChevronDown} from 'lucide-react';
import type {LucideIcon} from 'lucide-react';
import {HelpHint} from '../components/HelpHint';
import {UserAvatar} from '../components/UserAvatar';
import {SegmentedControl} from '../components/SegmentedControl';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState} from '../components/WorkbenchLayout';
import {NewsBadge} from '../components/NewsBadge';
import {useNews,useShown} from '../workbenchNews';
import './airesults.css';
import {Case,Page,Role,Stage,STAGE_META,casesOf,Tier,mainForm} from './airesultsCommon';
import {ICON_BY_NAME} from './airesultsPlaybook';
import {fullLabel,useAir,getAir,isOpen,daysLeft,shortTime,type AirPeriod} from './airesultsData';

/* ---------- 日期：一律按东八区 ---------- */
const DAY=86400000, TZ=8*3600000;
const dayNo=(v:string|number)=>Math.floor((new Date(v).getTime()+TZ)/DAY);
const dateOf=(n:number)=>new Date(n*DAY).getUTCDate();
const dayText=(n:number)=>{const d=new Date(n*DAY);return `${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`;};
const cnParts=(v:string)=>{const d=new Date(new Date(v).getTime()+TZ);return {m:d.getUTCMonth()+1,d:d.getUTCDate(),wk:'日一二三四五六'[d.getUTCDay()],time:`${String(d.getUTCHours()).padStart(2,'0')}:${String(d.getUTCMinutes()).padStart(2,'0')}`};};
/** 「12 月 20 日 周日 23:59」 */
const cnDate=(v:string,withTime=true)=>{const p=cnParts(v);return `${p.m} 月 ${p.d} 日 周${p.wk}`+(withTime?` ${p.time}`:'');};
/** 提报期：第一天、最后一天（日序号）、总天数、今天是第几天（未开始时 ≤0）。 */
export const spanOf=(period:AirPeriod)=>{const first=dayNo(period.opens_at),close=Math.max(first,dayNo(period.closes_at));return {first,close,total:close-first+1,today:dayNo(Date.now())-first+1};};
const last=(a:number[])=>a.length?a[a.length-1]:0;

/* ---------- 给其他页面保留的同名导出：原来是示例常量，现在从真实数据算 ---------- */
/** 当前期逐日累计提报数。 */
export const DEC_CUM=()=>getAir().overview.current.daily;
/** 上一期逐日累计提报数；没有上一期时为空。 */
export const NOV_CUM=()=>getAir().overview.previous?.daily??[];
/** 某一期（不给则全部已入库）各部门的成果数，多的在前。 */
export const NOV_DEPTS=(period?:string):[string,number][]=>{const m=new Map<string,number>();casesOf(period).forEach(c=>{const k=c.dept||'未填部门';m.set(k,(m.get(k)??0)+1);});return [...m].sort((a,b)=>b[1]-a[1]);};
/** 某一期（不给则全部）各评分维度的平均得分；评分只有评审人拿得到，拿不到时为空。 */
export const DIMS=(period?:string)=>{const list=casesOf(period).filter(c=>c.rubric.length);const m=new Map<string,[number,number]>();
 list.forEach(c=>c.rubric.forEach(r=>{const x=r.match(/^(.*) (\d+(?:\.\d+)?)\/(\d+)$/);if(x){const v=m.get(x[1])??[0,+x[3]];v[0]+=+x[2]/list.length;m.set(x[1],v);}}));
 return [...m].map(([k,[avg,max]])=>({k,avg,max,pct:max?avg/max:0}));};
/** 中心：部门路径的第一段；路径为空时用部门自己。 */
// 路径是「公司 / 中心 / 部门」：中心取第二段；只有一段或没有路径时用部门自己。
// 公司下直接挂的职能部门合成「职能中心」，名单与后端 FUNCTION_DEPARTMENTS 一致
const FUNCTION_DEPTS=['总经办','财务部','人事行政部','采购部','IT部'];
// 「其他」（未分配人员）和宏昊生物不进中心、部门榜，个人榜照常；名单与后端 UNGROUPED_DEPARTMENTS 一致
const UNGROUPED=['其他','宏昊生物'];
const pathParts=(path:string)=>path.split(' / ').map(part=>part.trim()).filter(Boolean);
export const centerOf=(path:string,dept:string)=>{const parts=pathParts(path),top=parts[1]||parts[0]||dept||'未填部门';return FUNCTION_DEPTS.includes(top)?'职能中心':top;};
/** 折线下的渐变，只在深色下用，见 airesults.css */
const TrendFade=()=><defs><linearGradient id="air-trend-fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopOpacity=".4"/><stop offset="1" stopOpacity=".03"/></linearGradient></defs>;
const unitOf=(path:string,dept:string)=>{const parts=pathParts(path);return (FUNCTION_DEPTS.includes(parts[1])?parts[1]:parts[2])||dept||'未填部门';};
/** 中心下的部门：职能中心按职能部门本身算，其余中心取路径第三段。 */
/** 部门 → 中心，取自榜单和案例库里出现过的部门。 */
export const CENTER_OF=():Record<string,string>=>{const m:Record<string,string>={};const air=getAir();
 air.overview.leaderboard.forEach(r=>{if(r.department)m[r.department]=centerOf(r.department_path,r.department);});
 air.cases.forEach(c=>{if(c.dept&&!m[c.dept])m[c.dept]=centerOf(c.deptPath,c.dept);});return m;};

// 「项目启动以来」：首期开始日期放在悬停说明里，成果数量与排行榜共用
export function SinceStart(){
 const first=useAir().periods.reduce<string>((a,p)=>!a||p.opens_at<a?p.opens_at:a,'');
 if(!first)return <>项目启动以来</>;
 const d=new Date(new Date(first).getTime()+TZ);
 return <>项目启动以来<HelpHint detail={`首期 ${d.getUTCFullYear()} 年 ${d.getUTCMonth()+1} 月 ${d.getUTCDate()} 日开始`}/></>;
}

/* ---------- 排行榜：中心／部门／个人；可按提报数或获奖数排，另一项作为名称后的小标记 ---------- */
export type Entry={owner:string;dept:string;center:string;unit?:string;n:number;won:number};
export type BoardRow={key:string;rank:number;name:string;sub?:string;n:number;won:number;depts:Set<string>};
export type BoardSort='提报'|'获奖';
export function rankBy(list:Entry[],key:(e:Entry)=>string,sort:BoardSort,name:(e:Entry)=>string=key,sub?:(e:Entry)=>string):BoardRow[]{
 const m=new Map<string,BoardRow>();
 list.forEach(e=>{const k=key(e);const r=m.get(k)??{key:k,rank:0,name:name(e),sub:sub?.(e),n:0,won:0,depts:new Set<string>()};r.n+=e.n;r.won+=e.won;r.depts.add(e.unit??e.dept);m.set(k,r);});
 const v=(r:BoardRow)=>sort==='提报'?r.n:r.won;
 // 按获奖时只列有获奖的；次序先看主口径，再看另一项
 const rows=[...m.values()].filter(r=>v(r)>0).sort((a,b)=>v(b)-v(a)||(sort==='提报'?b.won-a.won:b.n-a.n)||a.name.localeCompare(b.name,'zh'));
 // 主口径数值相同并列同一名次
 rows.forEach((r,i)=>{r.rank=i>0&&v(rows[i-1])===v(r)?rows[i-1].rank:i+1;});
 return rows;
}
export function Leaderboard(){
 const air=useAir(), sizes=air.overview.center_sizes;
 // ''＝历史累计（接口给的榜单）；选了已公布的期次时按该期入库成果统计
 const [picked,setRange]=useState('');
 const [sort,setSort]=useState<BoardSort>('提报');
 const byWon=sort==='获奖';
 const period=air.casePeriods.find(p=>p.id===picked)??null, range=period?.id??'';
 const dept=(d:string)=>d||'未填部门';
 const list:Entry[]=period?air.cases.filter(c=>c.period===period.id).map(c=>({owner:c.owner,dept:dept(c.dept),center:centerOf(c.deptPath,c.dept),unit:unitOf(c.deptPath,c.dept),n:1,won:c.tier?1:0}))
  :air.overview.leaderboard.map(r=>({owner:r.owner_name,dept:dept(r.department),center:centerOf(r.department_path,r.department),unit:unitOf(r.department_path,r.department),n:r.submitted,won:r.awarded}));
 const grouped=list.filter(e=>!UNGROUPED.includes(e.center));
 const boards:[string,BoardRow[]][]=[['中心',rankBy(grouped,e=>e.center,sort)],['部门',rankBy(grouped,e=>e.dept,sort)],['个人',rankBy(list,e=>e.owner+'|'+e.dept,sort,e=>e.owner,e=>e.dept)]];
 const metric=byWon?'按获奖数':'按提报数';
 const none=boards.every(([,rows])=>!rows.length);
 return <Panel title="排行榜" eyebrow={period?`${fullLabel(period)} · ${metric}`:<><SinceStart/> · {metric}</>} className="air-panel--board" meta={<div className="air-board__controls"><SegmentedControl value={sort} options={['提报','获奖'] as const} onChange={setSort} label="排名口径"/><div className="air-range" role="group" aria-label="统计范围">
   <button type="button" className={!range?'is-active':''} aria-pressed={!range} onClick={()=>setRange('')}>历史累计</button>
   {air.casePeriods.length>0&&<WorkbenchOptionMenu className={'air-range__menu'+(range?' is-active':'')} label="选择期次" value={range} options={air.casePeriods.map(p=>({value:p.id,label:p.label}))} onSelect={setRange} display={period?period.label:'期次'}/>}
  </div></div>}>
  {none?<p className="air-panel__note air-board__empty">{byWon?`${period?period.label:'目前'}还没有公布获奖结果，公布后按获奖数排名。`:'还没有提报，有人提报后这里按数量排名。'}</p>
  :<div className="air-boards">{boards.map(([title,rows])=>{const max=Math.max(...rows.map(r=>byWon?r.won:r.n),1);return <section key={title} className={'air-board'+(title==='中心'?' air-board--center':'')} aria-label={title+'排行'}>
   <h4>{title}</h4>
   {/* 每行：名次｜名称（另一口径作小标记跟在后面）｜主口径数值；横条在名称下方通到右侧 */}
   <ol>{rows.slice(0,5).map(r=><li key={r.key} className={r.rank===1?'is-first':r.rank<=3?'is-top':''}>
    <span className="air-board__rank num">{r.rank}</span>
    <span className="air-board__name"><strong>{r.name}</strong>{r.sub&&<small>{r.sub}</small>}{byWon?<span className="air-board__won air-board__won--n" title={'提报 '+r.n+' 项'}><FileUp size={14} strokeWidth={1.75} aria-hidden="true"/><span className="num">{r.n}</span><span className="sr-only">项提报</span></span>
     :r.won>0&&<span className="air-board__won" title={'获奖 '+r.won+' 项'}><Trophy size={14} strokeWidth={1.75} aria-hidden="true"/><span className="num">{r.won}</span><span className="sr-only">项获奖</span></span>}</span>
    <span className="num air-board__n" title={(byWon?'获奖 ':'提报 ')+(byWon?r.won:r.n)+' 项'}>{byWon?r.won:r.n}</span>
    {/* 中心多一行参与部门数：中心行数少，行高拉开后三栏底部对齐 */}
    {title==='中心'&&<span className="air-board__meta">参与部门 <span className="num">{r.depts.size}/{Math.max(sizes?.[r.name]??0,r.depts.size)}</span></span>}
    <div className="air-bar air-board__bar" aria-hidden="true"><i style={{width:`${(byWon?r.won:r.n)/max*100}%`}}/></div>
   </li>)}</ol>
  </section>;})}</div>}
 </Panel>;
}

// 图表画布：量宽和高。卡片被同排的另一张卡撑高时，图表铺满剩下的高度；最矮 minH，由 CSS 先占位
export function useSize(init:number){
 const ref=useRef<HTMLDivElement>(null);const [size,setSize]=useState({w:init,h:0});
 useEffect(()=>{const el=ref.current;if(!el)return;const ro=new ResizeObserver(([e])=>setSize({w:Math.round(e.contentRect.width),h:Math.round(e.contentRect.height)}));ro.observe(el);return ()=>ro.disconnect();},[]);
 return [ref,size.w,size.h] as const;
}
export function useWidth(init:number){
 const ref=useRef<HTMLDivElement>(null);const [w,setW]=useState(init);
 useEffect(()=>{const el=ref.current;if(!el)return;const ro=new ResizeObserver(([e])=>setW(Math.round(e.contentRect.width)));ro.observe(el);return ()=>ro.disconnect();},[]);
 return [ref,w] as const;
}

// 单期：提报期的逐日累计，可叠加上一期作对比。days＝提报期总天数（不给时取两条线里较长的一条）
export function TrendChart({cur,curLabel,prev,prevLabel,days}:{cur:number[];curLabel:string;prev?:number[];prevLabel?:string;days?:number}){
 const [hover,setHover]=useState<number|null>(null);
 const [box,bw,bh]=useSize(720);const w=Math.max(280,bw);
 if(prev&&!prev.length)prev=undefined;
 const N=Math.max(days??0,cur.length,prev?.length??0,2), E=N-1;
 const top=Math.max(0,...cur,...(prev??[])), max=Math.max(40,Math.ceil((top+8)/20)*20), step=max/4;
 // 有图例那一行时图表最矮再减 16px，切换期次时卡片高度不变
 const minH=(w<480?180:248)-(prev?16:0),W=w,H=Math.max(minH,bh),L=28,R=w<480?12:20,T=12,B=26;
 const x=(i:number)=>L+i*(W-L-R)/E, y=(v:number)=>T+(H-T-B)*(1-v/max);
 const path=(vals:number[])=>vals.map((v,i)=>`${i?'L':'M'}${x(i)},${y(v)}`).join('');
 const today=cur.length-1, has=today>=0;
 const prevAt=(i:number)=>prev?prev[Math.min(i,prev.length-1)]:0;
 const ticks=[...new Set((w<480?[0,.5,1]:[0,.25,.5,.75,1]).map(f=>Math.floor(E*f)))];
 return <div className="air-trend">
  {prev&&<div className="air-trend__key" aria-hidden="true"><span><i/>{curLabel}</span><span className="is-prev"><i/>{prevLabel}</span></div>}
  <div className="air-trend__plot" ref={box} style={{minHeight:minH}}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${curLabel}提报期逐日累计提交${prev?'，与'+prevLabel+'对比':''}`} onMouseLeave={()=>setHover(null)}>
   {[0,1,2,3,4].map(k=>k*step).map(v=><g key={v}><line x1={L} x2={W-R} y1={y(v)} y2={y(v)} className="air-trend__grid"/><text x={L-6} y={y(v)+4} textAnchor="end" className="air-trend__tick">{v}</text></g>)}
   {ticks.map(i=><text key={i} x={x(i)} y={H-6} textAnchor="middle" className="air-trend__tick">第{i+1}天</text>)}
   {/* 同期对比：上期是一条浅灰虚线，和本期一起画出；今天这一天在上期线上放一个空心点，气泡里直接写比同期多/少几项 */}
   {prev&&<g className="air-trend__draw"><path d={path(prev)} className="air-trend__line air-trend__line--prev"/></g>}
   {has&&<g className="air-trend__draw"><TrendFade/>
   <path d={`${path(cur)}L${x(today)},${y(0)}L${x(0)},${y(0)}Z`} className="air-trend__area"/>
   <path d={path(cur)} className="air-trend__line"/>
   </g>}
   {has&&today<E&&<line x1={x(today)} x2={x(today)} y1={T} y2={H-B} className="air-trend__today"/>}
   {has&&prev&&<circle cx={x(Math.min(today,prev.length-1))} cy={y(prevAt(today))} r="3.5" className="air-trend__ghost"/>}
   {has&&<circle cx={x(today)} cy={y(cur[today])} r="4" className="air-trend__dot"/>}
   {/* 上期终点：虚线末端一个空心点，左侧右对齐写「上期 + 总数」，不用气泡，避免压到卡片右边 */}
   {prev&&today<=E-5&&(()=>{const v=last(prev),ex=x(prev.length-1),ey=y(v);return <g className="air-trend__end"><circle cx={ex} cy={ey} r="3" className="air-trend__ghost"/><text x={ex-8} y={ey+4} textAnchor="end">{prevLabel} <tspan className="num">{v}</tspan></text></g>;})()}
   {has&&(()=>{const n=cur[today],lx=x(today),diff=prev?n-prevAt(today):null,dt=diff===null?'':(today<E?'比同期 ':'比上期 ')+(diff>0?'+':diff<0?'−':'±')+Math.abs(diff);
    const bw=String(n).length*10+64+(dt?dt.length*11+14:0),cx=Math.min(Math.max(lx,L+bw/2),W-2-bw/2),top=Math.min(y(n),prev?y(prevAt(today)):y(n));
    return <g className="air-trend__callout" transform={`translate(${cx} ${top-12})`}><rect x={-bw/2} y={-26} width={bw} height={24} rx={12}/><path d={`M${lx-cx-5} -2 L${lx-cx} 4 L${lx-cx+5} -2 Z`}/><text x={0} y={-9} textAnchor="middle"><tspan className="air-trend__callout-num">{n}</tspan><tspan dx={3}>个成果</tspan>{dt&&<tspan dx={8} className={'air-trend__callout-diff'+(diff!>=0?' is-up':'')}>{dt}</tspan>}</text></g>;})()}
   {hover!==null&&<line x1={x(hover)} x2={x(hover)} y1={T} y2={H-B} className="air-trend__cross"/>}
   {Array.from({length:N},(_,i)=><rect key={i} x={x(i)-(W-L-R)/E/2} y={T} width={(W-L-R)/E} height={H-T-B} fill="transparent" onMouseEnter={()=>setHover(i)}/>)}
  </svg></div>
  {hover!==null&&<div className="air-tip" style={{left:`${x(hover)/W*100}%`}}><strong>第 {hover+1} 天</strong><span>{curLabel} <b className="num">{cur[hover]??'—'}</b></span>{prev&&<span>{prevLabel} <b className="num">{prev[hover]??'—'}</b></span>}</div>}
 </div>;
}

// 启动以来：各期提报期首尾相接的累计提报数，期与期之间用分隔线和期名区分。
// 接口只给当前期和上一期的逐日数字；更早各期的总数合成 base，从它往上接着画
/** first：该期第一天的日序号，横轴和悬停提示按它换算成日期 */
export type AccumSeries={label:string;daily:number[];days?:number;first?:number};
/** marks：图上要标出的日子（如共享会），day 是日序号 */
export function AccumChart({series,base=0,marks=[]}:{series:AccumSeries[];base?:number;marks?:{day:number;label:string;shared?:number}[]}){
 const [hover,setHover]=useState<number|null>(null);
 const [box,bw,bh]=useSize(720);const w=Math.max(280,bw);
 const size=series.map(s=>Math.max(s.daily.length,s.days??0,1));
 // 各期都有起始日期时按真实日历排：期与期之间的空档照实际天数留出；否则各期首尾相接
 const dated=series.length>0&&series.every(s=>s.first!=null), origin=dated?Math.min(...series.map(s=>s.first!)):0;
 const start=dated?series.map(s=>s.first!-origin):size.map((_,p)=>size.slice(0,p).reduce((a,b)=>a+b,0));
 const pts:{v:number;p:number;d:number}[]=[];let sum=base;
 series.forEach((s,p)=>{s.daily.forEach((v,d)=>pts.push({v:sum+v,p,d}));sum+=last(s.daily);});
 if(!pts.length)return <div className="air-trend"><EmptyState icon={Inbox} title="还没有提报数据" compact>有人提报后，这里显示累计数量。</EmptyState></div>;
 const slots=dated?Math.max(...series.map((_,p)=>start[p]+size[p])):size.reduce((a,b)=>a+b,0), total=sum;
 const max=Math.max(40,Math.ceil((total+8)/20)*20), step=max/4;
 const minH=w<480?180:248,W=w,H=Math.max(minH,bh),L=28,R=w<480?12:20,T=12,B=26;
 const x=(i:number)=>L+(i+.5)*(W-L-R)/slots, y=(v:number)=>T+(H-T-B)*(1-v/max);
 const idx=(p:number,d:number)=>start[p]+d;
 const line=pts.map((q,i)=>`${i?'L':'M'}${x(idx(q.p,q.d))},${y(q.v)}`).join('');
 const end=pts[pts.length-1], lx=x(idx(end.p,end.d)), fx=x(idx(pts[0].p,pts[0].d));
 const add=last(series[series.length-1].daily), dt=`本期 +${add}`, mw=String(total).length*10+64+dt.length*11+14, mcx=Math.min(Math.max(lx,L+mw/2),W-2-mw/2);
 return <div className="air-trend">
  <div className="air-trend__plot" ref={box} style={{minHeight:minH}}><svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`启动以来累计提报 ${total} 项`} onMouseLeave={()=>setHover(null)}>
   {[0,1,2,3,4].map(k=><g key={k}><line x1={L} x2={W-R} y1={y(k*step)} y2={y(k*step)} className="air-trend__grid"/><text x={L-6} y={y(k*step)+4} textAnchor="end" className="air-trend__tick">{k*step}</text></g>)}
   {series.map((s,i)=><g key={s.label}>
    {i>0&&<line x1={L+start[i]*(W-L-R)/slots} x2={L+start[i]*(W-L-R)/slots} y1={T} y2={H-B} className="air-trend__period"/>}
    {/* 横轴每期写一次「11月期（6日-20日）」；具体日期看悬停提示。手机宽度放不下括号，只写期名 */}
    <text x={L+(start[i]+size[i]/2)*(W-L-R)/slots} y={H-6} textAnchor="middle" className="air-trend__tick">{s.label}{s.first!=null&&w>=480&&`（${dateOf(s.first)}日-${dateOf(s.first+size[i]-1)}日）`}</text>
   </g>)}

   <g className="air-trend__draw"><TrendFade/>
   <path d={`${line}L${lx},${y(0)}L${fx},${y(0)}Z`} className="air-trend__area"/>
   <path d={line} className="air-trend__line"/>
   </g>
   {/* 共享会：横轴上那天放一个小图标，悬停看名称和日期 */}
   {dated&&marks.filter(m=>m.day>=origin&&m.day<origin+slots).map(m=>{const mx=x(m.day-origin),my=y(0);
    return <g key={m.label} className="air-trend__mark" transform={`translate(${mx} ${my})`}><title>{`${m.label} ${new Date(m.day*DAY).getUTCMonth()+1}月${dateOf(m.day)}日`}</title>
     <circle r={10}/><Presentation x={-7} y={-7} size={14} strokeWidth={1.75} aria-hidden="true"/></g>;})}
   <circle cx={lx} cy={y(total)} r="4" className="air-trend__dot"/>
   {/* 和按期次看的图同一套写法：往期末端用空心点＋浅色小气泡标出该期结束时的累计；终点气泡写总数和本期新增 */}
   {series.slice(0,-1).map((s,p)=>{if(!s.daily.length||end.p===p)return null;const d=s.daily.length-1,ex=x(idx(p,d)),v=pts.find(q=>q.p===p&&q.d===d)!.v,pw=s.label.length*12+String(v).length*8+20,px=Math.min(Math.max(ex,L+pw/2),W-2-pw/2);
    // 和终点气泡挤在一起时（手机上常见），小气泡改到点的下方
    const below=Math.abs(px-mcx)<(pw+mw)/2+4&&Math.abs(y(v)-y(total))<36;
    return <g key={p}><circle cx={ex} cy={y(v)} r="3.5" className="air-trend__ghost"/><g className="air-trend__callout air-trend__callout--ghost" transform={`translate(${px} ${below?y(v)+34:y(v)-10})`}><rect x={-pw/2} y={-24} width={pw} height={22} rx={11}/><path d={below?`M${ex-px-4} -24 L${ex-px} -29 L${ex-px+4} -24 Z`:`M${ex-px-4} -2 L${ex-px} 3 L${ex-px+4} -2 Z`}/><text x={0} y={-9} textAnchor="middle">{s.label} <tspan className="num">{v}</tspan></text></g></g>;})}
   <g className="air-trend__callout" transform={`translate(${mcx} ${y(total)-12})`}><rect x={-mw/2} y={-26} width={mw} height={24} rx={12}/><path d={`M${lx-mcx-5} -2 L${lx-mcx} 4 L${lx-mcx+5} -2 Z`}/><text x={0} y={-9} textAnchor="middle"><tspan className="air-trend__callout-num">{total}</tspan><tspan dx={3}>个成果</tspan><tspan dx={8} className="air-trend__callout-diff is-up">{dt}</tspan></text></g>
   {hover!==null&&pts[hover]&&<line x1={x(idx(pts[hover].p,pts[hover].d))} x2={x(idx(pts[hover].p,pts[hover].d))} y1={T} y2={H-B} className="air-trend__cross"/>}
   {pts.map((q,i)=><rect key={i} x={x(idx(q.p,q.d))-(W-L-R)/slots/2} y={T} width={(W-L-R)/slots} height={H-T-B} fill="transparent" onMouseEnter={()=>setHover(i)}/>)}
  </svg></div>
  {hover!==null&&pts[hover]&&(()=>{const q=pts[hover];const mk=series[q.p].first!=null?marks.find(m=>m.day===series[q.p].first!+q.d):undefined;return <div className="air-tip" style={{left:`${x(idx(q.p,q.d))/W*100}%`}}><strong>{series[q.p].first!=null?<>{dayText(series[q.p].first!+q.d)} · {series[q.p].label}{marks.filter(m=>m.day===series[q.p].first!+q.d).map(m=>' · '+m.label)}</>:<>{series[q.p].label} 第 {q.d+1} 天</>}</strong><span>成果累计 <b className="num">{q.v}</b> 项{mk?.shared!=null&&<> · 案例分享 <b className="num">{mk.shared}</b> 项</>}</span></div>;})()}
 </div>;
}

// 面板标题照参考页：上面一行小字说明范围，下面是标题
// 图表下方的指标行：小标签在上、数字在下，竖线分隔
export function Kpis({items,main=0}:{items:[string,number,string][];main?:number}){
 const icon=(l:string)=>/期数|距截止/.test(l)?CalendarDays:/获奖/.test(l)?Trophy:/案例库/.test(l)?Library:/上期/.test(l)?Clock:FileUp;
 const toneOf=(l:string)=>/获奖/.test(l)?'honor':/案例库/.test(l)?'green':/距截止|最后/.test(l)?'rose':/上期|期数/.test(l)?'neutral':'gold';
 return <dl className="air-tallys">{items.map(([l,v,u],n)=>{const I=icon(l);const tone=toneOf(l);return <div key={l} className={'air-tally air-tally--'+tone+(n===main?' is-main':'')}>
  <span className="air-tally__icon"><I size={16} strokeWidth={1.75}/></span><dt>{l}</dt><dd><span className="num">{v<0?'−'+Math.abs(v):v}</span><small>{u}</small></dd></div>;})}</dl>;
}
export function Panel({title,eyebrow,meta,children,className=''}:{title:string;eyebrow?:ReactNode;meta?:ReactNode;children:ReactNode;className?:string}){
 return <section className={'air-panel '+className}><header><div className="air-panel__title">{eyebrow&&<span className="air-panel__eyebrow">{eyebrow}</span>}<h3>{title}</h3></div>{meta&&<span>{meta}</span>}</header>{children}</section>;
}
export function HBars({rows,unit,limit=6}:{rows:[string,number][];unit:string;limit?:number}){
 const max=Math.max(...rows.map(r=>r[1]),1);
 return <div className="air-hbars">{rows.slice(0,limit).map(([l,v])=><div key={l} title={`${l}：${v} ${unit}`}><span>{l}</span><div className="air-bar"><i style={{width:`${v/max*100}%`}}/></div><span className="num">{v}</span></div>)}</div>;
}

// 计时翻页：小圆点，当前页拉长成进度条倒计时，悬停暂停，到点整页翻转
// 自动切换计时：暂停时记住剩余时间，继续时只等剩下的部分，和进度条（CSS 动画暂停后接着走）保持一致；换到新的一项才重新计满
export function useDwell(run:boolean,dur:number,step:unknown,next:()=>void){
 const left=useRef(dur), since=useRef(0), nextRef=useRef(next); nextRef.current=next;
 useEffect(()=>{left.current=dur;},[step,dur]);
 useEffect(()=>{if(!run)return;since.current=performance.now();const t=setTimeout(()=>nextRef.current(),left.current);
  return ()=>{clearTimeout(t);left.current=Math.max(0,left.current-(performance.now()-since.current));};},[run,step,dur]);
}
// 换页圆点＋页码＋暂停按钮；held＝用户手动暂停（手机没有悬停，靠这个按钮停下来）
export function TimerDots({page,pages,onGo,dur,at=0,playing,label,held,onToggle,manual=false}:{page:number;pages:number;onGo:(p:number)=>void;dur:number;at?:number;playing:boolean;label:string;held:boolean;onToggle:()=>void;manual?:boolean}){
 if(pages<2)return null;
 // 当前页那段进度条就是暂停键：悬停时变宽并显示暂停图标；暂停后一直显示播放图标。手机没有悬停，直接点它
 // manual：只手动翻页（不计时、没有暂停键），用前后箭头加页码
 if(manual)return <div className="air-timer air-timer--arrows" aria-label={label}><button type="button" className="icon-button" aria-label="上一页" disabled={page===0} onClick={()=>onGo(page-1)}><ChevronLeft size={16} strokeWidth={1.75}/></button><span className="air-timer__count num">{page+1}/{pages}</span><button type="button" className="icon-button" aria-label="下一页" disabled={page===pages-1} onClick={()=>onGo(page+1)}><ChevronRight size={16} strokeWidth={1.75}/></button></div>;
 return <div className="air-timer" aria-label={label} data-paused={!playing} data-held={held} data-manual={manual||undefined}>{Array.from({length:pages},(_,n)=>{const on=n===page;return <button key={n} type="button" className="air-timer__dot" aria-label={on?(manual?`第 ${n+1} 页`:held?'继续自动切换':'暂停自动切换'):`查看第 ${n+1} 页`} aria-current={on?'page':undefined} aria-pressed={on&&!manual?held:undefined} title={on?(manual?undefined:held?'继续自动切换':'暂停自动切换'):`查看第 ${n+1} 页`} onClick={()=>{if(on){if(!manual)onToggle();}else onGo(n);}}>
  <i key={on?`${page}-${at}`:n} style={on?{'--dur':`${dur}ms`,'--at':`${-at}ms`} as CSSProperties:undefined}>{on&&!manual&&<span className="air-timer__icon">{held?<Play size={14} strokeWidth={1.75}/>:<Pause size={14} strokeWidth={1.75}/>}</span>}</i>
 </button>;})}
  <span className="air-timer__count num" aria-hidden="true">{page+1}/{pages}</span>
 </div>;
}
// 概览入场：首屏以下的板块先停在入场起点（data-defer），滚到可见时（data-inview）再播放，避免在屏幕外白白播完
export function useRevealOnScroll(dep:unknown){
 const ref=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{const box=ref.current;if(!box||typeof IntersectionObserver==='undefined')return;
  const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){(e.target as HTMLElement).dataset.inview='';io.unobserve(e.target);}},{threshold:.15});
  const fold=window.innerHeight*.9;
  for(const el of Array.from(box.children) as HTMLElement[]){
   if(el.dataset.inview!==undefined)continue;
   if(el.dataset.defer!==undefined||el.getBoundingClientRect().top>fold){el.dataset.defer='';io.observe(el);}else el.dataset.inview='';
  }
  return ()=>io.disconnect();},[dep]);
 return ref;
}
// 元素是否在可视区内（用于离屏暂停自动轮播）
export function useInView<T extends Element>(){
 const ref=useRef<T>(null);const [vis,setVis]=useState(true);
 useEffect(()=>{const el=ref.current;if(!el||typeof IntersectionObserver==='undefined')return;
  const io=new IntersectionObserver(([e])=>setVis(e.isIntersecting),{threshold:.25});io.observe(el);return ()=>io.disconnect();},[]);
 return [ref,vis] as const;
}
// 记住刚离开的那一页，让它翻出去
export function useRetiring(page:number){
 const [prev,setPrev]=useState<number|null>(null);const lastPage=useRef(page);
 useEffect(()=>{if(lastPage.current!==page){setPrev(lastPage.current);lastPage.current=page;}},[page]);
 return prev;
}

/* ---------- 获奖成果封面：文案随评审结果保存在 c.playbook.cover ---------- */
// pain＝原来的麻烦，change＝用 AI 之后的变化；数字（fig/unit/note）和流程（flow）只在详情页出现
export type CoverSpec={icon:LucideIcon;pain:string;change:string;fig?:string;unit?:string;note?:string;flow:string[]};
// 封面图标按 lucide 图标名查；查不到用默认图标
const ICONS:Record<string,LucideIcon>={...ICON_BY_NAME,ClipboardList,CalendarDays,FileUp,Inbox,Library,Settings,Upload};
const iconKey=(name:string)=>name.replace(/[^a-z0-9]/gi,'').toLowerCase();
const COVER_ICONS=new Map(Object.entries(ICONS).map(([name,icon])=>[iconKey(name),icon]));
export const coverIcon=(name?:string):LucideIcon=>(name&&COVER_ICONS.get(iconKey(name)))||Presentation;
/** 成果的获奖封面；评审没有整理封面文案时为空。 */
export const coverOf=(c:Case):CoverSpec|null=>{const k=c.playbook?.cover;
 return k&&(k.pain||k.change)?{icon:coverIcon(k.icon),pain:k.pain??'',change:k.change??'',fig:k.fig,unit:k.unit,note:k.note,flow:k.flow??[]}:null;};
// 没有封面文案时用「原来／现在」两句顶上：去掉会被当成断点、重点标记的符号，较长时在最靠中间的逗号处断成两行
const plain=(t:string)=>{const s=t.trim().replace(/\s+/g,' ').replace(/\|/g,'｜').replace(/\//g,'／').replace(/\[/g,'【').replace(/\]/g,'】').replace(/[。；;]+$/,'');
 if(s.length<=14)return s;const cuts=[...s.matchAll(/，/g)].map(m=>m.index);if(!cuts.length)return s;
 const mid=s.length/2,at=cuts.reduce((a,b)=>Math.abs(b-mid)<Math.abs(a-mid)?b:a);return s.slice(0,at)+'|'+s.slice(at+1);};
/** 展示用封面：有整理好的文案就用它，否则用成果的「原来／现在」，流程为空；两样都没有时为空。 */
export const coverFor=(c:Case):CoverSpec|null=>coverOf(c)??(c.before||c.after?{icon:mainForm(c).icon,pain:plain(c.before||'—'),change:plain(c.after||'—'),flow:[]}:null);
/** 全部成果的封面，按成果 id 查（原来是按数字 id 写死的示例表）。 */
export const COVERS=():Record<string,CoverSpec>=>{const m:Record<string,CoverSpec>={};getAir().cases.forEach(c=>{const k=coverOf(c);if(k)m[c.id]=k;});return m;};
// 文案里用断点写好怎么分两行：「|」处一行时用逗号连接、两行时去掉逗号；「/」处一行时直接相连
export const oneLine=(t:string)=>t.replace(/\|/g,'，').replace(/\//g,'').replace(/[[\]]/g,'');
// 「[...]」标出重点词，在封面上加框
export const keyed=(t:string)=>t.split(/(\[[^\]]*\])/).map((x,i)=>x.startsWith('[')?<mark className="air-key" key={i}>{x.slice(1,-1)}</mark>:x);
export function Phrase({t}:{t:string}){const [a,b]=t.split(/[|/]/);
 return <><span className="air-phrase__one">{keyed(t.replace(/\|/g,'，').replace(/\//g,''))}</span>{b!==undefined&&<span className="air-phrase__two"><span>{keyed(a)}</span><span>{keyed(b)}</span></span>}</>;}
// 一行放得下就一行，放不下就按断点分两行
export function useSemanticWrap(){
 const ref=useRef<HTMLSpanElement>(null);
 useEffect(()=>{const box=ref.current;if(!box)return;
  const fit=()=>{for(const line of box.querySelectorAll<HTMLElement>('.air-cover__line')){const one=line.querySelector<HTMLElement>('.air-phrase__one'),host=one?.parentElement;if(!one||!host)continue;
   line.removeAttribute('data-wrap');if(one.scrollWidth>host.clientWidth+1&&line.querySelector('.air-phrase__two'))line.setAttribute('data-wrap','');}};
  fit();const ro=new ResizeObserver(fit);ro.observe(box);return ()=>ro.disconnect();},[]);
 return ref;
}
export function AwardCover({c}:{c:Case}){
 const wrapRef=useSemanticWrap();const k=coverFor(c);if(!k)return null;const I=k.icon;
 return <span className={'air-cover air-cover--'+(c.group==='二档'?'two':'three')} aria-hidden="true">
  <span className="air-cover__text" ref={wrapRef}>
   <span className="air-cover__line air-cover__line--pain"><i>原来</i><span><Phrase t={k.pain}/></span></span>
   <span className="air-cover__line air-cover__line--change"><i>现在</i><strong><Phrase t={k.change}/></strong></span>
  </span>
  <span className="air-cover__mark"><I size={56} strokeWidth={1.25}/>{/* ds-allow: 封面主视觉插画，不是界面图标 */}</span>
 </span>;
}

/* ---------- 案例分享 ---------- */
export const SHARE_DWELL=8000;
// 共享会之前：每项是一张分享预告海报（深色品牌底，写明分享人、用 AI 之后的变化和日期）；共享会之后换成讲稿卡
export function SharePoster({c,no,delay,onOpen}:{c:Case;no:number;delay:number;onOpen:(c:Case)=>void}){
 const k=coverOf(c), I=k?.icon??Presentation;
 return <button type="button" className="air-sc air-poster" style={{transitionDelay:`${delay}ms`}} onClick={()=>onOpen(c)}>
  <span className="air-poster__top"><span className="air-poster__no num">{String(no).padStart(2,'0')}</span><span className="air-poster__type">{mainForm(c).key}</span><span className="air-poster__mark"><I size={16} strokeWidth={1.75}/></span></span>
  <span className="air-poster__name"><strong className="air-poster__title">{c.name}</strong><Tier c={c}/></span>
  <span className="air-poster__hook">{k?oneLine(k.change):c.after||c.why}</span>
  <span className="air-poster__who"><b>{c.owner}</b><small>{c.dept}</small></span>
 </button>;
}
// 讲稿卡：讲台上码着一叠讲稿，最前一页是这一讲的标题页——大号序号、档位、成果名，页脚是主题小标识和成果类型；卡片右下角（讲者名牌旁）放大号主题图标做浅色水印；
// 卡片下方是讲者（姓氏方块、姓名、部门）。和获奖名单的深色封面区分：获奖讲「结果」，这里讲「谁上台讲了什么」
// 标题按词断行：用浏览器分词在词与词之间放断点，配合 keep-all，避免「BOM-AI识／别变化推送」这种拆词
export const seg=typeof Intl!=='undefined'&&'Segmenter' in Intl?new Intl.Segmenter('zh',{granularity:'word'}):null;
export function Words({t}:{t:string}){if(!seg)return <>{t}</>;return <>{[...seg.segment(t)].map((w,i)=><Fragment key={i}>{i>0&&<wbr/>}{w.segment}</Fragment>)}</>;}
export function ShareDeck({c,no,delay,lit,onOpen}:{c:Case;no:number;delay:number;lit?:boolean;onOpen:(c:Case)=>void}){
 const I=coverOf(c)?.icon??Presentation, f=mainForm(c).key, os=c.owner.split('、').map(o=>o.trim()).filter(Boolean);
 return <button type="button" className="air-sc air-talk" data-lit={lit||undefined} style={{transitionDelay:`${delay}ms`}} onClick={()=>onOpen(c)}>
  {/* 悬停／键盘选中时：右上角打向讲者的金色光束（光在束里流动）、头像上的光斑、光里飘动的光粒子 */}
  <span className="air-talk__stage">
   <span className="air-talk__sheet" aria-hidden="true"/>
   <span className="air-talk__slide">
    <span className="air-talk__head"><span className="air-talk__no num" aria-label={`第 ${no} 讲`}>{String(no).padStart(2,'0')}</span><Tier c={c}/></span>
    <strong className="air-talk__title"><Words t={c.name}/></strong>
    <span className="air-talk__foot"><span className="air-talk__icon" aria-hidden="true"><I size={14} strokeWidth={1.75}/></span>{f&&<span className="air-talk__form">{f}</span>}</span>
   </span>
  </span>
  <span className="air-talk__mark" aria-hidden="true"><I size={56} strokeWidth={1.25}/>{/* ds-allow: 桌面水印插画，不是界面图标 */}</span>
  <span className="air-talk__who">
   {/* 头像：第一位是提报人，用他的预设头像（和他登录后的头像一致）；合作者没有账号信息，显示姓氏方块 */}
   <span className="air-talk__avatars" aria-hidden="true">{os.slice(0,2).map((o,n)=>n===0&&c.ownerAvatar?<UserAvatar key={n} className="air-talk__avatar" user={{id:c.id,display_name:o,avatar_id:c.ownerAvatar}}/>:<span key={n}>{o[0]}</span>)}</span>
   <span className="air-talk__person"><b title={c.owner}>{os.join('、')}</b><small>{c.dept}</small></span>
   {c.decks.length>0&&<span className="sr-only">，有分享 PPT</span>}
  </span>
 </button>;
}
export function ShareCarousel({items,shareDone,onOpen,meta}:{items:Case[];shareDone:boolean;onOpen:(c:Case)=>void;meta:ReactNode}){
 const [box,bw]=useWidth(720);
 const per=bw<520?1:bw<760?2:bw<1000?3:5, pages=Math.max(1,Math.ceil(items.length/per));
 const [page,setPage]=useState(0);
 const reduce=typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
 const prev=useRetiring(page);
 useEffect(()=>{if(page>=pages)setPage(0);},[page,pages]);
 // 不自动翻页：上面的获奖名单已在自动轮播，两处同时动会抢注意力；这里只手动翻页
 return <div className="air-carousel">
  <div className="air-flip" ref={box} data-reduced={reduce}>{Array.from({length:pages},(_,pg)=><div key={pg} className="air-flip__page air-shares" style={{'--per':per} as CSSProperties} data-active={pg===page} data-retiring={prev===pg&&pg!==page} aria-hidden={pg!==page} inert={pg!==page}>
   {items.slice(pg*per,pg*per+per).map((c,n)=>{const k=pg*per+n;
    if(!shareDone)return <SharePoster key={c.id} c={c} no={k+1} delay={n*30} onOpen={onOpen}/>;
    return <ShareDeck key={c.id} c={c} no={k+1} delay={n*30} lit={per===1&&pg===page} onOpen={onOpen}/>;})}
  </div>)}</div>
  {/* 底部：左边共享会信息（日期、上台项数、PPT 份数），右边手动翻页 */}
  <footer className="air-timer-bar air-share-foot">{meta}{pages>1&&<TimerDots manual page={page} pages={pages} onGo={setPage} dur={SHARE_DWELL} playing={false} held={false} onToggle={()=>{}} label="现场分享分页"/>}</footer>
 </div>;
}

// 获奖展台：左边大图固定位置，展示当前高亮的一项；右边名单逐项往下高亮，每页 5 项，走完自动翻页
export const AWARD_PAGE=5, AWARD_DWELL=5000;
export function AwardStage({items,reviewer,onOpen}:{items:Case[];reviewer:boolean;onOpen:(c:Case)=>void}){
 const [at,setI]=useState(0);
 const [paused,setPaused]=useState(false);
 const reduce=typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
 const [held,setHeld]=useState(reduce);
 const [honorRef,onScreen]=useInView<HTMLDivElement>();
 // 名单变短（换期次、数据刷新）时回到范围内
 const i=Math.min(at,Math.max(0,items.length-1));
 useDwell(!paused&&!held&&onScreen&&items.length>1,AWARD_DWELL,i,()=>setI((i+1)%items.length));
 const pages=Math.ceil(items.length/AWARD_PAGE), page=Math.floor(i/AWARD_PAGE);
 const go=(p:number)=>setI(p*AWARD_PAGE);
 const prev=useRetiring(page);
 const c=items[i];if(!c)return null;
 const cover=coverFor(c);
 return <div className="air-honor" ref={honorRef} onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)} onFocus={()=>setPaused(true)} onBlur={()=>setPaused(false)}>
  <button type="button" className="air-honor__screen" onClick={()=>onOpen(c)} aria-label={`查看 ${c.name}`}><span className="air-honor__frame">
   <span className={"air-honor__pic"+(cover?" air-honor__pic--cover":"")} key={c.id}>{cover?<AwardCover c={c}/>:c.pics[0]?<img src={c.pics[0].src} alt="" loading="lazy"/>:<FileText size={20} strokeWidth={1.75}/>}</span>
   <span className="air-honor__info" key={'i'+c.id}>
    <span className="air-honor__title"><strong>{c.name}</strong><span className="air-honor__top"><Tier c={c}/>{c.shareOrder!=null&&<span className="air-honor__share"><Presentation size={14} strokeWidth={1.75}/>现场分享</span>}{reviewer&&c.score!=null&&<span className="num air-muted">{c.score} 分</span>}</span></span>
    <small>{c.dept} · {c.owner}</small>
    {!cover&&c.why&&<p>{c.why}</p>}
   </span>
  </span></button>
  <div className="air-honor__side">
   <div className="air-flip" data-reduced={reduce}>{Array.from({length:pages},(_,pg)=><ol key={pg} className="air-flip__page air-honor__list" data-active={pg===page} data-retiring={prev===pg&&pg!==page} aria-hidden={pg!==page} inert={pg!==page}>
    {items.slice(pg*AWARD_PAGE,pg*AWARD_PAGE+AWARD_PAGE).map((x,n)=>{const k=pg*AWARD_PAGE+n;return <li key={x.id} style={{transitionDelay:`${n*30}ms`}}><button type="button" className={k===i?'is-active':''} aria-current={k===i?'true':undefined} onClick={()=>setI(k)} onDoubleClick={()=>onOpen(x)}>
     <span className="air-honor__no num">{String(k+1).padStart(2,'0')}</span>
     <span className="air-honor__text"><strong><span className="air-honor__name">{x.name}</span>{x.decks.length>0&&<span className="air-honor__ppt" title="有分享 PPT" aria-label="有分享 PPT" role="img"><Presentation size={16} strokeWidth={1.75}/></span>}</strong><small>{x.dept} · {x.owner}</small></span>
     <Tier c={x}/>
    </button></li>;})}
   </ol>)}</div>
   <footer className="air-timer-bar"><TimerDots page={page} pages={pages} onGo={go} dur={Math.min(AWARD_PAGE,items.length-page*AWARD_PAGE)*AWARD_DWELL} at={(i-page*AWARD_PAGE)*AWARD_DWELL} playing={!paused&&!held&&onScreen} held={held} onToggle={()=>setHeld(v=>!v)} label="获奖名单分页"/></footer>
  </div>
 </div>;
}

// 面板底栏左侧的一行共享会信息：图标＋数字＋单位，不加底框。时间、地点取自期次设置
export function ShareMeta({period,items}:{period:AirPeriod;items:Case[]}){
 const {at,place,done}=period.share, p=at?cnParts(at):null;
 const ppt=items.filter(c=>c.decks.length>0).length;
 return <span className="air-sharemeta">
  <span className="air-sharemeta__date" title={place?'地点：'+place:undefined}><CalendarDays size={14} strokeWidth={1.75}/>{p?<><b className="num">{p.m}</b>月<b className="num">{p.d}</b>日<small>周{p.wk}</small></>:'时间待定'}</span>
  <span><Users size={14} strokeWidth={1.75}/><b className="num">{items.length}</b>{done?'项上台':'项将分享'}</span>
  {done?<span><Presentation size={14} strokeWidth={1.75}/><b className="num">{ppt}</b>份 PPT</span>:p&&<span><Clock size={14} strokeWidth={1.75}/><b className="num">{p.time}</b>开始</span>}
 </span>;
}

/** 某一期的结果：获奖名单 + 案例分享。没有获奖时不显示获奖名单；分享成果要上传了 PPT 才出现，一份都没有时显示「敬请期待」。 */
export function PeriodResults({period,reviewer,covered,onOpen,onAwards,onShares,onReveal}:{period:AirPeriod;reviewer:boolean;/** 获奖名单正盖在上面；关掉后滚动播放从第一项开始。 */covered?:boolean;onReveal?:()=>void;onOpen:(c:Case)=>void;onAwards:()=>void;onShares:()=>void}){
 const own=useAir().cases.filter(c=>c.period===period.id);
 const items=own.filter(c=>c.tier).sort((a,b)=>a.awardOrder-b.awardOrder);
 const shared=own.filter(c=>c.shareOrder!=null&&c.decks.length>0).sort((a,b)=>a.shareOrder!-b.shareOrder!);
 const {at,place,done}=period.share, name=fullLabel(period), when=at?cnParts(at):null;
 return <>
  {items.length>0&&<Panel title="获奖名单" eyebrow={<>{name} · 获奖 <span className="num">{items.length}</span> 项 · <span className="num">{new Set(items.flatMap(c=>c.owner.split('、'))).size}</span> 人</>} meta={<span className="air-panel__links">{onReveal&&<button type="button" className="air-link air-panel__link" onClick={onReveal}>重看名单</button>}<button type="button" className="air-link air-panel__link" onClick={onAwards}>全部获奖<ChevronRight size={16} strokeWidth={1.75}/></button></span>}>
   <AwardStage key={period.id+(covered?'-':'')} items={items} reviewer={reviewer} onOpen={onOpen}/>
  </Panel>}
  {shared.length>0?<Panel title="案例分享" eyebrow={<>{name} · {done?'共享会已举行':'共享会即将举行'}</>} meta={<button type="button" className="air-link air-panel__link" onClick={onShares}>全部分享<ChevronRight size={16} strokeWidth={1.75}/></button>}>
   <ShareCarousel items={shared} shareDone={done} onOpen={onOpen} meta={<ShareMeta period={period} items={shared}/>}/>
  </Panel>
  :<Panel title="案例分享" eyebrow={<>{name} · {when?<>共享会 <span className="num">{when.m}</span> 月 <span className="num">{when.d}</span> 日 <span className="num">{when.time}</span>{place?' · '+place:''}</>:'共享会时间待定'}</>}>
   <EmptyState icon={Presentation} title="敬请期待">共享会后分享人上传 PPT，这里会展示分享内容。</EmptyState>
  </Panel>}
 </>;
}

export function Overview({role,stage,covered,onGo,onOpen,onAwards,onShares,onReveal}:{covered?:boolean;onReveal?:()=>void;role:Role;stage:Stage;onGo:(p:Page)=>void;onOpen:(c:Case)=>void;onAwards:(period:string)=>void;onShares:(period:string)=>void}){
 const air=useAir(), ov=air.overview, period=ov.period, prev=ov.previous;
 const reviewer=role!=='员工';
 const open=isOpen(period), meta=STAGE_META[stage];
 const revealRef=useRevealOnScroll(stage);
 const published=period?.stage==='published';
 // 展示哪一期的结果：本期已公布就是本期，否则是最近一个已公布的期次；都没有就不显示
 const latest=ov.library.latest_period;
 const result=published?period:(latest?[...air.periods,...air.casePeriods].find(p=>p.id===latest):null)??null;
 // 成果数量的统计范围：''＝历史累计，或本期、上期的期次 id
 const [picked,setRange]=useState('');
 const choices=[period,prev?.period].filter((p):p is AirPeriod=>Boolean(p));
 const chosen=choices.find(p=>p.id===picked)??null, range=chosen?.id??'';
 const cur=ov.current.daily, prevDaily=prev?.daily??[], prevTotal=last(prevDaily);
 // 历史累计：榜单里每人的提报数相加（已公布各期 + 本期）；图上只有本期和上期有逐日数字，更早的合成起点
 const cum=ov.leaderboard.reduce((n,r)=>n+r.submitted,0);
 const series=[prev&&prev.period.stage==='published'?{label:prev.period.label,daily:prevDaily,days:spanOf(prev.period).total,first:spanOf(prev.period).first}:null,period?{label:period.label,daily:cur,days:spanOf(period).total,first:spanOf(period).first}:null].filter((s):s is {label:string;daily:number[];days:number;first:number}=>Boolean(s));
 const charted=series.reduce((n,s)=>n+last(s.daily),0), base=Math.max(0,cum-charted), total=base+charted;
 const kpis:[string,number,string][]=!chosen?[['期数',air.periods.filter(p=>p.stage!=='upcoming').length,'期'],['累计提报',total,'项'],['获奖',ov.library.awarded,'项'],['入案例库',ov.library.total,'项']]
  :chosen.id===period?.id?(open?[['本期已提报',ov.current.submitted,'项'],...(prev?[['上期同期',cur.length?prevDaily[Math.min(cur.length,prevDaily.length)-1]??0:0,'项'],['上期全期',prevTotal,'项']] as [string,number,string][]:[]),['距截止',daysLeft(period),'天']]
   :[['本期提报',ov.current.submitted,'项'],...(prev?[['上期提报',prevTotal,'项'],['比上期',ov.current.submitted-prevTotal,'项']] as [string,number,string][]:[])])
  :[['提报',prevTotal,'项'],['最后 5 天',prevTotal-(prevDaily[prevDaily.length-6]??0),'项'],...(chosen.stage==='published'?[['获奖',air.cases.filter(c=>c.period===chosen.id&&c.tier).length,'项'],['入案例库',air.cases.filter(c=>c.period===chosen.id).length,'项']] as [string,number,string][]:[])];
 const action=!period?(reviewer?<button type="button" className="secondary-button" onClick={()=>onGo('manage')}><Settings size={16} strokeWidth={1.75}/>去设置期次</button>:<button type="button" className="secondary-button" onClick={()=>onGo('cases')}><Library size={16} strokeWidth={1.75}/>看案例库</button>)
  :open?(reviewer?<button type="button" className="secondary-button" onClick={()=>onGo('manage')}><ClipboardList size={16} strokeWidth={1.75}/>查看提报</button>:<button type="button" className="primary-button air-rim" onClick={()=>onGo('submit')}><FileUp size={16} strokeWidth={1.75}/>{stage==='即将截止'?'抓紧提报':'提报成果'}</button>)
  :stage==='评审中'?(reviewer?<button type="button" className="primary-button air-rim" onClick={()=>onGo('review')}><ClipboardCheck size={16} strokeWidth={1.75}/>开始评审</button>:<button type="button" className="secondary-button" onClick={()=>onGo('submit')}><PenLine size={16} strokeWidth={1.75}/>我的提报</button>)
  :<button type="button" className="secondary-button" onClick={()=>onGo('cases')}><Trophy size={16} strokeWidth={1.75}/>看获奖成果</button>;
 const results=result&&<PeriodResults period={result} reviewer={reviewer} covered={covered} onReveal={published?onReveal:undefined} onOpen={onOpen} onAwards={()=>onAwards(result.id)} onShares={()=>onShares(result.id)}/>;
 return <div className="air-page air-dash" ref={revealRef}>
  <section className={`air-strip ${meta.cls}`} aria-label="本期进度">
   <StageLead stage={stage} eyebrow/>
   <StageFlow key={stage} stage={stage}/>
   <div className="air-strip__action">{action}</div>
  </section>

  {/* 本期公布后先看获奖成果和案例分享；下一期开始后恢复成放在最下面 */}
  {published&&results}

  <div className="air-dash__row">
    <Panel title="成果数量" eyebrow={chosen?`${fullLabel(chosen)} · 逐日累计`:<SinceStart/>} meta={<div className="air-range" role="group" aria-label="统计范围">
     <button type="button" className={!range?'is-active':''} aria-pressed={!range} onClick={()=>setRange('')}>历史累计</button>
     {choices.length>0&&<WorkbenchOptionMenu className={'air-range__menu'+(range?' is-active':'')} label="选择期次" value={range} options={choices.map(p=>({value:p.id,label:p.label}))} onSelect={setRange} display={chosen?chosen.label:'期次'}/>}
    </div>} className="air-panel--wide air-panel--accum">
     {!chosen?<AccumChart series={series} base={base} marks={[...air.periods,...air.casePeriods].filter((p,i,a)=>p.share?.at&&a.findIndex(q=>q.id===p.id)===i).map(p=>({day:dayNo(p.share.at!),shared:air.cases.filter(c=>c.period===p.id&&c.shareOrder!=null).length,label:`${p.label}共享会`}))}/>
      :chosen.id===period?.id?<TrendChart key={chosen.id} cur={cur} curLabel={chosen.label} prev={prev?prevDaily:undefined} prevLabel={prev?.period.label} days={spanOf(chosen).total}/>
      :<TrendChart key={chosen.id} cur={prevDaily} curLabel={chosen.label} days={spanOf(chosen).total}/>}
     <Kpis items={kpis} main={chosen?0:1}/>
    </Panel>
    {/* 「查看更多」统一放标题右侧：评审人去提报管理；员工没有可去的页面，改为眉标提示「评审后公开」 */}
    <Panel title="最新提报" eyebrow={period?<>{fullLabel(period)} · 已收到 <span className="num">{ov.current.submitted}</span> 项提报{!reviewer&&' · 评审后公开'}</>:'还没有期次'} meta={reviewer?<button type="button" className="air-link air-panel__link" onClick={()=>onGo('manage')}>提报管理<ChevronRight size={16} strokeWidth={1.75}/></button>:undefined}>
     {ov.latest.length?<ul className="air-feed air-feed--fill">{ov.latest.slice(0,5).map(item=>{const kind=item.kinds[0]?air.state.kinds[item.kinds[0]]??item.kinds[0]:'';
       return <li key={item.id}><span className="num">{shortTime(item.submitted_at,false)}</span><span><strong>{item.name}</strong><small>{[item.department,item.owner_name].filter(Boolean).join(' · ')}</small></span>{kind&&<span className="air-feed__type" title="成果类型（提报人填写）">{kind}</span>}</li>;})}</ul>
      :<EmptyState icon={Inbox} title={period?'本期还没有提报':'还没有期次'} compact>{period?(open?'提交后会出现在这里。':undefined):(reviewer?'到「提报管理 → 期次设置」新建一期。':'期次开放后可以在这里看到最新提报。')}</EmptyState>}
    </Panel>
   </div>

  <Leaderboard/>

  {/* 其他阶段：下方是最近一个已公布期次的结果 */}
  {!published&&results}
 </div>;
}

/* ---------- 本期阶段：首页卡片与概览共用，数据取当前期次 ---------- */
// 期次状态胶囊上的字：还没开放、已截止未开始评审时，和五个阶段的叫法不同
const stageText=(period:AirPeriod,stage:Stage)=>period.stage==='upcoming'?'未开始':period.stage==='closed'?'已截止':stage;
export function StageLead({stage,eyebrow}:{stage:Stage;eyebrow?:boolean}){
 const air=useAir(), period=air.overview.period;
 const open=isOpen(period);
 // 工作台首页卡片与概览进度卡片同一写法：（概览多一行期次眉标）主信息 + 说明行；主信息按文字基线对齐，说明行紧贴主信息成一组；日期一律中文写法
 const tiers=period?[1,2,3].map(t=>[['一档','二档','三档'][t-1],air.cases.filter(c=>c.period===period.id&&c.tier===t).length] as const).filter(([,n])=>n>0):[];
 const big=!period?'还没有期次':period.stage==='upcoming'?'即将开始':stage==='评审中'?'评审中':stage==='已公布'?'结果已公布':'共享会';
 const sub=!period?<>期次由评审人在提报管理里设置</>
  :period.stage==='upcoming'?<>{cnDate(period.opens_at)} 开始提报</>
  :open?<>截止 {cnDate(period.closes_at)}</>
  :stage==='评审中'?<>已收到 <span className="num">{air.overview.current.submitted}</span> 项提报 · 结果待公布</>
  :stage==='已公布'?<>{tiers.length?tiers.map(([l,n])=>`${l} ${n}`).join(' · '):'本期没有获奖成果'}</>
  :<>{period.share.at?cnDate(period.share.at):'共享会已举行'}{period.share.place?' · '+period.share.place:''}</>;
 return <div className={'air-hero2__lead air-lead--v1'+(eyebrow?' air-hero2__lead--eyebrow':' air-lead--plain')}>
  {eyebrow&&<PeriodLabel stage={stage} className="air-strip__eyebrow"/>}
  {open?<strong className="air-hero2__big"><span className="num">{daysLeft(period)}</span><small>天后截止</small></strong>
  :<strong className="air-hero2__big air-hero2__big--text"><span>{big}</span></strong>}
  <span className="air-lead__sub">{sub}</span>
 </div>;
}
// 期次 + 阶段胶囊：工作台首页卡片与概览进度卡片共用，里外同一写法（期次在前、阶段胶囊在后）
export function PeriodLabel({stage,className}:{stage:Stage;className:string}){
 const period=useAir().overview.period;
 if(!period)return <span className={className+' air-period'}>AI成果共享</span>;
 return <span className={className+' air-period'}>{fullLabel(period)}<span className={`air-status ${STAGE_META[stage].pill}`}>{stageText(period,stage)}</span></span>;
}
// 进度轴：提报 → 评审 → 公布 → 共享。日期取当前期次：开放日、截止次日、公布时间、共享会时间；还没有的不写
export function StageFlow({stage}:{stage:Stage}){
 const period=useAir().overview.period;
 if(!period)return null;
 const {first,close,total,today}=spanOf(period);
 // 逐日格子只在提报期（含还没开放时）显示
 const open=period.stage==='collecting'||period.stage==='upcoming', cur=STAGE_META[stage].cur;
 const dates=[dayText(first),dayText(close+1),period.published_at?shortTime(period.published_at,false):'',period.share.at?shortTime(period.share.at,false):''];
 // 出场编排（毫秒）：日格从左往右充能，到今天停；提报期结束的阶段接着沿连线点亮后面的节点。天数多时每格间隔缩短，总时长不变
 const BASE=200,STEP=Math.min(30,Math.round(600/total)),filled=Math.max(0,Math.min(today,total+1)-1),cellsEnd=BASE+filled*STEP;
 // 节点越多走得越快，总时长不随阶段拉长：评审中 420ms 一步，已公布 320ms，共享会 260ms
 const gap=stage==='共享会'?260:stage==='已公布'?320:420;
 const nodeAt=(i:number)=>i===0?120:open?cellsEnd+80+(i-1)*460:120+i*gap, lineAt=(k:number)=>nodeAt(k)+Math.round(gap/3);
 const ms=(v:number)=>({'--t':`${v}ms`} as CSSProperties);
 const node=(i:number)=>{const Icon=[Upload,ClipboardCheck,Megaphone,Presentation][i];const st=i<cur?'is-done':i===cur?'is-current':'';return <li key={'n'+i} className={'air-flow__node '+st} style={ms(nodeAt(i))} aria-current={i===cur?'step':undefined}><span className="air-stage__icon"><Icon size={14} strokeWidth={1.75}/></span><span className="air-stage__label">{['提报','评审','公布','共享'][i]}</span><small className="num" aria-hidden={dates[i]?undefined:true}>{dates[i]||' '}</small></li>;};
 const inside=today>=1&&today<=total;
 // 提报期结束后（评审中／已公布／共享会）不再显示逐日格子，四个节点用连线均分
 return <ol className={'air-flow'+(open?'':' air-flow--closed')} aria-label="本期进度">
  {node(0)}
  {open?<><li className={'air-flow__line air-flow__line--narrow'} aria-hidden="true"/>
  <li className="air-flow__days" aria-label={inside?`提报期第 ${today} 天，共 ${total} 天`:`提报期共 ${total} 天`}>
   <div className="air-days__cells" style={{gridTemplateColumns:`repeat(${total},1fr)`}}>{Array.from({length:total},(_,i)=>{const d=i+1;return <i key={d} className={d<today?'is-past':d===today?'is-today':''} style={ms(BASE+i*STEP)} title={dayText(first+i)}/>;})}</div>
   <div className="air-days__axis">{inside&&<span className="air-days__today" style={{left:`${(today-0.5)/total*100}%`}}>今天</span>}</div>
  </li></>
  :<li className="air-flow__line is-done" style={ms(lineAt(0))} aria-hidden="true"/>}
  {node(1)}<li className={'air-flow__line'+(cur>1?' is-done':'')} style={ms(lineAt(1))} aria-hidden="true"/>{node(2)}<li className={'air-flow__line'+(cur>2?' is-done':'')} style={ms(lineAt(2))} aria-hidden="true"/>{node(3)}
 </ol>;
}

/* AI成果共享应用图标的奖杯图形单色版：跟随文字颜色，星芒镂空，用在菜单等需要线性图标的地方 */
export function AiResultsGlyph({size=16}:{size?:number}){
 const ear='M21 17.4H17.4C16.85 17.4 16.4 17.85 16.4 18.4V21C16.4 23.4 18 25.4 20.3 26L21 26.2V23.8C19.8 23.4 18.9 22.3 18.9 21V19.7H21Z';
 return <svg className="air-glyph" width={size} height={size} viewBox="15 14 34 37" fill="currentColor" aria-hidden="true">
  <defs><mask id="air-glyph-cut"><rect x="0" y="0" width="64" height="64" fill="white"/><path d="M32 18.6C32.5 21.1 32.9 21.5 35.4 22C32.9 22.5 32.5 22.9 32 25.4C31.5 22.9 31.1 22.5 28.6 22C31.1 21.5 31.5 21.1 32 18.6Z" fill="black"/></mask></defs>
  <g fillOpacity=".72"><path d={ear}/><path d={ear} transform="matrix(-1 0 0 1 64 0)"/></g>
  <path mask="url(#air-glyph-cut)" d="M22 15H42C42.55 15 43 15.45 43 16V25.2C43 25.8 42.7 26.3 42.2 26.6L32.8 32.2C32.3 32.5 31.7 32.5 31.2 32.2L21.8 26.6C21.3 26.3 21 25.8 21 25.2V16C21 15.45 21.45 15 22 15Z"/>
  <g fillOpacity=".72"><rect x="30.6" y="32.6" width="2.8" height="5.4" rx=".6"/><path d="M19.8 35.1L31.2 41.3C31.7 41.6 32.3 41.6 32.8 41.3L44.2 35.1C44.6 34.9 45 35.2 45 35.7V42C45 42.6 44.7 43.1 44.2 43.4L32.8 49.6C32.3 49.9 31.7 49.9 31.2 49.6L19.8 43.4C19.3 43.1 19 42.6 19 42V35.7C19 35.2 19.4 34.9 19.8 35.1Z" transform="matrix(.77 0 0 .77 7.36 10.4)"/></g>
 </svg>;
}

export function CountdownRing({left,total}:{left:number;total:number}){
 const r=30,c=2*Math.PI*r,done=total>0?(total-left)/total:0;
 return <div className="air-ring" role="img" aria-label={`征集期共 ${total} 天，还剩 ${left} 天`}>
  <svg viewBox="0 0 76 76"><circle cx="38" cy="38" r={r} className="air-ring__track"/><circle cx="38" cy="38" r={r} className="air-ring__value" strokeDasharray={`${c*done} ${c}`} transform="rotate(-90 38 38)"/></svg>
  <span className="air-ring__text"><strong className="num">{left}</strong><small>天</small></span>
 </div>;
}

// 提报期逐日格：开放日到截止日每天一格（东八区），今天高亮，两端写日期
export function DayStrip({period}:{period:AirPeriod}){
 const {first,close,total,today}=spanOf(period), inside=today>=1&&today<=total;
 return <div className="air-days">
  <div className="air-days__cells" style={{gridTemplateColumns:`repeat(${total},1fr)`}} role="img" aria-label={inside?`提报期 ${total} 天，今天是第 ${today} 天`:`提报期 ${total} 天`}>
   {Array.from({length:total},(_,i)=>{const d=i+1;return <i key={d} className={d<today?'is-past':d===today?'is-today':''} title={dayText(first+i)}/>;})}
  </div>
  <div className="air-days__axis"><span className="num">{dayText(first)}</span>{inside&&<span className="air-days__today" style={{left:`${(today-0.5)/total*100}%`}}>今天</span>}<span className="num" style={{visibility:inside&&today>total-4?'hidden':undefined}}>{dayText(close)}</span></div>
 </div>;
}

/* ---------- 工作台首页（入口卡片） ---------- */
export function WorkbenchHome({role,stage,onGo}:{role:Role;stage:Stage;onGo:(p:Page)=>void}){
 const air=useAir(), ov=air.overview, period=ov.period;
 const open=isOpen(period);
 const meta=STAGE_META[stage];
 const reviewer=role!=='员工';
 // 没看过的回复和新确定的审核人；数字和侧栏「成果评审」一致，下面列最近两条
 const news=useNews(),fresh=reviewer&&news?[...news.replies.map(row=>({key:row.id,name:row.name,at:row.at})),...news.finals.map(row=>({key:row.userid,name:row.name+'确定了名单',at:row.at}))].sort((a,b)=>b.at.localeCompare(a.at)):[];
 useShown('replies',fresh.length>0);useShown('finals',fresh.length>0);
 // 案例库：只算已公布期次的成果。三段互不重叠：获奖、未获奖但被推荐、其余入库
 const lib=ov.library, recOnly=air.cases.filter(c=>c.rec&&!c.tier).length;
 const segs:[string,number][]=[['获奖',lib.awarded],['推荐',recOnly],['入库',Math.max(0,lib.total-lib.awarded-recOnly)]];
 const covers=air.cases.filter(c=>c.tier&&c.pics[0]).sort((a,b)=>b.period.localeCompare(a.period)||a.awardOrder-b.awardOrder).slice(0,3);
 const latestPeriod=lib.latest_period?[...air.periods,...air.casePeriods].find(p=>p.id===lib.latest_period):null;
 const newest=ov.latest[0], mine=air.mine.current[0], n=ov.current.submitted, mineDone=ov.mine.submitted;
 return <div className="air-page air-home">
  <article className="air-launch air-launch--rich wb-card">
   <header className="wb-card__head">
    <div className="wb-card__title">
     <div className="wb-card__eyebrow"><span>AI 项目组</span><span className="wb-dot" aria-hidden="true"/><span>全员可用</span>{reviewer?<span className="wb-role wb-role--strong">评审人</span>:<span className="wb-role">提报人</span>}</div>
     <h2>AI成果共享</h2>
     <p>每月提报用 AI 解决的实际问题，经综合评审定档，获评成果进入案例库供全员借鉴。</p>
    </div>
    <div className="wb-card__actions">
     <button type="button" className="primary-button wb-enter" onClick={()=>onGo('overview')}>进入<ArrowRight size={16} strokeWidth={1.75}/></button>
    </div>
   </header>
   <div className="air-launch__tiles air-launch__tiles--4">
    <button type="button" className={`air-tile air-tile--hero air-tile--wide air-hero2 ${meta.cls}`} onClick={()=>onGo(!period?(reviewer?'manage':'overview'):open?'submit':'cases')}>
     <PeriodLabel stage={stage} className="air-tile__label"/>
     <div className="air-hero2__main">
      <StageLead stage={stage}/>
      {/* 提报情况：框顶对齐期次胶囊顶、框底对齐日期行；标题带与胶囊同高，下面三个指标 */}
      <div className="air-factbox"><div className="air-factbox__title">提报情况</div>
      <dl className="air-tile__facts air-factbox__dl">
       <div><dt>本期已提报</dt><dd><span className="num">{n}</span> <span className="air-unit">项</span></dd></div>
       <div><dt>提报人</dt><dd><span className="num">{ov.current.submitters}</span> <span className="air-unit">人</span></dd></div>
       <div><dt>部门</dt><dd><span className="num">{ov.current.departments}</span> <span className="air-unit">个</span></dd></div>
      </dl></div>
     </div>
     {period?<StageFlow key={stage} stage={stage}/>:reviewer&&<span className="air-lead__sub">到「提报管理 → 期次设置」新建一期后，这里显示提报进度。</span>}
    </button>
    <button type="button" className="air-tile air-tile--glass" onClick={()=>onGo('cases')}>
     <div className="air-covers-row">
      <span className="air-tile__label"><Library size={14} strokeWidth={1.75}/>案例库</span>
      <span className="air-covers" aria-hidden="true">{covers.map(c=><img key={c.id} src={c.pics[0].src} alt=""/>)}</span>
     </div>
     <strong><span className="num air-tile__big">{lib.total}</span> 项成果</strong>
     <div className="air-segbar" role="img" aria-label={segs.map(([l,v])=>`${l} ${v} 项`).join('，')}>
      {segs.map(([l,v],i)=><i key={l} className={`is-${i+1}`} style={{flexGrow:v}} title={`${l} ${v} 项`}/>)}
     </div>
     <span className="air-segbar__legend">{segs.map(([l,v],i)=><span key={l}><i className={`is-${i+1}`}/>{l} <b className="num">{v}</b></span>)}</span>
     <span className="air-tile__foot">{lib.latest_period?<>最新 {latestPeriod?.label??`${Number(lib.latest_period.slice(5))} 月期`} · 新增 <span className="num">{lib.latest_added}</span> 项</>:'结果公布后入库'}<ChevronRight size={14} strokeWidth={1.75}/></span>
    </button>
    {fresh.length>0?<div className="air-tile air-tile--glass air-tile--news">
     <NewsBadge count={fresh.length} size="lg" ring/>
     <span className="air-tile__label"><ClipboardCheck size={14} strokeWidth={1.75}/>成果评审</span>
     <strong>有新回复</strong>
     <ul className="air-newest">{fresh.slice(0,2).map(row=><li key={row.key}><MessageSquareReply size={14} strokeWidth={1.75} aria-hidden="true"/><span title={row.name}>{row.name}</span><time>{shortTime(row.at)}</time></li>)}</ul>
     <div className="air-tile__acts"><button type="button" className="primary-button" onClick={()=>onGo('review')}>查看回复</button><button type="button" className="secondary-button" onClick={()=>onGo('review')}>评审 <span className="num">{news!.total}</span> 项</button></div>
    </div>:reviewer?<button type="button" className="air-tile air-tile--glass" onClick={()=>onGo(stage==='评审中'&&period?'review':'manage')}>
     <span className="air-tile__label">{stage==='评审中'&&period?<><ClipboardCheck size={14} strokeWidth={1.75}/>成果评审</>:<><ClipboardList size={14} strokeWidth={1.75}/>提报管理</>}</span>
     <strong><span className="num air-tile__big">{n}</span> {stage==='评审中'&&period?'项待评审':'项已提交'}</strong>
     <div className="air-doc"><span className="air-doc__icon"><FileText size={16} strokeWidth={1.75}/></span>{newest?<span><strong>{newest.name}</strong><small>最新 · {newest.department||newest.owner_name} · <span className="num">{shortTime(newest.submitted_at,false)}</span></small></span>
      :<span><strong>{period?'本期还没有提报':'还没有期次'}</strong><small>{period?'收到提报后显示最新一项':'在期次设置里新建'}</small></span>}</div>
     {stage==='评审中'&&period?<span className="primary-button air-tile__cta air-rim air-tile__cta--full"><ClipboardCheck size={16} strokeWidth={1.75}/>开始评审</span>
     :<span className="air-tile__foot">{period?<>查看全部 <span className="num">{n}</span> 项</>:'去设置期次'}<ChevronRight size={14} strokeWidth={1.75}/></span>}
    </button>:<button type="button" className="air-tile air-tile--glass" onClick={()=>onGo('submit')}>
     <span className="air-tile__label"><PenLine size={14} strokeWidth={1.75}/>我的提报</span>
     <strong><span className="num air-tile__big">{mineDone}</span> 项已提交</strong>
     <div className="air-doc"><span className="air-doc__icon"><FileText size={16} strokeWidth={1.75}/></span>{mine?<span><strong>{mine.name||'未命名的草稿'}</strong><small>{mine.status==='submitted'?<><span className="num">{shortTime(mine.submitted_at,false)}</span> 提交{open&&' · 截止前可修改'}</>:<>草稿 · 还没提交</>}</small></span>
      :<span><strong>本期还没有提报</strong><small>{open?'提交后显示最新一项':ov.mine.drafts?'有草稿未提交':'往期提报在工作台里查看'}</small></span>}</div>
     {open?<span className="primary-button air-tile__cta air-rim air-tile__cta--full"><FileUp size={16} strokeWidth={1.75}/>{mine?(stage==='即将截止'?'抓紧再提报一项':'再提报一项'):(stage==='即将截止'?'抓紧提报':'提报成果')}</span>
     :<span className="air-tile__foot">查看我的提报<ChevronRight size={14} strokeWidth={1.75}/></span>}
    </button>}
   </div>
  </article>
 </div>;
}

/* ---------- 外壳 ---------- */
// 侧栏分组：与线上 SidebarGroup 同结构，标题可折叠
export function SideGroup({title,children}:{title:string;children:ReactNode}){
 const [open,setOpen]=useState(true);
 return <section className="sidebar-group"><header><h2><button className="sidebar-group__toggle" type="button" aria-label={`${open?'收起':'展开'}${title}`} aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{title}<ChevronDown size={14} strokeWidth={1.75}/></button></h2></header><div hidden={!open}>{children}</div></section>;
}
