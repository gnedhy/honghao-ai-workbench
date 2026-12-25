import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Pause,Play,Presentation,ClipboardCheck,Megaphone,LayoutDashboard,ArrowLeft,ArrowRight,BookOpen,CalendarDays,Check,ChevronLeft,Clock,ChevronRight,CircleAlert,ClipboardList,Download,FileText,FileUp,FolderKanban,ImagePlus,Inbox,LayoutGrid,Library,Link2,List,PanelsTopLeft,PenLine,Plus,Puzzle,QrCode,Search,Send,Settings,Trophy,Upload,Users,X} from 'lucide-react';
import {BrandMark} from '../../src/components/BrandMark';
import {HelpHint} from '../../src/components/HelpHint';
import {ProjectMark} from '../../src/components/ProjectMark';
import {LibraryBig,MessageCircle,ChevronDown,ChevronUp,CircleHelp,Construction,Building2} from 'lucide-react';
import {Database,Puzzle as PuzzleIcon,UserRound,UsersRound,Lightbulb,Image as ImageIcon,FileSpreadsheet,UserCheck,ScanLine,TriangleAlert,ListChecks,Quote} from 'lucide-react';
import {Route,BotMessageSquare,GitCompareArrows,CalendarCheck,FlaskConical,SquareKanban,Droplets,ScanSearch,ReceiptText,Handshake,RefreshCw,Package,type LucideIcon} from 'lucide-react';
import {LibraryIcon} from '../../src/components/FileIcons';
import {TopBar} from '../../src/components/TopBar';
import {SegmentedControl} from '../../src/components/SegmentedControl';
import {Drawer} from '../../src/components/Drawer';
import ImagePreview from '../../src/chat/ImagePreview';
import {PLAYBOOK} from './playbook';
import {WorkbenchOptionMenu} from '../../src/components/WorkbenchMenus';
import {LedgerPagination} from '../../src/components/LedgerPagination';
import {EmptyState,FormFooter} from '../../src/components/WorkbenchLayout';
import {Switch} from '../../src/components/Switch';
import {DiscardChangesDialog} from '../../src/components/Interaction';
import '../../src/styles.css';
import '../../src/chat/workspaceFiles.css';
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
// 推荐：默认没有，由 AI小组在成果详情标题旁点「推荐」才标上；获奖与否都可推荐（设计预览用内存状态，刷新即清空）
const REC=new Set<number>();let recVer=0;const recSubs=new Set<()=>void>();
const toggleRec=(id:number)=>{if(REC.has(id))REC.delete(id);else REC.add(id);recVer++;recSubs.forEach(f=>f());};
const useRecVer=()=>useSyncExternalStore(f=>{recSubs.add(f);return()=>{recSubs.delete(f);};},()=>recVer);
const isRec=(c:Case)=>REC.has(c.id);
const awardLabel=(c:Case)=>c.award.startsWith('拟')?c.award.slice(1):isRec(c)?'推荐':c.award.endsWith('候补')?'候补':'入库';

// 推荐单独成一个「灯泡＋推荐」标签，不并进档位文字；颜色跟旁边档位标签一致（未获奖为灰）
function RecMark({c}:{c:Case}){return isRec(c)?<span className={tierClass(c.award.startsWith('拟')?c.group:'')+' air-recmark'} title="AI小组推荐"><Lightbulb size={14} strokeWidth={1.75} aria-hidden="true"/>推荐</span>:null;}
function Tier({c}:{c:Case}){const won=c.award.startsWith('拟');if(!won&&!isRec(c))return null;return <span className="air-tiergroup">{won&&<span className={tierClass(c.group)}>{awardLabel(c)}</span>}<RecMark c={c}/></span>;}

/* ---------- 评分口径（取自 11 月综合评审「评分口径与来源」） ---------- */
type GuideSub={name?:string;pts?:number;rows:[number,string][];note?:string};
const SCORE_AXES:{name:string;pts:number;q:string;subs:GuideSub[]}[]=[
 {name:'实际成效',pts:35,q:'这项成果解决了多重要的问题，交付和改善分别到了哪一步？',subs:[
  {name:'业务问题重要性',pts:10,rows:[[0,'未识别工作问题'],[2,'一般信息整理'],[4,'反复发生的局部负担'],[6,'影响明确的部门交付或引起对账、制单等返工'],[8,'影响管理督办、质量判断、正式核算或生产进度'],[10,'多个关键业务环节依赖同一决策或交接']],note:'看原工作做慢、漏做或做错的后果。以问题本身评议，受众规模和预计节时另行评价。'},
  {name:'实际交付',pts:10,rows:[[0,'无可查产出'],[3,'查询或展示'],[6,'任务样例或建议'],[8,'生成岗位所需结果'],[10,'业务输入能对应到处理记录']]},
  {name:'已体现的改善',pts:15,rows:[[0,'无说明'],[3,'痛点明确但改善待核'],[6,'能指出替代的具体步骤'],[9,'有样例及同一任务前后申报'],[12,'有运行或交付记录对应原人工步骤'],[15,'多次实测且计入返工或例外']],note:'后果严重程度只计入重要性；流程影响另看实际改变的办理步骤。'},
 ]},
 {name:'可复用性',pts:25,q:'哪些岗位能沿用这套做法？已有谁在真实任务中使用？',subs:[
  {name:'适用范围',pts:15,rows:[[0,'尚不清楚其他岗位如何使用'],[3,'可借鉴思路，需重建模型、数据关系或系统操作'],[6,'同类专业岗位可用，需适配业务标准、规则或数据'],[10,'其他岗位可沿用主要步骤，更换模板、字段或配置即可'],[15,'全公司多类岗位具备相同任务，更换人员或事项即可沿用主要步骤']],note:'根据工作步骤和迁移时需要改变的内容判断。'},
  {name:'实际使用',pts:10,rows:[[0,'仅有权限或演示'],[2,'现有材料支持本人使用'],[4,'申报他人使用或已有分享'],[6,'有收件、试样反馈或使用计数'],[8,'同事使用能对应到实际任务'],[10,'有多次独立采用的记录']],note:'根据现有使用证据计分。推广价值另看接手材料；跨部门协同另看真实业务交接。'},
 ]},
 {name:'跨部门协同',pts:15,q:'沿同一笔业务追踪，部门之间的交接发生了什么变化？',subs:[
  {rows:[[0,'目前只证实独立办理、部门内使用或原有接口'],[3,'明确双方和共同事项，有材料能核对新交接机制的配置，业务运行待核'],[6,'至少一笔实际业务可追到新机制的发送及对方接收'],[9,'接收方已在实际业务中采取后续动作，有记录或具体反馈'],[12,'重要或重复发生的交接已通过新机制运行，有带时间的业务记录'],[15,'双方可核对新路径、后续办理结果及持续改善']],note:'跨部门复用看不同部门能否各自用同一方法办事；跨部门协同看同一笔业务在部门之间怎样交接，成果具体改变了哪一步。独立复用、样表反馈、开放权限或沿用原收件人均不足以单独取得协同分。'},
 ]},
 {name:'推广价值',pts:15,q:'交给下一位使用者时，有哪些材料能帮助他独立上手？',subs:[
  {rows:[[0,'交接材料待补'],[5,'有示例，仍依赖作者'],[9,'有入口、脚本或成品可在原岗位使用'],[15,'可移交的配置、技能包或模板有明确输入输出']]},
 ]},
 {name:'流程影响',pts:10,q:'从业务输入到后续处置，哪些原有办理步骤发生了改变？',subs:[
  {rows:[[0,'只有设想'],[2,'展示、查询或提示'],[4,'完成一个环节的部分工作'],[6,'已有产出替代一个明确环节'],[8,'多个办理步骤能沿记录串起，有校验、回写、运行或交接结果'],[10,'一笔真实业务能追到新流程中的后续处置，并说明原有步骤怎样改变']],note:'部门内部同样可以取得流程影响分。'},
 ]},
];
function ScoreGuide({period,onClose}:{period:string;onClose:()=>void}){
 const [ax,setAx]=useState(0), [sub,setSub]=useState(0);
 const axis=SCORE_AXES[ax], part=axis.subs[sub]??axis.subs[0], max=part.pts??axis.pts;
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};addEventListener('keydown',k);return ()=>removeEventListener('keydown',k);},[onClose]);
 return <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal air-guide" role="dialog" aria-modal="true" aria-labelledby="air-guide-title" onClick={e=>e.stopPropagation()}>
  <header className="air-guide__head"><div><small>{period==='12月期'?'12':'11'} 月期 AI 成果评审</small><h2 id="air-guide-title">评分口径</h2></div><button type="button" className="icon-button" aria-label="关闭" onClick={onClose} autoFocus><X size={18} strokeWidth={1.75}/></button></header>
  <div className="air-guide__body">
   <section className="air-guide__sec">
    <div className="air-guide__title"><h3>五维评分权重</h3><span>满分 <strong className="num">100</strong> 分</span></div>
    <p className="air-guide__intro">所有成果按同一组权重计分，各项相加，同分并列。评分看已有材料支持到哪一步，拟奖结合实际使用范围和待核事项。案例库用于展示方法与边界，不代表未经验证的效果承诺。</p>
    <p className="air-guide__intro"><strong>推荐</strong>：方法值得借鉴的成果，获奖与否都可以，由 AI小组在成果详情里点「推荐」标出，默认没有。</p>
    <div className="air-guide__axes" role="group" aria-label="选择评分维度">{SCORE_AXES.map((a,i)=><button type="button" key={a.name} className="air-guide__axis" aria-pressed={i===ax} onClick={()=>{setAx(i);setSub(0);}}>
     <span className="air-guide__axis-name">{a.name}</span><span className="air-guide__axis-pts"><strong className="num">{a.pts}</strong> 分</span>
     <span className="air-guide__bar" aria-hidden="true"><i style={{width:`${a.pts}%`}}/></span>
    </button>)}</div>
   </section>
   <section className="air-guide__sec" aria-live="polite">
    <h3>{axis.name}</h3><p className="air-guide__q">{axis.q}</p>
    {axis.subs.length>1&&<div className="air-guide__subs" role="group" aria-label={axis.name+'的评分项'}>{axis.subs.map((p,i)=><button type="button" key={p.name} aria-pressed={i===sub} onClick={()=>setSub(i)}>{p.name} <span className="num">{p.pts}</span> 分</button>)}</div>}
    <table className="air-guide__table"><thead><tr><th scope="col">分值</th><th scope="col">评分依据</th></tr></thead>
     <tbody>{part.rows.map(([v,t])=><tr key={v}><td><span className="air-guide__score"><strong className="num">{v}</strong><span className="air-guide__bar" aria-hidden="true"><i style={{width:`${v/max*100}%`}}/></span></span></td><td>{t}</td></tr>)}</tbody></table>
    {part.note&&<p className="air-guide__note">{part.note}</p>}
   </section>
  </div>
 </div></div>;
}

/* ---------- 案例库 ---------- */
// 卡片封面上的「原来／现在」两句（各约 20 字）。获奖成果用评审整理的封面文案；其余为设计示例，正式版由提报表单的两个短字段填写
const BRIEF:Record<number,[string,string]>={
 35:['每周做 7 次日报，每次 10 分钟','自动推送日报，每次 1 分钟'],
 5:['逐张核对约 200 张发票再分类','一句话触发，1 分钟整批分好'],
 22:['按 RD 手工做领料单，每次 40 分钟','技能自动生成，2 分钟'],
 11:['合同逐份扫描、更名、存档','一人批量处理，每天省 10 分钟'],
 9:['每月手工拆分工时，约 1 小时','AI 生成登记表，复核 1 分钟'],
 15:['零散查询、问询供应商资质','输入全称，一键生成供应商报告'],
 26:['周会纪要手写，每次约 30 分钟','AI 整理，5 分钟出稿'],
 13:['逐款找资料、存档，每款 15 分钟','批量提取归档，只补缺失项'],
 8:['每周手工催填行情、扩展日期列','自动筛查，同步到 6 张子表'],
 30:['每天逐个网站比对上游行情','自动监测 13 项，按阈值提示'],
 27:['人工核销千余条凭证，近 20 小时','脚本核销，2 小时完成'],
 24:['每单退税资料整理 30–60 分钟','只改 PI 和提单，十几分钟一单'],
 10:['迎检找采购要 MSDS，约 20 分钟','安环在知识库一键查'],
 23:['送货单手工录入，每张约 5 分钟','按退税资料自动生成'],
 37:['收款额对不上销售订单','AI 匹配销售清单，支持 12 档提成'],
 7:['不定期人工抽查漏填字段','每天 17:00 自动筛查并提醒'],
 29:['逐家比价，耗材单次 30 分钟','交给比价专家，5 分钟出结果'],
 31:['RPA 导出再人工整理，30 分钟','一键按模板导出，5 分钟'],
 6:['每周人工查谁没填行情价','自动提醒填写并同步研发部'],
 14:['问流程、查编码要找人或排 ERP','机器人按受控文件即时回答'],
 2:['日报、周报、月报每次重新整理','日报入库，周报月报自动提炼'],
 38:['报价要反复核算盈亏和市场价','报价页面直接给建议价和利润'],
 20:['每周多次到各网站查行情','看板输入原料，自动抓取数据'],
 33:['在 Excel 里查单价，手机不便','企业微信查价，10 秒出结果'],
 36:['降本提案到瓶颈，培训难凑人','生成点子库和宣传图，随时看'],
 19:['期货、价格、用量分散关注','整合成看板，自动更新'],
 17:['不熟悉原料上下游的价格影响','AI 生成涨跌看板并实时提醒'],
};
const briefOf=(c:Case):[string,string]=>COVERS[c.id]?[oneLine(COVERS[c.id].pain),oneLine(COVERS[c.id].change)]:BRIEF[c.id]??['—','—'];
const formName=(f:string)=>f.replace(/（.*?）/,'').trim();
// 分类图标选外框接近 20×20 的同一组（原 Timer、Bot 只有 16×20，看起来偏小）
// 2026-12 分类优化：案例库与提报表统一用 5 类；11 月及以前提报的 7 种形态按 of 对应（系统并入应用，AI 工作流并入自动化）
const LIB_FORMS:{key:string;icon:LucideIcon;of:string[]}[]=[
 {key:'技能',icon:PuzzleIcon,of:['技能']},
 {key:'自动化／工作流',icon:Route,of:['自动化任务','AI工作流','AI 工作流']},
 {key:'应用／系统',icon:PanelsTopLeft,of:['轻量化应用','系统']},
 {key:'知识库',icon:Database,of:['AI知识库','AI 知识库应用']},
 {key:'智能体',icon:BotMessageSquare,of:['AI专家／智能体','专家／智能体']},
];
const groupOf=(f:string)=>LIB_FORMS.find(g=>g.of.includes(formName(f)));
// 2026-12-14 分类复核：按「同事实际怎么用」改判的成果，第一项为主类。未列出的沿用提报勾选（第一项为主类）
const RECLASS:Record<number,string[]>={
 28:['应用／系统','自动化／工作流'], 38:['应用／系统'], 33:['应用／系统'], 17:['应用／系统'], 18:['应用／系统'],
 21:['技能'], 24:['自动化／工作流','技能'], 25:['自动化／工作流','技能'], 19:['自动化／工作流'], 2:['自动化／工作流'], 16:['智能体'],
};
const groupsOf=(c:Case)=>RECLASS[c.id]??[...new Set(formsOf(c).map(f=>groupOf(f)?.key).filter((k):k is string=>!!k))];
const mainForm=(c:Case)=>LIB_FORMS.find(g=>g.key===groupsOf(c)[0])??LIB_FORMS[0];
// 每项成果只归入主类：分类卡计数与筛选都按主类，副类不再重复出现
const inGroup=(c:Case,k:string)=>mainForm(c).key===k;
const SHOT_DWELL=1600;
// 案例卡：上方暖纸封面写「原来／现在」，下方成果名、提报人、形态图标；悬停或键盘选中时封面换成证据截图轮播
// 卡片左上角：期数 · 档位。获奖写档位，评审推荐写「推荐」，其余只写期数（不显示候补）
const CASE_MONTH='11月';
function CardTag({c}:{c:Case}){
 const won=c.award.startsWith('拟');
 return <span className={won?tierClass(c.group):'tier'}>{CASE_MONTH}{won?' · '+c.group:''}</span>;
}
function CaseCard({c,role,onOpen,motion,i=0}:{c:Case;role:Role;onOpen:(c:Case)=>void;motion?:'enter'|'new';i?:number}){
 const [hot,setHot]=useState(false), [seen,setSeen]=useState(false), [k,setK]=useState(0);
 const reduce=typeof matchMedia!=='undefined'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
 useEffect(()=>{if(!hot||reduce||c.pics.length<2)return;const t=setInterval(()=>setK(v=>(v+1)%c.pics.length),SHOT_DWELL);return ()=>clearInterval(t);},[hot,reduce,c.pics.length]);
 const on=()=>{setHot(true);setSeen(true);}, off=()=>{setHot(false);setK(0);};
 const [pain,change]=briefOf(c), main=mainForm(c), I=main.icon;
 return <button type="button" className={'air-card air-case'+(motion?' is-'+motion:'')} style={motion==='enter'?{'--i':i} as CSSProperties:undefined} data-hot={hot||undefined} onClick={()=>onOpen(c)} onMouseEnter={on} onMouseLeave={off} onFocus={on} onBlur={off}>
  <span className={'air-case__cover'+(c.award.startsWith('拟')?' is-hl':'')}>
   <I className="air-case__mark" size={48} strokeWidth={1.25} aria-hidden="true"/>{/* ds-allow: 封面类型水印，装饰插画，同空状态插画 48px */}
   <span className="air-case__top"><span className="air-tiergroup"><CardTag c={c}/><RecMark c={c}/></span>{SHARED.has(c.id)&&<span className="air-chip air-chip--share"><Presentation size={14} strokeWidth={1.75} aria-hidden="true"/>分享</span>}</span>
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
    {role==='评审人'&&<span className="air-score num">{c.score} 分</span>}
    <span className="air-case__form"><I size={14} strokeWidth={1.75} aria-hidden="true"/>{main.key}</span>
   </span>
  </span>
 </button>;
}
// 列表视图：比卡片更密，但保留「现在」一句和成效，方便横向比较
type ListSort='名次'|'成果'|'类型'|'提报人'|'档位'|'得分';
const TIER_ORDER=(c:Case)=>c.award.startsWith('拟')?['一档','二档','三档'].indexOf(c.group):isRec(c)?3:4;
function CaseList({list,role,onOpen,openId,grouped,motionOf}:{list:Case[];role:Role;onOpen:(c:Case)=>void;openId?:number;grouped:boolean;motionOf:(id:number,n:number)=>string|undefined}){
 const [sort,setSort]=useState<ListSort>('名次');const [desc,setDesc]=useState(false);
 const [pageSize,setPageSize]=useState(15);const [page,setPage]=useState(1);
 useEffect(()=>{setPage(1);},[list,sort,desc,pageSize]);
 const frameRef=useRef<HTMLDivElement>(null);
 // 表头吸在页头下方：页面在 main 里滚动，页头 sticky 高度随宽度变化，量出来写进 --air-sticky-top
 useEffect(()=>{const head=document.querySelector<HTMLElement>('.screen-header');const el=frameRef.current;if(!head||!el)return;const set=()=>el.style.setProperty('--air-sticky-top',head.getBoundingClientRect().height+'px');set();const ro=new ResizeObserver(set);ro.observe(head);return ()=>ro.disconnect();},[]);
 const goPage=(n:number)=>{setPage(n);frameRef.current?.closest('.air-listwrap')?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});};
 const key=(c:Case):string|number=>sort==='成果'?c.name:sort==='类型'?mainForm(c).key:sort==='提报人'?c.owner:sort==='档位'?TIER_ORDER(c)*100+c.rank:sort==='得分'?-c.score:c.rank;
 const rows=sort==='名次'?list:[...list].sort((a,b)=>{const x=key(a),y=key(b);const v=typeof x==='string'?x.localeCompare(y as string,'zh'):(x as number)-(y as number);return desc?-v:v;});
 const sortBy=(k:ListSort)=>{if(sort===k){if(desc){setSort('名次');setDesc(false);}else setDesc(true);}else{setSort(k);setDesc(false);}};
 const Th=({k,children,className=''}:{k:ListSort;children:ReactNode;className?:string})=><th className={className} aria-sort={sort===k?(desc?'descending':'ascending'):undefined}><button type="button" className={'air-list__sort'+(sort===k?' is-on':'')} onClick={()=>sortBy(k)}>{children}{sort===k?(desc?<ChevronDown size={14} strokeWidth={1.75} aria-hidden="true"/>:<ChevronUp size={14} strokeWidth={1.75} aria-hidden="true"/>):null}</button></th>;
 const pages=Math.max(1,Math.ceil(rows.length/pageSize));const cur=Math.min(page,pages);
 const pageRows=rows.slice((cur-1)*pageSize,cur*pageSize);
 const groups:[string,Case[]][]=grouped&&sort==='名次'?['一档','二档','三档'].map(g=>[g,pageRows.filter(c=>c.group===g)] as [string,Case[]]).filter(([,x])=>x.length):[['',pageRows]];
 const pager=rows.length>10&&<LedgerPagination total={rows.length} page={cur} pageSize={pageSize} onPageChange={goPage}>
  <WorkbenchOptionMenu className="air-pagesize" label="每页条数" value={String(pageSize)} options={[10,15,20].map(n=>({value:String(n),label:'每页 '+n+' 条'}))} onSelect={v=>setPageSize(Number(v))} display={<>每页 {pageSize} 条</>}/>
 </LedgerPagination>;
 const open=(e:React.KeyboardEvent,c:Case)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onOpen(c);}};
 const cols=role==='评审人'?6:5;let idx=0;
 const Tags=({c}:{c:Case})=><span className="air-list__tier">{(c.award.startsWith('拟')||isRec(c))&&<Tier c={c}/>}{SHARED.has(c.id)&&<span className="air-list__share" title="现场分享"><Presentation size={14} strokeWidth={1.75} aria-label="现场分享"/></span>}</span>;
 return <div className="air-listwrap">
  <div className="air-list-frame air-viewfade" ref={frameRef}>
   <table className="air-list">
    <colgroup><col className="air-list__c-name"/><col className="air-list__c-type"/><col className="air-list__c-who"/><col className="air-list__c-tier"/>{role==='评审人'&&<col className="air-list__c-score"/>}<col className="air-list__c-go"/></colgroup>
    <thead><tr><Th k="成果">成果</Th><Th k="类型">成果类型</Th><Th k="提报人">提报人</Th><Th k="档位">档位</Th>{role==='评审人'&&<Th k="得分" className="num">得分</Th>}<th aria-hidden="true"/></tr></thead>
    {groups.map(([g,items])=><tbody key={g||'all'}>
     {g&&<tr className="air-list__group"><th colSpan={cols} scope="colgroup"><span className={tierClass(g)}>{g}</span><span className="num">{rows.filter(c=>c.group===g).length} 项</span></th></tr>}
     {items.map(c=>{const [,now]=briefOf(c);const F=mainForm(c),I=F.icon;const m=motionOf(c.id,idx++);
      return <tr key={c.id} className={(c.id===openId?'is-open ':'')+(m?'is-'+m:'')} style={m==='enter'?{'--i':idx-1} as CSSProperties:undefined} tabIndex={0} onClick={()=>onOpen(c)} onKeyDown={e=>open(e,c)} aria-label={'打开 '+c.name}>
       <td><strong className="air-list__name">{c.name}</strong><span className="air-list__now">{now}</span></td>
       <td><span className="air-list__type"><I size={14} strokeWidth={1.75} aria-hidden="true"/>{F.key}</span></td>
       <td><span className="air-list__who">{c.owner}<small> · {c.dept}</small></span></td>
       <td><Tags c={c}/></td>
       {role==='评审人'&&<td className="num">{c.score}</td>}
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
    {g&&<h3 className="air-mlist__group"><span className={tierClass(g)}>{g}</span><span className="num">{rows.filter(c=>c.group===g).length} 项</span></h3>}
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
function CaseLibrary({role,initialTier='全部',period,onPeriod,onOpen,onSubmit,openId}:{role:Role;initialTier?:string;period:string;onPeriod:(p:string)=>void;onOpen:(c:Case)=>void;onSubmit:()=>void;openId?:number}){
 const rv=useRecVer();
 const [view,setView]=useState<'卡片'|'列表'>('卡片');
 // 档位只分 全部／获奖／推荐；「现场分享」与档位无关，单独作为开关筛选（概览「全部分享」进来时预先打开）
 const [tier,setTier]=useState(initialTier==='分享'?'全部':initialTier);
 const [shareOnly,setShareOnly]=useState(initialTier==='分享');
 const [query,setQuery]=useState('');
 const [form,setForm]=useState('');
 const [guide,setGuide]=useState(false);
 const q=query.trim();
 // base：除成果类型外的条件；分类卡数量按 base 计算，点之前就知道还剩几项
 const base=useMemo(()=>cases.filter(c=>(tier==='全部'||(tier==='获奖'?c.award.startsWith('拟'):isRec(c)))&&(!shareOnly||SHARED.has(c.id))&&(!q||(c.name+c.dept+c.owner+c.forms+briefOf(c).join('')).includes(q))),[tier,shareOnly,q,rv]);
 const list=useMemo(()=>base.filter(c=>!form||inGroup(c,form)).sort((a,b)=>shareOnly?SHARE_ORDER.indexOf(a.id)-SHARE_ORDER.indexOf(b.id):a.rank-b.rank),[base,form,shareOnly]);
 const formCount=(k:string)=>base.filter(c=>inGroup(c,k)).length;
 const collecting=period==='12月期';
 // 已生效的筛选条件：逐个可去掉，也可一键清除（不含期次与视图）
 const active:[string,()=>void][]=[
  ...(form?[[form,()=>setForm('')] as [string,()=>void]]:[]),
  ...(tier!=='全部'?[[tier,()=>setTier('全部')] as [string,()=>void]]:[]),
  ...(shareOnly?[['只看现场分享',()=>setShareOnly(false)] as [string,()=>void]]:[]),
  ...(q?[['搜索「'+q+'」',()=>setQuery('')] as [string,()=>void]]:[]),
 ];
 const clearAll=()=>{setForm('');setTier('全部');setShareOnly(false);setQuery('');};
 const seenRef=useRef<Set<number>|null>(null);const prevIds=seenRef.current;
 useEffect(()=>{seenRef.current=new Set(list.map(c=>c.id));},[list]);
 const cardMotion=(id:number,n:number):'enter'|'new'|undefined=>prevIds===null?(n<12?'enter':undefined):prevIds.has(id)?undefined:'new';
 // 去掉单个条件：标签先淡出 140ms 再生效；减少动态效果时立即生效
 const [leaving,setLeaving]=useState('');
 const dropChip=(key:string,off:()=>void)=>{if(matchMedia('(prefers-reduced-motion: reduce)').matches){off();return;}setLeaving(key);setTimeout(()=>{off();setLeaving('');},140);};
 return <div className="air-page">
  <div className="air-libfilters">
   {/* 标题行：期次决定看哪一期的案例库，高于其他筛选 */}
   <div className="air-libhead">
    <WorkbenchOptionMenu className="air-libperiod" label="选择期次" value={period} options={[{value:'12月期',label:'2026 年 12 月期'},{value:'11月期',label:'2026 年 11 月期'}]} onSelect={v=>onPeriod(v)} display={<><span className="air-libcount__long">2026 年 </span>{period==='12月期'?'12':'11'} 月期</>}/>
    {!collecting&&<span className="air-libcount">共 <b className="num">{list.length}</b> 项<span className="air-libcount__long">成果</span></span>}
    <span className="air-toolbar__spacer"/>
    <button type="button" className="air-count__link" onClick={()=>setGuide(true)}><ClipboardCheck size={14} strokeWidth={1.75} aria-hidden="true"/>评分口径</button>
   </div>
   {!collecting&&<>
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
     <span className="air-viewtoggle"><SegmentedControl value={view} options={['卡片','列表'] as const} onChange={setView} label="视图" renderOption={o=>o==='卡片'?<LayoutGrid size={16} strokeWidth={1.75} aria-label="卡片视图"/>:<List size={16} strokeWidth={1.75} aria-label="列表视图"/>}/></span>
     <span className="air-tierseg" data-on={tier!=='全部'||undefined}><SegmentedControl value={tier} options={['全部','获奖','推荐'] as const} onChange={setTier} label="档位"/></span>
     <button type="button" className="air-sharetoggle" aria-pressed={shareOnly} onClick={()=>setShareOnly(v=>!v)}>{shareOnly?<Check size={16} strokeWidth={1.75} aria-hidden="true"/>:<Presentation size={16} strokeWidth={1.75} aria-hidden="true"/>}只看现场分享</button>
    </div>
    <div className="air-libactive-wrap" data-open={active.length>0||undefined} inert={active.length===0||undefined}><div className="air-libactive" aria-live="polite">
     <span className="air-libactive__label">已筛选</span>
     {active.map(([t,off])=>{const key=t.startsWith('搜索')?'搜索':t;return <button type="button" key={key} className={'air-libchip'+(leaving===key?' is-leaving':'')} onClick={()=>dropChip(key,off)} aria-label={'去掉条件：'+t}>{t}<X size={14} strokeWidth={1.75} aria-hidden="true"/></button>;})}
     <button type="button" className="air-libactive__clear" onClick={clearAll}>清除全部</button>
    </div></div>
   </>}
  </div>
  {collecting?<div className="air-collecting">
   <EmptyState icon={Inbox} title="12 月期正在征集中">申报截止 12 月 20 日 23:59。评审完成后，获评成果会出现在这里。<div className="air-collecting__actions"><button type="button" className="primary-button" onClick={onSubmit}><FileUp size={16} strokeWidth={1.75}/>提报成果</button><button type="button" className="secondary-button" onClick={()=>onPeriod('11月期')}>看 11 月期案例</button></div></EmptyState>
  </div>:list.length===0?<div className="air-collecting">
   {tier==='推荐'&&REC.size===0?<EmptyState icon={Lightbulb} title="还没有推荐的成果">AI小组在成果详情里点「推荐」后，成果会出现在这里。<div className="air-collecting__actions"><button type="button" className="secondary-button" onClick={clearAll}>看全部成果</button></div></EmptyState>:
   <EmptyState icon={Search} title="没有符合条件的成果">当前条件：{active.map(([t])=>t).join(' · ')}。去掉其中一项，或清除全部条件再看。<div className="air-collecting__actions"><button type="button" className="secondary-button" onClick={clearAll}>清除筛选</button></div></EmptyState>}
  </div>:<>
   {view==='列表'?<CaseList list={list} role={role} onOpen={onOpen} openId={openId} grouped={tier==='获奖'} motionOf={cardMotion}/>:tier==='获奖'?<section className="air-awards" aria-label="本期获奖">
    <header><h2>11 月期获奖成果</h2><p>{!form&&!q&&!shareOnly?'二档 3 项 · 三档 8 项，共 13 人（本轮跟进复核版本）':['一档','二档','三档'].map(g=>[g,list.filter(c=>c.group===g).length] as const).filter(([,n])=>n).map(([g,n])=>g+' '+n+' 项').join(' · ')}</p></header>
    <div className="air-awards__row">{list.map(c=><button type="button" key={c.id} className="air-award" onClick={()=>onOpen(c)}>
     <Tier c={c}/><strong>{c.name}</strong><span>{c.dept} · {c.owner}</span>
    </button>)}</div>
   </section>:<>
   {view==='卡片'?<div className="air-grid air-viewfade" key="卡片">{list.map((c,n)=><CaseCard key={c.id} c={c} role={role} onOpen={onOpen} motion={cardMotion(c.id,n)} i={n}/>)}</div>
   :null}
   </>}
  </>}
  {guide&&<ScoreGuide period={period} onClose={()=>setGuide(false)}/>}
 </div>;
}

// 现场分享：在期次设置里另外挑选，可以包含未获奖的推荐成果；数组顺序即上台顺序。
// 11 月期实际名单（共享会海报，12 月 4 日 周五 14:30–16:00）：黎五、何六、方七、石八、郑九
const SHARE_ORDER=[12,25,16,1,3];
const SHARED=new Set(SHARE_ORDER);
// 已上传分享 PPT 的成果（设计示例：12 已上台但还没上传）；行内图标和详情里的 PPT 只按这个显示
const HAS_PPT=new Set(SHARE_ORDER.filter(id=>id!==12));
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

// 截图：一次看一张，左右翻页，点图放大
function ShotViewer({pics,onZoom}:{pics:Case['pics'];onZoom:(src:string)=>void}){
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
// 实现思路：评审写的第一句按逗号拆成步骤
const howSteps=(t:string)=>t.replace(/。$/,'').split('，').map(x=>x.trim()).filter(Boolean);
// 怎么借鉴：「某岗位 + 可替换/可借鉴… + 其余分句」拆成 适合 / 要改 / 可沿用 / 注意
function reuseParts(t:string){
 const x=t.replace(/。$/,'');
 const m=x.match(/^(.+?)(?:时)?可(借鉴|借用|迁移到|沿用|替换为|替换成|替换|更换|换成|改为|改成|改用|换|将)(.+)$/);
 if(!m)return null;
 const [first,...rest]=(m[2]+m[3]).split(/，|；/).map(v=>v.trim()).filter(Boolean);
 const rows:[string,string][]=[['适合',m[1]],[/^(借鉴|借用|沿用)/.test(first)?'可沿用':'要改',first]];
 rest.forEach(v=>rows.push(v.startsWith('沿用')?['可沿用',v.replace(/^沿用/,'')]:['注意',v]));
 return rows;
}
// 使用方法原文拆成步骤，只改排版不改字：按换行、分号、句号断开，去掉「使用：」和原有序号；「进入方式：…」这类短标签加粗
function usageSteps(t:string){
 return t.replace(/([，,])\s*\n/g,"$1").split(/\n|；|;|。(?=.)/).map(x=>x.trim().replace(/^\d+\s*[.、．]\s*/,'').replace(/[。；;，,]$/,'')).filter(x=>x&&!/^使用[:：]?$/.test(x))
  .map(x=>{const m=x.match(/^([^：:"“”]{2,6})[：:](.+)$/);return m?{label:m[1],text:m[2].trim()}:{label:'',text:x};});
}
const PIPE_N=4;
function CaseDetail({c,role,onClose}:{c:Case;role:Role;onClose:()=>void}){
 useRecVer();
 const [zoom,setZoom]=useState<string|null>(null);
 const [deck,setDeck]=useState(false);
 const [scene,setScene]=useState(0);
 const [pipeAt,setPipeAt]=useState(0);const [pipeDir,setPipeDir]=useState<'next'|'prev'|''>('');
 const movePipe=(d:1|-1)=>{setPipeDir(d>0?'next':'prev');setPipeAt(v=>v+d);};
 useEffect(()=>{setScene(0);setPipeAt(0);setPipeDir('');},[c.id]);
 const dims=c.rubric.map(r=>{const m=r.match(/^(.*) (\d+)\/(\d+)$/);return m?{name:m[1],got:+m[2],max:+m[3]}:null}).filter(Boolean) as {name:string;got:number;max:number}[];
 const shared=SHARED.has(c.id);
 const cut=c.method.indexOf('。');const how=cut>0?c.method.slice(0,cut+1):c.method;const reuse=cut>0?c.method.slice(cut+1).trim():'';
 const pb=PLAYBOOK[c.id];const sc=pb&&(pb.scenes[scene]||pb.scenes[0]);const cover=COVERS[c.id];const [before,after]=briefOf(c);const F=mainForm(c);const steps=usageSteps(c.usage||'');
 return <><Drawer title={c.name} label="成果详情" onClose={onClose} className="air-drawer" titleAction={role==='评审人'&&<button type="button" className="air-recbtn" aria-pressed={REC.has(c.id)} title={REC.has(c.id)?'点击取消推荐':'推荐到案例库，员工可按「推荐」筛到'} onClick={()=>toggleRec(c.id)}><span className="air-recbtn__icon" key={REC.has(c.id)?'on':'off'}>{REC.has(c.id)?<Check size={14} strokeWidth={1.75} aria-hidden="true"/>:<Lightbulb size={14} strokeWidth={1.75} aria-hidden="true"/>}</span>{REC.has(c.id)?'已推荐':'推荐'}</button>}>
  <div className="air-detail air-detail--cards">
   <section className="air-pcard"><h3>成果概览<span className="air-pcard__tags">{shared&&<span className="air-chip air-chip--share"><Presentation size={14} strokeWidth={1.75} aria-hidden="true"/>分享</span>}<span className="air-tiergroup"><CardTag c={c}/><RecMark c={c}/></span></span></h3>
    <dl className="air-facts3">
     <div><dt><F.icon size={14} strokeWidth={1.75} aria-hidden="true"/>成果类型</dt><dd>{F.key}</dd></div>
     <div><dt><UserRound size={14} strokeWidth={1.75} aria-hidden="true"/>提报人</dt><dd>{c.owner}<small>{c.dept}</small></dd></div>
     <div><dt><UsersRound size={14} strokeWidth={1.75} aria-hidden="true"/>使用范围</dt><dd>{c.declared}</dd></div>
    </dl>
    <div className="air-detail-story">
     <dl className="air-before-after"><div><dt>原来</dt><dd>{before}</dd></div><div><dt>现在</dt><dd>{after}</dd></div>{cover?.fig&&<div className="air-detail__figrow"><dt>成效</dt><dd><span className="air-detail__fig"><b className="num">{cover.fig}</b>{cover.unit?' '+cover.unit:''}</span>{cover.note&&<small>{cover.note}</small>}</dd></div>}</dl>
     {cover&&!pb&&<div className="air-detail-flow"><span className="air-detail-flow__label">使用流程</span><span className="air-cover__flow">{cover.flow.map((x,n)=><span key={n} className="air-cover__step">{n>0&&<ArrowRight className="air-cover__arrow" size={14} strokeWidth={1.75}/>}<span>{x}</span></span>)}</span></div>}
    </div>
   </section>
   {/* 案例分享 PPT 入口：写法同技能详情里的「技能说明 · SKILL.md」，点开才是文件预览 */}
   {HAS_PPT.has(c.id)&&<button type="button" className="air-pptlink" aria-haspopup="dialog" onClick={()=>setDeck(true)}><Presentation size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>查看案例分享 PPT</strong><small>{c.name}.pptx · 12 月 4 日共享会</small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>}
   {pb?<>
   <section className="air-pcard"><h3>实现思路</h3>
    <p className="air-pcard__text">{pb.summary}</p>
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
   <section className="air-pcard air-reuse"><h3><Lightbulb size={16} strokeWidth={1.75} aria-hidden="true"/>怎么借鉴</h3>
    <p className="air-pcard__text">{pb.pattern}</p>
    <div className="air-migrate">
     <div className="air-migrate__scenes" role="group" aria-label="迁移到">{pb.scenes.map((x,n)=><button type="button" key={x.name} aria-pressed={x===sc} onClick={()=>setScene(n)}>{x.name}</button>)}</div>
     <table className="air-migrate__table">
      <thead><tr><th scope="col"><span className="sr-only">环节</span></th><th scope="col">本成果</th><th scope="col">迁移到「{sc.name}」</th></tr></thead>
      <tbody>{pb.nodes.map((x,n)=>{const to=sc.cells[n]||'';return <tr key={n} className={to?'':'is-same'}>
       <th scope="row"><x.icon size={14} strokeWidth={1.75} aria-hidden="true"/>{x.step}</th>
       <td>{x.cur}</td>
       <td><span className="air-migrate__val" key={sc.name}>{to?<><ArrowRight size={14} strokeWidth={1.75} aria-hidden="true"/>{to}</>:<span className="air-migrate__same">不变</span>}</span></td>
      </tr>;})}</tbody>
     </table>
    </div>
    <div className="air-reuse__foot">
     <span className="air-reuse__watch"><TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true"/>{pb.watch}</span>
    </div>
   </section>
   </>:<>
    <section className="air-pcard"><h3>实现思路</h3>
     {howSteps(how).length>1?<ol className="air-usage">{howSteps(how).map((x,n)=><li key={n}>{x}</li>)}</ol>:<p className="air-pcard__text">{how}</p>}
    </section>
    {reuse&&<section className="air-pcard air-reuse"><h3><Lightbulb size={16} strokeWidth={1.75} aria-hidden="true"/>怎么借鉴</h3>
     {reuseParts(reuse)?<dl className="air-reuse__rows">{reuseParts(reuse)!.map(([k,v],n)=><div key={n} data-k={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>:<p className="air-pcard__text">{reuse}</p>}
    </section>}
   </>}
   {/* 成果说明：提报人自己写的材料，放最后默认收起；右侧显示截图数量 */}
   <details className="air-pcard air-fold">
    <summary><span className="air-fold__title">成果说明<HelpHint detail="提报人提交的原始材料：截图、使用方法与交付内容、原做法与使用后变化"/></span>
     <span className={'air-fold__pics'+(c.pics.length?'':' is-empty')} title={c.pics.length?`${c.pics.length} 张截图`:'没有截图'}><ImageIcon size={14} strokeWidth={1.75} aria-hidden="true"/>{c.pics.length?<span className="num">{c.pics.length}</span>:'无'}</span>
     <ChevronRight className="air-fold__chev" size={16} strokeWidth={1.75} aria-hidden="true"/></summary>
    <div className="air-fold__body">
    {c.pics.length>0&&<ShotViewer pics={c.pics} onZoom={setZoom}/>}
    <section className="air-foldsec"><h4><ListChecks size={14} strokeWidth={1.75} aria-hidden="true"/>怎么用</h4>
     {steps.length>1?<ol className="air-usage">{steps.map((x,n)=><li key={n}>{x.label&&<b>{x.label}</b>}{x.text}</li>)}</ol>:<p className="air-pcard__text">{c.usage||'—'}</p>}
    </section>
    {c.origin&&<section className="air-foldsec"><h4><Quote size={14} strokeWidth={1.75} aria-hidden="true"/>提报原文<small>原做法与使用后变化</small></h4>
     <blockquote className="air-verbatim air-quote">{c.origin.trim()}</blockquote>
    </section>}
    </div>
   </details>
   {role==='评审人'&&<section className="air-pcard air-review"><h3>评审信息<small>仅评审人可见</small></h3>
    <div className="air-review__total"><strong>{c.score}</strong><span>分 · 第 {c.rank} 名</span></div>
    <div className="air-bars">{dims.map(d=><div key={d.name}><span>{d.name}</span><div className="air-bar"><i style={{width:`${d.got/d.max*100}%`}}/></div><span className="num">{d.got}/{d.max}</span></div>)}</div>
    {!cover&&c.why&&<p><b>核实情况</b>{c.why}</p>}<p><b>评语</b>{c.decision}</p><p><b>待核事项</b>{c.ask}</p><p className="air-muted">{c.compare}</p>
   </section>}
  </div>
  {deck&&<Drawer expandable title="案例分享 PPT" label={c.name} className="file-reader air-ppt-reader" closeLabel="关闭预览" onClose={()=>setDeck(false)}><div className="air-ppt-reader__body"><SlideDeck c={c}/></div></Drawer>}
 </Drawer>
 {/* 截图放大：复用对话里的图片预览（滚轮缩放、比例选择、Esc 关闭） */}
 {zoom&&<ImagePreview src={pic(zoom)} alt={c.pics.find(p=>p.src===zoom)?.label??'截图'} onClose={()=>setZoom(null)}/>}
 </>;
}

/* ---------- 提报 ---------- */
// 提报类型与案例库 5 类一致；说明按「同事拿到后怎么用」区分，不按平台（2026-12-14）
const FORM_KINDS:{key:string;desc:string}[]=[
 {key:'技能',desc:'在 AI 助手里说一句话或给文件，按固定步骤做出表格、单据等结果'},
 {key:'自动化／工作流',desc:'不用对话，到点、有新数据或点一下就把多个步骤自动跑完，也包括由程序替人在系统里操作'},
 {key:'应用／系统',desc:'有自己的界面，打开网页、企业微信应用或软件就能用'},
 {key:'知识库',desc:'整理好的一类资料，大家用提问或搜索找答案'},
 {key:'智能体',desc:'设定好角色的 AI 助手，可以反复追问，帮你分析判断'},
];
// 类型可多选；评审时定一个主类别（案例库按主类别展示）。各类说明收进标签旁的悬停图标
function KindPicker({initial}:{initial?:string[]}){
 const [v,setV]=useState<string[]>(initial??[]);
 const toggle=(k:string)=>setV(x=>x.includes(k)?x.filter(y=>y!==k):[...x,k]);
 return <fieldset className="air-field air-kinds"><legend className="air-field__label">AI成果类型<em aria-hidden="true">*</em></legend><span className="air-field__hint">可多选，评审时会定一个主类别。</span>
  <div className="air-kinds__list">{FORM_KINDS.map(k=>{const I=LIB_FORMS.find(g=>g.key===k.key)!.icon;const on=v.includes(k.key);return <label key={k.key} className={'air-kind'+(on?' is-on':'')}><input type="checkbox" name="air-kind" value={k.key} required={v.length===0} checked={on} onChange={()=>toggle(k.key)}/><I size={16} strokeWidth={1.75} aria-hidden="true"/><span>{k.key}</span><span className="air-kind__help" onClick={e=>{e.preventDefault();e.stopPropagation();}}><HelpHint detail={k.desc}/></span></label>;})}</div>
 </fieldset>;
}
// 表单里的单选菜单：复用工作台单选菜单，外观做成输入框；隐藏的必填输入只用于浏览器校验提示
function MenuField({name,label,options,initial}:{name?:string;label:string;options:string[];initial?:string}){
 const [v,setV]=useState(initial??'');
 return <div className="air-field"><span className="air-field__label">{label}<em className={label.endsWith('？')?'is-q':undefined} aria-hidden="true">*</em></span>
  <span className="air-select-wrap"><WorkbenchOptionMenu className={'air-select'+(v?'':' is-empty')} label={label} value={v} options={options.map(o=>({value:o,label:o}))} onSelect={setV} display={v||'请选择'}/><input className="air-select__check" name={name} tabIndex={-1} aria-hidden="true" required value={v} onChange={()=>{}} onInvalid={e=>{const t=e.currentTarget.parentElement?.querySelector("summary");setTimeout(()=>t?.focus());}}/></span>
 </div>;
}
// 设计预览中的当前登录人（实际从企业微信登录身份带出，部门取自通讯录）。用 11 月期有成果的同事，便于展示「往期提报」
const ME={name:'凌四',dept:'财务部'};
const SCOPES=['仅本人使用','部门内其他同事使用','同一中心的其他部门使用','其他中心的部门使用','面向全体员工使用'];
type UpFile={name:string;size:string;src?:string};
// 设计预览用现有案例截图模拟上传的图片
const MOCK_SHOTS=['pics/28-0.webp','pics/28-1.webp','pics/28-2.webp'];
type Mine={id:string;name:string;status:'草稿'|'已提交';updated:string;kinds:string[];scope:string;effect:string;problem:string;usage:string;files:UpFile[];proofs:UpFile[]};
type MineDraft=Omit<Mine,'id'|'status'|'updated'>;
// 必填项缺口：草稿在列表和预览里提示「还差 N 项」
const missingOf=(m:MineDraft)=>([['成果名称',m.name],['AI成果类型',m.kinds.length],['解决了什么问题',m.problem],['如何使用',m.usage],['效果',m.effect],['复用范围',m.scope],['成果文件',m.files.length],['佐证材料',m.proofs.length]] as [string,unknown][]).filter(([,v])=>!v).map(([k])=>k);
const MINE0:Mine[]=[
 {id:'2026-12-001',name:'供应商对账单自动核对',status:'已提交',updated:'12-02 09:14',kinds:['自动化／工作流'],scope:'部门内其他同事使用',effect:'减少差错、提升质量',
  problem:'原来每月和 40 多家供应商逐张核对对账单，两个人要花 2 天；现在每天自动比对金额和发票号，差异直接列出来，每月只需半天复核。',
  usage:'1. 在大圆智能助理里配置每天 9:00 的定时任务\n2. 把供应商对账单放进共享盘「对账单」文件夹\n3. 任务自动比对 ERP 应付明细，差异清单发到财务部群',
  files:[{name:'对账核对任务配置.md',size:'8 KB'}],proofs:[{name:'差异清单截图.png',size:'356 KB',src:pic(MOCK_SHOTS[1])},{name:'群消息推送.png',size:'212 KB',src:pic(MOCK_SHOTS[0])}]},
 {id:'2026-12-006',name:'研发领料单生成',status:'已提交',updated:'12-08 16:12',kinds:['技能'],scope:'同一中心的其他部门使用',effect:'节省时间、提升效率',
  problem:'原来按研发项目手工拆分领料单，每月要 3 小时；现在上传分配表说一句话就生成，10 分钟完成。',
  usage:'在 WorkBuddy 里安装「研发领料单」技能，上传「研发领用材料分配表」，说「按 RD 生成领料单」即可输出领料单。',
  files:[{name:'rd-picking-skill.zip',size:'42 KB'}],proofs:[{name:'生成结果截图.png',size:'298 KB',src:pic(MOCK_SHOTS[2])}]},
 {id:'2026-12-013',name:'发票自动匹配付款单',status:'草稿',updated:'12-11 09:30',kinds:['自动化／工作流'],scope:'',effect:'',
  problem:'付款前要人工把发票和付款单一张张对上，月底高峰一天要对 200 多张。',usage:'',files:[],proofs:[]},
];

// 往期提报：11 月期取真实案例；10 月、9 月期为设计示例，用来看按期次分组的效果
type PastItem={key:string;name:string;form:string;tier:string;onOpen?:()=>void};
const PAST_MOCK:[string,PastItem[]][]=[
 ['10 月期',[{key:'m10-1',name:'费用报销单据预审',form:'技能',tier:'二档'},{key:'m10-2',name:'月结凭证摘要生成',form:'技能',tier:''}]],
 ['9 月期',[{key:'m9-1',name:'银行流水分类整理',form:'自动化／工作流',tier:''}]],
];
const TIER_RANK=['一档','二档','三档'];
const bestTier=(items:PastItem[])=>items.map(x=>x.tier).filter(Boolean).sort((a,b)=>TIER_RANK.indexOf(a)-TIER_RANK.indexOf(b))[0]??'';

// 附件列表：图片显示缩略图，点开大图；可选移除按钮（表单里用）
function FileList({list,onView,onRemove}:{list:UpFile[];onView:(f:UpFile)=>void;onRemove?:(i:number)=>void}){
 return list.length>0?<ul className="air-files">{list.map((f,i)=><li key={i} className={f.src?'has-thumb':undefined}>{f.src?<button type="button" className="air-files__thumb" aria-label={`预览 ${f.name}`} onClick={()=>onView(f)}><img src={f.src} alt=""/></button>:<FileText size={16} strokeWidth={1.75}/>}<span>{f.src?<button type="button" className="air-files__name" onClick={()=>onView(f)}>{f.name}</button>:<strong>{f.name}</strong>}<small className="num">{f.size}</small></span>{onRemove&&<button type="button" className="icon-button" aria-label={`移除 ${f.name}`} onClick={()=>onRemove(i)}><X size={16} strokeWidth={1.75}/></button>}</li>)}</ul>:null;
}

// 扫码或点提报链接进入时 landing=true：直接打开空白申报表；提交后回到「我的提报」并提示查阅案例库或再提报一项
const LINK_LANDING=new URLSearchParams(location.search).get('go')==='ai-results-submit';
function SubmitPage({open,landing,onLanded,onCases,onOpenCase,onSubLevel}:{open:boolean;landing?:boolean;onLanded?:()=>void;onCases:()=>void;onOpenCase:(c:Case)=>void;onSubLevel:(back:(()=>void)|null)=>void}){
 const [mine,setMine]=useState<Mine[]>(MINE0);
 const [editing,setEditing]=useState<Mine|null|'new'>(landing&&open?'new':null);
 const [done,setDone]=useState<Mine|null>(null);
 const [peek,setPeek]=useState<string|null>(null);
 const [allPast,setAllPast]=useState(false);
 const [openPeriods,setOpenPeriods]=useState<Set<string>>(()=>new Set(['11 月期']));
 const togglePeriod=(p:string)=>setOpenPeriods(v=>{const n=new Set(v);n.has(p)?n.delete(p):n.add(p);return n;});
 useEffect(()=>{if(landing)onLanded?.();},[]);
 const deep=open&&!!editing;
 useEffect(()=>{onSubLevel(deep?()=>setEditing(null):null);return()=>onSubLevel(null);},[deep]);
 const past=cases.filter(c=>c.owner===ME.name);
 const peeked=mine.find(m=>m.id===peek)??null;
 const patch=(id:string,p:Partial<Mine>)=>setMine(list=>list.map(m=>m.id===id?{...m,...p,updated:'12-11 10:42'}:m));
 const groups:[string,PastItem[]][]=[
  ...(past.length?[['11 月期',past.map(c=>({key:String(c.id),name:c.name,form:mainForm(c).key,tier:c.award.startsWith('拟')?c.award.slice(1):'',onOpen:()=>onOpenCase(c)}))] as [string,PastItem[]]]:[]),
  ...PAST_MOCK];
 const pastN=groups.reduce((n,[,l])=>n+l.length,0),wonN=groups.reduce((n,[,l])=>n+l.filter(x=>x.tier).length,0);
 const shown=allPast?groups:groups.slice(0,6);
 const Past=<section className="air-mine air-mine-card air-past" aria-labelledby="air-past-h"><header><h2 id="air-past-h">往期提报<small className="num">{pastN}</small></h2>{pastN>0&&<span className="air-mine-card__note">共 <span className="num">{groups.length}</span> 期 · 获奖 <span className="num">{wonN}</span> 项</span>}</header>
  {groups.length===0?<p className="air-muted air-mine-card__none">往期没有提报记录。</p>:shown.map(([period,items])=>{const on=openPeriods.has(period),best=bestTier(items),id='air-pp-'+period.replace(/\s/g,'');return <div key={period} className={'air-pgroup'+(on?' is-open':'')}>
   <button type="button" className="air-pgroup__head" aria-expanded={on} aria-controls={id} onClick={()=>togglePeriod(period)}>
    <ChevronRight className="air-pgroup__chev" size={16} strokeWidth={1.75} aria-hidden="true"/>
    <strong>{period}</strong><span className="air-pgroup__count"><span className="num">{items.length}</span> 项</span>
    <span className="air-mine__state">{best?<span className={tierClass(best)}>{best}</span>:<span className="air-status">未获奖</span>}</span>
   </button>
   {on&&<div id={id} className="air-pgroup__items">{items.map(x=>{const F=LIB_FORMS.find(g=>g.key===x.form)??LIB_FORMS[0];return <button type="button" key={x.key} className="air-mine__row" onClick={x.onOpen??onCases}>
    <span className="air-mine__icon"><F.icon size={16} strokeWidth={1.75} aria-hidden="true"/></span>
    <span className="air-mine__main"><strong>{x.name}</strong><small>{x.form}</small></span>
    <span className="air-mine__state">{x.tier?<span className={tierClass(x.tier)}>{x.tier}</span>:<span className="air-status">未获奖</span>}</span>
    <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
   </button>;})}</div>}
  </div>;})}
  {groups.length>6&&<button type="button" className="air-mine-card__more" aria-expanded={allPast} onClick={()=>setAllPast(v=>!v)}>{allPast?'收起更早期次':<>查看更早期次（<span className="num">{groups.length-6}</span> 期）</>}<ChevronDown size={16} strokeWidth={1.75} aria-hidden="true"/></button>}
 </section>;
 if(!open)return <div className="air-page air-page--narrow"><div className="air-closed">
  <span className="air-closed__icon"><CalendarDays size={20} strokeWidth={1.75}/></span>
  <h2>12 月期提报已结束</h2>
  <p>本期于 12 月 20 日 23:59 截止，项目组正在评审。<br/>1 月期预计 1 月 1 日开放，开放后扫同一个二维码即可提报。</p>
  {mine.length>0&&<div className="air-mine air-mine--compact">{mine.map(m=><div key={m.id} className="air-mine__row"><FileText size={16} strokeWidth={1.75}/><span><strong>{m.name}</strong><small>{m.id} · {m.status==='已提交'?'评审中':m.status}</small></span></div>)}</div>}
  <button type="button" className="secondary-button" onClick={onCases}><Library size={16} strokeWidth={1.75}/>看往期案例</button>
 </div></div>;
 if(editing)return <SubmissionForm initial={editing==='new'?null:editing} onCancel={()=>setEditing(null)}
  onWithdraw={editing!=='new'&&editing.status==='已提交'?()=>{patch(editing.id,{status:'草稿'});setEditing(null);setPeek(editing.id);}:undefined}
  onSave={(data,status)=>{
   const id=editing==='new'?`2026-12-0${14+mine.length}`:editing.id;
   const row:Mine={...data,id,name:data.name||'未命名成果',status,updated:'12-11 10:42'};
   setMine(list=>editing==='new'?[...list,row]:list.map(m=>m.id===id?row:m));
   setDone(status==='已提交'?row:null);setEditing(null);
  }}/>;
 const submitted=mine.filter(m=>m.status==='已提交').length;
 return <div className="air-page air-mine-page">
  <div className="air-mine-main">
   {done&&<div className="air-donebar" role="status">
    <span className="air-donebar__icon"><Check size={18} strokeWidth={1.75} aria-hidden="true"/></span>
    <div className="air-donebar__copy"><strong>已提交「{done.name}」</strong><p>提报编号 <span className="num">{done.id}</span>，截止前可在下方修改或撤回。</p></div>
    <div className="air-donebar__actions"><button type="button" className="secondary-button" onClick={onCases}><Library size={16} strokeWidth={1.75}/>查阅案例库</button><button type="button" className="primary-button" onClick={()=>{setDone(null);setEditing('new');}}><Plus size={16} strokeWidth={1.75}/>再提报一项</button></div>
    <button type="button" className="icon-button air-donebar__close" aria-label="关闭提示" onClick={()=>setDone(null)}><X size={16} strokeWidth={1.75}/></button>
   </div>}
   <section className="air-mine air-mine-card" aria-labelledby="air-mine-h"><header><h2 id="air-mine-h">本期提报<small className="num">{mine.length}</small></h2>{mine.length>0&&<button type="button" className="primary-button" onClick={()=>setEditing('new')}><FileUp size={16} strokeWidth={1.75}/>提报成果</button>}</header>
    {mine.length===0?<EmptyState icon={FileUp} title="本期还没有提报" className="air-mine__empty">
      <p>12 月 20 日 23:59 截止。用 AI 解决过的工作问题，哪怕很小，都可以报。</p>
      <button type="button" className="primary-button" onClick={()=>setEditing('new')}><FileUp size={16} strokeWidth={1.75}/>提报成果</button>
     </EmptyState>
    :mine.map(m=>{const miss=missingOf(m);const n=m.files.length+m.proofs.length;const K=LIB_FORMS.find(g=>g.key===m.kinds[0]);const KI=K?.icon??FileText;return <button type="button" key={m.id} className={'air-mine__row'+(done?.id===m.id?' is-new':'')+(peek===m.id?' is-open':'')} aria-haspopup="dialog" onClick={()=>setPeek(m.id)}>
     <span className="air-mine__icon" title={m.kinds.length?m.kinds.join('、'):'未选类型'}><KI size={16} strokeWidth={1.75} aria-hidden="true"/></span>
     <span className="air-mine__main"><strong>{m.name}</strong>
      <span className="air-mine__meta"><span>{m.kinds.length>1&&'另含 '+m.kinds.slice(1).join('、')+' · '}{m.scope&&m.scope+' · '}附件 <span className="num">{n}</span> 个</span></span>
      <small><span className="num">{m.id}</span> · 更新于 <span className="num">{m.updated}</span></small></span>
     <span className="air-mine__state"><span className={m.status==='已提交'?'air-status air-status--ok':'air-status'}>{m.status}</span><small>{m.status==='已提交'?'截止前可修改':`还差 ${miss.length} 项必填`}</small></span>
     <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button>;})}
   </section>
   {Past}
  </div>
  <aside className="air-mine-side" aria-label="本期信息">
   <div className="air-periodcard"><div className="air-periodcard__top"><span className="air-status air-status--warn">征集中</span><strong>2026 年 12 月期</strong></div>
    <dl><div><dt>截止</dt><dd className="num">12-20 23:59</dd></div><div><dt>剩余</dt><dd><span className="num">9</span> 天</dd></div><div><dt>我已提交</dt><dd><span className="num">{submitted}</span> 项</dd></div></dl>
   </div>
   <WritingTips/>
  </aside>
  {peeked&&<MinePreview m={peeked} onClose={()=>setPeek(null)} onEdit={()=>{setPeek(null);setEditing(peeked);}}
   onWithdraw={()=>patch(peeked.id,{status:'草稿'})} onDelete={()=>{setMine(list=>list.filter(x=>x.id!==peeked.id));setPeek(null);if(done?.id===peeked.id)setDone(null);}}/>}
 </div>;
}

// 我的提报只读预览：沿用案例详情的卡片写法；底部放修改／撤回（草稿为继续填写／删除）
function MinePreview({m,onClose,onEdit,onWithdraw,onDelete}:{m:Mine;onClose:()=>void;onEdit:()=>void;onWithdraw:()=>void;onDelete:()=>void}){
 const [view,setView]=useState<UpFile|null>(null);
 const miss=missingOf(m);const draft=m.status==='草稿';
 const none=<span className="air-muted">未填写</span>;
 return <><Drawer title={m.name} label={`我的提报 · ${m.id}`} onClose={onClose} className="air-drawer air-minepeek">
  <div className="air-detail air-detail--cards">
   {draft&&miss.length>0&&<div className="air-minepeek__miss" role="note"><CircleAlert size={16} strokeWidth={1.75} aria-hidden="true"/><span>还差 <span className="num">{miss.length}</span> 项必填：{miss.join('、')}</span></div>}
   <section className="air-pcard"><h3>成果概览<span className="air-pcard__tags"><span className={draft?'air-status':'air-status air-status--ok'}>{m.status}</span></span></h3>
    <dl className="air-facts3">
     <div><dt><PuzzleIcon size={14} strokeWidth={1.75} aria-hidden="true"/>成果类型</dt><dd>{m.kinds.length?m.kinds.join("、"):none}</dd></div>
     <div><dt><UsersRound size={14} strokeWidth={1.75} aria-hidden="true"/>复用范围</dt><dd>{m.scope||none}</dd></div>
     <div><dt><Check size={14} strokeWidth={1.75} aria-hidden="true"/>取得效果</dt><dd>{m.effect||none}</dd></div>
    </dl>
   </section>
   <section className="air-pcard"><h3>成果解决了什么工作问题</h3><p className="air-pcard__text air-minepeek__text">{m.problem||none}</p></section>
   <section className="air-pcard"><h3>成果如何使用</h3><p className="air-pcard__text air-minepeek__text">{m.usage||none}</p></section>
   <section className="air-pcard"><h3>成果文件</h3>{m.files.length?<FileList list={m.files} onView={setView}/>:<p className="air-pcard__text">{none}</p>}</section>
   <section className="air-pcard"><h3>佐证材料</h3>{m.proofs.length?<FileList list={m.proofs} onView={setView}/>:<p className="air-pcard__text">{none}</p>}</section>
  </div>
  <div className="air-minepeek__foot">
   <span className="air-muted">{draft?'草稿仅自己可见':'截止前可修改或撤回'} · 更新于 <span className="num">{m.updated}</span></span>
   {draft?<button type="button" className="air-danger-text" onClick={onDelete}>删除草稿</button>:<button type="button" className="air-danger-text" onClick={onWithdraw}>撤回提报</button>}
   <button type="button" className="primary-button" onClick={onEdit}><PenLine size={16} strokeWidth={1.75}/>{draft?'继续填写':'修改'}</button>
  </div>
 </Drawer>
 {view?.src&&<ImagePreview src={view.src} alt={view.name} onClose={()=>setView(null)}/>}</>;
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


function Field({label,hint,desc,required,children}:{label:string;hint?:string;desc?:string;required?:boolean;children:ReactNode}){
 return <label className="air-field"><span className="air-field__label">{label}{required&&<em className={label.endsWith('？')?'is-q':undefined} aria-hidden="true">*</em>}</span>{desc&&<span className="air-field__hint">{desc}</span>}{children}{hint&&<span className="air-field__hint">{hint}</span>}</label>;
}

// 字段与顺序照 12 月企业微信「AI成果申报表」；「效果」选项待按原表核对
const EFFECTS=['节省时间、提升效率','减少差错、提升质量','降低成本','改善协作与信息传递','其他'];
function SubmissionForm({initial,onCancel,onSave,onWithdraw}:{initial:Mine|null;onCancel:()=>void;onSave:(data:MineDraft,status:Mine['status'])=>void;onWithdraw?:()=>void}){
 const [name,setName]=useState(initial?.name??'');
 const [files,setFiles]=useState<UpFile[]>(initial?.files??[]);
 const [proofs,setProofs]=useState<UpFile[]>(initial?.proofs??[]);
 const [view,setView]=useState<UpFile|null>(null);
 const formRef=useRef<HTMLFormElement>(null);
 // 表单里的文本和选择不做受控，保存时从表单读出
 const collect=():MineDraft=>{const fd=new FormData(formRef.current!);const t=(k:string)=>String(fd.get(k)??'').trim();
  return {name:name.trim(),kinds:fd.getAll('air-kind').map(String),problem:t('problem'),usage:t('usage'),effect:t('effect'),scope:t('scope'),files,proofs};};
 const Up=({list,set,kind}:{list:UpFile[];set:(f:(v:UpFile[])=>UpFile[])=>void;kind:'成果文件'|'佐证材料'})=><>
  <button type="button" className="air-drop" onClick={()=>set(v=>[...v,kind==='成果文件'?{name:'inquiry-summary-skill.zip',size:'36 KB'}:{name:`运行记录截图-${v.length+1}.png`,size:'268 KB',src:pic(MOCK_SHOTS[v.length%MOCK_SHOTS.length])}])}>{kind==='成果文件'?<FileUp size={18} strokeWidth={1.75} aria-hidden="true"/>:<ImagePlus size={18} strokeWidth={1.75} aria-hidden="true"/>}<span>添加文件或拖拽上传</span><small>单个不超过 20 MB，最多 10 个</small></button>
  <FileList list={list} onView={setView} onRemove={i=>set(v=>v.filter((_,j)=>j!==i))}/>
 </>;
 return <div className="air-page air-page--narrow air-form-page">
  <div className="air-form-head"><div><h2>{initial?(initial.status==='草稿'?'继续填写':'修改提报'):'AI成果申报表'}</h2><p>2026 年 12 月期 · 截止 <span className="num">12-20 23:59</span></p></div></div>
  <form ref={formRef} className="air-form" onSubmit={e=>{e.preventDefault();onSave(collect(),'已提交');}}>
   <fieldset>
    <p className="air-form__intro">请结合实际工作，填写已形成的 AI 成果。每项成果填写一份；涉及复用的成果，请使用人员或部门代表确认实际使用情况。</p>
    <section className="air-form__group" aria-labelledby="air-g1"><h3 id="air-g1">基本信息</h3>
    <div className="air-whoami"><span className="avatar" aria-hidden="true">{ME.name[0]}</span><span className="air-whoami__copy"><span><small>提报人</small><strong>{ME.name}</strong></span><span><small>所属部门</small><strong>{ME.dept}</strong></span></span><span className="air-whoami__src">企业微信自动获取</span></div>
    <Field label="成果名称" required><input value={name} onChange={e=>setName(e.target.value)} placeholder="例如：BOM 变更自动推送" maxLength={40} required/></Field>
    <KindPicker initial={initial?.kinds}/>
    </section>
    <section className="air-form__group" aria-labelledby="air-g2"><h3 id="air-g2">成果说明</h3>
    <Field label="成果解决了什么工作问题" required desc="原来怎么做、现在怎么做，最好用数字对比。">
     <textarea name="problem" rows={4} required defaultValue={initial?.problem} placeholder="例：原来一周做 10 次、每次 30 分钟，现在每次 5 分钟，一周省 250 分钟。"/>
    </Field>
    <Field label="成果如何使用？" required desc="从哪进入、准备什么、怎么操作、产出什么。"><textarea name="usage" rows={4} required defaultValue={initial?.usage} placeholder="也可以直接贴 WorkBuddy 对话记录链接。"/></Field>
    </section>
    <section className="air-form__group" aria-labelledby="air-g3"><h3 id="air-g3">效果与范围</h3>
    <div className="air-form__row"><MenuField name="effect" label="成果取得了哪些效果？" options={EFFECTS} initial={initial?.effect||undefined}/>
    <MenuField name="scope" label="成果目前的复用范围是什么？" options={SCOPES} initial={initial?.scope||undefined}/></div>
    </section>
    <section className="air-form__group" aria-labelledby="air-g4"><h3 id="air-g4">附件</h3>
    <div className="air-field"><span className="air-field__label">请提供成果文件<em aria-hidden="true">*</em></span><span className="air-field__hint">可上传 Skill 文件包、应用安装包等成果文件</span><Up list={files} set={setFiles} kind="成果文件"/></div>
    <div className="air-field"><span className="air-field__label">请提供成果佐证材料<em aria-hidden="true">*</em></span><span className="air-field__hint">请提供成果使用操作截图、使用记录和使用人员反馈；测试输入数据文件</span><Up list={proofs} set={setProofs} kind="佐证材料"/></div>
    </section>
   </fieldset>
   {view?.src&&<ImagePreview src={view.src} alt={view.name} onClose={()=>setView(null)}/>}
   <FormFooter className="air-form-footer" status={<span className="air-muted air-savestate"><span className="air-savestate__long">草稿已自动保存 · </span><span className="air-savestate__short">已保存 </span><span className="num">10:41</span></span>}>
    {onWithdraw&&<button type="button" className="air-danger-text" onClick={onWithdraw}>撤回提报</button>}
    <button type="button" className="air-quiet-text" onClick={onCancel}>取消</button>
    <button type="button" className="secondary-button" onClick={()=>onSave(collect(),'草稿')}>存草稿</button>
    <button type="submit" className="primary-button"><Send size={16} strokeWidth={1.75}/>{initial?.status==='已提交'?'保存修改':'提交'}</button>
   </FormFooter>
  </form>
 </div>;
}

/* ---------- 提报管理（评审人） ---------- */
const submissions=[
 ['2026-12-001','供应商对账单自动核对','财务部','凌四','自动化／工作流','3','12-02 09:14','已提交'],
 ['2026-12-002','生产日报一键汇总','生产部','何六','技能','2','12-03 17:40','已提交'],
 ['2026-12-003','客户投诉分类助手','客服部','程四','智能体','4','12-05 11:02','已提交'],
 ['2026-12-004','样品寄送登记看板','市场部','黎五','应用／系统','1','12-06 15:26','草稿'],
 ['2026-12-005','原料到货异常提醒','采购部','曾五','自动化／工作流','5','12-08 08:55','已提交'],
 ['2026-12-006','研发领料单生成','财务部','凌四','技能','2','12-08 16:12','已提交'],
 ['2026-12-007','采购询价单自动汇总','总经办','萧二','自动化／工作流','1','12-09 16:20','已提交'],
];
// 11 月期提报（评审后）：表格与分析共用
const NOV_ROWS=[...cases].sort((a,b)=>a.id-b.id).map(c=>({id:`2026-11-${String(c.id).padStart(3,'0')}`,c,name:c.name,dept:c.dept.replace('宏昊生产部','生产部'),owner:c.owner,form:mainForm(c).key,files:c.pics.length,tier:c.award.startsWith('拟')?c.award.slice(1):''}));

/* ---------- 本期提报分析（征集中） ---------- */
// 设计示例：缺过的几样，true 是已经补上（正式版由提报内容自动判断）
const FOLLOW_EXTRA:Record<string,Record<string,boolean>>={'2026-12-001':{佐证:false},'2026-12-002':{说明:false,附件:true},'2026-12-003':{附件:false,佐证:false,说明:false},'2026-12-005':{说明:false}};
const LACK_TEXTS:Record<string,string>={草稿:'草稿未提交',附件:'没传成果文件',佐证:'没传佐证材料',说明:'说明不满 50 字'};
type Lack=[label:string,ok:boolean];
const lackText=(list:Lack[])=>list.filter(([,ok])=>!ok).map(([label])=>LACK_TEXTS[label]).join('、');
function Lacks({list}:{list:Lack[]}){
 const all=[...list].sort((a,b)=>Number(a[1])-Number(b[1])),more=all.slice(3);
 return <span className="air-follow__why air-follow__lacks">{all.slice(0,3).map(([label,ok])=><span key={label} className={'air-status'+(ok?' air-status--ok is-filled':'')}>{ok&&<Check size={14} strokeWidth={1.75} aria-hidden="true"/>}{label}</span>)}
  {more.length>0&&<span className="air-status air-follow__plus" title={(more[0][1]?'已补上：':'还差：')+more.map(([label,ok])=>ok?label:LACK_TEXTS[label]).join('、')}>+{more.length}</span>}</span>;
}
function CurrentAnalysis({onFocus}:{onFocus:(id:string)=>void}){
 const ALL_DEPTS=Object.keys(CENTER_OF),CENTERS=[...new Set(Object.values(CENTER_OF))];
 const sub=submissions.filter(r=>r[7]==='已提交');
 const byDept=new Map<string,{n:number;draft:number}>();submissions.forEach(r=>{const v=byDept.get(r[2])??{n:0,draft:0};r[7]==='已提交'?v.n++:v.draft++;byDept.set(r[2],v);});
 const missing=ALL_DEPTS.filter(d=>!byDept.get(d)?.n);
 const onN=ALL_DEPTS.length-missing.length,draftN=missing.filter(d=>byDept.get(d)?.draft).length;
 const rank=(d:string)=>byDept.get(d)?.n?0:byDept.get(d)?.draft?1:2;
 const byForm=LIB_FORMS.map(f=>({f,n:sub.filter(r=>r[4]===f.key).length})).sort((a,b)=>b.n-a.n);
 const [allFollow,setAllFollow]=useState(false);
 const follow=submissions.map(r=>[r,Object.entries({...(r[7]==='草稿'?{草稿:false,附件:false}:{}),...FOLLOW_EXTRA[r[0]]})] as [typeof r,Lack[]]).filter(([,w])=>w.some(([,ok])=>!ok));
 return <>
  <header className="air-sec air-sec--gap"><h2>本期提报分析</h2><span>2026 年 12 月期 · 第 <span className="num">{DEC_CUM.length}</span> 天 · 已提交 <span className="num">{sub.length}</span> 项</span></header>
  <div className="air-dash__row air-dash__row--2 air-mgr">
   <Panel title="提报进度" meta={<span>截止 <span className="num">12-20</span></span>}>
    <TrendChart cur={DEC_CUM} curLabel="12 月期" prev={NOV_CUM} prevLabel="11 月期同期"/>
   </Panel>
   <Panel title="部门覆盖" meta={<span>按中心</span>}>
    <div className="air-deptcov">
     <div className="air-deptcov__sum"><strong><span className="num">{onN}</span><small> / <span className="num">{ALL_DEPTS.length}</span> 个部门已提交</small></strong>
      <div className="air-deptcov__seg" role="img" aria-label={`已提交 ${onN} 个部门，只有草稿 ${draftN} 个，未提报 ${missing.length-draftN} 个`}><i className="is-on" style={{flexGrow:onN}}/>{draftN>0&&<i className="is-draft" style={{flexGrow:draftN}}/>}<i style={{flexGrow:missing.length-draftN}}/></div>
      <p className="air-mgr__legend"><span><i className="is-on"/>已提交 <b className="num">{onN}</b></span><span><i className="is-draft"/>只有草稿 <b className="num">{draftN}</b></span><span><i/>未提报 <b className="num">{missing.length-draftN}</b></span></p>
     </div>
     {CENTERS.map(ct=>{const ds=ALL_DEPTS.filter(d=>CENTER_OF[d]===ct).sort((a,b)=>rank(a)-rank(b));const on=ds.filter(d=>byDept.get(d)?.n).length;return <div key={ct} className="air-deptcov__center"><span className="air-deptcov__name">{ct}<small className="num">{on}/{ds.length}</small></span>
      <span className="air-deptcov__depts">{ds.map(d=>{const v=byDept.get(d);return <span key={d} className={'air-deptcov__dept'+(v?.n?' is-on':v?.draft?' is-draft':'')} title={v?.n?`${d}：已提交 ${v.n} 项`:v?.draft?`${d}：只有草稿`:`${d}：未提报`}>{d}{v?.n?<b className="num">{v.n}</b>:v?.draft?<small>草稿</small>:null}</span>;})}</span>
     </div>;})}
     <p className={'air-deptcov__todo'+(missing.length?'':' is-done')}>{missing.length?<><CircleAlert size={14} strokeWidth={1.75} aria-hidden="true"/><span><b>还未提交（<span className="num">{missing.length}</span>）</b>{missing.join('、')}</span></>:<><Check size={14} strokeWidth={1.75} aria-hidden="true"/>全部部门已提交</>}</p>
    </div>
   </Panel>
   <Panel title="类型分布" meta={<span>按主类型 · <span className="num">{sub.length}</span> 项</span>}>
    <div className="air-formscore air-formscore--fill">{byForm.map(({f,n})=><div key={f.key} className={n?undefined:'is-zero'}><span className="air-formscore__name"><f.icon size={14} strokeWidth={1.75} aria-hidden="true"/>{f.key}</span>
     <span className="air-formscore__bar"><i style={{width:`${sub.length?n/sub.length*100:0}%`}}/></span><b className="num">{n}</b>
     <span className="air-formscore__rate">占 <span className="num">{sub.length?Math.round(n/sub.length*100):0}%</span></span></div>)}</div>
   </Panel>
   <Panel title="待跟进" meta={<span><span className="num">{follow.length}</span> 条</span>}>
    {follow.length===0?<p className="air-muted">本期提报材料齐全。</p>:<><ul className="air-follow">{follow.slice(0,3).map(([r,why],i)=><li key={i}><button type="button" onClick={()=>onFocus(r[0])}>
     <span className="air-follow__main"><strong>{r[1]}</strong><small>{r[2]} · {r[3]} · <span className="num">{r[0]}</span></small></span>
     <Lacks list={why}/><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button></li>)}</ul>
     {follow.length>3&&<button type="button" className="air-mine-card__more air-follow__more" aria-haspopup="dialog" onClick={()=>setAllFollow(true)}>查看全部 <span className="num">{follow.length}</span> 条<ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>}</>}
   </Panel>
  </div>
  {allFollow&&<FollowDrawer follow={follow} onClose={()=>setAllFollow(false)} onFocus={id=>{setAllFollow(false);onFocus(id);}}/>}
 </>;
}

// 待跟进侧栏：按提报人分组，每人一条企业微信提醒（预填，可改）；设计预览里发送只改状态
type FollowItem=[typeof submissions[number],Lack[]];
function FollowDrawer({follow,onClose,onFocus}:{follow:FollowItem[];onClose:()=>void;onFocus:(id:string)=>void}){
 const people=[...new Map(follow.map(([r])=>[r[3],r[2]])).entries()].map(([owner,dept])=>({owner,dept,items:follow.filter(([r])=>r[3]===owner)}));
 const draftOf=(p:typeof people[number])=>`${p.owner}你好，AI成果共享 12 月期提报 12 月 20 日 23:59 截止。你的提报还需要补充：${p.items.map(([r,w])=>`「${r[1]}」${lackText(w)}`).join('；')}。补充后在「我的提报」里保存即可，谢谢！`;
 const [msgs,setMsgs]=useState<Record<string,string>>(()=>Object.fromEntries(people.map(p=>[p.owner,draftOf(p)])));
 const [sent,setSent]=useState<Record<string,string>>({});
 const [editing,setEditing]=useState<string|null>(null);
 const left=people.filter(p=>!sent[p.owner]);
 const send=(names:string[])=>setSent(v=>({...v,...Object.fromEntries(names.map(n=>[n,'10:42']))}));
 return <Drawer title="待跟进" label={`${follow.length} 条 · ${people.length} 位提报人`} onClose={onClose} className="air-drawer air-followdrawer">
  <div className="air-followdrawer__body">
   <div className="air-followdrawer__bar"><span className="air-muted">按提报人合并，通过企业微信给本人发一条提醒</span>
    <button type="button" className="primary-button" disabled={!left.length} onClick={()=>send(left.map(p=>p.owner))}><Send size={16} strokeWidth={1.75}/>{left.length?<>全部提醒 <span className="num">{left.length}</span> 人</>:'已全部提醒'}</button></div>
   {people.map(p=>{const done=sent[p.owner];return <section key={p.owner} className={'air-pcard air-followp'+(done?' is-sent':'')}>
    <header className="air-followp__head"><span className="avatar" aria-hidden="true">{p.owner[0]}</span><span className="air-followp__who"><strong>{p.owner}</strong><small>{p.dept} · <span className="num">{p.items.length}</span> 项待补充</small></span>
     {done?<span className="air-status air-status--ok">已提醒 <span className="num">{done}</span></span>
     :<button type="button" className="secondary-button air-small" onClick={()=>send([p.owner])}><Send size={14} strokeWidth={1.75}/>发企业微信</button>}</header>
    <ul className="air-follow">{p.items.map(([r,why])=><li key={r[0]}><button type="button" onClick={()=>onFocus(r[0])}>
     <span className="air-follow__main"><strong>{r[1]}</strong><small><span className="num">{r[0]}</span></small></span>
     <Lacks list={why}/><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/>
    </button></li>)}</ul>
    {!done&&(editing===p.owner
     ?<textarea className="air-followp__msg" rows={4} value={msgs[p.owner]} onChange={e=>setMsgs(v=>({...v,[p.owner]:e.target.value}))} onBlur={()=>setEditing(null)} autoFocus aria-label={`给${p.owner}的提醒内容`}/>
     :<button type="button" className="air-followp__preview" onClick={()=>setEditing(p.owner)} title="点击修改提醒内容"><span>{msgs[p.owner]}</span><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/></button>)}
   </section>;})}
  </div>
 </Drawer>;
}

/* ---------- 评审结果分析（已评审期次） ---------- */
function ResultAnalysis(){
 const rows=NOV_ROWS, won=rows.filter(r=>r.tier).length;
 // 得分分布：5 分一档，按档位堆叠
 const bins=Array.from({length:12},(_,i)=>20+i*5).map(lo=>{const g=rows.filter(r=>r.c.score>=lo&&r.c.score<lo+5);return {lo,er:g.filter(r=>r.tier==='二档').length,san:g.filter(r=>r.tier==='三档').length,no:g.filter(r=>!r.tier).length,n:g.length};});
 const top=Math.max(...bins.map(b=>b.n));
 const sorted=rows.map(r=>r.c.score).sort((a,b)=>a-b),median=(sorted[18]+sorted[19])/2;
 const low=[...DIMS].sort((a,b)=>a.pct-b.pct)[0].k;
 const depts=NOV_DEPTS.slice(0,6).map(([d,n])=>({d,n,w:rows.filter(r=>r.dept===d&&r.tier).length}));const dmax=Math.max(...depts.map(x=>x.n));
 const forms=LIB_FORMS.map(f=>{const g=rows.filter(r=>r.form===f.key);return {f,n:g.length,avg:g.length?g.reduce((s,r)=>s+r.c.score,0)/g.length:0,w:g.filter(r=>r.tier).length};}).filter(x=>x.n).sort((a,b)=>b.avg-a.avg);
 return <>
  <header className="air-sec air-sec--gap"><h2>评审结果分析</h2><span>2026 年 11 月期 · <span className="num">{rows.length}</span> 项提报 · 获奖 <span className="num">{won}</span> 项</span></header>
  <div className="air-dash__row air-dash__row--2 air-mgr">
   <Panel title="得分分布" meta={<span>中位数 <span className="num">{median}</span> 分</span>}>
    <div className="air-histo" role="img" aria-label={`总分分布，中位数 ${median} 分`}>
     {bins.map(b=><div key={b.lo} className="air-histo__col" title={`${b.lo}–${b.lo+4} 分：${b.n} 项${b.er?`，二档 ${b.er}`:''}${b.san?`，三档 ${b.san}`:''}`}>
      <span className="air-histo__plot"><span className="air-histo__n num">{b.n||''}</span>
      <span className="air-histo__stack" style={{height:`${b.n/top*100}%`}}>{b.er>0&&<i className="is-er" style={{flexGrow:b.er}}/>}{b.san>0&&<i className="is-san" style={{flexGrow:b.san}}/>}{b.no>0&&<i className="is-no" style={{flexGrow:b.no}}/>}</span></span>
      <span className="air-histo__x num">{b.lo}</span>
     </div>)}
    </div>
    <p className="air-mgr__legend"><span><i className="is-er"/>二档</span><span><i className="is-san"/>三档</span><span><i/>未获奖</span><span className="air-mgr__note">档位由评审综合评定，不只看总分</span></p>
   </Panel>
   <Panel title="评分维度平均得分率" meta={<span>满分 <span className="num">100</span></span>}>
    <div className="air-dims">{DIMS.map(d=><div key={d.k} className={d.k===low?'is-low':undefined} title={`平均 ${d.avg.toFixed(1)} / ${d.max} 分`}><span>{d.k}<small className="num">满分 {d.max}</small></span><div className="air-bar"><i style={{width:`${d.pct*100}%`}}/></div><span className="num">{Math.round(d.pct*100)}%</span></div>)}</div>
   </Panel>
   <Panel title="部门：提报与获奖" meta={<span className="air-mgr__legend air-mgr__legend--inline"><span><i className="is-sub"/>提报</span><span><i className="is-er"/>获奖</span></span>}>
    <div className="air-pair">{depts.map(x=><div key={x.d} title={`${x.d}：提报 ${x.n} 项，获奖 ${x.w} 项`}><span>{x.d}</span>
     <span className="air-pair__bar"><i className="is-sub" style={{width:`${x.n/dmax*100}%`}}/><i className="is-won" style={{width:`${x.w/dmax*100}%`}}/></span>
     <span className="num">{x.w}/{x.n}</span></div>)}</div>
   </Panel>
   <Panel title="类型：平均分与获奖率" meta={<span>按主类型</span>}>
    <div className="air-formscore">{forms.map(({f,n,avg,w})=><div key={f.key}><span className="air-formscore__name"><f.icon size={14} strokeWidth={1.75} aria-hidden="true"/>{f.key}<small className="num">{n} 项</small></span>
     <span className="air-formscore__bar"><i style={{width:`${avg}%`}}/></span><b className="num">{avg.toFixed(0)}</b>
     <span className="air-formscore__rate">获奖 <span className="num">{w}/{n}</span></span></div>)}</div>
    <p className="air-mgr__note">平均分满分 100；获奖率 = 获奖项数 / 提报项数</p>
   </Panel>
  </div>
 </>;
}

function ManagePage({onQr,onSettings}:{onQr:()=>void;onSettings:()=>void}){
 const [period,setPeriod]=useState<'12月期'|'11月期'>('12月期');
 const [status,setStatus]=useState('全部');
 const [focus,setFocus]=useState<string|null>(null);
 const [page,setPage]=useState(1);
 const cur=period==='12月期';
 const statusOpts=cur?['全部','已提交','草稿'] as const:['全部','获奖','未获奖'] as const;
 const decRows=submissions.filter(r=>status==='全部'||r[7]===status);
 const novRows=NOV_ROWS.filter(r=>status==='全部'||(status==='获奖')===!!r.tier);
 const total=cur?decRows.length:novRows.length,pageRows=novRows.slice((page-1)*10,page*10),decPage=decRows.slice((page-1)*10,page*10);
 const onFocus=(id:string)=>{setStatus('全部');setPage(Math.floor(submissions.findIndex(r=>r[0]===id)/10)+1);setFocus(id);requestAnimationFrame(()=>document.querySelector(`[data-row="${id}"]`)?.scrollIntoView({block:'center',behavior:'smooth'}));};
 const switchPeriod=(p:'12月期'|'11月期')=>{setPeriod(p);setStatus('全部');setPage(1);setFocus(null);};
 return <div className="air-page air-mgr-page">
  <div className="air-toolbar">
   <SegmentedControl value={period} options={['12月期','11月期'] as const} onChange={switchPeriod} label="期次"/>
   {cur?<span className="air-status air-status--warn">征集中 · 截止 <span className="num">12-20 23:59</span></span>:<span className="air-status air-status--ok">已公布结果</span>}
   <span className="air-toolbar__spacer"/>
   <button type="button" className="secondary-button" onClick={onSettings}><Settings size={16} strokeWidth={1.75}/>期次设置</button>
   <button type="button" className="secondary-button" onClick={onQr}><QrCode size={16} strokeWidth={1.75}/>提报二维码</button>
  </div>
  <div className="air-stats">
   {(cur?[['已提交','6','项'],['提报人','6','人'],['部门','6','个'],['草稿','1','项']]:[['提报',String(NOV_ROWS.length),'项'],['提报人',String(new Set(NOV_ROWS.map(r=>r.owner)).size),'人'],['部门',String(new Set(NOV_ROWS.map(r=>r.dept)).size),'个'],['获奖',String(NOV_ROWS.filter(r=>r.tier).length),'项']]).map(([l,v,u])=><div key={l} className="air-stat"><span>{l}</span><strong className="num">{v}</strong><small>{u}</small></div>)}
  </div>
  <div className="air-toolbar">
   <label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input placeholder="搜索成果或提报人" aria-label="搜索提报"/></label>
   <SegmentedControl key={period} value={status as never} options={statusOpts} onChange={(v:string)=>{setStatus(v);setPage(1);}} label="状态"/>
   <span className="air-toolbar__spacer"/>
   <button type="button" className="secondary-button"><Download size={16} strokeWidth={1.75}/>导出 Excel</button>
   <button type="button" className="secondary-button"><Download size={16} strokeWidth={1.75}/>下载附件包</button>
  </div>
  <div className="air-table-frame"><table className="air-table"><thead><tr><th>编号</th><th>成果名称</th><th>部门</th><th>提报人</th><th>成果类型</th><th className="num">附件</th><th>{cur?'提交时间':'总分'}</th><th>{cur?'状态':'评审结果'}</th></tr></thead>
   <tbody>{cur?decPage.map(r=><tr key={r[0]} data-row={r[0]} className={focus===r[0]?'is-focus':undefined} tabIndex={0}><td className="num">{r[0]}</td><td><strong>{r[1]}</strong></td><td>{r[2]}</td><td>{r[3]}</td><td>{r[4]}</td><td className="num">{r[5]}</td><td className="num">{r[6]}</td><td><span className={r[7]==='已提交'?'air-status air-status--ok':'air-status'}>{r[7]}</span></td></tr>)
    :pageRows.map(r=><tr key={r.id} tabIndex={0}><td className="num">{r.id}</td><td><strong>{r.name}</strong></td><td>{r.dept}</td><td>{r.owner}</td><td>{r.form}</td><td className="num">{r.files}</td><td className="num">{r.c.score}</td><td>{r.tier?<span className={tierClass(r.tier)}>{r.tier}</span>:<span className="air-status">未获奖</span>}</td></tr>)}</tbody></table>
   {total>10&&<LedgerPagination total={total} page={page} pageSize={10} onPageChange={setPage}/>}
  </div>
  {cur?<CurrentAnalysis onFocus={onFocus}/>:<ResultAnalysis/>}
 </div>;
}

function QrDialog({onClose}:{onClose:()=>void}){
 const cells=useMemo(()=>Array.from({length:29*29},(_,i)=>{const x=i%29,y=Math.floor(i/29);const finder=(a:number,b:number)=>x>=a&&x<a+7&&y>=b&&y<b+7;if(finder(0,0)||finder(22,0)||finder(0,22)){const lx=x<7?x:x-22,ly=y<7?y:y-22;return lx===0||lx===6||ly===0||ly===6||(lx>=2&&lx<=4&&ly>=2&&ly<=4);}return ((x*7+y*13+x*y)%5)<2;}),[]);
 return <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal" role="dialog" aria-label="提报二维码" onClick={e=>e.stopPropagation()}>
  <header><h2>提报二维码</h2><button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={18} strokeWidth={1.75}/></button></header>
  <div className="air-qr"><svg viewBox="-2 -2 33 33" role="img" aria-label="二维码示意">{cells.map((on,i)=>on&&<rect key={i} x={i%29} y={Math.floor(i/29)} width="1" height="1"/>)}</svg></div>
  <p className="air-qr__caption"><strong>AI 成果提报</strong>用企业微信扫码 · 长期有效</p>
  <p className="air-muted">二维码固定指向「当前期次」。征集中直接进入提报，截止后显示「本期提报已结束」和下期开放时间。</p>
  <div className="air-copy"><span className="num">https://ai.example.com/…?go=ai-results-submit</span><button type="button" className="secondary-button air-small">复制链接</button></div>
  <FormFooter status={<span className="air-muted">也可导出带期次号的海报</span>}><button type="button" className="secondary-button">下载 PNG</button><button type="button" className="primary-button"><Download size={16} strokeWidth={1.75}/>下载海报</button></FormFooter>
 </div></div>;
}

// 共享会只在已发布的期次设置；上台顺序可上下调整、移除，候选按名次排、可添加
// 日期时间选择：触发器与项目下拉同一外观；面板左边月历、右边时／分两列，点选即生效
// 组件库里只有日期区间菜单（PriceDateRangeMenu，内部仍是原生 date），单个日期时间先在预览里实现，正式实现时再沉淀为公共组件
const DT_TODAY='2026-12-14';
const DT_MINUTES=['00','15','30','45','59'];
const pad2=(n:number)=>String(n).padStart(2,'0');
function DateTimeField({label,value,onChange,disabled=false}:{label:string;value:string;onChange:(v:string)=>void;disabled?:boolean}){
 const [open,setOpen]=useState(false);
 const [flip,setFlip]=useState<{up:boolean;right:boolean}>({up:false,right:false});
 const box=useRef<HTMLDivElement>(null);
 const date=value.slice(0,10),hh=value.slice(11,13)||'00',mm=value.slice(14,16)||'00';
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
     {Array.from({length:days},(_,i)=>{const d=`${view.y}-${pad2(view.m)}-${pad2(i+1)}`;return <button type="button" key={d} className={'air-dt__day num'+(d===DT_TODAY?' is-today':'')} aria-pressed={d===date} aria-label={`${view.y} 年 ${view.m} 月 ${i+1} 日`} onClick={()=>set(d,hh,mm)}>{i+1}</button>;})}
    </div>
   </div>
   <div className="air-dt__time">
    <span className="air-dt__tl">时</span><span className="air-dt__tl">分</span>
    <div className="air-dt__col" aria-label="小时">{Array.from({length:24},(_,i)=>pad2(i)).map(h=><button type="button" key={h} className="num" aria-pressed={h===hh} onClick={()=>set(date,h,mm)}>{h}</button>)}</div>
    <div className="air-dt__col" aria-label="分钟">{DT_MINUTES.map(m=><button type="button" key={m} className="num" aria-pressed={m===mm} onClick={()=>set(date,hh,m)}>{m}</button>)}</div>
   </div>
   <div className="air-dt__foot"><span className="num">{date.replaceAll('-','/')} {hh}:{mm}</span><button type="button" className="primary-button air-small" onClick={()=>{setOpen(false);box.current?.querySelector<HTMLButtonElement>('.air-dt__trigger')?.focus();}}>确定</button></div>
  </div>}
 </div>;
}
function DTField({label,children}:{label:string;children:ReactNode}){return <div className="air-field"><span className="air-field__label">{label}</span>{children}</div>;}

// 共享会开过以后只读：名单和顺序不再改，只保留补传 PPT
const PREVIEW_NOW='2026-12-14T00:00';
function ShareSettings({when,where}:{when:string;where:string}){
 const held=!!when&&when<PREVIEW_NOW;
 const [ppt,setPpt]=useState(()=>new Set(HAS_PPT));
 const [at,setAt]=useState(when);
 const pool=cases.filter(c=>c.award.startsWith('拟')||isRec(c)).sort((a,b)=>a.rank-b.rank);
 const byId=new Map(pool.map(c=>[c.id,c]));
 const [picked,setPicked]=useState<number[]>(SHARE_ORDER);
 const move=(i:number,d:number)=>setPicked(v=>{const n=[...v];[n[i],n[i+d]]=[n[i+d],n[i]];return n;});
 const rest=pool.filter(c=>!picked.includes(c.id));
 if(held)return <fieldset className="air-pset"><legend>共享会<span className="air-status air-status--ok air-pset__held">已举行</span></legend>
  <p className="air-pset__meta"><CalendarDays size={16} strokeWidth={1.75} aria-hidden="true"/><span className="num">{mmdd(when)}</span><span>{where}</span><span>上台 <span className="num">{picked.length}</span> 项 · PPT <span className="num">{picked.filter(id=>ppt.has(id)).length}/{picked.length}</span></span></p>
  <ol className="air-order air-order--held">{picked.map((id,i)=>{const c=byId.get(id)!;return <li key={id}>
   <span className="air-order__no num">{i+1}</span><span className="air-order__main"><strong>{c.name}</strong><small>{c.owner} · {c.dept}</small></span>
   {ppt.has(id)?<span className="air-status air-status--ok">PPT 已上传</span>:<button type="button" className="secondary-button air-small" onClick={()=>setPpt(v=>new Set(v).add(id))}><FileUp size={14} strokeWidth={1.75}/>上传 PPT</button>}
  </li>;})}</ol>
  <p className="air-field__hint">共享会已举行，时间、地点和上台名单不能再改。分享人也可以在自己的案例里补传 PPT。</p>
 </fieldset>;
 return <fieldset className="air-pset"><legend>共享会</legend>
  <div className="air-row2"><DTField label="共享会时间"><DateTimeField label="共享会时间" value={at} onChange={setAt}/></DTField><Field label="地点"><input defaultValue={where}/></Field></div>
  <div className="air-field"><span className="air-field__label">上台顺序<span className="air-pset__count num">{picked.length}</span></span>
   {picked.length===0?<p className="air-pset__empty">还没有安排分享，从下方候选中添加。</p>:
   <ol className="air-order">{picked.map((id,i)=>{const c=byId.get(id)!;return <li key={id}>
    <span className="air-order__no num">{i+1}</span><span className="air-order__main"><strong>{c.name}</strong><small>{c.owner} · {c.dept}</small></span><Tier c={c}/>
    <span className="air-order__ops">
     <button type="button" className="icon-button" aria-label={`${c.name} 上移`} disabled={i===0} onClick={()=>move(i,-1)}><ChevronUp size={16} strokeWidth={1.75}/></button>
     <button type="button" className="icon-button" aria-label={`${c.name} 下移`} disabled={i===picked.length-1} onClick={()=>move(i,1)}><ChevronDown size={16} strokeWidth={1.75}/></button>
     <button type="button" className="icon-button" aria-label={`移除 ${c.name}`} onClick={()=>setPicked(v=>v.filter(x=>x!==id))}><X size={16} strokeWidth={1.75}/></button>
    </span></li>;})}</ol>}
  </div>
  <div className="air-field"><span className="air-field__label">候选成果</span><span className="air-field__hint">获奖成果和推荐成果，可以包含未获奖的推荐成果。</span>
   <ul className="air-cands">{rest.map(c=><li key={c.id}><span className="air-order__main"><strong>{c.name}</strong><small>{c.owner} · {c.dept}</small></span><Tier c={c}/>
    <button type="button" className="secondary-button air-small" onClick={()=>setPicked(v=>[...v,c.id])}><Plus size={14} strokeWidth={1.75}/>加入</button></li>)}</ul>
  </div>
  <p className="air-field__hint">分享人在共享会后上传 PPT，上传后出现在概览和案例详情里。</p>
 </fieldset>;
}

// 期次：未开放 → 征集中 → 已截止 按开放／截止时间自动切换；开始评审、发布结果由评审人手动确认
const P_STAGES=['未开放','征集中','已截止','评审中','已发布'] as const;
type PStage=typeof P_STAGES[number];
type PeriodCfg={id:string;open:string;close:string;stage:PStage;soon:number;tip:string;notify:[boolean,boolean,boolean];share?:{when:string;where:string};done?:Partial<Record<PStage,string>>};
const PERIODS0:PeriodCfg[]=[
 {id:'2026-12',open:'2026-12-01T00:00',close:'2026-12-20T23:59',stage:'征集中',soon:3,tip:'1 月期预计 1 月 1 日开放，开放后扫同一个二维码即可提报。',notify:[true,true,true],done:{征集中:'12-01 00:00'}},
 {id:'2026-11',open:'2026-11-06T00:00',close:'2026-11-20T23:59',stage:'已发布',soon:3,tip:'12 月期预计 12 月 1 日开放，开放后扫同一个二维码即可提报。',notify:[true,true,true],share:{when:'2026-12-04T14:30',where:'三楼大会议室'},done:{征集中:'11-06 00:00',已截止:'11-20 23:59',评审中:'11-24 09:12',已发布:'12-01 10:30'}},
];
const pName=(id:string)=>{const [y,m]=id.split('-');return `${y} 年 ${+m} 月期`;};
const mmdd=(t:string)=>t.slice(5,10)+' '+t.slice(11,16);
const nextId=(id:string)=>{const [y,m]=id.split('-').map(Number);return m===12?`${y+1}-01`:`${y}-${String(m+1).padStart(2,'0')}`;};

// 设计预览：12 月期的阶段跟随底部预览条（评审中／已公布时可看到「发布结果」和共享会设置）
function PeriodSettings({onClose,stage}:{onClose:()=>void;stage:Stage}){
 const [list,setList]=useState(()=>PERIODS0.map((x,i)=>i>0?x:stage==='评审中'?{...x,stage:'评审中' as PStage,done:{征集中:'12-01 00:00',已截止:'12-20 23:59',评审中:'12-22 09:00'}}:stage==='已公布'||stage==='共享会'?{...x,stage:'已发布' as PStage,share:{when:'2026-12-30T14:00',where:'三楼大会议室'},done:{征集中:'12-01 00:00',已截止:'12-20 23:59',评审中:'12-22 09:00',已发布:'12-28 10:00'}}:x));
 const [sel,setSel]=useState(PERIODS0[0].id);
 const [confirm,setConfirm]=useState<PStage|null>(null);
 const p=list.find(x=>x.id===sel)!;
 const up=(patch:Partial<PeriodCfg>)=>setList(v=>v.map(x=>x.id===sel?{...x,...patch}:x));
 const latest=list[0];
 const create=()=>{const id=nextId(latest.id);const [y,m]=id.split('-');
  setList(v=>[{id,open:`${y}-${m}-01T00:00`,close:`${y}-${m}-20T23:59`,stage:'未开放',soon:latest.soon,tip:'',notify:[...latest.notify]},...v]);setSel(id);};
 const cur=P_STAGES.indexOf(p.stage);
 const locked=cur>=2; // 截止后征集时间与通知不再修改
 const action:{to:PStage;label:string;desc:string}|null=p.stage==='已截止'?{to:'评审中',label:'开始评审',desc:`开始评审后，${pName(p.id)}的提报不能再修改或撤回，评审人可以打分。`}
  :p.stage==='评审中'?{to:'已发布',label:'发布结果',desc:`发布后，${pName(p.id)}的评审结果、获奖名单和案例对全员公开${p.notify[2]?'，并通过企业微信通知提报人':''}。发布后不能撤回。`}:null;
 const auto=p.stage==='未开放'?<><span className="num">{mmdd(p.open)}</span> 自动开放征集</>:p.stage==='征集中'?<><span className="num">{mmdd(p.close)}</span> 截止后自动进入「已截止」</>:null;
 return <Drawer title="期次设置" label="AI成果共享" onClose={onClose} className="air-drawer air-psettings"><form className="air-form air-form--drawer" onSubmit={e=>{e.preventDefault();onClose();}}>
  <div className="air-pbar">
   <span className="air-select-wrap air-pbar__sel"><WorkbenchOptionMenu className="air-select" label="选择期次" value={sel} matchAnchorWidth options={list.map(x=>({value:x.id,label:`${pName(x.id)} · ${x.stage}`}))} onSelect={setSel} display={<>{pName(p.id)}<span className="air-pbar__stage">{p.stage}</span></>}/></span>
   <button type="button" className="secondary-button" disabled={latest.stage==='未开放'} title={latest.stage==='未开放'?'已有未开放的期次':undefined} onClick={create}><Plus size={16} strokeWidth={1.75}/>新建下期</button>
  </div>
  <section className="air-pstage" aria-label="期次进度">
   <ol>{P_STAGES.map((s,i)=><li key={s} className={i<cur?'is-done':i===cur?'is-current':undefined} aria-current={i===cur?'step':undefined}>
    <i aria-hidden="true">{i<cur?<Check size={14} strokeWidth={1.75}/>:<span className="num">{i+1}</span>}</i><span>{s}</span><small className="num">{p.done?.[s]?<>{p.done[s]!.slice(0,5)}<br/>{p.done[s]!.slice(6)}</>:null}</small></li>)}</ol>
   {(auto||action)&&<div className="air-pstage__foot">{auto?<span className="air-muted"><Clock size={14} strokeWidth={1.75} aria-hidden="true"/>{auto}</span>
    :<><span className="air-muted">{p.stage==='已截止'?'提报已截止，确认材料后开始评审':'评审完成后发布结果'}</span><button type="button" className="primary-button" onClick={()=>setConfirm(action!.to)}>{action!.label}</button></>}</div>}
  </section>

  <fieldset className="air-pset" disabled={locked}><legend>征集</legend>
   <div className="air-row2"><DTField label="开放时间"><DateTimeField label="开放时间" value={p.open} disabled={cur>=1} onChange={v=>up({open:v})}/></DTField><DTField label="截止时间"><DateTimeField label="截止时间" value={p.close} disabled={locked} onChange={v=>up({close:v})}/></DTField></div>
   <div className="air-pinline">截止前<span className="air-select-wrap air-pinline__sel"><WorkbenchOptionMenu className="air-select" label="即将截止天数" value={String(p.soon)} disabled={locked} matchAnchorWidth options={[1,2,3,4,5,6,7].map(n=>({value:String(n),label:`${n} 天`}))} onSelect={v=>up({soon:+v})} display={<><span className="num">{p.soon}</span> 天</>}/></span>显示「即将截止」</div>
   {(locked||cur>=1)&&<p className="air-field__hint">{locked?'本期已截止，征集时间不能再改。':'本期已开放，开放时间不能再改；截止时间还可以调整。'}</p>}
  </fieldset>

  <fieldset className="air-pset" disabled={p.stage==='已发布'}><legend>企业微信通知</legend>
   <div className="air-pswitches">{([['开放时通知全员',<><span className="num">{mmdd(p.open)}</span> 给全员发一条提报通知，附提报入口</>],['截止前提醒未完成的人',<>截止前 <span className="num">{p.soon}</span> 天 <span className="num">9:00</span>，提醒有草稿或附件不全的提报人</>],['发布后通知提报人',<>结果发布时，告诉每位提报人自己的评审结果</>]] as [string,ReactNode][]).map(([t,d],i)=>
    <div key={t} className="air-pswitch"><span><strong>{t}</strong><small>{d}</small></span>
     {(i===0&&cur>=1||i===1&&cur>=2||i===2&&cur>=4)?<span className={'air-status'+(p.notify[i]?' air-status--ok':'')}>{p.notify[i]?'已发送':'未发送'}</span>:<Switch aria-checked={p.notify[i]} aria-label={t} onClick={()=>up({notify:p.notify.map((v,k)=>k===i?!v:v) as PeriodCfg['notify']})}/>}</div>)}</div>
  </fieldset>

  <fieldset className="air-pset" disabled={p.stage==='已发布'}><legend>截止后提示</legend>
   <Field label="员工截止后扫码看到的提示"><textarea rows={2} value={p.tip} placeholder="例如：下期预计几月几日开放" onChange={e=>up({tip:e.target.value})}/></Field>
   <div className="air-pclosed" aria-label="截止页预览"><span className="air-pclosed__tag">预览</span><span className="air-pclosed__icon"><CalendarCheck size={20} strokeWidth={1.75} aria-hidden="true"/></span>
    <strong>本期提报已结束</strong><small>{pName(p.id)}已于 <span className="num">{mmdd(p.close)}</span> 截止</small>{p.tip&&<p>{p.tip}</p>}</div>
  </fieldset>

  {p.stage==='已发布'?<ShareSettings key={p.id} when={p.share?.when??''} where={p.share?.where??''}/>
   :<p className="air-pset__note"><Presentation size={16} strokeWidth={1.75} aria-hidden="true"/>共享会在评审结果发布后设置：时间、地点和上台顺序。</p>}
  <FormFooter status={<span className="air-muted">修改会写入审计记录</span>}><button type="button" className="secondary-button" onClick={onClose}>取消</button><button type="submit" className="primary-button">保存</button></FormFooter>
 </form>
 {confirm&&action&&<DiscardChangesDialog intent="primary" title={`${action.label}？`} description={action.desc} cancelLabel="取消" confirmLabel={action.label}
  onCancel={()=>setConfirm(null)} onDiscard={()=>{const t=new Date();up({stage:confirm,done:{...p.done,[confirm]:`${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')} ${String(t.getHours()).padStart(2,'0')}:${String(t.getMinutes()).padStart(2,'0')}`}});setConfirm(null);}}/>}
 </Drawer>;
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
const RECENT=[['12-09','采购询价单自动汇总','总经办','萧二','自动化／工作流'],['12-08','研发领料单生成','财务部','凌四','技能'],['12-08','原料到货异常提醒','采购部','曾五','自动化／工作流'],['12-05','客户投诉分类助手','客服部','程四','智能体'],['12-03','发货单自动核对','储运部','贺六','自动化／工作流'],['12-02','报关单据自动核对','船务部','万三','自动化／工作流']];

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
   {/* 上期终点：虚线末端一个空心点，左侧右对齐写「上期同期 + 总数」，不用气泡，避免压到卡片右边 */}
   {prev&&today<=14&&(()=>{const v=prev[19],ex=x(19),ey=y(v);return <g className="air-trend__end"><circle cx={ex} cy={ey} r="3" className="air-trend__ghost"/><text x={ex-8} y={ey+4} textAnchor="end">{prevLabel} <tspan className="num">{v}</tspan></text></g>;})()}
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

// 计时翻页：小圆点，当前页拉长成进度条倒计时，悬停暂停，到点整页翻转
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
  <span className="air-poster__top"><span className="air-poster__no num">{String(no).padStart(2,'0')}</span><span className="air-poster__type">{mainForm(c).key}</span><span className="air-poster__mark"><I size={16} strokeWidth={1.75}/></span></span>
  <span className="air-poster__name"><strong className="air-poster__title">{c.name}</strong><Tier c={c}/></span>
  <span className="air-poster__hook">{k?oneLine(k.change):c.why}</span>
  <span className="air-poster__who"><b>{c.owner}</b><small>{c.dept}</small></span>
 </button>;
}
// 设计预览：共享会后的分享卡——新版「讲稿」风格与原 PPT 截图对比
// 讲稿卡：讲台上码着一叠讲稿，最前一页是这一讲的标题页——大号序号、档位、成果名，页脚是主题小标识和成果类型；卡片右下角（讲者名牌旁）放大号主题图标做浅色水印；
// 卡片下方是讲者（姓氏圆章、姓名、部门）。和获奖名单的深色封面区分：获奖讲「结果」，这里讲「谁上台讲了什么」
// 示例头像（扁平插画，非真实人物）；正式版取企业微信头像，取不到时显示姓氏方块
const AVATAR_NO:Record<string,number>={'杜十':1,'何六':2,'黎五':3,'石八':4,'郑九':5,'凌四':6,'梅一':7,'白二':8,'方七':9,'万三':10};
const avatarOf=(name:string)=>AVATAR_NO[name]?new URL('./avatars/a'+AVATAR_NO[name]+'.svg',import.meta.url).href:null;
// 标题按词断行：用浏览器分词在词与词之间放断点，配合 keep-all，避免「BOM-AI识／别变化推送」这种拆词
const seg=typeof Intl!=='undefined'&&'Segmenter' in Intl?new Intl.Segmenter('zh',{granularity:'word'}):null;
function Words({t}:{t:string}){if(!seg)return <>{t}</>;return <>{[...seg.segment(t)].map((w,i)=><Fragment key={i}>{i>0&&<wbr/>}{w.segment}</Fragment>)}</>;}
function ShareDeck({c,no,pp,delay,lit,onOpen}:{c:Case;no:number;pp:number;delay:number;lit?:boolean;onOpen:(c:Case)=>void}){
 const I=COVERS[c.id]?.icon??Presentation, f=mainForm(c).key, os=c.owner.split('、');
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
     <ul className="air-feed air-feed--fill">{RECENT.slice(0,5).map(([d,t,dept,who,type])=><li key={t}><span className="num">{d}</span><span><strong>{t}</strong><small>{dept} · {who}</small></span><span className="air-feed__type" title="成果类型（提报人填写）">{type}</span></li>)}</ul>
    </Panel>
   </div>}

  <Leaderboard/>

  {/* 本期公布前回顾上期；公布后上面已是本期获奖，往期去案例库按期次看 */}
  {!published&&<PeriodResults items={awarded} reviewer={reviewer} period="2026 年 11 月期" shareDay="12-04" shareDone onOpen={onOpen} onAwards={onAwards} onShares={onShares}/>}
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
 const lib=published?{total:62,latest:'12 月期',added:24,seg:[['获奖',14],['推荐',12],['入库',36]]}:{total:cases.length,latest:'11 月期',added:cases.length,seg:[['获奖',awarded.length],['推荐',cases.filter(c=>isRec(c)).length],['入库',cases.length-awarded.length-cases.filter(c=>isRec(c)).length]]};
 return <div className="air-page air-home">
  <article className="air-launch air-launch--rich wb-card">
   <header className="wb-card__head">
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
 useRecVer();
 const [role,setRole]=useState<Role>('员工');
 const [stage,setStage]=useState<Stage>('提报中');
 const open=stage==='提报中'||stage==='即将截止';
 const [page,setPage]=useState<Page>(LINK_LANDING?'submit':'home');
 const [period,setPeriod]=useState('11月期');
 // 从概览「全部获奖」进入案例库时预先选中「获奖」；其他入口进入时为「全部」
 const [caseTier,setCaseTier]=useState('全部');
 const [detail,setDetail]=useState<Case|null>(null);
 const [qr,setQr]=useState(false);
 const [settings,setSettings]=useState(false);
 const [nav,setNav]=useState(false);
 const pages:[Page,string,typeof Library][]=[['overview','概览',LayoutDashboard],['cases','案例库',Library],['submit','我的提报',PenLine],...(role!=='员工'?[['manage','提报管理',ClipboardList] as [Page,string,typeof Library]]:[])];
 // 顶栏返回回上一级：页面内有下一级（如申报表）时回到该页列表，否则回工作台首页
 const [subBack,setSubBack]=useState<(()=>void)|null>(null);
 // 提报链接 ?go=ai-results-submit（二维码同一地址）进入时直接落在申报表；scan 每次模拟扫码加一，重新挂载成落地页
 const [scan,setScan]=useState(0);
 const [landing,setLanding]=useState(LINK_LANDING);
 const onSubLevel=useMemo(()=>(b:(()=>void)|null)=>setSubBack(()=>b),[]);
 const go=(p:Page)=>{if(p===page&&subBack){subBack();setNav(false);return;}setPage(p);setNav(false);setCaseTier('全部');};
 const title={home:'',overview:'概览',cases:'案例库',submit:'我的提报',manage:'提报管理'}[page];
 const home=page==='home';
 return <>
  <div className="air-preview-bar" role="group" aria-label="预览控制">
   <span>设计预览</span>
   <SegmentedControl value={role} options={['员工','评审人'] as const} onChange={r=>{setRole(r);if(r==='员工'&&page==='manage')setPage('cases');}} label="角色"/>
   <SegmentedControl value={stage} options={['提报中','即将截止','评审中','已公布','共享会'] as const} onChange={setStage} label="本期阶段"/>
   <button type="button" className="secondary-button air-small" onClick={()=>{setScan(n=>n+1);setLanding(true);setPage('submit');setNav(false);}}><QrCode size={14} strokeWidth={1.75}/>模拟扫码</button>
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
     <button className="profile-trigger" type="button" aria-haspopup="menu" aria-expanded="false"><span className="avatar" aria-hidden="true">{role==='员工'?ME.name[0]:'李'}</span><span className="profile-trigger__copy"><strong>{role==='员工'?ME.name:'李四'}</strong><small>{role==='员工'?ME.dept:'AI 项目组'}</small></span><ChevronUp size={16}/></button>
     <button className="icon-button help-trigger" type="button" aria-label="使用说明" title="使用说明"><CircleHelp size={18}/></button>
    </div></div>
   </aside>
   {nav&&<button type="button" className="sidebar-backdrop" aria-label="关闭导航" onClick={()=>setNav(false)}/>}
   <main className="app-main">
    <TopBar title={home?'工作台':'AI成果共享'} subtitle={home?'1 个工作台':title} tabs={null} contextEnabled={false} contextOpen={false} onOpenNavigation={()=>setNav(true)} onToggleContext={()=>{}} moduleMode="active" environment="production"
     leading={home?undefined:<button className="icon-button" type="button" title={subBack?'返回'+title:'返回工作台首页'} aria-label={subBack?'返回'+title:'返回工作台首页'} onClick={()=>subBack?subBack():go('home')}><ArrowLeft size={18} strokeWidth={1.75}/></button>}
     action={page==='cases'&&open?<button type="button" className="primary-button" onClick={()=>go('submit')}><FileUp size={16} strokeWidth={1.75}/>提报成果</button>:undefined}/>
    <div className="air-scroll">
     {home&&<WorkbenchHome role={role} stage={stage} onGo={go}/>}
     {page==='overview'&&<Overview role={role} stage={stage} onGo={go} onOpen={setDetail} onAwards={()=>{go('cases');setPeriod('11月期');setCaseTier('获奖');}} onShares={()=>{go('cases');setPeriod('11月期');setCaseTier('分享');}}/>}
     {page==='cases'&&<CaseLibrary role={role} initialTier={caseTier} period={period} onPeriod={setPeriod} onOpen={setDetail} onSubmit={()=>go('submit')} openId={detail?.id}/>}
     {page==='submit'&&<SubmitPage key={scan} onOpenCase={setDetail} landing={landing} onLanded={()=>setLanding(false)} open={open} onSubLevel={onSubLevel} onCases={()=>{setPeriod('11月期');go('cases');}}/>}
     {page==='manage'&&<ManagePage onQr={()=>setQr(true)} onSettings={()=>setSettings(true)}/>}
    </div>
   </main>
  </div>
  {detail&&<CaseDetail c={detail} role={role} onClose={()=>setDetail(null)}/>}
  {qr&&<QrDialog onClose={()=>setQr(false)}/>}
  {settings&&<PeriodSettings stage={stage} onClose={()=>setSettings(false)}/>}
 </>;
}

createRoot(document.getElementById('root')!).render(<App/>);
void CircleAlert; void Settings;
