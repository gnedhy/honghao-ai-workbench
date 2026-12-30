// 审核人从企业微信点开看到的结果：一份名单，点一项从侧栏看详情和写点评，也可以选几项叠在一张五维图上对比；没有意见直接确定。业务说明见 docs/business/AI成果共享.md。
import {useCallback,useEffect,useRef,useState,type CSSProperties,type PointerEvent,type ReactNode} from 'react';
import {Award,Check,ChevronLeft,ChevronRight,CircleCheck,CircleHelp,Columns2,MessageSquareText,Star,UserRound} from 'lucide-react';
import {BrandMark} from '../components/BrandMark';
import {toast} from '../components/Toaster';
import {EmptyState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {Drawer} from '../components/Drawer';
import {DiscardChangesDialog} from '../components/Interaction';
import {airGet,airSend,shortTime,TIER_NAMES} from './airesultsData';
import {SCORE_AXES,tierClass} from './airesultsCommon';
import './airesults.css';
import './airesultsFinal.css';

export type FinalItem={id:string;name:string;people:string[];department:string;tier:1|2|3;score:number;/** 各维得分，键是 SCORE_AXES 的名字 */axes:Record<string,number>;
 before:string;after:string;/** 成效数字，没有就空着 */gain:string;gain_note:string;why:string;check:string;exception:string};
type Reward={money:number;pbc:number};
export type FinalResult={month:string;total:number;sent_by:string;sent_at:string;published:boolean;items:FinalItem[];
 /** 各档每项的奖金和 PBC 加分；没设就不显示 */rewards:Record<1|2|3,Reward>|null;
 /** 写到一半的点评 */draft:{overall:string;comments:Record<string,string>};/** 要全员确定时，还差谁 */waiting:string[];
 done:{name:string;at:string;mine:boolean;/** 对整份名单的点评 */overall:string;/** 对某一项的点评 */comments:Record<string,string>}|null};

const partsOf=(item:FinalItem)=>SCORE_AXES.map(axis=>item.axes[axis.name]??0);
/* ---------- 五维图 ---------- */
const at=(i:number,share:number)=>{const angle=(72*i-90)*Math.PI/180;return [150+68*share*Math.cos(angle),110+68*share*Math.sin(angle)] as const;};
const ring=(shares:number[])=>shares.map((share,i)=>at(i,share).map(n=>n.toFixed(1)).join(',')).join(' ');
const shape=(item:FinalItem)=>ring(SCORE_AXES.map((axis,i)=>partsOf(item)[i]/axis.pts));
const FULL=ring(SCORE_AXES.map(()=>1));
const tone=(n:number)=>({'--fin-tone':`var(--c-chart-${[1,7,5][n]})`}) as CSSProperties;
/** 对比最多几项，再多图上就乱了。 */
const MOST=3;
/** 突出一项时，其他项变淡但还看得见；focus 空着是都一样重。 */
const dim=(item:FinalItem,focus:string)=>focus&&focus!==item.id?' is-dim':'';
/** 外圈是各维满分。 */
function Radar({items,focus=''}:{items:FinalItem[];focus?:string}){
 const many=items.length>1;
 return <div className={'fin-radar'+(many?' is-many':'')}><svg viewBox="0 0 300 194" aria-hidden="true">
   {[1/3,2/3].map(share=><polygon key={share} className="fin-grid" points={ring(SCORE_AXES.map(()=>share))}/>)}<polygon className="fin-grid is-full" points={FULL}/>
   {SCORE_AXES.map((axis,i)=><line key={axis.name} className="fin-grid" x1="150" y1="110" x2={at(i,1)[0]} y2={at(i,1)[1]}/>)}
   {items.map((item,n)=><g key={item.id} style={tone(n)} className={'fin-shape'+dim(item,focus)}><polygon points={shape(item)}/>{partsOf(item).map((part,i)=>{const [x,y]=at(i,part/SCORE_AXES[i].pts);return <circle key={i} cx={x} cy={y} r="2.6"/>;})}</g>)}</svg>
  <ul>{SCORE_AXES.map((axis,i)=><li key={axis.name}><span>{axis.name}{many&&` / ${axis.pts}`}</span><span>{items.map((item,n)=><b key={item.id} className={'num fin-fade'+dim(item,focus)} style={tone(n)} aria-label={many?`${item.name} ${partsOf(item)[i]} 分`:undefined}>{partsOf(item)[i]}</b>)}{!many&&<small>/ {axis.pts}</small>}</span></li>)}</ul></div>;
}
const Mini=({item}:{item:FinalItem})=><svg className="fin-mini" viewBox="78 38 144 134" aria-hidden="true"><polygon className="fin-grid is-full" points={FULL}/><g className="fin-shape" style={tone(0)}><polygon points={shape(item)}/></g></svg>;

/* ---------- 侧栏里的内容 ---------- */
const TierTag=({item}:{item:FinalItem})=><span className={tierClass(TIER_NAMES[item.tier])}>{TIER_NAMES[item.tier]}</span>;
/** 联名的奖金平分，PBC 只加给主要负责人，也就是排在第一位的提报人。 */
const shared=(item:FinalItem)=>item.people.length>1?`${item.people.length} 人平分奖金，PBC 加给${item.people[0]}`:'';
const who=(item:FinalItem)=>[item.people.join('、'),item.department].filter(Boolean).join(' · ');
const Change=({item}:{item:FinalItem})=><div className="air-detail-story"><dl className="air-before-after"><div><dt>原来</dt><dd>{item.before}</dd></div><div><dt>现在</dt><dd>{item.after}</dd></div>{item.gain&&<div className="air-detail__figrow"><dt>成效</dt><dd><span className="air-detail__fig"><b>{item.gain}</b></span>{item.gain_note&&<small>{item.gain_note}</small>}</dd></div>}</dl></div>;
/** 点评写了就留着，确定时一起交回；确定以后只显示。 */
type Notes={notes:Record<string,string>;by:string;onNote?:(id:string,text:string)=>void};
const Note=({item,notes,onNote}:Notes&{item:FinalItem})=>onNote?<textarea className="fin-note" rows={3} maxLength={1000} value={notes[item.id]??''} onChange={e=>onNote(item.id,e.target.value)} placeholder="比如档位是否合适、还要核实什么" aria-label={`点评${item.name}`}/>:<p className="air-pcard__text fin-said">{notes[item.id]||'没有点评'}</p>;

const Optional=()=><span className="fin-optional">选填</span>;

function Detail({item,reward,...talk}:Notes&{item:FinalItem;reward?:Reward}){
 return <div className="air-detail air-detail--cards">
  <section className="air-pcard"><h3>成果概览<span className="air-pcard__tags"><TierTag item={item}/></span></h3>
   <dl className="air-facts3"><div><dt><UserRound size={14} strokeWidth={1.75} aria-hidden="true"/>提报人</dt><dd>{item.people.join('、')}<small>{item.department}</small></dd></div>
    <div><dt><Star size={14} strokeWidth={1.75} aria-hidden="true"/>总分</dt><dd>{item.score} 分<small>满分 100</small></dd></div>
    {reward&&<div><dt><Award size={14} strokeWidth={1.75} aria-hidden="true"/>奖励</dt><dd>{reward.money} 元{item.people.length>1&&<small>{item.people.length} 人平分</small>}<small>PBC +{reward.pbc}{item.people.length>1&&`，加给${item.people[0]}`}</small></dd></div>}</dl>
   <Change item={item}/></section>
  <section className="air-pcard"><h3>五维得分<small>外圈是满分</small></h3><Radar items={[item]}/></section>
  <section className="air-pcard"><h3>评审意见</h3><div className="fin-views">
    <div><h4><CircleCheck size={14} strokeWidth={1.75} aria-hidden="true"/>获奖理由</h4><p className="air-pcard__text">{item.why}</p></div>
    {item.exception&&<div><h4><Award size={14} strokeWidth={1.75} aria-hidden="true"/>破例原因</h4><p className="air-pcard__text">{item.exception}</p></div>}
    {item.check&&<div><h4><CircleHelp size={14} strokeWidth={1.75} aria-hidden="true"/>还没核实</h4><p className="air-pcard__text">{item.check}</p></div>}</div></section>
  {(talk.onNote||talk.notes[item.id])&&<section className="air-pcard"><h3>{talk.by}{talk.onNote&&<><Optional/>{talk.notes[item.id]?.trim()&&<small>自动保存，确定时一起交回</small>}</>}</h3><Note item={item} {...talk}/></section>}
 </div>;
}

/** 几项一起看：先在一张五维图上比，再按话题逐段比。宽屏每项一列，窄屏上下排。 */
function Versus({items,...talk}:Notes&{items:FinalItem[]}){
 // 鼠标移到一项上临时突出，点一下就固定住（触屏没有悬停，靠点）
 const [picked,setPicked]=useState('');const [over,setOver]=useState('');const focus=over||picked,mouse=matchMedia('(hover: hover)').matches;
 const topic=(title:ReactNode,cell:(item:FinalItem)=>ReactNode)=><section className="air-pcard"><h3>{title}</h3><div className="fin-cols">{items.map((item,n)=><div key={item.id} style={tone(n)} className={'fin-fade'+dim(item,focus)}><h4><i className="fin-dot" aria-hidden="true"/>{item.name}</h4>{cell(item)}</div>)}</div></section>;
 const pick=(item:FinalItem,n:number)=>({type:'button' as const,style:tone(n),className:'fin-fade'+dim(item,focus)+(focus===item.id?' is-on':''),'aria-pressed':picked===item.id,onClick:()=>setPicked(picked===item.id?'':item.id),
  onPointerEnter:(e:PointerEvent)=>{if(e.pointerType==='mouse')setOver(item.id);},onPointerLeave:()=>setOver('')});
 const text=(value:string)=><p className={'air-pcard__text'+(value?'':' air-muted')}>{value||'没有'}</p>;
 return <div className="air-detail air-detail--cards" style={{'--fin-cols':items.length} as CSSProperties}>
  {/* 窄屏用这一条代替图旁边的名单，固定在顶部，翻到哪里都能换 */}
  <div className="fin-strip">{items.map((item,n)=><button key={item.id} {...pick(item,n)}><strong>{item.name}</strong><span><i className="fin-dot" aria-hidden="true"/>{TIER_NAMES[item.tier]}<b className="num">{item.score}</b></span></button>)}</div>
  <section className="air-pcard"><h3>五维对比<small>{mouse?'鼠标移到一项上，突出显示':'点一项突出显示，再点还原'}</small></h3><div className="fin-duel"><Radar items={items} focus={focus}/>
   <div className="fin-legend">{items.map((item,n)=><button key={item.id} {...pick(item,n)}><i className="fin-dot" aria-hidden="true"/><span><strong>{item.name}</strong><small>{who(item)}</small></span><TierTag item={item}/><b className="num">{item.score}</b></button>)}</div></div></section>
  {topic('带来的变化',item=><><small className="fin-who">{who(item)}</small><Change item={item}/></>)}
  {topic('获奖理由',item=>text(item.why))}
  {items.some(item=>item.exception)&&topic('破例原因',item=>text(item.exception))}
  {items.some(item=>item.check)&&topic('还没核实',item=>text(item.check))}
  {(talk.onNote||items.some(item=>talk.notes[item.id]))&&topic(<>{talk.by}{talk.onNote&&<Optional/>}</>,item=><Note item={item} {...talk}/>)}
 </div>;
}

/* ---------- 名单页 ---------- */
type Save=(overall:string,comments:Record<string,string>)=>Promise<string>;
/** 两个都返回没成功的原因，空是成功；onDraft 在停下来以后自动存。 */
export function FinalPage({data,onDraft,onConfirm}:{data:FinalResult;onDraft:Save;onConfirm:Save}){
 const [overall,setOverall]=useState(data.draft.overall);
 const [notes,setNotes]=useState<Record<string,string>>(data.done?.comments??data.draft.comments);const [open,setOpen]=useState('');
 const [picks,setPicks]=useState<string[]|null>(null);const [versus,setVersus]=useState(false);
 const [sure,setSure]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const top=useRef<HTMLElement>(null);
 const items=[...data.items].sort((a,b)=>a.tier-b.tier||b.score-a.score),done=data.done,said=Object.fromEntries(Object.entries(notes).filter(([,text])=>text.trim()).map(([id,text])=>[id,text.trim()])),count=Object.keys(said).length;
 const people=items.reduce((sum,item)=>sum+item.people.length,0),rewards=data.rewards,money=rewards?items.reduce((sum,item)=>sum+rewards[item.tier].money,0):0;
 const place=items.findIndex(item=>item.id===open),shown=items[place],chosen=items.filter(item=>picks?.includes(item.id)),body=useRef<HTMLDivElement>(null);
 /* 点评停下来就存一份，离开页面前补存；切到别的页面、下次再点开都还在 */
 const latest=useRef(onDraft);latest.current=onDraft;const pending=useRef<(()=>void)|null>(null),text=JSON.stringify([overall.trim(),said]),kept=useRef(text);
 useEffect(()=>{if(done||text===kept.current)return;
  const save=()=>{clearTimeout(timer);pending.current=null;kept.current=text;const [all,each]=JSON.parse(text) as [string,Record<string,string>];void latest.current(all,each).then(failed=>{if(failed)kept.current='';setError(failed);});};
  const timer=setTimeout(save,800);pending.current=save;return()=>clearTimeout(timer);},[text,done]);
 useEffect(()=>{const leave=()=>{if(document.visibilityState==='hidden')pending.current?.();};document.addEventListener('visibilitychange',leave);return()=>{document.removeEventListener('visibilitychange',leave);pending.current?.();};},[]);
 const talk:Notes={notes,by:done?`${done.mine?'你':done.name}的点评`:'点评',onNote:done?undefined:(id,text)=>setNotes(old=>({...old,[id]:text}))};
 const tap=(id:string)=>picks?setPicks(picks.includes(id)?picks.filter(x=>x!==id):[...picks,id]):setOpen(id);
 const turn=(step:number)=>{setOpen(items[place+step].id);body.current?.scrollTo(0,0);};
 const confirm=async()=>{pending.current=null;kept.current=text;setBusy(true);setError('');const failed=await onConfirm(overall.trim(),said);setBusy(false);setSure(false);if(failed)setError(failed);else top.current?.scrollIntoView();};
 return <div className="fin">
  <main className="fin-page air-detail--cards" ref={top}>
   {done&&<section className="fin-done" role="status"><CircleCheck size={20} strokeWidth={1.75} aria-hidden="true"/><div><strong>{done.mine?'你已确定，结果已交回AI小组':`${done.name}已确定，不用再处理`}</strong><p><span className="num">{shortTime(done.at)}</span>{count>0&&<> · 点评了 <span className="num">{count}</span> 项</>}{data.published?' · 结果已公布':data.waiting.length?` · 还等${data.waiting.join('、')}确定`:' · 等管理员公布'}</p>{done.overall&&<p className="fin-done__said">{done.mine?'你的点评':`${done.name}的点评`}：{done.overall}</p>}</div></section>}
   <header className="air-pcard fin-head"><div className="fin-head__title"><BrandMark/><div><h1>{data.month} AI 成果获奖名单</h1><p>{data.sent_by} · <span className="num">{shortTime(data.sent_at)}</span> 送审</p></div><span className={'air-status '+(done?'air-status--ok':'air-status--warn')}>{done?'已终审':'待终审'}</span></div>
    <dl className="air-facts3 fin-sum"><div><dt>参评</dt><dd><span><b>{data.total}</b> 项</span></dd></div><div><dt>拟获奖</dt><dd><span><b>{items.length}</b> 项</span></dd></div><div><dt>获奖人</dt><dd><span><b>{people}</b> 名</span></dd></div>{rewards&&<div><dt>奖金合计</dt><dd><span><b>{money.toLocaleString('zh-CN')}</b> 元</span></dd></div>}</dl></header>
   <div className="fin-tool"><span>{picks?`点选 2 到 ${MOST} 项放在一起看`:done?'点一项看详情':'点一项看详情和写点评'}</span>{items.length>1&&!picks&&<button type="button" className="secondary-button" onClick={()=>setPicks([])}><Columns2 size={16} strokeWidth={1.75} aria-hidden="true"/>对比</button>}</div>
   {([1,2,3] as const).map(tier=>{const list=items.filter(item=>item.tier===tier),reward=rewards?.[tier];return list.length>0&&<section key={tier} className="air-pcard fin-tier"><h2><TierTag item={list[0]}/><span>{list.length} 项</span>{reward&&<small>每项 <b>{reward.money}</b> 元，PBC <b>+{reward.pbc}</b></small>}</h2>
    <ul>{list.map(item=>{const on=Boolean(picks?.includes(item.id)),full=!on&&chosen.length>=MOST;return <li key={item.id}><button type="button" role={picks?'checkbox':undefined} aria-checked={picks?on:undefined} disabled={full} className={open===item.id?'is-open':''} onClick={()=>tap(item.id)}>
      {picks&&<span className="fin-tick" aria-hidden="true">{on&&<Check size={14} strokeWidth={2.5}/>}</span>}<Mini item={item}/><span className="fin-row"><strong>{item.name}</strong><small>{who(item)}{reward&&shared(item)&&` · ${shared(item)}`}</small><span>{item.why}</span></span>
      {said[item.id]&&<MessageSquareText size={16} strokeWidth={1.75} aria-label="已点评"/>}<span className="fin-got"><b>{item.score}</b> 分</span>{!picks&&<ChevronRight className="fin-go" size={16} strokeWidth={1.75} aria-hidden="true"/>}</button></li>;})}</ul></section>;})}
   {rewards&&<p className="fin-foot">一项成果一份奖金，联名的平分；PBC 只加给主要负责人。</p>}
  </main>
  {picks?<div className="fin-bar"><div><span role="status">{chosen.length<2?'至少选 2 项':<>已选 <b className="num">{chosen.length}</b> 项{chosen.length>=MOST&&'，最多选这些'}</>}</span><div className="fin-bar__act"><button type="button" className="secondary-button" onClick={()=>setPicks(null)}>退出对比</button><button type="button" className="primary-button" disabled={chosen.length<2} onClick={()=>setVersus(true)}>开始对比</button></div></div></div>
   :!done&&<div className="fin-bar fin-bar--say"><div><label htmlFor="fin-overall">点评<Optional/>{error?<span role="alert" className="is-error">{error}</span>:count>0&&<span role="status">另有 <b className="num">{count}</b> 项单独点评</span>}</label><input id="fin-overall" type="text" autoComplete="off" maxLength={1000} value={overall} onChange={e=>setOverall(e.target.value)} placeholder="对整份名单的看法"/><button type="button" className="primary-button" disabled={busy} onClick={()=>setSure(true)}>确定</button></div></div>}
  {shown&&<Drawer title={shown.name} label="成果详情" className="air-drawer fin-drawer" bodyClassName="fin-side" onClose={()=>setOpen('')}>
   <div className="fin-side__in" ref={body}><Detail key={shown.id} item={shown} reward={rewards?.[shown.tier]} {...talk}/></div>
   <footer className="fin-side__foot"><button type="button" className="secondary-button" onClick={()=>{setPicks([shown.id]);setOpen('');}}><Columns2 size={16} strokeWidth={1.75} aria-hidden="true"/>和别的对比</button>
    <span><button type="button" className="icon-button" aria-label="上一项" disabled={place===0} onClick={()=>turn(-1)}><ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true"/></button><span className="num">{place+1} / {items.length}</span><button type="button" className="icon-button" aria-label="下一项" disabled={place===items.length-1} onClick={()=>turn(1)}><ChevronRight size={18} strokeWidth={1.75} aria-hidden="true"/></button></span></footer></Drawer>}
  {versus&&<Drawer title={`${chosen.length} 项成果`} label="成果对比" className="air-drawer fin-drawer is-versus" bodyClassName="fin-side" closeLabel="关闭对比" onClose={()=>setVersus(false)}><div className="fin-side__in"><Versus items={chosen} {...talk}/></div></Drawer>}
  {sure&&<DiscardChangesDialog intent="primary" title="确定这份结果？" description={(count||overall.trim()?`你的 ${count+(overall.trim()?1:0)} 条点评会一起交回AI小组。`:'你没有写点评，表示同意这份名单。')+'确定后不能再改，由管理员看过后公布。'} cancelLabel="再看看" confirmLabel={busy?'正在提交…':'确定'} disabled={busy} onCancel={()=>setSure(false)} onDiscard={()=>void confirm()}/>}
 </div>;
}

/** 从送审卡片进来的整页：不进 AI小组 的其他地方，只看这一期。 */
export default function FinalEntry({period}:{period:string}){
 const [data,setData]=useState<FinalResult|null>(null);const [stop,setStop]=useState('');const path=`/finals/${encodeURIComponent(period)}`,queue=useRef<Promise<unknown>>(Promise.resolve());
 const load=useCallback(()=>airGet<FinalResult>(path).then(next=>{setData(next);setStop('');},(e:Error)=>{setData(null);setStop(e.message);}),[path]);
 useEffect(()=>{document.title='终审 · AI成果共享';void load();},[load]);
 // 一次只发一个，免得先写的后到；别人先确定了、结果换了一版时，重新读一遍
 const save=(sent_at:string,confirm:boolean):Save=>(overall,comments)=>{const run=async()=>{
   try{const next=await airSend<FinalResult>(confirm?'POST':'PUT',path+(confirm?'/confirm':'/draft'),{sent_at,overall,comments},undefined,true);if(confirm)setData(next);return '';}
   catch(e){const failed=e as Error&{status?:number};if(failed.status===409){toast(failed.message,{tone:'info',duration:6000});await load();return '';}return confirm?failed.message:'点评没有保存，请检查网络';}};
  const result=queue.current.then(run);queue.current=result;return result;};
 if(stop)return <main className="fin fin--stop"><EmptyState icon={CircleHelp} title={stop}><button type="button" className="secondary-button" onClick={()=>void load()}>刷新</button></EmptyState></main>;
 if(!data)return <main className="fin fin--stop"><WorkbenchLoading title="正在打开终审结果"/></main>;
 return <FinalPage key={data.sent_at+(data.done?.at??'')} data={data} onDraft={save(data.sent_at,false)} onConfirm={save(data.sent_at,true)}/>;
}
