// AI成果共享：案例库（卡片／列表）、成果详情、截图查看、分享 PPT 入口。数据来自 airesultsData，外观沿用设计预览。
import {lazy,memo,startTransition,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState,type ComponentType,type CSSProperties,type ReactNode} from 'react';
import {SlidersHorizontal,Presentation,ClipboardCheck,ArrowLeft,ArrowRight,Check,ChevronLeft,ChevronRight,ChevronDown,ChevronUp,Download,FileText,FileUp,Inbox,LayoutGrid,List,Search,Upload,X,UserRound,UsersRound,Lightbulb,Image as ImageIcon,TriangleAlert,ListChecks,Quote,ChartNoAxesColumn,MessageSquareText,Paperclip,PenLine,SearchCheck} from 'lucide-react';
import {HelpHint} from '../components/HelpHint';
import {SegmentedControl} from '../components/SegmentedControl';
import {Drawer} from '../components/Drawer';
import {useSheetMode} from '../components/sheet';
import ImagePreview from '../chat/ImagePreview';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {LedgerPagination} from '../components/LedgerPagination';
import {EmptyState} from '../components/WorkbenchLayout';
import './airesults.css';
import {toPlaybook} from './airesultsPlaybook';
import {attachmentUrl,loadAir,periodLabel,shortTime,uploadAttachment,useAir} from './airesultsData';
import {Case,Role,casesOf,pic,tierClass,toggleRec,isRec,RecMark,Tier,ScoreGuide,briefOf,LIB_FORMS,mainForm,inGroup,SHOT_DWELL,CardTag} from './airesultsCommon';

/* ---------- 现场分享与分享 PPT：都从成果数据派生 ---------- */
// 现场分享在期次设置里另外挑选，可以包含未获奖的推荐成果；shareOrder 即上台顺序
export const isShared=(c:Case)=>c.shareOrder!=null;
/** 某一期上台分享的成果，按上台顺序排。 */
export const sharedOf=(period:string):Case[]=>casesOf(period).filter(isShared).sort((a,b)=>a.shareOrder!-b.shareOrder!);
/** 已上传分享 PPT。 */
export const hasDeck=(c:Case)=>c.decks.length>0;
export type Deck=Case['decks'][number];
// PPT 预览抽屉连同资料空间的预览样式单独打包，点开时才加载，不拖慢案例库首屏
// 改案例介绍只有评审人用，点开时才加载
const DeckReader=lazy(()=>import('./airesultsDeck').then(m=>({default:m.DeckReader})));
const CaseRecords=lazy(()=>import('./airesultsReviewRecord').then(module=>({default:module.CaseRecords})));
const fileSize=(bytes:number)=>bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.max(1,Math.round(bytes/1024))+' KB';
// 评审人未获奖成果的内部状态（如候补）；员工拿不到这个字段，也不显示

// 卡片分批渲染：先出一屏，其余在后续空闲帧补齐。外观和顺序不变，打开案例库时不必等全部卡片一起排版。
// 只在换期次或筛选条件时从头分批；数据刷新（如点推荐）保留已渲染的卡片，不会让滚动位置跳动。
const FIRST_CARDS=24, NEXT_CARDS=48;
function useStagedCount(total:number,key:string){
 const [state,setState]=useState({key,count:FIRST_CARDS});
 const count=state.key===key?state.count:FIRST_CARDS;
 if(state.key!==key)setState({key,count:FIRST_CARDS});
 useEffect(()=>{
  if(count>=total)return;
  const timer=setTimeout(()=>startTransition(()=>setState(s=>s.key===key?{key,count:s.count+NEXT_CARDS}:s)),0);
  return ()=>clearTimeout(timer);
 },[count,total,key]);
 return Math.min(count,total);
}

export const CaseCard=memo(function CaseCard({c,role,onOpen,motion,i=0}:{c:Case;role:Role;onOpen:(c:Case)=>void;motion?:'enter'|'new';i?:number}){
 const [hot,setHot]=useState(false), [seen,setSeen]=useState(false), [k,setK]=useState(0);
 // 只在悬停轮播时才查减少动态效果，免得首屏 200 张卡片各查一次
 useEffect(()=>{if(!hot||c.pics.length<2||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const t=setInterval(()=>setK(v=>(v+1)%c.pics.length),SHOT_DWELL);return ()=>clearInterval(t);},[hot,c.pics.length]);
 const on=()=>{setHot(true);setSeen(true);}, off=()=>{setHot(false);setK(0);};
 const [pain,change]=briefOf(c), main=mainForm(c), I=main.icon;
 return <button type="button" className={'air-card air-case'+(motion?' is-'+motion:'')} style={motion==='enter'?{'--i':i} as CSSProperties:undefined} data-hot={hot||undefined} onClick={()=>onOpen(c)} onMouseEnter={on} onMouseLeave={off} onFocus={on} onBlur={off}>
  <span className={'air-case__cover'+(c.tier?' is-hl':'')}>
   <I className="air-case__mark" size={48} strokeWidth={1.25} aria-hidden="true"/>{/* ds-allow: 封面类型水印，装饰插画，同空状态插画 48px */}
   <span className="air-case__top"><span className="air-tiergroup"><CardTag c={c}/><RecMark c={c}/></span>{isShared(c)&&<span className="air-chip air-chip--share"><Presentation size={14} strokeWidth={1.75} aria-hidden="true"/>分享</span>}</span>
   <span className="air-case__brief">
    <span className="air-case__line"><i>原来</i><span>{pain}</span></span>
    <span className="air-case__line air-case__line--now"><i>现在</i><strong>{change}</strong></span>
   </span>
   {seen&&c.pics.length>0&&<span className="air-case__shots" aria-hidden="true">
    {c.pics.map((p,n)=><img key={p.src} src={pic(p.src)} alt="" data-on={n===k||undefined}/>)}
    {c.pics.length>1&&<span className="air-case__dots">{c.pics.map((p,n)=><i key={p.src} data-on={n===k||undefined}/>)}</span>}
   </span>}
  </span>
  <span className="air-case__body">
   <strong className="air-case__name">{c.name}</strong>
   <span className="air-case__foot">
    <span className="air-case__who">{c.dept} · {c.owner}</span>
    {role==='评审人'&&c.score!=null&&<span className="air-score num">{c.score} 分</span>}
    <span className="air-case__form"><I size={14} strokeWidth={1.75} aria-hidden="true"/>{main.key}</span>
   </span>
  </span>
 </button>;
});
// 列表视图：比卡片更密，但保留「现在」一句和成效，方便横向比较
export type ListSort='名次'|'成果'|'类型'|'提报人'|'档位'|'得分';
export const TIER_ORDER=(c:Case)=>c.tier?c.tier-1:isRec(c)?3:4;
export function CaseList({list,role,onOpen,openId,grouped,motionOf}:{list:Case[];role:Role;onOpen:(c:Case)=>void;openId?:string;grouped:boolean;motionOf:(id:string,n:number)=>string|undefined}){
 const [sort,setSort]=useState<ListSort>('名次');const [desc,setDesc]=useState(false);
 const [pageSize,setPageSize]=useState(15);const [page,setPage]=useState(1);
 useEffect(()=>{setPage(1);},[list,sort,desc,pageSize]);
 const frameRef=useRef<HTMLDivElement>(null);
 // 表头吸在页头下方：页面在 main 里滚动，页头 sticky 高度随宽度变化，量出来写进 --air-sticky-top
 useEffect(()=>{const head=document.querySelector<HTMLElement>('.screen-header');const el=frameRef.current;if(!head||!el)return;const set=()=>el.style.setProperty('--air-sticky-top',head.getBoundingClientRect().height+'px');set();const ro=new ResizeObserver(set);ro.observe(head);return ()=>ro.disconnect();},[]);
 const goPage=(n:number)=>{setPage(n);frameRef.current?.closest('.air-listwrap')?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});};
 const key=(c:Case):string|number=>sort==='成果'?c.name:sort==='类型'?mainForm(c).key:sort==='提报人'?c.owner:sort==='档位'?TIER_ORDER(c)*100+c.rank:sort==='得分'?-(c.score??-1):c.rank;
 const rows=sort==='名次'?list:[...list].sort((a,b)=>{const x=key(a),y=key(b);const v=typeof x==='string'?x.localeCompare(y as string,'zh'):(x as number)-(y as number);return desc?-v:v;});
 const sortBy=(k:ListSort)=>{if(sort===k){if(desc){setSort('名次');setDesc(false);}else setDesc(true);}else{setSort(k);setDesc(false);}};
 const Th=({k,children,className=''}:{k:ListSort;children:ReactNode;className?:string})=><th className={className} aria-sort={sort===k?(desc?'descending':'ascending'):undefined}><button type="button" className={'air-list__sort'+(sort===k?' is-on':'')} onClick={()=>sortBy(k)}>{children}{sort===k?(desc?<ChevronDown size={14} strokeWidth={1.75} aria-hidden="true"/>:<ChevronUp size={14} strokeWidth={1.75} aria-hidden="true"/>):null}</button></th>;
 const pages=Math.max(1,Math.ceil(rows.length/pageSize));const cur=Math.min(page,pages);
 const pageRows=rows.slice((cur-1)*pageSize,cur*pageSize);
 const groups:[string,Case[]][]=grouped&&sort==='名次'?['一档','二档','三档'].map(g=>[g,pageRows.filter(c=>c.tier&&c.group===g)] as [string,Case[]]).filter(([,x])=>x.length):[['',pageRows]];
 const pager=rows.length>10&&<LedgerPagination total={rows.length} page={cur} pageSize={pageSize} onPageChange={goPage}>
  <WorkbenchOptionMenu className="air-pagesize" label="每页条数" value={String(pageSize)} options={[10,15,20].map(n=>({value:String(n),label:'每页 '+n+' 条'}))} onSelect={v=>setPageSize(Number(v))} display={<>每页 {pageSize} 条</>}/>
 </LedgerPagination>;
 const open=(e:React.KeyboardEvent,c:Case)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOpen(c);}};
 const cols=role==='评审人'?6:5;let idx=0;
 const Tags=({c}:{c:Case})=>{const tagged=Boolean(c.tier)||isRec(c);
  return <span className="air-list__tier">{tagged&&<Tier c={c}/>}{isShared(c)&&<span className="air-list__share" title="现场分享"><Presentation size={14} strokeWidth={1.75} aria-label="现场分享"/></span>}{!tagged&&!isShared(c)&&<span className="air-muted">—</span>}</span>;};
 return <div className="air-listwrap">
  <div className="air-list-frame air-viewfade" ref={frameRef}>
   <table className="air-list">
    <colgroup><col className="air-list__c-name"/><col className="air-list__c-type"/><col className="air-list__c-who"/><col className="air-list__c-tier"/>{role==='评审人'&&<col className="air-list__c-score"/>}<col className="air-list__c-go"/></colgroup>
    <thead><tr><Th k="成果">成果</Th><Th k="类型">成果类型</Th><Th k="提报人">提报人</Th><Th k="档位">档位</Th>{role==='评审人'&&<Th k="得分" className="num">得分</Th>}<th aria-hidden="true"/></tr></thead>
    {groups.map(([g,items])=><tbody key={g||'all'}>
     {g&&<tr className="air-list__group"><th colSpan={cols} scope="colgroup"><span className={tierClass(g)}>{g}</span><span className="num">{rows.filter(c=>c.tier&&c.group===g).length} 项</span></th></tr>}
     {items.map(c=>{const [,now]=briefOf(c);const F=mainForm(c),I=F.icon;const m=motionOf(c.id,idx++);
      return <tr key={c.id} className={(c.id===openId?'is-open ':'')+(m?'is-'+m:'')} style={m==='enter'?{'--i':idx-1} as CSSProperties:undefined} tabIndex={0} onClick={()=>onOpen(c)} onKeyDown={e=>open(e,c)} aria-label={'打开 '+c.name}>
       <td><strong className="air-list__name">{c.name}</strong><span className="air-list__now">{now}</span></td>
       <td><span className="air-list__type"><I size={14} strokeWidth={1.75} aria-hidden="true"/>{F.key}</span></td>
       <td><span className="air-list__who">{c.owner}<small> · {c.dept}</small></span></td>
       <td><Tags c={c}/></td>
       {role==='评审人'&&<td className="num">{c.score??'—'}</td>}
       <td className="air-list__go"><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></td>
      </tr>;})}
    </tbody>)}
   </table>
   {pager}
  </div>
  {/* 手机：每条一行，排序收进菜单 */}
  <div className="air-mlist air-viewfade">
   <div className="air-mlist__bar"><WorkbenchOptionMenu className="air-mlist__sort" label="排序" value={sort} options={(['名次','成果','类型','提报人','档位',...(role==='评审人'?['得分']:[])] as ListSort[]).map(k=>({value:k,label:k==='名次'?'默认':'按'+k}))} onSelect={v=>{setSort(v as ListSort);setDesc(false);}} display={<>排序：{sort==='名次'?'默认':sort}</>}/></div>
   {groups.map(([g,items])=><section key={g||'all'} aria-label={g||'成果列表'}>
    {g&&<h3 className="air-mlist__group"><span className={tierClass(g)}>{g}</span><span className="num">{rows.filter(c=>c.tier&&c.group===g).length} 项</span></h3>}
    <ul>{items.map(c=>{const [,now]=briefOf(c);const F=mainForm(c);return <li key={c.id}><button type="button" className={'air-mlist__row'+(c.id===openId?' is-open':'')} onClick={()=>onOpen(c)}>
     <span className="air-mlist__head"><strong>{c.name}</strong><Tags c={c}/></span>
     <span className="air-mlist__now">{now}</span>
     <span className="air-mlist__meta"><span>{F.key} · {c.owner} · {c.dept}</span></span>
    </button></li>;})}</ul>
   </section>)}
   {pager&&<div className="air-mlist__pager">{pager}</div>}
  </div>
 </div>;
}
export function CaseLibrary({role,initialTier='全部',period,onPeriod,onOpen,onSubmit,openId}:{role:Role;initialTier?:string;period:string;onPeriod:(p:string)=>void;onOpen:(c:Case)=>void;onSubmit:()=>void;openId?:string}){
 const air=useAir();
 const periods=air.casePeriods;
 // 传进来的期次不在案例库里（还没选，或那一期没有成果）时看最新一期
 const cur=periods.find(p=>p.id===period)??periods[0];
 const pid=cur?.id??'';
 const [view,setView]=useState<'卡片'|'列表'>('卡片');
 // 档位只分 全部／获奖／推荐；「现场分享」与档位无关，单独作为开关筛选（概览「全部分享」进来时预先打开）
 const [tier,setTier]=useState<'全部'|'获奖'|'推荐'>(initialTier==='获奖'||initialTier==='推荐'?initialTier:'全部');
 const [shareOnly,setShareOnly]=useState(initialTier==='分享');
 // 手机上只留搜索和类型横滑条；视图、档位、现场分享收进「筛选」底部面板。
 const phone=useSheetMode();
 const [filtersOpen,setFiltersOpen]=useState(false);
 const [query,setQuery]=useState('');
 const [form,setForm]=useState('');
 const [guide,setGuide]=useState(false);
 const q=query.trim();
 const all=useMemo(()=>air.cases.filter(c=>c.period===pid),[air.cases,pid]);
 // base：除成果类型外的条件；分类卡数量按 base 计算，点之前就知道还剩几项
 const base=useMemo(()=>all.filter(c=>(tier==='全部'||(tier==='获奖'?Boolean(c.tier):isRec(c)))&&(!shareOnly||isShared(c))&&(!q||(c.name+c.dept+c.owner+c.kinds.join('')+c.forms+briefOf(c).join('')).includes(q))),[all,tier,shareOnly,q]);
 const list=useMemo(()=>base.filter(c=>!form||inGroup(c,form)).sort((a,b)=>shareOnly?a.shareOrder!-b.shareOrder!:a.rank-b.rank),[base,form,shareOnly]);
 const formCount=(k:string)=>base.filter(c=>inGroup(c,k)).length;
 // 已生效的筛选条件：逐个可去掉，也可一键清除（不含期次与视图）
 const active:[string,()=>void][]=[
  ...(form?[[form,()=>setForm('')] as [string,()=>void]]:[]),
  ...(tier!=='全部'?[[tier,()=>setTier('全部')] as [string,()=>void]]:[]),
  ...(shareOnly?[['只看现场分享',()=>setShareOnly(false)] as [string,()=>void]]:[]),
  ...(q?[['搜索「'+q+'」',()=>setQuery('')] as [string,()=>void]]:[]),
 ];
 const clearAll=()=>{setForm('');setTier('全部');setShareOnly(false);setQuery('');};
 const staged=useStagedCount(list.length,[pid,form,tier,shareOnly,q,view].join('|'));
 const seenRef=useRef<Set<string>|null>(null);const prevIds=seenRef.current;
 useEffect(()=>{seenRef.current=new Set(list.map(c=>c.id));},[list]);
 const cardMotion=(id:string,n:number):'enter'|'new'|undefined=>prevIds===null?(n<12?'enter':undefined):prevIds.has(id)?undefined:'new';
 // 去掉单个条件：标签先淡出 140ms 再生效；减少动态效果时立即生效
 const [leaving,setLeaving]=useState('');
 const dropChip=(key:string,off:()=>void)=>{if(matchMedia('(prefers-reduced-motion: reduce)').matches){off();return;}setLeaving(key);setTimeout(()=>{off();setLeaving('');},140);};
 // 还没有任何一期公布结果：案例库是空的
 if(!cur)return <div className="air-page"><div className="air-collecting">
  <EmptyState icon={Inbox} title="案例库还没有成果">每期评审结果公布后，成果会出现在这里。<div className="air-collecting__actions"><button type="button" className="primary-button" onClick={onSubmit}><FileUp size={16} strokeWidth={1.75}/>提报成果</button></div></EmptyState>
 </div></div>;
 const tierCounts=['一档','二档','三档'].map(g=>[g,list.filter(c=>c.tier&&c.group===g).length] as const).filter(([,n])=>n).map(([g,n])=>g+' '+n+' 项').join(' · ');
 return <div className="air-page">
  <div className="air-libfilters">
   {/* 标题行：期次决定看哪一期的案例库，高于其他筛选 */}
   <div className="air-libhead">
    <WorkbenchOptionMenu className="air-libperiod" label="选择期次" value={pid} options={periods.map(p=>({value:p.id,label:p.year+' 年 '+periodLabel(p.id)}))} onSelect={v=>onPeriod(v)} display={<><span className="air-libcount__long">{cur.year} 年 </span>{periodLabel(pid)}</>}/>
    <span className="air-libcount">共 <b className="num">{list.length}</b> 项<span className="air-libcount__long">成果</span></span>
    <span className="air-toolbar__spacer"/>
    <button type="button" className="air-count__link" onClick={()=>setGuide(true)}><ClipboardCheck size={14} strokeWidth={1.75} aria-hidden="true"/>评分口径</button>
   </div>
   <div className="air-types" role="group" aria-label="按成果类型筛选">
    <button type="button" className="air-type air-type--all" aria-pressed={!form} onClick={()=>setForm('')}>
     <span className="air-type__icon"><LayoutGrid size={20} strokeWidth={1.75} aria-hidden="true"/></span>
     <span className="air-type__name">全部</span><span className="air-type__count num">{base.length}</span>
    </button>
    {LIB_FORMS.map(({key:k,icon:I})=>{const n=formCount(k);return <button type="button" key={k} className="air-type" aria-pressed={form===k} disabled={!n&&form!==k} onClick={()=>setForm(form===k?'':k)}>
     <span className="air-type__icon"><I size={20} strokeWidth={1.75} aria-hidden="true"/></span>
     <span className="air-type__name">{k}</span><span className="air-type__count num">{n}</span>
    </button>;})}
   </div>
   <div className="air-toolbar air-toolbar--lib">
    <label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索成果、部门、提报人或做法" aria-label="搜索成果"/></label>
    {phone?<button type="button" className="air-filterbtn" aria-haspopup="dialog" data-on={tier!=='全部'||shareOnly||view!=='卡片'||undefined} onClick={()=>setFiltersOpen(true)}><SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden="true"/>筛选</button>:<>
    <span className="air-viewtoggle"><SegmentedControl value={view} options={['卡片','列表'] as const} onChange={setView} label="视图" renderOption={o=>o==='卡片'?<LayoutGrid size={16} strokeWidth={1.75} aria-label="卡片视图"/>:<List size={16} strokeWidth={1.75} aria-label="列表视图"/>}/></span>
    <span className="air-tierseg" data-on={tier!=='全部'||undefined}><SegmentedControl value={tier} options={['全部','获奖','推荐'] as const} onChange={setTier} label="档位"/></span>
    <button type="button" className="air-sharetoggle" aria-pressed={shareOnly} onClick={()=>setShareOnly(v=>!v)}>{shareOnly?<Check size={16} strokeWidth={1.75} aria-hidden="true"/>:<Presentation size={16} strokeWidth={1.75} aria-hidden="true"/>}只看现场分享</button>
    </>}
   </div>
   {phone&&filtersOpen&&<Drawer title="筛选" closeLabel="关闭筛选" className="air-filter-sheet" onClose={()=>setFiltersOpen(false)}><div className="air-filter-sheet__body">
    <section><h3>视图</h3><span className="air-viewtoggle"><SegmentedControl value={view} options={['卡片','列表'] as const} onChange={setView} label="视图" renderOption={o=>o==='卡片'?<LayoutGrid size={16} strokeWidth={1.75} aria-label="卡片视图"/>:<List size={16} strokeWidth={1.75} aria-label="列表视图"/>}/></span></section>
    <section><h3>档位</h3><span className="air-tierseg" data-on={tier!=='全部'||undefined}><SegmentedControl value={tier} options={['全部','获奖','推荐'] as const} onChange={setTier} label="档位"/></span></section>
    <section><h3>现场分享</h3><button type="button" className="air-sharetoggle" aria-pressed={shareOnly} onClick={()=>setShareOnly(v=>!v)}>{shareOnly?<Check size={16} strokeWidth={1.75} aria-hidden="true"/>:<Presentation size={16} strokeWidth={1.75} aria-hidden="true"/>}只看现场分享</button></section>
   </div></Drawer>}
   <div className="air-libactive-wrap" data-open={active.length>0||undefined} inert={active.length===0||undefined}><div className="air-libactive" aria-live="polite">
    <span className="air-libactive__label">已筛选</span>
    {active.map(([t,off])=>{const key=t.startsWith('搜索')?'搜索':t;return <button type="button" key={key} className={'air-libchip'+(leaving===key?' is-leaving':'')} onClick={()=>dropChip(key,off)} aria-label={'去掉条件：'+t}>{t}<X size={14} strokeWidth={1.75} aria-hidden="true"/></button>;})}
    <button type="button" className="air-libactive__clear" onClick={clearAll}>清除全部</button>
   </div></div>
  </div>
  {list.length===0?<div className="air-collecting">
   {all.length===0?<EmptyState icon={Inbox} title={periodLabel(pid)+'还没有成果'}>这一期的评审结果公布后，成果会出现在这里。</EmptyState>:
   tier==='推荐'&&!all.some(isRec)?<EmptyState icon={Lightbulb} title="还没有推荐的成果">AI小组在成果详情里点「推荐」后，成果会出现在这里。<div className="air-collecting__actions"><button type="button" className="secondary-button" onClick={clearAll}>看全部成果</button></div></EmptyState>:
   <EmptyState icon={Search} title="没有符合条件的成果">当前条件：{active.map(([t])=>t).join(' · ')}。去掉其中一项，或清除全部条件再看。<div className="air-collecting__actions"><button type="button" className="secondary-button" onClick={clearAll}>清除筛选</button></div></EmptyState>}
  </div>:view==='列表'?<CaseList list={list} role={role} onOpen={onOpen} openId={openId} grouped={tier==='获奖'} motionOf={cardMotion}/>
  :tier==='获奖'?<section className="air-awards" aria-label="本期获奖">
   <header><h2>{periodLabel(pid)}获奖成果</h2><p>{tierCounts}，共 {new Set(list.map(c=>c.owner)).size} 人</p></header>
   <div className="air-awards__row">{list.map(c=><button type="button" key={c.id} className="air-award" onClick={()=>onOpen(c)}>
    <Tier c={c}/><strong>{c.name}</strong><span>{c.dept} · {c.owner}</span>
   </button>)}</div>
  </section>
  :<div className="air-grid air-viewfade" key="卡片">{list.slice(0,staged).map((c,n)=><CaseCard key={c.id} c={c} role={role} onOpen={onOpen} motion={cardMotion(c.id,n)} i={n}/>)}</div>}
  {guide&&<ScoreGuide period={pid} onClose={()=>setGuide(false)}/>}
 </div>;
}

// 截图：一次看一张，左右翻页，点图放大
export function ShotViewer({pics,onZoom}:{pics:Case['pics'];onZoom:(src:string)=>void}){
 const [i,setI]=useState(0);const go=(n:number)=>setI(Math.max(0,Math.min(pics.length-1,n)));const p=pics[i];
 return <div className="air-shot" onKeyDown={e=>{if(e.key==='ArrowRight')go(i+1);if(e.key==='ArrowLeft')go(i-1);}}>
  <div className="air-deck__stage air-shot__stage">
   <button type="button" className="air-shot__img" onClick={()=>onZoom(p.src)} aria-label={`放大第 ${i+1} 张截图`}><img src={pic(p.src)} alt={p.label}/></button>
   {pics.length>1&&<><button type="button" className="icon-button air-deck__nav air-deck__nav--prev" aria-label="上一张" disabled={i===0} onClick={()=>go(i-1)}><ArrowLeft size={16} strokeWidth={1.75}/></button>
   <button type="button" className="icon-button air-deck__nav air-deck__nav--next" aria-label="下一张" disabled={i===pics.length-1} onClick={()=>go(i+1)}><ArrowRight size={16} strokeWidth={1.75}/></button>
   <span className="air-shot__count num" aria-live="polite">{i+1} / {pics.length}</span></>}
  </div>
 </div>;
}
// 使用方法原文拆成步骤，只改排版不改字：按换行、分号、句号断开，去掉「使用：」和原有序号；「进入方式：…」这类短标签加粗
export function usageSteps(t:string){
 return t.replace(/([，,])\s*\n/g,"$1").split(/\n|；|;|。(?=.)/).map(x=>x.trim().replace(/^\d+\s*[.、．]\s*/,'').replace(/[。；;，,]$/,'')).filter(x=>x&&!/^使用[:：]?$/.test(x))
  .map(x=>{const m=x.match(/^([^：:"“”]{2,6})[：:](.+)$/);return m?{label:m[1],text:m[2].trim()}:{label:'',text:x};});
}
/** 成果说明：提报人自己写的材料，放最后默认收起；右侧显示截图数量。 */
export function SubmissionNotes({c,onZoom}:{c:Case;onZoom:(src:string)=>void}){
 const steps=usageSteps(c.usage||'');
 return <details className="air-pcard air-fold">
  <summary><span className="air-fold__title">成果说明<HelpHint detail="提报人提交的原始材料：截图、使用方法与交付内容、原做法与使用后变化"/></span>
   <span className={'air-fold__pics'+(c.pics.length?'':' is-empty')} title={c.pics.length?`${c.pics.length} 张截图`:'没有截图'}><ImageIcon size={14} strokeWidth={1.75} aria-hidden="true"/>{c.pics.length?<span className="num">{c.pics.length}</span>:'无'}</span>
   <ChevronRight className="air-fold__chev" size={16} strokeWidth={1.75} aria-hidden="true"/></summary>
  <div className="air-fold__body">
  {c.pics.length>0&&<ShotViewer pics={c.pics} onZoom={onZoom}/>}
  <section className="air-foldsec"><h4><ListChecks size={14} strokeWidth={1.75} aria-hidden="true"/>怎么用</h4>
   {steps.length>1?<ol className="air-usage">{steps.map((x,n)=><li key={n}>{x.label&&<b>{x.label}</b>}{x.text}</li>)}</ol>:<p className="air-pcard__text">{c.usage||'—'}</p>}
  </section>
  {c.origin&&<section className="air-foldsec"><h4><Quote size={14} strokeWidth={1.75} aria-hidden="true"/>提报原文<small>原做法与使用后变化</small></h4>
   <blockquote className="air-verbatim air-quote">{c.origin.trim()}</blockquote>
  </section>}
  </div>
 </details>;
}
export const PIPE_N=4;
/** 修改介绍的界面，点了才下载。 */
export type CaseEditor=ComponentType<{c:Case;onClose:()=>void;restoreFocus:()=>HTMLElement|null}>;
export function CaseDetail({c,role,onClose,loadEditor}:{c:Case;role:Role;onClose:()=>void;loadEditor?:()=>Promise<CaseEditor>}){
 const air=useAir();
 const [zoom,setZoom]=useState<string|null>(null);
 const [scene,setScene]=useState(0);
 const [pipeAt,setPipeAt]=useState(0);const [pipeDir,setPipeDir]=useState<'next'|'prev'|''>('');
 // 详情和编辑在同一个侧栏位置直接换：先把编辑器取回来再换，正在看的那张卡片留在原处
 const origin=useRef(document.activeElement as HTMLElement|null);const place=useRef<{card:number;top:number}|null>(null);const [swapped,setSwapped]=useState(false);
 const [Editor,setEditor]=useState<CaseEditor|null>(null);
 const swapTo=(next:CaseEditor|null)=>{
  const body=document.querySelector('dialog.air-drawer[open] .air-detail')?.parentElement,top=body?.getBoundingClientRect().top??0;
  const cards=[...body?.querySelectorAll('.air-pcard')??[]],y=cards.map(x=>x.getBoundingClientRect().top-top),first=y.findIndex(v=>v>=0&&v<(body?.clientHeight??0)/2),card=first>=0?first:y.filter(v=>v<0).length-1;
  place.current=body?.scrollTop&&card>=0?{card,top:y[card]}:null;setSwapped(true);setEditor(()=>next);};
 const edit=()=>void loadEditor?.().then(swapTo,e=>setEditor(()=>{throw e;}));
 useLayoutEffect(()=>{const at=place.current;place.current=null;if(!at)return;
  const body=document.querySelector('dialog.air-drawer[open] .air-detail')?.parentElement,card=body?.querySelectorAll('.air-pcard')[at.card];
  if(body&&card)body.scrollTop+=card.getBoundingClientRect().top-body.getBoundingClientRect().top-at.top;},[Editor]);
 const [recBusy,setRecBusy]=useState(false);const [recError,setRecError]=useState('');
 const movePipe=(d:1|-1)=>{setPipeDir(d>0?'next':'prev');setPipeAt(v=>v+d);};
 useEffect(()=>{setScene(0);setPipeAt(0);setPipeDir('');setRecError('');},[c.id]);
 const rec=async()=>{
  if(recBusy)return;
  setRecBusy(true);setRecError('');
  try{await toggleRec(c);}
  catch(e){setRecError(e instanceof Error?e.message:'保存失败');}
  finally{setRecBusy(false);}
 };
 const canEdit=role==='评审人'&&air.casePeriods.find(p=>p.id===c.period)?.stage==='published';
 const dims=c.rubric.map(r=>{const m=r.match(/^(.*) (\d+(?:\.\d+)?)\/(\d+)$/);return m?{name:m[1],got:+m[2],max:+m[3]}:null}).filter(Boolean) as {name:string;got:number;max:number}[];
 const shared=isShared(c);const [looked,setLooked]=useState(false);
 const [deck,setDeck]=useState<Deck|null>(null);
 if(Editor)return <Editor c={c} onClose={()=>swapTo(null)} restoreFocus={()=>origin.current}/>;
 const pb=toPlaybook(c.playbook);const sc=pb?(pb.scenes[scene]??pb.scenes[0]):undefined;const cover=c.playbook?.cover;const [before,after]=briefOf(c);const F=mainForm(c);
 return <><Drawer title={c.name} label="成果详情" still={swapped?'enter':undefined} restoreFocus={()=>origin.current} onClose={onClose} className={swapped?'air-drawer air-swap':'air-drawer'} titleAction={role==='评审人'&&<>{canEdit&&<button type="button" className="air-recbtn" onClick={edit}><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/>修改介绍</button>}<button type="button" className="air-recbtn" aria-pressed={c.rec} aria-busy={recBusy||undefined} title={c.rec?'点击取消推荐':'推荐到案例库，员工可按「推荐」筛到'} onClick={()=>void rec()}><span className="air-recbtn__icon" key={c.rec?'on':'off'}>{c.rec?<Check size={14} strokeWidth={1.75} aria-hidden="true"/>:<Lightbulb size={14} strokeWidth={1.75} aria-hidden="true"/>}</span>{c.rec?'已推荐':'推荐'}</button></>}>
  <div className="air-detail air-detail--cards">
   {recError&&<p className="air-muted air-errtext" role="alert">推荐没有保存：{recError}</p>}
   <section className="air-pcard"><h3>成果概览<span className="air-pcard__tags">{shared&&<span className="air-chip air-chip--share"><Presentation size={14} strokeWidth={1.75} aria-hidden="true"/>分享</span>}<span className="air-tiergroup"><CardTag c={c}/><RecMark c={c}/></span></span></h3>
    <dl className="air-facts3">
     <div><dt><F.icon size={14} strokeWidth={1.75} aria-hidden="true"/>成果类型</dt><dd>{F.key}</dd></div>
     <div><dt><UserRound size={14} strokeWidth={1.75} aria-hidden="true"/>提报人</dt><dd>{c.owner}<small>{c.dept}</small></dd></div>
     <div><dt><UsersRound size={14} strokeWidth={1.75} aria-hidden="true"/>使用范围</dt><dd>{c.declared||'—'}</dd></div>
    </dl>
    <div className="air-detail-story">
     <dl className="air-before-after"><div><dt>原来</dt><dd>{before}</dd></div><div><dt>现在</dt><dd>{after}</dd></div>{cover?.fig&&<div className="air-detail__figrow"><dt>成效</dt><dd><span className="air-detail__fig"><b className="num">{cover.fig}</b>{cover.unit?' '+cover.unit:''}</span>{cover.note&&<small>{cover.note}</small>}</dd></div>}</dl>
     {cover&&!pb&&cover.flow?.length>0&&<div className="air-detail-flow"><span className="air-detail-flow__label">使用流程</span><span className="air-cover__flow">{cover.flow.map((x,n)=><span key={n} className="air-cover__step">{n>0&&<ArrowRight className="air-cover__arrow" size={14} strokeWidth={1.75}/>}<span>{x}</span></span>)}</span></div>}
    </div>
   </section>
   {/* 案例分享 PPT 入口：写法同技能详情里的「技能说明 · SKILL.md」；有上传的文件才显示，点开在抽屉里逐页预览 */}
   {c.decks.map(d=><button type="button" key={d.id} className="air-pptlink" aria-haspopup="dialog" onClick={()=>setDeck(d)}><Presentation size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>查看案例分享 PPT</strong><small>{d.filename} · <span className="num">{fileSize(d.size)}</span></small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>)}
   {pb&&<>
   <section className="air-pcard"><h3>实现思路</h3>
    {pb.summary&&<p className="air-pcard__text">{pb.summary}</p>}
    <div className="air-pipewrap" data-paged={pb.nodes.length>PIPE_N||undefined}>
     <ol className="air-pipe" aria-label="处理流程" key={pipeAt} data-move={pipeDir||undefined}>{pb.nodes.map((x,n)=><li key={n} className={(x.human?'is-human ':'')+(n<pipeAt||n>=pipeAt+PIPE_N?'is-off':'')}>
      <span className="air-pipe__icon"><x.icon size={18} strokeWidth={1.75} aria-hidden="true"/></span>
      <strong>{x.title}</strong><small>{x.tag}</small>
     </li>)}</ol>
     {pb.nodes.length>PIPE_N&&<div className="air-pipe__pager">
      <button type="button" className="air-pipe__nav air-pipe__nav--prev" aria-label="上一步" disabled={pipeAt===0} onClick={()=>movePipe(-1)}><ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true"/></button>
      <span className="air-pipe__count">第 <b className="num">{pipeAt+1}–{pipeAt+PIPE_N}</b> 步，共 {pb.nodes.length} 步</span>
      <button type="button" className="air-pipe__nav air-pipe__nav--next" aria-label="下一步" disabled={pipeAt+PIPE_N>=pb.nodes.length} onClick={()=>movePipe(1)}><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>
     </div>}
    </div>
   </section>
   {(pb.pattern||sc||pb.watch)&&<section className="air-pcard air-reuse"><h3><Lightbulb size={16} strokeWidth={1.75} aria-hidden="true"/>怎么借鉴</h3>
    {pb.pattern&&<p className="air-pcard__text">{pb.pattern}</p>}
    {sc&&<div className="air-migrate">
     <div className="air-migrate__scenes" role="group" aria-label="迁移到">{pb.scenes.map((x,n)=><button type="button" key={x.name} aria-pressed={x===sc} onClick={()=>setScene(n)}>{x.name}</button>)}</div>
     <table className="air-migrate__table">
      <thead><tr><th scope="col"><span className="sr-only">环节</span></th><th scope="col">本成果</th><th scope="col">迁移到「{sc.name}」</th></tr></thead>
      <tbody>{pb.nodes.map((x,n)=>{const to=sc.cells[n]||'';return <tr key={n} className={to?'':'is-same'}>
       <th scope="row"><x.icon size={14} strokeWidth={1.75} aria-hidden="true"/>{x.step}</th>
       <td>{x.cur}</td>
       <td><span className="air-migrate__val" key={sc.name}>{to?<><ArrowRight size={14} strokeWidth={1.75} aria-hidden="true"/>{to}</>:<span className="air-migrate__same">不变</span>}</span></td>
      </tr>;})}</tbody>
     </table>
    </div>}
    {pb.watch&&<div className="air-reuse__foot">
     <span className="air-reuse__watch"><TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true"/>{pb.watch}</span>
    </div>}
   </section>}
   </>}
   <SubmissionNotes c={c} onZoom={setZoom}/>
   {/* 评审信息默认收起：标题行先放分数小卡片，展开看各维度得分和评语 */}
   {role==='评审人'&&<details className="air-pcard air-fold air-review" onToggle={e=>{if(e.currentTarget.open)setLooked(true);}}>
    <summary><span className="air-fold__title">评审信息</span>
     <span className="air-fold__pics air-review__chip" title={`${c.score??'—'} 分，第 ${c.rank} 名`}><b className="num">{c.score??'—'}</b>分 · 第 <span className="num">{c.rank}</span> 名</span>
     <small className="air-review__who">仅评审人可见</small>
     <ChevronRight className="air-fold__chev" size={16} strokeWidth={1.75} aria-hidden="true"/></summary>
    <div className="air-fold__body">
    {c.edited&&<p className="air-muted">案例介绍最近由{c.edited.by||'已停用的账号'}在 <span className="num">{shortTime(c.edited.at)}</span> 改过</p>}
    {dims.length>0&&<section className="air-foldsec"><h4><ChartNoAxesColumn size={14} strokeWidth={1.75} aria-hidden="true"/>各维度得分</h4>
     <div className="air-bars">{dims.map(d=><div key={d.name}><span>{d.name}</span><div className="air-bar"><i style={{width:`${d.got/d.max*100}%`}}/></div><span className="num">{d.got}/{d.max}</span></div>)}</div>
    </section>}
    {!cover&&c.why&&<section className="air-foldsec"><h4><SearchCheck size={14} strokeWidth={1.75} aria-hidden="true"/>核实情况</h4><p className="air-pcard__text">{c.why}</p></section>}
    {c.decision&&<section className="air-foldsec"><h4><MessageSquareText size={14} strokeWidth={1.75} aria-hidden="true"/>评语</h4><p className="air-pcard__text air-review__said">{c.decision}</p></section>}
    {looked&&<Suspense fallback={null}><CaseRecords id={c.id}/></Suspense>}
    {c.files.length>0&&<section className="air-foldsec"><h4><Paperclip size={14} strokeWidth={1.75} aria-hidden="true"/>成果文件与佐证材料<small className="num">{c.files.length} 个</small></h4><ul className="air-files">{c.files.map(f=><li key={f.id}><FileText size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>{f.filename}</strong><small className="num">{fileSize(f.size)}</small></span><a className="icon-button" href={attachmentUrl(f.id,true)} download={f.filename} aria-label={'下载 '+f.filename} title="下载"><Download size={16} strokeWidth={1.75} aria-hidden="true"/></a></li>)}</ul></section>}
    </div>
   </details>}
  </div>
 </Drawer>
 {/* 截图放大：复用对话里的图片预览（同一项的截图连着看，滚轮放大） */}
 {deck&&<Suspense fallback={null}><DeckReader c={c} deck={deck} onClose={()=>setDeck(null)}/></Suspense>}
 {zoom&&<ImagePreview src={pic(zoom)} alt={c.pics.find(p=>p.src===zoom)?.label??'截图'} images={c.pics.map(p=>({src:pic(p.src),alt:p.label}))} onClose={()=>setZoom(null)}/>}
 </>;
}
