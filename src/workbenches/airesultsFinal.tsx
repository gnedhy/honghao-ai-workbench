// 审核人从企业微信点开的获奖名单：点一项看介绍、写点评，也能选几项放在一起看；没有意见直接确定。业务说明见 docs/business/AI成果共享.md。
import {Fragment,useCallback,useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {openModal} from '../components/backStep';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {toast} from '../components/Toaster';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {ChevronLeft,ChevronRight} from '../icons';
import {Art} from './airesultsArt';
import {airGet,airSend,shortTime} from './airesultsData';
import {cx,DIMS,TIERS,useSure} from './airesultsKit';
import {EndPage,Hero,Tick} from './airesultsParts';
import {byAward,firstLine,isWin,names,people as peopleIn,scoreOf,type Desk,type Ready} from './airesultsReviewParts';
import './airesultsPage.css';

type FinalItem={id:string;name:string;people:string[];department:string;/** 主要类型，配图用 */kind:string;tier:1|2|3;score:number;/** 各方面得分，键是五个方面的名字 */axes:Record<string,number>;before:string;after:string;/** 成效数字，没有就空着 */gain:string;gain_note:string;why:string;check:string;exception:string};
type Reward={money:number;pbc:number};
export type FinalResult={month:string;total:number;sent_by:string;sent_at:string;published:boolean;items:FinalItem[];/** 各档每项的奖金和 PBC 加分；没设就不显示 */rewards:Record<1|2|3,Reward>|null;/** 写到一半的点评 */draft:{overall:string;comments:Record<string,string>};/** 要全员确定时，还差谁 */waiting:string[];
 done:{name:string;at:string;mine:boolean;/** 对整份名单的点评 */overall:string;/** 对某一项的点评 */comments:Record<string,string>}|null};
/** 两个都返回没成功的原因，空是成功；onDraft 在停下来以后自动存。 */
type Save=(overall:string,comments:Record<string,string>)=>Promise<string>;
/** 放在一起最多几项，再多就看不清了。 */
const MOST=3;
const DimBars=({item}:{item:FinalItem})=><div className="pg-dims">{DIMS.map(row=>{const value=item.axes[row.name]??0;return <div key={row.name}><span>{row.name}</span><i><s style={{width:`${value/row.full*100}%`}}/></i><b className="aw-num" title={`满分 ${row.full}`}>{value}</b></div>;})}</div>;

export function FinalPage({data,onDraft,onConfirm,back,extra}:{data:FinalResult;onDraft:Save;onConfirm:Save;/** 左上角的返回，跟着内容一起滚 */back?:ReactNode;/** 只是看看对方收到的页面：不能写，右上角放关闭 */extra?:ReactNode}){
 const done=data.done,shut=!!done||!!extra,[overall,setOverall]=useState(done?.overall??data.draft.overall),[notes,setNotes]=useState<Record<string,string>>(done?.comments??data.draft.comments),[open,setOpen]=useState(''),[picks,setPicks]=useState<string[]|null>(null),[versus,setVersus]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[sure,ask]=useSure(),top=useRef<HTMLElement>(null);
 const items=[...data.items].sort((a,b)=>a.tier-b.tier||b.score-a.score),said=Object.fromEntries(Object.entries(notes).filter(([,text])=>text.trim()).map(([id,text])=>[id,text.trim()])),count=Object.keys(said).length+(overall.trim()?1:0),rewards=data.rewards,heads=new Set(items.flatMap(item=>item.people)).size,at=items.findIndex(item=>item.id===open),shown=items[at],chosen=items.filter(item=>picks?.includes(item.id));
 /* 点评停下来就存一份，离开页面前补存；切到别的页面、下次再点开都还在 */
 const latest=useRef(onDraft);latest.current=onDraft;const pending=useRef<(()=>void)|null>(null),text=JSON.stringify([overall.trim(),said]),kept=useRef(text);
 useEffect(()=>{if(shut||text===kept.current)return;
  const save=()=>{clearTimeout(timer);pending.current=null;kept.current=text;const [all,each]=JSON.parse(text) as [string,Record<string,string>];void latest.current(all,each).then(failed=>{if(failed)kept.current='';setError(failed);});},timer=setTimeout(save,800);pending.current=save;return()=>clearTimeout(timer);},[text,shut]);
 useEffect(()=>{const leave=()=>{if(document.visibilityState==='hidden')pending.current?.();};document.addEventListener('visibilitychange',leave);return()=>{document.removeEventListener('visibilitychange',leave);pending.current?.();};},[]);
 const confirm=async()=>{pending.current=null;kept.current=text;setBusy(true);setError('');const failed=await onConfirm(overall.trim(),said);setBusy(false);if(failed)setError(failed);else top.current?.scrollTo(0,0);};
 const tap=(id:string)=>!picks?setOpen(id):picks.includes(id)?setPicks(picks.filter(x=>x!==id)):picks.length<MOST?setPicks([...picks,id]):toast(`最多选 ${MOST} 项`,{tone:'info'});
 const money=(item:FinalItem)=>rewards?.[item.tier]?`${rewards[item.tier].money.toLocaleString('zh-CN')} 元，PBC +${rewards[item.tier].pbc}`:'',whose=(item:FinalItem)=>[names(item.people),item.department].filter(Boolean).join(' · '),sum=items.reduce((n,item)=>n+(rewards?.[item.tier]?.money??0),0),each=Object.keys(said).length;
 const sure1=()=>ask({title:'确定这份名单？',text:`${count?`您的 ${count} 条点评会一起交回去。`:'没有写点评，表示同意这份名单。'}确定后不能再改。`,ok:'确定名单',no:'再看看',run:confirm}),others=data.waiting.length?`，还等${names(data.waiting)}确定`:'';
 const tier=(level:1|2|3)=>{const list=items.filter(item=>item.tier===level);return list.length>0&&<section key={level} className="aw-box rv-col"><h4>{TIERS[level-1]}<em className="aw-num">{list.length} 项</em>{rewards?.[level]&&<small>每项 {rewards[level].money.toLocaleString('zh-CN')} 元，PBC +{rewards[level].pbc}</small>}</h4>{list.map(item=>{const on=picks?.includes(item.id),first=level===1&&list.length===1&&!picks;return <div key={item.id} className={cx('rv-item is-tier',first&&'is-first')}>{first&&<span className="rv-art" aria-hidden="true"><Art kind={item.kind}/></span>}{picks&&<Tick on={!!on}/>}<span><button type="button" aria-pressed={picks?!!on:undefined} onClick={()=>tap(item.id)}><b>{item.name}</b></button><small>{whose(item)}</small>{said[item.id]&&<i className="pg-noted">点评了</i>}<p>{firstLine(item.why)}</p></span><u>{item.score}</u>{!picks&&<ChevronRight size={16}/>}</div>;})}</section>;};
 return <><main ref={top}>{back}
   <div className="pg-hero"><Hero art="knowledge" side={done?<div className="aw-side"><h3>终审</h3><div><div className="aw-who0"><span><b>{done.name}</b><small>{shortTime(done.at)} 确定</small></span></div>{data.waiting.map(name=><div key={name} className="aw-who0"><span><b>{name}</b><small>还没确定</small></span></div>)}</div>{done.overall&&<p className="rv-say"><b>{done.mine?'您写的':`${done.name}写的`}</b>{done.overall}</p>}</div>
     :<div className="aw-side"><h3>请您点评<small>选填</small></h3><div className="pg-in"><textarea aria-label="请您点评，选填" maxLength={1000} placeholder="比如哪一项该换一档，下期希望多报什么" disabled={shut} value={overall} onChange={e=>setOverall(e.target.value)}/></div>{error&&<p className="pg-page-note" role="alert">{error}</p>}<div className="aw-foot0"><small>{each?`另外点评了 ${each} 项`:''}</small><button type="button" className="aw-b is-main" disabled={shut||busy} onClick={sure1}>{busy?'正在提交':'确定名单'}</button></div></div>}>
     <small>{[data.sent_by,shortTime(data.sent_at)].filter(Boolean).join(' ')} 发来</small><strong className="aw-num">{items.length}<small>项，{data.total} 项里选的</small></strong><h2>{!done?`${data.month}获奖名单，请您确定`:data.published?'结果已经公布':done.mine?'您确定了，名单交回去了':`${done.name}确定了，您不用再处理`}</h2><p className="is-why">{done&&!data.published?`公布前还会看一遍点评${others}`:`${heads} 个人获奖${sum?`，奖金一共 ${sum.toLocaleString('zh-CN')} 元`:''}`}</p></Hero></div>
   <section className="pg-list">{picks?<div className="pg-bar"><span>选 2 到 {MOST} 项，选了 {picks.length} 项</span><button type="button" className="aw-b" onClick={()=>setPicks(null)}>不比了</button><button type="button" className="aw-b is-main" disabled={picks.length<2} onClick={()=>setVersus(true)}>开始比</button></div>:<h3>获奖名单{!shut&&<em>点一项看详情，也能单独点评</em>}{items.length>1&&<button type="button" className="aw-b" onClick={()=>setPicks([])}>放在一起比</button>}</h3>}
    <div className="rv-tiers">{items.some(item=>item.tier<3)&&<div>{tier(1)}{tier(2)}</div>}{items.some(item=>item.tier===3)&&<div>{tier(3)}</div>}</div></section></main>
  {!shut&&!picks&&<footer>{error&&<p className="pg-page-note" role="alert">{error}</p>}<button type="button" className="aw-b is-main" disabled={busy} onClick={sure1}>{busy?'正在提交':'确定名单'}</button></footer>}{extra}
  {shown&&<DialogPane label={shown.name} className="aw-d aw-mid rv-d pg-item" onClose={()=>setOpen('')} header={close=><><b title={shown.name}>{shown.name}</b><em>{whose(shown)}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><><div key={shown.id} className="pane__body aw-body" tabIndex={-1}><div>
    <div className="pg-left"><div className="pg-num"><strong className="aw-num">{shown.score}</strong><span>{TIERS[shown.tier-1]}<small>{money(shown)}</small></span></div>{rewards&&shown.people.length>1&&<p className="aw-note">{shown.people.length} 个人平分奖金，PBC 加给提报人{shown.people[0]}</p>}
     <div className="pg-two"><div><small>原来</small><p>{shown.before||'没填'}</p></div><div><small>现在</small><p>{shown.after||'没填'}</p></div></div>{shown.gain&&<><h4>省了多少</h4><p>{[shown.gain,shown.gain_note].filter(Boolean).join('，')}</p></>}
     <h4>为什么获奖</h4><p>{shown.why}</p>{shown.exception&&<><h4>破例的原因</h4><p>{shown.exception}</p></>}{shown.check&&<><h4>还没核实</h4><p>{shown.check}</p></>}</div>
    <div className="aw-side"><h3>得分</h3><DimBars item={shown}/><h3>{shut?'点评':<>请您点评<small>选填</small></>}</h3><div className="pg-in"><textarea aria-label={`点评${shown.name}`} maxLength={1000} placeholder={shut?'没有写':'这一项想说的，自动保存'} disabled={shut} value={notes[shown.id]??''} onChange={e=>setNotes(was=>({...was,[shown.id]:e.target.value}))}/></div></div></div></div>
    <footer className="aw-end">{items.length>1&&<button type="button" className="aw-b" onClick={()=>{close();setPicks([shown.id]);}}>和别的比</button>}<button type="button" className="aw-b" disabled={at===0} onClick={()=>setOpen(items[at-1].id)}>上一项</button><button type="button" className="aw-b" disabled={at===items.length-1} onClick={()=>setOpen(items[at+1].id)}>下一项</button></footer></>}</DialogPane>}
  {versus&&<DialogPane label="放在一起比" className="aw-d aw-mid rv-d pg-vs" onClose={()=>setVersus(false)} header={close=><><b>放在一起比</b><span className="pane__gap"/><PaneClose onClick={close}/></>}><div className="pane__body aw-body" tabIndex={-1}><div style={{'--n':chosen.length} as CSSProperties}>{chosen.map(item=><div key={item.id}><h4>{item.name}</h4><small>{whose(item)}</small><strong className="aw-num">{item.score}</strong><DimBars item={item}/>{([['档位',`${TIERS[item.tier-1]}${money(item)&&`，${money(item)}`}`],['原来',item.before],['现在',item.after],['省了多少',[item.gain,item.gain_note].filter(Boolean).join('，')],['为什么获奖',item.why],['破例的原因',item.exception],['还没核实',item.check],['点评',said[item.id]]] as const).map(([name,text])=>text&&<Fragment key={name}><small>{name}</small><p>{text}</p></Fragment>)}</div>)}</div></div></DialogPane>}{sure}</>;
}

/** 管理员看看对方收到的页面：按现在的结果拼一份，不能写。 */
export function FinalPreview({desk,ready,onClose}:{desk:Desk;ready:Ready[];onClose:()=>void}){
 const box=useRef<HTMLDialogElement>(null);useLayoutEffect(()=>{const element=box.current!;openModal(element);return()=>element.close();},[]);
 const items=ready.filter(row=>isWin(row.review.outcome)).sort(byAward).map((row):FinalItem=>{const {review}=row,rec=review.records.find(x=>x.key===review.final?.key),scores=review.final?.key==='ai'?Object.fromEntries(Object.entries(review.ai.scores).map(([key,one])=>[key,one.value])):rec?.scores??review.scores,cover=review.story?.playbook?.cover,axes:Record<string,number>={};
  review.items.forEach(item=>{axes[item.axis]=(axes[item.axis]??0)+(scores[item.key]??0);});
  return {id:row.id,name:row.name,people:peopleIn(row),department:row.owner_department,kind:review.story?.main_kind||row.kinds[0]||'',tier:+review.outcome as 1|2|3,score:scoreOf(row),axes,before:review.story?.before_text??'',after:review.story?.after_text??'',gain:[cover?.fig,cover?.unit].filter(Boolean).join(' '),gain_note:cover?.note??'',why:rec?.edits?.reason||review.ai.reason,check:'',exception:review.exception_reason&&`${review.exception_reason}，${review.exception_note}`};});
 const data:FinalResult={month:desk.period.label.replace(/期$/,''),total:desk.items.length,sent_by:desk.locked_by,sent_at:desk.final_sent_at??desk.period.locked_at??'',published:false,items,rewards:null,draft:{overall:'',comments:{}},waiting:[],done:null},none=async()=>'';
 return <dialog ref={box} className="aw-page is-final" aria-label="对方收到的页面" onCancel={event=>{event.preventDefault();event.stopPropagation();onClose();}}><FinalPage data={data} onDraft={none} onConfirm={none} extra={<button type="button" className="aw-b" onClick={onClose}>看完了，回到送审</button>}/></dialog>;
}

/** 从应用卡片点进来的才有返回；企业微信里打开的只看这一页。 */
const FROM_APPS=new URLSearchParams(location.search).get('from')==='apps';
/** 从送审消息进来的整页：不进 AI小组 的其他地方，只看这一期。 */
export default function FinalEntry({period}:{period:string}){
 const [data,setData]=useState<FinalResult|null>(null),[stop,setStop]=useState(''),path=`/finals/${encodeURIComponent(period)}`,queue=useRef<Promise<unknown>>(Promise.resolve());
 const load=useCallback(()=>airGet<FinalResult>(path).then(next=>{setData(next);setStop('');},(e:Error)=>{setData(null);setStop(e.message);}),[path]);
 useEffect(()=>{document.title='终审 · AI成果共享';void load();},[load]);
 // 一次只发一个，免得先写的后到；别人先确定了、结果换了一版时，重新读一遍
 const save=(sent_at:string,confirm:boolean):Save=>(overall,comments)=>{const run=async()=>{
   try{const next=await airSend<FinalResult>(confirm?'POST':'PUT',path+(confirm?'/confirm':'/draft'),{sent_at,overall,comments},undefined,true);if(confirm)setData(next);return '';}
   catch(e){const failed=e as Error&{status?:number};if(failed.status===409){toast(failed.message,{tone:'info',duration:6000});await load();return '';}return confirm?failed.message:'点评没有保存，看看网络';}},result=queue.current.then(run);queue.current=result;return result;};
 const back=FROM_APPS&&<button type="button" className="pg-back" aria-label="返回应用" onClick={()=>location.assign('/?go=apps')}><ChevronLeft size={22}/></button>;
 return <div className="aw-page is-final">{data?<FinalPage back={back} key={data.sent_at+(data.done?.at??'')} data={data} onDraft={save(data.sent_at,false)} onConfirm={save(data.sent_at,true)}/>:<main>{back}{stop?<EndPage title={stop}><button type="button" className="aw-b" onClick={()=>void load()}>再试一次</button></EndPage>:<WorkbenchLoading title="正在打开获奖名单"/>}</main>}</div>;
}
