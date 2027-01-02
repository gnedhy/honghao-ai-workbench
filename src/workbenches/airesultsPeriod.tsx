// 这一期的安排：一条时间线，点哪件改哪件，改了就存。
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {Switch} from '../components/Switch';
import {toast} from '../components/Toaster';
import {useSheetMode} from '../components/sheet';
import {Check,ChevronLeft,ChevronRight,Minus,Plus,X} from '../icons';
import {airWrite,createPeriod,loadAir,setShare,updatePeriod,uploadAttachment,useAir,type AirNoticeKind,type AirPeriod} from './airesultsData';
import {casesOf,cnDay,cx,fail,Picks,useAct,useSure} from './airesultsKit';
import {nameOf,nowLocal,PeoplePicks,sayLocal,sentText,shortLocal,toInstant,toLocal,TryMenu,useLoad,WhenPanel,type Recipients,type Scope,type SendResult} from './airesultsPeople';
import './airesultsPeriod.css';

const EVERYONE:Scope={everyone:true,department_ids:[],userids:[]},VARS=['期次','截止时间','剩余天数'];
const STAGES={upcoming:'还没开始',collecting:'提报中',closed:'已经截止',reviewing:'评审中',published:'已经公布'};
type Notice={title:string;text:string;scope?:Scope};
type Desk={me:string;ready?:boolean;reviewers:{id:string;name:string}[];candidates:{id:string;name:string;level:number}[]};
type Step={key:string;when:string;name:string;text:string;done:boolean;kind?:AirNoticeKind;/** 这次提醒的时间 */at?:string;flag?:'open'|'remind'|'publish'};

/** 一段能改的话：停下来或点到别处就存。 */
function Saved({value,label,max,disabled,onSave,of,onField,className,fill}:{/** 花括号里的换成现在的样子给人看，点进去改原文 */fill?:Record<string,string>;value:string;label:string;max:number;disabled:boolean;onSave:(value:string)=>void;of?:string;onField?:(el:HTMLTextAreaElement)=>void;className?:string}){
 const [draft,setDraft]=useState<string|null>(null),[open,setOpen]=useState(false),latest=useRef({draft,value,onSave});
 useEffect(()=>{latest.current={draft,value,onSave};});
 const store=()=>{const now=latest.current;if(now.draft!==null&&now.draft.trim()&&now.draft!==now.value)now.onSave(now.draft.trim());setDraft(null);setOpen(false);};
 useEffect(()=>()=>{const now=latest.current;if(now.draft!==null&&now.draft.trim()&&now.draft!==now.value)now.onSave(now.draft.trim());},[]);
 if(fill&&!open){const parts=value.split(/(\{[^{}]+\})/).map((part,i)=>{const now=/^\{.+\}$/.test(part)?fill[part.slice(1,-1)]:undefined;return now?<mark key={i}>{now}</mark>:part;});return disabled?<p className={cx('aw-grow',className)}>{parts}</p>:<button type="button" className={cx('aw-grow',className)} aria-label={`改${label}`} onClick={()=>setOpen(true)}>{parts}</button>;}
 return <textarea rows={1} autoFocus={!!fill} className={cx('aw-grow',className)} aria-label={label} data-of={of} maxLength={max} readOnly={disabled} value={draft??value} onFocus={e=>{onField?.(e.currentTarget);if(fill)e.currentTarget.setSelectionRange(value.length,value.length);}} onChange={e=>setDraft(e.target.value)} onBlur={store}/>;
}

export function SettingsPane({period:p,start,onClose,onNext,onBegin}:{period:AirPeriod;/** 先打开哪一件 */start?:string;onClose:()=>void;onNext:(id:string)=>void;onBegin:()=>void}){
 const air=useAir(),phone=useSheetMode(),admin=air.level>=4,[when,setWhen]=useState<{title:string;value:string;pick:(at:string)=>void}|null>(null),[to,setTo]=useState(false),[more,setMore]=useState(false),[loading,setLoading]=useState('');
 const [sure,ask]=useSure(),{busy,act}=useAct(),deck=useRef<HTMLInputElement>(null),target=useRef(''),field=useRef<HTMLTextAreaElement|null>(null);
 const stage=['upcoming','collecting','closed','reviewing','published'].indexOf(p.stage),started=stage>=1,over=stage>=2,published=stage===4,held=p.share.done,now=nowLocal();
 const people=useLoad<Recipients>(`/periods/${p.id}/recipients`),desk=useLoad<Desk>(`/periods/${p.id}/reviews`,p.stage),reviewers=desk.data?.reviewers??[];
 const notice=(kind:AirNoticeKind):Notice=>p.notices?.[kind]??{title:'',text:''},scopeOf=(kind:AirNoticeKind)=>notice(kind).scope??EVERYONE,toText=(kind:AirNoticeKind)=>{const scope=scopeOf(kind);return scope.everyone?'全员':nameOf(people.data,scope)||'选好的人';};
 const nudges=[...(p.nudges??[])].sort((a,b)=>a.at.localeCompare(b.at)),planned=nudges.filter(n=>!n.manual&&!n.sent_at).map(n=>toLocal(n.at)).filter(at=>at>now),closes=toLocal(p.closes_at),remindAt=`${new Date(Date.parse(closes.slice(0,10)+'T00:00:00Z')-p.soon_days*86400000).toISOString().slice(0,10)}T09:00`;
 const held0=casesOf(p.id),order=held0.filter(c=>c.shareOrder!=null).sort((a,b)=>a.shareOrder!-b.shareOrder!),spare=held0.filter(c=>(c.tier||c.rec)&&c.shareOrder==null).sort((a,b)=>a.rank-b.rank);
 const sent=(kind:'open'|'remind'|'publish')=>p.notify_sent?.[kind];
 const steps:Step[]=[
  {key:'open',when:shortLocal(toLocal(p.opens_at)),name:'开始提报',text:sent('open')?`已经通知${toText('open')}`:started?'没有发通知':p.notify.open?`自动通知${toText('open')}`:'不发通知',done:started,kind:'open',flag:started?undefined:'open'},
  ...nudges.map((n,i):Step=>{const at=toLocal(n.at),past=!!n.sent_at||over||at<=now;return {key:`nudge${n.manual?n.at:at}`,when:shortLocal(n.sent_at?toLocal(n.sent_at):at),name:i?'再提醒一次':'提醒大家提报',text:n.sent_at?n.manual?'手动发过了':`发给了${toText('nudge')}`:past?'没有发':`发给${toText('nudge')}`,done:past,kind:'nudge',at};}),
  {key:'remind',when:sent('remind')?shortLocal(toLocal(sent('remind')!)):shortLocal(remindAt),name:'提醒补材料',text:over&&!sent('remind')?'没有发':'只发给没交齐的人',done:over||!!sent('remind'),kind:'remind',flag:over||sent('remind')?undefined:'remind'},
  {key:'close',when:shortLocal(closes),name:'截止',text:`前 ${p.soon_days} 天显示「快截止了」`,done:over},
  {key:'review',when:p.review_started_at?shortLocal(toLocal(p.review_started_at)):'截止以后',name:'评审',text:reviewers.length?`AI 先看，${reviewers.map(r=>r.name).join('、')}再审`:'还没选评审人',done:published},
  {key:'publish',when:p.published_at?shortLocal(toLocal(p.published_at)):'公布时',name:'公布结果',text:sent('publish')?`通知了${toText('publish')}`:published?'没有发通知':p.notify.publish?`通知${toText('publish')}`:'不发通知',done:published,kind:'publish',flag:published?undefined:'publish'},
  {key:'share',when:p.share.at?shortLocal(toLocal(p.share.at)):'公布后',name:'共享会',text:!published?'公布后再安排':order.length?[p.share.place,`${order.length} 个人讲`].filter(Boolean).join('，'):'还没安排',done:held},
 ];
 const [on,setOn]=useState(start??(phone?'':steps.find(s=>!s.done&&(published?s.key==='share':s.kind==='nudge'))?.key??(published?'share':over?'review':'close'))),step=steps.find(s=>s.key===on)??(phone?undefined:steps.find(s=>s.key===(published?'share':over?'review':'close')));
 const store=(changes:Record<string,unknown>,done?:string)=>act('save','没有存上',async()=>{await updatePeriod(p.id,changes);if(done)toast(done);});
 const share=(next:{at?:string;place?:string;order?:string[]})=>act('share','没有存上',()=>setShare(p.id,{at:next.at!==undefined?toInstant(next.at):p.share.at,place:(next.place??p.share.place).trim(),order:next.order??order.map(c=>c.id)}));
 const setNotice=(kind:AirNoticeKind,next:Partial<Notice>)=>void store({notices:{[kind]:{...notice(kind),...next}}});
 const upload=async(file?:File)=>{const id=target.current;if(!file||!id)return;setLoading(id);try{await uploadAttachment(id,'deck',file);await loadAir();toast('PPT 传好了，案例库里能看了');}catch(e){fail('PPT 没有传上',e);}finally{setLoading('');}};
 const next=(close:()=>void)=>void act('next','没有建好',async()=>{const made=await createPeriod();close();toast(`建好了 ${made.label}，${cnDay(made.opens_at)}自动开始`);onNext(made.id);});
 const addNudge=()=>{const last=planned.at(-1),base=new Date(Date.parse((last??now).slice(0,10)+'T00:00:00Z')+86400000).toISOString().slice(0,10);setWhen({title:'什么时候提醒',value:`${base<closes.slice(0,10)?base:now.slice(0,10)}T10:00`,pick:at=>{void store({nudges:[...new Set([...planned,at])].sort().map(toInstant)}).then(ok=>{if(ok)setOn(`nudge${at}`);});}});};
 const sendNow=()=>{const scope=scopeOf('nudge'),words=notice('nudge'),who=scope.everyone?'所有人':toText('nudge');ask({title:`现在发给${who}？`,text:`${scope.everyone?'能打开应用的同事':who}都会收到，发出后不能撤回。`,ok:'发出去',run:()=>act('now','没有发出去',async()=>{toast(sentText(await airWrite<SendResult>('POST',`/periods/${p.id}/nudge`,{everyone:scope.everyone,title:words.title,text:words.text,department_ids:scope.department_ids,userids:scope.userids})));await loadAir();})});};
 const assign=(id:string)=>{const list=reviewers.some(r=>r.id===id)?reviewers.filter(r=>r.id!==id).map(r=>r.id):[...reviewers.map(r=>r.id),id];if(!list.length){toast('至少留一位评审人');return;}void act('people','没有改成',async()=>{desk.set(await airWrite<Desk>('PUT',`/periods/${p.id}/reviewers`,{reviewers:list}));});};
 // 正在改的就插在光标那里，没在改就加在内容最后
 const insert=(kind:AirNoticeKind,name:string)=>{const el=field.current,word=`{${name}}`;if(el?.isConnected&&el.dataset.of?.startsWith(kind)){el.setRangeText(word,el.selectionStart,el.selectionEnd,'end');el.dispatchEvent(new Event('input',{bubbles:true}));}else setNotice(kind,{text:notice(kind).text+word});};

 const line=(name:string,body:ReactNode)=><div><small>{name}</small>{body}</div>,change=(text:string,run:()=>void,fixed:boolean)=>fixed||!admin?<b>{text}</b>:<button type="button" disabled={!!busy} onClick={run}>{text}</button>;
 const fill={期次:p.label,截止时间:sayLocal(closes),剩余天数:String(Math.max(1,Math.ceil((Date.parse(p.closes_at)-Date.now())/86400000)))};
 const message=(kind:AirNoticeKind,go:string,fixed:boolean)=>{const off=fixed||!admin,words=notice(kind);return <><small className="aw-lb0">{off?'大家收到的样子':'大家收到的样子，点文字就能改'}</small>
   <div className="aw-letter"><Saved key={`${kind}t`} className="is-title" value={words.title} label="标题" max={128} disabled={off} fill={fill} of={`${kind}title`} onField={el=>{field.current=el;}} onSave={title=>setNotice(kind,{title})}/><Saved key={`${kind}b`} value={words.text} label="内容" max={512} disabled={off} fill={fill} of={`${kind}text`} onField={el=>{field.current=el;}} onSave={text=>setNotice(kind,{text})}/><span>{go}</span></div>
   {!off&&<><div className="aw-vars"><small>插入</small>{VARS.map(name=><button key={name} type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>insert(kind,name)}>{name}</button>)}</div><p className="aw-note">黄底的发的时候自动换成当时的。</p></>}</>;};
 const receivers=(kind:AirNoticeKind,fixed:boolean)=><>{line('发给',change(toText(kind),()=>setTo(!to),fixed))}{to&&!fixed&&<div className="aw-to"><PeoplePicks data={people.data} value={scopeOf(kind)} all common={people.data?.departments.slice(0,5).map(d=>d.id)} onChange={scope=>setNotice(kind,{scope})}/></div>}</>;
 const tryIt=(kind:AirNoticeKind)=>admin&&<TryMenu period={p} kind={kind} title={notice(kind).title} texts={[notice(kind).text]} display="先发给我看看"/>;
 const detail=(s:Step):ReactNode=>{
  if(s.key==='open')return <><div className="aw-set">{line('时间',change(sayLocal(toLocal(p.opens_at)),()=>setWhen({title:'开始时间',value:toLocal(p.opens_at),pick:at=>{const save=()=>store({opens_at:toInstant(at)});if(at<=nowLocal())ask({title:'现在就开始提报？',text:'选的时间已经过了，存下就马上开始，并按设置通知大家。',ok:'现在开始',run:save});else void save();}}),started))}{receivers('open',started)}</div>{started?<p className="aw-note">已经开始了，时间不能再改。</p>:<>{message('open','去提报',false)}<div className="aw-acts0">{tryIt('open')}</div></>}</>;
  if(s.kind==='nudge'){const at=s.at!;return <><div className="aw-set">{line('时间',change(sayLocal(at),()=>setWhen({title:'提醒时间',value:at,pick:next=>void store({nudges:[...new Set([...planned.filter(x=>x!==at),next])].sort().map(toInstant)}).then(ok=>{if(ok)setOn(`nudge${next}`);})}),s.done))}{receivers('nudge',s.done)}</div>{message('nudge','去提报',s.done)}
   {!s.done&&admin&&<div className="aw-acts0">{tryIt('nudge')}<button type="button" className="aw-b" disabled={!!busy||p.stage!=='collecting'||!people.data?.can_send} title={people.data?.can_send===false?'还没有接企业微信':undefined} onClick={sendNow}>现在就发</button><button type="button" className="is-plain" disabled={!!busy} onClick={()=>void store({nudges:planned.filter(x=>x!==at).map(toInstant)},'这次不发了')}>不要这次</button></div>}</>;}
  if(s.key==='remind')return <><div className="aw-set">{line('时间',<b>{sayLocal(remindAt)}</b>)}{line('发给',<b>有草稿、材料没交齐的人</b>)}</div>{message('remind','去补充',s.done)}{!s.done&&<><p className="aw-note">时间跟着「截止」里的提前天数走。</p><div className="aw-acts0">{tryIt('remind')}</div></>}</>;
  if(s.key==='close')return <><div className="aw-set">{line('时间',change(sayLocal(closes),()=>setWhen({title:'截止时间',value:closes,pick:at=>void store({closes_at:toInstant(at)})}),over))}{line('提前提示',<span className="aw-step0"><button type="button" aria-label="少一天" disabled={over||!admin||p.soon_days<2||!!busy} onClick={()=>void store({soon_days:p.soon_days-1})}><Minus size={16}/></button>{p.soon_days} 天<button type="button" aria-label="多一天" disabled={over||!admin||p.soon_days>6||!!busy} onClick={()=>void store({soon_days:p.soon_days+1})}><Plus size={16}/></button></span>)}</div>
    <small className="aw-lb0">截止以后，打开提报页会看到</small><div className="aw-letter is-plain"><Saved value={p.closed_tip||(published||!admin?'没有写':'')} label="截止以后看到的话" max={300} disabled={published||!admin} onSave={closed_tip=>void store({closed_tip})}/></div>{p.stage==='collecting'&&admin&&<div className="aw-acts0"><button type="button" className="aw-b" onClick={onBegin}>现在就截止</button></div>}</>;
  if(s.key==='review')return <><p className="aw-note">截止后 AI 自动先看一遍，看完一项，评审人就能审一项。每个人都把全部审一遍，审完前看不到别人的分。</p><small className="aw-lb0">谁来评审</small>
    {desk.data&&(admin&&!published?<Picks label="谁来评审" on={reviewers.map(r=>r.id)} disabled={!!busy||!!p.locked_at} options={desk.data.candidates.map(c=>({id:c.id,label:c.name}))} onPick={assign}/>:<b>{reviewers.map(r=>r.name).join('、')||'还没选'}</b>)}
    {desk.error&&<p className="aw-note" role="alert">{desk.error}</p>}{desk.data&&!published&&!reviewers.length&&<p className="aw-warn">还没选，截止以后不会自动开始。</p>}{desk.data&&!over&&desk.data.ready===false&&<p className="aw-warn">还没有放评分规则，AI 开始不了。</p>}</>;
  if(s.key==='publish')return <><div className="aw-set">{line('时间',<b>{p.published_at?sayLocal(toLocal(p.published_at)):'点「公布结果」的时候'}</b>)}{receivers('publish',published)}</div>{message('publish','看名单',published)}{!published&&<div className="aw-acts0">{tryIt('publish')}</div>}</>;
  if(!published)return <p className="aw-note">结果公布以后再定：时间、地点和谁先讲。</p>;
  const ids=order.map(c=>c.id),fixed=held||!admin;
  return <><div className="aw-set">{line('时间',change(p.share.at?sayLocal(toLocal(p.share.at)):'选时间',()=>setWhen({title:'共享会时间',value:p.share.at?toLocal(p.share.at):now.slice(0,11)+'15:00',pick:at=>void share({at})}),fixed))}{line('地点',fixed?<b>{p.share.place||'没有写'}</b>:<Place value={p.share.place} onSave={place=>void share({place})}/>)}</div>
   {order.length>0&&<><small className="aw-lb0">谁先讲</small><div className="aw-order">{order.map((c,i)=><div key={c.id}><u>{i+1}</u><span><b>{c.name}</b><small>{c.owner}{held&&(c.decks.length?'，PPT 传好了':'，还没传 PPT')}</small></span>{held?<button type="button" className="aw-tell0" disabled={!!loading} onClick={()=>{target.current=c.id;deck.current?.click();}}>{loading===c.id?'正在传':c.decks.length?'换 PPT':'传 PPT'}</button>
      :admin&&<><button type="button" className="is-icon" aria-label={`${c.name}往前`} title="往前" disabled={!i||!!busy} onClick={()=>{const list=[...ids];[list[i-1],list[i]]=[list[i],list[i-1]];void share({order:list});}}><ChevronLeft size={18}/></button><button type="button" className="is-icon" aria-label={`不请${c.name}`} title="拿掉" disabled={!!busy} onClick={()=>void share({order:ids.filter(id=>id!==c.id)})}><X size={16}/></button></>}</div>)}</div></>}
   {!fixed&&spare.length>0&&<><small className="aw-lb0">{order.length?'还能请谁讲':'请谁来讲'}</small><div className="aw-picks">{(more?spare:spare.slice(0,6)).map(c=><button key={c.id} type="button" disabled={!!busy} onClick={()=>void share({order:[...ids,c.id]})}><Plus size={14}/>{c.name}</button>)}{!more&&spare.length>6&&<button type="button" onClick={()=>setMore(true)}>还有 {spare.length-6} 项</button>}</div></>}
   <p className="aw-note">{held?'已经开过了，时间、地点和顺序不能再改。PPT 可以补传，分享的人也能在自己的案例里传。':'开完以后在这里补传 PPT，分享的人也能在自己的案例里传。'}</p></>;
 };
 const side=step&&<div className="aw-side" key={step.key}>{phone&&<button type="button" className="aw-back0" onClick={()=>{setOn('');setTo(false);}}><ChevronLeft size={18}/>返回</button>}<h3>{step.key==='review'?'谁来评审':step.name}</h3>{detail(step)}</div>;
 return <><DialogPane label={`${p.label}的安排`} className="aw-d aw-plan" onClose={onClose} header={close=><><b>{p.label}的安排</b><em>{STAGES[p.stage]}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><><div className="pane__body aw-body" tabIndex={-1}><div>
   {(!phone||!step)&&<div><div className="aw-steps0">{steps.map(s=>{const open=step?.key===s.key;return <div key={s.key} className={cx(open&&'on',s.done&&'is-past')}><button type="button" aria-pressed={open} onClick={()=>{setOn(s.key);setTo(false);}}><u>{s.done&&<Check size={14}/>}</u><time>{s.when}</time><span><b>{s.name}</b><small>{s.text}</small></span></button>{s.flag&&admin?<Switch className="aw-w" disabled={!!busy} aria-checked={p.notify[s.flag]} aria-label={`${s.name}时发通知`} onClick={()=>void store({notify:{[s.flag!]:!p.notify[s.flag!]}})}><i className="plugin-track"/></Switch>:<ChevronRight size={16}/>}</div>;})}</div>
    {admin&&!over&&<button type="button" className="aw-add0" disabled={!!busy} onClick={addNudge}><Plus size={16}/>加一次提醒</button>}{admin&&over&&!air.periods.some(x=>x.stage==='upcoming'||x.opens_at>p.opens_at)&&<button type="button" className="aw-add0" disabled={!!busy} onClick={()=>next(close)}><Plus size={16}/>新建下一期</button>}</div>}
   {side}</div></div>
   <footer className="aw-foot1"><small>{admin?'改了就存':'只有管理员能改，这里可以看'}</small><button type="button" className="aw-b is-main" onClick={close}>好了</button></footer>
   <input ref={deck} type="file" hidden accept={air.state.limits.deck_extensions.join(',')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void upload(file);}}/></>}</DialogPane>{when&&<WhenPanel title={when.title} value={when.value} onPick={when.pick} onClose={()=>setWhen(null)}/>}{sure}</>;
}
function Place({value,onSave}:{value:string;onSave:(value:string)=>void}){
 const [draft,setDraft]=useState<string|null>(null),store=()=>{if(draft!==null&&draft.trim()!==value)onSave(draft.trim());setDraft(null);};
 return <input aria-label="地点" maxLength={100} placeholder="在哪里开" value={draft??value} onChange={e=>setDraft(e.target.value)} onBlur={store} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)e.currentTarget.blur();}}/>;
}
