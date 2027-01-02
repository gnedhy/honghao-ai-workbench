// 几位评审人的评审放在一起看：说法不一样的放前面。定名单的对比窗、单项审核和案例详情共用。
import {useEffect,useState,type CSSProperties} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {airGet,shortTime,TIER_NAMES} from './airesultsData';
import {cx} from './airesultsKit';
import {Meter} from './airesultsParts';
import {aiTotal,firstLine,splitOf,who,type Ready,type Rec,type Review} from './airesultsReviewParts';
import './airesultsMine.css';

export const SAID={todo:'没有核实',used:'确实在用',unused:'没有人用'};
/** 别人的分数要等自己审完才看得到。 */
const seen=(rec:Rec)=>Boolean(rec.reviewed_at&&rec.scores);

/** ai 是连 AI 初审也单独列一栏。 */
export function CompareTable({review,ai:withAi=false}:{review:Review;ai?:boolean}){
 const ai=review.ai;if(!ai)return null;
 const records=review.records,done=records.filter(seen),waiting=records.filter(rec=>!seen(rec)),whyOf=(rec:Rec,key:string)=>rec.edits?.why?.[key]?.why??ai.scores[key].why;
 type Col={key:string;name:string;total:number;scores:Record<string,number>;why:(key:string)=>string;said:string};
 const cols:Col[]=[...(withAi||!done.length?[{key:'ai',name:'AI 初审',total:aiTotal({review} as Ready),scores:Object.fromEntries(Object.entries(ai.scores).map(([key,row])=>[key,row.value])),why:(key:string)=>ai.scores[key].why,said:ai.tier?'材料里有':'看不出来'}]:[]),...done.map(rec=>({key:rec.key,name:rec.name,total:rec.total??0,scores:rec.scores!,why:(key:string)=>whyOf(rec,key),said:SAID[rec.verify??'todo']}))];
 const gap=(key:string)=>{const list=done.map(rec=>rec.scores![key]);return list.length>1?Math.max(...list)-Math.min(...list):0;},apart=review.items.filter(item=>gap(item.key)>0).sort((a,b)=>gap(b.key)-gap(a.key)),near=review.items.filter(item=>!gap(item.key)),split=splitOf(review);
 const line=(item:Review['items'][number],off:boolean)=>{const top=Math.max(...item.options),notes=new Set(cols.map(col=>col.why(item.key))).size>1;return <div key={item.key} className={cx(off&&'is-apart')}><h4>{item.name}</h4>{cols.map(col=><div key={col.key}><Meter value={col.scores[item.key]} full={top}/><b className="aw-num">{col.scores[item.key]}</b>{(off||notes)&&col.why(item.key)&&<p>{col.why(item.key)}</p>}</div>)}</div>;};
 const said=<div className={cx(split&&'is-apart')}><h4>真的有人在用吗</h4>{cols.map(col=><div key={col.key}>{col.said}</div>)}</div>;
 const notes=done.flatMap(rec=>[...(rec.edits?.reason&&rec.edits.reason!==ai.reason?[`${rec.name}：${rec.edits.reason}`]:[]),...(rec.verify_note?[`${rec.name}核实：${rec.verify_note}`]:[])]);
 return <div className="rv-cmp" style={{'--n':cols.length} as CSSProperties}>
  <div className="is-total"><span/>{cols.map(col=><div key={col.key}><small>{col.name}{review.pick_ai===col.key&&done.length>1&&<i className="rv-tag">AI 选了这份</i>}</small><strong className="aw-num">{col.total}</strong></div>)}</div>
  {apart.map(item=>line(item,true))}{split&&said}{near.length>0&&apart.length>0&&<h5>其余 {near.length} 项一样</h5>}{near.map(item=>line(item,false))}{!split&&said}
  {[...notes,...waiting.map(rec=>`${rec.name}：${rec.reviewed_at?'你审完这一项后可以看':'还没审完'}`),...(withAi?[`AI ${ai.tier?`建议${TIER_NAMES[ai.tier]}`:'没有建议获奖'}。${ai.reason}`,...done.map(rec=>`${rec.name}审完于 ${shortTime(rec.reviewed_at)}`),...(review.final?[`定名单用的是${review.final.key==='ai'?'AI 初审':`${review.final.name}那份`}，${review.final.total} 分。`]:[])]:[])].map((text,i)=><p key={i} className="rv-notes">{text}</p>)}</div>;
}

/** 定名单时，几份里换一份用。 */
export function ComparePane({row,fixed,onPick,onClose}:{row:Ready;fixed:boolean;/** 空是用回 AI 选的 */onPick:(key:string)=>void;onClose:()=>void}){
 const {review}=row,now=review.final?.key,records=review.records.filter(seen),given=aiTotal(row),name=now==='ai'?'AI 初审':review.final?.name;
 return <DialogPane label={`${row.name}，几份评分对比`} className="aw-d aw-mid rv-d rv-cmp0" onClose={onClose} header={close=><><b title={row.name}>{row.name}</b><em>{who(row)}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><>
  <div className="pane__body aw-body" tabIndex={-1}><div><CompareTable review={review}/>{review.pick_why&&<p className="rv-notes">AI 选的理由：{firstLine(review.pick_why)}</p>}</div></div>
  <footer className="aw-end"><small>AI 初审给了 {given} 分</small>{!fixed&&now!=='ai'&&<button type="button" className="aw-b" onClick={()=>{onPick('ai');close();}}>用 AI 初审的</button>}{!fixed&&records.filter(rec=>rec.key!==now).map(rec=><button key={rec.key} type="button" className="aw-b" onClick={()=>{onPick(rec.key);close();}}>换成{rec.name}的</button>)}<button type="button" className="aw-b is-main" onClick={()=>{if(!fixed&&now&&!review.picked)onPick(now);close();}}>{fixed?'好了':`就用${name}的`}</button></footer></>}</DialogPane>;
}

/** 案例详情里的评审记录；这一项没有记录就不显示。 */
export function CaseRecords({id}:{id:string}){
 const [review,setReview]=useState<Review|null>(null);
 useEffect(()=>{let on=true;setReview(null);airGet<Review|null>(`/reviews/${id}`).then(next=>{if(on)setReview(next);},()=>{});return()=>{on=false;};},[id]);
 return review?.records.length?<CompareTable review={review} ai/>:null;
}
