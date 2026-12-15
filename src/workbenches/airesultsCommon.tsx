// 由设计预览 previews/ai-results/main.tsx 迁入。
import {Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type ReactNode} from 'react';
import {Pause,Play,Presentation,ClipboardCheck,Megaphone,LayoutDashboard,ArrowLeft,ArrowRight,BookOpen,CalendarDays,Check,ChevronLeft,Clock,ChevronRight,CircleAlert,ClipboardList,Download,FileText,FileUp,FolderKanban,ImagePlus,Inbox,LayoutGrid,Library,Link2,List,PanelsTopLeft,PenLine,Plus,Puzzle,QrCode,Search,Send,Settings,Trophy,Upload,Users,X} from 'lucide-react';
import {BrandMark} from '../components/BrandMark';
import {HelpHint} from '../components/HelpHint';
import {ProjectMark} from '../components/ProjectMark';
import {LibraryBig,MessageCircle,ChevronDown,ChevronUp,CircleHelp,Construction,Building2} from 'lucide-react';
import {Database,Puzzle as PuzzleIcon,UserRound,UsersRound,Lightbulb,Image as ImageIcon,FileSpreadsheet,UserCheck,ScanLine,TriangleAlert,ListChecks,Quote} from 'lucide-react';
import {Route,BotMessageSquare,GitCompareArrows,CalendarCheck,FlaskConical,SquareKanban,Droplets,ScanSearch,ReceiptText,Handshake,RefreshCw,Package,type LucideIcon} from 'lucide-react';
import {LibraryIcon} from '../components/FileIcons';
import {TopBar} from '../components/TopBar';
import {SegmentedControl} from '../components/SegmentedControl';
import {Drawer} from '../components/Drawer';
import ImagePreview from '../chat/ImagePreview';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {LedgerPagination} from '../components/LedgerPagination';
import {EmptyState,FormFooter} from '../components/WorkbenchLayout';
import {Switch} from '../components/Switch';
import {DiscardChangesDialog} from '../components/Interaction';
import './airesults.css';
import {getAir,periodLabel,setRecommended,type Case,type Stage} from './airesultsData';
export type {Case,Stage};
export type Page='overview'|'cases'|'submit'|'manage';
export type Role='员工'|'评审人';
export const STAGE_META:Record<Stage,{cls:string;pill:string;cur:number}>={'提报中':{cls:'stage-collect',pill:'air-status--warn',cur:0},'即将截止':{cls:'stage-urgent',pill:'air-status--urgent',cur:0},'评审中':{cls:'stage-review',pill:'air-status--review',cur:1},'已公布':{cls:'stage-done',pill:'air-status--ok',cur:2},'共享会':{cls:'stage-share',pill:'air-status--share',cur:3}};
export const tierOrder=['一档','二档','三档'];
/** 某一期的成果；不给期次时是全部已入库的成果。 */
export const casesOf=(period?:string)=>getAir().cases.filter(c=>!period||c.period===period);
/** 某一期的获奖成果，按档位和名次排。 */
export const awardedOf=(period?:string)=>casesOf(period).filter(c=>c.tier).sort((a,b)=>a.awardOrder-b.awardOrder);
export const won=(c:Case)=>Boolean(c.tier);
export const pic=(src:string)=>src;
export const formsOf=(c:Case)=>c.forms.split('、').map(s=>s.trim()).filter(Boolean);
export const tierClass=(group:string)=>group==='一档'?'tier tier--1':group==='二档'?'tier tier--2':group==='三档'?'tier tier--3':'tier';
// 推荐：由评审人在成果详情标题旁点「推荐」标上；获奖与否都可推荐
export const toggleRec=(c:Case)=>setRecommended(c.id,!c.rec);
export const isRec=(c:Case)=>c.rec;
export const awardLabel=(c:Case)=>c.tier?c.group:isRec(c)?'推荐':c.award.endsWith('候补')?'候补':'入库';

// 推荐单独成一个「灯泡＋推荐」标签，不并进档位文字；颜色跟旁边档位标签一致（未获奖为灰）
export function RecMark({c}:{c:Case}){return isRec(c)?<span className={tierClass(Boolean(c.tier)?c.group:'')+' air-recmark'} title="AI小组推荐"><Lightbulb size={14} strokeWidth={1.75} aria-hidden="true"/>推荐</span>:null;}
export function Tier({c}:{c:Case}){const won=Boolean(c.tier);if(!won&&!isRec(c))return null;return <span className="air-tiergroup">{won&&<span className={tierClass(c.group)}>{awardLabel(c)}</span>}<RecMark c={c}/></span>;}

/* ---------- 评分口径（取自 11 月综合评审「评分口径与来源」） ---------- */
export type GuideSub={name?:string;pts?:number;rows:[number,string][];note?:string};
export const SCORE_AXES:{name:string;pts:number;q:string;subs:GuideSub[]}[]=[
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
export function ScoreGuide({period,onClose}:{period:string;onClose:()=>void}){
 const [ax,setAx]=useState(0), [sub,setSub]=useState(0);
 const axis=SCORE_AXES[ax], part=axis.subs[sub]??axis.subs[0], max=part.pts??axis.pts;
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};addEventListener('keydown',k);return ()=>removeEventListener('keydown',k);},[onClose]);
 return <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal air-guide" role="dialog" aria-modal="true" aria-labelledby="air-guide-title" onClick={e=>e.stopPropagation()}>
  <header className="air-guide__head"><div><small>{periodLabel(period)} AI 成果评审</small><h2 id="air-guide-title">评分口径</h2></div><button type="button" className="icon-button" aria-label="关闭" onClick={onClose} autoFocus><X size={18} strokeWidth={1.75}/></button></header>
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
// 卡片封面上的「原来／现在」两句
export const briefOf=(c:Case):[string,string]=>[c.before||'—',c.after||'—'];
export const formName=(f:string)=>f.replace(/（.*?）/,'').trim();
// 成果分类：提报表、案例库、评审统计统一用这 5 类；key 与接口下发的类型名称一致
export const LIB_FORMS:{key:string;id:string;icon:LucideIcon}[]=[
 {key:'技能',id:'skill',icon:PuzzleIcon},
 {key:'自动化／工作流',id:'automation',icon:Route},
 {key:'应用／系统',id:'app',icon:PanelsTopLeft},
 {key:'知识库',id:'knowledge',icon:Database},
 {key:'智能体',id:'agent',icon:BotMessageSquare},
];
export const kindOf=(idOrName:string)=>LIB_FORMS.find(g=>g.id===idOrName||g.key===idOrName)??LIB_FORMS[0];
export const groupsOf=(c:Case)=>c.kinds;
export const mainForm=(c:Case)=>kindOf(c.mainKind);
// 每项成果只归入主类：分类卡计数与筛选都按主类
export const inGroup=(c:Case,k:string)=>mainForm(c).key===k;
export const SHOT_DWELL=1600;
export function CardTag({c}:{c:Case}){
 const won=Boolean(c.tier);
 return <span className={won?tierClass(c.group):'tier'}>{c.month}{won?' · '+c.group:''}</span>;
}
