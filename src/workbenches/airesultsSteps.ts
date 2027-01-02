import {mmdd} from './airesultsDates';
import type {AirPeriod} from './airesultsData';

export type Step={name:string;day:string;state:'done'|'now'|'next'};
/** 这一期走到哪一步：提报、评审、公布、共享会。概览和应用卡片同一份。 */
export function stepsOf(period:AirPeriod):Step[]{
  const now={upcoming:0,collecting:0,closed:1,reviewing:1,published:period.share.done?4:3}[period.stage];
  const next=new Date(new Date(period.closes_at).getTime()+86400000).toISOString();
  return ([['提报',now===0?`${mmdd(period.closes_at)} 截止`:`${mmdd(period.opens_at)} 起`],['评审',`${mmdd(period.review_started_at??next)} 起`],
    ['公布',period.published_at?mmdd(period.published_at):'评完公布'],['共享会',period.share.at?mmdd(period.share.at):'时间待定']] as const)
    .map(([name,day],at)=>({name,day,state:at<now?'done':at===now?'now':'next'}));
}
