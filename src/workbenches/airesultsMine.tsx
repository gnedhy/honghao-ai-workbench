// AI成果共享的「我的提报」：最上面一张卡说清这一项到哪一步、还差什么，下面是同一期的其他项和以前的。
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {toast} from '../components/Toaster';
import {Check,ChevronRight,Plus,Retract} from '../icons';
import {Art} from './airesultsArt';
import {Figure,figureText,nowOf,Who} from './airesultsCase';
import {createSubmission,deleteSubmission,isOpen,submitSubmission,updateSubmission,useAir,withdrawSubmission,type AirPeriod,type AirSubmission,type Case} from './airesultsData';
import {cnDay,cnTime,cx,errorText,fail,figureOf,kindId,kindShort,State,Tag,TIERS} from './airesultsKit';
import {ItemPane,joinUsage} from './airesultsItem';
import {blankForm,blankish,DonePane,formOf,FormPane,lacking,NewPane,parseSaid,partName,saveForm,snap,TOTAL,type Form,type Part} from './airesultsForm';
import './airesultsMine.css';

const FEW=12,EXAMPLE='用 AI 核对外箱标签，原来每批要对 40 分钟，现在 5 分钟，小组三个人都在用';
/** 当天最后一刻截止的，只说哪天 */
const endText=(at:string)=>{const text=cnTime(at);return text.endsWith(' 23:59')?text.slice(0,-6):text;};
const leftText=(p:AirPeriod)=>{const n=Math.ceil((Date.parse(p.closes_at)-Date.now())/86400000);return n>1?`还有 ${n} 天截止`:'今天截止';};
const month=(p:AirPeriod)=>`${Number(p.id.slice(5))} 月`;
const lost=(m:AirSubmission)=>m.result?.outcome||'这次没选上';
/** landing：扫码或点提报链接进来，开放期间直接打开。 */
export type Said={text:string};
const filled=new WeakSet<Said>();

/** 最上面那张卡：右边是类型的图，左边是名称、一句大字和下一步。 */
function Top({kind,small,name,big,sub,children,foot,action}:{kind?:string;small?:string;name:string;big?:string;sub?:string;children?:ReactNode;foot?:ReactNode;action?:ReactNode}){
 return <section className={cx('aw-box aw-piece',!kind&&'is-plain')}>{kind&&<div className="aw-scene"><Art kind={kindId(kind)}/></div>}<div>{small&&<small>{small}</small>}<h3>{name}</h3>{big&&<strong>{big}</strong>}{sub&&<p>{sub}</p>}{children}{(foot||action)&&<footer><span>{foot}</span>{action}</footer>}</div></section>;
}
/** 看看别人怎么做的：图、名称、一句话和省了多少。 */
const Ref=({c,onOpen}:{c:Case;onOpen:(c:Case)=>void})=><button type="button" className="aw-box aw-ref" onClick={()=>onOpen(c)}><span className="aw-scene"><Art kind={c.mainKind}/></span><span><b><i>{c.name}</i><Tag tier={c.tier}/></b><p>{nowOf(c)}</p><Figure text={figureText(c)}/><Who c={c}/></span></button>;

export function SubmitPage({said,bare,landing,onLanded,onCases,onOpenCase,onReveal}:{/** 底部输入框里说的一句，填成申报表 */said?:Said|null;/** 只要申报表，不要这一页 */bare?:boolean;landing?:boolean;onLanded?:()=>void;onCases:()=>void;onOpenCase:(c:Case)=>void;/** 看这一期的获奖名单 */onReveal?:()=>void}){
 const air=useAir(),{state,mine}=air,period=state.period,open=isOpen(period);
 const [form,setForm]=useState<Form|null>(null),[fresh,setFresh]=useState(false),[sent,setSent]=useState<AirSubmission|null>(null),[look,setLook]=useState<string|null>(null),[hidden,setHidden]=useState<string[]>([]),[all,setAll]=useState(false),[autoFailed,setAutoFailed]=useState(false),saving=useRef(false);
 const removals=useRef(new Map<string,number>()),current=mine.current.filter(m=>!hidden.includes(m.id)),before=useMemo(()=>mine.past.flatMap(group=>group.items.map(m=>({m,period:group.period}))),[mine.past]),past=before.filter(x=>x.period.stage==='published'),waiting=mine.past.filter(group=>group.period.stage!=='published');
 const entered=useRef(false);
 useEffect(()=>{if(entered.current)return;entered.current=true;const asked=sessionStorage.getItem('airesults:new');sessionStorage.removeItem('airesults:new');if(open&&(landing||asked))setFresh(true);if(landing&&open)onLanded?.();},[open,landing,onLanded]);
 useEffect(()=>{if(!said||filled.has(said)||!open)return;filled.add(said);setForm(parseSaid(said.text,state));},[said,open,state]);

 // 草稿随时自动存：停一会儿就存文字。附件在提交或关掉时一起传。编号按表单记，关掉和提交都等这一下做完，不会存成两份。
 const auto=useRef<Promise<void>|null>(null),made=useRef(new Map<number,{id:string;code:string|null}>()),stored=useRef('');
 const words=form&&!form.sent&&!blankish(form)&&snap(form)!==form.was?JSON.stringify([form.key,form.name,form.kinds,form.problem,form.usage,form.saved,form.effect,form.scope,form.note,form.partners]):'';
 const now=useRef(form);useEffect(()=>{now.current=form;},[form]);
 useEffect(()=>{if(!words||words===stored.current)return;
  const timer=setTimeout(()=>{const f=now.current;if(!f||saving.current)return;
   const run=(auto.current??Promise.resolve()).then(async()=>{const id=f.id??made.current.get(f.key)?.id,fields={name:f.name.trim(),kinds:f.kinds,problem:f.problem.trim(),usage:joinUsage(f.usage,f.saved),effect:f.effect.join('、'),reuse_scope:f.scope,scope_note:f.note.trim(),partners:f.partners.map(x=>x.id)};
    const m=id?await updateSubmission(id,fields):await createSubmission(fields);made.current.set(f.key,{id:m.id,code:m.code});stored.current=words;setAutoFailed(false);}).catch(()=>setAutoFailed(true));
   auto.current=run;},1600);
  return()=>clearTimeout(timer);},[words]);
 const hold=async(f:Form):Promise<Form>=>{saving.current=true;await auto.current;saving.current=false;const known=made.current.get(f.key);return known?{...f,id:f.id??known.id,code:f.code??known.code}:f;};

 // 删除先收起来，几秒后才真的删，撤销就不删了；离开页面时一并删掉
 const drop=(id:string)=>{removals.current.delete(id);void deleteSubmission(id).catch(error=>{setHidden(list=>list.filter(x=>x!==id));fail('草稿没有删掉',error);});};
 useEffect(()=>{const waiting=removals.current;return()=>{waiting.forEach((timer,id)=>{clearTimeout(timer);void deleteSubmission(id).catch(()=>{});});};},[]);
 const remove=(id:string)=>{setHidden(list=>[...list,id]);removals.current.set(id,window.setTimeout(()=>drop(id),5200));
  toast('草稿删掉了',{action:{label:'撤销',onClick:()=>{clearTimeout(removals.current.get(id));removals.current.delete(id);setHidden(list=>list.filter(x=>x!==id));}}});};
 const leave=async(closed:Form|null)=>{setForm(null);if(!closed)return;
  if(closed.sent){if(snap(closed)!==closed.was)toast('刚才的修改没有保存',{action:{label:'接着改',onClick:()=>setForm(closed)}});return;}
  const f=await hold(closed),opened=closed.id;
  // 写了又全删掉的，自动存下的那份也不留
  if(blankish(f)&&!opened){if(f.id)void deleteSubmission(f.id).catch(()=>{});return;}
  if(snap(f)===f.was||saving.current)return;
  saving.current=true;try{await saveForm(f,false,()=>{});toast('存成草稿了，在「我的提报」里');}catch(error){toast(`草稿没有存上：${errorText(error)}`,{tone:'error',action:{label:'接着写',onClick:()=>setForm(f)}});}finally{saving.current=false;}};
 const withdraw=async(m:AirSubmission)=>{try{await withdrawSubmission(m.id);toast('撤回了，变成草稿',{action:{label:'撤销',onClick:()=>void submitSubmission(m.id).then(()=>toast('重新提交了'),error=>fail('没有提交上',error))}});}catch(error){fail('没有撤回',error);}};
 const resume=(m:AirSubmission,to?:Part)=>setForm(formOf(m,to));
 const draftId=form&&!form.sent?form.id??mine.current.find(m=>m.id===made.current.get(form.key)?.id)?.id:undefined;
 const panes=period&&<>{fresh&&<NewPane period={period} limits={state.limits} onClose={()=>setFresh(false)} onSay={(text,files)=>{const next=parseSaid(text,state);setForm({...next,file:files,ask:next.ask.filter(part=>part!=='file'||!files.length)});}} onSelf={(text,files)=>setForm({...blankForm(),problem:text,file:files})}/>}
  {form&&<FormPane key={form.key} waiting={waiting.flatMap(group=>group.items.map(m=>({name:m.name,label:group.period.label})))} form={form} onForm={setForm} state={state} period={period} autoFailed={autoFailed} onHold={hold} onClose={f=>void leave(f)} onDone={(m,was)=>{if(was)toast('改好了');else setSent(m);}} onDelete={draftId?()=>remove(draftId):undefined}/>}
  {sent&&!form&&<DonePane m={sent} until={endText(period.closes_at)} onClose={()=>setSent(null)} onAgain={()=>setFresh(true)}/>}</>;
 if(bare)return <>{panes}</>;

 const published=period?.stage==='published',caseOf=(m:AirSubmission)=>air.cases.find(c=>c.id===m.id);
 const show=(m:AirSubmission)=>{const found=caseOf(m);if(found)onOpenCase(found);else setLook(m.id);};
 const kindsOf=(m:AirSubmission)=>m.kinds.map(kindShort).join('、')||'还没选类型';
 // 这一期的：草稿在前，再是获奖的、交上的
 const items=[...current].sort((a,b)=>Number(b.status==='draft')-Number(a.status==='draft')||Number(!!b.result?.tier)-Number(!!a.result?.tier)),shown=open||!period?items:items.filter(m=>m.status==='submitted'),first=shown[0],dead=items.filter(m=>!shown.includes(m));
 const top=(m:AirSubmission)=>{const kind=m.result?.main_kind||m.kinds[0]||'skill',small=`${kindsOf(m)}，${m.status==='draft'?'草稿':'已提交'}`,name=m.name||'还没写名称',seeMine=<button type="button" className="aw-b" onClick={()=>setLook(m.id)}>看我交的</button>,team=m.lead===false?`和${m.owner_name.split('、')[0]}一起做的，`:'';
  if(m.status==='draft'){const f=formOf(m),miss=lacking(f);return <Top kind={kind} small={small} name={name} big={miss.length?`还差 ${miss.length} 样`:'都填好了'} sub={miss.length?undefined:'交上去以后，截止前还能改'} foot={miss.length>0&&miss.length<TOTAL&&<><Check size={16}/>另外 {TOTAL-miss.length} 样填好了</>} action={<button type="button" className="aw-b is-main" onClick={()=>resume(m)}>{miss.length?'继续填':'去提交'}</button>}>
   {miss.length>0&&<div className="aw-miss">{miss.slice(0,4).map(part=><button key={part} type="button" onClick={()=>resume(m,part)}><Plus size={16}/>{partName(part,f.scope)}</button>)}</div>}</Top>;}
  if(open)return <Top kind={kind} small={small} name={name} big="交上了" sub={`${team}${endText(period!.closes_at)}前都能改，评完会通知你`} action={seeMine}/>;
  if(!published)return <Top kind={kind} small={small} name={name} big="评审中" sub={`${team}公布后会通知你`} action={seeMine}/>;
  const talk=m.result?.share_order,at=period!.share.at,found=caseOf(m);
  if(m.result?.tier)return <Top kind={kind} small={kindsOf(m)} name={name} big={`获得${TIERS[m.result.tier-1]}`} sub={talk!=null&&!period!.share.done?`${at?cnDay(at):''}共享会，你第 ${talk} 个讲`:'已经放进案例库'} action={<button type="button" className="aw-b is-main" onClick={()=>show(m)}>看案例</button>}/>;
  if(m.result?.recommended)return <Top kind={kind} small={kindsOf(m)} name={name} big="进了案例库" sub="没获奖，但推荐给大家看" action={<button type="button" className="aw-b" onClick={()=>show(m)}>{found?'看案例':'看我交的'}</button>}/>;
  return <Top kind={kind} small={kindsOf(m)} name={name} big="这次没获奖" sub={`${lost(m)}，补好了下一期还能再报`} action={seeMine}/>;};
 const row=(m:AirSubmission,sub:string,end:ReactNode,onClick:()=>void)=><div key={m.id} className="aw-row"><button type="button" className="aw-open" onClick={onClick}><span><b>{m.name||'还没写名称'}</b><small>{sub}</small></span>{end}</button></div>;
 const other=(m:AirSubmission)=>{if(m.status==='draft'){const f=formOf(m),miss=lacking(f);return row(m,!open?'截止前没有提交':miss.length?`还差${miss.slice(0,3).map(part=>partName(part,f.scope)).join('、')}${miss.length>3?`等 ${miss.length} 样`:''}`:'填好了，还没提交',<State tone="idle">草稿</State>,()=>open?resume(m):setLook(m.id));}
  if(published)return row(m,m.result?.tier?'获奖了':`没获奖，${lost(m)}`,<Tag tier={m.result?.tier??null} rec={m.result?.recommended}/>,()=>show(m));
  return row(m,open?'截止前都能改':'公布后会通知你',<State tone={open?'done':'doing'}>{open?'已提交':'评审中'}</State>,()=>setLook(m.id));};
 const next=air.periods.filter(p=>p.stage==='upcoming'&&p.id!==period?.id).sort((a,b)=>a.id.localeCompare(b.id))[0],later=next?`${cnDay(next.opens_at)}开始下一期，到时候会通知你。`:'下一期开始时会通知你。',library=<button type="button" className="aw-b" onClick={onCases}>看案例库</button>;
 const won=past.filter(({m})=>m.result?.tier).length,refs=open&&!first?air.cases.filter(c=>c.tier).sort((a,b)=>b.period.localeCompare(a.period)||a.awardOrder-b.awardOrder).slice(0,3):[];
 const looking=[...current,...before.map(x=>x.m)].find(m=>m.id===look),lookPeriod=looking&&(looking.period_id===period?.id?period:before.find(x=>x.m.id===looking.id)?.period),live=!!looking&&open&&looking.status==='submitted'&&looking.period_id===period?.id;
 return <div className="aw aw-mine">
  {period&&(open||first||published)&&<header className="aw-top0"><b>{period.label}</b><span>{open?leftText(period):published?'结果公布了':'评审中'}</span>{open?<button type="button" className={cx('aw-b',!first&&'is-main')} onClick={()=>setFresh(true)}>{first?'再提报一项':'提报一项'}</button>:published&&first&&onReveal&&<button type="button" className="aw-b" onClick={onReveal}>看获奖名单</button>}</header>}
  {first?top(first):!period?<Top name="还没有可以提报的期次" sub="开始提报时会通知你。" action={library}/>
   :open?<Top name="这一期还没提报" sub="用 AI 解决过的事，多小都可以报。说一句，AI 帮你填好。"><div className="aw-miss"><button type="button" onClick={()=>setForm(parseSaid(EXAMPLE,state))}>比如：核对外箱标签，40 分钟变 5 分钟</button></div></Top>
   :period.stage==='upcoming'?<Top small={period.label} name={`${cnTime(period.opens_at)} 开始提报`} sub="到时候企业微信会通知你。" action={library}/>
   :<Top small={period.label} name={published?`${period.label}的结果公布了`:`${period.label}已经截止`} sub={published?later:period.closed_tip||`评完会公布结果。${later}`} action={library}/>}
  {shown.length>1&&<div className="aw-box aw-list">{shown.slice(1).map(other)}</div>}
  {dead.length>0&&<div className="aw-box aw-list">{dead.map(other)}</div>}
  {waiting.map(({period:p,items})=><section key={p.id}><h3 className="aw-head">{p.label}<em>评审中，公布后会通知你</em></h3><div className="aw-box aw-list">{items.map(m=>row(m,kindsOf(m),<State tone="doing">评审中</State>,()=>setLook(m.id)))}</div></section>)}
  {past.length>0&&<section><h3 className="aw-head">以前的<em>{past.length} 项，获奖 {won} 项</em></h3><div className="aw-box aw-list">{(all?past:past.slice(0,FEW)).map(({m,period:p})=>{const found=caseOf(m),figure=found&&figureOf(found);
    return row(m,`${month(p)}，${m.result?.tier||m.result?.recommended?figure?[figure.fig,figure.note].filter(Boolean).join(' '):'进了案例库':`没获奖，${lost(m)}`}`,<Tag tier={m.result?.tier??null} rec={m.result?.recommended}/>,()=>show(m));})}</div>
   {past.length>FEW&&<button type="button" className="aw-fold" aria-expanded={all} onClick={()=>setAll(on=>!on)}>{all?'收起':`看更早的 ${past.length-FEW} 项`}</button>}</section>}
  {refs.length>0&&<section><h3 className="aw-head">看看别人怎么做的<button type="button" onClick={onCases}>案例库<ChevronRight size={16}/></button></h3><div className="aw-refs">{refs.map(c=><Ref key={c.id} c={c} onOpen={onOpenCase}/>)}</div></section>}
  {panes}
  {looking&&<ItemPane m={looking} state={state} onClose={()=>setLook(null)} note={live?'截止前都能改':lookPeriod?.stage==='published'?lost(looking):looking.status==='draft'?'已经截止':'正在评审，不能再改'}
   menu={live&&looking.lead!==false?[{value:'back',label:'撤回，变成草稿',icon:<Retract size={20}/>}]:[]} onMenu={(_,close)=>{close();void withdraw(looking);}}
   action={live?close=><button type="button" className="aw-b is-main" onClick={()=>{close();setTimeout(()=>resume(looking),190);}}>修改</button>:undefined}/>}
 </div>;
}
