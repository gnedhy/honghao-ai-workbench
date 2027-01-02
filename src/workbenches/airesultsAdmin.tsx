// AI成果共享的「提报管理」：报了多少、谁要补材料、各中心的情况、全部提报；这一期的安排、二维码和导出在右上角。
import {useMemo,useState,type ReactNode} from 'react';
import {Blank} from '../components/Blank';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {MoreMenu} from '../components/MoreMenu';
import {PageFind} from '../components/PageFind';
import {toast} from '../components/Toaster';
import {CalendarDays,ChevronRight,Clock3 as Clock,Download,Plus,QrCode,Search} from '../icons';
import {createPeriod,exportUrl,useAir,type AirHistory,type AirPeriod,type AirSubmission,type Case} from './airesultsData';
import {BeginPanel,QrPanel} from './airesultsBegin';
import {cnDay,cx,headcount,kindId,kindShort,mmdd,PickMenu,Picks,Tag,useAct} from './airesultsKit';
import {FollowCard,FollowPane,useFollow,type FollowList} from './airesultsFollow';
import {ItemPane} from './airesultsItem';
import {useLoad,type Recipients} from './airesultsPeople';
import {SettingsPane} from './airesultsPeriod';
import {ScoreColumns,Spread,type Cover} from './airesultsSpread';
import {allDone,type Desk} from './airesultsReviewParts';
import './airesultsAdmin.css';

const STAGES={upcoming:'还没开始',collecting:'提报中',closed:'已经截止',reviewing:'评审中',published:'已公布'};
const daysLeft=(period:AirPeriod)=>Math.max(0,Math.ceil((Date.parse(period.closes_at)-Date.now())/86400000));
function stageText(period:AirPeriod):string{
 if(period.stage==='upcoming')return `${cnDay(period.opens_at)}开始提报`;
 if(period.stage==='collecting'){const n=daysLeft(period);return n>1?`提报中，还有 ${n} 天截止`:'提报中，今天截止';}
 if(period.stage==='closed')return `${cnDay(period.closes_at)}截止了`;
 return period.stage==='reviewing'?'评审中':`${period.published_at?cnDay(period.published_at):''}公布了`;
}

/** 每天累计多少项，虚线是上一期。 */
function Curve({now,before}:{now:AirHistory;before?:AirHistory}){
 const W=560,H=150,a=now.daily,b=before?.daily??[],days=Math.max(a.length,b.length,2),top=Math.max(1,...a,...b),x=(i:number)=>i/(days-1)*W,y=(v:number)=>H-6-v/top*(H-20),line=(list:number[])=>list.map((v,i)=>`${i?'L':'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(''),last=a.length-1,month=(id:string)=>`${Number(id.slice(5))} 月`;
 return <><div className="aw-curve"><svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${month(now.id)}到今天 ${now.submitted} 项${before?`，${month(before.id)}一共 ${before.submitted} 项`:''}`}><path d={`M0 ${H-6}H${W}`} data-of="base"/>{b.length>1&&<path d={line(b)} data-of="before"/>}{a.length>1&&<path d={line(a)}/>}</svg>{last>=0&&<i style={{left:`${x(last)/W*100}%`,top:`${y(a[last])/H*100}%`}}/>}</div>
  <div className="aw-key"><span><i/>{month(now.id)}</span>{b.length>0&&<span><i data-of="before"/>{month(before!.id)}</span>}</div></>;
}
const Big=({title,n,unit,children}:{title:string;n:number;unit:string;children?:ReactNode})=><div className="aw-big"><small>{title}</small><strong className="aw-num">{n}<small>{unit}</small></strong>{children}</div>;

function Hero({period,sent,follow,level,onFollow,onReview,onBegin,onArrange}:{period:AirPeriod;sent:AirSubmission[];follow:FollowList;level:number;onFollow:(key:string)=>void;onReview:()=>void;onBegin:()=>void;onArrange:(start?:string)=>void}){
 const air=useAir(),history=air.overview.history,at=history.findIndex(row=>row.id===period.id),now=history[at],before=history[at-1],desk=useLoad<Desk>(period.stage==='reviewing'?`/periods/${period.id}/reviews`:null,air.overview).data;
 const won=sent.filter(r=>r.result?.tier).length,button=(text:string,run:()=>void,main=true)=><button type="button" className={cx('aw-b',main&&'is-main')} onClick={run}>{text}</button>;
 if(period.stage==='upcoming')return <section className="aw-box aw-hero is-one"><div className="aw-big"><small>还没开始</small><strong className="is-text">{cnDay(period.opens_at)}开始</strong><p>到时候自动开始，并通知大家。</p></div>{level>=4&&button('看这一期的安排',()=>onArrange(),false)}</section>;
 if(period.stage==='collecting'){
  const same=before?.daily[Math.min((now?.daily.length??1),before.daily.length)-1],gap=same==null?null:sent.length-same;
  const side=!!follow.data&&(follow.owners.length>0||follow.filled.length>0);
  return <section className={cx('aw-box aw-hero',!side&&'is-one is-wide')}><Big title="已提报" n={sent.length} unit="项">{gap!=null&&!(sent.length===0&&same===0)&&<p>{gap?`比 ${Number(before.id.slice(5))} 月同一天${gap>0?'多':'少'} ${Math.abs(gap)} 项`:`和 ${Number(before.id.slice(5))} 月同一天一样多`}</p>}{now&&<Curve now={now} before={before}/>}</Big>{side&&<FollowCard follow={follow} onOpen={onFollow}/>}</section>;
 }
 if(period.stage==='closed')return <section className="aw-box aw-hero is-one"><Big title="一共提报" n={sent.length} unit="项"><p>{headcount(sent.map(r=>({owner:r.owner_name})))} 个人提报，等开始评审。</p></Big>{level>=3&&button('开始评审',onBegin)}</section>;
 if(period.stage==='reviewing'){
  if(!desk)return <section className="aw-box aw-hero is-one"><Big title="一共提报" n={sent.length} unit="项"/>{button('去评审',onReview)}</section>;
  const total=desk.items.length,ready=desk.items.filter(row=>row.review?.ai).length,done=desk.items.filter(allDone).length,waiting=desk.reviewers.filter(p=>p.done<total);
  if(desk.locked_by){const wins=desk.items.filter(row=>['1','2','3'].includes(row.review?.outcome??'')).length;return <section className="aw-box aw-hero is-one"><Big title="获奖名单定了" n={wins} unit={`/ ${total} 项`}><p>还没公布，现在只有评审人能看。</p></Big>{button('去公布',onReview)}</section>;}
  if(ready<total)return <section className="aw-box aw-hero is-one"><Big title="一共提报" n={total} unit="项"><p>AI 正在看，看完 {ready} 项</p></Big>{button('去评审',onReview)}</section>;
  return <section className="aw-box aw-hero"><Big title="都审完的" n={done} unit={`/ ${total} 项`}><div className="aw-bar0"><i style={{width:`${total?done/total*100:0}%`}}/></div>{button('去评审',onReview)}</Big>
   <div className="aw-side"><h3>{waiting.length?`还在等 ${waiting.length} 人`:desk.reviewers.length?'都审完了':'还没选评审人'}</h3><div>{desk.reviewers.map(p=><div key={p.id} className="aw-who0"><span><b>{p.name}</b><small>{p.done<total?`审了 ${p.done} 项，还有 ${total-p.done} 项`:`${total} 项都审完了`}</small></span></div>)}</div></div></section>;
 }
 const talks=air.cases.filter(c=>c.period===period.id&&c.shareOrder!=null).sort((a,b)=>a.shareOrder!-b.shareOrder!),{share}=period,rec=sent.filter(r=>r.result?.recommended).length;
 return <section className="aw-box aw-hero"><Big title="获奖" n={won} unit={`/ ${sent.length} 项`}><ScoreColumns items={sent}/></Big>
  <div className="aw-side"><h3>{share.at?`${cnDay(share.at)}共享会`:'共享会还没安排'}</h3><div><p className="aw-note">{share.at?[share.place,talks.length?`${talks.length} 项上台`:'',share.done?'已经开过了':''].filter(Boolean).join('，'):'定好时间、地点和谁先讲，再通知大家。'}</p>{talks.length?talks.slice(0,2).map((c,i)=><div key={c.id} className="aw-who0"><span><b>{c.name}</b><small>第 {i+1} 个，{c.owner}</small></span></div>):!share.done&&<div className="aw-who0"><span><b>{won} 项获奖{rec>0&&`，${rec} 项推荐`}</b><small>可以请他们来讲</small></span></div>}</div>
   {level>=4&&<div className="aw-foot0"><span/>{button(share.at?'看安排':'安排共享会',()=>onArrange('share'),!share.at)}</div>}</div></section>;
}

function Line({r,published,lack,onOpen}:{r:AirSubmission;published:boolean;lack:string;onOpen:()=>void}){
 const kind=r.result?.main_kind||r.kinds[0],score=r.result?.score;
 return <button type="button" className={cx('aw-item',published&&'is-done')} onClick={onOpen}><span><b>{r.name||'还没写名称'}</b><small>{[r.owner_name,r.owner_department].filter(Boolean).join(' · ')}{kind&&`，${kindShort(kindId(kind))}`}</small></span>
  {published?<><u className="aw-num">{typeof score==='number'?`${score} 分`:''}</u><em>{r.result?.tier||r.result?.recommended?<Tag tier={r.result.tier} rec={r.result.recommended}/>:<small>没获奖</small>}</em></>:<>{lack?<i className="aw-lack">{lack}</i>:<i/>}<u className="aw-num">{r.submitted_at?mmdd(r.submitted_at):'草稿'}</u></>}</button>;
}

type Which='all'|'lack'|'draft'|'win'|'no';
const STEP=60;
/** 全部提报：搜、只看要补的、只看草稿。 */
function AllPane({title,period,items,lackOf,start,onOpen,onClose}:{title:string;period:AirPeriod;items:AirSubmission[];lackOf:(id:string)=>string;start:string;onOpen:(r:AirSubmission)=>void;onClose:()=>void}){
 const [find,setFind]=useState(start),[which,setWhich]=useState<Which>('all'),[limit,setLimit]=useState(STEP),published=period.stage==='published',q=find.trim().toLowerCase();
 const of:Record<Which,AirSubmission[]>={all:items.filter(r=>r.status==='submitted'),lack:items.filter(r=>lackOf(r.id)),draft:items.filter(r=>r.status==='draft'),win:items.filter(r=>r.result?.tier),no:items.filter(r=>r.status==='submitted'&&!r.result?.tier)};
 const tabs:[Which,string][]=published?[['all','全部'],['win','获奖'],['no','没获奖']]:[['all','全部'],...(of.lack.length?[['lack','要补的'] as [Which,string]]:[]),...(of.draft.length?[['draft','草稿'] as [Which,string]]:[])];
 const rows=of[which].filter(r=>!q||[r.name,r.owner_name,r.owner_department,r.code??''].join('\n').toLowerCase().includes(q));
 return <DialogPane label={title} className="aw-d aw-allof" onClose={onClose} header={close=><><b>{title}</b><em>{period.label}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
  {close=><div className="pane__body aw-body" tabIndex={-1}><div><div className="aw-find0"><label><Search size={18}/><input type="search" placeholder="搜成果、提报人或编号" aria-label="搜成果、提报人或编号" value={find} onChange={e=>{setFind(e.target.value);setLimit(STEP);}}/></label>{tabs.length>1&&<Picks<Which> label="看哪些" on={which} onPick={id=>{setWhich(id);setLimit(STEP);}} options={tabs.map(([id,name])=>({id,label:`${name} ${of[id].length}`}))}/>}</div>
   {rows.length?<div className="aw-items">{rows.slice(0,limit).map(r=><Line key={r.id} r={r} published={published} lack={lackOf(r.id)} onOpen={()=>{close();onOpen(r);}}/>)}{rows.length>limit&&<button type="button" className="aw-more0" onClick={()=>setLimit(n=>n+STEP)}>再看 {Math.min(STEP,rows.length-limit)} 项</button>}</div>
    :<div className="aw-none"><Blank icon={<Search size={24}/>} title="没有符合的提报">换个词试试</Blank></div>}</div></div>}</DialogPane>;
}

export function AdminPage({onOpenCase,onReview}:{onOpenCase:(c:Case)=>void;onReview:()=>void}){
 const air=useAir(),{periods,level}=air,[picked,setPicked]=useState<string|null>(null),[find,setFind]=useState(''),[look,setLook]=useState<string|null>(null),[panel,setPanel]=useState<'qr'|'begin'|null>(null),[settings,setSettings]=useState<{start?:string}|null>(null),{busy,act}=useAct();
 const [center,setCenter]=useState(''),[remind,setRemind]=useState<string|null>(null),[all,setAll]=useState<string|null>(null);
 const now=periods.find(p=>p.id===air.state.period?.id)??periods[0]??null,period=periods.find(p=>p.id===picked)??now,list=useLoad<{period:AirPeriod;items:AirSubmission[]}>(period?`/periods/${period.id}/submissions`:null,periods),loaded=list.data?.period.id===period?.id?list.data:null;
 const published=period?.stage==='published',items=useMemo(()=>(loaded?.items??[]).filter(r=>!published||r.status==='submitted'),[loaded,published]),sent=useMemo(()=>items.filter(r=>r.status==='submitted'),[items]);
 const cover=useLoad<Cover>(period&&period.stage!=='upcoming'?`/periods/${period.id}/coverage`:null,items),follow=useFollow(period,items),people=useLoad<Recipients>(period?.stage==='collecting'?`/periods/${period.id}/recipients`:null);
 const open=(r:AirSubmission)=>{const found=published?air.cases.find(c=>c.id===r.id):undefined;if(found)onOpenCase(found);else setLook(r.id);};
 const create=()=>void act('create','没有建好',async()=>{const made=await createPeriod();setPicked(made.id);setSettings({});});
 const go=(id:string)=>{setPicked(id);setFind('');setCenter('');setRemind(null);setAll(null);};
 const download=(kind:'export.xlsx'|'attachments.zip')=>{const link=document.createElement('a');link.href=exportUrl(period!.id,kind);link.download='';link.click();toast(kind==='export.xlsx'?`正在下载 ${period!.label}提报`:'正在打包，好了会自动下载');};
 if(!period)return <div className="aw"><div className="aw-box aw-none"><Blank icon={<CalendarDays size={24}/>} title="还没有期次" action={level>=4?<button type="button" disabled={!!busy} onClick={create}>新建第一期</button>:undefined}>{level>=4?'建好以后，员工扫码就能提报':'等管理员建好第一期'}</Blank></div></div>;
 const q=find.trim().toLowerCase(),hits=q?items.filter(r=>[r.name,r.owner_name,r.owner_department,r.code??''].join('\n').toLowerCase().includes(q)):[],looking=items.find(r=>r.id===look),ready=period.id===now?.id,waiting=periods.some(p=>p.stage==='upcoming');
 const one=center==='*'?'':center,within=one?sent.filter(r=>cover.data?.places[r.id]===one):sent,sorted=published?[...within].sort((a,b)=>Number(a.result?.tier??9)-Number(b.result?.tier??9)||Number(b.result?.score??0)-Number(a.result?.score??0)):[...within].sort((a,b)=>(b.submitted_at??'').localeCompare(a.submitted_at??''));
 const line=(r:AirSubmission)=><Line key={r.id} r={r} published={!!published} lack={follow.lackOf(r.id)} onOpen={()=>open(r)}/>;
 const menu=[{value:'qr',label:'提报二维码',icon:<QrCode size={20}/>},{value:'export.xlsx',label:'导出 Excel',icon:<Download size={20}/>},{value:'attachments.zip',label:'下载全部附件',icon:<Download size={20}/>},...(ready&&period.stage==='collecting'&&level>=4?[{value:'begin',label:'现在截止，开始评审',icon:<Clock size={20}/>}]:[]),...(level>=4&&!waiting?[{value:'next',label:'新建下一期',icon:<Plus size={20}/>}]:[])];
 const spread=cover.data&&cover.data.totals.departments>0&&<Spread period={period} items={sent} cover={cover.data} scopes={air.state.reuse_scopes} level={level} canSend={!!people.data?.can_send} center={center} onCenter={setCenter}/>;
 const latest=<section><h3 className="aw-head">{one?`${one}的提报`:published?'结果':period.stage==='collecting'?'最新提报':'全部提报'}</h3>{sorted.length?<div className="aw-box aw-items">{sorted.slice(0,5).map(line)}<button type="button" className="aw-more0" aria-haspopup="dialog" onClick={()=>setAll('')}>全部 {sorted.length} 项<ChevronRight size={16}/></button></div>
  :<div className="aw-box aw-none"><Blank icon={<Search size={24}/>} title="还没有人提报">{one?'提醒一下这个中心的部门':period.stage==='upcoming'?`${cnDay(period.opens_at)}开始`:'把二维码发到群里试试'}</Blank></div>}</section>;
 return <div className="aw aw-admin">
  <header className="aw-top0"><PickMenu className="aw-qi" label="选期次" text={periods.some(p=>p.label===period.label&&p.year>period.year)?`${period.year} 年 ${period.label}`:period.label} value={period.id} options={periods.map(p=>({value:p.id,label:p.year===now?.year?p.label:`${p.year} 年 ${p.label}`,note:STAGES[p.stage]}))} onSelect={go}/><span>{q?`找到 ${hits.length} 项`:stageText(period)}</span>
   {!ready&&now&&<button type="button" className="aw-b" onClick={()=>go(now.id)}>回到 {now.label}</button>}<button type="button" className="aw-b aw-plan0" aria-label="这一期的安排" aria-haspopup="dialog" onClick={()=>setSettings({})}><Clock size={18}/><span>这一期的安排</span></button>
   <MoreMenu label="更多操作" className="aw-dots" options={menu} onSelect={kind=>kind==='qr'||kind==='begin'?setPanel(kind):kind==='next'?create():download(kind as 'export.xlsx')}/></header>
  {q?hits.length?<div className="aw-box aw-items">{hits.slice(0,STEP).map(line)}{hits.length>STEP&&<button type="button" className="aw-more0" onClick={()=>setAll(find)}>全部 {hits.length} 项<ChevronRight size={16}/></button>}</div>:<div className="aw-box aw-none"><Blank icon={<Search size={24}/>} title={`没有找到「${find.trim()}」`}>换个名字或提报人试试</Blank></div>
   :list.error?<div className="aw-box aw-none"><Blank icon={<Search size={24}/>} title="没有读出来" action={<button type="button" onClick={list.reload}>再试一次</button>}>{list.error}</Blank></div>
   :loaded&&<><Hero period={period} sent={sent} follow={follow} level={level} onFollow={setRemind} onReview={onReview} onBegin={()=>setPanel('begin')} onArrange={start=>setSettings({start})}/>
    {follow.error&&<p className="aw-note" role="alert">要补材料的没有读出来：{follow.error}</p>}{cover.error&&<p className="aw-note" role="alert">提报情况没有读出来：{cover.error}</p>}
    {period.stage!=='upcoming'&&(published?<>{latest}{spread}</>:<>{spread}{latest}</>)}</>}
  <PageFind placeholder="搜成果或提报人" value={find} onChange={setFind}/>
  {remind!==null&&<FollowPane follow={follow} start={remind} onItem={setLook} onClose={()=>setRemind(null)}/>}
  {all!==null&&<AllPane title={one&&!all?`${one}的提报`:'全部提报'} period={period} items={one&&!all?items.filter(r=>cover.data?.places[r.id]===one):items} lackOf={follow.lackOf} start={all} onOpen={open} onClose={()=>setAll(null)}/>}
  {panel==='qr'&&<QrPanel onClose={()=>setPanel(null)}/>}{panel==='begin'&&<BeginPanel period={period} onClose={()=>setPanel(null)} onDone={()=>{setPanel(null);onReview();}}/>}
  {settings&&<SettingsPane key={period.id} period={period} start={settings.start} onNext={go} onBegin={()=>{setSettings(null);setPanel('begin');}} onClose={()=>setSettings(null)}/>}
  {looking&&<ItemPane m={looking} state={air.state} onClose={()=>setLook(null)}/>}
 </div>;
}
