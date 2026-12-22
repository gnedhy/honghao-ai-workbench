// 提报管理：期次列表、本期分析、待跟进催报、评审结果分析、提报二维码、期次设置。数据全部来自 airesultsData。
import {useCallback,useEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {CalendarCheck,CalendarDays,Check,ChevronDown,ChevronLeft,ChevronRight,ChevronUp,CircleAlert,Clock,Download,MoreHorizontal,FileUp,Inbox,PenLine,Plus,Presentation,QrCode,Search,Send,Settings,X,type LucideIcon} from 'lucide-react';
import {SegmentedControl} from '../components/SegmentedControl';
import {Drawer} from '../components/Drawer';
import {useSheetMode} from '../components/sheet';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {LedgerPagination} from '../components/LedgerPagination';
import {EmptyState,FormFooter,WorkbenchLoading} from '../components/WorkbenchLayout';
import {Switch} from '../components/Switch';
import {DiscardChangesDialog} from '../components/Interaction';
import {toast} from '../components/Toaster';
import './airesults.css';
import {airGet,airWrite,createPeriod,exportUrl,loadAir,publishPeriod,setShare,shortTime,startReview,updatePeriod,uploadAttachment,useAir,TIER_NAMES,
 type AirPeriod,type AirStage,type AirSubmission} from './airesultsData';
import {casesOf,tierClass,Tier,LIB_FORMS,kindOf,mainForm,type Case} from './airesultsCommon';
import {Field,MinePreview} from './airesultsSubmit';
import {TrendChart,Panel} from './airesultsOverview';

const errText=(error:unknown)=>error instanceof Error?error.message:'操作没有完成，请重试';
function Notice({children}:{children:ReactNode}){
 return <div className="air-minepeek__miss" role="alert"><CircleAlert size={16} strokeWidth={1.75} aria-hidden="true"/><span>{children}</span></div>;
}
/** 读一个只读接口；path 或 dep 变了重新读，重读期间保留上一次的结果。 */
function useLoad<T>(path:string|null,dep?:unknown){
 const [state,setState]=useState<{path:string|null;data:T|null;error:string}>({path:null,data:null,error:''});
 useEffect(()=>{if(!path)return;const ctl=new AbortController();
  airGet<T>(path,ctl.signal).then(data=>setState({path,data,error:''}),e=>{if(!ctl.signal.aborted)setState(s=>({path,data:s.path===path?s.data:null,error:errText(e)}));});
  return()=>ctl.abort();},[path,dep]);
 const fresh=state.path===path;
 return {data:fresh?state.data:null,error:fresh?state.error:'',loading:!fresh,set:(data:T)=>setState({path,data,error:''})};
}

/* ---------- 时间：接口用带时区的时刻，界面按东八区填写 ---------- */
export const pad2=(n:number)=>String(n).padStart(2,'0');
/** 时刻 → 东八区的 `2026-12-20T23:59`。 */
export const toLocal=(instant:string|number)=>new Date(new Date(instant).getTime()+8*3600000).toISOString().slice(0,16);
/** 东八区的 `2026-12-20T23:59` → 带时区的时刻文本。 */
export const toInstant=(local:string)=>`${local}:00+08:00`;
export const nowLocal=()=>toLocal(Date.now());
export const pName=(id:string)=>{const [y,m]=id.split('-');return `${y} 年 ${+m} 月期`;};
export const mmdd=(t:string)=>t.slice(5,10)+' '+t.slice(11,16);
export const nextId=(id:string)=>{const [y,m]=id.split('-').map(Number);return m===12?`${y+1}-01`:`${y}-${String(m+1).padStart(2,'0')}`;};
export const countBy=(f:(c:Case)=>string[],list:Case[]=casesOf())=>{const m=new Map<string,number>();list.forEach(c=>f(c).forEach(k=>m.set(k,(m.get(k)??0)+1)));return [...m].sort((a,b)=>b[1]-a[1]);};

export const P_STAGES=['未开放','征集中','已截止','评审中','已发布'] as const;
export type PStage=typeof P_STAGES[number];
const STAGE_IDS:AirStage[]=['upcoming','collecting','closed','reviewing','published'];
const stageName=(stage:AirStage):PStage=>P_STAGES[STAGE_IDS.indexOf(stage)];

/* ---------- 接口形状（本页专用） ---------- */
type ManageRow=AirSubmission;
type FollowEntry={id:string;code:string|null;name:string;status:'draft'|'submitted';reasons:string[]};
export type FollowOwner={owner_user_id:string|null;owner_name:string;department:string;owner_wecom_userid:string|null;reminded_at:string|null;message:string;items:FollowEntry[]};
export type Followups={can_remind:boolean;reasons:string[];total:number;owners:FollowOwner[]};
type RemindResult=Followups&{sent:string[];skipped:{owner_user_id:string;owner_name:string;reason:string}[]};
type CoverDept={id:string;name:string;submitted:number;draft:number;status:'submitted'|'draft'|'none'};
type Coverage={totals:{departments:number;submitted:number;draft:number;none:number};centers:{id:string;name:string;total:number;submitted:number;departments:CoverDept[]}[];
 missing:string[];unmatched:number;kinds:{kind:string;label:string;count:number}[]};
/** 待跟进里的一条：提报人 + 其中一项提报。 */
export type FollowItem={owner:FollowOwner;item:FollowEntry};
const ownerKey=(o:FollowOwner)=>o.owner_user_id??'name:'+o.owner_name;
const scoreOf=(row:ManageRow)=>{const v=row.result?.score;return typeof v==='number'?v:null;};

// 图标、横条、数量、占比四列，一行一类
function Bars({rows,total,fill,rate}:{rows:{key:string;label:string;icon?:LucideIcon;n:number;bar?:number;value?:ReactNode;rate?:ReactNode}[];total:number;fill?:boolean;rate?:boolean}){
 return <div className={'air-formscore'+(fill?' air-formscore--fill':'')}>{rows.map(r=>{const I=r.icon;return <div key={r.key} className={r.n?undefined:'is-zero'}>
  <span className="air-formscore__name">{I&&<I size={14} strokeWidth={1.75} aria-hidden="true"/>}{r.label}</span>
  <span className="air-formscore__bar"><i style={{width:`${r.bar??(total?r.n/total*100:0)}%`}}/></span><b className="num">{r.value??r.n}</b>
  <span className="air-formscore__rate">{r.rate??(rate===false?null:<>占 <span className="num">{total?Math.round(r.n/total*100):0}%</span></>)}</span></div>;})}</div>;
}

/* ---------- 本期提报分析（未发布的期次） ---------- */
export function CurrentAnalysis({period,items,onFocus}:{period:AirPeriod;items:ManageRow[];onFocus:(id:string)=>void}){
 const air=useAir();
 const cover=useLoad<Coverage>(`/periods/${period.id}/coverage`,items);
 const follow=useLoad<Followups>(`/periods/${period.id}/followups`,items);
 const [drawer,setDrawer]=useState(false);
 const [closed,setClosed]=useState<Set<string>|null>(null);
 const sub=items.filter(r=>r.status==='submitted');
 const isCurrent=air.overview.period?.id===period.id, daily=isCurrent?air.overview.current.daily:[];
 const prev=isCurrent?air.overview.previous:null;
 // 提报期总天数（东八区的自然日）
 const span=Math.round((Date.parse(toLocal(period.closes_at).slice(0,10))-Date.parse(toLocal(period.opens_at).slice(0,10)))/86400000)+1;
 const c=cover.data, f=follow.data;
 const flat:FollowItem[]=(f?.owners??[]).flatMap(owner=>owner.items.map(item=>({owner,item})));
 // 中心多的时候默认收起，只看覆盖数
 const shut=closed??new Set(c&&c.centers.length>6?c.centers.map(x=>x.id):[]);
 const toggle=(id:string)=>{const n=new Set(shut);n.has(id)?n.delete(id):n.add(id);setClosed(n);};
 const scopes=Object.entries(air.state.reuse_scopes).map(([key,label])=>({key,label,n:sub.filter(r=>r.reuse_scope===key).length}));
 const kinds=[...(c?.kinds??[])].sort((a,b)=>b.count-a.count).map(k=>({key:k.kind,label:k.label,icon:kindOf(k.kind).icon,n:k.count}));
 const kindTotal=kinds.reduce((s,k)=>s+k.n,0);
 return <>
  <header className="air-sec air-sec--gap"><h2>本期提报分析</h2><span>{pName(period.id)}{daily.length>0&&<> · 第 <span className="num">{daily.length}</span> 天</>} · 已提交 <span className="num">{sub.length}</span> 项</span></header>
  <div className="air-dash__row air-dash__row--2 air-mgr">
   {daily.length>0&&<Panel title="提报进度" meta={<span>截止 <span className="num">{shortTime(period.closes_at,false)}</span></span>}>
    <TrendChart key={period.id} cur={daily} curLabel={period.label} prev={prev?prev.daily:undefined} prevLabel={prev?prev.period.label+'同期':undefined} days={span}/>
   </Panel>}
   <Panel title="部门覆盖" meta={<span>按中心</span>}>
    {cover.error?<Notice>{cover.error}</Notice>:!c?<p className="air-muted">正在读取…</p>:c.totals.departments===0?<p className="air-muted">通讯录还没有同步部门，暂时看不了覆盖情况。</p>:
    <div className="air-deptcov" style={{gridTemplateRows:'none'}}>
     <div className="air-deptcov__sum"><strong><span className="num">{c.totals.submitted}</span><small> / <span className="num">{c.totals.departments}</span> 个部门已提交</small></strong>
      <div className="air-deptcov__seg" role="img" aria-label={`已提交 ${c.totals.submitted} 个部门，只有草稿 ${c.totals.draft} 个，未提报 ${c.totals.none} 个`}>{c.totals.submitted>0&&<i className="is-on" style={{flexGrow:c.totals.submitted}}/>}{c.totals.draft>0&&<i className="is-draft" style={{flexGrow:c.totals.draft}}/>}{c.totals.none>0&&<i style={{flexGrow:c.totals.none}}/>}</div>
      <p className="air-mgr__legend"><span><i className="is-on"/>已提交 <b className="num">{c.totals.submitted}</b></span><span><i className="is-draft"/>只有草稿 <b className="num">{c.totals.draft}</b></span><span><i/>未提报 <b className="num">{c.totals.none}</b></span></p>
     </div>
     {c.centers.map(ct=>{const open=!shut.has(ct.id),draft=ct.departments.filter(d=>d.status==='draft').length;const single=ct.departments.length===1&&ct.departments[0].id===ct.id;return <div key={ct.id} className={'air-deptcov__center'+(single?' is-single':'')}>
      <button type="button" className="air-deptcov__name" style={CENTER_BUTTON} aria-expanded={open} title={open?'收起':'展开'} onClick={()=>toggle(ct.id)}>
       <span style={CENTER_LABEL}>{open?<ChevronDown size={14} strokeWidth={1.75} aria-hidden="true"/>:<ChevronRight size={14} strokeWidth={1.75} aria-hidden="true"/>}{ct.name}</span><small className="num">{ct.submitted}/{ct.total}</small></button>
      {/* 通讯录里没有下级部门的中心（如宏昊生物）只有它自己：不再重复列一个同名标签，直接写状态 */}
      {single?<span className={'air-deptcov__single'+(ct.departments[0].status==='submitted'?' is-on':'')}>{ct.departments[0].status==='submitted'?<>已提交 <span className="num">{ct.departments[0].submitted}</span> 项</>:ct.departments[0].status==='draft'?'只有草稿':'未提报'}</span>
       :open?<span className="air-deptcov__depts">{ct.departments.map(d=><span key={d.id} className={'air-deptcov__dept'+(d.status==='submitted'?' is-on':d.status==='draft'?' is-draft':'')}
        title={d.status==='submitted'?`${d.name}：已提交 ${d.submitted} 项`:d.status==='draft'?`${d.name}：只有草稿`:`${d.name}：未提报`}>{d.name}{d.status==='submitted'?<b className="num">{d.submitted}</b>:d.status==='draft'?<small>草稿</small>:null}</span>)}</span>
       :<span className="air-muted">已提交 <span className="num">{ct.submitted}</span> · 只有草稿 <span className="num">{draft}</span> · 未提报 <span className="num">{ct.total-ct.submitted-draft}</span></span>}
     </div>;})}
     {c.unmatched>0&&<p className="air-mgr__note">另有 <span className="num">{c.unmatched}</span> 项提报的部门对不上通讯录，没有计入。</p>}
    </div>}
   </Panel>
   <Panel title="类型分布" meta={<span>按第一类型 · <span className="num">{kindTotal}</span> 项</span>}>
    {cover.error?<Notice>{cover.error}</Notice>:!c?<p className="air-muted">正在读取…</p>:<Bars rows={kinds} total={kindTotal} fill/>}
   </Panel>
   <Panel title="待跟进" meta={<span><span className="num">{f?.total??0}</span> 条</span>}>
    {follow.error?<Notice>{follow.error}</Notice>:!f?<p className="air-muted">正在读取…</p>:flat.length===0?<p className="air-muted">本期提报材料齐全。</p>:<><ul className="air-follow">{flat.slice(0,3).map(({owner,item})=><li key={item.id}><button type="button" onClick={()=>onFocus(item.id)}>
     <span className="air-follow__main"><strong>{item.name||'未命名'}</strong><small>{owner.department} · {owner.owner_name}{item.code&&<> · <span className="num">{item.code}</span></>}</small></span>
     <span className="air-follow__why">{item.reasons.map(x=><span key={x} className={'air-status'+(x===f.reasons[0]?'':' air-status--warn')}>{x}</span>)}</span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button></li>)}</ul>
     <button type="button" className="air-mine-card__more air-follow__more" aria-haspopup="dialog" onClick={()=>setDrawer(true)}>{flat.length>3?<>查看全部 <span className="num">{flat.length}</span> 条</>:'按提报人提醒'}<ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button></>}
   </Panel>
  </div>
  {drawer&&f&&<FollowDrawer period={period} data={f} onData={follow.set} onClose={()=>setDrawer(false)} onFocus={id=>{setDrawer(false);onFocus(id);}}/>}
 </>;
}
const CENTER_BUTTON:CSSProperties={border:0,background:'none',color:'inherit',padding:0,cursor:'pointer',textAlign:'left',width:'100%'};
const CENTER_LABEL:CSSProperties={display:'inline-flex',alignItems:'center',gap:'var(--space-1)',minWidth:0};

// 待跟进侧栏：按提报人分组，每人一条企业微信提醒（预填，可改），可单发或全部发
export function FollowDrawer({period,data,onData,onClose,onFocus}:{period:AirPeriod;data:Followups;onData:(d:Followups)=>void;onClose:()=>void;onFocus:(id:string)=>void}){
 const people=data.owners;
 const [msgs,setMsgs]=useState<Record<string,string>>({});
 const [editing,setEditing]=useState<string|null>(null);
 const [busy,setBusy]=useState<string[]>([]);
 const [failed,setFailed]=useState<Record<string,string>>({});
 const [again,setAgain]=useState<string[]>([]);
 const [error,setError]=useState('');
 const blocked=(p:FollowOwner)=>!p.owner_user_id?'提报人没有系统账号，发不了企业微信':!p.owner_wecom_userid?'账号没有绑定企业微信成员':'';
 const pending=(p:FollowOwner)=>!p.reminded_at||again.includes(ownerKey(p));
 const left=people.filter(p=>!blocked(p)&&!p.reminded_at);
 const send=async(list:FollowOwner[])=>{
  if(!list.length||busy.length)return;
  setBusy(list.map(ownerKey));setError('');setEditing(null);
  try{
   const res=await airWrite<RemindResult>('POST',`/periods/${period.id}/followups/remind`,{items:list.map(p=>({owner_user_id:p.owner_user_id,message:(msgs[ownerKey(p)]??p.message).trim()}))});
   onData(res);setAgain(v=>v.filter(k=>!res.sent.includes(k)));
   setFailed(v=>{const n={...v};res.sent.forEach(id=>{delete n[id];});res.skipped.forEach(s=>{n[s.owner_user_id]=s.reason;});return n;});
  }catch(e){setError(errText(e));}
  finally{setBusy([]);}
 };
 return <Drawer title="待跟进" label={`${data.total} 条 · ${people.length} 位提报人`} onClose={onClose} className="air-drawer air-followdrawer">
  <div className="air-followdrawer__body">
   {!data.can_remind&&<Notice>{period.stage==='collecting'?'企业微信还没有配置，暂时不能发提醒。':'本期不在征集中，不能再发提醒。'}</Notice>}
   {error&&<Notice>{error}</Notice>}
   <div className="air-followdrawer__bar"><span className="air-muted">按提报人合并，通过企业微信给本人发一条提醒</span>
    <button type="button" className="primary-button" disabled={!data.can_remind||!left.length||busy.length>0} onClick={()=>void send(left)}><Send size={16} strokeWidth={1.75}/>{busy.length>1?'正在发送…':left.length?<>全部提醒 <span className="num">{left.length}</span> 人</>:people.some(p=>!p.reminded_at)?'没有可提醒的人':'已全部提醒'}</button></div>
   {people.map(p=>{const key=ownerKey(p),todo=pending(p),why=blocked(p),sending=busy.includes(key),text=msgs[key]??p.message;return <section key={key} className={'air-pcard air-followp'+(todo?'':' is-sent')}>
    <header className="air-followp__head"><span className="avatar" aria-hidden="true">{p.owner_name[0]}</span><span className="air-followp__who"><strong>{p.owner_name}</strong><small>{p.department} · <span className="num">{p.items.length}</span> 项待补充</small></span>
     {!todo?<><span className="air-status air-status--ok">已提醒 <span className="num">{shortTime(p.reminded_at)}</span></span>
       {data.can_remind&&!why&&<button type="button" className="secondary-button air-small" onClick={()=>setAgain(v=>[...v,key])}>再次提醒</button>}</>
      :<button type="button" className="secondary-button air-small" disabled={!data.can_remind||!!why||busy.length>0} title={why||undefined} onClick={()=>void send([p])}><Send size={14} strokeWidth={1.75}/>{sending?'正在发送…':'发企业微信'}</button>}</header>
    {(why||failed[key])&&<p className="air-field__hint"><span className="air-status air-status--warn">{failed[key]?'没有发出':'发不了'}</span> {failed[key]||why}</p>}
    <ul className="air-follow">{p.items.map(item=><li key={item.id}><button type="button" title="定位到提报" onClick={()=>onFocus(item.id)}>
     <span className="air-follow__main"><strong>{item.name||'未命名'}</strong><small>{item.code?<span className="num">{item.code}</span>:'草稿'} · 定位到提报</small></span>
     <span className="air-follow__why">{item.reasons.map(x=><span key={x} className={'air-status'+(x===data.reasons[0]?'':' air-status--warn')}>{x}</span>)}</span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button></li>)}</ul>
    {todo&&!why&&(editing===key
     ?<textarea className="air-followp__msg" rows={5} maxLength={512} value={text} onChange={e=>setMsgs(v=>({...v,[key]:e.target.value}))} onBlur={()=>setEditing(null)} autoFocus aria-label={`给${p.owner_name}的提醒内容`}/>
     :<button type="button" className="air-followp__preview" style={{whiteSpace:'pre-wrap',textAlign:'left'}} disabled={!data.can_remind} onClick={()=>setEditing(key)} title="点击修改提醒内容"><span>{text}</span><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/></button>)}
   </section>;})}
  </div>
 </Drawer>;
}

/* ---------- 评审结果分析（已发布的期次） ---------- */
export function ResultAnalysis({period}:{period:AirPeriod}){
 useAir();
 const rows=casesOf(period.id), won=rows.filter(c=>c.tier), total=rows.length;
 const scored=rows.filter((c):c is Case&{score:number}=>typeof c.score==='number');
 // 得分分布：5 分一档，按档位堆叠
 const lo0=scored.length?Math.floor(Math.min(...scored.map(c=>c.score))/5)*5:0, hi0=scored.length?Math.floor(Math.max(...scored.map(c=>c.score))/5)*5:0;
 const bins=Array.from({length:(hi0-lo0)/5+1},(_,i)=>lo0+i*5).map(lo=>{const g=scored.filter(c=>c.score>=lo&&c.score<lo+5);return {lo,t:[1,2,3].map(t=>g.filter(c=>c.tier===t).length),no:g.filter(c=>!c.tier).length,n:g.length};});
 const top=Math.max(1,...bins.map(b=>b.n));
 const sorted=scored.map(c=>c.score).sort((a,b)=>a-b),mid=sorted.length>>1,median=sorted.length?(sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2):0;
 // 评分维度：成果里记的「实际成效 31/35」逐项取平均
 const dims=(()=>{const m=new Map<string,{sum:number;max:number;n:number}>();rows.forEach(c=>c.rubric.forEach(r=>{const x=r.match(/^(.*?)\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+)$/);if(x){const v=m.get(x[1])??{sum:0,max:+x[3],n:0};v.sum+=+x[2];v.n++;m.set(x[1],v);}}));
  return [...m].map(([k,v])=>({k,avg:v.sum/v.n,max:v.max,pct:v.max?v.sum/v.n/v.max:0}));})();
 const low=dims.length?[...dims].sort((a,b)=>a.pct-b.pct)[0].k:'';
 const depts=countBy(c=>[c.dept],rows).slice(0,6).map(([d,n])=>({d,n,w:won.filter(c=>c.dept===d).length}));const dmax=Math.max(1,...depts.map(x=>x.n));
 const forms=LIB_FORMS.map(f=>{const g=rows.filter(c=>mainForm(c).key===f.key),s=g.filter(c=>typeof c.score==='number');return {f,n:g.length,avg:s.length?s.reduce((a,c)=>a+(c.score??0),0)/s.length:null,w:g.filter(c=>c.tier).length};}).filter(x=>x.n).sort((a,b)=>(b.avg??b.n)-(a.avg??a.n));
 const hasAvg=forms.some(x=>x.avg!==null);
 const tiers=[1,2,3].map(t=>({key:String(t),label:TIER_NAMES[t],n:rows.filter(c=>c.tier===t).length})).filter((x,i)=>x.n||i>0).concat({key:'0',label:'未获奖',n:total-won.length});
 const scopes=countBy(c=>[c.declared||'未填'],rows).map(([label,n])=>({key:label,label,n}));
 const tierCls=['is-er is-yi','is-er','is-san'], hasFirst=bins.some(b=>b.t[0]>0);
 if(!total)return <><header className="air-sec air-sec--gap"><h2>评审结果分析</h2><span>{pName(period.id)}</span></header><EmptyState icon={Inbox} title="这一期还没有评审结果" compact/></>;
 return <>
  <header className="air-sec air-sec--gap"><h2>评审结果分析</h2><span>{pName(period.id)} · <span className="num">{total}</span> 项成果 · 获奖 <span className="num">{won.length}</span> 项</span></header>
  <div className="air-dash__row air-dash__row--2 air-mgr">
   {scored.length>0&&<Panel title="得分分布" meta={<span>中位数 <span className="num">{median}</span> 分</span>}>
    <div className="air-histo" style={{gridTemplateColumns:`repeat(${bins.length}, minmax(0, 1fr))`}} role="img" aria-label={`总分分布，中位数 ${median} 分`}>
     {bins.map(b=><div key={b.lo} className="air-histo__col" title={`${b.lo}–${b.lo+4} 分：${b.n} 项`+b.t.map((n,i)=>n?`，${TIER_NAMES[i+1]} ${n}`:'').join('')}>
      <span className="air-histo__plot"><span className="air-histo__n num">{b.n||''}</span>
      <span className="air-histo__stack" style={{height:`${b.n/top*100}%`}}>{b.t.map((n,i)=>n>0&&<i key={i} className={tierCls[i]} style={{flexGrow:n}}/>)}{b.no>0&&<i className="is-no" style={{flexGrow:b.no}}/>}</span></span>
      <span className="air-histo__x num">{b.lo}</span>
     </div>)}
    </div>
    <p className="air-mgr__legend">{hasFirst&&<span><i className="is-er is-yi"/>一档</span>}<span><i className="is-er"/>二档</span><span><i className="is-san"/>三档</span><span><i/>未获奖</span><span className="air-mgr__note">档位由评审综合评定，不只看总分</span></p>
   </Panel>}
   {dims.length>0&&<Panel title="评分维度平均得分率" meta={<span>满分 <span className="num">{dims.reduce((s,d)=>s+d.max,0)}</span></span>}>
    <div className="air-dims">{dims.map(d=><div key={d.k} className={d.k===low?'is-low':undefined} title={`平均 ${d.avg.toFixed(1)} / ${d.max} 分`}><span>{d.k}<small className="num">满分 {d.max}</small></span><div className="air-bar"><i style={{width:`${d.pct*100}%`}}/></div><span className="num">{Math.round(d.pct*100)}%</span></div>)}</div>
   </Panel>}
   <Panel title="档位分布" meta={<span>推荐 <span className="num">{rows.filter(c=>c.rec).length}</span> 项</span>}><Bars rows={tiers} total={total} fill/></Panel>
   <Panel title="部门：成果与获奖" meta={<span className="air-mgr__legend air-mgr__legend--inline"><span><i className="is-sub"/>成果</span><span><i className="is-er"/>获奖</span></span>}>
    <div className="air-pair">{depts.map(x=><div key={x.d} title={`${x.d}：成果 ${x.n} 项，获奖 ${x.w} 项`}><span>{x.d}</span>
     <span className="air-pair__bar"><i className="is-sub" style={{width:`${x.n/dmax*100}%`}}/><i className="is-won" style={{width:`${x.w/dmax*100}%`}}/></span>
     <span className="num">{x.w}/{x.n}</span></div>)}</div>
   </Panel>
   <Panel title={hasAvg?'类型：平均分与获奖率':'类型：数量与获奖率'} meta={<span>按主类型</span>}>
    <Bars total={total} rows={forms.map(({f,n,avg,w})=>({key:f.key,label:f.key,icon:f.icon,n,bar:avg??undefined,value:avg!==null?avg.toFixed(0):n,rate:<>获奖 <span className="num">{w}/{n}</span></>}))}/>
    <p className="air-mgr__note">{hasAvg?'平均分满分 100；':''}获奖率 = 获奖项数 / 成果项数</p>
   </Panel>
   <Panel title="复用范围" meta={<span>按申报</span>}><Bars rows={scopes} total={total} fill/></Panel>
  </div>
 </>;
}

/* ---------- 提报管理 ---------- */
const PAGE=10;
export function ManagePage({onOpenCase}:{onOpenCase:(c:Case)=>void}){
 const phone=useSheetMode();
 const air=useAir(), periods=air.periods, level=air.level;
 const [picked,setPicked]=useState<string|null>(null);
 const [status,setStatus]=useState('全部');
 const [query,setQuery]=useState('');
 const [focus,setFocus]=useState<{id:string;n:number}|null>(null);
 const [page,setPage]=useState(1);
 const [peek,setPeek]=useState<string|null>(null);
 const [qr,setQr]=useState(false);
 const [settings,setSettings]=useState(false);
 const [creating,setCreating]=useState(false);
 const [error,setError]=useState('');
 const period=periods.find(p=>p.id===picked)??periods.find(p=>p.id===air.state.period?.id)??periods[0]??null;
 const list=useLoad<{period:AirPeriod;items:ManageRow[]}>(period?`/periods/${period.id}/submissions`:null,periods);
 const published=period?.stage==='published';
 const all=useMemo(()=>(list.data?.items??[]).filter(r=>!published||r.status==='submitted'),[list.data,published]);
 const sub=all.filter(r=>r.status==='submitted'), wonN=sub.filter(r=>r.result?.tier).length;
 const statusOpts=published?['全部','获奖','未获奖'] as const:['全部','已提交','草稿'] as const;
 const key=query.trim().toLowerCase();
 const rows=all.filter(r=>(status==='全部'||(published?(status==='获奖')===Boolean(r.result?.tier):(status==='已提交')===(r.status==='submitted')))
  &&(!key||[r.name,r.owner_name,r.owner_department,r.code??''].some(t=>t.toLowerCase().includes(key))));
 const peeked=all.find(r=>r.id===peek)??null;
 // 和「我的提报」同一规则：已公布的打开成果详情，其余打开提报预览
 const openRow=(r:ManageRow)=>{const found=published?air.cases.find(c=>c.id===r.id):undefined;if(found)onOpenCase(found);else setPeek(r.id);};
 const pageRows=rows.slice((page-1)*PAGE,page*PAGE);
 useEffect(()=>{if(focus)document.querySelector(`[data-row="${focus.id}"]`)?.scrollIntoView({block:'center',behavior:'smooth'});},[focus]);
 const onFocus=(id:string)=>{setStatus('全部');setQuery('');setPage(Math.floor(Math.max(0,all.findIndex(r=>r.id===id))/PAGE)+1);setFocus(v=>({id,n:(v?.n??0)+1}));};
 const switchPeriod=(id:string)=>{setPicked(id);setStatus('全部');setQuery('');setPage(1);setFocus(null);setPeek(null);};
 const create=async()=>{setCreating(true);setError('');try{const p=await createPeriod();switchPeriod(p.id);setSettings(true);}catch(e){setError(errText(e));}finally{setCreating(false);}};
 const kindLabel=(r:ManageRow)=>{const k=(published&&r.result?.main_kind)||r.kinds[0];return k?air.state.kinds[k]??k:'—';};
 const overlays=<>{qr&&<QrDialog onClose={()=>setQr(false)}/>}{settings&&<PeriodSettings initial={period?.id} onClose={()=>setSettings(false)}/>}{peeked&&<MinePreview reviewer m={peeked} state={air.state} onClose={()=>setPeek(null)}/>}</>;
 if(!air.ready)return <div className="air-page air-mgr-page">{air.error?<Notice>{air.error}</Notice>:<p className="air-muted">正在读取…</p>}</div>;
 if(!period)return <div className="air-page air-mgr-page">
  <EmptyState icon={CalendarDays} title="还没有期次">
   <span>{level>=4?'新建第一个期次后，员工就可以扫码提报。':'请管理员先新建期次。'}</span>
   {level>=4&&<button type="button" className="primary-button" disabled={creating} onClick={()=>void create()}><Plus size={16} strokeWidth={1.75}/>{creating?'正在新建…':'新建期次'}</button>}
  </EmptyState>
  {error&&<Notice>{error}</Notice>}{overlays}
 </div>;
 const pill=period.stage==='collecting'?<span className="air-status air-status--warn">征集中 · 截止 <span className="num">{shortTime(period.closes_at)}</span></span>
  :period.stage==='upcoming'?<span className="air-status">未开放 · <span className="num">{shortTime(period.opens_at)}</span> 开放</span>
  :period.stage==='closed'?<span className="air-status air-status--warn">已截止 · 等待评审</span>
  :period.stage==='reviewing'?<span className="air-status air-status--review">评审中</span>:<span className="air-status air-status--ok">已公布结果</span>;
 const stats:[string,number,string][]=published?[['提报',sub.length,'项'],['提报人',new Set(sub.map(r=>r.owner_user_id??r.owner_name)).size,'人'],['部门',new Set(sub.map(r=>r.owner_department)).size,'个'],['获奖',wonN,'项']]
  :[['已提交',sub.length,'项'],['提报人',new Set(sub.map(r=>r.owner_user_id??r.owner_name)).size,'人'],['部门',new Set(sub.map(r=>r.owner_department)).size,'个'],['草稿',all.length-sub.length,'项']];
 // 手机上期次设置、二维码、导出、附件包收进「…」底部面板，页面只留期次、统计、搜索和状态。
 const download=(file:'export.xlsx'|'attachments.zip')=>{const link=document.createElement('a');link.href=exportUrl(period.id,file);link.download='';link.click();};
 return <div className="air-page air-mgr-page">
  <div className="air-toolbar">
   {periods.length<=3?<SegmentedControl value={period.id} options={periods.map(p=>p.id)} onChange={switchPeriod} label="期次" renderOption={id=>{const p=periods.find(x=>x.id===id);return p?.stage==='upcoming'?`${p.label} · 未开始`:p?.label??id;}}/>
    :<span className="air-select-wrap"><WorkbenchOptionMenu className="air-select" label="期次" value={period.id} options={periods.map(p=>({value:p.id,label:`${pName(p.id)} · ${stageName(p.stage)}`}))} onSelect={switchPeriod} display={pName(period.id)}/></span>}
   {pill}
   <span className="air-toolbar__spacer"/>
   {phone?<WorkbenchOptionMenu className="air-mgr-more" label="提报管理操作" value="" display={<MoreHorizontal size={18} strokeWidth={1.75} aria-label="更多操作"/>}
     options={[{value:'settings',label:'期次设置',icon:<Settings size={16} strokeWidth={1.75}/>},{value:'qr',label:'提报二维码',icon:<QrCode size={16} strokeWidth={1.75}/>},
      {value:'export',label:'导出 Excel',icon:<Download size={16} strokeWidth={1.75}/>},{value:'attachments',label:'下载附件包',icon:<Download size={16} strokeWidth={1.75}/>}]}
     onSelect={value=>{if(value==='settings')setSettings(true);else if(value==='qr')setQr(true);else download(value==='export'?'export.xlsx':'attachments.zip');}}/>:<>
   <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={()=>setSettings(true)}><Settings size={16} strokeWidth={1.75}/>期次设置</button>
   <button type="button" className="secondary-button" aria-haspopup="dialog" onClick={()=>setQr(true)}><QrCode size={16} strokeWidth={1.75}/>提报二维码</button></>}
  </div>
  <div className="air-stats">{stats.map(([l,v,u])=><div key={l} className="air-stat"><span>{l}</span><strong className="num">{list.data?v:<i className="ui-skeleton air-stat__skeleton" aria-hidden="true"/>}</strong><small>{u}</small></div>)}</div>
  <div className="air-toolbar">
   <label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="搜索成果、提报人或编号" aria-label="搜索提报"/></label>
   <SegmentedControl key={period.id+String(published)} value={status as never} options={statusOpts} onChange={(v:string)=>{setStatus(v);setPage(1);}} label="状态"/>
   <span className="air-toolbar__spacer"/>
   {!phone&&<><a className="secondary-button" href={exportUrl(period.id,'export.xlsx')} download><Download size={16} strokeWidth={1.75}/>导出 Excel</a>
   <a className="secondary-button" href={exportUrl(period.id,'attachments.zip')} download><Download size={16} strokeWidth={1.75}/>下载附件包</a></>}
  </div>
  {list.error&&<Notice>{list.error}</Notice>}
  <div className="air-table-frame"><table className="air-table"><thead><tr><th>编号</th><th>成果名称</th><th>部门</th><th>提报人</th><th>成果类型</th><th className="num">附件</th><th>{published?'总分':'提交时间'}</th><th>{published?'评审结果':'状态'}</th></tr></thead>
   <tbody>{pageRows.map(r=>{const tier=r.result?.tier?TIER_NAMES[r.result.tier]:'';return <tr key={r.id} data-row={r.id} className={focus?.id===r.id||peek===r.id?'is-focus':undefined} tabIndex={0} aria-haspopup="dialog" aria-label={'查看 '+(r.name||'未命名')} onClick={()=>openRow(r)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openRow(r);}}}>
    <td className="num">{r.code??'—'}</td><td><strong>{r.name||'未命名'}</strong></td><td>{r.owner_department}</td><td>{r.owner_name}</td><td>{kindLabel(r)}</td><td className="num">{r.attachments.length}</td>
    {published?<><td className="num">{scoreOf(r)??'—'}</td><td>{tier?<span className={tierClass(tier)}>{tier}</span>:<span className="air-status">未获奖</span>}</td></>
     :<><td className="num">{shortTime(r.submitted_at)||'—'}</td><td><span className={r.status==='submitted'?'air-status air-status--ok':'air-status'}>{r.status==='submitted'?'已提交':'草稿'}</span></td></>}</tr>;})}</tbody></table>
   {list.data&&rows.length===0&&<EmptyState icon={Inbox} title={all.length?'没有符合条件的提报':period.stage==='upcoming'?'本期还没有开放':'本期还没有提报'} compact>{all.length>0&&(query||status!=='全部')&&<button type="button" className="secondary-button" onClick={()=>{setQuery('');setStatus('全部');setPage(1);}}>清除筛选</button>}</EmptyState>}
   {!list.data&&!list.error&&<WorkbenchLoading local skeleton="list" title="正在读取提报…"/>}
   {rows.length>PAGE&&<LedgerPagination total={rows.length} page={page} pageSize={PAGE} onPageChange={setPage}/>}
  </div>
  {list.data&&(published?<ResultAnalysis period={period}/>:period.stage!=='upcoming'&&<CurrentAnalysis period={period} items={all} onFocus={onFocus}/>)}
  {overlays}
 </div>;
}

/* ---------- 提报二维码 ---------- */
/* qr:start —— 二维码编码：字节模式、纠错等级 M、版本 1–9，自动选掩码。不依赖外部库。 */
// 每个版本：[每块纠错码字数, 第一组块数, 第一组每块数据码字, 第二组块数, 第二组每块数据码字]
const QR_BLOCKS:number[][]=[[10,1,16,0,0],[16,1,28,0,0],[26,1,44,0,0],[18,2,32,0,0],[24,2,43,0,0],[16,4,27,0,0],[18,4,31,0,0],[22,2,38,2,39],[22,3,36,2,37]];
const QR_ALIGN:number[][]=[[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46]];
const QR_MASKS:((x:number,y:number)=>boolean)[]=[(x,y)=>(x+y)%2===0,(_x,y)=>y%2===0,x=>x%3===0,(x,y)=>(x+y)%3===0,(x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,
 (x,y)=>x*y%2+x*y%3===0,(x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0];
export function qrMatrix(text:string,forceMask?:number):boolean[][]{
 const bytes=Array.from(new TextEncoder().encode(text));
 const ver=QR_BLOCKS.findIndex(b=>bytes.length<=b[1]*b[2]+b[3]*b[4]-2)+1;
 if(!ver)throw new Error('链接太长，生成不了二维码');
 const [ecLen,b1,d1,b2,d2]=QR_BLOCKS[ver-1],total=b1*d1+b2*d2,size=17+ver*4;
 // 数据码字：模式 0100、8 位长度、内容、结束符，补齐到整字节后用 EC/11 填满
 const bits:number[]=[];const push=(v:number,n:number)=>{for(let i=n-1;i>=0;i--)bits.push(v>>i&1);};
 push(4,4);push(bytes.length,8);bytes.forEach(b=>push(b,8));push(0,Math.min(4,total*8-bits.length));while(bits.length%8)bits.push(0);
 const data:number[]=[];for(let i=0;i<bits.length;i+=8)data.push(bits.slice(i,i+8).reduce((a,b)=>a<<1|b,0));
 for(let pad=0xEC;data.length<total;pad^=0xEC^0x11)data.push(pad);
 // 里德-所罗门纠错（GF(256)，本原多项式 0x11D）
 const exp:number[]=[],log:number[]=[];for(let i=0,x=1;i<255;i++){exp[i]=x;log[x]=i;x<<=1;if(x&256)x^=0x11D;}
 const mul=(a:number,b:number)=>a&&b?exp[(log[a]+log[b])%255]:0;
 let gen=[1];for(let i=0;i<ecLen;i++){const next=new Array<number>(gen.length+1).fill(0);gen.forEach((c,j)=>{next[j]^=c;next[j+1]^=mul(c,exp[i]);});gen=next;}
 const ecOf=(block:number[])=>{const rem=new Array<number>(ecLen).fill(0);block.forEach(b=>{const f=b^(rem.shift() as number);rem.push(0);for(let i=0;i<ecLen;i++)rem[i]^=mul(gen[i+1],f);});return rem;};
 const blocks:number[][]=[];for(let i=0,at=0;i<b1+b2;i++){const n=i<b1?d1:d2;blocks.push(data.slice(at,at+n));at+=n;}
 const ecs=blocks.map(ecOf),words:number[]=[];
 for(let i=0;i<Math.max(d1,d2);i++)blocks.forEach(b=>{if(i<b.length)words.push(b[i]);});
 for(let i=0;i<ecLen;i++)ecs.forEach(e=>words.push(e[i]));
 // 功能图形：定时线、三个定位角、校正图形、格式与版本信息
 const m=Array.from({length:size},()=>new Array<boolean>(size).fill(false)),fn=Array.from({length:size},()=>new Array<boolean>(size).fill(false));
 const set=(x:number,y:number,dark:boolean)=>{m[y][x]=dark;fn[y][x]=true;};
 for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
 [[3,3],[size-4,3],[3,size-4]].forEach(([cx,cy])=>{for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const x=cx+dx,y=cy+dy,d=Math.max(Math.abs(dx),Math.abs(dy));if(x>=0&&x<size&&y>=0&&y<size)set(x,y,d!==2&&d!==4);}});
 const al=QR_ALIGN[ver-1];
 al.forEach((cy,i)=>al.forEach((cx,j)=>{if(i===0&&j===0||i===0&&j===al.length-1||i===al.length-1&&j===0)return;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(cx+dx,cy+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);}));
 const format=(mask:number)=>{let rem=mask;for(let i=0;i<10;i++)rem=rem<<1^(rem>>9)*0x537;const v=(mask<<10|rem)^0x5412,bit=(i:number)=>(v>>i&1)===1; // 纠错等级 M 的两位是 00
  for(let i=0;i<=5;i++)set(8,i,bit(i));set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));for(let i=9;i<15;i++)set(14-i,8,bit(i));
  for(let i=0;i<8;i++)set(size-1-i,8,bit(i));for(let i=8;i<15;i++)set(8,size-15+i,bit(i));set(8,size-8,true);};
 format(0);
 if(ver>=7){let rem=ver;for(let i=0;i<12;i++)rem=rem<<1^(rem>>11)*0x1F25;const v=ver<<12|rem;for(let i=0;i<18;i++){const dark=(v>>i&1)===1,a=size-11+i%3,b=Math.floor(i/3);set(a,b,dark);set(b,a,dark);}}
 // 数据从右下角起两列一组蛇形填入
 for(let right=size-1,i=0;right>=1;right-=2){if(right===6)right=5;
  for(let vert=0;vert<size;vert++)for(let j=0;j<2;j++){const x=right-j,y=(right+1&2)===0?size-1-vert:vert;if(!fn[y][x]&&i<words.length*8){m[y][x]=(words[i>>>3]>>7-(i&7)&1)===1;i++;}}}
 // 逐个掩码计算扣分，取最低的
 const flip=(mask:number)=>{for(let y=0;y<size;y++)for(let x=0;x<size;x++)if(!fn[y][x]&&QR_MASKS[mask](x,y))m[y][x]=!m[y][x];};
 const penalty=()=>{let score=0,dark=0;
  const lines=[...m.map(row=>row.map(v=>v?'1':'0').join('')),...m.map((_,x)=>m.map(row=>row[x]?'1':'0').join(''))];
  lines.forEach(line=>{(line.match(/0{5,}|1{5,}/g)??[]).forEach(run=>{score+=run.length-2;});for(let i=0;i+11<=line.length;i++){const s=line.slice(i,i+11);if(s==='10111010000'||s==='00001011101')score+=40;}});
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){if(m[y][x])dark++;if(x<size-1&&y<size-1&&m[y][x]===m[y][x+1]&&m[y][x]===m[y+1][x]&&m[y][x]===m[y+1][x+1])score+=3;}
  return score+Math.floor(Math.abs(dark*20-size*size*10)/(size*size))*10;};
 let best=forceMask??0;
 if(forceMask===undefined)for(let mask=0,low=Infinity;mask<8;mask++){flip(mask);format(mask);const p=penalty();if(p<low){low=p;best=mask;}flip(mask);}
 flip(best);format(best);
 return m;
}
/* qr:end */

// 位图里的黑白是二维码数据，不是界面配色
function qrCanvas(matrix:boolean[][],scale:number,poster?:{title:string;lines:string[]}){
 const quiet=4,side=(matrix.length+quiet*2)*scale,W=poster?side+160:side,top=poster?180:0,H=poster?top+side+56*poster.lines.length+96:side,left=(W-side)/2;
 const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
 const ctx=canvas.getContext('2d');if(!ctx)throw new Error('浏览器不支持生成图片');
 ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H); // ds-allow: 导出图片的底色
 ctx.fillStyle='#000000'; // ds-allow: 二维码码点
 matrix.forEach((row,y)=>row.forEach((on,x)=>{if(on)ctx.fillRect(left+(x+quiet)*scale,top+(y+quiet)*scale,scale,scale);}));
 if(poster){ctx.textAlign='center';const family='"Microsoft YaHei","PingFang SC",sans-serif';
  ctx.font=`600 64px ${family}`;ctx.fillText(poster.title,W/2,128);
  ctx.font=`400 32px ${family}`;poster.lines.forEach((line,i)=>ctx.fillText(line,W/2,top+side+56*(i+1)));}
 return canvas;
}
function saveCanvas(canvas:HTMLCanvasElement,filename:string){
 canvas.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);},'image/png');
}
// 剪贴板接口只在 https 和本机地址开放；线上是 http 时退回旧的复制方式。
function copyText(text:string){
 if(window.isSecureContext&&navigator.clipboard?.writeText)return navigator.clipboard.writeText(text);
 const area=document.createElement('textarea');
 area.value=text;area.readOnly=true;area.className='sr-only';
 (document.activeElement?.closest('dialog')??document.body).appendChild(area);
 area.select();
 const ok=document.execCommand('copy');
 area.remove();
 return ok?Promise.resolve():Promise.reject(new Error('copy'));
}
export function QrDialog({onClose}:{onClose:()=>void}){
 const air=useAir(),period=air.state.period;
 const link=air.state.submit_link||location.origin+'/?go=ai-results-submit';
 const qr=useMemo(()=>{try{return {matrix:qrMatrix(link),error:''};}catch(e){return {matrix:null,error:errText(e)};}},[link]);
 const [copied,setCopied]=useState('');
 const n=qr.matrix?.length??0;
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};addEventListener('keydown',k);return()=>removeEventListener('keydown',k);},[onClose]);
 const copy=async()=>{try{await copyText(link);setCopied('已复制');}catch{setCopied('复制失败，请手动选中链接复制');}};
 const lines=['用企业微信扫码提报',...(period?[pName(period.id)+(period.stage==='collecting'||period.stage==='upcoming'?` · ${shortTime(period.closes_at)} 截止`:'')]:[])];
 const save=(poster:boolean)=>{if(qr.matrix)saveCanvas(qrCanvas(qr.matrix,poster?16:12,poster?{title:'AI 成果提报',lines}:undefined),poster?`AI成果提报海报${period?'-'+period.id:''}.png`:'AI成果提报二维码.png');};
 return <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal" role="dialog" aria-modal="true" aria-label="提报二维码" onClick={e=>e.stopPropagation()}>
  <header><h2>提报二维码</h2><button type="button" className="icon-button" aria-label="关闭" onClick={onClose} autoFocus><X size={18} strokeWidth={1.75}/></button></header>
  {qr.matrix?<div className="air-qr"><svg viewBox={`-2 -2 ${n+4} ${n+4}`} role="img" aria-label="提报二维码" shapeRendering="crispEdges">{qr.matrix.map((row,y)=>row.map((on,x)=>on&&<rect key={y*n+x} x={x} y={y} width="1" height="1"/>))}</svg></div>:<Notice>{qr.error}</Notice>}
  <p className="air-qr__caption"><strong>AI 成果提报</strong>用企业微信扫码 · 长期有效</p>
  <p className="air-muted">二维码固定指向「当前期次」。征集中直接进入提报，截止后显示「本期提报已结束」和期次设置里填的提示。</p>
  <div className="air-copy"><span className="num" title={link}>{link}</span><button type="button" className="secondary-button air-small" onClick={()=>void copy()}>复制链接</button></div>
  <FormFooter status={<span className="air-muted" role="status">{copied||'海报带当前期次和截止时间'}</span>}><button type="button" className="secondary-button" disabled={!qr.matrix} onClick={()=>save(false)}>下载二维码</button><button type="button" className="primary-button" disabled={!qr.matrix} onClick={()=>save(true)}><Download size={16} strokeWidth={1.75}/>下载海报</button></FormFooter>
 </div></div>;
}

/* ---------- 收件人：通讯录里的部门和成员，用于发送范围、测试和立即发送 ---------- */
type Recipients={can_send:boolean;me:string|null;departments:{id:string;name:string;path:string;members:number}[];members:{userid:string;name:string;department:string}[]};
type Scope={everyone:boolean;department_ids:string[];userids:string[]};
type SendResult={everyone?:boolean;departments:number;members:number;undelivered:string[]};
type Pick={key:string;kind:'dept'|'member';id:string;name:string;meta:string;size:number};
const SCOPE_MODES=['all','pick'] as const;
const scopeText=(scope:Scope)=>scope.everyone?'发给全员':`发给 ${[scope.department_ids.length&&`${scope.department_ids.length} 个部门`,scope.userids.length&&`${scope.userids.length} 人`].filter(Boolean).join('、')||'指定的人'}`;
const sentText=(r:SendResult,verb='已发给')=>r.everyone?`${verb}全员`:`${verb} ${[r.members&&`${r.members} 人`,r.departments&&`${r.departments} 个部门`].filter(Boolean).join('、')}`;
/** 搜姓名或部门，点选加入；已选的显示成标签。value 只存部门 id 和成员号。 */
function RecipientPicker({data,value,onChange,autoFocus=false}:{data:Recipients|null;value:Scope;onChange:(v:Scope)=>void;autoFocus?:boolean}){
 const [query,setQuery]=useState('');
 const options=useMemo<Pick[]>(()=>data?[
  ...data.departments.map(d=>({key:'d:'+d.id,kind:'dept' as const,id:d.id,name:d.name,meta:d.path,size:d.members})),
  ...data.members.map(m=>({key:'m:'+m.userid,kind:'member' as const,id:m.userid,name:m.name,meta:m.department,size:1}))]:[],[data]);
 const byKey=useMemo(()=>new Map(options.map(o=>[o.key,o])),[options]);
 const picked=[...value.department_ids.map(id=>'d:'+id),...value.userids.map(id=>'m:'+id)].map(key=>byKey.get(key)??{key,kind:key[0]==='d'?'dept' as const:'member' as const,id:key.slice(2),name:key.slice(2),meta:'',size:0});
 const has=(o:Pick)=>picked.some(p=>p.key===o.key);
 const toggle=(o:Pick)=>{const field=o.kind==='dept'?'department_ids':'userids';const list=value[field];onChange({...value,[field]:list.includes(o.id)?list.filter(x=>x!==o.id):[...list,o.id]});};
 const q=query.trim().toLowerCase();
 const found=q?options.filter(o=>o.name.toLowerCase().includes(q)||o.meta.toLowerCase().includes(q)).slice(0,40):[];
 return <div className="air-invite__pick">
  <label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索姓名或部门" aria-label="搜索收件人" autoFocus={autoFocus}/></label>
  {picked.length>0&&<div className="air-invite__chips">{picked.map(p=><span key={p.key} className="air-chip">{p.name}{p.kind==='dept'&&<small className="num">{p.size} 人</small>}<button type="button" aria-label={`移除${p.name}`} onClick={()=>toggle(p)}><X size={14} strokeWidth={1.75}/></button></span>)}</div>}
  {q?<ul className="air-invite__list" aria-label="搜索结果">{found.length?found.map(o=><li key={o.key}><button type="button" aria-pressed={has(o)} className={has(o)?'is-on':''} onClick={()=>toggle(o)}>
    <span className="air-invite__main"><strong>{o.name}</strong><small>{o.kind==='dept'?<>部门 · <span className="num">{o.size}</span> 人{o.meta!==o.name&&` · ${o.meta}`}</>:o.meta||'未分部门'}</small></span>
    {has(o)&&<Check size={16} strokeWidth={1.75} aria-hidden="true"/>}</button></li>):<li><EmptyState icon={Search} title="没有找到对应的人或部门" inline/></li>}</ul>
   :!picked.length&&<p className="air-field__hint">搜姓名选人，或搜部门名发给整个部门（含下级部门）。</p>}
 </div>;
}
/** 收起或关闭前先播完退场动效（减少动态效果时直接关）；leaving 期间界面不再响应点击。 */
const LEAVE_MS=120;
function useLeave(done:()=>void):[boolean,()=>void]{
 const [leaving,setLeaving]=useState(false);
 const timer=useRef<number|undefined>(undefined);
 useEffect(()=>()=>window.clearTimeout(timer.current),[]);
 const leave=useCallback(()=>{
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){done();return;}
  setLeaving(true);timer.current=window.setTimeout(()=>{setLeaving(false);done();},LEAVE_MS);
 },[done]);
 return [leaving,leave];
}
/** 在期次设置抽屉之上再开一层：用原生对话框进顶层，Esc 只关这一层。 */
function Layer({label,onClose,leaving=false,children}:{label:string;onClose:()=>void;leaving?:boolean;children:ReactNode}){
 const box=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=box.current;el?.showModal();return()=>el?.close();},[]);
 return <dialog ref={box} className="air-layer" data-leaving={leaving||undefined} aria-label={label} onCancel={e=>{e.preventDefault();e.stopPropagation();onClose();}} onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}>
  <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal air-invite" onClick={e=>e.stopPropagation()}>
   <header><h2>{label}</h2><button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={18} strokeWidth={1.75}/></button></header>
   {children}
  </div></div></dialog>;
}
/** 立即发提报提醒：默认按「提报提醒」设的范围，可以临时改。 */
function NudgeDialog({period,title,text,scope,onClose}:{period:AirPeriod;title:string;text:string;scope:Scope;onClose:()=>void}){
 const [leaving,close]=useLeave(onClose);
 const targets=useLoad<Recipients>(`/periods/${period.id}/recipients`);
 const [mode,setMode]=useState<typeof SCOPE_MODES[number]>(scope.everyone?'all':'pick');
 const [picked,setPicked]=useState<Scope>({...scope,everyone:false});
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [result,setResult]=useState<SendResult|null>(null);
 const data=targets.data,count=picked.department_ids.length+picked.userids.length;
 const open=period.stage==='collecting';
 const ready=!!data?.can_send&&open&&!busy&&(mode==='all'||count>0);
 const send=async()=>{
  if(!ready)return;
  setBusy(true);setError('');setResult(null);
  try{setResult(await airWrite<SendResult>('POST',`/periods/${period.id}/nudge`,{everyone:mode==='all',title,text,
    department_ids:mode==='all'?[]:picked.department_ids,userids:mode==='all'?[]:picked.userids}));}
  catch(e){setError(errText(e));}
  finally{setBusy(false);}
 };
 return <Layer label="立即发送提报提醒" onClose={close} leaving={leaving}>
  {targets.error&&<Notice>{targets.error}</Notice>}
  {data&&!data.can_send&&<Notice>企业微信还没有配置，暂时不能发送。</Notice>}
  {data&&data.can_send&&!open&&<Notice>本期不在征集中，不能发提报提醒。</Notice>}
  {error&&<Notice>{error}</Notice>}
  <NoticePreview period={period} title={title} text={text}/>
  <SegmentedControl value={mode} options={SCOPE_MODES} onChange={v=>{setMode(v);setResult(null);}} label="收件人" renderOption={v=>v==='pick'?'指定人员和部门':'全员'}/>
  {mode==='pick'?<RecipientPicker data={data} value={picked} onChange={v=>{setPicked(v);setResult(null);}} autoFocus/>
   :<p className="air-field__hint">发给应用可见范围内的所有人，发出后不能撤回。</p>}
  <FormFooter status={<span key={busy?'busy':result?'done':'idle'} className={'air-muted air-fade'+(result?.undelivered.length?' air-invite__warn':'')} role="status">{busy?'正在发送…':result?sentText(result)+(result.undelivered.length?`，其中没送达：${result.undelivered.join('、')}`:''):''}</span>}>
   <button type="button" className="secondary-button" onClick={close}>{result?'完成':'取消'}</button>
   <button type="button" className="primary-button" disabled={!ready} onClick={()=>void send()}><Send size={16} strokeWidth={1.75}/>{mode==='all'?'发给全员':'发送'}</button>
  </FormFooter>
 </Layer>;
}
/** 测试：先选试发给谁（默认自己），再按正在改的内容发一张标「【测试】」的卡片。 */
function TestDialog({period,kind,title,text,closes,onClose}:{period:AirPeriod;kind:NoticeKind;title:string;text:string;closes:string;onClose:()=>void}){
 const [leaving,close]=useLeave(onClose);
 const targets=useLoad<Recipients>(`/periods/${period.id}/recipients`);
 const data=targets.data;
 const [picked,setPicked]=useState<Scope|null>(null);
 const value=picked??{everyone:false,department_ids:[],userids:data?.me?[data.me]:[]};
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [result,setResult]=useState<SendResult|null>(null);
 const count=value.department_ids.length+value.userids.length;
 const ready=!!data?.can_send&&!busy&&count>0;
 const send=async()=>{
  if(!ready)return;
  setBusy(true);setError('');setResult(null);
  try{setResult(await airWrite<SendResult>('POST',`/periods/${period.id}/notices/test`,{kind,title,text,department_ids:value.department_ids,userids:value.userids}));}
  catch(e){setError(errText(e));}
  finally{setBusy(false);}
 };
 return <Layer label={`测试「${NOTICE_TITLES[kind]}」`} onClose={close} leaving={leaving}>
  {targets.error&&<Notice>{targets.error}</Notice>}
  {data&&!data.can_send&&<Notice>企业微信还没有配置，暂时不能测试。</Notice>}
  {error&&<Notice>{error}</Notice>}
  <NoticePreview period={period} title={'【测试】'+title} text={text} closes={closes}/>
  <div className="air-field"><span className="air-field__label">试发给</span>
   <RecipientPicker data={data} value={value} onChange={v=>{setPicked(v);setResult(null);}}/></div>
  <FormFooter status={<span key={busy?'busy':result?'done':'idle'} className={'air-muted air-fade'+(result?.undelivered.length?' air-invite__warn':'')} role="status">{busy?'正在发送…':result?sentText(result,'已试发给')+(result.undelivered.length?`，其中没送达：${result.undelivered.join('、')}`:''):'只发给选中的人，不算正式发送'}</span>}>
   <button type="button" className="secondary-button" onClick={close}>{result?'完成':'取消'}</button>
   <button type="button" className="primary-button" disabled={!ready} onClick={()=>void send()}><Send size={16} strokeWidth={1.75}/>发送测试</button>
  </FormFooter>
 </Layer>;
}

/* ---------- 企业微信通知：四条通知的状态、编辑和测试发送 ---------- */
const NOTICE_KINDS=['open','nudge','remind','publish'] as const;
type NoticeKind=typeof NOTICE_KINDS[number];
type NoticeTexts=Record<NoticeKind,{title:string;text:string;scope?:Scope}>;
const SCOPED:NoticeKind[]=['open','nudge','publish'];
const NOTICE_TITLES:Record<NoticeKind,string>={open:'开启征集通知',nudge:'提报提醒',remind:'截止前补充提醒',publish:'结果发布通知'};
const NOTICE_VARS=['期次','截止时间','剩余天数'];
/** 和服务端一样把 {期次} {截止时间} {剩余天数} 换成实际值，用于预览。 */
function renderNotice(template:string,period:AirPeriod,closes:string){
 const day=(local:string)=>Date.parse(local.slice(0,10)+'T00:00:00Z');
 const days=Math.max(0,Math.round((day(closes)-day(nowLocal()))/86400000));
 return template.replaceAll('{期次}',`${+period.id.slice(5)} 月期`).replaceAll('{截止时间}',`${+closes.slice(5,7)} 月 ${+closes.slice(8,10)} 日 ${closes.slice(11,16)}`).replaceAll('{剩余天数}',String(days));
}
function NoticePreview({period,title,text,closes=toLocal(period.closes_at)}:{period:AirPeriod;title:string;text:string;closes?:string}){
 return <div className="air-notice__preview" aria-label="卡片预览"><span className="air-pclosed__tag">预览</span><strong>{renderNotice(title,period,closes)}</strong><p>{renderNotice(text,period,closes)}</p></div>;
}
type NoticeStatus={label:ReactNode;tone:''|'ok'|'warn'};
function NoticeRow({kind,period,form,up,readOnly,desc,status,toggle,children}:{kind:NoticeKind;period:AirPeriod;form:PForm;up:(patch:Partial<PForm>)=>void;readOnly:boolean;
 desc:ReactNode;status:NoticeStatus;toggle:boolean;children?:ReactNode}){
 const [open,setOpen]=useState(false);
 const [folding,fold]=useLeave(useCallback(()=>setOpen(false),[]));
 const [testing,setTesting]=useState(false);
 const recipients=useLoad<Recipients>(open&&SCOPED.includes(kind)?`/periods/${period.id}/recipients`:null);
 const last=useRef<HTMLInputElement|HTMLTextAreaElement|null>(null);
 const value=form.notices[kind];
 const set=(patch:Partial<NoticeTexts[NoticeKind]>)=>up({notices:{...form.notices,[kind]:{...value,...patch}}});
 const insert=(name:string)=>{
  const el=last.current,key=el?.name==='notice-title'?'title':'text',current=value[key],token=`{${name}}`;
  const from=el?el.selectionStart??current.length:current.length,to=el?el.selectionEnd??from:from;
  set({[key]:current.slice(0,from)+token+current.slice(to)});
  requestAnimationFrame(()=>{if(el){el.focus();el.setSelectionRange(from+token.length,from+token.length);}});
 };
 const scope=value.scope??{everyone:true,department_ids:[],userids:[]};
 const id=`air-notice-${kind}`;
 return <li className="air-notice">
  <div className="air-notice__head">
   <span className="air-notice__main"><strong>{NOTICE_TITLES[kind]}</strong><small>{SCOPED.includes(kind)?scopeText(scope):desc} · <span className={status.tone?`air-notice__${status.tone}`:undefined}>{status.label}</span></small></span>
   <span className="air-notice__ops">
    <button type="button" className="secondary-button air-small" aria-expanded={open&&!folding} aria-controls={id} onClick={()=>open?fold():setOpen(true)}>{open&&!folding?'收起':readOnly?'查看':'编辑'}</button>
    <button type="button" className="secondary-button air-small" onClick={()=>setTesting(true)}>测试</button>
   </span>
  </div>
  {testing&&<TestDialog period={period} kind={kind} title={value.title} text={value.text} closes={form.closes} onClose={()=>setTesting(false)}/>}
  {open&&<div className="air-notice__edit" id={id} data-leaving={folding||undefined}>
   {toggle&&<div className="air-notice__switch"><span>到时自动发送</span><Switch aria-checked={form.notify[kind as 'open']} aria-label={`${NOTICE_TITLES[kind]}自动发送`} disabled={readOnly}
    onClick={()=>up({notify:{...form.notify,[kind]:!form.notify[kind as 'open']}})}/></div>}
   {SCOPED.includes(kind)&&<div className="air-field"><span className="air-field__label">发送范围</span>
    <SegmentedControl value={scope.everyone?'all':'pick'} options={SCOPE_MODES} disabled={readOnly} onChange={v=>set({scope:{...scope,everyone:v==='all'}})} label="发送范围" renderOption={v=>v==='pick'?'指定人员和部门':'全员'}/>
    {!scope.everyone&&(readOnly?<p className="air-field__hint">{scopeText(scope)}</p>
     :<RecipientPicker data={recipients.data} value={scope} onChange={v=>set({scope:{...v,everyone:false}})}/>)}</div>}
   <Field label="卡片标题"><input name="notice-title" value={value.title} maxLength={128} readOnly={readOnly} onFocus={e=>{last.current=e.currentTarget;}} onChange={e=>set({title:e.target.value})}/></Field>
   <Field label="卡片内容"><textarea name="notice-text" rows={3} maxLength={512} value={value.text} readOnly={readOnly} onFocus={e=>{last.current=e.currentTarget;}} onChange={e=>set({text:e.target.value})}/></Field>
   {!readOnly&&<div className="air-notice__vars"><span className="air-muted">插入</span>{NOTICE_VARS.map(v=><button key={v} type="button" className="secondary-button air-small" onClick={()=>insert(v)}>{v}</button>)}</div>}
   <NoticePreview period={period} title={value.title} text={value.text} closes={form.closes}/>
   {children}
  </div>}
 </li>;
}
const tomorrowNine=()=>new Date(Date.parse(nowLocal().slice(0,10)+'T00:00:00Z')+86400000).toISOString().slice(0,10)+'T09:00';
function NudgeSchedule({period,form,up,readOnly,canSend}:{period:AirPeriod;form:PForm;up:(patch:Partial<PForm>)=>void;readOnly:boolean;canSend:boolean}){
 const [sending,setSending]=useState(false);
 const sent=(period.nudges??[]).filter(n=>n.sent_at);
 const add=()=>{const t=tomorrowNine();up({nudges:[...form.nudges,t<form.closes?t:'']});};
 return <>
  <div className="air-field"><span className="air-field__label">定时发送</span>
   {form.nudges.length?<ul className="air-nudge-times">{form.nudges.map((t,i)=><li key={i}>
    <DateTimeField label={`第 ${i+1} 个定时`} value={t} disabled={readOnly} onChange={v=>up({nudges:form.nudges.map((x,j)=>j===i?v:x)})}/>
    {!readOnly&&<button type="button" className="icon-button" aria-label={`删除第 ${i+1} 个定时`} onClick={()=>up({nudges:form.nudges.filter((_,j)=>j!==i)})}><X size={16} strokeWidth={1.75}/></button>}</li>)}</ul>
    :<p className="air-field__hint">还没有定时。</p>}
  </div>
  {sent.length>0&&<p className="air-field__hint">已发：{sent.map(n=>`${shortTime(n.sent_at)}${n.manual?'（手动）':''}`).join('、')}</p>}
  <div className="air-notice__now">
   {!readOnly&&<button type="button" className="secondary-button air-small" onClick={add}><Plus size={14} strokeWidth={1.75}/>添加定时</button>}
   <button type="button" className="secondary-button air-small" disabled={!canSend} title={canSend?undefined:'征集中才能立即发送'} onClick={()=>setSending(true)}><Send size={14} strokeWidth={1.75}/>立即发送</button></div>
  {sending&&<NudgeDialog period={period} title={form.notices.nudge.title} text={form.notices.nudge.text} scope={form.notices.nudge.scope??{everyone:true,department_ids:[],userids:[]}} onClose={()=>setSending(false)}/>}
 </>;
}

/* ---------- 日期时间选择 ---------- */
// 触发器与项目下拉同一外观；面板左边月历、右边时／分两列，点选即生效。值是东八区的 `2026-12-20T23:59`
// 组件库里只有日期区间菜单，单个日期时间先放在这里，后续再沉淀为公共组件
export const DT_MINUTES=['00','15','30','45','59'];
export function DateTimeField({label,value,onChange,disabled=false}:{label:string;value:string;onChange:(v:string)=>void;disabled?:boolean}){
 const [open,setOpen]=useState(false);
 const [flip,setFlip]=useState<{up:boolean;right:boolean}>({up:false,right:false});
 const box=useRef<HTMLDivElement>(null);
 const today=nowLocal().slice(0,10);
 const date=value.slice(0,10)||today,hh=value.slice(11,13)||'00',mm=value.slice(14,16)||'00';
 const [view,setView]=useState(()=>({y:+date.slice(0,4),m:+date.slice(5,7)}));
 useEffect(()=>{if(!open)return;
  const down=(e:PointerEvent)=>{if(!box.current?.contains(e.target as Node))setOpen(false);};
  document.addEventListener('pointerdown',down);
  // 打开时按可用空间决定向上／向右对齐，并把已选的时、分滚到可见处
  const r=box.current!.getBoundingClientRect(),panel=box.current!.querySelector<HTMLElement>('.air-dt__panel');
  if(panel){const h=panel.offsetHeight,w=panel.offsetWidth;setFlip({up:r.bottom+h+8>innerHeight&&r.top-h-8>0,right:r.left+w+8>innerWidth});
   panel.querySelectorAll<HTMLElement>('.air-dt__col [aria-pressed="true"]').forEach(b=>{const c=b.parentElement!;c.scrollTop=b.offsetTop-c.offsetTop-c.clientHeight/2+b.offsetHeight/2;c.scrollLeft=b.offsetLeft-c.offsetLeft-c.clientWidth/2+b.offsetWidth/2;});}
  return()=>document.removeEventListener('pointerdown',down);},[open]);
 const set=(d:string,h:string,m:string)=>onChange(`${d}T${h}:${m}`);
 const first=new Date(view.y,view.m-1,1),lead=(first.getDay()+6)%7,days=new Date(view.y,view.m,0).getDate();
 const shift=(d:number)=>setView(v=>{const m=v.m+d;return m<1?{y:v.y-1,m:12}:m>12?{y:v.y+1,m:1}:{y:v.y,m};});
 const minutes=DT_MINUTES.includes(mm)?DT_MINUTES:[...DT_MINUTES,mm].sort();
 return <div ref={box} className={'air-dt'+(open?' is-open':'')+(flip.up?' is-up':'')+(flip.right?' is-right':'')}
  onKeyDown={e=>{if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();setOpen(false);box.current?.querySelector<HTMLButtonElement>('.air-dt__trigger')?.focus();}}}>
  <button type="button" className="air-dt__trigger" aria-label={label} aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
   onClick={()=>{if(!open)setView({y:+date.slice(0,4),m:+date.slice(5,7)});setOpen(v=>!v);}}>
   <span className="num">{value?`${date.replaceAll('-','/')} ${hh}:${mm}`:'请选择'}</span><CalendarDays size={16} strokeWidth={1.75} aria-hidden="true"/>
  </button>
  {open&&<div className="air-dt__panel" role="dialog" aria-label={label}>
   <div className="air-dt__cal">
    <div className="air-dt__head"><button type="button" className="icon-button" aria-label="上个月" onClick={()=>shift(-1)}><ChevronLeft size={16} strokeWidth={1.75}/></button>
     <strong className="num">{view.y} 年 {view.m} 月</strong><button type="button" className="icon-button" aria-label="下个月" onClick={()=>shift(1)}><ChevronRight size={16} strokeWidth={1.75}/></button></div>
    <div className="air-dt__grid" role="grid">{['一','二','三','四','五','六','日'].map(w=><span key={w} className="air-dt__wd">{w}</span>)}
     {Array.from({length:lead},(_,i)=><span key={'b'+i}/>)}
     {Array.from({length:days},(_,i)=>{const d=`${view.y}-${pad2(view.m)}-${pad2(i+1)}`;return <button type="button" key={d} className={'air-dt__day num'+(d===today?' is-today':'')} aria-pressed={value?d===date:false} aria-label={`${view.y} 年 ${view.m} 月 ${i+1} 日`} onClick={()=>set(d,hh,mm)}>{i+1}</button>;})}
    </div>
   </div>
   <div className="air-dt__time">
    <span className="air-dt__tl">时</span><span className="air-dt__tl">分</span>
    <div className="air-dt__col" aria-label="小时">{Array.from({length:24},(_,i)=>pad2(i)).map(h=><button type="button" key={h} className="num" aria-pressed={h===hh} onClick={()=>set(date,h,mm)}>{h}</button>)}</div>
    <div className="air-dt__col" aria-label="分钟">{minutes.map(m=><button type="button" key={m} className="num" aria-pressed={m===mm} onClick={()=>set(date,hh,m)}>{m}</button>)}</div>
   </div>
   <div className="air-dt__foot"><span className="num">{value?`${date.replaceAll('-','/')} ${hh}:${mm}`:'还没有选'}</span><button type="button" className="primary-button air-small" onClick={()=>{setOpen(false);box.current?.querySelector<HTMLButtonElement>('.air-dt__trigger')?.focus();}}>确定</button></div>
  </div>}
 </div>;
}
export function DTField({label,children}:{label:string;children:ReactNode}){return <div className="air-field"><span className="air-field__label">{label}</span>{children}</div>;}

/* ---------- 共享会设置 ---------- */
// 只在已发布的期次设置；上台顺序可上下调整、移除，候选是本期的获奖和推荐成果。共享会开过以后只读，只保留补传 PPT
export type ShareValue={at:string;place:string;order:string[]};
export function ShareSettings({period,value,onChange,disabled=false}:{period:AirPeriod;value:ShareValue;onChange:(patch:Partial<ShareValue>)=>void;disabled?:boolean}){
 const air=useAir();
 const all=casesOf(period.id),byId=new Map(all.map(c=>[c.id,c]));
 const picked=value.order.filter(id=>byId.has(id));
 const rest=all.filter(c=>(c.tier||c.rec)&&!picked.includes(c.id)).sort((a,b)=>a.rank-b.rank);
 const move=(i:number,d:number)=>{const n=[...picked];[n[i],n[i+d]]=[n[i+d],n[i]];onChange({order:n});};
 const input=useRef<HTMLInputElement>(null),target=useRef('');
 const [busy,setBusy]=useState('');const [error,setError]=useState('');
 const upload=async(file:File|undefined)=>{if(!file||!target.current)return;setBusy(target.current);setError('');
  try{await uploadAttachment(target.current,'deck',file);await loadAir();}catch(e){setError(errText(e));}finally{setBusy('');}};
 if(period.share.done){const held=all.filter(c=>c.shareOrder!=null).sort((a,b)=>(a.shareOrder??0)-(b.shareOrder??0));
  return <fieldset className="air-pset"><legend>共享会<span className="air-status air-status--ok air-pset__held">已举行</span></legend>
   <p className="air-pset__meta"><CalendarDays size={16} strokeWidth={1.75} aria-hidden="true"/><span className="num">{shortTime(period.share.at)}</span>{period.share.place&&<span>{period.share.place}</span>}<span>上台 <span className="num">{held.length}</span> 项 · PPT <span className="num">{held.filter(c=>c.decks.length>0).length}/{held.length}</span></span></p>
   {held.length===0?<p className="air-pset__empty">这次共享会没有登记上台名单。</p>:<ol className="air-order air-order--held">{held.map((c,i)=><li key={c.id}>
    <span className="air-order__no num">{i+1}</span><span className="air-order__main"><strong>{c.name}</strong><small>{c.owner} · {c.dept}</small></span>
    {c.decks.length>0?<span className="air-status air-status--ok">PPT 已上传</span>:<button type="button" className="secondary-button air-small" disabled={!!busy} onClick={()=>{target.current=c.id;input.current?.click();}}><FileUp size={14} strokeWidth={1.75}/>{busy===c.id?'正在上传…':'上传 PPT'}</button>}
   </li>)}</ol>}
   <input ref={input} type="file" hidden accept={air.state.limits.deck_extensions.join(',')} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void upload(file);}}/>
   {error&&<Notice>{error}</Notice>}
   <p className="air-field__hint">共享会已举行，时间、地点和上台名单不能再改。分享人也可以在自己的案例里补传 PPT。</p>
  </fieldset>;}
 return <fieldset className="air-pset" disabled={disabled}><legend>共享会</legend>
  <div className="air-row2"><DTField label="共享会时间"><DateTimeField label="共享会时间" value={value.at} disabled={disabled} onChange={at=>onChange({at})}/></DTField><Field label="地点"><input value={value.place} maxLength={100} onChange={e=>onChange({place:e.target.value})}/></Field></div>
  <div className="air-field"><span className="air-field__label">上台顺序<span className="air-pset__count num">{picked.length}</span></span>
   {picked.length===0?<p className="air-pset__empty">还没有安排分享，从下方候选中添加。</p>:
   <ol className="air-order">{picked.map((id,i)=>{const c=byId.get(id) as Case;return <li key={id}>
    <span className="air-order__no num">{i+1}</span><span className="air-order__main"><strong>{c.name}</strong><small>{c.owner} · {c.dept}</small></span><Tier c={c}/>
    <span className="air-order__ops">
     <button type="button" className="icon-button" aria-label={`${c.name} 上移`} disabled={i===0} onClick={()=>move(i,-1)}><ChevronUp size={16} strokeWidth={1.75}/></button>
     <button type="button" className="icon-button" aria-label={`${c.name} 下移`} disabled={i===picked.length-1} onClick={()=>move(i,1)}><ChevronDown size={16} strokeWidth={1.75}/></button>
     <button type="button" className="icon-button" aria-label={`移除 ${c.name}`} onClick={()=>onChange({order:picked.filter(x=>x!==id)})}><X size={16} strokeWidth={1.75}/></button>
    </span></li>;})}</ol>}
  </div>
  <div className="air-field"><span className="air-field__label">候选成果</span><span className="air-field__hint">获奖成果和推荐成果，可以包含未获奖的推荐成果。</span>
   {rest.length===0?<p className="air-pset__empty">{picked.length?'候选成果都已安排上台。':'本期没有获奖或推荐的成果。'}</p>:
   <ul className="air-cands">{rest.map(c=><li key={c.id}><span className="air-order__main"><strong>{c.name}</strong><small>{c.owner} · {c.dept}</small></span><Tier c={c}/>
    <button type="button" className="secondary-button air-small" onClick={()=>onChange({order:[...picked,c.id]})}><Plus size={14} strokeWidth={1.75}/>加入</button></li>)}</ul>}
  </div>
  <p className="air-field__hint">分享人在共享会后上传 PPT，上传后出现在概览和案例详情里。</p>
 </fieldset>;
}

/* ---------- 期次设置 ---------- */
// 未开放 → 征集中 → 已截止 按开放／截止时间自动切换；开始评审、发布结果由评审人手动确认
type PForm={opens:string;closes:string;soon:number;tip:string;notify:AirPeriod['notify'];notices:NoticeTexts;nudges:string[]}&ShareValue;
const NOTICES=['open','remind','publish'] as const;
const EMPTY_NOTICES=Object.fromEntries(NOTICE_KINDS.map(k=>[k,{title:'',text:''}])) as NoticeTexts;
const formOf=(p:AirPeriod):PForm=>({opens:toLocal(p.opens_at),closes:toLocal(p.closes_at),soon:p.soon_days,tip:p.closed_tip,notify:{...p.notify},
 notices:{...EMPTY_NOTICES,...p.notices},nudges:(p.nudges??[]).filter(n=>!n.manual&&!n.sent_at).map(n=>toLocal(n.at)),
 at:p.share.at?toLocal(p.share.at):'',place:p.share.place,order:casesOf(p.id).filter(c=>c.shareOrder!=null).sort((a,b)=>(a.shareOrder??0)-(b.shareOrder??0)).map(c=>c.id)});

export function PeriodSettings({onClose,initial}:{onClose:()=>void;initial?:string}){
 const air=useAir(),periods=air.periods,level=air.level;
 const [sel,setSel]=useState(initial??air.state.period?.id??periods[0]?.id??'');
 const [ask,setAsk]=useState<{to:string|null}|null>(null); // 有未保存的修改时，关闭（to 为空）或换期次前先确认
 const [creating,setCreating]=useState(false);
 const [error,setError]=useState('');
 const dirty=useRef(false);
 const p=periods.find(x=>x.id===sel)??periods[0]??null;
 const pick=(id:string)=>{if(id===p?.id)return;if(dirty.current)setAsk({to:id});else setSel(id);};
 const hasUpcoming=periods.some(x=>x.stage==='upcoming');
 const create=async()=>{setCreating(true);setError('');try{const made=await createPeriod();dirty.current=false;setSel(made.id);}catch(e){setError(errText(e));}finally{setCreating(false);}};
 const createButton=<button type="button" className={p?'secondary-button':'primary-button'} disabled={level<4||hasUpcoming||creating} title={level<4?'只有管理员可以新建期次':hasUpcoming?'已有未开放的期次':undefined}
  onClick={()=>{if(dirty.current)setAsk({to:'+'});else void create();}}><Plus size={16} strokeWidth={1.75}/>{creating?'正在新建…':p?'新建下期':'新建期次'}</button>;
 return <Drawer title="期次设置" label="AI成果共享" onClose={onClose} beforeClose={()=>{if(!dirty.current)return true;setAsk({to:null});return false;}} className="air-drawer air-psettings">
  {p?<PeriodEditor key={p.id+'|'+p.stage+'|'+JSON.stringify(formOf(p))} period={p} periods={periods} level={level} dirty={dirty} onPick={pick} onClose={onClose} onCancel={()=>{if(dirty.current)setAsk({to:null});else onClose();}} bar={createButton} barError={error}/>
   :<div className="air-form air-form--drawer"><EmptyState icon={CalendarDays} title="还没有期次" compact><span>新建后默认当月 1 日 00:00 开放、20 日 23:59 截止，可以再改。</span>{createButton}</EmptyState>{error&&<Notice>{error}</Notice>}</div>}
  {ask&&<DiscardChangesDialog onCancel={()=>setAsk(null)} onDiscard={()=>{const to=ask.to;setAsk(null);dirty.current=false;if(to===null)onClose();else if(to==='+')void create();else setSel(to);}}/>}
 </Drawer>;
}

function PeriodEditor({period:p,periods,level,dirty,onPick,onClose,onCancel,bar,barError}:{period:AirPeriod;periods:AirPeriod[];level:number;dirty:{current:boolean};onPick:(id:string)=>void;onClose:()=>void;onCancel:()=>void;bar:ReactNode;barError:string}){
 const [base]=useState(()=>formOf(p));
 const [form,setForm]=useState(base);
 const [confirm,setConfirm]=useState<'review'|'publish'|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const up=(patch:Partial<PForm>)=>setForm(v=>({...v,...patch}));
 const cur=STAGE_IDS.indexOf(p.stage),published=p.stage==='published',admin=level>=4;
 const locked=cur>=2; // 截止后征集时间不再修改
 const changed=published?(form.at!==base.at||form.place.trim()!==base.place||form.order.join()!==base.order.join())
  :(form.opens!==base.opens||form.closes!==base.closes||form.soon!==base.soon||form.tip.trim()!==base.tip||NOTICES.some(k=>form.notify[k]!==base.notify[k])
   ||JSON.stringify(form.notices)!==JSON.stringify(base.notices)||form.nudges.join()!==base.nudges.join());
 const canSave=admin&&!(published&&p.share.done);
 useEffect(()=>{dirty.current=changed&&canSave;return()=>{dirty.current=false;};},[changed,canSave,dirty]);
 const save=async()=>{
  if(!changed)return;
  setBusy(true);setError('');
  try{
   if(published)await setShare(p.id,{at:form.at?toInstant(form.at):null,place:form.place.trim(),order:form.order});
   else{const ch:Record<string,unknown>={};
    if(form.opens!==base.opens)ch.opens_at=toInstant(form.opens);
    if(form.closes!==base.closes)ch.closes_at=toInstant(form.closes);
    if(form.soon!==base.soon)ch.soon_days=form.soon;
    if(form.tip.trim()!==base.tip)ch.closed_tip=form.tip.trim();
    const notify=Object.fromEntries(NOTICES.filter(k=>form.notify[k]!==base.notify[k]).map(k=>[k,form.notify[k]]));
    if(Object.keys(notify).length)ch.notify=notify;
    const notices=Object.fromEntries(NOTICE_KINDS.filter(k=>JSON.stringify(form.notices[k])!==JSON.stringify(base.notices[k])).map(k=>[k,form.notices[k]]));
    if(Object.keys(notices).length)ch.notices=notices;
    if(form.nudges.join()!==base.nudges.join())ch.nudges=form.nudges.filter(Boolean).map(toInstant);
    await updatePeriod(p.id,ch);}
   // 保存后留在原处：抽屉不关，用轻提示告诉已保存。
   dirty.current=false;setBusy(false);toast('期次设置已保存');
  }catch(e){setError(errText(e));setBusy(false);}
 };
 const act=async()=>{const kind=confirm;if(!kind)return;setBusy(true);setError('');
  try{await (kind==='review'?startReview:publishPeriod)(p.id);}catch(e){setError(errText(e));setBusy(false);}
  setConfirm(null);};
 const action=p.stage==='closed'?{kind:'review' as const,label:'开始评审',allowed:level>=3,need:'评审人',desc:`开始评审后，${pName(p.id)}的提报不能再修改或撤回，评审人可以打分。`}
  :p.stage==='reviewing'?{kind:'publish' as const,label:'发布结果',allowed:admin,need:'管理员',desc:`发布后，${pName(p.id)}的评审结果、获奖名单和案例对全员公开${p.notify.publish?'，并发出企业微信结果发布通知':''}。发布后不能撤回。`}:null;
 const auto=p.stage==='upcoming'?<><span className="num">{mmdd(base.opens)}</span> 自动开放征集</>:p.stage==='collecting'?<><span className="num">{mmdd(base.closes)}</span> 截止后自动进入「已截止」</>:null;
 const times=[null,cur>=1?p.opens_at:null,cur>=2?p.closes_at:null,p.review_started_at,p.published_at].map(t=>t?shortTime(t):'');
 // 通知的状态：已发出的写发出时间；过了时机没发的写「未发送」；关掉的写「已关闭」；其余写什么时候发。
 const remindAt=new Date(Date.parse(form.closes.slice(0,10)+'T00:00:00Z')-form.soon*86400000).toISOString().slice(0,10)+'T09:00';
 const nudgesSent=(p.nudges??[]).filter(n=>n.sent_at).length,nextNudge=form.nudges.filter(t=>t&&t>nowLocal()).sort()[0];
 const statusOf=(k:NoticeKind):NoticeStatus=>{
  if(k==='nudge'){const label=[nudgesSent?`已发 ${nudgesSent} 次`:'',nextNudge?`下次 ${mmdd(nextNudge)}`:''].filter(Boolean).join('，');
   return {label:label||(cur>=2?'未发送':'还没设定时'),tone:nudgesSent?'ok':''};}
  const sent=p.notify_sent?.[k];
  if(sent)return {label:`已于 ${shortTime(sent)} 发送`,tone:'ok'};
  if(k!=='publish'&&cur>=2)return {label:'未发送',tone:''};
  if(!form.notify[k])return {label:'已关闭',tone:'warn'};
  return {label:k==='publish'?'发布结果时发送':`${mmdd(k==='open'?form.opens:remindAt)} 发送`,tone:''};
 };
 const notices:{key:NoticeKind;desc:ReactNode;toggle:boolean}[]=[
  {key:'open',desc:'发给全员',toggle:!p.notify_sent?.open&&cur<2},
  {key:'nudge',desc:'发给全员',toggle:false},
  {key:'remind',desc:'发给有草稿或附件不全的人',toggle:!p.notify_sent?.remind&&cur<2},
  {key:'publish',desc:'',toggle:!p.notify_sent?.publish&&!published}];
 const noticeRO=published||!admin;
 return <form className="air-form air-form--drawer" onSubmit={e=>{e.preventDefault();void save();}}>
  <div className="air-pbar">
   <span className="air-select-wrap air-pbar__sel"><WorkbenchOptionMenu className="air-select" label="选择期次" value={p.id} matchAnchorWidth options={periods.map(x=>({value:x.id,label:`${pName(x.id)} · ${stageName(x.stage)}`}))} onSelect={onPick} display={<>{pName(p.id)}<span className="air-pbar__stage">{stageName(p.stage)}</span></>}/></span>
   {bar}
  </div>
  {barError&&<Notice>{barError}</Notice>}
  <section className="air-pstage" aria-label="期次进度">
   <ol>{P_STAGES.map((s,i)=><li key={s} className={i<cur?'is-done':i===cur?'is-current':undefined} aria-current={i===cur?'step':undefined}>
    <i aria-hidden="true">{i<cur?<Check size={14} strokeWidth={1.75}/>:<span className="num">{i+1}</span>}</i><span>{s}</span><small className="num">{times[i]?<>{times[i].slice(0,5)}<br/>{times[i].slice(6)}</>:null}</small></li>)}</ol>
   {(auto||action)&&<div className="air-pstage__foot">{auto?<span className="air-muted"><Clock size={14} strokeWidth={1.75} aria-hidden="true"/>{auto}</span>
    :action&&<><span className="air-muted">{!action.allowed?`只有${action.need}可以${action.label}`:changed?'先保存或放弃修改，再'+action.label:p.stage==='closed'?'提报已截止，确认材料后开始评审':'评审完成后发布结果'}</span>
     <button type="button" className="primary-button" disabled={!action.allowed||changed||busy} onClick={()=>setConfirm(action.kind)}>{action.label}</button></>}</div>}
  </section>
  {!admin&&<p className="air-field__hint">只有管理员可以修改期次设置，这里只能查看。</p>}

  <fieldset className="air-pset" disabled={locked||!admin}><legend>征集</legend>
   <div className="air-row2"><DTField label="开放时间"><DateTimeField label="开放时间" value={form.opens} disabled={cur>=1||!admin} onChange={v=>up({opens:v})}/></DTField><DTField label="截止时间"><DateTimeField label="截止时间" value={form.closes} disabled={locked||!admin} onChange={v=>up({closes:v})}/></DTField></div>
   <div className="air-pinline">截止前<span className="air-select-wrap air-pinline__sel"><WorkbenchOptionMenu className="air-select" label="即将截止天数" value={String(form.soon)} disabled={locked||!admin} matchAnchorWidth options={[1,2,3,4,5,6,7].map(n=>({value:String(n),label:`${n} 天`}))} onSelect={v=>up({soon:+v})} display={<><span className="num">{form.soon}</span> 天</>}/></span>显示「即将截止」</div>
   {(locked||cur>=1)&&<p className="air-field__hint">{locked?'本期已截止，征集时间不能再改。':'本期已开放，开放时间不能再改；截止时间还可以调整。'}</p>}
  </fieldset>

  <fieldset className="air-pset"><legend>企业微信通知</legend>
   <ul className="air-notices">{notices.map(n=><NoticeRow key={n.key} kind={n.key} period={p} form={form} up={up} readOnly={noticeRO} desc={n.desc} status={statusOf(n.key)} toggle={n.toggle}>
    {n.key==='nudge'&&<NudgeSchedule period={p} form={form} up={up} readOnly={noticeRO||cur>=2} canSend={level>=3&&p.stage==='collecting'}/>}</NoticeRow>)}</ul>
  </fieldset>

  <fieldset className="air-pset" disabled={published||!admin}><legend>截止后提示</legend>
   <Field label="员工截止后扫码看到的提示"><textarea rows={2} maxLength={300} value={form.tip} placeholder="例如：下期预计几月几日开放" onChange={e=>up({tip:e.target.value})}/></Field>
   <div className="air-pclosed" aria-label="截止页预览"><span className="air-pclosed__tag">预览</span><span className="air-pclosed__icon"><CalendarCheck size={20} strokeWidth={1.75} aria-hidden="true"/></span>
    <strong>本期提报已结束</strong><small>{pName(p.id)}已于 <span className="num">{mmdd(form.closes)}</span> 截止</small>{form.tip&&<p>{form.tip}</p>}</div>
  </fieldset>

  {published?<ShareSettings period={p} value={form} onChange={up} disabled={!admin}/>
   :<p className="air-pset__note"><Presentation size={16} strokeWidth={1.75} aria-hidden="true"/>共享会在评审结果发布后设置：时间、地点和上台顺序。</p>}
  {error&&<Notice>{error}</Notice>}
  <FormFooter status={<span className="air-muted">{canSave?'修改会写入审计记录':published?'共享会已举行，本期设置只读':'只读'}</span>}>
   <button type="button" className="secondary-button" onClick={onCancel}>{canSave&&changed?'取消':'关闭'}</button>
   {canSave&&<button type="submit" className="primary-button" disabled={busy||!changed}>{busy?'正在保存…':'保存'}</button>}</FormFooter>
  {confirm&&action&&<DiscardChangesDialog intent="primary" title={`${action.label}？`} description={action.desc} cancelLabel="取消" confirmLabel={busy?'请稍候…':action.label} disabled={busy}
   onCancel={()=>setConfirm(null)} onDiscard={()=>void act()}/>}
 </form>;
}
