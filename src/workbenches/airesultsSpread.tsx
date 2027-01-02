// 提报情况：各中心提报了几项，点开看每个部门；右边是类型、得分这些分布。
import {useMemo,useState,type ReactNode} from 'react';
import {ChevronRight} from '../icons';
import {airWrite,useAir,type AirPeriod,type AirSubmission} from './airesultsData';
import {cx,kindId,kindList,kindShort,Picks,TIERS,useAct,useSure} from './airesultsKit';
import {sentText,type SendResult} from './airesultsPeople';
import {toast} from '../components/Toaster';

export type Cover={totals:{departments:number;submitted:number;draft:number;none:number};centers:{id:string;name:string;total:number;submitted:number;departments:{id:string;name:string;submitted:number;draft:number;awarded:number;status:'submitted'|'draft'|'none'}[]}[];missing:string[];unmatched:number;kinds:{kind:string;label:string;count:number}[];/** 每项提报算在哪个中心 */places:Record<string,string>};
type Line={name:string;n:number;text?:ReactNode;sub?:string};
type View='kind'|'score'|'dims'|'scope';
const sum=(list:Cover['centers'][number]['departments'],key:'submitted'|'awarded')=>list.reduce((n,d)=>n+d[key],0);
const average=(list:AirSubmission[])=>{const scores=list.flatMap(r=>typeof r.result?.score==='number'?[r.result.score]:[]);return scores.length?Math.round(scores.reduce((a,b)=>a+b,0)/scores.length):null;};
function linesOf(view:View,list:AirSubmission[],published:boolean,scopes:Record<string,string>,rubrics:Map<string,string[]>):{rows:Line[];full?:number}{
 if(view==='kind')return {rows:kindList().map(id=>{const own=list.filter(r=>kindId(r.result?.main_kind||r.kinds[0]||'')===id),won=own.filter(r=>r.result?.tier).length,avg=average(own);return {name:kindShort(id),n:own.length,sub:published&&own.length?[avg!=null?`平均 ${avg} 分`:'',`获奖 ${won}`].filter(Boolean).join('，'):undefined};})};
 if(view==='scope')return {rows:Object.entries(scopes).map(([id,label])=>({name:label,n:list.filter(r=>r.reuse_scope===id).length}))};
 if(view==='score'){const scores=list.flatMap(r=>typeof r.result?.score==='number'?[r.result.score]:[]);return {rows:([['90 以上',90,101],['80 多',80,90],['70 多',70,80],['60 多',60,70],['60 以下',0,60]] as const).map(([name,from,to])=>({name,n:scores.filter(v=>v>=from&&v<to).length}))};}
 const dims=new Map<string,{sum:number;max:number;n:number}>();
 list.forEach(r=>(rubrics.get(r.id)??[]).forEach(line=>{const x=line.match(/^(.*?)\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+)$/);if(x){const v=dims.get(x[1])??{sum:0,max:+x[3],n:0};v.sum+=+x[2];v.n++;dims.set(x[1],v);}}));
 return {full:100,rows:[...dims].map(([name,v])=>{const rate=v.max?Math.round(v.sum/v.n/v.max*100):0;return {name,n:rate,text:`${rate}%`,sub:`平均 ${(v.sum/v.n).toFixed(1)} / ${v.max}`};})};
}

export function Spread({period,items,cover,scopes,level,canSend,center,onCenter}:{period:AirPeriod;items:AirSubmission[];cover:Cover;scopes:Record<string,string>;level:number;canSend:boolean;/** 展开的中心，「*」是全部 */center:string;onCenter:(name:string)=>void}){
 const [view,setView]=useState<View>('kind'),[sure,ask]=useSure(),{busy,act}=useAct(),[told,setTold]=useState(false),all=center==='*',one=all?'':center,published=period.stage==='published',air=useAir(),rubrics=useMemo(()=>new Map(air.cases.filter(c=>c.period===period.id).map(c=>[c.id,c.rubric])),[air.cases,period.id]);
 const {totals}=cover,centers=[...cover.centers].sort((a,b)=>sum(b.departments,'submitted')-sum(a.departments,'submitted')),top=Math.max(1,...centers.map(c=>sum(c.departments,'submitted'))),within=one?items.filter(r=>cover.places[r.id]===one):items,{rows,full}=linesOf(view,within,published,scopes,rubrics),max=full??Math.max(1,...rows.map(r=>r.n)),none=totals.departments-totals.submitted;
 const missing=centers.flatMap(c=>c.departments).filter(d=>d.status!=='submitted'),notice=period.notices?.nudge;
 const remind=()=>ask({title:`提醒这 ${missing.length} 个部门？`,text:`${missing.slice(0,5).map(d=>d.name).join('、')}${missing.length>5?`等 ${missing.length} 个部门`:''}的同事会在企业微信收到「提醒大家提报」那条，发出后不能撤回。`,ok:'发提醒',run:()=>act('nudge','没有发出去',async()=>{toast(sentText(await airWrite<SendResult>('POST',`/periods/${period.id}/nudge`,{everyone:false,title:notice?.title??'',text:notice?.text??'',department_ids:missing.map(d=>d.id),userids:[]})));setTold(true);})});
 return <section><h3 className="aw-head aw-wrap">提报情况<em>{totals.departments} 个部门，{totals.submitted} 个提报了{none>0&&`，${none} 个还没有`}</em><button type="button" className="aw-all" onClick={()=>onCenter(all?'':'*')}>{all?'全部收起':'全部展开'}</button>{period.stage==='collecting'&&level>=3&&none>0&&<button type="button" className="aw-b" disabled={told||!canSend||!!busy} title={canSend?undefined:'还没有接企业微信，发不了提醒'} onClick={remind}>{told?'提醒过没提报的部门':'提醒没提报的部门'}</button>}</h3>
  <div className={cx('aw-box aw-spread',!items.length&&'is-one')}><div>{centers.map(c=>{const open=all||one===c.name,n=sum(c.departments,'submitted'),won=sum(c.departments,'awarded'),left=c.departments.filter(d=>d.status!=='submitted').length;
    return <div key={c.id} className={cx('aw-center',open&&'on')}><button type="button" aria-expanded={open} onClick={()=>onCenter(one===c.name?'':c.name)}><b>{c.name}</b><span><i style={{width:`${n/top*100}%`}}>{c.departments.filter(d=>d.submitted).map(d=><s key={d.id} style={{flex:d.submitted}}/>)}</i></span><strong className="aw-num">{n}<small>项</small></strong><em>{published?`获奖 ${won} 项`:left?`${left} 个部门没提报`:'部门都提报了'}</em><ChevronRight size={16}/></button>
     {open&&<div>{c.departments.map(d=><p key={d.id} data-none={d.submitted?undefined:true}><span>{d.name}</span>{d.submitted?<b className="aw-num">{d.submitted}{published&&<small>获奖 {d.awarded}</small>}</b>:<small>{d.draft?'有草稿':'没提报'}</small>}</p>)}</div>}</div>;})}</div>
   {items.length>0&&<div className="aw-side"><h3>{published?'分布':'类型分布'}<em>{one||'全公司'}</em></h3>{published&&<Picks<View> label="看什么的分布" on={view} onPick={setView} options={[{id:'kind',label:'类型'},{id:'score',label:'得分'},{id:'dims',label:'五个方面'},{id:'scope',label:'谁在用'}]}/>}
    <div className="aw-lines0" data-view={view}>{rows.length?rows.map(row=><div key={row.name}><span>{row.name}</span><i><s style={{width:`${row.n/max*100}%`}}/></i><b className="aw-num">{row.text??row.n}</b>{row.sub&&<small>{row.sub}</small>}</div>):<p className="aw-note">还没有分数。</p>}</div></div>}</div>
  {cover.unmatched>0&&<p className="aw-note aw-gap">另有 {cover.unmatched} 项的部门对不上通讯录，没有算进中心。</p>}{sure}</section>;
}
/** 获奖几项、各档几项、分数怎么分布。 */
export function ScoreColumns({items}:{items:AirSubmission[]}){
 const {rows}=linesOf('score',items,true,{},new Map()),bars=[...rows].reverse(),max=Math.max(1,...bars.map(r=>r.n));
 return <><p>{TIERS.map((name,i)=>`${name} ${items.filter(r=>r.result?.tier===i+1).length} 项`).join('，')}</p>{rows.some(r=>r.n)&&<div className="aw-cols" role="img" aria-label={`分数分布：${bars.map(r=>`${r.name} ${r.n} 项`).join('，')}`}>{bars.map(r=><div key={r.name}><b className="aw-num">{r.n}</b><i style={{height:Math.max(3,r.n/max*84)}}/><small>{r.name}</small></div>)}</div>}</>;
}
