// 「成果评审」：AI 初审、人工审核、选定评审稿、定奖、锁定结果。发布在提报管理的期次设置里。业务说明见 docs/business/AI成果共享.md。
// 每个小项的名称和分值由接口下发，不写在前端代码里。
import {lazy,Suspense,useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {Check,ChevronRight,ClipboardCheck,Lock,Search,UserRoundPen} from 'lucide-react';
import {SegmentedControl} from '../components/SegmentedControl';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {DiscardChangesDialog} from '../components/Interaction';
import {toast} from '../components/Toaster';
import './airesults.css';
import './airesultsReview.css';
import {airGet,airSend,loadAir,shortTime,useAir,TIER_NAMES,type AirPeriod,type AirSubmission} from './airesultsData';
import {tierClass} from './airesultsCommon';
import {StoryEditor} from './airesultsStory';
import {ReviewItem} from './airesultsReviewItem';
import {Award,Sent} from './airesultsAward';
import {RecordList,RecordPage} from './airesultsReviewRecord';
import type {Story} from './airesultsStoryDoc';

// 期次设置在提报管理那一块里，点「去公布」时才下载
const PeriodSettings=lazy(()=>import('./airesultsManage').then(module=>({default:module.PeriodSettings})));

type Tab='初审'|'比稿'|'评审记录'|'定奖'|'送审';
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
type Row=AirSubmission&{review:Review|null};
/** AI 初审已完成、可以审核的一项。 */
export type Ready=AirSubmission&{review:Review&{ai:Ai;scores:Record<string,number>}};
type Person={id:string;name:string};
export type Rule='any'|'all';
export type Desk={period:AirPeriod;me:string;reviewers:(Person&{done:number})[];candidates:(Person&{level:number})[];locked_by:string;/** 送审发给了谁，谁确定了、写了什么；comments 按提报编号。解锁后确定作废，点评还在，重新送审才清掉。 */final_to:{userid:string;name:string;avatar_id?:number|null;ok:boolean;at:string|null;overall:string;comments:Record<string,string>}[];/** 一人确定就能公布，还是要全员确定。 */final_rule:Rule;final_sent_at:string|null;items:Row[];quotas:Record<string,number>;outcomes:Record<string,string>;reasons:string[];ready:boolean;checks:{key:string;ok:boolean;text:string}[]};
export type Send=(method:string,path:string,body:unknown,local?:(row:Row)=>Row)=>Promise<boolean>;

const errText=(error:unknown)=>error instanceof Error?error.message:'操作没有完成，请重试';
const isReady=(row:Row):row is Ready=>Boolean(row.review?.ai&&row.review.scores);
export const isWin=(outcome:Outcome)=>outcome==='1'||outcome==='2'||outcome==='3';
const aiTotal=(row:Ready)=>Object.values(row.review.ai.scores).reduce((a,b)=>a+b.value,0);
const allDone=(row:Row)=>Boolean(row.review?.records.length&&row.review.records.every(rec=>rec.reviewed_at));
export const scoreOf=(row:Ready)=>row.review.final?.total??row.review.total;
const byMine=(a:Ready,b:Ready)=>b.review.total-a.review.total||(a.code??'').localeCompare(b.code??'');
export const byScore=(a:Ready,b:Ready)=>scoreOf(b)-scoreOf(a)||(a.code??'').localeCompare(b.code??'');
/** 获奖成果的顺序：先按档位，再按分数。 */
export const byAward=(a:Ready,b:Ready)=>Number(a.review.outcome)-Number(b.review.outcome)||byScore(a,b);
export const people=(row:AirSubmission)=>row.owner_name.split(/[、,，/／\s]+/).filter(Boolean);
export const tierOf=(tier:number)=>tierClass(TIER_NAMES[tier]);

/** 评审数据：改动先在本地生效再保存，返回后以服务器为准；初审进行中每 4 秒刷新一次。 */
function useDesk(periodId:string){
 const [desk,setDesk]=useState<Desk|null>(null);const [error,setError]=useState('');
 const last=useRef(0);
 const load=useCallback(async()=>{const mine=++last.current;
  try{const data=await airGet<Desk>(`/periods/${periodId}/reviews`);if(mine===last.current){setDesk(data);setError('');}}
  catch(e){if(mine===last.current)setError(errText(e));}},[periodId]);
 useEffect(()=>{void load();},[load]);
 const busy=desk?.items.some(row=>row.review?.ai_status==='queued'||row.review?.ai_status==='running');
 useEffect(()=>{if(!busy)return;const timer=window.setInterval(()=>void load(),4000);return()=>window.clearInterval(timer);},[busy,load]);
 const send:Send=async(method,path,body,local)=>{const mine=++last.current;
  if(local)setDesk(d=>d&&{...d,items:d.items.map(local)});
  try{const data=await airSend<Desk>(method,path,body);if(mine===last.current)setDesk(data);return true;}
  catch(e){toast(errText(e),{tone:'error'});void load();return false;}};
 return {desk,error,load,send};
}

export function Evidence({review}:{review:{used:boolean;verify:Verify}}){
 if(review.used)return <span className="air-status air-status--ok">有人使用</span>;
 if(review.verify==='unused')return <span className="air-status">没人使用</span>;
 return <span className="air-status air-status--warn">待核实</span>;
}
export function Marks({ai}:{ai:Ai}){
 return <>{ai.signals.map(x=><span key={x} className="rv-sig">{x}</span>)}{ai.duplicate&&<span className="rv-sig rv-sig--warn">疑似重复</span>}{ai.risk&&<span className="rv-sig rv-sig--warn">有疑点</span>}</>;
}

function Steps({at,desk,ready}:{at:number;desk:Desk;ready:Ready[]}){
 const total=desk.items.length,done=ready.filter(allDone).length,won=ready.filter(row=>isWin(row.review.outcome)).length;
 const rows:[string,ReactNode][]=[['AI 初审',<><b className="num">{ready.length}</b> / <span className="num">{total}</span> 项</>],['人工审核',<><b className="num">{done}</b> / <span className="num">{total}</span> 项</>],
  ['比稿',<><b className="num">{ready.filter(row=>row.review.final).length}</b> / <span className="num">{total}</span> 项</>],['定奖',<>已选 <b className="num">{won}</b> 项</>],['送审',!desk.period.locked_at?'未开始':!desk.final_to.length?'已锁定':!desk.period.final_waiting?'已确定':<><b className="num">{desk.final_to.filter(person=>person.at).length}</b> / <span className="num">{desk.final_to.length}</span> 人</>]];
 return <ol className="rv-steps">{rows.map(([title,detail],k)=><li key={title} className={k<at?'is-done':k===at?'is-now':''} aria-current={k===at?'step':undefined}>
  <span className="rv-steps__dot">{k<at?<Check size={14} strokeWidth={1.75} aria-hidden="true"/>:<span className="num">{k+1}</span>}</span><span><strong>{title}</strong><small>{detail}</small></span></li>)}</ol>;
}

/* ---------- AI 初审 ---------- */
function FirstPass({desk,ready,onStart}:{desk:Desk;ready:Ready[];onStart:(submission?:string)=>void}){
 const waiting=desk.items.filter(row=>!isReady(row)),total=desk.items.length;
 const failed=waiting.filter(row=>!row.review||row.review.ai_status==='failed').length,running=waiting.length>failed;
 if(!waiting.length)return null;
 return <section className="air-pcard"><h3>{running?'正在初审':<><span className="num">{failed}</span> 项初审没完成</>}<span className="air-pcard__tags air-muted">{running?'可以离开这一页':<button type="button" className="secondary-button air-small" onClick={()=>onStart()}>全部重试</button>}</span></h3>
  {running&&<div className="air-bar"><i style={{width:`${ready.length/total*100}%`}}/></div>}
  <ul className="rv-run">{waiting.map(row=>{const state=row.review?.ai_status;return <li key={row.id}><span>{row.name}{state==='failed'&&<small>{row.review?.ai_error}</small>}</span>
   {state==='running'?<span className="air-status air-status--warn">正在看材料</span>:state==='queued'?<span className="air-status">排队中</span>
    :<><span className="air-status air-status--error">{state?'没完成':'没开始'}</span><button type="button" className="secondary-button air-small" onClick={()=>onStart(row.id)}>重试</button></>}</li>;})}</ul></section>;
}

/* ---------- 审核列表 ---------- */
const FILTERS=['未完成','已完成','全部'] as const;
function ReviewList({rows:all,onOpen}:{rows:Ready[];onOpen:(id:string)=>void}){
 const [filter,setFilter]=useState<typeof FILTERS[number]>(()=>all.some(row=>!row.review.reviewed_at)?'未完成':'全部');const [query,setQuery]=useState('');
 const rows=all.filter(row=>(filter==='全部'||(filter==='已完成')===Boolean(row.review.reviewed_at))&&(!query||(row.name+row.owner_name+row.owner_department).includes(query.trim()))).sort(byMine);
 return <><div className="air-toolbar"><label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索成果或提报人" aria-label="搜索成果"/></label>
   <SegmentedControl value={filter} options={FILTERS} onChange={setFilter} label="审核状态"/><span className="air-toolbar__spacer"/><span className="air-muted">按分数从高到低</span></div>
  <div className="rv-list">{rows.map(row=><button key={row.id} type="button" className="rv-row" onClick={()=>onOpen(row.id)}>
    <span className="rv-row__score"><b className="num">{row.review.total}</b><small>{row.review.reviewed_at?'已审':'AI'}</small></span>
    <span className="rv-row__main"><strong>{row.name}</strong><small>{[row.owner_department,row.owner_name].filter(Boolean).join(' · ')}</small></span>
    <span className="rv-row__sig"><Marks ai={row.review.ai}/></span>
    <span className="rv-row__tier">{row.review.ai.tier>0&&<span className={tierOf(row.review.ai.tier)}>建议{TIER_NAMES[row.review.ai.tier]}</span>}<Evidence review={row.review}/></span>
    <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>)}
   {!rows.length&&<EmptyState icon={ClipboardCheck} title={query?'没有符合条件的成果':'这一栏没有成果'} compact/>}</div></>;
}

/* ---------- 评审人 ---------- */
function PeoplePicker({list,value,onChange}:{list:Desk['candidates'];value:string[];onChange:(value:string[])=>void}){
 return <div className="rv-reasons" role="group" aria-label="本期评审人">{list.map(person=>{const on=value.includes(person.id);return <button key={person.id} type="button" role="checkbox" aria-checked={on} onClick={()=>onChange(on?value.filter(id=>id!==person.id):[...value,person.id])}>{person.name}</button>;})}</div>;
}
function Reviewers({desk,send}:{desk:Desk;send:Send}){
 const [chosen,setChosen]=useState<string[]|null>(null);const [busy,setBusy]=useState(false);
 const list=[...desk.candidates,...desk.reviewers.filter(person=>!desk.candidates.some(x=>x.id===person.id)).map(person=>({...person,level:3}))],total=desk.items.length;
 return <section className="air-pcard rv-people"><h3>本期评审人</h3><ul>{desk.reviewers.map(person=><li key={person.id}><strong>{person.name}{person.id===desk.me&&'（我）'}</strong><span className={'air-status'+(person.done===total?' air-status--ok':'')}>{person.done===total?'都审完了':<>已审 <span className="num">{person.done} / {total}</span></>}</span></li>)}</ul>
  {desk.candidates.length>0&&!desk.period.locked_at&&<button type="button" className="secondary-button air-small" onClick={()=>setChosen(desk.reviewers.map(person=>person.id))}><UserRoundPen size={14} strokeWidth={1.75} aria-hidden="true"/>调整</button>}
  {chosen&&<DiscardChangesDialog intent="primary" title="本期由谁评审？" description="每人各审一份，都审完后选定其中一份作为评审稿。移出的人已经写的会留着，但不能选；加回来还能接着用。" cancelLabel="取消" confirmLabel={busy?'正在保存…':'保存'} confirmDisabled={!chosen.length} disabled={busy}
   onCancel={()=>setChosen(null)} onDiscard={async()=>{setBusy(true);const done=await send('PUT',`/periods/${desk.period.id}/reviewers`,{reviewers:chosen});setBusy(false);if(done)setChosen(null);}}><PeoplePicker list={list} value={chosen} onChange={setChosen}/></DiscardChangesDialog>}</section>;
}

/** 选定评审稿的进度，放在评审人进度的位置。 */
function Picking({ready,total}:{ready:Ready[];total:number}){
 const done=ready.filter(row=>row.review.final).length;
 return <section className="air-pcard rv-people"><h3>评审稿</h3><ul>{done===total?<li><span className="air-status air-status--ok">全部完成 <span className="num">{total}</span> 项</span></li>
  :<><li><strong>未完成</strong><span className="air-status air-status--warn"><span className="num">{total-done}</span> 项</span></li><li><strong>已完成</strong><span className="air-status"><span className="num">{done}</span> 项</span></li></>}</ul></section>;
}

/* ---------- 页面 ---------- */
export function ReviewPage(){
 const {periods,level}=useAir();
 // 正在评的那一期：已截止或评审中的里面最早的一期；都没有时说明现状
 const period=[...periods].filter(p=>p.stage==='closed'||p.stage==='reviewing').sort((a,b)=>a.id.localeCompare(b.id))[0];
 // 已发布的期次留着评审记录，可以切过去看
 const [past,setPast]=useState<string[]|null>(null);const [pick,setPick]=useState('');
 useEffect(()=>{void airGet<string[]>('/reviews').then(setPast,()=>setPast([]));},[]);
 const ids=[...(period?[period.id]:[]),...(past??[]).filter(id=>id!==period?.id)],now=ids.includes(pick)?pick:ids[0];
 if(now)return <PeriodReview key={now} periodId={now} level={level} periods={ids.map(id=>({value:id,label:periods.find(p=>p.id===id)?.label??id}))} onPeriod={setPick}/>;
 if(!past)return <WorkbenchLoading title="正在加载成果评审" local/>;
 const collecting=periods.find(p=>p.stage==='collecting');
 return <div className="air-page"><EmptyState icon={ClipboardCheck} title="现在没有要评审的期次">{collecting?<span>{collecting.label}还在征集，<span className="num">{shortTime(collecting.closes_at)}</span> 截止后可以开始初审。</span>:<span>已发布的结果在案例库和提报管理里看。</span>}</EmptyState></div>;
}

function PeriodReview({periodId,level,periods,onPeriod}:{periodId:string;level:number;periods:{value:string;label:string}[];onPeriod:(id:string)=>void}){
 const {desk,error,load,send}=useDesk(periodId);
 const [tab,setTab]=useState<Tab|''>('');const [record,setRecord]=useState<string|null>(null);const [line,setLine]=useState<string[]>([]);const [chosen,setChosen]=useState<string[]>([]);const [open,setOpen]=useState<string|null>(null);const [story,setStory]=useState<string|null>(null);
 const [asking,setAsking]=useState(false);const [settings,setSettings]=useState(false);const [busy,setBusy]=useState(false);
 const [again,setAgain]=useState<{row:Ready;done:(ok:boolean)=>void}|null>(null);
 const page=useRef<HTMLDivElement>(null),first=useRef<Tab|''>('');
 if(!desk)return error?<PageState error onRetry={()=>void load()}>成果评审读取失败：{error}</PageState>:<WorkbenchLoading title="正在加载成果评审" local/>;
 const ready=desk.items.filter(isReady),locked=Boolean(desk.period.locked_at),started=desk.items.some(row=>row.review);
 // 逐项翻看的顺序按 AI 的分数排，改分时不跳动
 const order=[...ready].sort((a,b)=>aiTotal(b)-aiTotal(a)||(a.code??'').localeCompare(b.code??''));
 const published=desk.period.stage==='published',mine=desk.reviewers.some(person=>person.id===desk.me),reviewed=desk.items.every(allDone);
 // 一步做完才进下一步：所有人审完全部成果才能选定，全部选定才能定奖。没轮到的标签上锁，点了说明还差什么
 const left=desk.reviewers.filter(person=>person.done<desk.items.length).map(person=>`${person.name}还有 ${desk.items.length-person.done} 项`).join('、'),unpicked=ready.filter(x=>!x.review.final).length;
 const wait=reviewed?'':left?left+'没审完':'还没有都审完',award=wait||(unpicked?`还有 ${unpicked} 项没比稿`:''),blocked:Partial<Record<Tab,string>>=published||locked?{}:{比稿:wait,定奖:award,送审:award||'结果还没锁定'};
 const at=!ready.length||ready.length<desk.items.length?0:locked?(desk.period.final_waiting?4:5):ready.some(x=>!allDone(x))?1:ready.some(x=>!x.review.final)?2:3;
 // 打开时落在正在做的阶段，之后不自动跳；前面做完的阶段随时能切回去看
 const tabs:Tab[]=published?(desk.final_to.length?['评审记录','送审']:['评审记录']):mine?['初审','比稿','定奖','送审']:reviewed?['比稿','定奖','送审']:['评审记录','比稿','定奖','送审'],step=(['','','比稿','定奖','送审','送审'] as const)[at],now=!published&&step&&tabs.includes(step)&&!blocked[step]?step:tabs[0];
 if(!first.current)first.current=now;
 const want=tab||first.current,at0=tabs.includes(want)&&!blocked[want]?want:now;
 const row=mine?order.find(x=>x.id===open):undefined,looking=order.find(x=>x.id===record),writing=order.find(x=>x.id===story);
 const winners=ready.filter(x=>isWin(x.review.outcome)).sort(byAward);
 const start=async(submission?:string)=>{setBusy(true);const done=await send('POST',`/periods/${periodId}/reviews`,{submission_id:submission??null,reviewers:submission||started||!chosen.length?null:chosen});setBusy(false);setAsking(false);if(done&&desk.period.stage==='closed')void loadAir();};
 const lock=async(value:boolean,to?:string[],rule?:Rule)=>{let next:Desk;
  try{next=await airSend<Desk>('PUT',`/periods/${periodId}/lock`,{locked:value,send_to:to??null,rule:rule??'any'});}catch(e){if(!value)toast(errText(e),{tone:'error'});void load();return errText(e);}
  await load();setTab(value?'送审':'定奖');const sent=next.final_to.filter(x=>x.ok).map(x=>x.name).join('、'),lost=next.final_to.filter(x=>!x.ok).map(x=>x.name).join('、');
  toast(!value?'已解锁，回到定奖':lost?`结果已锁定，${lost}没有送达`:sent?`结果已锁定，已发给${sent}终审`:'结果已锁定',lost?{tone:'info',duration:6000}:{});page.current?.closest('.air-root')?.scrollTo(0,0);void loadAir();return '';};
 // 选定哪一份：管理员在锁定前可以选
 const pick=level>=4&&!published&&!locked&&reviewed?(id:string,key:string):Promise<boolean>=>{const item=ready.find(x=>x.id===id)!,go=()=>send('PUT',`/reviews/${id}/pick`,{pick:key});
  // 已经定过奖的，换评审稿要重新定，先问一句
  return item.review.outcome&&key!==item.review.final?.key?new Promise(resolve=>setAgain({row:item,done:ok=>{setAgain(null);resolve(ok?go():false);}})):go();}:undefined;
 // 开始前先选评审人：默认所有评审人；一位都没有时先选上自己
 const begin=()=>{const judges=desk.candidates.filter(person=>person.level===3).map(person=>person.id);setChosen(judges.length?judges:desk.candidates.some(person=>person.id===desk.me)?[desk.me]:[]);setAsking(true);};
 return <>{looking?<RecordPage row={looking} rows={line.includes(looking.id)?line.flatMap(id=>order.filter(x=>x.id===id)):order} onOpen={setRecord} onPick={pick} onMine={mine&&!published?()=>{setOpen(looking.id);setRecord(null);}:undefined} onStory={published?undefined:()=>setStory(looking.id)}/>
  :row?<ReviewItem key={'item'+row.id} row={row} rows={order} me={desk.me} locked={locked} send={send} onOpen={setOpen} onStory={()=>setStory(row.id)} onRecord={desk.reviewers.length>1?()=>setRecord(row.id):undefined}/>:<div className="air-page" ref={page}>
   <div className="air-toolbar">{periods.length>1?<span className="air-select-wrap rv-periods"><WorkbenchOptionMenu matchAnchorWidth className="air-select" label="期次" value={periodId} display={desk.period.label} options={periods} onSelect={onPeriod}/></span>:<strong className="rv-period">{desk.period.label}</strong>}<span className={'air-status '+(published?'air-status--ok':desk.period.stage==='closed'?'air-status--warn':'air-status--review')}>{published?'已发布':desk.period.stage==='closed'?'已截止，等待评审':locked?(desk.period.final_waiting?'评审中 · 已送审':desk.final_to.length?'评审中 · 终审已确定':'评审中 · 已锁定'):'评审中'}</span><span className="air-toolbar__spacer"/>
    {ready.length>0&&tabs.length>1&&<SegmentedControl value={at0} options={tabs} onChange={value=>{const why=blocked[value];if(why)toast(why+'，完成后才能进入'+value,{tone:'info'});else setTab(value);}} label="评审内容"
     renderOption={option=>blocked[option]?<span className="rv-gate" title={blocked[option]}><Lock size={14} strokeWidth={1.75} aria-hidden="true"/>{option}</span>:option}/>}</div>
   {!desk.items.length?<EmptyState icon={ClipboardCheck} title="本期没有提报"/>:<>
   {!published&&<Steps at={at} desk={desk} ready={ready}/>}
   {!published&&started&&(at0==='比稿'?<Picking ready={ready} total={desk.items.length}/>:at0!=='定奖'&&at0!=='送审'&&desk.reviewers.length>0&&<Reviewers desk={desk} send={send}/>)}
   {!started?<section className="air-pcard rv-start"><span className="workbench-ai-orb" aria-hidden="true"/><div><h2>先让 AI 初审一遍</h2><p>{desk.ready?'AI 会看每项的说明、截图和能打开的附件，给出分数、依据和要核实的事。它不定奖，也不会通知提报人。':'还没有放入评分规则，放入后才能开始。'}</p></div>
     <button type="button" className="primary-button" disabled={!desk.ready||busy} onClick={begin}>开始初审</button></section>
    :<FirstPass desk={desk} ready={ready} onStart={submission=>void start(submission)}/>}
   {ready.length>0&&(at0==='初审'?<ReviewList rows={ready} onOpen={setOpen}/>:at0==='评审记录'||at0==='比稿'?<RecordList rows={ready} onPick={pick} onOpen={(id,ids)=>{setLine(ids);setRecord(id);}}/>:at0==='送审'?<Sent desk={desk} all={ready} admin={level>=4} onUnlock={()=>lock(false)} onPublish={()=>setSettings(true)} onOpen={setRecord} onStory={setStory}/>:<Award desk={desk} all={ready} admin={level>=4} send={send} onLock={lock} onOpen={setRecord} onStory={setStory}/>)}</>}
  </div>}
  {asking&&<DiscardChangesDialog intent="primary" title="开始初审？" description={`AI 会逐项看完本期 ${desk.items.length} 项提报，完成一项就可以审核一项。`} cancelLabel="取消" confirmLabel={busy?'正在开始…':'开始初审'} disabled={busy} confirmDisabled={desk.candidates.length>0&&!chosen.length} onCancel={()=>setAsking(false)} onDiscard={()=>void start()}>
   {desk.candidates.length>0&&<><p className="rv-ask2">本期由谁评审？每人各审一份，之后还能调整。</p><PeoplePicker list={desk.candidates} value={chosen} onChange={setChosen}/></>}</DiscardChangesDialog>}
  {settings&&<Suspense fallback={null}><PeriodSettings initial={periodId} onClose={()=>{setSettings(false);void load();}}/></Suspense>}
  {again&&<DiscardChangesDialog title="换评审稿，这一项要重新定奖" description={`《${again.row.name}》已经定为「${desk.outcomes[again.row.review.outcome]}」。评审稿变了以后，这一项退回未定，其他成果不受影响。`} cancelLabel="不换" confirmLabel="确定换" onCancel={()=>again.done(false)} onDiscard={()=>again.done(true)}/>}
  {writing&&<StoryEditor key={writing.id} row={writing} at={isWin(writing.review.outcome)?[winners.findIndex(x=>x.id===writing.id)+1,winners.length]:null} locked={locked} send={send} onClose={()=>setStory(null)}
   onConfirmed={()=>setStory(row?null:[...winners.slice(winners.findIndex(x=>x.id===writing.id)+1),...winners].find(x=>x.id!==writing.id&&!x.review.story_confirmed_at)?.id??null)}/>}
 </>;
}
