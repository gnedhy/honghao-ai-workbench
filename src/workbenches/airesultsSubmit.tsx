// 「我的提报」：本期与往期提报列表、只读预览抽屉、申报表。数据与写入都走 airesultsData。
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {CalendarDays,Check,ChevronDown,ChevronRight,CircleAlert,FileText,FileUp,History,ImagePlus,Library,Lightbulb,PenLine,Plus,Puzzle as PuzzleIcon,Send,UserRound,UsersRound,X} from 'lucide-react';
import {HelpHint} from '../components/HelpHint';
import {Drawer} from '../components/Drawer';
import ImagePreview from '../chat/ImagePreview';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState,FormFooter} from '../components/WorkbenchLayout';
import {DiscardChangesDialog} from '../components/Interaction';
import './airesults.css';
import {Case,tierClass,LIB_FORMS,kindOf,SCORE_AXES,STAGE_META} from './airesultsCommon';
import {useBackStep} from '../components/backStep';
import {useAir,loadAir,isOpen,stageOf,shortTime,daysLeft,attachmentUrl,TIER_NAMES,createSubmission,updateSubmission,submitSubmission,withdrawSubmission,deleteSubmission,
 uploadAttachment,removeAttachment,type AirAttachment,type AirFields,type AirPeriod,type AirState,type AirSubmission,type PreviewSubmission} from './airesultsData';

export const FORM_KINDS:{key:string;desc:string}[]=[
 {key:'技能',desc:'在 AI 助手里说一句话或给文件，按固定步骤做出表格、单据等结果'},
 {key:'自动化／工作流',desc:'不用对话，到点、有新数据或点一下就把多个步骤自动跑完，也包括由程序替人在系统里操作'},
 {key:'应用／系统',desc:'有自己的界面，打开网页、企业微信应用或软件就能用'},
 {key:'知识库',desc:'整理好的一类资料，大家用提问或搜索找答案'},
 {key:'智能体',desc:'设定好角色的 AI 助手，可以反复追问，帮你分析判断'},
];
const errorText=(error:unknown)=>error instanceof Error?error.message:'操作没有完成，请重试';
const fmtSize=(bytes:number)=>bytes>=1048576?`${(bytes/1048576).toFixed(1)} MB`:`${Math.max(1,Math.round(bytes/1024))} KB`;
const kindNames=(state:Pick<AirState,'kinds'>,kinds:string[])=>kinds.map(kind=>state.kinds[kind]??kind);
const ownFiles=(m:Pick<AirSubmission,'attachments'>,role:'file'|'proof')=>m.attachments.filter(a=>a.role===role);
// 界面内的提示条（必填缺口、保存失败）：沿用预览抽屉里的提示样式
function Notice({children,alert}:{children:ReactNode;alert?:boolean}){
 return <div className="air-minepeek__miss" role={alert?'alert':'note'}><CircleAlert size={16} strokeWidth={1.75} aria-hidden="true"/><span>{children}</span></div>;
}

// 类型可多选；评审时定一个主类别（案例库按主类别展示）。各类说明收进标签旁的悬停图标。值是接口的类型 id
export function KindPicker({initial,labels,onChange}:{initial?:string[];labels?:Record<string,string>;onChange?:(ids:string[])=>void}){
 const [v,setV]=useState<string[]>(initial??[]);
 const toggle=(k:string)=>{const next=v.includes(k)?v.filter(y=>y!==k):[...v,k];setV(next);onChange?.(next);};
 return <fieldset className="air-field air-kinds"><legend className="air-field__label">AI成果类型<em aria-hidden="true">*</em></legend><span className="air-field__hint">可多选，评审时会定一个主类别。</span>
  <div className="air-kinds__list">{FORM_KINDS.map(k=>{const g=LIB_FORMS.find(x=>x.key===k.key)!;const I=g.icon;const on=v.includes(g.id);return <label key={g.id} className={'air-kind'+(on?' is-on':'')}><input type="checkbox" name="air-kind" value={g.id} required={v.length===0} checked={on} onChange={()=>toggle(g.id)}/><I size={16} strokeWidth={1.75} aria-hidden="true"/><span>{labels?.[g.id]??k.key}</span><span className="air-kind__help" onClick={e=>{e.preventDefault();e.stopPropagation();}}><HelpHint detail={k.desc}/></span></label>;})}</div>
 </fieldset>;
}
// 成效可多选，选项和智能表格原申报表一致；提交时用「、」连成一段
export function EffectPicker({initial,options,onChange}:{initial?:string;options:string[];onChange?:()=>void}){
 const [v,setV]=useState<string[]>((initial??'').split('、').filter(Boolean));
 const toggle=(k:string)=>{setV(v.includes(k)?v.filter(y=>y!==k):[...v,k]);onChange?.();};
 return <fieldset className="air-field air-kinds air-effects"><legend className="air-field__label">成果取得了哪些效果？<em className="is-q" aria-hidden="true">*</em></legend><span className="air-field__hint">可多选。</span>
  <div className="air-kinds__list">{options.map(k=>{const on=v.includes(k);return <label key={k} className={'air-kind'+(on?' is-on':'')}><input type="checkbox" name="air-effect" value={k} required={v.length===0} checked={on} onChange={()=>toggle(k)}/>{on&&<Check size={14} strokeWidth={1.75} aria-hidden="true"/>}<span>{k}</span></label>;})}</div>
 </fieldset>;
}
// 表单里的单选菜单：复用工作台单选菜单，外观做成输入框；隐藏的必填输入只用于浏览器校验提示
export type MenuOption=string|{value:string;label:string};
export function MenuField({name,label,options,initial,onChange}:{name?:string;label:string;options:MenuOption[];initial?:string;onChange?:(value:string)=>void}){
 const [v,setV]=useState(initial??'');
 const list=options.map(o=>typeof o==='string'?{value:o,label:o}:o);
 return <div className="air-field"><span className="air-field__label">{label}<em className={label.endsWith('？')?'is-q':undefined} aria-hidden="true">*</em></span>
  <span className="air-select-wrap"><WorkbenchOptionMenu className={'air-select'+(v?'':' is-empty')} label={label} value={v} options={list} onSelect={value=>{setV(value);onChange?.(value);}} display={list.find(o=>o.value===v)?.label??'请选择'}/><input className="air-select__check" name={name} tabIndex={-1} aria-hidden="true" required value={v} onChange={()=>{}} onInvalid={e=>{const t=e.currentTarget.parentElement?.querySelector("summary");setTimeout(()=>t?.focus());}}/></span>
 </div>;
}
/** src：图片地址（显示缩略图，点开大图）；href：其他文件的下载地址。 */
export type UpFile={name:string;size:string;src?:string;href?:string};
/** 同一份提报里能放大看的图片。 */
const picturesOf=(list:UpFile[])=>list.flatMap(f=>f.src?[{src:f.src,alt:f.name}]:[]);
const upOf=(a:AirAttachment):UpFile=>({name:a.filename,size:fmtSize(a.size),src:a.image?attachmentUrl(a.id):undefined,href:a.image?undefined:attachmentUrl(a.id,true)});

// 附件列表：图片显示缩略图，点开大图；其他文件点名称下载；可选移除按钮（表单里用）
export function FileList({list,onView,onRemove}:{list:UpFile[];onView:(f:UpFile)=>void;onRemove?:(i:number)=>void}){
 return list.length>0?<ul className="air-files">{list.map((f,i)=><li key={i} className={f.src?'has-thumb':undefined}>{f.src?<button type="button" className="air-files__thumb" aria-label={`预览 ${f.name}`} onClick={()=>onView(f)}><img src={f.src} alt=""/></button>:<FileText size={16} strokeWidth={1.75}/>}<span>{f.src?<button type="button" className="air-files__name" onClick={()=>onView(f)}>{f.name}</button>:f.href?<a className="air-files__name" style={{cursor:'pointer'}} href={f.href} download={f.name} title="下载">{f.name}</a>:<strong>{f.name}</strong>}<small className="num">{f.size}</small></span>{onRemove&&<button type="button" className="icon-button" aria-label={`移除 ${f.name}`} onClick={()=>onRemove(i)}><X size={16} strokeWidth={1.75}/></button>}</li>)}</ul>:null;
}

// 往期一项的评审结果：已公布的显示档位／推荐／未获奖，未公布的显示评审中
function PastState({m,published}:{m:AirSubmission;published:boolean}){
 if(!published)return <span className="air-status">评审中</span>;
 const tier=m.result?.tier?TIER_NAMES[m.result.tier]:'';
 const missed=<span className="air-status">{m.result?.outcome??'未获奖'}</span>;
 if(!tier&&!m.result?.recommended)return missed;
 return <span className="air-tiergroup">{tier?<span className={tierClass(tier)}>{tier}</span>:missed}{m.result?.recommended&&<span className={tierClass(tier)+' air-recmark'} title="AI小组推荐"><Lightbulb size={14} strokeWidth={1.75} aria-hidden="true"/>推荐</span>}</span>;
}

// 扫码或点提报链接进入时 landing=true：直接打开空白申报表；提交后回到「我的提报」并提示查阅案例库或再提报一项
export function SubmitPage({landing,onLanded,onCases,onOpenCase}:{landing?:boolean;onLanded?:()=>void;onCases:()=>void;onOpenCase:(c:Case)=>void}){
 const air=useAir();
 const {state,mine}=air;
 const period=state.period, open=isOpen(period);
 // 'new' 是空白申报表，其余是正在修改的提报 id
 const [editing,setEditing]=useState<string|null>(landing&&open?'new':null);
 const [formKey,setFormKey]=useState(0);
 const [done,setDone]=useState<string|null>(null);
 const [peek,setPeek]=useState<string|null>(null);
 const [allPast,setAllPast]=useState(false);
 const [openPeriods,setOpenPeriods]=useState<Set<string>>(()=>new Set(mine.past[0]?[mine.past[0].period.id]:[]));
 const togglePeriod=(p:string)=>setOpenPeriods(v=>{const n=new Set(v);n.has(p)?n.delete(p):n.add(p);return n;});
 // 只在进入时判断一次：落地页打开过申报表后告诉入口，之后回到列表不再自动弹出
 const landedOnce=useRef(false);
 useEffect(()=>{if(landedOnce.current)return;landedOnce.current=true;if(landing&&open)onLanded?.();},[landing,open,onLanded]);
 const current=mine.current;
 const everything=[...current,...mine.past.flatMap(g=>g.items)];
 const peeked=everything.find(m=>m.id===peek)??null;
 const edited=editing&&editing!=='new'?current.find(m=>m.id===editing)??null:null;
 const doneRow=current.find(m=>m.id===done&&m.status==='submitted')??null;
 const startNew=()=>{setDone(null);setPeek(null);setFormKey(k=>k+1);setEditing('new');};
 // 新表单没有提报记录时，姓名和部门取自己最近一次提报
 const latest=everything[0]??null;

 if(editing&&period&&(editing==='new'||edited))return <SubmissionForm key={editing+formKey} initial={edited} period={period} state={state}
  owner={edited??latest} onCancel={()=>setEditing(null)}
  onSaved={(m,submitted)=>{setDone(submitted?m.id:null);setEditing(null);}}
  onWithdrawn={m=>{setEditing(null);setDone(null);setPeek(m.id);}}/>;

 if(landing&&!open){
  const upcoming=!period||period.stage==='upcoming';
  return <div className="air-page air-page--narrow"><div className="air-closed">
   <span className="air-closed__icon"><CalendarDays size={20} strokeWidth={1.75}/></span>
   <h2>{upcoming?'提报还没有开放':`${period.label}提报已结束`}</h2>
   <p>{!period?'还没有可以提报的期次，开放后扫同一个二维码即可提报。'
    :upcoming?<>{period.label}将于 <span className="num">{shortTime(period.opens_at)}</span> 开放，开放后扫同一个二维码即可提报。</>
    :period.closed_tip||<>本期已于 <span className="num">{shortTime(period.closes_at)}</span> 截止。</>}</p>
   {current.length>0&&<div className="air-mine air-mine--compact">{current.map(m=><div key={m.id} className="air-mine__row"><FileText size={16} strokeWidth={1.75}/><span><strong>{m.name||'未命名成果'}</strong><small>{m.code&&<><span className="num">{m.code}</span> · </>}{m.status==='submitted'?(period?.stage==='published'?'已公布':'评审中'):'草稿未提交'}</small></span></div>)}</div>}
   <div style={{display:'flex',flexWrap:'wrap',justifyContent:'center',gap:'var(--space-2)'}}>
    <button type="button" className="secondary-button" onClick={onCases}><Library size={16} strokeWidth={1.75}/>看往期案例</button>
    <button type="button" className="secondary-button" onClick={()=>onLanded?.()}><FileText size={16} strokeWidth={1.75}/>我的提报</button>
   </div>
  </div></div>;
 }

 const groups=mine.past;
 const pastN=groups.reduce((n,g)=>n+g.items.length,0),wonN=groups.reduce((n,g)=>n+g.items.filter(x=>x.result?.tier).length,0);
 const shown=allPast?groups:groups.slice(0,6);
 const openPast=(m:AirSubmission,published:boolean)=>{const found=published?air.cases.find(c=>c.id===m.id):undefined;if(found)onOpenCase(found);else setPeek(m.id);};
 const Past=<section className="air-mine air-mine-card air-past" aria-labelledby="air-past-h"><header><h2 id="air-past-h">往期提报<small className="num">{pastN}</small></h2>{pastN>0&&<span className="air-mine-card__note">共 <span className="num">{groups.length}</span> 期 · 获奖 <span className="num">{wonN}</span> 项</span>}</header>
  {groups.length===0?<EmptyState icon={History} title="还没有往期提报" compact/>:shown.map(({period:p,items})=>{const on=openPeriods.has(p.id),published=p.stage==='published',id='air-pp-'+p.id;
   const best=items.map(x=>x.result?.tier??0).filter(Boolean).sort((a,b)=>a-b)[0];
   return <div key={p.id} className={'air-pgroup'+(on?' is-open':'')}>
   <button type="button" className="air-pgroup__head" aria-expanded={on} aria-controls={id} onClick={()=>togglePeriod(p.id)}>
    <ChevronRight className="air-pgroup__chev" size={16} strokeWidth={1.75} aria-hidden="true"/>
    <strong>{p.label}</strong><span className="air-pgroup__count"><span className="num">{items.length}</span> 项</span>
    <span className="air-mine__state">{!published?<span className="air-status">评审中</span>:best?<span className={tierClass(TIER_NAMES[best])}>{TIER_NAMES[best]}</span>:<span className="air-status">未获奖</span>}</span>
   </button>
   {on&&<div id={id} className="air-pgroup__items">{items.map(x=>{const main=x.result?.main_kind||x.kinds[0];const F=kindOf(main??'');return <button type="button" key={x.id} className={'air-mine__row'+(peek===x.id?' is-open':'')} onClick={()=>openPast(x,published)}>
    <span className="air-mine__icon"><F.icon size={16} strokeWidth={1.75} aria-hidden="true"/></span>
    <span className="air-mine__main"><strong>{x.name||'未命名成果'}</strong><small>{main?state.kinds[main]??F.key:'未选类型'}</small></span>
    <span className="air-mine__state"><PastState m={x} published={published}/></span>
    <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
   </button>;})}</div>}
  </div>;})}
  {groups.length>6&&<button type="button" className="air-mine-card__more" aria-expanded={allPast} onClick={()=>setAllPast(v=>!v)}>{allPast?'收起更早期次':<>查看更早期次（<span className="num">{groups.length-6}</span> 期）</>}<ChevronDown size={16} strokeWidth={1.75} aria-hidden="true"/></button>}
 </section>;

 const submitted=current.filter(m=>m.status==='submitted').length;
 const stage=stageOf(period), upcoming=period?.stage==='upcoming';
 const peekPeriod=peeked?(peeked.period_id===period?.id?period:groups.find(g=>g.period.id===peeked.period_id)?.period??null):null;
 return <div className="air-page air-mine-page">
  <div className="air-mine-main">
   {doneRow&&<div className="air-donebar" role="status">
    <span className="air-donebar__icon"><Check size={18} strokeWidth={1.75} aria-hidden="true"/></span>
    <div className="air-donebar__copy"><strong>已提交「{doneRow.name}」</strong><p>{doneRow.code&&<>提报编号 <span className="num">{doneRow.code}</span>，</>}截止前可在下方修改或撤回。</p></div>
    <div className="air-donebar__actions"><button type="button" className="secondary-button" onClick={onCases}><Library size={16} strokeWidth={1.75}/>查阅案例库</button>{open&&<button type="button" className="primary-button" onClick={startNew}><Plus size={16} strokeWidth={1.75}/>再提报一项</button>}</div>
    <button type="button" className="icon-button air-donebar__close" aria-label="关闭提示" onClick={()=>setDone(null)}><X size={16} strokeWidth={1.75}/></button>
   </div>}
   <section className="air-mine air-mine-card" aria-labelledby="air-mine-h"><header><h2 id="air-mine-h">本期提报<small className="num">{current.length}</small></h2>{open&&current.length>0&&<button type="button" className="primary-button" onClick={startNew}><FileUp size={16} strokeWidth={1.75}/>提报成果</button>}</header>
    {current.length===0?<EmptyState icon={FileUp} title={open?'本期还没有提报':!period||upcoming?'提报还没有开放':'本期没有提报'}>
      {open&&period?<><p>用 AI 解决过的工作问题，哪怕很小，都值得报一份。</p>
       <button type="button" className="primary-button" onClick={startNew}><FileUp size={16} strokeWidth={1.75}/>提报成果</button></>
      :!period?<p>还没有可以提报的期次，开放后会在这里显示。</p>
      :upcoming?<p>{period.label}将于 <span className="num">{shortTime(period.opens_at)}</span> 开放。</p>
      :<p>{period.closed_tip||<>本期已于 <span className="num">{shortTime(period.closes_at)}</span> 截止。</>}</p>}
     </EmptyState>
    :current.map(m=>{const ok=m.status==='submitted';const n=m.attachments.filter(a=>a.role!=='deck').length;const names=kindNames(state,m.kinds);const KI=m.kinds.length?kindOf(m.kinds[0]).icon:FileText;const scope=state.reuse_scopes[m.reuse_scope];
     return <button type="button" key={m.id} className={'air-mine__row'+(doneRow?.id===m.id?' is-new':'')+(peek===m.id?' is-open':'')} aria-haspopup="dialog" onClick={()=>setPeek(m.id)}>
     <span className="air-mine__icon" title={names.length?names.join('、'):'未选类型'}><KI size={16} strokeWidth={1.75} aria-hidden="true"/></span>
     <span className="air-mine__main"><strong>{m.name||'未命名成果'}</strong>
      <span className="air-mine__meta"><span>{names.length>1&&'另含 '+names.slice(1).join('、')+' · '}{scope&&scope+' · '}附件 <span className="num">{n}</span> 个</span></span>
      <small>{m.code&&<><span className="num">{m.code}</span> · </>}更新于 <span className="num">{shortTime(m.updated_at)}</span></small></span>
     <span className="air-mine__state">{ok&&period?.stage==='published'?<PastState m={m} published/>:<span className={ok?'air-status air-status--ok':'air-status'}>{ok?'已提交':'草稿'}</span>}{!(ok&&period?.stage==='published')&&<small>{ok?(open?'截止前可修改':'评审中'):!open?'未提交':m.missing.length?`还差 ${m.missing.length} 项必填`:'填好了，还没提交'}</small>}</span>
     <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button>;})}
   </section>
   {Past}
  </div>
  <aside className="air-mine-side" aria-label="本期信息">
   {period?<div className="air-periodcard"><div className="air-periodcard__top"><span className={upcoming?'air-status':'air-status '+STAGE_META[stage].pill}>{upcoming?'未开放':open?(stage==='即将截止'?'即将截止':'征集中'):stage}</span><strong>{period.year} 年 {period.label}</strong></div>
    <dl>{upcoming&&<div><dt>开放</dt><dd className="num">{shortTime(period.opens_at)}</dd></div>}<div><dt>截止</dt><dd className="num">{shortTime(period.closes_at)}</dd></div>{open&&<div><dt>剩余</dt><dd><span className="num">{daysLeft(period)}</span> 天</dd></div>}<div><dt>我已提交</dt><dd><span className="num">{submitted}</span> 项</dd></div></dl>
   </div>
   :<div className="air-periodcard"><div className="air-periodcard__top"><span className="air-status">未开放</span><strong>还没有期次</strong></div></div>}
   <WritingTips/>
  </aside>
  {peeked&&<MinePreview m={peeked} state={state} readOnly={!open||peeked.period_id!==period?.id} published={peekPeriod?.stage==='published'} onClose={()=>setPeek(null)} onEdit={()=>{setPeek(null);setDone(null);setEditing(peeked.id);}}
   onWithdraw={async()=>{await withdrawSubmission(peeked.id);if(done===peeked.id)setDone(null);}} onDelete={async()=>{await deleteSubmission(peeked.id);setPeek(null);if(done===peeked.id)setDone(null);}}/>}
 </div>;
}

// 提报预览：沿用案例详情的卡片写法；底部放修改／撤回（草稿为继续填写／删除）。readOnly：截止后或往期，只看不改。
// reviewer：评审人在提报管理里看别人的提报，只看不改，标题上方写编号、提报人和部门
// pictureUrl：收到核实消息的同事看别人的提报，附件只有截图，从这个地址取
type PreviewProps={m:PreviewSubmission;state:Pick<AirState,'kinds'|'reuse_scopes'>;onClose:()=>void}&({reviewer:true;pictureUrl?:(id:string)=>string}|{reviewer?:false;pictureUrl?:undefined;readOnly?:boolean;published?:boolean;onEdit:()=>void;onWithdraw:()=>Promise<void>;onDelete:()=>Promise<void>});
export function MinePreview(props:PreviewProps){
 const {m,state,onClose,pictureUrl}=props;
 const own=props.reviewer?null:props, readOnly=!own||own.readOnly;
 const [view,setView]=useState<UpFile|null>(null);
 const [ask,setAsk]=useState<'withdraw'|'delete'|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const draft=m.status==='draft';
 const none=<span className="air-muted">未填写</span>;
 const files=ownFiles(m,'file').map(upOf),proofs=ownFiles(m,'proof').map(upOf);
 const names=kindNames(state,m.kinds);
 const confirm=async()=>{setBusy(true);setError('');try{await (ask==='delete'?own?.onDelete():own?.onWithdraw());setAsk(null);}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 return <><Drawer title={m.name||'未命名成果'} label={own?`我的提报 · ${m.code??'草稿'}`:[m.code??'草稿',m.owner_name,m.owner_department].filter(Boolean).join(' · ')} onClose={onClose} className="air-drawer air-minepeek">
  <div className="air-detail air-detail--cards">
   {draft&&m.missing.length>0&&<Notice>还差 <span className="num">{m.missing.length}</span> 项必填：{m.missing.join('、')}</Notice>}
   <section className="air-pcard"><h3>成果概览<span className="air-pcard__tags"><span className={draft?'air-status':'air-status air-status--ok'}>{draft?'草稿':'已提交'}</span></span></h3>
    <dl className="air-facts3">
     <div><dt><PuzzleIcon size={14} strokeWidth={1.75} aria-hidden="true"/>成果类型</dt><dd>{names.length?names.join('、'):none}</dd></div>
     <div><dt><UsersRound size={14} strokeWidth={1.75} aria-hidden="true"/>复用范围</dt><dd>{state.reuse_scopes[m.reuse_scope]||none}</dd></div>
     <div><dt><Check size={14} strokeWidth={1.75} aria-hidden="true"/>取得效果</dt><dd>{m.effect||none}</dd></div>
    </dl>
   </section>
   <section className="air-pcard"><h3>成果解决了什么工作问题</h3><p className="air-pcard__text air-minepeek__text">{m.problem||none}</p></section>
   <section className="air-pcard"><h3>成果如何使用</h3><p className="air-pcard__text air-minepeek__text">{m.usage||none}</p></section>
   {pictureUrl?m.attachments.length>0&&<section className="air-pcard"><h3>截图</h3><FileList list={m.attachments.map(a=>({...upOf(a),src:pictureUrl(a.id)}))} onView={setView}/></section>:<>
   <section className="air-pcard"><h3>成果文件</h3>{files.length?<FileList list={files} onView={setView}/>:<p className="air-pcard__text">{none}</p>}</section>
   <section className="air-pcard"><h3>佐证材料</h3>{proofs.length?<FileList list={proofs} onView={setView}/>:<p className="air-pcard__text">{none}</p>}</section></>}
  </div>
  <div className="air-minepeek__foot">
   <span className="air-muted">{!own?(m.submitted_at&&!draft?<>提交于 <span className="num">{shortTime(m.submitted_at)}</span></>:'草稿，还没有提交'):readOnly?(draft?'已截止，草稿没有提交':own.published?'结果已公布':'评审中，不能再修改'):draft?'草稿仅自己可见':'截止前可修改或撤回'} · 更新于 <span className="num">{shortTime(m.updated_at)}</span></span>
   {!readOnly&&(draft?<button type="button" className="air-danger-text" onClick={()=>{setError('');setAsk('delete');}}>删除草稿</button>:<button type="button" className="air-danger-text" onClick={()=>{setError('');setAsk('withdraw');}}>撤回提报</button>)}
   {own&&!readOnly&&<button type="button" className="primary-button" onClick={own.onEdit}><PenLine size={16} strokeWidth={1.75}/>{draft?'继续填写':'修改'}</button>}
  </div>
 </Drawer>
 {view?.src&&<ImagePreview src={view.src} alt={view.name} images={picturesOf(pictureUrl?m.attachments.map(a=>({...upOf(a),src:pictureUrl(a.id)})):[...files,...proofs])} onClose={()=>setView(null)}/>}
 {ask&&<DiscardChangesDialog title={ask==='delete'?'删除这份草稿？':'撤回这项提报？'}
  description={ask==='delete'?'删除后不能恢复，已上传的附件会一并删除。':'撤回后变回草稿，不参加评审；截止前可以修改后重新提交，提报编号不变。'}
  cancelLabel="取消" confirmLabel={busy?'正在处理…':ask==='delete'?'删除草稿':'撤回提报'} disabled={busy} onCancel={()=>setAsk(null)} onDiscard={()=>void confirm()}>
  {error&&<Notice alert>{error}</Notice>}
 </DiscardChangesDialog>}</>;
}

export function WritingTips({compact}:{compact?:boolean}){
 return <section className={'air-tips'+(compact?' air-tips--compact':'')}><h3>写好一份提报</h3>
  <ul className="air-howto">
   <li><b>写清前后对比</b><span>用时、次数、人数，能量化就量化。</span></li>
   <li><b>写明谁在用</b><span>评审会看「{SCORE_AXES[1].name}」，写清哪些部门、多少人在用更容易得分。</span></li>
   <li><b>放运行证据</b><span>运行记录、同事反馈截图都算。</span></li>
  </ul>
 </section>;
}


export function Field({label,hint,desc,required,children}:{label:string;hint?:string;desc?:string;required?:boolean;children:ReactNode}){
 return <label className="air-field"><span className="air-field__label">{label}{required&&<em className={label.endsWith('？')?'is-q':undefined} aria-hidden="true">*</em>}</span>{desc&&<span className="air-field__hint">{desc}</span>}{children}{hint&&<span className="air-field__hint">{hint}</span>}</label>;
}

// 表单里的一个附件：att 是已保存到服务器的，file 是本次新加、保存时才上传的
type FormFile={key:string;name:string;bytes:number;image:boolean;att?:AirAttachment;file?:File;url?:string};
const savedFile=(a:AirAttachment):FormFile=>({key:a.id,name:a.filename,bytes:a.size,image:a.image,att:a});
const shownFile=(f:FormFile):UpFile=>({name:f.name,size:fmtSize(f.bytes),src:f.image?(f.url??(f.att?attachmentUrl(f.att.id):undefined)):undefined,href:!f.image&&f.att?attachmentUrl(f.att.id,true):undefined});
let fileSeq=0;

// 附件选择：点按钮或拖拽添加，按接口下发的大小、个数、类型限制先行检查
function Uploader({role,list,limits,disabled,onAdd,onRemove,onView}:{role:'file'|'proof';list:FormFile[];limits:AirState['limits'];disabled?:boolean;onAdd:(files:FormFile[])=>void;onRemove:(f:FormFile)=>void;onView:(f:UpFile)=>void}){
 const input=useRef<HTMLInputElement>(null);
 const [note,setNote]=useState('');
 const [over,setOver]=useState(false);
 const mb=Math.floor(limits.file_bytes/1000000);
 const add=(picked:File[])=>{
  const notes:string[]=[],ok:FormFile[]=[];let room=limits.files_per_role-list.length;
  for(const file of picked){
   const dot=file.name.lastIndexOf('.'),ext=dot<0?'':file.name.slice(dot).toLowerCase();
   if(!limits.extensions.includes(ext))notes.push(`「${file.name}」的类型不支持`);
   else if(file.size===0)notes.push(`「${file.name}」是空文件`);
   else if(file.size>limits.file_bytes)notes.push(`「${file.name}」超过 ${mb} MB`);
   else if(room<=0){notes.push(`最多 ${limits.files_per_role} 个，「${file.name}」没有加入`);}
   else{room--;const image=file.type.startsWith('image/');ok.push({key:`new-${++fileSeq}`,name:file.name,bytes:file.size,image,file,url:image?URL.createObjectURL(file):undefined});}
  }
  setNote(notes.length?notes.join('；')+`。支持 ${limits.extensions.join(' ')}`:'');
  if(ok.length)onAdd(ok);
 };
 return <>
  <button type="button" className="air-drop" disabled={disabled} style={over?{borderColor:'rgb(var(--c-primary))'}:undefined} onClick={()=>input.current?.click()}
   onDragOver={e=>{e.preventDefault();setOver(true);}} onDragLeave={()=>setOver(false)} onDrop={e=>{e.preventDefault();setOver(false);if(!disabled)add([...e.dataTransfer.files]);}}>
   {role==='file'?<FileUp size={18} strokeWidth={1.75} aria-hidden="true"/>:<ImagePlus size={18} strokeWidth={1.75} aria-hidden="true"/>}<span>添加文件或拖拽上传</span><small>单个不超过 <span className="num">{mb}</span> MB，最多 <span className="num">{limits.files_per_role}</span> 个</small></button>
  <input ref={input} type="file" hidden multiple tabIndex={-1} aria-hidden="true" accept={limits.extensions.join(',')} onChange={e=>{add([...(e.target.files??[])]);e.target.value='';}}/>
  {note&&<Notice alert>{note}</Notice>}
  <FileList list={list.map(shownFile)} onView={onView} onRemove={disabled?undefined:i=>{setNote('');onRemove(list[i]);}}/>
 </>;
}

// 字段与顺序照 12 月企业微信「AI成果申报表」；效果、复用范围的选项由接口下发。
// 存草稿：保存文字 → 上传新加的附件 → 删掉移除的附件；提交在此之后再调提交接口。失败时停在表单里显示原因，已完成的部分不重做。
export function SubmissionForm({initial,period,state,owner,onCancel,onSaved,onWithdrawn}:{initial:AirSubmission|null;period:AirPeriod;state:AirState;owner?:{owner_name:string;owner_department:string}|null;
 onCancel:()=>void;onSaved:(m:AirSubmission,submitted:boolean)=>void;onWithdrawn?:(m:AirSubmission)=>void}){
 const [name,setName]=useState(initial?.name??'');
 const [files,setFiles]=useState<FormFile[]>(()=>initial?ownFiles(initial,'file').map(savedFile):[]);
 const [proofs,setProofs]=useState<FormFile[]>(()=>initial?ownFiles(initial,'proof').map(savedFile):[]);
 const [view,setView]=useState<UpFile|null>(null);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState('');
 const [ask,setAsk]=useState<'cancel'|'withdraw'|null>(null);
 const [savedAt,setSavedAt]=useState(initial?.updated_at??'');
 useBackStep(true,()=>{if(!busy)leaveForm();});
 const leaveForm=()=>dirty.current?setAsk('cancel'):onCancel();
 const formRef=useRef<HTMLFormElement>(null);
 const savedId=useRef(initial?.id??null);
 const removed=useRef<AirAttachment[]>([]);
 const dirty=useRef(false);
 const urls=useRef<string[]>([]);
 useEffect(()=>()=>{urls.current.forEach(url=>URL.revokeObjectURL(url));},[]);
 const wasSubmitted=initial?.status==='submitted';
 const touch=()=>{dirty.current=true;};
 // 表单里的文本和选择不做受控，保存时从表单读出
 const collect=():AirFields=>{const fd=new FormData(formRef.current!);const t=(k:string)=>String(fd.get(k)??'').trim();
  return {name:name.trim(),kinds:fd.getAll('air-kind').map(String),problem:t('problem'),usage:t('usage'),effect:fd.getAll('air-effect').map(String).join('、'),reuse_scope:t('scope')};};
 const lists={file:[files,setFiles],proof:[proofs,setProofs]} as const;
 const onAdd=(role:'file'|'proof')=>(added:FormFile[])=>{touch();added.forEach(f=>{if(f.url)urls.current.push(f.url);});lists[role][1](v=>[...v,...added]);};
 const onRemove=(role:'file'|'proof')=>(f:FormFile)=>{touch();if(f.att)removed.current.push(f.att);lists[role][1](v=>v.filter(x=>x.key!==f.key));};

 const save=async(submit:boolean)=>{
  if(busy)return;
  setError('');
  if(submit){const miss=[!files.length&&'成果文件',!proofs.length&&'成果佐证材料'].filter(Boolean);if(miss.length){setError('还差必填项：'+miss.join('、'));return;}}
  const fields=collect();
  setBusy('正在保存…');
  try{
   let id=savedId.current;
   let latest:AirSubmission;
   if(id)latest=await updateSubmission(id,fields);else{latest=await createSubmission(fields);id=savedId.current=latest.id;}
   const drop=async(a:AirAttachment)=>{latest=await removeAttachment(id!,a.id);removed.current=removed.current.filter(x=>x.id!==a.id);};
   // 已提交的提报每类至少留一个：全部换掉时先留一个旧的，等新的传完再删
   const held:AirAttachment[]=[];
   for(const role of ['file','proof'] as const){
    const gone=removed.current.filter(a=>a.role===role);
    const hold=wasSubmitted&&gone.length>0&&!lists[role][0].some(f=>f.att);
    if(hold)held.push(gone[0]);
    for(const a of hold?gone.slice(1):gone)await drop(a);
   }
   const pending=(['file','proof'] as const).flatMap(role=>lists[role][0].filter(f=>f.file).map(f=>({role,f})));
   for(let i=0;i<pending.length;i++){
    const {role,f}=pending[i];
    setBusy(`正在上传 ${i+1}/${pending.length}`);
    const att=await uploadAttachment(id,role,f.file!);
    lists[role][1](v=>v.map(x=>x.key===f.key?{...x,att,file:undefined}:x));
   }
   for(const a of held)await drop(a);
   if(pending.length){setBusy('正在保存…');await loadAir();}
   setSavedAt(new Date().toISOString());
   if(submit){setBusy('正在提交…');latest=await submitSubmission(id);}
   dirty.current=false;
   onSaved(latest,submit);
  }catch(e){setError(errorText(e));void loadAir();}
  finally{setBusy('');}
 };
 const withdraw=async()=>{
  if(!initial)return;
  setBusy('正在撤回…');setError('');
  try{const m=await withdrawSubmission(initial.id);setAsk(null);onWithdrawn?.(m);}
  catch(e){setAsk(null);setError(errorText(e));}
  finally{setBusy('');}
 };
 const who=owner?.owner_name?owner:null;
 const scopes=Object.entries(state.reuse_scopes).map(([value,label])=>({value,label}));
 return <div className="air-page air-page--narrow air-form-page">
  <div className="air-form-head"><div><h2>{initial?(wasSubmitted?'修改提报':'继续填写'):'AI成果申报表'}</h2><p>{period.year} 年 {period.label} · 截止 <span className="num">{shortTime(period.closes_at)}</span></p></div></div>
  <form ref={formRef} className="air-form" aria-busy={Boolean(busy)} onInput={touch} onSubmit={e=>{e.preventDefault();void save(true);}}>
   <fieldset>
    <p className="air-form__intro">请结合实际工作，填写已形成的 AI 成果。每项成果填写一份；涉及复用的成果，请使用人员或部门代表确认实际使用情况。</p>
    <section className="air-form__group" aria-labelledby="air-g1"><h3 id="air-g1">基本信息</h3>
    <div className="air-whoami"><span className="avatar" aria-hidden="true">{who?who.owner_name[0]:<UserRound size={16} strokeWidth={1.75}/>}</span><span className="air-whoami__copy"><span><small>提报人</small><strong>{who?who.owner_name:'提交时自动带出'}</strong></span><span><small>所属部门</small><strong>{who?who.owner_department||'未分配部门':'提交时自动带出'}</strong></span></span><span className="air-whoami__src">企业微信自动获取</span></div>
    <Field label="成果名称" required><input value={name} onChange={e=>setName(e.target.value)} placeholder="例如：BOM 变更自动推送" maxLength={40} required/></Field>
    <KindPicker initial={initial?.kinds} labels={state.kinds} onChange={touch}/>
    </section>
    <section className="air-form__group" aria-labelledby="air-g2"><h3 id="air-g2">成果说明</h3>
    <Field label="成果解决了什么工作问题" required desc="原来怎么做、现在怎么做，最好用数字对比。">
     <textarea name="problem" rows={4} required maxLength={5000} defaultValue={initial?.problem} placeholder="例：原来一周做 10 次、每次 30 分钟，现在每次 5 分钟，一周省 250 分钟。"/>
    </Field>
    <Field label="成果如何使用？" required desc="从哪进入、准备什么、怎么操作、产出什么。"><textarea name="usage" rows={4} required maxLength={5000} defaultValue={initial?.usage} placeholder="也可以直接贴 WorkBuddy 对话记录链接。"/></Field>
    </section>
    <section className="air-form__group" aria-labelledby="air-g3"><h3 id="air-g3">效果与范围</h3>
    <EffectPicker options={state.effects} initial={initial?.effect||undefined} onChange={touch}/>
    <div className="air-form__row"><MenuField name="scope" label="成果目前的复用范围是什么？" options={scopes} initial={initial?.reuse_scope||undefined} onChange={touch}/></div>
    </section>
    <section className="air-form__group" aria-labelledby="air-g4"><h3 id="air-g4">附件</h3>
    <div className="air-field"><span className="air-field__label">请提供成果文件<em aria-hidden="true">*</em></span><span className="air-field__hint">可上传 Skill 文件包、应用安装包等成果文件</span><Uploader role="file" list={files} limits={state.limits} disabled={Boolean(busy)} onAdd={onAdd('file')} onRemove={onRemove('file')} onView={setView}/></div>
    <div className="air-field"><span className="air-field__label">请提供成果佐证材料<em aria-hidden="true">*</em></span><span className="air-field__hint">请提供成果使用操作截图、使用记录和使用人员反馈；测试输入数据文件</span><Uploader role="proof" list={proofs} limits={state.limits} disabled={Boolean(busy)} onAdd={onAdd('proof')} onRemove={onRemove('proof')} onView={setView}/></div>
    </section>
    {error&&<Notice alert>{error}</Notice>}
   </fieldset>
   {view?.src&&<ImagePreview src={view.src} alt={view.name} images={picturesOf([...files,...proofs].map(shownFile))} onClose={()=>setView(null)}/>}
   <FormFooter className="air-form-footer" status={<span className="air-muted air-savestate" role="status">{busy?busy:savedAt?<><span className="air-savestate__long">上次保存于 </span><span className="air-savestate__short">已保存 </span><span className="num">{shortTime(savedAt)}</span></>:'还没有保存'}</span>}>
    {wasSubmitted&&onWithdrawn&&<button type="button" className="air-danger-text" disabled={Boolean(busy)} onClick={()=>setAsk('withdraw')}>撤回提报</button>}
    <button type="button" className="air-quiet-text" data-air-back disabled={Boolean(busy)} onClick={leaveForm}>取消</button>
    {!wasSubmitted&&<button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={()=>void save(false)}>存草稿</button>}
    <button type="submit" className="primary-button" disabled={Boolean(busy)}><Send size={16} strokeWidth={1.75}/>{wasSubmitted?'保存修改':'提交'}</button>
   </FormFooter>
  </form>
  {ask==='cancel'&&<DiscardChangesDialog onCancel={()=>setAsk(null)} onDiscard={onCancel}/>}
  {ask==='withdraw'&&<DiscardChangesDialog title="撤回这项提报？" description="撤回后变回草稿，不参加评审；这里还没保存的修改不会保留。截止前可以修改后重新提交，提报编号不变。"
   cancelLabel="取消" confirmLabel={busy?'正在撤回…':'撤回提报'} disabled={Boolean(busy)} onCancel={()=>setAsk(null)} onDiscard={()=>void withdraw()}/>}
 </div>;
}

/** 预览遗留的假数据已清空；仅为不打断 airesultsManage 的旧引用而保留，提报管理应改用 fetchPeriodSubmissions。 */
export const submissions:string[][]=[];
