// 成果评审各页面共用的类型、排序和小标签。
import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {TIER_NAMES,type AirPeriod,type AirSubmission,type SentFile} from './airesultsData';
import {tierClass} from './airesultsCommon';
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
type Final={key:string;name:string;total:number;verify:Verify;used:boolean;cap:number};
/** 一次发给同事的核实，本期评审人都看得到。 */
export type Check={text:string;recipients:{kind:'dept'|'member';id:string;name:string;ok:boolean;/** 发给部门的，部门里有一个人回复就算。 */replied:boolean}[];sent_at:string;sent_name:string};
/** 同事的回复；own 是提报人本人，说在用不算核实。 */
export type Reply={name:string;department:string;own:boolean;/** 提报人本人没有选项，是空的。 */answer:'using'|'used'|'never'|'';note:string;replied_at:string;files:(SentFile&{/** AI 放到哪；空是还没看，按佐证材料放；none 是和成果无关。 */place:''|'file'|'proof'|'none';about:string;opened:boolean})[]};
/** 外层的分数、依据、核实和 reviewed_at 是当前评审人自己那份。 */
export type Review={ai_status:'queued'|'running'|'done'|'failed';ai_error:string;items:ScoreItem[];ai:Ai|null;scores:Record<string,number>|null;/** 改过的依据和判断；AI 原来写的在 ai 里。 */edits:{why?:Record<string,Why>;reason?:string};
 verify:Verify;verify_note:string;reviewed_at:string|null;outcome:Outcome;exception_reason:string;exception_note:string;/** AI 建议的结果和理由，管理员改了结果也留着。 */suggest:Outcome;suggest_why:string;
 story:Story|null;story_confirmed_at:string|null;total:number;used:boolean;records:Rec[];checks:Check[];replies:Reply[];check_state:''|'queued'|'running'|'done'|'failed';/** AI 按回复判断的，先替评审人选好；todo 是看不出来。 */check_result:{verify:Verify;note:string;gaps?:GapSaid[]}|null;/** 管理员选的那份；只有一位评审人时不用选，这里是空的。 */picked:string;final:Final|null};
export type Row=AirSubmission&{review:Review|null};
/** AI 初审已完成、可以审核的一项。 */
export type Ready=AirSubmission&{review:Review&{ai:Ai;scores:Record<string,number>}};
/** 同事补充、还没并入的材料，截图接着提报的往下编号，和后端 added 一致。 */
export const added=(row:Ready)=>{let shots=row.attachments.filter(a=>a.image&&a.role!=='deck').length;
 return row.review.replies.flatMap(reply=>reply.files.filter(file=>!file.merged&&file.place!=='none').map(file=>({...file,by:reply.name,label:file.image?`截图 ${++shots}`:file.filename})));};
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

/** 停在页面底部的操作栏。右边放不下「问 AI」时，把它抬到操作栏上面，免得挡住按钮。 */
export function BottomBar({children}:{children:ReactNode}){
 const bar=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{const node=bar.current!,slot=node.closest<HTMLElement>('.workbench-chat-slot');if(!slot)return;
  // 160px 是「继续问 AI」连同右边距占的宽度
  const run=()=>{const lift=slot.getBoundingClientRect().right-node.getBoundingClientRect().right<160;node.toggleAttribute('data-lift',lift);if(lift)slot.style.setProperty('--chat-bottom',node.offsetHeight+'px');else slot.style.removeProperty('--chat-bottom');};
  const watch=new ResizeObserver(run);run();watch.observe(node);watch.observe(slot);return()=>{watch.disconnect();slot.style.removeProperty('--chat-bottom');};},[]);
 return <div className="rv-bottom" ref={bar}>{children}</div>;
}
export function Evidence({review}:{review:{used:boolean;verify:Verify}}){
 if(review.used)return <span className="air-status air-status--ok">有人使用</span>;
 if(review.verify==='unused')return <span className="air-status">没人使用</span>;
 return <span className="air-status air-status--warn">待核实</span>;
}
export function Marks({ai}:{ai:Ai}){
 return <>{ai.signals.map(x=><span key={x} className="rv-sig">{x}</span>)}{ai.duplicate&&<span className="rv-sig rv-sig--warn">疑似重复</span>}{ai.risk&&<span className="rv-sig rv-sig--warn" title={ai.risk}>有疑点</span>}</>;
}
