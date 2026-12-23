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
export type Page='overview'|'cases'|'submit'|'manage'|'review';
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
// 对外只公开各维度权重和评定方面；各方面的分值和逐档评分依据只在评审内部使用，不放进页面和前端代码。
export const SCORE_AXES:{name:string;pts:number;q:string;parts?:string[]}[]=[
 {name:'实际成效',pts:35,q:'这项成果解决了多重要的问题，交付和改善分别到了哪一步？',parts:['业务问题重要性','实际交付','已体现的改善']},
 {name:'可复用性',pts:25,q:'哪些岗位能沿用这套做法？已有谁在真实任务中使用？',parts:['适用范围','实际使用']},
 {name:'跨部门协同',pts:15,q:'沿同一笔业务追踪，部门之间的交接发生了什么变化？'},
 {name:'推广价值',pts:15,q:'交给下一位使用者时，有哪些材料能帮助他独立上手？'},
 {name:'流程影响',pts:10,q:'从业务输入到后续处置，哪些原有办理步骤发生了改变？'},
];
export function ScoreGuide({period,onClose}:{period:string;onClose:()=>void}){
 const [ax,setAx]=useState(0);
 const axis=SCORE_AXES[ax];
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};addEventListener('keydown',k);return ()=>removeEventListener('keydown',k);},[onClose]);
 return <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal air-guide" role="dialog" aria-modal="true" aria-labelledby="air-guide-title" onClick={e=>e.stopPropagation()}>
  <header className="air-guide__head"><div><small>{periodLabel(period)} AI 成果评审</small><h2 id="air-guide-title">评分口径</h2></div><button type="button" className="icon-button" aria-label="关闭" onClick={onClose} autoFocus><X size={18} strokeWidth={1.75}/></button></header>
  <div className="air-guide__body">
   <section className="air-guide__sec">
    <div className="air-guide__title"><h3>五维评分权重</h3><span>满分 <strong className="num">100</strong> 分</span></div>
    <p className="air-guide__intro">所有成果按同一组权重计分，各项相加，同分并列。评分看已有材料支持到哪一步，拟奖结合实际使用范围和待核事项。案例库用于展示方法与边界，不代表未经验证的效果承诺。</p>
    <p className="air-guide__intro"><strong>推荐</strong>：方法值得借鉴的成果，获奖与否都可以，由 AI小组在成果详情里点「推荐」标出，默认没有。</p>
    <div className="air-guide__axes" role="group" aria-label="选择评分维度">{SCORE_AXES.map((a,i)=><button type="button" key={a.name} className="air-guide__axis" aria-pressed={i===ax} onClick={()=>setAx(i)}>
     <span className="air-guide__axis-name">{a.name}</span><span className="air-guide__axis-pts"><strong className="num">{a.pts}</strong> 分</span>
     <span className="air-guide__bar" aria-hidden="true"><i style={{width:`${a.pts}%`}}/></span>
    </button>)}</div>
   </section>
   <section className="air-guide__detail" aria-live="polite" aria-labelledby="air-guide-axis">
    <h3 id="air-guide-axis">{axis.name}<span aria-hidden="true"> · </span><span className="air-guide__detail-pts"><span className="num">{axis.pts}</span> 分</span></h3>
    <p className="air-guide__q">{axis.q}</p>
    {axis.parts&&<div className="air-guide__parts"><small id="air-guide-parts">评定方面</small>
     <ol aria-labelledby="air-guide-parts">{axis.parts.map((p,i)=><li key={p}><span className="num" aria-hidden="true">{i+1}</span>{p}</li>)}</ol></div>}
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
