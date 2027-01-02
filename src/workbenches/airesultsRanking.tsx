// 概览里的排行榜：中心、部门、个人各一张，点开看完整的，能从中心一路看到人。
import {useMemo,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {Panel} from '../components/Pop';
import {ChevronRight,Filter,X} from '../icons';
import {useAir,type AirEntry} from './airesultsData';
import {cx,Picks} from './airesultsKit';

/* 中心：路径是「公司 / 中心 / 部门」，取第二段。公司下直接挂的职能部门合成「职能中心」，名单与后端 FUNCTION_DEPARTMENTS 一致 */
const FUNCTION_DEPTS=['总经办','财务部','人事行政部','采购部','IT部'];
/* 这两个不进中心、部门榜，个人榜照常；名单与后端 UNGROUPED_DEPARTMENTS 一致 */
const UNGROUPED=['其他','宏昊生物'];
const partsOf=(path:string)=>path.split(' / ').map(part=>part.trim()).filter(Boolean);
const centerOf=(path:string,dept:string)=>{const parts=partsOf(path),top=parts[1]||parts[0]||dept||'未填部门';return FUNCTION_DEPTS.includes(top)?'职能中心':top;};
const unitOf=(path:string,dept:string)=>{const parts=partsOf(path);return (FUNCTION_DEPTS.includes(parts[1])?parts[1]:parts[2])||dept||'未填部门';};
export const monthText=(period:string)=>`${Number(period.slice(5))} 月`;
export const FilterButton=({count,onClick}:{count:number;onClick:()=>void})=><button type="button" className={cx('aw-tool',count>0&&'on')} data-n={count} aria-label="筛选" title="筛选" aria-haspopup="dialog" onClick={onClick}><Filter size={20}/></button>;

type By=0|1|2;
type Sort='n'|'won';
type Rank={key:string;name:string;sub:string;place:number;n:number;won:number;units:Set<string>};
const TABS=['中心','部门','个人'];
function rankBy(list:AirEntry[],by:By,sort:Sort,within:string,sizes:Record<string,number>):Rank[]{
 const rows=new Map<string,Rank>();
 for(const e of list){
  const center=centerOf(e.department_path,e.department),dept=e.department||'未填部门';
  if(by<2&&UNGROUPED.includes(center)||within&&(by===1?center:dept)!==within)continue;
  const name=[center,dept,e.owner_name][by],key=by===2?`${name}|${dept}`:name;
  const row=rows.get(key)??{key,name,sub:by===1?center:dept,place:0,n:0,won:0,units:new Set<string>()};
  row.n+=e.submitted;row.won+=e.awarded;row.units.add(unitOf(e.department_path,e.department));rows.set(key,row);
 }
 const other=sort==='n'?'won':'n',sorted=[...rows.values()].filter(row=>row[sort]>0).sort((a,b)=>b[sort]-a[sort]||b[other]-a[other]||a.name.localeCompare(b.name,'zh'));
 sorted.forEach((row,i)=>{row.place=i&&sorted[i-1][sort]===row[sort]?sorted[i-1].place:i+1;if(by===0)row.sub=`${row.units.size} / ${Math.max(sizes[row.name]??0,row.units.size)} 个部门参加`;});
 return sorted;
}
const Split=({row,max}:{row:Rank;max:number})=><i className="aw-split"><i style={{width:`${row.won/max*100}%`}}/><i style={{width:`${(row.n-row.won)/max*100}%`}}/></i>;

export function Ranking(){
 const air=useAir(),{history,leaderboard,center_sizes:sizes}=air.overview,[period,setPeriod]=useState(''),[sort,setSort]=useState<Sort>('n'),[tab,setTab]=useState<By>(0),[panel,setPanel]=useState(false),[full,setFull]=useState<{by:By;within:string}|null>(null);
 const list=useMemo(()=>period?history.find(row=>row.id===period)?.leaderboard??[]:leaderboard,[period,history,leaderboard]),won=sort==='won',said=`${period?monthText(period):'累计'}${won?'，按获奖':''}`,count=(period?1:0)+(won?1:0);
 const boards=useMemo(()=>([0,1,2] as By[]).map(by=>rankBy(list,by,sort,'',sizes??{})),[list,sort,sizes]);
 const filter=<FilterButton count={count} onClick={()=>setPanel(true)}/>;
 const picks=panel&&<Panel bare title="筛选" width={240} clear=".aw-rank" className="aw-pop" onClose={()=>setPanel(false)}>
  <b>哪一期</b><Picks label="哪一期" on={period} onPick={setPeriod} options={[{id:'',label:'累计'},...[...history].reverse().map(row=>({id:row.id,label:monthText(row.id)}))]}/>
  <b>按什么排</b><Picks<Sort> label="按什么排" on={sort} onPick={setSort} options={[{id:'n',label:'提报多'},{id:'won',label:'获奖多'}]}/></Panel>;
 const rows=full?rankBy(list,full.by,sort,full.within,sizes??{}):[],max=Math.max(1,...rows.map(row=>row.n));
 const numbers=(row:Rank)=><p className="aw-num">{row[sort]}<small>{won?`提报 ${row.n}`:`获奖 ${row.won}`}</small></p>;
 return <section className="aw-rank"><h3 className="aw-head">排行榜<em>{said}</em>{filter}</h3>
  {boards.every(board=>!board.length)?<div className="aw-box"><p className="aw-note aw-top">{won?`${period?monthText(period):'目前'}还没有公布获奖结果。`:'还没有人提报。'}</p></div>:<>
  <div className="aw-seg" role="group" aria-label="看谁">{TABS.map((name,i)=><button key={name} type="button" aria-pressed={tab===i} onClick={()=>setTab(i as By)}>{name}</button>)}</div>
  <div className="aw-boards" data-tab={tab}>{boards.map((board,by)=>{const first=board[0];return <div key={by} className="aw-box aw-board"><h4>{TABS[by]}</h4>{first&&<>
   <div className="aw-first"><u>{first.place}</u><div><b>{first.name}</b><small>{first.sub}</small></div><p className="aw-num">{first[sort]}<small>项{won?'获奖':'提报'}</small></p><Split row={first} max={first.n}/><em>{won?`提报 ${first.n} 项`:`获奖 ${first.won} 项`}</em></div>
   {board.slice(1,4).map(row=><div key={row.key} className="aw-next"><u>{row.place}</u><span><b>{row.name}</b><small>{row.sub}</small></span>{numbers(row)}</div>)}</>}
   <button type="button" aria-haspopup="dialog" onClick={()=>setFull({by:by as By,within:''})}>{by===0?'按中心看明细':`全部 ${board.length} ${by===1?'个部门':'人'}`}<ChevronRight size={16}/></button></div>;})}</div></>}
  {full&&<DialogPane label="完整榜单" className="aw-d aw-full-rank" onClose={()=>setFull(null)} header={close=><><b>完整榜单</b><em>{said}</em><span className="pane__gap"/>{filter}<PaneClose onClick={close}/></>}>
   <div className="pane__body aw-body" tabIndex={-1}><div><div className="aw-tabs2"><div role="group" aria-label="看谁">{TABS.map((name,i)=><button key={name} type="button" aria-pressed={full.by===i} onClick={()=>setFull({by:i as By,within:''})}>{name}</button>)}</div>{full.within&&<button type="button" aria-label={`去掉${full.within}`} onClick={()=>setFull({by:full.by,within:''})}>{full.within}<X size={14}/></button>}</div>
    {rows.length?<div className="aw-ranks">{rows.map(row=>{const cells=<><u>{row.place}</u><span><b>{row.name}</b><small>{row.sub}</small></span><Split row={row} max={max}/>{numbers(row)}</>;
     return full.by<2?<button key={row.key} type="button" onClick={()=>setFull({by:(full.by+1) as By,within:row.name})}>{cells}<ChevronRight size={16}/></button>:<div key={row.key}>{cells}<i/></div>;})}</div>:<p className="aw-note">{won?'还没有公布获奖结果。':'还没有人提报。'}</p>}</div></div></DialogPane>}
  {picks}</section>;
}
