// 成果评审各页面共用的类型、排序和小标签。
import {TIER_NAMES,type AirPeriod,type AirSubmission,type SentFile} from './airesultsData';
import type {Story} from './airesultsStoryDoc';

export type Verify='todo'|'used'|'unused';
/** 一处证据缺口：要弄清什么、材料里缺什么、影响哪几个小项（tier 是档位）。 */
export type Gap={what:string;lacks:string;affects:string[]};
/** 回复以后这一件的说法；claimed 是只有提报人自己这么说。 */
export type GapSaid={what:string;state:'proven'|'refuted'|'claimed'|'unclear';note:string};
export type Outcome=''|'1'|'2'|'3'|'full'|'evidence'|'no';
export type ScoreItem={key:string;axis:string;name:string;options:number[]};
/** 一句依据和它出自哪份材料。 */
export type Why={why:string;source:string};
type Ai={scores:Record<string,Why&{value:number}>;materials:{label:string;attachment_id:string|null;opened:boolean}[];
 tier:number;potential:number;signals:string[];duplicate:string;risk:string;reason:string;verify:string;/** 要核实的事，按重要程度排好；早先初审的没有，只有 verify 那一句。 */gaps?:Gap[]};
/** 一位评审人对一项的评审；自己没审完时，别人的只有姓名和审没审完。 */
export type Rec={id:string|null;/** 这份记录的编号，还没动过的为空。 */key:string;name:string;reviewed_at:string|null;scores?:Record<string,number>|null;edits?:Review['edits'];verify?:Verify;verify_note?:string;total?:number};
/** 选定的那一份，也就是 AI小组评审稿，定奖和发布用它；key 是 ai 或记录编号。 */
type Final={key:string;name:string;total:number;scores:Record<string,number>;reason:string;verify:Verify;used:boolean;/** 证据最高支持到几档，0 是不能定档。 */cap:number};
/** 一次发给同事的核实，本期评审人都看得到。 */
export type Check={text:string;recipients:{kind:'dept'|'member';id:string;name:string;ok:boolean;/** 发给部门的，部门里有一个人回复就算。 */replied:boolean}[];sent_at:string;sent_name:string};
/** 同事的回复；own 是提报人本人，说在用不算核实。 */
export type Reply={name:string;department:string;own:boolean;/** 提报人本人没有选项，是空的。 */answer:'using'|'used'|'never'|'';note:string;replied_at:string;files:(SentFile&{/** AI 放到哪；空是还没看，按佐证材料放；none 是和成果无关。 */place:''|'file'|'proof'|'none';about:string;opened:boolean})[]};
/** 外层的分数、依据、核实和 reviewed_at 是当前评审人自己那份。 */
export type Review={ai_status:'queued'|'running'|'done'|'failed';ai_error:string;items:ScoreItem[];ai:Ai|null;scores:Record<string,number>|null;/** 改过的依据和判断；AI 原来写的在 ai 里。 */edits:{why?:Record<string,Why>;reason?:string};
 verify:Verify;verify_note:string;reviewed_at:string|null;outcome:Outcome;exception_reason:string;exception_note:string;/** AI 建议的结果和理由，管理员改了结果也留着。 */suggest:Outcome;suggest_why:string;
 story:Story|null;story_confirmed_at:string|null;total:number;used:boolean;records:Rec[];checks:Check[];replies:Reply[];check_state:''|'queued'|'running'|'done'|'failed';/** AI 按回复判断的，先替评审人选好；todo 是看不出来。 */check_result:{verify:Verify;note:string;gaps?:GapSaid[]}|null;/** 管理员选的那份，没选过是空的。 */picked:string;/** AI 选的那份和它的理由。 */pick_ai:string;pick_why:string;/** 用每一份的分各会得什么结果；只有几位评审人、排过名单的才有。 */routes:Record<string,Outcome>;final:Final|null};
export type Row=AirSubmission&{review:Review|null};
/** AI 初审已完成、可以审核的一项。 */
export type Ready=AirSubmission&{review:Review&{ai:Ai;scores:Record<string,number>}};
/** 同事补充、还没并入的材料，截图接着提报的往下编号，和后端 added 一致。 */
export const added=(row:Ready)=>{let shots=row.attachments.filter(a=>a.image&&a.role!=='deck').length;
 return row.review.replies.flatMap(reply=>reply.files.filter(file=>!file.merged&&file.place!=='none').map(file=>({...file,by:reply.name,label:file.image?`截图 ${++shots}`:file.filename})));};
type Person={id:string;name:string};
export type Rule='any'|'all';
export type Desk={period:AirPeriod;me:string;reviewers:(Person&{done:number;reminded_at:string|null})[];candidates:(Person&{level:number})[];locked_by:string;/** 送审发给了谁，谁确定了、写了什么；comments 按提报编号。解锁后确定作废，点评还在，重新送审才清掉。 */final_to:{userid:string;name:string;avatar_id?:number|null;ok:boolean;at:string|null;overall:string;comments:Record<string,string>}[];/** 一人确定就能公布，还是要全员确定。 */final_rule:Rule;final_sent_at:string|null;final_reminded_at:string|null;/** AI 排名单到哪一步了。 */award_status:''|'queued'|'running'|'done'|'failed';award_error:string;/** 几分到哪一档，fix 是补了材料有可能获奖的最低分；没填是空的。 */lines:Record<string,number>;items:Row[];quotas:Record<string,number>;outcomes:Record<string,string>;reasons:string[];ready:boolean;checks:{key:string;ok:boolean;text:string}[]};
export type Send=(method:string,path:string,body:unknown,local?:(row:Row)=>Row)=>Promise<boolean>;

export const isReady=(row:Row):row is Ready=>Boolean(row.review?.ai&&row.review.scores);
export const isWin=(outcome:Outcome)=>outcome==='1'||outcome==='2'||outcome==='3';
export const aiTotal=(row:Ready)=>Object.values(row.review.ai.scores).reduce((a,b)=>a+b.value,0);
export const allDone=(row:Row)=>Boolean(row.review?.records.length&&row.review.records.every(rec=>rec.reviewed_at));
export const scoreOf=(row:Ready)=>row.review.final?.total??row.review.total;
/** 现在的分数和证据支持哪一档；kind 是审核时归在哪一组：0 建议获奖，1 补材料可能获奖，2 建议不入选。 */
export function viewOf({review}:Ready,lines:Record<string,number>,at=review):{tier:number;kind:0|1|2;text:string}{
 const {ai}=review,known=at.verify==='used'||at.verify==='todo'&&!!ai.tier,tiers=[ai.tier,at.verify==='used'?ai.potential:0].filter(Boolean),cap=known?tiers.length?Math.min(...tiers):3:0;
 const scored='3' in lines?[1,2,3].find(tier=>at.total>=lines[tier])??0:cap||1,tier=cap&&scored?Math.max(cap,scored):0;
 if(tier)return {tier,kind:0,text:`建议${TIER_NAMES[tier]}`};
 return at.verify!=='unused'&&(ai.potential||ai.tier)&&at.total>=(lines.fix??0)?{tier:0,kind:1,text:'补材料可能获奖'}:{tier:0,kind:2,text:'建议不入选'};
}
export const who=(row:AirSubmission)=>[row.owner_name,row.owner_department].filter(Boolean).join(' · ');
export const sameOwner=(a:AirSubmission,b:AirSubmission)=>people(a).some(name=>people(b).includes(name));
/** 名字多时用顿号，两个人用「和」。 */
export const names=(list:string[])=>list.length===2?list.join('和'):list.join('、');
/** 一句话：去掉最后的句号，只留第一句。 */
export const firstLine=(text:string)=>text.split(/[。\n]/)[0].trim();
export const byMine=(a:Ready,b:Ready)=>b.review.total-a.review.total||(a.code??'').localeCompare(b.code??'');
export const byScore=(a:Ready,b:Ready)=>scoreOf(b)-scoreOf(a)||(a.code??'').localeCompare(b.code??'');
/** 获奖成果的顺序：先按档位，再按分数。 */
export const byAward=(a:Ready,b:Ready)=>Number(a.review.outcome)-Number(b.review.outcome)||byScore(a,b);
/** 几位评审人核实的说法不一样。 */
export const splitOf=(review:Review)=>new Set(review.records.filter(rec=>rec.reviewed_at&&rec.verify&&rec.verify!=='todo').map(rec=>rec.verify)).size>1;
export const people=(row:AirSubmission)=>row.owner_name.split(/[、,，/／\s]+/).filter(Boolean);
