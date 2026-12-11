import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Pause,Play,Presentation,ClipboardCheck,Megaphone,LayoutDashboard,ArrowLeft,ArrowRight,BookOpen,CalendarDays,Check,ChevronLeft,Clock,ChevronRight,CircleAlert,ClipboardList,Download,FileText,FileUp,FolderKanban,ImagePlus,Inbox,LayoutGrid,Library,Link2,List,PanelsTopLeft,PenLine,Plus,Puzzle,QrCode,Search,Send,Settings,Trophy,Upload,Users,X} from 'lucide-react';
import {BrandMark} from '../../src/components/BrandMark';
import {HelpHint} from '../../src/components/HelpHint';
import {ProjectMark} from '../../src/components/ProjectMark';
import {LibraryBig,MessageCircle,ChevronDown,ChevronUp,CircleHelp,Construction,Building2} from 'lucide-react';
import {GitCompareArrows,CalendarCheck,FlaskConical,SquareKanban,Droplets,ScanSearch,ReceiptText,Handshake,RefreshCw,Package,type LucideIcon} from 'lucide-react';
import {LibraryIcon} from '../../src/components/FileIcons';
import {TopBar} from '../../src/components/TopBar';
import {SegmentedControl} from '../../src/components/SegmentedControl';
import {Drawer} from '../../src/components/Drawer';
import {WorkbenchOptionMenu} from '../../src/components/WorkbenchMenus';
import {EmptyState,FormFooter} from '../../src/components/WorkbenchLayout';
import '../../src/styles.css';
import './preview.css';
// Design-only fixtures, extracted locally from the November review file; not committed.
import data from '../../.scratch/ai-results-1211/cases.json';

type Case=typeof data.cases[number];
type Page='home'|'overview'|'cases'|'submit'|'manage';
type Role='员工'|'评审人';
type Stage='提报中'|'即将截止'|'评审中'|'已公布'|'共享会';
const STAGE_META:Record<Stage,{cls:string;pill:string;cur:number}>={'提报中':{cls:'stage-collect',pill:'air-status--warn',cur:0},'即将截止':{cls:'stage-urgent',pill:'air-status--urgent',cur:0},'评审中':{cls:'stage-review',pill:'air-status--review',cur:1},'已公布':{cls:'stage-done',pill:'air-status--ok',cur:2},'共享会':{cls:'stage-share',pill:'air-status--share',cur:3}};
const cases=data.cases as Case[];
const tierOrder=['一档','二档','三档'];
// 11 月期按「本轮跟进复核」（2026-11-27 11:12）版本：11 项 13 人，二档 3、三档 8，顺序同获奖拟定的提名顺序
const awarded=cases.filter(c=>c.award.startsWith('拟')).sort((a,b)=>a.awardOrder-b.awardOrder);
const pic=(src:string)=>'/.scratch/ai-results-1211/'+src;
const formsOf=(c:Case)=>c.forms.split('、').map(s=>s.trim()).filter(Boolean);
const tierClass=(group:string)=>group==='一档'?'tier tier--1':group==='二档'?'tier tier--2':group==='三档'?'tier tier--3':'tier';
const awardLabel=(c:Case)=>c.award.startsWith('拟')?c.award.slice(1):c.award==='分享观察'?'推荐分享':c.award.endsWith('候补')?'候补':'入库';

function Tier({c}:{c:Case}){return <span className={tierClass(c.award.startsWith('拟')?c.group:'')}>{awardLabel(c)}</span>;}

/* ---------- 案例库 ---------- */
function CaseLibrary({role,initialTier='全部',period,onPeriod,onOpen,onSubmit}:{role:Role;initialTier?:string;period:string;onPeriod:(p:string)=>void;onOpen:(c:Case)=>void;onSubmit:()=>void}){
 const [view,setView]=useState<'卡片'|'列表'>('卡片');
 const [tier,setTier]=useState(initialTier);
 const [query,setQuery]=useState('');
 const list=useMemo(()=>cases.filter(c=>(tier==='全部'||(tier==='获奖'?c.award.startsWith('拟'):tier==='推荐分享'?c.award==='分享观察':tier==='现场分享'?SHARE_ORDER.includes(c.id):true))&&(!query||(c.name+c.dept+c.owner+c.forms).includes(query))).sort((a,b)=>a.rank-b.rank),[tier,query]);
 const collecting=period==='12月期';
 return <div className="air-page">
  <div className="air-toolbar">
   <SegmentedControl value={period} options={['12月期','11月期'] as const} onChange={onPeriod} label="期次"/>
   {!collecting&&<>
    <label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索成果、部门或提报人" aria-label="搜索成果"/></label>
    <SegmentedControl value={tier} options={['全部','获奖','推荐分享','现场分享'] as const} onChange={setTier} label="档位"/>
    <span className="air-toolbar__spacer"/>
    <SegmentedControl value={view} options={['卡片','列表'] as const} onChange={setView} label="视图" renderOption={o=>o==='卡片'?<LayoutGrid size={16} strokeWidth={1.75} aria-label="卡片"/>:<List size={16} strokeWidth={1.75} aria-label="列表"/>}/>
   </>}
  </div>
  {collecting?<div className="air-collecting">
   <EmptyState icon={Inbox} title="12 月期正在征集中">申报截止 12 月 20 日 23:59。评审完成后，获评成果会出现在这里。<div className="air-collecting__actions"><button type="button" className="primary-button" onClick={onSubmit}><FileUp size={16} strokeWidth={1.75}/>提报成果</button><button type="button" className="secondary-button" onClick={()=>onPeriod('11月期')}>看 11 月期案例</button></div></EmptyState>
  </div>:<>
   {(tier==='全部'||tier==='获奖')&&!query&&<section className="air-awards" aria-label="本期获奖">
    <header><h2>11 月期获奖成果</h2><p>二档 3 项 · 三档 8 项，共 13 人（本轮跟进复核版本）</p></header>
    <div className="air-awards__row">{awarded.map(c=><button type="button" key={c.id} className="air-award" onClick={()=>onOpen(c)}>
     <Tier c={c}/><strong>{c.name}</strong><span>{c.dept} · {c.owner}</span>
    </button>)}</div>
   </section>}
   <div className="air-count"><span>共 {list.length} 项成果</span><details><summary>评定口径</summary><p>实际成效 35 分＋方法可复用性 30 分＋跨部门协同 15 分＋推广与案例 15 分＋流程影响 5 分。获奖成果须投入真实工作并有使用记录或反馈；案例用于展示方法与边界，不代表未经验证的效果承诺。</p></details></div>
   {view==='卡片'?<div className="air-grid">{list.map(c=><button type="button" key={c.id} className="air-card" onClick={()=>onOpen(c)}>
    <div className="air-card__thumb">{c.pics[0]?<img src={pic(c.pics[0].src)} alt="" loading="lazy"/>:<FileText size={20} strokeWidth={1.75}/>}{c.pics.length>1&&<span className="air-card__count">{c.pics.length} 张</span>}</div>
    <div className="air-card__body">
     <div className="air-card__meta"><Tier c={c}/>{role==='评审人'&&<span className="air-score">{c.score} 分</span>}</div>
     <strong>{c.name}</strong>
     <p>{c.why}</p>
     <div className="air-card__foot"><span>{c.dept} · {c.owner}</span><span className="air-forms">{formsOf(c).slice(0,2).join(' · ')}</span></div>
    </div>
   </button>)}</div>
   :<div className="air-table-frame"><table className="air-table"><thead><tr><th>成果</th><th>部门</th><th>提报人</th><th>成果形态</th><th>档位</th>{role==='评审人'&&<th className="num">得分</th>}</tr></thead>
    <tbody>{list.map(c=><tr key={c.id} onClick={()=>onOpen(c)} tabIndex={0}><td><strong>{c.name}</strong></td><td>{c.dept}</td><td>{c.owner}</td><td>{formsOf(c).join('、')}</td><td><Tier c={c}/></td>{role==='评审人'&&<td className="num">{c.score}</td>}</tr>)}</tbody></table></div>}
  </>}
 </div>;
}

// 现场分享：在期次设置里另外挑选，可以包含未获奖的推荐分享成果；数组顺序即上台顺序（设计示例）
const SHARE_ORDER=[28,25,12,1,30,4,34,35,16,24];
const SHARED=new Set(SHARE_ORDER);
// 已上传分享 PPT 的成果（设计示例：12、35 已上台但还没上传）；行内图标和详情里的 PPT 只按这个显示
const HAS_PPT=new Set(SHARE_ORDER.filter(id=>id!==12&&id!==35));
const sharedCases=SHARE_ORDER.map(id=>cases.find(c=>c.id===id)!).filter(Boolean);
type Slide={kind:'cover'}|{kind:'pic';src:string;label:string}|{kind:'text';title:string;body:string};
const slidesOf=(c:Case):Slide[]=>[{kind:'cover'},{kind:'text',title:'原来怎么做，现在怎么做',body:c.why},...c.pics.map(p=>({kind:'pic' as const,src:p.src,label:p.label.replace(/^(佐证材料|成果文件) · /,'').replace(/\.(png|jpe?g|webp)$/i,'')})),{kind:'text',title:'实现思路',body:c.method}];

function SlideView({c,s,small}:{c:Case;s:Slide;small?:boolean}){
 return <div className={'air-slide'+(small?' air-slide--thumb':'')+(s.kind==='cover'?' air-slide--cover':'')}>
  {s.kind==='cover'&&<><span className="air-slide__eyebrow">AI 成果共享会 · 2026 年 11 月期</span><strong>{c.name}</strong><span>{c.dept} · {c.owner}</span></>}
  {s.kind==='pic'&&<><span className="air-slide__title">{s.label}</span><img src={pic(s.src)} alt=""/></>}
  {s.kind==='text'&&<><span className="air-slide__title">{s.title}</span><p>{s.body}</p></>}
 </div>;
}

function SlideDeck({c}:{c:Case}){
 const slides=slidesOf(c);
 const [i,setI]=useState(0);
 const go=(n:number)=>setI(Math.max(0,Math.min(slides.length-1,n)));
 return <div className="air-deck" onKeyDown={e=>{if(e.key==='ArrowRight')go(i+1);if(e.key==='ArrowLeft')go(i-1);}}>
  <div className="air-deck__stage" tabIndex={0} aria-label={`分享 PPT 第 ${i+1} 页，共 ${slides.length} 页`}>
   <SlideView c={c} s={slides[i]}/>
   <button type="button" className="icon-button air-deck__nav air-deck__nav--prev" aria-label="上一页" disabled={i===0} onClick={()=>go(i-1)}><ArrowLeft size={16} strokeWidth={1.75}/></button>
   <button type="button" className="icon-button air-deck__nav air-deck__nav--next" aria-label="下一页" disabled={i===slides.length-1} onClick={()=>go(i+1)}><ArrowRight size={16} strokeWidth={1.75}/></button>
  </div>
  <div className="air-deck__bar"><span className="num">{i+1} / {slides.length}</span><span className="air-muted">{c.name}.pptx · <span className="num">4.2 MB</span></span><button type="button" className="secondary-button air-small"><Download size={14} strokeWidth={1.75}/>下载</button></div>
  <div className="air-deck__thumbs">{slides.map((s,n)=><button type="button" key={n} className={n===i?'is-active':''} aria-label={`第 ${n+1} 页`} aria-current={n===i?'true':undefined} onClick={()=>setI(n)}><SlideView c={c} s={s} small/></button>)}</div>
 </div>;
}

function CaseDetail({c,role,onClose}:{c:Case;role:Role;onClose:()=>void}){
 const [zoom,setZoom]=useState<string|null>(null);
 const dims=c.rubric.map(r=>{const m=r.match(/^(.*) (\d+)\/(\d+)$/);return m?{name:m[1],got:+m[2],max:+m[3]}:null}).filter(Boolean) as {name:string;got:number;max:number}[];
 const shared=SHARED.has(c.id);
 return <Drawer title={c.name} label="成果详情" onClose={onClose} expandable className="air-drawer">
  <div className="air-detail">
   <section className="air-brief"><h3>成果概览</h3>
    <div className="air-detail__badges"><Tier c={c}/><span className="air-chip">11 月期</span>{shared&&<span className="air-chip air-chip--share"><Presentation size={14} strokeWidth={1.75}/>现场分享</span>}{formsOf(c).map(f=><span className="air-chip" key={f}>{f}</span>)}</div>
    {COVERS[c.id]?<div className="air-detail-story"><dl className="air-before-after"><div><dt>原来</dt><dd>{oneLine(COVERS[c.id].pain)}</dd></div><div><dt>现在</dt><dd>{oneLine(COVERS[c.id].change)}</dd></div></dl><div className="air-detail-flow"><span className="air-detail-flow__label">使用流程</span><span className="air-cover__flow">{COVERS[c.id].flow.map((x,n)=><span key={n} className="air-cover__step">{n>0&&<ArrowRight className="air-cover__arrow" size={14} strokeWidth={1.75}/>}<span>{x}</span></span>)}</span></div></div>:<p className="air-brief__lead">{c.why}</p>}
    <dl className="air-facts"><div><dt>提报人</dt><dd>{c.owner}</dd></div><div><dt>部门</dt><dd>{c.dept}</dd></div><div><dt>使用范围</dt><dd>{c.declared}</dd></div>{COVERS[c.id]?.fig&&<div><dt>成效数据</dt><dd><span className="num">{COVERS[c.id].fig}</span>{COVERS[c.id].unit?' '+COVERS[c.id].unit:''}<small className="air-muted">{COVERS[c.id].note}</small></dd></div>}</dl>
   </section>
   {HAS_PPT.has(c.id)&&<section><h3>分享 PPT<span className="air-muted air-h3-meta">11 月 30 日共享会</span></h3><SlideDeck c={c}/></section>}
   <section><h3>成果说明</h3>
    <div className="air-sub"><h4>原做法与使用后变化</h4><p className="air-verbatim">{c.origin||'—'}</p></div>
    <div className="air-sub"><h4>使用方法与交付内容</h4><p className="air-verbatim">{c.usage||'—'}</p></div>
   </section>
   <section><h3>实现思路</h3><p>{c.method}</p></section>
   {c.pics.length>0&&<section><h3>证据截图</h3><div className="air-gallery">{c.pics.map(p=><button type="button" key={p.src} onClick={()=>setZoom(p.src)} aria-label={`放大 ${p.label}`}><img src={pic(p.src)} alt={p.label}/><span>{p.label.replace(/^(佐证材料|成果文件) · /,'')}</span></button>)}</div></section>}
   {role==='评审人'&&<section className="air-review"><h3>评审信息<span>仅评审人可见</span></h3>
    <div className="air-review__total"><strong>{c.score}</strong><span>分 · 第 {c.rank} 名</span></div>
    <div className="air-bars">{dims.map(d=><div key={d.name}><span>{d.name}</span><div className="air-bar"><i style={{width:`${d.got/d.max*100}%`}}/></div><span className="num">{d.got}/{d.max}</span></div>)}</div>
    <p><b>评语</b>{c.decision}</p><p><b>待核事项</b>{c.ask}</p><p className="air-muted">{c.compare}</p>
   </section>}
  </div>
  {zoom&&<div className="air-lightbox" role="dialog" aria-label="截图预览" onClick={()=>setZoom(null)}><img src={pic(zoom)} alt=""/><button type="button" className="icon-button" aria-label="关闭预览"><X size={18} strokeWidth={1.75}/></button></div>}
 </Drawer>;
}

/* ---------- 提报 ---------- */
const FORM_TYPES=['技能（Skill）','轻量化应用（工作台）','AI 工作流','专家／智能体','自动化任务','AI 知识库应用','系统'];
const SCOPES=['仅本人使用','部门内其他同事使用','同一中心的其他部门使用','其他中心的部门使用','面向全体员工使用'];
type Mine={id:string;name:string;status:'草稿'|'已提交';updated:string};

function SubmitPage({open,onCases}:{open:boolean;onCases:()=>void}){
 const [mine,setMine]=useState<Mine[]>([{id:'2026-12-007',name:'采购询价单自动汇总',status:'已提交',updated:'12-09 16:20'}]);
 const [editing,setEditing]=useState<Mine|null|'new'>(null);
 const [done,setDone]=useState<string|null>(null);
 if(!open)return <div className="air-page air-page--narrow"><div className="air-closed">
  <span className="air-closed__icon"><CalendarDays size={20} strokeWidth={1.75}/></span>
  <h2>12 月期提报已结束</h2>
  <p>本期于 12 月 20 日 23:59 截止，项目组正在评审。<br/>1 月期预计 1 月 1 日开放，开放后扫同一个二维码即可提报。</p>
  {mine.length>0&&<div className="air-mine air-mine--compact">{mine.map(m=><div key={m.id} className="air-mine__row"><FileText size={16} strokeWidth={1.75}/><span><strong>{m.name}</strong><small>{m.id} · {m.status}</small></span></div>)}</div>}
  <button type="button" className="secondary-button" onClick={onCases}><Library size={16} strokeWidth={1.75}/>看往期案例</button>
 </div></div>;
 if(done)return <div className="air-page air-page--narrow"><div className="air-closed">
  <span className="air-closed__icon air-closed__icon--ok"><Check size={20} strokeWidth={1.75}/></span>
  <h2>已提交</h2><p>提报编号 <span className="num">{done}</span>。截止前可以在「我的提报」里修改或撤回。</p>
  <div className="air-collecting__actions"><button type="button" className="secondary-button" onClick={()=>{setDone(null);setEditing(null);}}>返回我的提报</button></div>
 </div></div>;
 if(editing)return <SubmissionForm initial={editing==='new'?null:editing} onCancel={()=>setEditing(null)} onSave={(name,status)=>{
  const id=editing==='new'?`2026-12-0${10+mine.length}`:editing.id;
  setMine(list=>[...list.filter(m=>m.id!==id),{id,name:name||'未命名成果',status,updated:'12-11 10:42'}]);
  if(status==='已提交')setDone(id);else setEditing(null);
 }}/>;
 return <div className="air-page air-page--narrow">
  <PeriodBanner/>
  <section className="air-mine"><header><h2>我的提报</h2><button type="button" className="primary-button" onClick={()=>setEditing('new')}><FileUp size={16} strokeWidth={1.75}/>提报成果</button></header>
   {mine.length===0?<p className="air-muted">本期还没有提报。</p>:mine.map(m=><button type="button" key={m.id} className="air-mine__row" onClick={()=>setEditing(m)}>
    <FileText size={16} strokeWidth={1.75}/><span><strong>{m.name}</strong><small><span className="num">{m.id}</span> · 更新于 <span className="num">{m.updated}</span></small></span>
    <span className={m.status==='已提交'?'air-status air-status--ok':'air-status'}>{m.status}</span><ChevronRight size={16} strokeWidth={1.75}/>
   </button>)}
  </section>
  <WritingTips/>
 </div>;
}

function WritingTips({compact}:{compact?:boolean}){
 const weakest=[...DIMS].sort((a,b)=>a.pct-b.pct)[0];
 return <section className={'air-tips'+(compact?' air-tips--compact':'')}><h3>写好一份提报</h3>
  <ul className="air-howto">
   <li><b>写清前后对比</b><span>用时、次数、人数，能量化就量化。</span></li>
   <li><b>写明谁在用</b><span>「{weakest.k}」上期平均只拿到 <span className="num">{Math.round(weakest.pct*100)}%</span>，写清哪些部门、多少人在用更容易得分。</span></li>
   <li><b>放运行证据</b><span>运行记录、同事反馈截图都算。</span></li>
  </ul>
 </section>;
}

function PeriodBanner(){return <div className="air-banner"><div><span className="air-status air-status--warn">征集中</span><strong>2026 年 12 月期</strong></div><p>截止 <span className="num">12-20 23:59</span> · 还剩 9 天</p></div>;}

function Field({label,hint,required,children}:{label:string;hint?:string;required?:boolean;children:ReactNode}){
 return <label className="air-field"><span className="air-field__label">{label}{required&&<em aria-hidden="true">*</em>}</span>{children}{hint&&<span className="air-field__hint">{hint}</span>}</label>;
}

function SubmissionForm({initial,onCancel,onSave}:{initial:Mine|null;onCancel:()=>void;onSave:(name:string,status:Mine['status'])=>void}){
 const [name,setName]=useState(initial?.name??'');
 const [types,setTypes]=useState<string[]>(initial?['自动化任务']:[]);
 const [scope,setScope]=useState(initial?SCOPES[1]:'');
 const [files,setFiles]=useState<{name:string;kind:'佐证材料'|'成果文件';size:string}[]>(initial?[{name:'询价汇总前后对比.png',kind:'佐证材料',size:'412 KB'}]:[]);
 const [coauthors,setCoauthors]=useState<string[]>([]);
 const add=(kind:'佐证材料'|'成果文件')=>setFiles(f=>[...f,kind==='佐证材料'?{name:`运行记录截图-${f.length+1}.png`,kind,size:'268 KB'}:{name:'inquiry-summary-skill.zip',kind,size:'36 KB'}]);
 return <div className="air-page air-page--narrow air-form-page">
  <div className="air-form-head"><button type="button" className="icon-button" aria-label="返回我的提报" onClick={onCancel}><ArrowLeft size={18} strokeWidth={1.75}/></button><div><h2>{initial?'修改提报':'提报成果'}</h2><p>2026 年 12 月期 · 截止 <span className="num">12-20 23:59</span></p></div></div>
  <form className="air-form" onSubmit={e=>{e.preventDefault();onSave(name,'已提交');}}>
   <fieldset><legend>基本信息</legend>
    <Field label="成果名称" required><input value={name} onChange={e=>setName(e.target.value)} placeholder="例如：BOM 变更自动推送" maxLength={40}/></Field>
    <div className="air-row2">
     <Field label="提报人"><input value="肖聪" readOnly/></Field>
     <Field label="部门"><select defaultValue="总经办"><option>总经办</option><option>采购部</option></select></Field>
    </div>
    <Field label="共同署名" hint="合作成果只计一项，每位成员分别核对"><div className="air-people">{coauthors.map(p=><span className="air-chip" key={p}>{p}<button type="button" aria-label={`移除 ${p}`} onClick={()=>setCoauthors(c=>c.filter(x=>x!==p))}><X size={14} strokeWidth={1.75}/></button></span>)}<button type="button" className="secondary-button air-small" onClick={()=>setCoauthors(c=>[...c,['邓学劲','黄伟强','李盈'][c.length%3]])}><Users size={14} strokeWidth={1.75}/>从通讯录添加</button></div></Field>
    <Field label="成果形态" required hint="可多选"><div className="air-options">{FORM_TYPES.map(t=><button type="button" key={t} aria-pressed={types.includes(t)} className="air-option" onClick={()=>setTypes(v=>v.includes(t)?v.filter(x=>x!==t):[...v,t])}>{types.includes(t)&&<Check size={14} strokeWidth={1.75}/>}{t}</button>)}</div></Field>
    <Field label="目前的使用范围" required><div className="air-options air-options--stack">{SCOPES.map(s=><button type="button" key={s} role="radio" aria-checked={scope===s} className="air-option" onClick={()=>setScope(s)}>{s}</button>)}</div></Field>
   </fieldset>
   <fieldset><legend>成果说明</legend>
    <WritingTips compact/>
    <Field label="原做法与使用后变化" required hint="写清原来怎么做、用多久；现在怎么做、用多久；每月多少次、多少人用"><textarea rows={5} placeholder="原来……每次约 15 分钟，每月 40 次；现在……"/></Field>
    <Field label="使用方法与交付内容" required hint="别人从哪里进入、要准备什么、能得到什么"><textarea rows={4}/></Field>
    <Field label="演示视频或在线地址" hint="录屏请放网盘或企业微信微盘，粘贴链接"><div className="air-input-icon"><Link2 size={16} strokeWidth={1.75}/><input placeholder="https://"/></div></Field>
   </fieldset>
   <fieldset><legend>附件</legend>
    <p className="air-field__hint">图片、PDF、Office 文件或技能压缩包，单个不超过 20 MB，最多 10 个。</p>
    <div className="air-upload-row">
     <button type="button" className="air-upload" onClick={()=>add('佐证材料')}><ImagePlus size={18} strokeWidth={1.75}/><span><strong>佐证材料</strong><small>运行记录、前后对比、同事反馈</small></span></button>
     <button type="button" className="air-upload" onClick={()=>add('成果文件')}><FileUp size={18} strokeWidth={1.75}/><span><strong>成果文件</strong><small>技能包、模板、说明文档</small></span></button>
    </div>
    {files.length>0&&<ul className="air-files">{files.map((f,i)=><li key={i}><FileText size={16} strokeWidth={1.75}/><span><strong>{f.name}</strong><small>{f.kind} · <span className="num">{f.size}</span></small></span><button type="button" className="icon-button" aria-label={`移除 ${f.name}`} onClick={()=>setFiles(v=>v.filter((_,j)=>j!==i))}><X size={16} strokeWidth={1.75}/></button></li>)}</ul>}
   </fieldset>
   <FormFooter className="air-form-footer" status={<span className="air-muted">草稿已自动保存 · <span className="num">10:41</span></span>}>
    {initial?.status==='已提交'&&<button type="button" className="air-danger-text">撤回提报</button>}
    <button type="button" className="secondary-button" onClick={()=>onSave(name,'草稿')}>存草稿</button>
    <button type="submit" className="primary-button"><Send size={16} strokeWidth={1.75}/>{initial?.status==='已提交'?'保存修改':'提交'}</button>
   </FormFooter>
  </form>
 </div>;
}

/* ---------- 提报管理（评审人） ---------- */
const submissions=[
 ['2026-12-001','供应商对账单自动核对','财务部','梁秋敏','自动化任务','3','12-02 09:14','已提交'],
 ['2026-12-002','生产日报一键汇总','生产部','黄伟强','技能（Skill）','2','12-03 17:40','已提交'],
 ['2026-12-003','客户投诉分类助手','客服部','陈思','专家／智能体','4','12-05 11:02','已提交'],
 ['2026-12-004','样品寄送登记看板','市场部','李盈','轻量化应用（工作台）','1','12-06 15:26','草稿'],
 ['2026-12-005','原料到货异常提醒','采购部','曾淇','自动化任务','5','12-08 08:55','已提交'],
 ['2026-12-006','研发领料单生成','财务部','梁秋敏','技能（Skill）','2','12-08 16:12','已提交'],
 ['2026-12-007','采购询价单自动汇总','总经办','肖聪','自动化任务','1','12-09 16:20','已提交'],
];
function ManagePage({onQr,onSettings}:{onQr:()=>void;onSettings:()=>void}){
 const [status,setStatus]=useState('全部');
 const rows=submissions.filter(r=>status==='全部'||r[7]===status);
 return <div className="air-page">
  <div className="air-toolbar">
   <SegmentedControl value="12月期" options={['12月期','11月期'] as const} onChange={()=>{}} label="期次"/>
   <span className="air-status air-status--warn">征集中 · 截止 <span className="num">12-20 23:59</span></span>
   <span className="air-toolbar__spacer"/>
   <button type="button" className="secondary-button" onClick={onSettings}><Settings size={16} strokeWidth={1.75}/>期次设置</button>
   <button type="button" className="secondary-button" onClick={onQr}><QrCode size={16} strokeWidth={1.75}/>提报二维码</button>
  </div>
  <div className="air-stats">
   {[['已提交','6','项'],['提报人','6','人'],['部门','6','个'],['草稿','1','项']].map(([l,v,u])=><div key={l} className="air-stat"><span>{l}</span><strong className="num">{v}</strong><small>{u}</small></div>)}
  </div>
  <div className="air-toolbar">
   <label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input placeholder="搜索成果或提报人" aria-label="搜索提报"/></label>
   <SegmentedControl value={status} options={['全部','已提交','草稿'] as const} onChange={setStatus} label="状态"/>
   <span className="air-toolbar__spacer"/>
   <button type="button" className="secondary-button"><Download size={16} strokeWidth={1.75}/>导出 Excel</button>
   <button type="button" className="secondary-button"><Download size={16} strokeWidth={1.75}/>下载附件包</button>
  </div>
  <div className="air-table-frame"><table className="air-table"><thead><tr><th>编号</th><th>成果名称</th><th>部门</th><th>提报人</th><th>成果形态</th><th className="num">附件</th><th>提交时间</th><th>状态</th></tr></thead>
   <tbody>{rows.map(r=><tr key={r[0]} tabIndex={0}><td className="num">{r[0]}</td><td><strong>{r[1]}</strong></td><td>{r[2]}</td><td>{r[3]}</td><td>{r[4]}</td><td className="num">{r[5]}</td><td className="num">{r[6]}</td><td><span className={r[7]==='已提交'?'air-status air-status--ok':'air-status'}>{r[7]}</span></td></tr>)}</tbody></table></div>
  <header className="air-sec air-sec--gap"><h2>上期评审分析</h2><span>2026 年 11 月期 · <span className="num">38</span> 项提报 · 获奖 <span className="num">7</span> 项</span></header>
  <div className="air-dash__row air-dash__row--2">
   <Panel title="评分维度平均得分率" meta={<span>满分 <span className="num">100</span></span>}>
    <div className="air-dims">{DIMS.map(d=><div key={d.k} title={`平均 ${d.avg.toFixed(1)} / ${d.max} 分`}><span>{d.k}<small className="num">满分 {d.max}</small></span><div className="air-bar"><i style={{width:`${d.pct*100}%`}}/></div><span className="num">{Math.round(d.pct*100)}%</span></div>)}</div>
   </Panel>
   <Panel title="哪些部门、做了什么">
    <HBars rows={NOV_DEPTS} unit="项" limit={5}/>
    <div className="air-chips">{NOV_FORMS.map(([f,n])=><span key={f} className="air-chip">{f}<b className="num">{n}</b></span>)}</div>
   </Panel>
  </div>
 </div>;
}

function QrDialog({onClose}:{onClose:()=>void}){
 const cells=useMemo(()=>Array.from({length:29*29},(_,i)=>{const x=i%29,y=Math.floor(i/29);const finder=(a:number,b:number)=>x>=a&&x<a+7&&y>=b&&y<b+7;if(finder(0,0)||finder(22,0)||finder(0,22)){const lx=x<7?x:x-22,ly=y<7?y:y-22;return lx===0||lx===6||ly===0||ly===6||(lx>=2&&lx<=4&&ly>=2&&ly<=4);}return ((x*7+y*13+x*y)%5)<2;}),[]);
 return <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal" role="dialog" aria-label="提报二维码" onClick={e=>e.stopPropagation()}>
  <header><h2>提报二维码</h2><button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={18} strokeWidth={1.75}/></button></header>
  <div className="air-qr"><svg viewBox="-2 -2 33 33" role="img" aria-label="二维码示意">{cells.map((on,i)=>on&&<rect key={i} x={i%29} y={Math.floor(i/29)} width="1" height="1"/>)}</svg></div>
  <p className="air-qr__caption"><strong>AI 成果提报</strong>用企业微信扫码 · 长期有效</p>
  <p className="air-muted">二维码固定指向「当前期次」。征集中直接进入提报，截止后显示「本期提报已结束」和下期开放时间。</p>
  <div className="air-copy"><span className="num">https://ai.gdhonghao.com/…?go=ai-results-submit</span><button type="button" className="secondary-button air-small">复制链接</button></div>
  <FormFooter status={<span className="air-muted">也可导出带期次号的海报</span>}><button type="button" className="secondary-button">下载 PNG</button><button type="button" className="primary-button"><Download size={16} strokeWidth={1.75}/>下载海报</button></FormFooter>
 </div></div>;
}

function ShareSettings(){
 const pool=cases.filter(c=>c.award.startsWith('拟')||c.award==='分享观察').sort((a,b)=>a.rank-b.rank);
 const [picked,setPicked]=useState<number[]>(SHARE_ORDER);
 const toggle=(id:number)=>setPicked(v=>v.includes(id)?v.filter(x=>x!==id):[...v,id]);
 return <fieldset className="air-share-set"><legend>共享会</legend>
  <div className="air-row2"><Field label="共享会时间"><input type="datetime-local" defaultValue="2026-12-30T14:00"/></Field><Field label="地点"><input defaultValue="三楼大会议室"/></Field></div>
  <Field label="现场分享" hint="评审公布后从本期成果中挑选，可以包含未获奖的推荐分享成果；按勾选顺序上台。设计示例用 11 月期成果。">
   <div className="air-options air-options--stack">{pool.map(c=>{const n=picked.indexOf(c.id);return <button type="button" key={c.id} role="checkbox" aria-checked={n>=0} className="air-option air-pick" onClick={()=>toggle(c.id)}>
    <span className="air-pick__no num">{n>=0?n+1:''}</span><span className="air-pick__name">{c.name}</span><Tier c={c}/>
   </button>;})}</div>
  </Field>
  <p className="air-field__hint">已选 <span className="num">{picked.length}</span> 项。分享人在共享会后上传 PPT，上传后出现在概览和案例详情里。</p>
 </fieldset>;
}

function PeriodSettings({onClose}:{onClose:()=>void}){
 return <Drawer title="期次设置" label="2026 年 12 月期" onClose={onClose}><form className="air-form air-form--drawer" onSubmit={e=>{e.preventDefault();onClose();}}>
  <Field label="期次名称"><input defaultValue="2026 年 12 月期"/></Field>
  <div className="air-row2"><Field label="开放时间"><input type="datetime-local" defaultValue="2026-12-01T00:00"/></Field><Field label="截止时间"><input type="datetime-local" defaultValue="2026-12-20T23:59"/></Field></div>
  <Field label="状态"><select defaultValue="征集中"><option>未开放</option><option>征集中</option><option>评审中</option><option>已发布</option></select></Field>
  <Field label="截止后提示" hint="显示在已结束页面"><textarea rows={3} defaultValue="1 月期预计 1 月 1 日开放，开放后扫同一个二维码即可提报。"/></Field>
  <ShareSettings/>
  <FormFooter status={<span className="air-muted">修改会写入审计记录</span>}><button type="button" className="secondary-button" onClick={onClose}>取消</button><button type="submit" className="primary-button">保存</button></FormFooter>
 </form></Drawer>;
}

/* ---------- 工作台首页（仪表盘） ---------- */
// 11 月数据来自评审文件；12 月数据与 11 月逐日累计为示例。
const countBy=(f:(c:Case)=>string[])=>{const m=new Map<string,number>();cases.forEach(c=>f(c).forEach(k=>m.set(k,(m.get(k)??0)+1)));return [...m].sort((a,b)=>b[1]-a[1]);};
const NOV_DEPTS=countBy(c=>[c.dept.replace('宏昊生产部','生产部')]);
const NOV_FORMS=countBy(c=>formsOf(c).map(f=>f.replace(/^AI ?/,'').replace('轻量化应用（工作台）','轻量化应用')));
const DIMS=(()=>{const m=new Map<string,[number,number]>();cases.forEach(c=>c.rubric.forEach(r=>{const x=r.match(/^(.*) (\d+)\/(\d+)$/);if(x){const v=m.get(x[1])??[0,+x[3]];v[0]+=+x[2]/cases.length;m.set(x[1],v);}}));return [...m].map(([k,[avg,max]])=>({k,avg,max,pct:avg/max}));})();
const DEC_CUM=[0,1,1,2,3,3,3,5,6,6,6];
const DEC_FULL=[0,1,1,2,3,3,3,5,6,6,6,7,8,9,11,12,14,17,20,24]; // 设计示例：提报期结束后的 12 月期
const NOV_CUM=[0,0,1,1,2,3,3,4,5,6,8,9,11,13,15,18,21,25,30,38];
const RECENT=[['12-09','采购询价单自动汇总','总经办','肖聪','自动化任务'],['12-08','研发领料单生成','财务部','梁秋敏','技能（Skill）'],['12-08','原料到货异常提醒','采购部','曾淇','自动化任务'],['12-05','客户投诉分类助手','客服部','陈思','专家／智能体'],['12-03','发货单自动核对','储运部','何敏','AI 工作流'],['12-02','报关单据自动核对','船务部','万凤','自动化任务']];

// 「项目启动以来」：启动日放在悬停说明里，成果数量与排行榜共用
const SINCE_START=<>项目启动以来<HelpHint detail="2026 年 11 月 6 日启动"/></>;

/* ---------- 排行榜：中心／部门／个人；可按提报数或获奖数排，另一项作为名称后的小标记 ---------- */
// 设计示例：中心与部门的对应关系待确认；12 月期用最新提报示例
const CENTER_OF:Record<string,string>={'采购部':'制造中心','船务部':'制造中心','生产部':'制造中心','储运部':'制造中心','总经办':'职能中心','财务部':'职能中心','IT部':'职能中心','市场部':'营销中心','客服部':'营销中心','研发一部':'研发中心'};
type Entry={dept:string;owner:string;won:boolean};
const NOV_ENTRIES:Entry[]=cases.map(c=>({dept:c.dept.replace('宏昊生产部','生产部'),owner:c.owner,won:c.award.startsWith('拟')}));
const DEC_ENTRIES:Entry[]=RECENT.map(([,,dept,owner])=>({dept,owner,won:false}));
type BoardRow={rank:number;name:string;sub?:string;n:number;won:number;depts:Set<string>};
// 每个中心下有几个部门（示例对应关系）
const CENTER_SIZE=Object.values(CENTER_OF).reduce<Record<string,number>>((m,c)=>(m[c]=(m[c]??0)+1,m),{});
type BoardSort='提报'|'获奖';
function rankBy(list:Entry[],key:(e:Entry)=>string,sort:BoardSort,sub?:(e:Entry)=>string):BoardRow[]{
 const m=new Map<string,BoardRow>();
 list.forEach(e=>{const k=key(e);const r=m.get(k)??{rank:0,name:k,sub:sub?.(e),n:0,won:0,depts:new Set<string>()};r.n++;r.depts.add(e.dept);if(e.won)r.won++;m.set(k,r);});
 const v=(r:BoardRow)=>sort==='提报'?r.n:r.won;
 // 按获奖时只列有获奖的；次序先看主口径，再看另一项
 const rows=[...m.values()].filter(r=>v(r)>0).sort((a,b)=>v(b)-v(a)||(sort==='提报'?b.won-a.won:b.n-a.n)||a.name.localeCompare(b.name,'zh'));
 // 主口径数值相同并列同一名次
 rows.forEach((r,i)=>{r.rank=i>0&&v(rows[i-1])===v(r)?rows[i-1].rank:i+1;});
 return rows;
}
function Leaderboard(){
 const [range,setRange]=useState<'历史累计'|'12 月期'|'11 月期'>('历史累计');
 const [sort,setSort]=useState<BoardSort>('提报');
 const byWon=sort==='获奖';
 const list=range==='历史累计'?[...NOV_ENTRIES,...DEC_ENTRIES]:range==='12 月期'?DEC_ENTRIES:NOV_ENTRIES;
 const boards:[string,BoardRow[]][]=[['中心',rankBy(list,e=>CENTER_OF[e.dept]??'其他',sort)],['部门',rankBy(list,e=>e.dept,sort)],['个人',rankBy(list,e=>e.owner,sort,e=>e.dept)]];
 const metric=byWon?'按获奖数':'按提报数';
 return <Panel title="排行榜" eyebrow={range==='历史累计'?<>{SINCE_START} · {metric}</>:`2026 年 ${range} · ${metric}`} className="air-panel--board" meta={<div className="air-board__controls"><SegmentedControl value={sort} options={['提报','获奖'] as const} onChange={setSort} label="排名口径"/><div className="air-range" role="group" aria-label="统计范围">
   <button type="button" className={range==='历史累计'?'is-active':''} aria-pressed={range==='历史累计'} onClick={()=>setRange('历史累计')}>历史累计</button>
   <WorkbenchOptionMenu className={'air-range__menu'+(range!=='历史累计'?' is-active':'')} label="选择期次" value={range==='历史累计'?'':range} options={[{value:'12 月期',label:'12 月期'},{value:'11 月期',label:'11 月期'}]} onSelect={v=>setRange(v as '12 月期'|'11 月期')} display={range==='历史累计'?'期次':range}/>
  </div></div>}>
  {byWon&&boards.every(([,rows])=>!rows.length)?<p className="air-panel__note air-board__empty">{range}还没有公布获奖结果，公布后按获奖数排名。</p>
  :<div className="air-boards">{boards.map(([title,rows])=>{const max=Math.max(...rows.map(r=>byWon?r.won:r.n),1);return <section key={title} className={'air-board'+(title==='中心'?' air-board--center':'')} aria-label={title+'排行'}>
   <h4>{title}</h4>
   {/* 每行：名次｜名称（另一口径作小标记跟在后面）｜主口径数值；横条在名称下方通到右侧 */}
   <ol>{rows.slice(0,5).map(r=><li key={r.name} className={r.rank===1?'is-first':r.rank<=3?'is-top':''}>
    <span className="air-board__rank num">{r.rank}</span>
    <span className="air-board__name"><strong>{r.name}</strong>{r.sub&&<small>{r.sub}</small>}{byWon?<span className="air-board__won air-board__won--n" title={'提报 '+r.n+' 项'}><FileUp size={14} strokeWidth={1.75} aria-hidden="true"/><span className="num">{r.n}</span><span className="sr-only">项提报</span></span>
     :r.won>0&&<span className="air-board__won" title={'获奖 '+r.won+' 项'}><Trophy size={14} strokeWidth={1.75} aria-hidden="true"/><span className="num">{r.won}</span><span className="sr-only">项获奖</span></span>}</span>
    <span className="num air-board__n" title={(byWon?'获奖 ':'提报 ')+(byWon?r.won:r.n)+' 项'}>{byWon?r.won:r.n}</span>
    {/* 中心多一行参与部门数：中心只有 4 个，行高拉开后三栏底部对齐 */}
    {title==='中心'&&<span className="air-board__meta">参与部门 <span className="num">{r.depts.size}/{CENTER_SIZE[r.name]??r.depts.size}</span></span>}
    <div className="air-bar air-board__bar" aria-hidden="true"><i style={{width:`${(byWon?r.won:r.n)/max*100}%`}}/></div>
   </li>)}</ol>
  </section>;})}</div>}
 </Panel>;
}

function useWidth(init:number){
 const ref=useRef<HTMLDivElement>(null);const [w,setW]=useState(init);
 useEffect(()=>{const el=ref.current;if(!el)return;const ro=new ResizeObserver(([e])=>setW(Math.round(e.contentRect.width)));ro.observe(el);return ()=>ro.disconnect();},[]);
 return [ref,w] as const;
}

// 单期：提报期 20 天的逐日累计，可叠加上一期作对比
function TrendChart({cur,curLabel,prev,prevLabel}:{cur:number[];curLabel:string;prev?:number[];prevLabel?:string}){
 const [hover,setHover]=useState<number|null>(null);
 const [box,bw]=useWidth(720);const w=Math.max(280,bw);
 const top=Math.max(...cur,...(prev??[])), max=Math.max(40,Math.ceil((top+8)/20)*20), step=max/4;
 // 有图例那一行时图表矮 16px，切换期次时卡片高度不变
 const W=w,H=(w<480?180:248)-(prev?16:0),L=28,R=w<480?12:20,T=12,B=26;
 const x=(i:number)=>L+i*(W-L-R)/19, y=(v:number)=>T+(H-T-B)*(1-v/max);
 const path=(vals:number[])=>vals.map((v,i)=>`${i?'L':'M'}${x(i)},${y(v)}`).join('');
 const today=cur.length-1;
 const ticks=w<480?[0,9,19]:[0,4,9,14,19];
 return <div className="air-trend" ref={box}>
  {prev&&<div className="air-trend__key" aria-hidden="true"><span><i/>{curLabel}</span><span className="is-prev"><i/>{prevLabel}</span></div>}
  <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${curLabel}提报期逐日累计提交${prev?'，与'+prevLabel+'对比':''}`} onMouseLeave={()=>setHover(null)}>
   {[0,1,2,3,4].map(k=>k*step).map(v=><g key={v}><line x1={L} x2={W-R} y1={y(v)} y2={y(v)} className="air-trend__grid"/><text x={L-6} y={y(v)+4} textAnchor="end" className="air-trend__tick">{v}</text></g>)}
   {ticks.map(i=><text key={i} x={x(i)} y={H-6} textAnchor="middle" className="air-trend__tick">第{i+1}天</text>)}
   {/* 同期对比：上期是一条浅灰虚线，和本期一起画出；今天这一天在上期线上放一个空心点，气泡里直接写比同期多/少几项 */}
   {prev&&<g className="air-trend__draw"><path d={path(prev)} className="air-trend__line air-trend__line--prev"/></g>}
   <g className="air-trend__draw">
   <path d={`${path(cur)}L${x(today)},${y(0)}L${x(0)},${y(0)}Z`} className="air-trend__area"/>
   <path d={path(cur)} className="air-trend__line"/>
   </g>
   {today<19&&<line x1={x(today)} x2={x(today)} y1={T} y2={H-B} className="air-trend__today"/>}
   {prev&&<circle cx={x(today)} cy={y(prev[today])} r="3.5" className="air-trend__ghost"/>}
   <circle cx={x(today)} cy={y(cur[today])} r="4" className="air-trend__dot"/>
   {prev&&today<=14&&(()=>{const v=prev[19],ex=x(19),pw=String(v).length*8+60,px=Math.min(ex,W-2-pw/2);return <g className="air-trend__callout air-trend__callout--ghost" transform={`translate(${px} ${y(v)-10})`}><rect x={-pw/2} y={-24} width={pw} height={22} rx={11}/><path d={`M${ex-px-4} -2 L${ex-px} 3 L${ex-px+4} -2 Z`}/><text x={0} y={-9} textAnchor="middle">{prevLabel} <tspan className="num">{v}</tspan></text></g>;})()}
   {(()=>{const n=cur[today],lx=x(today),diff=prev?n-prev[today]:null,dt=diff===null?'':(today<19?'比同期 ':'比上期 ')+(diff>0?'+':diff<0?'−':'±')+Math.abs(diff);
    const bw=String(n).length*10+64+(dt?dt.length*11+14:0),cx=Math.min(Math.max(lx,L+bw/2),W-2-bw/2),top=Math.min(y(n),prev?y(prev[today]):y(n));
    return <g className="air-trend__callout" transform={`translate(${cx} ${top-12})`}><rect x={-bw/2} y={-26} width={bw} height={24} rx={12}/><path d={`M${lx-cx-5} -2 L${lx-cx} 4 L${lx-cx+5} -2 Z`}/><text x={0} y={-9} textAnchor="middle"><tspan className="air-trend__callout-num">{n}</tspan><tspan dx={3}>个成果</tspan>{dt&&<tspan dx={8} className={'air-trend__callout-diff'+(diff!>=0?' is-up':'')}>{dt}</tspan>}</text></g>;})()}
   {hover!==null&&<line x1={x(hover)} x2={x(hover)} y1={T} y2={H-B} className="air-trend__cross"/>}
   {Array.from({length:20},(_,i)=><rect key={i} x={x(i)-(W-L-R)/38} y={T} width={(W-L-R)/19} height={H-T-B} fill="transparent" onMouseEnter={()=>setHover(i)}/>)}
  </svg>
  {hover!==null&&<div className="air-tip" style={{left:`${x(hover)/W*100}%`}}><strong>第 {hover+1} 天</strong><span>{curLabel} <b className="num">{cur[hover]??'—'}</b></span>{prev&&<span>{prevLabel} <b className="num">{prev[hover]}</b></span>}</div>}
 </div>;
}

// 启动以来：各期提报期首尾相接的累计提报数，期与期之间用分隔线和期名区分
const PERIODS=[{label:'11 月期',start:'11-01'},{label:'12 月期',start:'12-01'}];
function AccumChart({dec}:{dec:number[]}){
 const [hover,setHover]=useState<number|null>(null);
 const [box,bw]=useWidth(720);const w=Math.max(280,bw);
 const series=[NOV_CUM,dec];
 const pts:{v:number;p:number;d:number}[]=[];let base=0;
 series.forEach((vals,p)=>{vals.forEach((v,d)=>pts.push({v:base+v,p,d}));base+=vals[vals.length-1];});
 const slots=series.length*20, total=pts[pts.length-1].v;
 const max=Math.max(40,Math.ceil((total+8)/20)*20), step=max/4;
 const W=w,H=w<480?180:248,L=28,R=w<480?12:20,T=12,B=26;
 const x=(i:number)=>L+(i+.5)*(W-L-R)/slots, y=(v:number)=>T+(H-T-B)*(1-v/max);
 const idx=(p:number,d:number)=>p*20+d;
 const line=pts.map((q,i)=>`${i?'L':'M'}${x(idx(q.p,q.d))},${y(q.v)}`).join('');
 const last=pts[pts.length-1], lx=x(idx(last.p,last.d));
 const add=series[series.length-1][series[series.length-1].length-1], dt=`本期 +${add}`, mw=String(total).length*10+64+dt.length*11+14, mcx=Math.min(Math.max(lx,L+mw/2),W-2-mw/2);
 return <div className="air-trend" ref={box}>
  <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`启动以来累计提报 ${total} 项，共 ${series.length} 期`} onMouseLeave={()=>setHover(null)}>
   {[0,1,2,3,4].map(k=><g key={k}><line x1={L} x2={W-R} y1={y(k*step)} y2={y(k*step)} className="air-trend__grid"/><text x={L-6} y={y(k*step)+4} textAnchor="end" className="air-trend__tick">{k*step}</text></g>)}
   {PERIODS.map((p,i)=><g key={p.label}>
    {i>0&&<line x1={L+i*20*(W-L-R)/slots} x2={L+i*20*(W-L-R)/slots} y1={T} y2={H-B} className="air-trend__period"/>}
    <text x={L+(i*20+10)*(W-L-R)/slots} y={H-6} textAnchor="middle" className="air-trend__tick">{p.label}</text>
   </g>)}
   <g className="air-trend__draw">
   <path d={`${line}L${lx},${y(0)}L${x(0)},${y(0)}Z`} className="air-trend__area"/>
   <path d={line} className="air-trend__line"/>
   </g>
   <circle cx={lx} cy={y(total)} r="4" className="air-trend__dot"/>
   {/* 和按期次看的图同一套写法：往期末端用空心点＋浅色小气泡标出该期结束时的累计；终点气泡写总数和本期新增 */}
   {series.slice(0,-1).map((vals,p)=>{const q=pts[idx(p,vals.length-1)],ex=x(idx(p,vals.length-1)),v=q.v,pw=PERIODS[p].label.length*12+String(v).length*8+20,px=Math.min(Math.max(ex,L+pw/2),W-2-pw/2);
    // 和终点气泡挤在一起时（手机上常见），小气泡改到点的下方
    const below=Math.abs(px-mcx)<(pw+mw)/2+4&&Math.abs(y(v)-y(total))<36;
    return <g key={p}><circle cx={ex} cy={y(v)} r="3.5" className="air-trend__ghost"/><g className="air-trend__callout air-trend__callout--ghost" transform={`translate(${px} ${below?y(v)+34:y(v)-10})`}><rect x={-pw/2} y={-24} width={pw} height={22} rx={11}/><path d={below?`M${ex-px-4} -24 L${ex-px} -29 L${ex-px+4} -24 Z`:`M${ex-px-4} -2 L${ex-px} 3 L${ex-px+4} -2 Z`}/><text x={0} y={-9} textAnchor="middle">{PERIODS[p].label} <tspan className="num">{v}</tspan></text></g></g>;})}
   {(()=>{const w=mw,cx=mcx;return <g className="air-trend__callout" transform={`translate(${cx} ${y(total)-12})`}><rect x={-w/2} y={-26} width={w} height={24} rx={12}/><path d={`M${lx-cx-5} -2 L${lx-cx} 4 L${lx-cx+5} -2 Z`}/><text x={0} y={-9} textAnchor="middle"><tspan className="air-trend__callout-num">{total}</tspan><tspan dx={3}>个成果</tspan><tspan dx={8} className="air-trend__callout-diff is-up">{dt}</tspan></text></g>;})()}
   {hover!==null&&<line x1={x(hover)} x2={x(hover)} y1={T} y2={H-B} className="air-trend__cross"/>}
   {pts.map((q,i)=><rect key={i} x={x(idx(q.p,q.d))-(W-L-R)/slots/2} y={T} width={(W-L-R)/slots} height={H-T-B} fill="transparent" onMouseEnter={()=>setHover(i)}/>)}
  </svg>
  {hover!==null&&(()=>{const q=pts[hover];const own=series[q.p][q.d];return <div className="air-tip" style={{left:`${x(idx(q.p,q.d))/W*100}%`}}><strong>{PERIODS[q.p].label} 第 {q.d+1} 天</strong><span>累计 <b className="num">{q.v}</b></span><span>本期 <b className="num">{own}</b></span></div>;})()}
 </div>;
}

// 面板标题照参考页：上面一行小字说明范围，下面是标题
// 图表下方的指标行：小标签在上、数字在下，竖线分隔
function Kpis({items,main=0}:{items:[string,number,string][];main?:number}){
 const icon=(l:string)=>/期数|距截止/.test(l)?CalendarDays:/获奖/.test(l)?Trophy:/案例库/.test(l)?Library:/上期/.test(l)?Clock:FileUp;
 const toneOf=(l:string)=>/获奖/.test(l)?'honor':/案例库/.test(l)?'green':/距截止|最后/.test(l)?'rose':/上期|期数/.test(l)?'neutral':'gold';
 return <dl className="air-tallys">{items.map(([l,v,u],n)=>{const I=icon(l);const tone=toneOf(l);return <div key={l} className={'air-tally air-tally--'+tone+(n===main?' is-main':'')}>
  <span className="air-tally__icon"><I size={16} strokeWidth={1.75}/></span><dt>{l}</dt><dd><span className="num">{v<0?'−'+Math.abs(v):v}</span><small>{u}</small></dd></div>;})}</dl>;
}
function Panel({title,eyebrow,meta,children,className=''}:{title:string;eyebrow?:ReactNode;meta?:ReactNode;children:ReactNode;className?:string}){
 return <section className={'air-panel '+className}><header><div className="air-panel__title">{eyebrow&&<span className="air-panel__eyebrow">{eyebrow}</span>}<h3>{title}</h3></div>{meta&&<span>{meta}</span>}</header>{children}</section>;
}
function HBars({rows,unit,limit=6}:{rows:[string,number][];unit:string;limit?:number}){
 const max=Math.max(...rows.map(r=>r[1]),1);
 return <div className="air-hbars">{rows.slice(0,limit).map(([l,v])=><div key={l} title={`${l}：${v} ${unit}`}><span>{l}</span><div className="air-bar"><i style={{width:`${v/max*100}%`}}/></div><span className="num">{v}</span></div>)}</div>;
}

// 计时翻页，照采购／研发排行（useMoverPaging）：小圆点，当前页拉长成进度条倒计时，悬停暂停，到点整页翻转
// 自动切换计时：暂停时记住剩余时间，继续时只等剩下的部分，和进度条（CSS 动画暂停后接着走）保持一致；换到新的一项才重新计满
function useDwell(run:boolean,dur:number,step:unknown,next:()=>void){
 const left=useRef(dur), since=useRef(0), nextRef=useRef(next); nextRef.current=next;
 useEffect(()=>{left.current=dur;},[step,dur]);
 useEffect(()=>{if(!run)return;since.current=performance.now();const t=setTimeout(()=>nextRef.current(),left.current);
  return ()=>{clearTimeout(t);left.current=Math.max(0,left.current-(performance.now()-since.current));};},[run,step,dur]);
}
// 换页圆点＋页码＋暂停按钮；held＝用户手动暂停（手机没有悬停，靠这个按钮停下来）
function TimerDots({page,pages,onGo,dur,at=0,playing,label,held,onToggle,manual=false}:{page:number;pages:number;onGo:(p:number)=>void;dur:number;at?:number;playing:boolean;label:string;held:boolean;onToggle:()=>void;manual?:boolean}){
 if(pages<2)return null;
 // 当前页那段进度条就是暂停键：悬停时变宽并显示暂停图标；暂停后一直显示播放图标。手机没有悬停，直接点它
 // manual：只手动翻页（不计时、没有暂停键），用前后箭头加页码
 if(manual)return <div className="air-timer air-timer--arrows" aria-label={label}><button type="button" className="icon-button" aria-label="上一页" disabled={page===0} onClick={()=>onGo(page-1)}><ChevronLeft size={16} strokeWidth={1.75}/></button><span className="air-timer__count num">{page+1}/{pages}</span><button type="button" className="icon-button" aria-label="下一页" disabled={page===pages-1} onClick={()=>onGo(page+1)}><ChevronRight size={16} strokeWidth={1.75}/></button></div>;
 return <div className="air-timer" aria-label={label} data-paused={!playing} data-held={held} data-manual={manual||undefined}>{Array.from({length:pages},(_,n)=>{const on=n===page;return <button key={n} type="button" className="air-timer__dot" aria-label={on?(manual?`第 ${n+1} 页`:held?'继续自动切换':'暂停自动切换'):`查看第 ${n+1} 页`} aria-current={on?'page':undefined} aria-pressed={on&&!manual?held:undefined} title={on?(manual?undefined:held?'继续自动切换':'暂停自动切换'):`查看第 ${n+1} 页`} onClick={()=>{if(on){if(!manual)onToggle();}else onGo(n);}}>
  <i key={on?`${page}-${at}`:n} style={on?{'--dur':`${dur}ms`,'--at':`${-at}ms`} as CSSProperties:undefined}>{on&&!manual&&<span className="air-timer__icon">{held?<Play size={14} strokeWidth={1.75}/>:<Pause size={14} strokeWidth={1.75}/>}</span>}</i>
 </button>;})}
  <span className="air-timer__count num" aria-hidden="true">{page+1}/{pages}</span>
 </div>;
}
// 记住刚离开的那一页，让它翻出去
// 概览入场：首屏以下的板块先停在入场起点（data-defer），滚到可见时（data-inview）再播放，避免在屏幕外白白播完
function useRevealOnScroll(dep:unknown){
 const ref=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{const box=ref.current;if(!box||typeof IntersectionObserver==='undefined')return;
  const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){(e.target as HTMLElement).dataset.inview='';io.unobserve(e.target);}},{threshold:.15});
  const fold=window.innerHeight*.9;
  for(const el of Array.from(box.children) as HTMLElement[]){
   if(el.dataset.inview!==undefined)continue;
   if(el.dataset.defer!==undefined||el.getBoundingClientRect().top>fold){el.dataset.defer='';io.observe(el);}else el.dataset.inview='';
  }
  return ()=>io.disconnect();},[dep]);
 return ref;
}
// 元素是否在可视区内（用于离屏暂停自动轮播）
function useInView<T extends Element>(){
 const ref=useRef<T>(null);const [vis,setVis]=useState(true);
 useEffect(()=>{const el=ref.current;if(!el||typeof IntersectionObserver==='undefined')return;
  const io=new IntersectionObserver(([e])=>setVis(e.isIntersecting),{threshold:.25});io.observe(el);return ()=>io.disconnect();},[]);
 return [ref,vis] as const;
}
function useRetiring(page:number){
 const [prev,setPrev]=useState<number|null>(null);const last=useRef(page);
 useEffect(()=>{if(last.current!==page){setPrev(last.current);last.current=page;}},[page]);
 return prev;
}

const SHARE_DWELL=8000;
// 共享会之前：每项是一张分享预告海报（深色品牌底，写明分享人、用 AI 之后的变化和日期）；共享会之后换成带 PPT 页数的现场卡片
function SharePoster({c,no,delay,onOpen}:{c:Case;no:number;delay:number;onOpen:(c:Case)=>void}){
 const k=COVERS[c.id], I=k?.icon??Presentation;
 return <button type="button" className="air-sc air-poster" style={{transitionDelay:`${delay}ms`}} onClick={()=>onOpen(c)}>
  <span className="air-poster__top"><span className="air-poster__no num">{String(no).padStart(2,'0')}</span>{formsOf(c)[0]&&<span className="air-poster__type">{formsOf(c)[0].replace(/（.*?）/,'')}</span>}<span className="air-poster__mark"><I size={16} strokeWidth={1.75}/></span></span>
  <span className="air-poster__name"><strong className="air-poster__title">{c.name}</strong><Tier c={c}/></span>
  <span className="air-poster__hook">{k?oneLine(k.change):c.why}</span>
  <span className="air-poster__who"><b>{c.owner}</b><small>{c.dept}</small></span>
 </button>;
}
// 设计预览：共享会后的分享卡——新版「讲稿」风格与原 PPT 截图对比
// 讲稿卡：讲台上码着一叠讲稿，最前一页是这一讲的标题页——大号序号、档位、成果名，页脚是主题小标识和成果类型；卡片右下角（讲者名牌旁）放大号主题图标做浅色水印；
// 卡片下方是讲者（姓氏圆章、姓名、部门）。和获奖名单的深色封面区分：获奖讲「结果」，这里讲「谁上台讲了什么」
// 示例头像（扁平插画，非真实人物）；正式版取企业微信头像，取不到时显示姓氏方块
const AVATAR_NO:Record<string,number>={'邓学劲':1,'黄伟强':2,'李盈':3,'李树荣':4,'曾淇':5,'梁秋敏':6,'梁健儿':7,'邓彩容':8,'冯柔媚':9,'万凤':10};
const avatarOf=(name:string)=>AVATAR_NO[name]?new URL('./avatars/a'+AVATAR_NO[name]+'.svg',import.meta.url).href:null;
// 标题按词断行：用浏览器分词在词与词之间放断点，配合 keep-all，避免「BOM-AI识／别变化推送」这种拆词
const seg=typeof Intl!=='undefined'&&'Segmenter' in Intl?new Intl.Segmenter('zh',{granularity:'word'}):null;
function Words({t}:{t:string}){if(!seg)return <>{t}</>;return <>{[...seg.segment(t)].map((w,i)=><Fragment key={i}>{i>0&&<wbr/>}{w.segment}</Fragment>)}</>;}
function ShareDeck({c,no,pp,delay,lit,onOpen}:{c:Case;no:number;pp:number;delay:number;lit?:boolean;onOpen:(c:Case)=>void}){
 const I=COVERS[c.id]?.icon??Presentation, f=formsOf(c)[0]?.replace(/（.*?）/,''), os=c.owner.split('、');
 return <button type="button" className="air-sc air-talk" data-lit={lit||undefined} style={{transitionDelay:`${delay}ms`}} onClick={()=>onOpen(c)}>
  {/* 悬停／键盘选中时：右上角打向讲者的金色光束（光在束里流动）、头像上的光斑、光里飘动的光粒子 */}
  <span className="air-spot" aria-hidden="true"><span className="air-spot__beam"/><span className="air-spot__pool"/><span className="air-spot__dust">{Array.from({length:12},(_,i)=><i key={i}/>)}</span></span>
  <span className="air-talk__stage">
   <span className="air-talk__sheet" aria-hidden="true"/>
   <span className="air-talk__slide">
    <span className="air-talk__head"><span className="air-talk__no num" aria-label={`第 ${no} 讲`}>{String(no).padStart(2,'0')}</span><Tier c={c}/></span>
    <strong className="air-talk__title"><Words t={c.name}/></strong>
    <span className="air-talk__foot"><span className="air-talk__icon" aria-hidden="true"><I size={14} strokeWidth={1.75}/></span>{f&&<span className="air-talk__form">{f}</span>}</span>
   </span>
  </span>
  <span className="air-talk__mark" aria-hidden="true"><I size={56} strokeWidth={1.25}/>{/* ds-allow: 桌面水印插画，不是界面图标 */}</span>
  <span className="air-talk__who">
   {/* 头像：正式版取企业微信头像；取不到时用姓氏方块 */}
   <span className="air-talk__avatars" aria-hidden="true">{os.slice(0,2).map(o=>{const a=avatarOf(o);return <span key={o}>{a?<img src={a} alt=""/>:o[0]}</span>;})}</span>
   <span className="air-talk__person"><b title={c.owner}>{os.join('、')}</b><small>{c.dept}</small></span>
   <span className="sr-only">，PPT {pp} 页</span>
  </span>
 </button>;
}
function ShareCarousel({items,shareDone,shareDay,onOpen,meta}:{items:Case[];shareDone:boolean;shareDay:string;onOpen:(c:Case)=>void;meta:ReactNode}){
 const [box,bw]=useWidth(720);
 const per=bw<520?1:bw<760?2:bw<1000?3:5, pages=Math.max(1,Math.ceil(items.length/per));
 const [page,setPage]=useState(0);
 const reduce=typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
 const prev=useRetiring(page);
 useEffect(()=>{if(page>=pages)setPage(0);},[page,pages]);
 // 不自动翻页：上面的获奖名单已在自动轮播，两处同时动会抢注意力；这里只手动翻页
 return <div className="air-carousel">
  <div className="air-flip" ref={box} data-reduced={reduce}>{Array.from({length:pages},(_,pg)=><div key={pg} className="air-flip__page air-shares" style={{'--per':per} as CSSProperties} data-active={pg===page} data-retiring={prev===pg&&pg!==page} aria-hidden={pg!==page} inert={pg!==page}>
   {items.slice(pg*per,pg*per+per).map((c,n)=>{const k=pg*per+n, pp=slidesOf(c).length;
    if(!shareDone)return <SharePoster key={c.id} c={c} no={k+1} delay={n*30} onOpen={onOpen}/>;
    return <ShareDeck key={c.id} c={c} no={k+1} pp={pp} delay={n*30} lit={per===1&&pg===page} onOpen={onOpen}/>;})}
  </div>)}</div>
  {/* 底部：左边共享会信息（日期、上台项数、PPT 份数），右边手动翻页 */}
  <footer className="air-timer-bar air-share-foot">{meta}{pages>1&&<TimerDots manual page={page} pages={pages} onGo={setPage} dur={SHARE_DWELL} playing={false} held={false} onToggle={()=>{}} label="现场分享分页"/>}</footer>
 </div>;

}

// 获奖展台：左边大图固定位置，展示当前高亮的一项；右边名单逐项往下高亮，每页 5 项，走完自动翻页
// 获奖成果封面：按成果内容设计的主题图标、关键数字和流程（数字取自评审材料）
type CoverSpec={icon:LucideIcon;pain:string;change:string;fig?:string;unit?:string;note?:string;flow:string[]};
// value：一句话价值；fig/unit：关键数字；note：数字的口径。都取自评审材料，正式版来自提报表单
// 封面两行：pain＝原来的麻烦，change＝用 AI 之后的变化；数字（fig/unit/note）和流程（flow）只在详情页出现
const COVERS:Record<number,CoverSpec>={
 28:{icon:GitCompareArrows,pain:'研发改了 BOM|要挨个通知计划、品质和 PMC',change:'AI 自动比对新旧 BOM|差异一出就[推送给下游部门]',fig:'16',unit:'批变更',note:'上线 9 天，涉及 88 个 BOM',flow:['研发改 BOM','AI 比对','推送下游']},
 12:{icon:CalendarCheck,pain:'每月考勤要逐人对照规则核对|再手工做两张表',change:'AI 按部门规则核对考勤|[自动生成考勤双表]',fig:'4 → 1',unit:'小时',note:'品质部每月考勤制表',flow:['导出考勤','核对规则','生成双表']},
 34:{icon:FlaskConical,pain:'研发任务和工时散在各处|月底靠人一个个催填',change:'派单、企微提醒和工时汇总|[集中在一个系统里]',fig:'9',unit:'个研发项目',note:'已在系统试运行',flow:['分派任务','企微提醒','汇总工时']},
 1:{icon:SquareKanban,pain:'派出去的任务|只能一个个追问进度',change:'看板显示谁接了、快到期|[到期自动提醒]',fig:'0',unit:'次人工催办',note:'到期任务自动推送给责任人',flow:['派发任务','跟踪进度','督办闭环']},
 3:{icon:LayoutDashboard,pain:'客服月报要从多张表里/手工拼数据',change:'工作台自动汇总数据|急单、回桶月报[一键生成]',fig:'2',unit:'份月报',note:'急单、回桶月报一键生成',flow:['读取数据','生成月报','发管理群']},
 18:{icon:Droplets,pain:'防水配方靠反复打样试错|开发周期长',change:'AI [先预测防水等级]|工程师再挑方案去试验',fig:'0–0.5',unit:'级',note:'早期验证的预测差值',flow:['输入配方','AI 预测','筛选方案']},
 32:{icon:ScanSearch,pain:'检验时要逐项翻标准|手工核对检测值',change:'AI 读取 MES 工单比对标准|[异常直接提示]',fig:'12 → 2',unit:'分钟',note:'单次检验判断',flow:['读取工单','比对标准','提示异常']},
 4:{icon:ReceiptText,pain:'每份合同/都要照着发票手工录入',change:'AI 读取发票并套用模板|直接[生成合同草稿]',fig:'9.5',unit:'小时 / 月',note:'每月约 143 份合同',flow:['读取发票','匹配模板','生成合同']},
 16:{icon:Handshake,pain:'找新供应商要翻遍网站和名录|信息分散',change:'输入原料名称|AI 汇总[供应商和联系方式]',fig:'1',unit:'笔实际匹配',note:'采购群同事反馈，已进入拿样',flow:['输入原料','AI 检索','输出线索']},
 25:{icon:RefreshCw,pain:'放料进度要在群消息/和共享表之间来回核对',change:'AI 读取放料消息并校验品名|[自动回写共享表]',fig:'1',unit:'位同事已使用',note:'技能中心记录，11 月 17 日起运行',flow:['读取消息','校验品名','回写表格']},
 21:{icon:Package,pain:'每月对账要手工/匹配、拆分、汇总包材数据',change:'导入当月数据|AI 汇总并[生成月度台账]',fig:'3',unit:'小时 / 月',note:'原来手工整理台账的用时',flow:['匹配数据','拆分汇总','生成台账']},
};
// 文案里用断点写好怎么分两行：「|」处一行时用逗号连接、两行时去掉逗号；「/」处一行时直接相连
const oneLine=(t:string)=>t.replace(/\|/g,'，').replace(/\//g,'').replace(/[[\]]/g,'');
// 「[...]」标出重点词，在封面上加框
const keyed=(t:string)=>t.split(/(\[[^\]]*\])/).map((x,i)=>x.startsWith('[')?<mark className="air-key" key={i}>{x.slice(1,-1)}</mark>:x);
function Phrase({t}:{t:string}){const [a,b]=t.split(/[|/]/);
 return <><span className="air-phrase__one">{keyed(t.replace(/\|/g,'，').replace(/\//g,''))}</span>{b!==undefined&&<span className="air-phrase__two"><span>{keyed(a)}</span><span>{keyed(b)}</span></span>}</>;}
// 一行放得下就一行，放不下就按断点分两行
function useSemanticWrap(){
 const ref=useRef<HTMLSpanElement>(null);
 useEffect(()=>{const box=ref.current;if(!box)return;
  const fit=()=>{for(const line of box.querySelectorAll<HTMLElement>('.air-cover__line')){const one=line.querySelector<HTMLElement>('.air-phrase__one'),host=one?.parentElement;if(!one||!host)continue;
   line.removeAttribute('data-wrap');if(one.scrollWidth>host.clientWidth+1&&line.querySelector('.air-phrase__two'))line.setAttribute('data-wrap','');}};
  fit();const ro=new ResizeObserver(fit);ro.observe(box);return ()=>ro.disconnect();},[]);
 return ref;
}
function AwardCover({c}:{c:Case;period?:string}){
 const wrapRef=useSemanticWrap();const k=COVERS[c.id];if(!k)return null;const I=k.icon;
 return <span className={'air-cover air-cover--'+(c.group==='二档'?'two':'three')} aria-hidden="true">
  <span className="air-cover__text" ref={wrapRef}>
   <span className="air-cover__line air-cover__line--pain"><i>原来</i><span><Phrase t={k.pain}/></span></span>
   <span className="air-cover__line air-cover__line--change"><i>现在</i><strong><Phrase t={k.change}/></strong></span>
  </span>
  <span className="air-cover__mark"><I size={56} strokeWidth={1.25}/>{/* ds-allow: 封面主视觉插画，不是界面图标 */}</span>
 </span>;
}

const AWARD_PAGE=5, AWARD_DWELL=5000;
function AwardStage({items,reviewer,onOpen}:{items:Case[];reviewer:boolean;onOpen:(c:Case)=>void}){
 const [i,setI]=useState(0);
 const [paused,setPaused]=useState(false);
 const reduce=typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
 const [held,setHeld]=useState(reduce);
 const [honorRef,onScreen]=useInView<HTMLDivElement>();
 useDwell(!paused&&!held&&onScreen&&items.length>1,AWARD_DWELL,i,()=>setI(v=>(v+1)%items.length));
 const c=items[i], pages=Math.ceil(items.length/AWARD_PAGE), page=Math.floor(i/AWARD_PAGE);
 const go=(p:number)=>setI(p*AWARD_PAGE);
 const prev=useRetiring(page);
 return <div className="air-honor" ref={honorRef} onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)} onFocus={()=>setPaused(true)} onBlur={()=>setPaused(false)}>
  <button type="button" className="air-honor__screen" onClick={()=>onOpen(c)} aria-label={`查看 ${c.name}`}>
   <span className="air-honor__pic" key={c.id}>{COVERS[c.id]?<AwardCover c={c} period="11 月期"/>:c.pics[0]?<img src={pic(c.pics[0].src)} alt="" loading="lazy"/>:<FileText size={20} strokeWidth={1.75}/>}</span>
   <span className="air-honor__info" key={'i'+c.id}>
    <span className="air-honor__title"><strong>{c.name}</strong><span className="air-honor__top"><Tier c={c}/>{SHARED.has(c.id)&&<span className="air-honor__share"><Presentation size={14} strokeWidth={1.75}/>现场分享</span>}{reviewer&&<span className="num air-muted">{c.score} 分</span>}</span></span>
    <small>{c.dept} · {c.owner}</small>
    {!COVERS[c.id]&&<p>{c.why}</p>}
   </span>
  </button>
  <div className="air-honor__side">
   <div className="air-flip" data-reduced={reduce}>{Array.from({length:pages},(_,pg)=><ol key={pg} className="air-flip__page air-honor__list" data-active={pg===page} data-retiring={prev===pg&&pg!==page} aria-hidden={pg!==page} inert={pg!==page}>
    {items.slice(pg*AWARD_PAGE,pg*AWARD_PAGE+AWARD_PAGE).map((x,n)=>{const k=pg*AWARD_PAGE+n;return <li key={x.id} style={{transitionDelay:`${n*30}ms`}}><button type="button" className={k===i?'is-active':''} aria-current={k===i?'true':undefined} onClick={()=>setI(k)} onDoubleClick={()=>onOpen(x)}>
     <span className="air-honor__no num">{String(k+1).padStart(2,'0')}</span>
     <span className="air-honor__text"><strong><span className="air-honor__name">{x.name}</span>{HAS_PPT.has(x.id)&&<span className="air-honor__ppt" title="有分享 PPT" aria-label="有分享 PPT" role="img"><Presentation size={16} strokeWidth={1.75}/></span>}</strong><small>{x.dept} · {x.owner}</small></span>
     <Tier c={x}/>
    </button></li>;})}
   </ol>)}</div>
   <footer className="air-timer-bar"><TimerDots page={page} pages={pages} onGo={go} dur={Math.min(AWARD_PAGE,items.length-page*AWARD_PAGE)*AWARD_DWELL} at={(i-page*AWARD_PAGE)*AWARD_DWELL} playing={!paused&&!held&&onScreen} held={held} onToggle={()=>setHeld(v=>!v)} label="获奖名单分页"/></footer>
  </div>
 </div>;
}

function ShareMeta({day,items,done}:{day:string;items:Case[];done:boolean}){
 const [m,d]=day.split('-').map(Number), wk='日一二三四五六'[new Date(2026,m-1,d).getDay()];
 const ppt=items.filter(c=>HAS_PPT.has(c.id)).length;
 // 面板标题右侧的一行信息：图标＋数字＋单位，不加底框，和「往期成果」等标题右侧信息同一层级
 return <span className="air-sharemeta">
  <span className="air-sharemeta__date"><CalendarDays size={14} strokeWidth={1.75}/><b className="num">{m}</b>月<b className="num">{d}</b>日<small>周{wk}</small></span>
  <span><Users size={14} strokeWidth={1.75}/><b className="num">{items.length}</b>{done?'项上台':'项将分享'}</span>
  {done?<span><Presentation size={14} strokeWidth={1.75}/><b className="num">{ppt}</b>份 PPT</span>:<span><Clock size={14} strokeWidth={1.75}/><b className="num">14:00</b>开始</span>}
 </span>;
}

function PeriodResults({items,reviewer,period,shareDay,shareDone,onOpen,onAwards,onShares}:{items:Case[];reviewer:boolean;period:string;shareDay:string;shareDone:boolean;onOpen:(c:Case)=>void;onAwards:()=>void;onShares:()=>void}){
 const shared=sharedCases;
 return <>
  <Panel title="获奖名单" eyebrow={<>{period} · 获奖 <span className="num">{items.length}</span> 项 · <span className="num">{new Set(items.flatMap(c=>c.owner.split('、'))).size}</span> 人</>} meta={<button type="button" className="air-link air-panel__link" onClick={onAwards}>全部获奖<ChevronRight size={16} strokeWidth={1.75}/></button>}>
   <AwardStage items={items} reviewer={reviewer} onOpen={onOpen}/>
  </Panel>
  <Panel title={shareDone?'案例分享':'案例分享预告'} eyebrow={<>{period} · {shareDone?'共享会已举行':'共享会即将举行'}</>} meta={<button type="button" className="air-link air-panel__link" onClick={onShares}>全部分享<ChevronRight size={16} strokeWidth={1.75}/></button>}>
   <ShareCarousel items={shared} shareDone={shareDone} shareDay={shareDay} onOpen={onOpen} meta={<ShareMeta day={shareDay} items={shared} done={shareDone}/>}/>
  </Panel>
 </>;
}

function Overview({role,stage,onGo,onOpen,onAwards,onShares}:{role:Role;stage:Stage;onGo:(p:Page)=>void;onOpen:(c:Case)=>void;onAwards:()=>void;onShares:()=>void}){
 const reviewer=role!=='员工';
 const open=isOpen(stage), meta=STAGE_META[stage];
 const revealRef=useRevealOnScroll(stage);
 const published=stage==='已公布'||stage==='共享会';
 const [range,setRange]=useState<'历史累计'|'12 月期'|'11 月期'>('历史累计');
 const dec=open?DEC_CUM:DEC_FULL, total=38+dec[dec.length-1];
 const action=open?(reviewer?<button type="button" className="secondary-button" onClick={()=>onGo('manage')}><ClipboardList size={16} strokeWidth={1.75}/>查看提报</button>:<button type="button" className="primary-button air-rim" onClick={()=>onGo('submit')}><FileUp size={16} strokeWidth={1.75}/>{stage==='即将截止'?'抓紧提报':'提报成果'}</button>)
  :stage==='评审中'?(reviewer?<button type="button" className="primary-button air-rim" onClick={()=>onGo('manage')}><ClipboardCheck size={16} strokeWidth={1.75}/>开始评审</button>:<button type="button" className="secondary-button" onClick={()=>onGo('submit')}><PenLine size={16} strokeWidth={1.75}/>我的提报</button>)
  :<button type="button" className="secondary-button" onClick={()=>onGo('cases')}><Trophy size={16} strokeWidth={1.75}/>看获奖成果</button>;
 return <div className="air-page air-dash" ref={revealRef}>
  <section className={`air-strip ${meta.cls}`} aria-label="本期进度">
   <StageLead stage={stage} eyebrow/>
   <StageFlow key={stage} stage={stage}/>
   <div className="air-strip__action">{action}</div>
  </section>

  {published
   ?<PeriodResults items={awarded} reviewer={reviewer} period="2026 年 12 月期" shareDay="12-30" shareDone={stage==='共享会'} onOpen={onOpen} onAwards={onAwards} onShares={onShares}/>
   :<div className="air-dash__row">
    <Panel title="成果数量" eyebrow={range==='历史累计'?SINCE_START:range==='12 月期'?'2026 年 12 月期 · 逐日累计':'2026 年 11 月期 · 逐日累计'} meta={<div className="air-range" role="group" aria-label="统计范围">
     <button type="button" className={range==='历史累计'?'is-active':''} aria-pressed={range==='历史累计'} onClick={()=>setRange('历史累计')}>历史累计</button>
     <WorkbenchOptionMenu className={'air-range__menu'+(range!=='历史累计'?' is-active':'')} label="选择期次" value={range==='历史累计'?'':range} options={[{value:'12 月期',label:'12 月期'},{value:'11 月期',label:'11 月期'}]} onSelect={v=>setRange(v as '12 月期'|'11 月期')} display={range==='历史累计'?'期次':range}/>
    </div>} className="air-panel--wide air-panel--accum">
     {range==='历史累计'?<AccumChart dec={dec}/>
      :range==='12 月期'?<TrendChart key="dec" cur={dec} curLabel="12 月期" prev={NOV_CUM} prevLabel="11 月期"/>
      :<TrendChart key="nov" cur={NOV_CUM} curLabel="11 月期"/>}
     <Kpis items={range==='历史累计'?[['期数',2,'期'],['累计提报',total,'项'],['获奖',awarded.length,'项'],['入案例库',38,'项']]
      :range==='12 月期'?(open?[['本期已提报',dec[dec.length-1],'项'],['上期同期',NOV_CUM[dec.length-1],'项'],['上期全期',38,'项'],['距截止',9,'天']]:[['本期提报',24,'项'],['上期提报',38,'项'],['比上期',-14,'项']])
      :[['提报',38,'项'],['最后 5 天',20,'项'],['获奖',awarded.length,'项'],['入案例库',38,'项']]} main={range==='历史累计'?1:0}/>
    </Panel>
    {/* 「查看更多」统一放标题右侧：评审人去提报管理；员工没有可去的页面，改为眉标提示「评审后公开」 */}
    <Panel title="最新提报" eyebrow={<>2026 年 12 月期 · 已收到 <span className="num">{open?6:24}</span> 项提报{!reviewer&&' · 评审后公开'}</>} meta={reviewer?<button type="button" className="air-link air-panel__link" onClick={()=>onGo('manage')}>提报管理<ChevronRight size={16} strokeWidth={1.75}/></button>:undefined}>
     <ul className="air-feed air-feed--fill">{RECENT.slice(0,5).map(([d,t,dept,who,type])=><li key={t}><span className="num">{d}</span><span><strong>{t}</strong><small>{dept} · {who}</small></span><span className="air-feed__type" title="成果形态（提报人填写）">{type.replace(/（.*?）/,'')}</span></li>)}</ul>
    </Panel>
   </div>}

  <Leaderboard/>

  {/* 本期公布前回顾上期；公布后上面已是本期获奖，往期去案例库按期次看 */}
  {!published&&<PeriodResults items={awarded} reviewer={reviewer} period="2026 年 11 月期" shareDay="11-30" shareDone onOpen={onOpen} onAwards={onAwards} onShares={onShares}/>}
  <p className="air-panel__note air-dash__foot">12 月期数字、现场分享名单与 PPT、排行榜的中心划分为设计示例；11 月期获奖来自评审文件。</p>
 </div>;
}

/* ---------- 本期阶段：首页卡片与概览共用 ---------- */
const STEPS=[['提报','12-01'],['评审','12-21'],['公布','12-28'],['共享','12-30']];
const isOpen=(stage:Stage)=>stage==='提报中'||stage==='即将截止';
const daysLeft=(stage:Stage)=>stage==='即将截止'?2:9;
function StageLead({stage,eyebrow}:{stage:Stage;eyebrow?:boolean}){
 const open=isOpen(stage);
 // 工作台首页卡片与概览进度卡片同一写法：（概览多一行期次眉标）主信息 + 说明行；主信息按文字基线对齐，说明行紧贴主信息成一组；日期一律中文写法
 const sub=open?<>截止 12 月 20 日 周日 23:59</>:stage==='评审中'?<>12 月 28 日 周一 公布结果</>:stage==='已公布'?<>一档 1 · 二档 2 · 三档 4</>:<>12 月 30 日 周三 14:00</>;
 return <div className={'air-hero2__lead air-lead--v1'+(eyebrow?' air-hero2__lead--eyebrow':' air-lead--plain')}>
  {eyebrow&&<PeriodLabel stage={stage} className="air-strip__eyebrow"/>}
  {open?<strong className="air-hero2__big"><span className="num">{daysLeft(stage)}</span><small>天后截止</small></strong>
  :<strong className="air-hero2__big air-hero2__big--text"><span>{stage==='评审中'?'评审中':stage==='已公布'?'结果已公布':'共享会'}</span></strong>}
  <span className="air-lead__sub">{sub}</span>
 </div>;
}
// 期次 + 阶段胶囊：工作台首页卡片与概览进度卡片共用，里外同一写法（期次在前、阶段胶囊在后）
function PeriodLabel({stage,className}:{stage:Stage;className:string}){
 return <span className={className+' air-period'}>2026 年 12 月期<span className={`air-status ${STAGE_META[stage].pill}`}>{stage}</span></span>;
}
function StageFlow({stage}:{stage:Stage}){
 const open=isOpen(stage),cur=STAGE_META[stage].cur,today=open?20-daysLeft(stage):21;
 // 出场编排（毫秒）：日格从左往右充能，到今天停；提报期结束的阶段接着沿连线点亮后面的节点
 const BASE=200,STEP=30,filled=Math.min(today,21)-1,cellsEnd=BASE+filled*STEP;
 // 节点越多走得越快，总时长不随阶段拉长：评审中 420ms 一步，已公布 320ms，共享会 260ms
 const gap=stage==='共享会'?260:stage==='已公布'?320:420;
 const nodeAt=(i:number)=>i===0?120:open?cellsEnd+80+(i-1)*460:120+i*gap, lineAt=(k:number)=>nodeAt(k)+Math.round(gap/3);
 const ms=(v:number)=>({'--t':`${v}ms`} as CSSProperties);
 const node=(i:number)=>{const Icon=[Upload,ClipboardCheck,Megaphone,Presentation][i];const st=i<cur?'is-done':i===cur?'is-current':'';return <li key={'n'+i} className={'air-flow__node '+st} style={ms(nodeAt(i))} aria-current={i===cur?'step':undefined}><span className="air-stage__icon"><Icon size={14} strokeWidth={1.75}/></span><span className="air-stage__label">{STEPS[i][0]}</span><small className="num">{STEPS[i][1]}</small></li>;};
 // 提报期结束后（评审中／已公布／共享会）不再显示逐日格子，四个节点用连线均分
 return <ol className={'air-flow'+(open?'':' air-flow--closed')} aria-label="本期进度">
  {node(0)}
  {open?<><li className={'air-flow__line air-flow__line--narrow'} aria-hidden="true"/>
  <li className="air-flow__days" aria-label={`提报期第 ${today} 天，共 20 天`}>
   <div className="air-days__cells">{Array.from({length:20},(_,i)=>{const d=i+1;return <i key={d} className={d<today?'is-past':d===today?'is-today':''} style={ms(BASE+i*STEP)} title={`12-${String(d).padStart(2,'0')}`}/>;})}</div>
   <div className="air-days__axis"><span className="air-days__today" style={{left:`${(today-0.5)/20*100}%`}}>今天</span></div>
  </li></>
  :<li className="air-flow__line is-done" style={ms(lineAt(0))} aria-hidden="true"/>}
  {node(1)}<li className={'air-flow__line'+(cur>1?' is-done':'')} style={ms(lineAt(1))} aria-hidden="true"/>{node(2)}<li className={'air-flow__line'+(cur>2?' is-done':'')} style={ms(lineAt(2))} aria-hidden="true"/>{node(3)}
 </ol>;
}

/* ---------- 工作台首页（入口卡片） ---------- */
function MiniTrend(){
 const W=240,H=72,P=4,max=40,x=(i:number)=>P+i*(W-2*P)/19,y=(v:number)=>P+(H-2*P)*(1-v/max);
 const path=(v:number[])=>v.map((n,i)=>`${i?'L':'M'}${x(i)},${y(n)}`).join('');
 const t=DEC_CUM.length-1;
 return <svg className="air-mini" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`第 ${t+1} 天累计 ${DEC_CUM[t]} 项；11 月期同期 ${NOV_CUM[t]} 项，全期 38 项`}>
  <line x1={P} x2={W-P} y1={H-P} y2={H-P} className="air-trend__grid"/>
  <path d={path(NOV_CUM)} className="air-trend__line air-trend__line--prev"><title>11 月期逐日累计，全期 38 项</title></path>
  <path d={`${path(DEC_CUM)}L${x(t)},${y(0)}L${x(0)},${y(0)}Z`} className="air-trend__area"/>
  <path d={path(DEC_CUM)} className="air-trend__line"/>
  <circle cx={x(t)} cy={y(DEC_CUM[t])} r="4" className="air-trend__dot"><title>12 月期第 {t+1} 天：{DEC_CUM[t]} 项</title></circle>
 </svg>;
}

/* AI成果共享应用图标：琥珀渐变底 + 白色成果卡 + 铜色奖章（星）+ AI 星芒。颜色全部取 token。 */
// 与 AI小组标志同一体系：黑色连续曲率方圆 + 1px 高光边 + 两层金色棱面；这里把上层棱面做成奖杯杯身，下层做成底座
// 应用图标里的奖杯图形单色版：跟随文字颜色，星芒镂空，用在菜单等需要线性图标的地方
function AiResultsGlyph({size=16}:{size?:number}){
 const ear='M21 17.4H17.4C16.85 17.4 16.4 17.85 16.4 18.4V21C16.4 23.4 18 25.4 20.3 26L21 26.2V23.8C19.8 23.4 18.9 22.3 18.9 21V19.7H21Z';
 return <svg className="air-glyph" width={size} height={size} viewBox="15 14 34 37" fill="currentColor" aria-hidden="true">
  <defs><mask id="air-glyph-cut"><rect x="0" y="0" width="64" height="64" fill="white"/><path d="M32 18.6C32.5 21.1 32.9 21.5 35.4 22C32.9 22.5 32.5 22.9 32 25.4C31.5 22.9 31.1 22.5 28.6 22C31.1 21.5 31.5 21.1 32 18.6Z" fill="black"/></mask></defs>
  <g fillOpacity=".72"><path d={ear}/><path d={ear} transform="matrix(-1 0 0 1 64 0)"/></g>
  <path mask="url(#air-glyph-cut)" d="M22 15H42C42.55 15 43 15.45 43 16V25.2C43 25.8 42.7 26.3 42.2 26.6L32.8 32.2C32.3 32.5 31.7 32.5 31.2 32.2L21.8 26.6C21.3 26.3 21 25.8 21 25.2V16C21 15.45 21.45 15 22 15Z"/>
  <g fillOpacity=".72"><rect x="30.6" y="32.6" width="2.8" height="5.4" rx=".6"/><path d="M19.8 35.1L31.2 41.3C31.7 41.6 32.3 41.6 32.8 41.3L44.2 35.1C44.6 34.9 45 35.2 45 35.7V42C45 42.6 44.7 43.1 44.2 43.4L32.8 49.6C32.3 49.9 31.7 49.9 31.2 49.6L19.8 43.4C19.3 43.1 19 42.6 19 42V35.7C19 35.2 19.4 34.9 19.8 35.1Z" transform="matrix(.77 0 0 .77 7.36 10.4)"/></g>
 </svg>;
}
function AiResultsMark({size=48}:{size?:number}){
 return <svg className="wb-appicon" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
  <defs>
   <linearGradient id="air-ink" x1="32" y1="2" x2="32" y2="62" gradientUnits="userSpaceOnUse"><stop className="air-s-ink-top"/><stop offset="1" className="air-s-ink-bottom"/></linearGradient>
   <linearGradient id="air-top" x1="32" y1="15" x2="32" y2="34" gradientUnits="userSpaceOnUse"><stop className="air-s-gold-light"/><stop offset="1" className="air-s-gold"/></linearGradient>
   <linearGradient id="air-bot" x1="32" y1="32" x2="32" y2="50" gradientUnits="userSpaceOnUse"><stop className="air-s-gold"/><stop offset="1" className="air-s-gold-deep"/></linearGradient>
  </defs>
  <path d="M32 2C48.8 2 55.2 2 58.6 5.4C62 8.8 62 15.2 62 32C62 48.8 62 55.2 58.6 58.6C55.2 62 48.8 62 32 62C15.2 62 8.8 62 5.4 58.6C2 55.2 2 48.8 2 32C2 15.2 2 8.8 5.4 5.4C8.8 2 15.2 2 32 2Z" fill="url(#air-ink)" className="air-mark-rim"/>
  {/* 杯耳：下层金，88% */}
  <g fill="url(#air-bot)" fillOpacity=".88">
   <path d="M21 17.4H17.4C16.85 17.4 16.4 17.85 16.4 18.4V21C16.4 23.4 18 25.4 20.3 26L21 26.2V23.8C19.8 23.4 18.9 22.3 18.9 21V19.7H21Z"/>
   <path d="M21 17.4H17.4C16.85 17.4 16.4 17.85 16.4 18.4V21C16.4 23.4 18 25.4 20.3 26L21 26.2V23.8C19.8 23.4 18.9 22.3 18.9 21V19.7H21Z" transform="matrix(-1 0 0 1 64 0)"/>
  </g>
  {/* 杯身：上层棱面 */}
  <path d="M22 15H42C42.55 15 43 15.45 43 16V25.2C43 25.8 42.7 26.3 42.2 26.6L32.8 32.2C32.3 32.5 31.7 32.5 31.2 32.2L21.8 26.6C21.3 26.3 21 25.8 21 25.2V16C21 15.45 21.45 15 22 15Z" fill="url(#air-top)"/>
  {/* AI 星芒：镂空在杯身上 */}
  <path d="M32 18.6C32.5 21.1 32.9 21.5 35.4 22C32.9 22.5 32.5 22.9 32 25.4C31.5 22.9 31.1 22.5 28.6 22C31.1 21.5 31.5 21.1 32 18.6Z" className="air-mark-spark"/>
  {/* 杯柄 + 底座：下层棱面，沿用标志下层的折角形状 */}
  <g fill="url(#air-bot)" fillOpacity=".88">
   <rect x="30.6" y="32.6" width="2.8" height="5.4" rx=".6"/>
   <path d="M19.8 35.1L31.2 41.3C31.7 41.6 32.3 41.6 32.8 41.3L44.2 35.1C44.6 34.9 45 35.2 45 35.7V42C45 42.6 44.7 43.1 44.2 43.4L32.8 49.6C32.3 49.9 31.7 49.9 31.2 49.6L19.8 43.4C19.3 43.1 19 42.6 19 42V35.7C19 35.2 19.4 34.9 19.8 35.1Z" transform="matrix(.77 0 0 .77 7.36 10.4)"/>
  </g>
 </svg>;
}

function CountdownRing({left,total}:{left:number;total:number}){
 const r=30,c=2*Math.PI*r,done=(total-left)/total;
 return <div className="air-ring" role="img" aria-label={`征集期共 ${total} 天，还剩 ${left} 天`}>
  <svg viewBox="0 0 76 76"><circle cx="38" cy="38" r={r} className="air-ring__track"/><circle cx="38" cy="38" r={r} className="air-ring__value" strokeDasharray={`${c*done} ${c}`} transform="rotate(-90 38 38)"/></svg>
  <span className="air-ring__text"><strong className="num">{left}</strong><small>天</small></span>
 </div>;
}

function DayStrip({total,today}:{total:number;today:number}){
 return <div className="air-days">
  <div className="air-days__cells" role="img" aria-label={`提报期 ${total} 天，今天是第 ${today} 天`}>
   {Array.from({length:total},(_,i)=>{const d=i+1;return <i key={d} className={d<today?'is-past':d===today?'is-today':''} title={`12-${String(d).padStart(2,'0')}`}/>;})}
  </div>
  <div className="air-days__axis"><span className="num">12-01</span><span className="air-days__today" style={{left:`${(today-0.5)/total*100}%`}}>今天</span><span className="num" style={{visibility:today>total-4?'hidden':undefined}}>12-20</span></div>
 </div>;
}

function WorkbenchHome({role,stage,onGo}:{role:Role;stage:Stage;onGo:(p:Page)=>void}){
 const open=stage==='提报中'||stage==='即将截止';
 const meta=STAGE_META[stage];
 const left=stage==='即将截止'?2:9;
 const reviewer=role!=='员工';
 const steps=[['提报','12-01'],['评审','12-21'],['公布','12-28'],['共享','12-30']];
 const cur=meta.cur;
 // 案例库：累计数；公布后并入最新一期（12 月期数字为示例）
 const published=stage==='已公布'||stage==='共享会';
 const covers=awarded.filter(c=>c.pics[0]).slice(0,3);
 const lib=published?{total:62,latest:'12 月期',added:24,seg:[['获奖',14],['推荐分享',12],['入库',36]]}:{total:cases.length,latest:'11 月期',added:cases.length,seg:[['获奖',awarded.length],['推荐分享',cases.filter(c=>c.award==='分享观察').length],['入库',cases.length-awarded.length-cases.filter(c=>c.award==='分享观察').length]]};
 return <div className="air-page air-home">
  <article className="air-launch air-launch--rich wb-card">
   <header className="wb-card__head">
    <span className="wb-mark wb-mark--app"><AiResultsMark/></span>
    <div className="wb-card__title">
     <div className="wb-card__eyebrow"><span>AI 项目组</span><span className="wb-dot" aria-hidden="true"/><span>全员可用</span>{reviewer?<span className="wb-role wb-role--strong">评审人</span>:<span className="wb-role">提报人</span>}</div>
     <h2>AI成果共享</h2>
     <p>每月提报用 AI 解决的实际问题，经综合评审定档，获评成果进入案例库供全员借鉴。</p>
    </div>
    <div className="wb-card__actions">
     <button type="button" className="primary-button wb-enter" onClick={()=>onGo('overview')}>进入<ArrowRight size={16} strokeWidth={1.75}/></button>
    </div>
   </header>
   <div className="air-launch__tiles air-launch__tiles--4">
    <button type="button" className={`air-tile air-tile--hero air-tile--wide air-hero2 ${meta.cls}`} onClick={()=>onGo(open?'submit':'cases')}>
     <PeriodLabel stage={stage} className="air-tile__label"/>
     <div className="air-hero2__main">
      <StageLead stage={stage}/>
      {/* 提报情况：框顶对齐期次胶囊顶、框底对齐日期行；标题带与胶囊同高，下面三个指标 */}
      <div className="air-factbox"><div className="air-factbox__title">提报情况</div>
      <dl className="air-tile__facts air-factbox__dl">
       <div><dt>已收到</dt><dd><span className="num">6</span> <span className="air-unit">项</span></dd></div>
       <div><dt>部门</dt><dd><span className="num">6</span> <span className="air-unit">个</span></dd></div>
       <div><dt>上期同期</dt><dd><span className="num">5</span> <span className="air-unit">项</span></dd></div>
      </dl></div>
     </div>
     <StageFlow key={stage} stage={stage}/>
    </button>
    <button type="button" className="air-tile air-tile--glass" onClick={()=>onGo('cases')}>
     <div className="air-covers-row">
      <span className="air-tile__label"><Library size={14} strokeWidth={1.75}/>案例库</span>
      <span className="air-covers" aria-hidden="true">{covers.map(c=><img key={c.id} src={pic(c.pics[0].src)} alt=""/>)}</span>
     </div>
     <strong><span className="num air-tile__big">{lib.total}</span> 项成果</strong>
     <div className="air-segbar" role="img" aria-label={lib.seg.map(([l,v])=>`${l} ${v} 项`).join('，')}>
      {lib.seg.map(([l,v],i)=><i key={l as string} className={`is-${i+1}`} style={{flexGrow:v as number}} title={`${l} ${v} 项`}/>)}
     </div>
     <span className="air-segbar__legend">{lib.seg.map(([l,v],i)=><span key={l as string}><i className={`is-${i+1}`}/>{l} <b className="num">{v}</b></span>)}</span>
     <span className="air-tile__foot">最新 {lib.latest} · 新增 <span className="num">{lib.added}</span> 项<ChevronRight size={14} strokeWidth={1.75}/></span>
    </button>
    {reviewer?<button type="button" className="air-tile air-tile--glass" onClick={()=>onGo('manage')}>
     <span className="air-tile__label"><ClipboardList size={14} strokeWidth={1.75}/>提报管理</span>
     <strong><span className="num air-tile__big">6</span> 项待评审</strong>
     <div className="air-doc"><span className="air-doc__icon"><FileText size={16} strokeWidth={1.75}/></span><span><strong>{RECENT[0][1]}</strong><small>最新 · {RECENT[0][2]} · <span className="num">{RECENT[0][0]}</span></small></span></div>
     {stage==='评审中'?<span className="primary-button air-tile__cta air-rim air-tile__cta--full"><ClipboardCheck size={16} strokeWidth={1.75}/>开始评审</span>
     :<span className="air-tile__foot">查看全部 <span className="num">6</span> 项<ChevronRight size={14} strokeWidth={1.75}/></span>}
    </button>:<button type="button" className="air-tile air-tile--glass" onClick={()=>onGo('submit')}>
     <span className="air-tile__label"><PenLine size={14} strokeWidth={1.75}/>我的提报</span>
     <strong><span className="num air-tile__big">1</span> 项已提交</strong>
     <div className="air-doc"><span className="air-doc__icon"><FileText size={16} strokeWidth={1.75}/></span><span><strong>采购询价单自动汇总</strong><small><span className="num">12-09</span> 提交 · 截止前可修改</small></span></div>
     {open?<span className="primary-button air-tile__cta air-rim air-tile__cta--full"><FileUp size={16} strokeWidth={1.75}/>{stage==='即将截止'?'抓紧再提报一项':'再提报一项'}</span>
     :<span className="air-tile__foot">查看我的提报<ChevronRight size={14} strokeWidth={1.75}/></span>}
    </button>}
   </div>
  </article>
 </div>;
}

/* ---------- 外壳 ---------- */
// 侧栏分组：与线上 SidebarGroup 同结构，标题可折叠
function SideGroup({title,children}:{title:string;children:ReactNode}){
 const [open,setOpen]=useState(true);
 return <section className="sidebar-group"><header><h2><button className="sidebar-group__toggle" type="button" aria-label={`${open?'收起':'展开'}${title}`} aria-expanded={open} onClick={()=>setOpen(v=>!v)}>{title}<ChevronDown size={14}/></button></h2></header><div hidden={!open}>{children}</div></section>;
}
function App(){
 const [role,setRole]=useState<Role>('员工');
 const [stage,setStage]=useState<Stage>('提报中');
 const open=stage==='提报中'||stage==='即将截止';
 const [page,setPage]=useState<Page>('home');
 const [period,setPeriod]=useState('11月期');
 // 从概览「全部获奖」进入案例库时预先选中「获奖」；其他入口进入时为「全部」
 const [caseTier,setCaseTier]=useState('全部');
 const [detail,setDetail]=useState<Case|null>(null);
 const [qr,setQr]=useState(false);
 const [settings,setSettings]=useState(false);
 const [nav,setNav]=useState(false);
 const pages:[Page,string,typeof Library][]=[['overview','概览',LayoutDashboard],['cases','案例库',Library],['submit','我的提报',PenLine],...(role!=='员工'?[['manage','提报管理',ClipboardList] as [Page,string,typeof Library]]:[])];
 const go=(p:Page)=>{setPage(p);setNav(false);setCaseTier('全部');};
 const title={home:'',overview:'概览',cases:'案例库',submit:'我的提报',manage:'提报管理'}[page];
 const home=page==='home';
 return <>
  <div className="air-preview-bar" role="group" aria-label="预览控制">
   <span>设计预览</span>
   <SegmentedControl value={role} options={['员工','评审人'] as const} onChange={r=>{setRole(r);if(r==='员工'&&page==='manage')setPage('cases');}} label="角色"/>
   <SegmentedControl value={stage} options={['提报中','即将截止','评审中','已公布','共享会'] as const} onChange={setStage} label="本期阶段"/>
   <button type="button" className="secondary-button air-small" onClick={()=>{setPage('submit');setNav(false);}}><QrCode size={14} strokeWidth={1.75}/>模拟扫码</button>
  </div>
  <div className="app-shell">
   <aside className={nav?'sidebar is-mobile-open':'sidebar'}>
    {/* 与线上侧栏（src/components/Sidebar.tsx）同一套结构与类名；会话、项目、账号均为演示数据 */}
    <div className="sidebar__brand">
     <div className="brand-button"><BrandMark/><span className="brand-button__label">AI小组</span></div>
     <div className="sidebar__brand-actions">
      <button className="icon-button sidebar__search" type="button" aria-label="全局搜索"><Search size={18}/></button>
      <button className="icon-button sidebar-feedback" type="button" aria-label="意见反馈" title="意见反馈"><MessageCircle size={18}/></button>
      <button className="icon-button sidebar__close" type="button" aria-label="关闭导航" onClick={()=>setNav(false)}><X size={18}/></button>
     </div>
    </div>
    <nav className="primary-nav" aria-label="主要导航">
     {[['新聊天',PenLine],['插件',Puzzle],['资料库',LibraryBig],['工作台',PanelsTopLeft],['任务面板',FolderKanban]].map(([l,I])=>{const Icon=I as typeof PenLine;const active=l==='工作台';const sub=active&&!home;
      const btn=<button type="button" onClick={active?()=>go('home'):undefined} className={'nav-row'+(active&&home?' is-active':'')} aria-current={active?(home?'page':'true'):undefined}><Icon size={18} strokeWidth={active&&home?2:1.75} aria-hidden="true"/>
       <span>{l as string}</span></button>;
      // 进入具体工作台后：右侧是工作台切换按钮（复用线上 WorkbenchOptionMenu），下面挂本工作台的页面；只有当前页面有选中态
      if(sub)return <Fragment key={l as string}><div className="air-wbrow">{btn}
       <WorkbenchOptionMenu side="right" label="切换工作台" value="airesults" className="ai-project-menu air-wbswitch"
        display={<><span className="air-wbswitch__name" title="AI成果共享">AI成果共享</span><span className="air-wbswitch__caret"><ChevronDown size={14} strokeWidth={1.75} aria-hidden="true"/></span></>}
        header={<div className="air-wbswitch__head">切换工作台</div>}
        options={[{value:'airesults',label:'AI成果共享',description:'每月提报与案例库',icon:<AiResultsGlyph size={16}/>},
         {value:'management',label:'总经办工作台',description:'成本经营分析',icon:<Building2 size={16} strokeWidth={1.75}/>},
         {value:'wip',label:'其它工作台',description:'施工中，敬请期待',disabled:true,icon:<Construction size={16} strokeWidth={1.75}/>},
         {value:'all',label:'全部工作台',icon:<PanelsTopLeft size={16} strokeWidth={1.75}/>}]}
        onSelect={v=>{if(v!=='airesults')go('home');}}/></div>
       <div className="air-subnav-a air-subnav-a--tight" role="group" aria-label="AI成果共享">{pages.map(([id,label,PIcon])=><button key={id} type="button" className={'workbench-page-row'+(page===id?' is-active':'')} aria-current={page===id?'page':undefined} onClick={()=>go(id)}><PIcon size={16} strokeWidth={page===id?2:1.75} aria-hidden="true"/><span>{label}</span></button>)}</div></Fragment>;
      return <Fragment key={l as string}>{btn}</Fragment>;})}
    </nav>
    <div className="sidebar__scroll fading-scrollbar">
     {home?<>
      <SideGroup title="项目">
       <div className="project-entry"><div className="ai-project-nav-row"><button className="project-row is-expanded" type="button" aria-expanded="true"><ProjectMark icon="chart" color="amber" size={18}/><span className="sidebar-scrolling-title"><span className="sidebar-scrolling-title__text">问数与测试</span></span></button></div>
        <div className="project-thread-list">{['研发一部产品概况查询','本月提报情况汇总'].map(t=><div className="sidebar-conversation" key={t}><button className="project-thread" type="button"><span className="sidebar-scrolling-title"><span className="sidebar-scrolling-title__text">{t}</span></span></button></div>)}</div>
       </div>
      </SideGroup>
      <SideGroup title="最近">
       {['案例分享 PPT 整理','考勤规则核对','BOM 变更通知草稿','供应商信息汇总','客服月报数据核对'].map(t=><div className="sidebar-conversation" key={t}><button className="conversation-row" type="button"><span className="sidebar-scrolling-title"><span className="sidebar-scrolling-title__text">{t}</span></span></button></div>)}
      </SideGroup>
     </>:null}
    </div>
    <div className="profile-area"><div className="profile-footer-actions">
     <button className="profile-trigger" type="button" aria-haspopup="menu" aria-expanded="false"><span className="avatar" aria-hidden="true">{role==='员工'?'张':'李'}</span><span className="profile-trigger__copy"><strong>{role==='员工'?'张三':'李四'}</strong><small>{role==='员工'?'储运部':'AI 项目组'}</small></span><ChevronUp size={16}/></button>
     <button className="icon-button help-trigger" type="button" aria-label="使用说明" title="使用说明"><CircleHelp size={18}/></button>
    </div></div>
   </aside>
   {nav&&<button type="button" className="sidebar-backdrop" aria-label="关闭导航" onClick={()=>setNav(false)}/>}
   <main className="app-main">
    <TopBar title={home?'工作台':'AI成果共享'} subtitle={home?'1 个工作台':title} tabs={null} contextEnabled={false} contextOpen={false} onOpenNavigation={()=>setNav(true)} onToggleContext={()=>{}} moduleMode="active" environment="production"
     leading={home?undefined:<button className="icon-button" type="button" title="返回工作台首页" onClick={()=>go('home')}><ArrowLeft size={18} strokeWidth={1.75}/></button>}
     action={page==='cases'&&open?<button type="button" className="primary-button" onClick={()=>go('submit')}><FileUp size={16} strokeWidth={1.75}/>提报成果</button>:undefined}/>
    <div className="air-scroll">
     {home&&<WorkbenchHome role={role} stage={stage} onGo={go}/>}
     {page==='overview'&&<Overview role={role} stage={stage} onGo={go} onOpen={setDetail} onAwards={()=>{go('cases');setPeriod('11月期');setCaseTier('获奖');}} onShares={()=>{go('cases');setPeriod('11月期');setCaseTier('现场分享');}}/>}
     {page==='cases'&&<CaseLibrary role={role} initialTier={caseTier} period={period} onPeriod={setPeriod} onOpen={setDetail} onSubmit={()=>go('submit')}/>}
     {page==='submit'&&<SubmitPage open={open} onCases={()=>{setPeriod('11月期');go('cases');}}/>}
     {page==='manage'&&<ManagePage onQr={()=>setQr(true)} onSettings={()=>setSettings(true)}/>}
    </div>
   </main>
  </div>
  {detail&&<CaseDetail c={detail} role={role} onClose={()=>setDetail(null)}/>}
  {qr&&<QrDialog onClose={()=>setQr(false)}/>}
  {settings&&<PeriodSettings onClose={()=>setSettings(false)}/>}
 </>;
}

createRoot(document.getElementById('root')!).render(<App/>);
void CircleAlert; void Settings;
