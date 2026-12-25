// 「成果评审」的定奖：AI 先排一份建议，管理员逐项改或跟 AI 说怎么改，锁定时发给审核人。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useRef,useState} from 'react';
import {Check,ChevronDown,ChevronRight,CircleAlert,CircleCheck,Clock,Lock,LockOpen,MessageSquareText,Send as SendIcon,Trophy,X} from 'lucide-react';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState,FormFooter} from '../components/WorkbenchLayout';
import {DiscardChangesDialog} from '../components/Interaction';
import {SegmentedControl} from '../components/SegmentedControl';
import {UserAvatar} from '../components/UserAvatar';
import {Switch} from '../components/Switch';
import {toast} from '../components/Toaster';
import {NewsTag} from '../components/NewsGroup';
import {markSeen,useNews,useStay} from '../workbenchNews';
import {airSend,shortTime,TIER_NAMES,type AirPeriod} from './airesultsData';
import {kindOf} from './airesultsCommon';
import {Dock,errText,type Quick} from './airesultsStoryCover';
import {Follow,Glow,Light} from './airesultsStoryFloat';
import {useSide} from './airesultsReviewItem';
import {Evidence,Marks,byAward,byScore,isWin,people,scoreOf,tierOf,type Desk,type Rule,type Outcome,type Ready,type Send} from './airesultsReviewParts';
import {splitOf} from './airesultsReviewRecord';
import {Layer,Notice,NoticePreview,RecipientPicker,TestDialog,useLeave,useLoad,type Recipients} from './airesultsSend';

/** 一项的结果连同 AI 的建议；保存和撤销都用它。 */
type Plan={id:string;outcome:Outcome;reason:string;note:string;suggest:Outcome;suggest_why:string};
const planOf=({id,review}:Ready):Plan=>({id,outcome:review.outcome,reason:review.exception_reason,note:review.exception_note,suggest:review.suggest,suggest_why:review.suggest_why});
const WORKING=['tiers','list'];

/* ---------- 锁定并送终审 ---------- */
type Final=Recipients&{defaults:string[];title:string;text:string};
function FinalDialog({period,onClose,onLock}:{period:AirPeriod;onClose:()=>void;/** 返回没锁成的原因，空是成功。 */onLock:(to?:string[],rule?:Rule)=>Promise<string>}){
 const [rule,setRule]=useState<Rule>('any');
 const [leaving,close]=useLeave(onClose);const info=useLoad<Final>(`/periods/${period.id}/final`),data=info.data;
 const [picked,setPicked]=useState<string[]|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [testing,setTesting]=useState(false);
 const chosen=picked??data?.defaults??[],same=data&&chosen.length===data.defaults.length&&chosen.every(id=>data.defaults.includes(id));
 const lock=async()=>{setBusy(true);setError('');const failed=await (data!.can_send?onLock(chosen,chosen.length>1?rule:'any'):onLock());setBusy(false);if(failed)setError(failed);else close();};
 const keep=async()=>{try{const defaults=await airSend<string[]>('PUT','/final-reviewers',{userids:chosen});info.set({...data!,defaults});toast('已设为默认，以后每期先选上这些人');}catch(e){setError(errText(e));}};
 return <Layer label="锁定结果，进入终审" onClose={()=>{if(!busy)close();}} leaving={leaving}>
  <p className="rv-final__say">锁定后，分数、档位和案例介绍不能再改，结果会用企业微信发给下面的人终审。要改先解锁。</p>
  {info.error&&<Notice>{info.error}</Notice>}{error&&<Notice>{error}</Notice>}
  {data&&!data.can_send&&<Notice>企业微信还没有配置，这次只锁定，不发消息。</Notice>}
  {data?.can_send&&<><div className="air-field"><span className="air-field__label rv-final__who">发给{!same&&chosen.length>0&&<button type="button" className="rv-undo" disabled={busy} onClick={()=>void keep()}>设为默认</button>}</span>
    <RecipientPicker people data={data} value={{everyone:false,department_ids:[],userids:chosen}} onChange={value=>setPicked(value.userids)}/></div>
   {chosen.length>1&&<div className="air-field"><span className="air-field__label">确定规则</span><SegmentedControl value={rule} options={['any','all'] as const} onChange={setRule} label="确定规则" renderOption={option=>RULES[option][0]}/><p className="air-field__hint">{RULES[rule][1]}。</p></div>}
   <NoticePreview period={period} title={data.title} text={data.text}/></>}
  <FormFooter status={<span className="air-muted" role="status">{busy?'正在锁定并发送…':''}</span>}>
   {data?.can_send&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>setTesting(true)}><SendIcon size={16} strokeWidth={1.75} aria-hidden="true"/>测试</button>}
   <button type="button" className="secondary-button" disabled={busy} onClick={close}>取消</button>
   <button type="button" className="primary-button" disabled={busy||!data||data.can_send&&!chosen.length} onClick={()=>void lock()}>确定</button></FormFooter>
  {testing&&data&&<TestDialog period={period} kind="final" name="终审通知" title={data.title} text={data.text} onClose={()=>setTesting(false)}/>}
 </Layer>;
}

/** 三档名单；给了 onDrop 才能移出。 */
function Tiers({desk,all,onStory,onDrop,busy=false}:{desk:Desk;all:Ready[];onStory:(id:string)=>void;onDrop?:(row:Ready)=>void;busy?:boolean}){
 return <div className="rv-tiers" data-part="tiers">{(['1','2','3'] as const).map(tier=>{const list=all.filter(row=>row.review.outcome===tier).sort(byScore),quota=desk.quotas[tier];return <section key={tier} className="air-pcard"><h3><span className={tierOf(+tier)}>{TIER_NAMES[+tier]}</span><span className={'air-pcard__tags num'+(list.length>quota?' rv-over':'')}><b>{list.length}</b> / {quota} 席</span></h3>
   {list.length?<ul className="rv-tier">{list.map(row=><li key={row.id}><span><strong>{row.name}</strong><small>{[row.owner_name,row.owner_department].filter(Boolean).join(' · ')}</small>{row.review.exception_reason&&<small title={row.review.exception_note}>破例：{row.review.exception_reason}</small>}
     <button type="button" className={'rv-story'+(row.review.story_confirmed_at?' is-ok':'')} onClick={()=>onStory(row.id)}>{row.review.story_confirmed_at?<><Check size={14} strokeWidth={1.75} aria-hidden="true"/>案例介绍已确认</>:'确认案例介绍'}</button></span>
     {onDrop&&<button type="button" className="icon-button" disabled={busy} aria-label={`移出${row.name}`} onClick={()=>onDrop(row)}><X size={16} strokeWidth={1.75} aria-hidden="true"/></button>}</li>)}</ul>:<p className="air-muted">还没有选，可以空着</p>}</section>;})}</div>;
}

/* ---------- 送审 ---------- */
const RULES={any:['一人确定即可','有一位审核人确定，就可以公布'],all:['需全员确定','每位审核人都确定后，才可以公布']} as const;
const saidBy=(desk:Desk)=>desk.final_to.filter(person=>person.overall||Object.keys(person.comments).length);
const sayCount=(desk:Desk)=>desk.final_to.reduce((sum,person)=>sum+(person.overall?1:0)+Object.keys(person.comments).length,0);
const Face=({id,name,avatar}:{id:string;name:string;avatar?:number|null})=><UserAvatar className="rv-face" user={{id,display_name:name,avatar_id:avatar}}/>;
/** 审核人写的点评：先是对整份名单的，再是对某一项的，点一项看评审记录。 */
/** 多的时候先露三条，长的先露两行，点「展开」看全部。 */
function Says({desk,all,onOpen}:{desk:Desk;all:Ready[];onOpen:(id:string)=>void}){
 const [more,setMore]=useState(false);const by=saidBy(desk),whole=by.filter(person=>person.overall),rows=all.filter(row=>by.some(person=>person.comments[row.id])).sort(byAward);
 const long=whole.length+rows.length>3||by.some(person=>[person.overall,...Object.values(person.comments)].some(text=>text.length>80));
 const say=(person:Desk['final_to'][number],text:string)=><span key={person.userid} className="rv-says__one"><Face id={person.userid} name={person.name} avatar={person.avatar_id}/><span className="rv-says__text"><small>{person.name}</small>{text}</span></span>;
 const list=[...(whole.length?[<li key="all"><div><span className="rv-says__who"><strong>整份名单</strong></span>{whole.map(person=>say(person,person.overall))}</div></li>]:[]),
  ...rows.map(row=><li key={row.id}><button type="button" title="看评审记录" onClick={()=>onOpen(row.id)}><span className="rv-says__who">{isWin(row.review.outcome)&&<span className={tierOf(+row.review.outcome)}>{TIER_NAMES[+row.review.outcome]}</span>}<strong>{row.name}</strong></span>
   {by.filter(person=>person.comments[row.id]).map(person=>say(person,person.comments[row.id]))}<ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button></li>)];
 return <><ul className={'rv-says'+(long&&!more?' is-short':'')}>{more?list:list.slice(0,3)}</ul>{long&&<button type="button" className="rv-says__more" aria-expanded={more} onClick={()=>setMore(!more)}>{more?'收起':`展开全部 ${sayCount(desk)} 条`}<ChevronDown size={16} strokeWidth={1.75} aria-hidden="true"/></button>}</>;
}

/** 锁定以后：按送审时选的规则看终审确定了没有、写了什么点评；够了从这里去公布，要改就解锁回到定奖。 */
export function Sent({desk,onSeen,all,admin,onUnlock,onPublish,onOpen,onStory}:{desk:Desk;onSeen:(count:number)=>void;all:Ready[];admin:boolean;onUnlock:()=>Promise<string>;onPublish:()=>void;onOpen:(id:string)=>void;onStory:(id:string)=>void}){
 const [ask,setAsk]=useState(false);const [busy,setBusy]=useState(false);const people=desk.final_to,sure=people.filter(person=>person.at),left=people.filter(person=>!person.at);
 const published=desk.period.stage==='published',waiting=Boolean(desk.period.final_waiting),names=(list:typeof people)=>list.map(person=>person.name).join('、'),said=saidBy(desk),winners=all.filter(row=>isWin(row.review.outcome));
 // 看到这一页就算看过；停留期间先留着，标签上的数字跟着这里
 const news=useNews(),period=desk.period.id,unseen=news?.period===period?news.finals:[],kept=useStay(unseen,row=>row.userid).length,newest=unseen[0]?.at??'';
 useEffect(()=>{if(newest)void markSeen('final',{[period]:newest});},[newest,period]);
 useEffect(()=>{onSeen(kept);return()=>onSeen(0);},[kept,onSeen]);
 return <><section className="air-pcard rv-end"><header className={waiting?'':'is-ok'}>{waiting?<Clock size={20} strokeWidth={1.75} aria-hidden="true"/>:<CircleCheck size={20} strokeWidth={1.75} aria-hidden="true"/>}
    <div><h3>{published?'结果已公布':!people.length?'结果已锁定，可以公布':waiting?(sure.length?`还等${names(left)}确定`:'等待终审确定'):'终审已确定，可以公布'}{kept>0&&<NewsTag count={kept}/>}</h3>
     <p>{people.length>0&&<span className="rv-sig" title={RULES[desk.final_rule][1]}>当前规则：{RULES[desk.final_rule][0]}</span>}<span>{published?<>{shortTime(desk.period.published_at)} 公布</>:people.length?<>{desk.locked_by} · {shortTime(desk.final_sent_at)} 送审</>:<>{desk.locked_by} · {shortTime(desk.period.locked_at)} 锁定，没有送审</>}</span></p></div>
    {admin&&!published&&<div className="rv-end__act"><button type="button" className="secondary-button" onClick={()=>setAsk(true)}><LockOpen size={16} strokeWidth={1.75} aria-hidden="true"/>解锁修改</button>{!waiting&&<button type="button" className="primary-button" onClick={onPublish}>去公布</button>}</div>}</header>
   {people.length>0&&<div className={'rv-end__body'+(sure.length?'':' is-wait')}><div><h4>审核人<small>{sure.length}/{people.length} 已确定</small></h4>
     <ul className="rv-judges">{people.map(person=><li key={person.userid} className={person.at?'is-ok':person.ok?'':'is-lost'}><span className="rv-judges__face"><Face id={person.userid} name={person.name} avatar={person.avatar_id}/>{person.at?<Check size={14} strokeWidth={1.75} aria-hidden="true"/>:!person.ok&&<X size={14} strokeWidth={1.75} aria-hidden="true"/>}</span>
      <strong>{person.name}</strong><span>{person.at?'已确定':person.ok?'未确定':'没送达'}</span>{person.at&&<small>{shortTime(person.at)}</small>}</li>)}</ul></div>
    {sure.length>0&&<div><h4>点评{said.length>0&&<small>{sayCount(desk)} 条</small>}</h4>{said.length?<Says desk={desk} all={all} onOpen={onOpen}/>:<p className="air-muted">没有写点评，同意这份名单。</p>}</div>}</div>}</section>
  <section className="air-pcard rv-won"><h3>获奖名单<small>{winners.length} 项</small></h3>{(['1','2','3'] as const).map(tier=>{const list=winners.filter(row=>row.review.outcome===tier).sort(byScore);return <div key={tier} className="rv-won__tier"><h4><span className={tierOf(+tier)}>{TIER_NAMES[+tier]}</span><small>{list.length} 项</small></h4>
    {list.length?<ul>{list.map(row=>{const kind=kindOf(row.review.story?.main_kind||row.kinds[0]),Icon=kind.icon,talk=said.filter(person=>person.comments[row.id]).length;return <li key={row.id}><button type="button" title="看案例介绍" onClick={()=>onStory(row.id)}><Face id={row.id} name={row.owner_name} avatar={row.owner_avatar_id}/>
     <span><strong>{row.name}</strong><small>{[row.owner_name,row.owner_department].filter(Boolean).join(' · ')}</small><span className="rv-won__tags"><span className="rv-kind"><Icon size={14} strokeWidth={1.75} aria-hidden="true"/>{kind.key}</span>{talk>0&&<span className="rv-kind"><MessageSquareText size={14} strokeWidth={1.75} aria-hidden="true"/>{talk} 条点评</span>}{row.review.exception_reason&&<span className="rv-kind" title={row.review.exception_note}>破例：{row.review.exception_reason}</span>}</span></span><b>{scoreOf(row)}</b></button></li>;})}</ul>:<p className="air-muted">没有</p>}</div>;})}</section>
  {ask&&<DiscardChangesDialog title="解锁，回到定奖？" description={(sure.length?`${names(sure)}的确定会作废，点评会留着给你对照。`:people.length?`${names(people.filter(person=>person.ok))}已经收到这份结果。`:'')+'解锁后可以改档位和案例介绍，改好要重新锁定'+(people.length?'并送审。':'。')} cancelLabel="不解锁" confirmLabel={busy?'正在解锁…':'解锁'} disabled={busy} onCancel={()=>setAsk(false)} onDiscard={async()=>{setBusy(true);const failed=await onUnlock();setBusy(false);if(failed)setAsk(false);}}/>}</>;
}

/* ---------- 定奖 ---------- */
type Choice={row:Ready;to:Outcome;old?:Ready};
export function Award({desk,all,admin,send,onLock,onOpen,onStory}:{desk:Desk;all:Ready[];admin:boolean;send:Send;onLock:(locked:boolean,to?:string[],rule?:Rule)=>Promise<string>;onOpen:(id:string)=>void;onStory:(id:string)=>void}){
 const [best,setBest]=useState(true);const [ask,setAsk]=useState<Choice|null>(null);const [swap,setSwap]=useState<Choice|null>(null);const [sure,setSure]=useState(false);
 const [reason,setReason]=useState('');const [note,setNote]=useState('');const [busy,setBusy]=useState(false);
 const locked=Boolean(desk.period.locked_at),fixed=locked||!admin,labels:Record<string,string>={'':'未定',...desk.outcomes};
 const ready=all.filter(row=>row.review.final).sort(byScore);
 const seen=new Set<string>(),tops=new Set(ready.filter(row=>{const names=people(row),fresh=!names.some(name=>seen.has(name));names.forEach(name=>seen.add(name));return fresh;}).map(row=>row.id));
 const rows=best?ready.filter(row=>row.review.outcome!==''||tops.has(row.id)):ready;
 const winners=all.filter(row=>isWin(row.review.outcome)),unconfirmed=winners.filter(row=>!row.review.story_confirmed_at);
 const save=({row,to,old}:Choice,why='',text='')=>send('PUT',`/reviews/${row.id}/outcome`,{outcome:to,reason:why,note:text,replace:Boolean(old)},
  other=>!other.review?other:other.id===row.id?{...other,review:{...other.review,outcome:to,exception_reason:why,exception_note:text}}:other.id===old?.id?{...other,review:{...other.review,outcome:''}}:other);
 // 档位比证据能支持的更高，就要写破例原因
 const apply=(pick:Choice)=>{const cap=pick.row.review.final?.cap??0;if(isWin(pick.to)&&(!cap||+pick.to<cap)){setReason('');setNote('');setAsk(pick);}else void save(pick);};
 const choose=(row:Ready,to:Outcome)=>{const mine=people(row),old=isWin(to)?winners.find(x=>x.id!==row.id&&people(x).some(name=>mine.includes(name))):undefined;if(old)setSwap({row,to,old});else apply({row,to});};
 /* AI 排名额：先排一遍，再用说话的方式改；排出来的直接就是现在的结果，锁定前都能调 */
 const [editing,setEditing]=useState(false);const [manual,setManual]=useState(false);const [thinking,setThinking]=useState(false);const [notes,setNotes]=useState('');
 const [round,setRound]=useState<{base:Map<string,Plan>;keys:string[]}|null>(null);const stopper=useRef<AbortController|null>(null);useEffect(()=>()=>stopper.current?.abort(),[]);
 const open=editing&&!fixed,{page,wide,side}=useSide(open),root=useRef<HTMLDivElement>(null),told=all.some(row=>row.review.suggest),started=fixed||manual||all.some(row=>row.review.outcome);
 const marked=(row:Ready)=>Boolean(!thinking&&round?.keys.includes(row.id)&&row.review.outcome!==round.base.get(row.id)!.outcome),count=all.filter(marked).length;
 const store=(items:Plan[])=>send('PUT',`/periods/${desk.period.id}/award`,{items});
 const run=async(text:string)=>{const stop=new AbortController();stopper.current=stop;setThinking(true);setNotes('');
  try{const {items,missing}=await airSend<{items:{id:string;outcome:Outcome;why:string;reason:string;note:string}[];missing:string}>('POST',`/periods/${desk.period.id}/award`,{ask:text},stop.signal);
   if(stop.signal.aborted)return false;
   const base=new Map(all.map(row=>[row.id,planOf(row)])),moved=items.filter(item=>item.outcome!==base.get(item.id)?.outcome);
   if(items.length&&!await store(items.map(({why,...item})=>({...item,suggest:item.outcome,suggest_why:why}))))return false;
   setRound(text&&items.length?{base,keys:items.map(item=>item.id)}:null);setNotes(missing||(text&&!moved.length?'AI 看过了，没有要改的':''));return true;}
  catch(e){if(!stop.signal.aborted){if(text)setNotes(errText(e));else toast(errText(e),{tone:'error'});}return false;}finally{setThinking(false);}};
 const undo=()=>{if(round)void store(round.keys.map(id=>round.base.get(id)!));setRound(null);setNotes('');};
 /** 常用说法只从现在的结果里来。 */
 const quick=():Quick[]=>{const open=all.filter(row=>!row.review.outcome).length,over=(['1','2','3'] as const).filter(tier=>all.filter(row=>row.review.outcome===tier).length>desk.quotas[tier]);
  const full=all.filter(row=>row.review.outcome==='full').length,spare=Object.entries(desk.quotas).some(([tier,quota])=>all.filter(row=>row.review.outcome===tier).length<quota);
  return [...(over.length?[`${over.map(tier=>TIER_NAMES[+tier]).join('、')}超出名额，重新调整`]:[]),...(open?[`把没定的 ${open} 项定下来`]:[]),...(full&&spare?[`看看 ${full} 项名额已满的能不能补上`]:[]),'整份重新排一遍'].slice(0,2);};
 const dock=open&&<Dock wide={side} title={side?'AI 修改':undefined} words={{rest:'名额、每人一项和证据会自动核对',idle:'直接说怎么调，比如谁换到哪一档',one:''}} quick={quick()} chips={[]} onRemove={()=>{}} busy={thinking} note={notes} count={count} onUndo={undo} onSend={run} onStop={()=>stopper.current?.abort()}/>;
 const off=all.filter(row=>row.review.suggest&&row.review.suggest!==row.review.outcome).length,hold=fixed||thinking;
 return <div className={'rv-award'+(wide&&!fixed?' is-wide':'')} ref={page}><div className="rv-award__in" ref={root} data-busy={thinking&&started?'some':undefined}>{!locked&&saidBy(desk).length>0&&<section className="air-pcard"><h3>终审点评<span className="air-pcard__tags air-muted">上次送审时写的，改好后重新送审</span></h3><Says desk={desk} all={all} onOpen={onOpen}/></section>}
  {!started?<section className="air-pcard rv-start"><span className="workbench-ai-orb" aria-hidden="true"/><div><h2>{thinking?'AI 正在排定奖结果':'先让 AI 排一份定奖建议'}</h2><p>{thinking?'正在按评审稿、证据和名额逐项比较，排好前先别离开这一页。':'AI 会按选定的评审稿、证据和名额，给每一项排好档位并写明理由。排好后可以直接改，也可以跟 AI 说怎么改。'}</p></div>
    {thinking?<button key="stop" type="button" className="secondary-button" onClick={()=>stopper.current?.abort()}>停止</button>:<div className="rv-start__act"><button key="self" type="button" className="secondary-button" onClick={()=>setManual(true)}>自己定</button><button key="go" type="button" className="primary-button" onClick={()=>void run('')}>开始排</button></div>}{thinking&&<Light whole/>}</section>
   :!fixed&&<section className="air-pcard rv-told"><span className="workbench-ai-orb" aria-hidden="true"/><div><strong>{told?'AI 已排好定奖建议':'还没有让 AI 排过'}</strong><p>{told?<>建议获奖 <span className="num">{all.filter(row=>isWin(row.review.suggest)).length}</span> 项{off>0&&<>，你改了 <span className="num">{off}</span> 项</>}。每项下面写着理由，只有评审人能看到。{!open&&notes}</>:'可以在下面逐项定，也可以让 AI 帮你排。'}</p></div>
    <button type="button" className="secondary-button" aria-expanded={open} disabled={thinking} onClick={()=>{setEditing(!open);setRound(null);setNotes('');}}>{open?'收起':<><span className="workbench-ai-orb" aria-hidden="true"/>AI 修改</>}</button></section>}
  {locked&&<p className="air-muted">结果已锁定，这里只能查看。要修改，到「送审」里点「解锁修改」。</p>}
  {started&&<><Tiers desk={desk} all={all} onStory={onStory} busy={thinking} onDrop={fixed?undefined:row=>void save({row,to:''})}/>
  <div className="rv-cand"><h2>候选成果</h2><span className="air-muted">{admin?<>已选定评审稿的 <span className="num">{ready.length}</span> 项</>:'由管理员定奖'}</span><span className="air-toolbar__spacer"/><span className="air-muted rv-cand__best">每人只看最高分一项</span><Switch aria-checked={best} onClick={()=>setBest(!best)} aria-label="每人只看最高分一项"/></div>
  <div className="rv-list" data-part="list">{rows.map(row=>{const outcome=row.review.outcome;return <div key={row.id} className={'rv-row rv-row--award'+(marked(row)?' is-new':'')}><span className="rv-row__score"><b className="num">{scoreOf(row)}</b><small>评审稿</small></span>
    <button type="button" className="rv-row__main rv-row__link" onClick={()=>onOpen(row.id)}><strong>{row.name}</strong><small>{[row.owner_department,row.owner_name,row.review.records.length>1&&`选用：${row.review.final!.name}`].filter(Boolean).join(' · ')}</small>{row.review.suggest_why&&<small className="rv-row__why">{row.review.suggest===outcome?'AI：':<>AI 建议{labels[row.review.suggest]}：</>}{row.review.suggest_why}</small>}</button><span className="rv-row__sig"><Marks ai={row.review.ai}/></span><span className="rv-row__tier">{splitOf(row.review)&&<span className="air-status air-status--warn">核实说法不一致</span>}<Evidence review={row.review.final??row.review}/></span>
    {hold?<span className="rv-pick rv-pick--fixed">{isWin(outcome)?<span className={tierOf(+outcome)}>{labels[outcome]}</span>:labels[outcome]}</span>
     :<span className="air-select-wrap rv-pick"><WorkbenchOptionMenu side="right" matchAnchorWidth className="air-select" label={`${row.name}的结果`} value={outcome} display={labels[outcome]} options={['','1','2','3','full','evidence','no'].map(value=>({value,label:labels[value]}))} onSelect={value=>choose(row,value as Outcome)}/></span>}</div>;})}
   {!rows.length&&<EmptyState icon={Trophy} title="还没有选定评审稿的成果" compact/>}</div>
  {!locked&&<section className="air-pcard"><h3>锁定前检查</h3><ul className="rv-check">{desk.checks.map(check=><li key={check.key} className={check.ok?'is-ok':''}>{check.ok?<CircleCheck size={16} strokeWidth={1.75} aria-hidden="true"/>:<CircleAlert size={16} strokeWidth={1.75} aria-hidden="true"/>}{check.text}</li>)}</ul>
   <div className="rv-check__act">{unconfirmed.length>0&&<button type="button" className="secondary-button" onClick={()=>onStory([...unconfirmed].sort(byAward)[0].id)}>确认案例介绍</button>}
    {admin&&<button type="button" className="primary-button" disabled={thinking||desk.checks.some(check=>!check.ok)} onClick={()=>setSure(true)}><Lock size={16} strokeWidth={1.75} aria-hidden="true"/>锁定结果</button>}</div></section>}</>}
  <Glow root={root} keys={WORKING} active={thinking&&started}/></div>
  {side&&<Follow root={root} anchor="" lane>{dock}</Follow>}{!side&&open&&<div className="rv-bottom">{dock}</div>}
  {sure&&<FinalDialog period={desk.period} onClose={()=>setSure(false)} onLock={(to,rule)=>onLock(true,to,rule)}/>}
  {ask&&<DiscardChangesDialog intent="primary" title={`破例定为${labels[ask.to]}`} cancelLabel="取消" confirmLabel="确认破例" confirmDisabled={!reason||!note.trim()}
   description={`《${ask.row.name}》${ask.row.review.final?.cap?`的证据目前只支持${TIER_NAMES[ask.row.review.final.cap]}`:'还没有同事使用的证据'}。选一个原因并写明理由，分数不变，只有评审人能看到。`}
   onCancel={()=>setAsk(null)} onDiscard={()=>{const pick=ask;setAsk(null);void save(pick,reason,note.trim());}}>
    <div className="rv-reasons" role="radiogroup" aria-label="破例原因">{desk.reasons.map(x=><button key={x} type="button" role="radio" aria-checked={reason===x} onClick={()=>setReason(x)}>{x}</button>)}</div>
    <textarea className="rv-note" rows={3} maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} placeholder="具体看重哪一点" aria-label="破例说明"/></DiscardChangesDialog>}
  {swap?.old&&<DiscardChangesDialog intent="primary" title="每人只能获奖一项" description={`${swap.old.owner_name}已经凭《${swap.old.name}》获奖。要换成《${swap.row.name}》吗？`} cancelLabel="不换" confirmLabel="换成这一项"
   onCancel={()=>setSwap(null)} onDiscard={()=>{const pick=swap;setSwap(null);apply(pick);}}/>}
 </div>;
}
