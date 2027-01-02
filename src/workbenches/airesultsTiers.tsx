// 三档名单：定名单时能换档，送审以后只看。业务说明见 docs/business/AI成果共享.md。
import type {ReactNode} from 'react';
import {ChevronRight} from '../icons';
import {Art} from './airesultsArt';
import {cx,kindId,TIERS} from './airesultsKit';
import {byScore,firstLine,scoreOf,who,type Desk,type Ready} from './airesultsReviewParts';

export const LEVELS=['1','2','3'] as const;
/** 名单上每一项写的那句理由：AI 排的用排名单时的，手动换过的用评审意见。 */
export const reasonOf=({review}:Ready)=>firstLine(review.suggest===review.outcome&&review.suggest_why||review.final?.reason||review.ai.reason);
export function Tiers({desk,won,fixed,tags,menu,below,marked,onOpen}:{desk:Desk;won:Ready[];/** 只看：空的档不列，也不写名额 */fixed:boolean;tags?:(row:Ready)=>ReactNode;menu?:(row:Ready)=>ReactNode;/** 一项下面的点评 */below?:(row:Ready)=>ReactNode;marked?:(row:Ready)=>boolean;onOpen:(row:Ready)=>void}){
 const tier=(level:typeof LEVELS[number])=>{const list=won.filter(row=>row.review.outcome===level).sort(byScore),room=desk.quotas[level]-list.length;if(fixed&&!list.length)return null;
  return <section key={level} className="aw-box rv-col"><h4>{TIERS[+level-1]}<em className="aw-num" data-over={!fixed&&room<0||undefined}>{fixed?`${list.length} 项`:`${list.length} / ${desk.quotas[level]}`}</em>{!fixed&&room>0&&<small>还能放 {room} 项</small>}</h4>
   {list.map(row=>{const first=level==='1'&&list.length===1;return <div key={row.id}><div className={cx('rv-item is-tier',first&&'is-first',marked?.(row)&&'is-marked')}>{first&&<span className="rv-art" aria-hidden="true"><Art kind={kindId(row.review.story?.main_kind||row.kinds[0]||'')}/></span>}
     <span><button type="button" title="看获奖介绍" onClick={()=>onOpen(row)}><b>{row.name}</b></button><small>{who(row)}</small>{tags?.(row)}<p>{reasonOf(row)}</p></span><u>{scoreOf(row)}</u>{menu?menu(row):<ChevronRight size={16}/>}</div>{below?.(row)}</div>;})}
   {!list.length&&<p className="rv-none">还没有，可以空着</p>}</section>;};
 const left=[tier('1'),tier('2')],right=tier('3');
 return <div className="rv-tiers">{left.some(Boolean)&&<div>{left}</div>}{right&&<div>{right}</div>}</div>;
}
