// 定名单和送审：都审完 AI 自动排好，管理员看一遍，逐项改或直接说怎么改；锁定后发给审核人，够人确定了再公布。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useRef,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {Panel,PanelButtons} from '../components/Pop';
import {toast} from '../components/Toaster';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {onDemand} from '../components/onDemand';
import {Check,ChevronDown,ChevronRight,Plus,X} from '../icons';
import {airSend,shortTime} from './airesultsData';
import {ComparePane} from './airesultsCompare';
import {cx,errorText,Picks,TIERS,useAct,useSure} from './airesultsKit';
import {Hero,Tell,Tick} from './airesultsParts';
import {NOBODY,PeoplePicks,TryMenu,useLoad,type Recipients} from './airesultsPeople';
import {byScore,firstLine,isWin,names,people,sameOwner,scoreOf,viewOf,who,type Desk,type Outcome,type Ready,type Row,type Rule,type Send} from './airesultsReviewParts';
import {LEVELS,reasonOf,Tiers} from './airesultsTiers';

const Preview=onDemand(()=>import('./airesultsFinal').then(module=>module.FinalPreview));
/** 一项的结果连同 AI 的建议；保存和撤销都用它。 */
type Plan={id:string;outcome:Outcome;reason:string;note:string;suggest:Outcome;suggest_why:string};
const planOf=({id,review}:Ready):Plan=>({id,outcome:review.outcome,reason:review.exception_reason,note:review.exception_note,suggest:review.suggest,suggest_why:review.suggest_why});
const nameOf=(outcome:Outcome)=>isWin(outcome)?TIERS[+outcome-1]:outcome?'不获奖':'还没定';
/** 两个人、三个人……都审过，而且分数或核实不一样。 */
const splitIn=({review}:Ready)=>review.records.length>1&&new Set(review.records.map(rec=>`${rec.total},${rec.verify}`)).size>1;
/** 用谁的分，获奖结果不一样。 */
const matters=({review}:Ready)=>new Set(Object.values(review.routes).map(outcome=>isWin(outcome)?outcome:'')).size>1;

/** 审核人写的点评：对整份名单的，和对某一项的。 */
export function Says({desk,rows,whole=false}:{desk:Desk;rows:Ready[];/** 只列对整份名单的 */whole?:boolean}){
 return <>{desk.final_to.flatMap(p=>[...(p.overall?[<p key={p.userid} className="rv-say"><b>{p.name}</b>{p.overall}</p>]:[]),...(whole?[]:Object.entries(p.comments).map(([id,text])=><p key={p.userid+id} className="rv-say"><b>{p.name}</b>「{rows.find(row=>row.id===id)?.name??'一项成果'}」{text}</p>))])}</>;
}

/* 锁定并送审 */
type Final=Recipients&{defaults:string[];title:string;text:string};
function LockPane({desk,count,onLock,onClose}:{desk:Desk;count:number;/** 返回没锁成的原因，空是成功 */onLock:(to?:string[],rule?:Rule)=>Promise<string>;onClose:()=>void}){
 const info=useLoad<Final>(`/periods/${desk.period.id}/final`),data=info.data,[picked,setPicked]=useState<string[]|null>(null),[rule,setRule]=useState<Rule>('any'),[keep,setKeep]=useState<boolean|null>(null),[adding,setAdding]=useState(false),[error,setError]=useState(''),{busy,act}=useAct();
 const chosen=picked??data?.defaults??[],same=!!data&&chosen.length===data.defaults.length&&chosen.every(id=>data.defaults.includes(id)),kept=keep??same,member=(id:string)=>data?.members.find(m=>m.userid===id)?.name??'一个人';
 const lock=(close:()=>void)=>act('lock','没有锁定',async()=>{if(data!.can_send&&kept&&!same)await airSend<string[]>('PUT','/final-reviewers',{userids:chosen});const failed=await(data!.can_send?onLock(chosen,chosen.length>1?rule:'any'):onLock());if(failed)setError(failed);else close();});
 return <><DialogPane label="锁定并送审" className="aw-d aw-mid rv-d rv-lock" busy={!!busy} onClose={onClose} header={close=><><b>锁定并送审</b><em>获奖 {count} 项</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><>
  <div className="pane__body aw-body" tabIndex={-1}><div><div>{(error||info.error)&&<p className="aw-note" role="alert">{error||info.error}</p>}
    {data&&!data.can_send&&<p>还没有接企业微信，这次只锁定，不发消息。锁定以后就能公布。</p>}
    {data?.can_send&&<><h3>发给谁确定</h3><div className="rv-to">{chosen.map(id=><button key={id} type="button" className="rv-chip is-grey" aria-label={`不发给${member(id)}`} disabled={!!busy} onClick={()=>setPicked(chosen.filter(x=>x!==id))}>{member(id)}<X size={14}/></button>)}<button type="button" className="rv-add" aria-haspopup="dialog" disabled={!!busy} onClick={()=>setAdding(true)}><Plus size={16}/>加人</button></div>
     {chosen.length>1&&<><h3>怎么算通过</h3><Picks label="怎么算通过" on={rule} options={[{id:'any',label:'一个人确定就行'},{id:'all',label:'都要确定'}]} onPick={setRule}/></>}
     {chosen.length>0&&<div className="rv-keep"><span>这几位以后都默认带上</span><button type="button" className="aw-w" role="switch" aria-checked={kept} aria-label="这几位以后都默认带上" disabled={!!busy} onClick={()=>setKeep(!kept)}><i className="plugin-track"/></button></div>}</>}</div>
   {data?.can_send&&<div className="aw-side"><h3>他们会收到</h3><div className="rv-card is-wecom"><b>{data.title}</b><p>{data.text}</p><span>打开名单<ChevronRight size={16}/></span></div><p className="aw-note">点开就能看每一项，可以写点评。</p></div>}</div></div>
  <footer className="aw-end"><small>锁定以后不能改，公布前可以解锁</small>{data?.can_send&&<TryMenu period={desk.period} kind="final" title={data.title} texts={[data.text]} display="先发给自己看看"/>}<button type="button" className="aw-b is-main" disabled={!data||!!busy||data.can_send&&!chosen.length} onClick={()=>void lock(close)}>{busy==='lock'?'正在锁定':!data?.can_send?'锁定':chosen.length?'锁定并发送':'先选发给谁'}</button></footer></>}</DialogPane>
  {adding&&data&&<Panel title="发给谁确定" width={340} className="aw-pop" onClose={()=>setAdding(false)}><PeoplePicks people data={data} common={data.defaults} value={{...NOBODY,userids:chosen}} onChange={to=>setPicked(to.userids)}/><PanelButtons><button type="button" className="is-main" onClick={()=>setAdding(false)}>好了</button></PanelButtons></Panel>}</>;
}

type Choice={row:Ready;to:Outcome;/** 同一个人原来获奖的那几项，换掉 */old?:Ready[]};
/** 档位比证据能支持的高，写一下原因 */
function OverPane({pick,desk,onDone,onClose}:{pick:Choice;desk:Desk;onDone:(reason:string,note:string)=>void;onClose:()=>void}){
 const [reason,setReason]=useState(''),[note,setNote]=useState(''),cap=pick.row.review.final?.cap??0,tier=TIERS[+pick.to-1];
 return <DialogPane label={`破例定为${tier}`} className="aw-d aw-mid rv-d rv-over" onClose={onClose} header={close=><><b>破例定为{tier}</b><em>{pick.row.name}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><>
  <div className="pane__body aw-body" tabIndex={-1}><div><div className="rv-block"><h4>{scoreOf(pick.row)} 分，{cap?`按证据只到${TIERS[cap-1]}`:'还没有同事在用的证据'}。为什么破例？</h4><Picks label="破例的原因" on={reason} options={desk.reasons.map(id=>({id,label:id}))} onPick={setReason}/><textarea className="rv-box" aria-label="具体说一句" placeholder="具体说一句" maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></div></div></div>
  <footer className="aw-end"><small>分数不变，只有评审人能看到</small><button type="button" className="aw-b" onClick={close}>不破例</button><button type="button" className="aw-b is-main" disabled={!reason||!note.trim()} onClick={()=>{onDone(reason,note.trim());close();}}>{reason?note.trim()?`定为${tier}`:'写一句说明':'先选一个原因'}</button></footer></>}</DialogPane>;
}
/** 一个人报了几项，只能留一项 */
function OnlyPane({row,all,fixed,onPick,onClose}:{row:Ready;all:Ready[];fixed:boolean;onPick:(row:Ready)=>void;onClose:()=>void}){
 const list=all.filter(other=>other.id===row.id||sameOwner(other,row)).sort(byScore),now=list.find(x=>isWin(x.review.outcome)),[on,setOn]=useState(now?.id??'');
 return <DialogPane label={`${row.owner_name}报了 ${list.length} 项`} className="aw-d aw-mid rv-d rv-pick0" onClose={onClose} header={close=><><b>{names(people(row))}报了 {list.length} 项</b><em>每人只获奖一项</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><>
  <div className="pane__body aw-body" tabIndex={-1}><div>{list.map(x=><button key={x.id} type="button" className="rv-pick" aria-pressed={on===x.id} disabled={fixed} onClick={()=>setOn(x.id)}><Tick on={on===x.id}/><span><b>{x.name}{isWin(x.review.outcome)&&<em>现在是{nameOf(x.review.outcome)}</em>}</b><small>{firstLine(x.review.final?.reason||x.review.ai.reason)}</small></span><u className="aw-num">{scoreOf(x)}</u></button>)}</div></div>
  <footer className="aw-end"><small>{now?'换了以后，原来那项不再获奖':'选一项获奖'}</small><button type="button" className="aw-b is-main" disabled={!fixed&&!on} onClick={()=>{const to=list.find(x=>x.id===on);close();if(!fixed&&to&&(to.id!==now?.id||list.some(x=>x.id!==to.id&&isWin(x.review.outcome))))onPick(to);}}>{fixed?'好了':'就选这项'}</button></footer></>}</DialogPane>;
}

/** 破例定的档，名单锁定后也看得到 */
const broke=({review}:Ready)=>review.exception_reason?<i className="rv-tag" title={`${review.exception_reason}，${review.exception_note}`}>破例</i>:null;

export function Award({desk,ready,admin,send,onDesk,onLock,onOpen,onIntro}:{desk:Desk;ready:Ready[];admin:boolean;send:Send;onDesk:(desk:Desk)=>void;onLock:(locked:boolean,to?:string[],rule?:Rule)=>Promise<string>;/** 看评分 */onOpen:(id:string)=>void;/** 不给编号就从第一个没看过的开始 */onIntro:(id?:string)=>void}){
 const locked=!!desk.period.locked_at,fixed=locked||!admin,rows=[...ready].sort(byScore),won=rows.filter(row=>isWin(row.review.outcome)),rest=rows.filter(row=>!isWin(row.review.outcome)),labels:Record<string,string>={'':'还没定',...desk.outcomes};
 const [over,setOver]=useState<Choice|null>(null),[only,setOnly]=useState<Ready|null>(null),[versus,setVersus]=useState<string|null>(null),[locking,setLocking]=useState(false),[self,setSelf]=useState(false),[top,setTop]=useState(false),[full,setFull]=useState(false),[minor,setMinor]=useState(false),[again,setAgain]=useState(false),[note,setNote]=useState(''),[work,setWork]=useState(false),[round,setRound]=useState<{base:Map<string,Plan>;keys:string[]}|null>(null),{busy,act}=useAct(),[sure,ask]=useSure();
 const ranking=desk.award_status==='queued'||desk.award_status==='running',off=fixed||work||ranking||!!busy;
 // 每人只能获奖一项：收起同一个人分数更低的
 const best=rest.filter(row=>!rows.slice(0,rows.indexOf(row)).some(x=>sameOwner(x,row))),seen=top?best:rest,clash=(row:Ready)=>won.filter(x=>x.id!==row.id&&sameOwner(x,row)),several=(row:Ready)=>rows.filter(x=>sameOwner(x,row)).length;

 /* 存一批结果：先在本地生效；撤销时把原来的存回去 */
 const store=(items:Plan[])=>send('PUT',`/periods/${desk.period.id}/award`,{items},(row:Row)=>{const item=items.find(x=>x.id===row.id);return item&&row.review?{...row,review:{...row.review,outcome:item.outcome,exception_reason:item.reason,exception_note:item.note}}:row;});
 const save=async({row,to,old=[]}:Choice,reason='',why='')=>{const before=[row,...old].map(planOf);
  if(await store([...old.map(x=>({...planOf(x),outcome:'no' as const,reason:'',note:''})),{...planOf(row),outcome:to,reason,note:why}]))toast(`「${row.name}」${isWin(to)?`换到${nameOf(to)}了`:to?'不获奖了':'还没定'}`,{action:{label:'撤销',onClick:()=>void store(before)}});};
 const apply=(pick:Choice)=>{const cap=pick.row.review.final?.cap??0;if(isWin(pick.to)&&(!cap||+pick.to<cap))setOver(pick);else void save(pick);};
 const choose=(row:Ready,to:Outcome)=>{const old=isWin(to)?clash(row):[];if(!old.length)return apply({row,to});
  ask({title:`${names(people(old[0]).filter(x=>people(row).includes(x)))}已经有一项获奖了`,text:`每人只能获奖一项，现在是${nameOf(old[0].review.outcome)}「${old[0].name}」。换了以后，那一项不再获奖。`,ok:'换成这一项',no:'不换',run:()=>apply({row,to,old})});};
 /** 换成同一个人的另一项：能到几档就几档，不超过原来那项的档位。 */
 const swap=(row:Ready)=>{const old=clash(row);if(isWin(row.review.outcome))return void save({row,to:row.review.outcome,old},row.review.exception_reason,row.review.exception_note);const fit=viewOf(row,desk.lines,{...row.review,total:scoreOf(row),verify:row.review.final?.verify??row.review.verify}).tier||row.review.final?.cap||3;apply({row,to:String(Math.max(fit,...old.map(x=>+x.review.outcome))) as Outcome,old});};

 /* AI 按说的改 */
 const stopper=useRef<AbortController|null>(null);useEffect(()=>()=>stopper.current?.abort(),[]);
 const run=async(say:string)=>{if(off)return false;const stop=new AbortController();stopper.current=stop;setWork(true);setNote('');
  try{const {items,missing}=await airSend<{items:(Omit<Plan,'suggest'|'suggest_why'>&{why:string})[];missing:string}>('POST',`/periods/${desk.period.id}/award`,{ask:say},stop.signal);if(stop.signal.aborted)return false;
   const base=new Map(ready.map(row=>[row.id,planOf(row)])),moved=items.filter(item=>item.outcome!==base.get(item.id)?.outcome);
   if(items.length&&!await store(items.map(({why,...item})=>({...item,suggest:item.outcome,suggest_why:why}))))return false;
   setRound(moved.length?{base,keys:items.map(item=>item.id)}:null);setNote(missing||(moved.length?'':'AI 看过了，没有要改的'));return true;}
  catch(error){if(!stop.signal.aborted)setNote(errorText(error));return false;}finally{setWork(false);}};
 const moved=(row:Ready)=>!!round?.keys.includes(row.id)&&row.review.outcome!==round.base.get(row.id)!.outcome,rank=()=>act('rank','没有开始',async()=>{setRound(null);setNote('');onDesk(await airSend<Desk>('POST',`/periods/${desk.period.id}/award/start`,{}));});

 /* 看法不同的：影响结果的先看 */
 const pick=(row:Ready,key:string)=>act('pick','没有换成',async()=>{const was=row.review.final?.key,hand=row.review.outcome!==row.review.suggest;if(await send('PUT',`/reviews/${row.id}/pick`,{pick:key})&&was!==key)toast(`「${row.name}」换好了${hand?'，档位按新的分重新定':''}`);});
 const split=ready.filter(splitIn).sort(byScore),major=split.filter(matters),small=split.filter(row=>!matters(row)),unlooked=major.filter(row=>!row.review.picked),showSplit=major.length>0&&(unlooked.length>0||again);
 const agree=()=>act('agree','没有保存',async()=>{for(const row of unlooked)if(!await send('PUT',`/reviews/${row.id}/pick`,{pick:row.review.final!.key}))return;});
 const version=(row:Ready)=>{const {review}=row,now=review.final?.key,mine=review.pick_ai&&now!==review.pick_ai,routes=review.records.filter(rec=>rec.key in review.routes).map(rec=>`用${rec.name}的，${isWin(review.routes[rec.key])?`获${nameOf(review.routes[rec.key])}`:'不获奖'}`).join('；');
  return <div key={row.id} className="rv-line is-split"><span className="rv-who"><button type="button" aria-haspopup="dialog" onClick={()=>setVersus(row.id)}><b>{row.name}</b></button><small>{who(row)}</small></span>
   <p>{mine?<span className="rv-tag">你换成了{now==='ai'?'AI 初审':review.final?.name+'的'}</span>:firstLine(review.pick_why)||'AI 选了证据核实得更细的那份'}{matters(row)&&<small>{routes}</small>}</p>
   <span className="rv-pills" role="group" aria-label={`${row.name}用谁的分`}>{review.records.map(rec=><button key={rec.key} type="button" aria-pressed={now===rec.key} disabled={off} onClick={()=>void pick(row,rec.key)}>{rec.name}<b className="aw-num">{rec.total}</b></button>)}</span></div>;};

 const menu=(row:Ready)=>{const {review}=row,outcome=review.outcome,others=clash(row);return <WorkbenchOptionMenu className="rv-menu" label={`${row.name}换到哪一档`} value={outcome} disabled={off} display={<ChevronDown size={16}/>} onSelect={value=>choose(row,value as Outcome)}
   options={[...LEVELS,'full','evidence','no'].map(value=>({value,label:labels[value]??value,apart:value==='full'}))}
   header={<div className="rv-tip">{review.suggest&&review.suggest!==outcome&&<p>AI 建议{nameOf(review.suggest)}{review.suggest_why&&`：${review.suggest_why}`}</p>}<p>{(review.final?.used??review.used)?'有同事在用':'还没核实有没有人用'}{others.length>0&&'，本人已有一项获奖'}</p>{review.ai.duplicate&&<p>和 {review.ai.duplicate} 可能重复</p>}{review.ai.risk&&<p>{review.ai.risk}</p>}{review.exception_reason&&<p>破例：{review.exception_reason}，{review.exception_note}</p>}</div>}/>;};
 const tags=(row:Ready)=><>{several(row)>1&&<button type="button" className="rv-tag is-quiet" aria-haspopup="dialog" onClick={()=>setOnly(row)}>报了 {several(row)} 项</button>}{broke(row)}</>;

 const told=ready.some(row=>row.review.suggest),changed=ready.filter(row=>row.review.suggest&&row.review.suggest!==row.review.outcome).length,started=fixed||self||ready.some(row=>row.review.outcome);
 if(ranking||!started)return <Hero art="automation"><small>{ready.length} 项都审完了</small><h2>{ranking?'AI 正在排名单':desk.award_status==='failed'?'名单没有排好':'让 AI 先排一遍'}</h2><p className="is-why">{ranking?'按分数、证据和名额一项一项比，排好会通知你，不用在这里等':desk.award_status==='failed'?desk.award_error||'再排一次，也可以自己定':'按分数、证据和名额给每一项排好，你再改'}</p>{!ranking&&<div className="rv-btns"><button type="button" className="aw-b is-main" disabled={!!busy} onClick={()=>void rank()}>{desk.award_status==='failed'?'再排一次':'AI 先排'}</button><button type="button" className="aw-b" onClick={()=>setSelf(true)}>自己定</button></div>}</Hero>;

 const unread=won.filter(row=>!row.review.story_confirmed_at).length,bad=(key:string)=>desk.checks.find(check=>check.key===key&&!check.ok)?.text,twice=won.some(row=>clash(row).length>0),excess=LEVELS.map(level=>won.filter(row=>row.review.outcome===level).length-desk.quotas[level]);
 // 送审之前要看的：没过的一定列出来，其余用后端的说法
 const list:{ok:boolean;text:string;action?:[string,()=>void]}[]=[...['reviewed','decided','exception'].flatMap(key=>bad(key)?[{ok:false,text:bad(key)!}]:[]),...(major.length?[{ok:!unlooked.length,text:`看影响获奖的 ${major.length} 项`}]:[]),
  {ok:!unread,text:`看 ${won.length} 项获奖介绍`,...(won.length&&(unread||!fixed)?{action:[unread===won.length?'去看':unread?`看了 ${won.length-unread} 项，接着看`:'再看看',()=>onIntro(unread?undefined:won[0].id)] as [string,()=>void]}:{})},
  excess.some(n=>n>0)?{ok:false,text:LEVELS.flatMap((_,k)=>excess[k]>0?[`${TIERS[k]}多了 ${excess[k]} 项，要拿掉`]:[]).join('，')}:{ok:!bad('quota')&&!twice,text:bad('quota')??(twice?'有人获奖了两项，留一项':'名额没超，每人只获奖一项')},...(excess.some(n=>n>0)&&twice?[{ok:false,text:'有人获奖了两项，留一项'}]:[])],short=list.filter(x=>!x.ok).length;
 const side=<div className="aw-side"><h3>送审之前</h3><div>{list.map(item=><div key={item.text} className="rv-check"><Tick on={item.ok}/><span>{item.text}</span>{item.action&&<button type="button" className="aw-tell0" onClick={item.action[1]}>{item.action[0]}</button>}</div>)}</div>
  <div className="aw-foot0"><small>{locked?'已经送审了':short?`还差 ${short} 件`:'都好了'}</small>{!fixed&&<button type="button" className="aw-b is-main" aria-haspopup="dialog" disabled={off||short>0||desk.checks.some(check=>!check.ok&&check.key!=='story')} onClick={()=>setLocking(true)}>锁定并送审</button>}</div></div>;
 const shown=full?seen:seen.slice(0,3),lastly=(row:Ready)=>clash(row).length?'本人已有一项':({full:'名额满了',evidence:'证据不足',no:'没选上'} as Record<string,string>)[row.review.outcome]??'还没定';
 return <>{!locked&&<Says desk={desk} rows={rows}/>}
  <Hero art="automation" side={side}><small>拟获奖</small><strong className="aw-num">{won.length}<small>/ {desk.items.length} 项</small></strong><h2>{locked?'名单已经锁定':!told?'一项一项定':changed?`AI 排好了名单，${admin?'你':'成果管理员'}改了\u00a0${changed}\u00a0项`:'都审完了，AI 排好了名单'}</h2>
   <p className="is-why">{locked?'要改，先到「送审」里解锁':told?'按分数和名额排的':'也可以让 AI 排'}{!fixed&&<button type="button" disabled={off} onClick={()=>changed?ask({title:'让 AI 重新排一遍？',text:'你自己改过的几项不动，其余重新排。',ok:'重新排',run:rank}):void rank()}>{told?'重新排':'让 AI 排'}</button>}</p>
   {!fixed&&<><Tell placeholder="谁换到哪一档，直接说" busy={work} onSay={run} onStop={()=>stopper.current?.abort()}/>{(round||note)&&!work&&<div className="rv-said" role="status" style={{marginTop:10}}>{round?<>改好了，标黄的是动过的{note&&`。${note}`}<button type="button" onClick={()=>{void store(round.keys.map(id=>round.base.get(id)!));setRound(null);setNote('');}}>撤销</button></>:note}</div>}</>}</Hero>
  {showSplit&&<section className="rv-part is-split"><h3>{unlooked.length?`先看 ${major.length} 项`:`看法不同的 ${major.length} 项`}<em>用谁的分，会影响获不获奖</em>{unlooked.length>0?!fixed&&<button type="button" className="aw-b" disabled={off} onClick={()=>void agree()}>就按现在选的</button>:<button type="button" className="aw-b" onClick={()=>setAgain(false)}>收起</button>}</h3><div className="aw-box rv-lines">{major.map(version)}</div></section>}
  {major.length>0&&!showSplit&&<button type="button" className="rv-looked" onClick={()=>setAgain(true)}><Check size={16}/>看法不同的 {major.length} 项，看过了</button>}
  {small.length>0&&<><button type="button" className="rv-looked" aria-expanded={minor} onClick={()=>setMinor(!minor)}>另外 {small.length} 项看法不同，但不影响获奖<ChevronDown size={16} style={{rotate:minor?'180deg':undefined}}/></button>{minor&&<div className="aw-box rv-lines">{small.map(version)}</div>}</>}
  <Tiers desk={desk} won={won} fixed={fixed} tags={tags} menu={fixed?undefined:menu} marked={moved} onOpen={row=>onIntro(row.id)}/>
  {rest.length>0&&<section className="rv-part"><h3>没获奖 {rest.length} 项{best.length<rest.length&&<label className="rv-switch">每人只看最高分一项<button type="button" className="aw-w" role="switch" aria-checked={top} aria-label="每人只看最高分一项" onClick={()=>setTop(!top)}><i className="plugin-track"/></button></label>}</h3>
   <div className="aw-box rv-lines">{shown.map(row=><div key={row.id} className={cx('rv-line',moved(row)&&'is-marked')}><span className="rv-who"><button type="button" aria-haspopup="dialog" onClick={()=>onOpen(row.id)}><b>{row.name}</b></button><small>{who(row)}</small></span><em title={reasonOf(row)}>{lastly(row)}</em><u>{scoreOf(row)}</u>{!fixed&&menu(row)}</div>)}
    {seen.length>3&&<button type="button" className="aw-more0" aria-expanded={full} onClick={()=>setFull(!full)}>{full?'收起':`全部 ${seen.length} 项`}<ChevronRight size={16}/></button>}</div></section>}
  {locking&&<LockPane desk={desk} count={won.length} onLock={(to,rule)=>onLock(true,to,rule)} onClose={()=>setLocking(false)}/>}{over&&<OverPane pick={over} desk={desk} onClose={()=>setOver(null)} onDone={(reason,why)=>void save(over,reason,why)}/>}
  {only&&<OnlyPane row={only} all={rows} fixed={off} onPick={swap} onClose={()=>setOnly(null)}/>}{versus&&<ComparePane row={ready.find(row=>row.id===versus)!} fixed={off} onPick={key=>void pick(ready.find(row=>row.id===versus)!,key)} onClose={()=>setVersus(null)}/>}{sure}</>;
}

/* 送审：看谁确定了、写了什么；够了去公布，要改就解锁回到定名单 */
export function Sent({desk,ready,admin,busy,onDesk,onUnlock,onPublish,onIntro}:{desk:Desk;ready:Ready[];admin:boolean;busy:boolean;onDesk:(desk:Desk)=>void;onUnlock:()=>Promise<string>;onPublish:()=>void;onIntro:(id:string)=>void}){
 const [sure,ask]=useSure(),{busy:going,act}=useAct(),[look,setLook]=useState(false),to=desk.final_to,done=to.filter(p=>p.at),left=to.filter(p=>!p.at),waiting=!!desk.period.final_waiting,all=desk.final_rule==='all'&&to.length>1,won=ready.filter(row=>isWin(row.review.outcome)),list=(rows:typeof to)=>names(rows.map(p=>p.name)),off=busy||!!going;
 const unlock=()=>ask({title:'解锁，回去改？',text:`${done.length?'已经确定的会作废，点评留着给你对照。':to.some(p=>p.ok)?`${list(to.filter(p=>p.ok))}已经收到这份名单。`:''}改好后要重新锁定${to.length?'并送审':''}。`,ok:'解锁',run:()=>act('unlock','没有解锁',async()=>{const failed=await onUnlock();if(failed)throw new Error(failed);})});
 const last=desk.final_reminded_at,recent=!!last&&Date.now()-Date.parse(last)<3600000,remind=()=>act('remind','没有发出去',async()=>{const {desk:next,undelivered}=await airSend<{desk:Desk;undelivered:string[]}>('POST',`/periods/${desk.period.id}/final/remind`,{});onDesk(next);toast(undelivered.length?`${undelivered.join('、')}没有收到`:`提醒了${list(left.filter(p=>p.ok))}`,undelivered.length?{tone:'error'}:{});});
 const side=to.length>0&&<div className="aw-side"><h3>终审</h3><div>{to.map(p=>{const n=Object.keys(p.comments).length+Number(Boolean(p.overall));return <div key={p.userid} className="aw-who0"><span><b>{p.name}</b><small>{p.at?n?`写了 ${n} 条点评`:'没写点评':!p.ok?'消息没有送到，解锁后重新送审':waiting?'收到了':'不用再处理了'}</small></span>{p.at?<em className="aw-said">{shortTime(p.at)} 确定</em>:waiting&&<em className="aw-said">{p.ok?'还没确定':'没收到'}</em>}</div>;})}</div>
  <div className="aw-foot0"><small>{last&&waiting?`${shortTime(last)} 提醒过`:`${desk.locked_by?`${desk.locked_by} `:''}${shortTime(desk.final_sent_at??desk.period.locked_at)} 送出`}</small>{waiting&&admin&&left.some(p=>p.ok)&&<button type="button" className="aw-b" disabled={off||recent} onClick={()=>void remind()}>再提醒一次</button>}</div></div>;
 return <><Hero art="knowledge" side={side||undefined}><small>{waiting?'获奖名单':done.length?`${list(done)}确定了`:'获奖名单'}</small><strong className="aw-num">{won.length}<small>项{waiting||!to.length?'，已经锁定':''}</small></strong><h2>{waiting?`等${list(left)}确定`:'可以公布了'}</h2>
   <p className="is-why">{!waiting?'公布后，概览会揭晓，提报人会收到通知':all?`都确定了才能公布${done.length?`，${list(done)}已经确定`:''}`:to.length>1?'一个人确定就可以公布，确定后会通知你':'确定后会通知你'}</p>
   <div className="rv-btns">{admin&&!waiting&&<button type="button" className="aw-b is-main" disabled={off} onClick={onPublish}>去公布</button>}{admin&&<button type="button" className="aw-b" disabled={off} onClick={unlock}>解锁，回去改</button>}{to.length>0&&<button type="button" className="aw-b" aria-haspopup="dialog" onClick={()=>setLook(true)}>看看他们收到的</button>}</div></Hero>
  <Says desk={desk} rows={ready} whole/>
  <Tiers desk={desk} won={won} fixed tags={broke} onOpen={row=>onIntro(row.id)} below={row=>to.filter(p=>p.comments[row.id]).map(p=><p key={p.userid} className="rv-say"><b>{p.name}</b>{p.comments[row.id]}</p>)}/>
  {look&&<Preview desk={desk} ready={ready} onClose={()=>setLook(false)}/>}{sure}</>;
}
