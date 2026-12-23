// 成果评审各页面共用的类型、排序和小标签。
import {TIER_NAMES,type AirPeriod,type AirSubmission} from './airesultsData';
import {tierClass} from './airesultsCommon';
import type {Story} from './airesultsStoryDoc';

export type Verify='todo'|'used'|'unused';
export type Outcome=''|'1'|'2'|'3'|'full'|'evidence'|'no';
export type ScoreItem={key:string;axis:string;name:string;options:number[]};
/** 一句依据和它出自哪份材料。 */
export type Why={why:string;source:string};
type Ai={scores:Record<string,Why&{value:number}>;materials:{label:string;attachment_id:string|null;opened:boolean}[];
 tier:number;potential:number;signals:string[];duplicate:string;risk:string;reason:string;verify:string};
/** 一位评审人对一项的评审；自己没审完时，别人的只有姓名和审没审完。 */
export type Rec={id:string|null;/** 这份记录的编号，还没动过的为空。 */key:string;name:string;reviewed_at:string|null;scores?:Record<string,number>|null;edits?:Review['edits'];verify?:Verify;verify_note?:string;total?:number};
/** 选定的那一份，也就是 AI小组评审稿，定奖和发布用它；key 是 ai 或记录编号。 */
type Final={key:string;name:string;total:number;verify:Verify;used:boolean;cap:number;risk_ok:boolean};
/** 外层的分数、依据、核实和 reviewed_at 是当前评审人自己那份。 */
export type Review={ai_status:'queued'|'running'|'done'|'failed';ai_error:string;items:ScoreItem[];ai:Ai|null;scores:Record<string,number>|null;/** 改过的依据和判断；AI 原来写的在 ai 里。 */edits:{why?:Record<string,Why>;reason?:string};
 verify:Verify;verify_note:string;risk_ok:boolean;reviewed_at:string|null;outcome:Outcome;exception_reason:string;exception_note:string;/** AI 建议的结果和理由，管理员改了结果也留着。 */suggest:Outcome;suggest_why:string;
 story:Story|null;story_confirmed_at:string|null;total:number;used:boolean;records:Rec[];/** 管理员选的那份；只有一位评审人时不用选，这里是空的。 */picked:string;final:Final|null};
export type Row=AirSubmission&{review:Review|null};
/** AI 初审已完成、可以审核的一项。 */
export type Ready=AirSubmission&{review:Review&{ai:Ai;scores:Record<string,number>}};
type Person={id:string;name:string};
export type Rule='any'|'all';
export type Desk={period:AirPeriod;me:string;reviewers:(Person&{done:number})[];candidates:(Person&{level:number})[];locked_by:string;/** 送审发给了谁，谁确定了、写了什么；comments 按提报编号。解锁后确定作废，点评还在，重新送审才清掉。 */final_to:{userid:string;name:string;avatar_id?:number|null;ok:boolean;at:string|null;overall:string;comments:Record<string,string>}[];/** 一人确定就能公布，还是要全员确定。 */final_rule:Rule;final_sent_at:string|null;items:Row[];quotas:Record<string,number>;outcomes:Record<string,string>;reasons:string[];ready:boolean;checks:{key:string;ok:boolean;text:string}[]};
export type Send=(method:string,path:string,body:unknown,local?:(row:Row)=>Row)=>Promise<boolean>;

export const errText=(error:unknown)=>error instanceof Error?error.message:'操作没有完成，请重试';
export const isReady=(row:Row):row is Ready=>Boolean(row.review?.ai&&row.review.scores);
export const isWin=(outcome:Outcome)=>outcome==='1'||outcome==='2'||outcome==='3';
export const aiTotal=(row:Ready)=>Object.values(row.review.ai.scores).reduce((a,b)=>a+b.value,0);
export const allDone=(row:Row)=>Boolean(row.review?.records.length&&row.review.records.every(rec=>rec.reviewed_at));
export const scoreOf=(row:Ready)=>row.review.final?.total??row.review.total;
export const byMine=(a:Ready,b:Ready)=>b.review.total-a.review.total||(a.code??'').localeCompare(b.code??'');
export const byScore=(a:Ready,b:Ready)=>scoreOf(b)-scoreOf(a)||(a.code??'').localeCompare(b.code??'');
/** 获奖成果的顺序：先按档位，再按分数。 */
export const byAward=(a:Ready,b:Ready)=>Number(a.review.outcome)-Number(b.review.outcome)||byScore(a,b);
export const people=(row:AirSubmission)=>row.owner_name.split(/[、,，/／\s]+/).filter(Boolean);
export const tierOf=(tier:number)=>tierClass(TIER_NAMES[tier]);

export function Evidence({review}:{review:{used:boolean;verify:Verify}}){
 if(review.used)return <span className="air-status air-status--ok">有人使用</span>;
 if(review.verify==='unused')return <span className="air-status">没人使用</span>;
 return <span className="air-status air-status--warn">待核实</span>;
}
export function Marks({ai}:{ai:Ai}){
 return <>{ai.signals.map(x=><span key={x} className="rv-sig">{x}</span>)}{ai.duplicate&&<span className="rv-sig rv-sig--warn">疑似重复</span>}{ai.risk&&<span className="rv-sig rv-sig--warn">有疑点</span>}</>;
}
