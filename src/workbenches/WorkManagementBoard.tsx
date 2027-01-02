// 「待办」的看板：骨架在 StageBoard，这里是团队任务的卡片和能不能移动。
import type {DragEvent,ReactNode} from 'react';
import type {CurrentUser} from '../types';
import type {WorkNotices} from '../api';
import {StageBoard,type BoardGroup,type Drop} from './StageBoard';
import {addDays,daysBetween,isTaskOverdue} from './workManagementProgress';
import {dueText,mayDrag,mayMove,newestFirst,ownedByMe,priorities,priorityIndex,reviewAsk,reviewNote,type Stage,type Work} from './workManagementShared';

export type {Drop};
type CardProps={work:Work;project:string;/** 手机「要处理」里写上是哪个状态 */stage?:string;today:string;notes:boolean;movable:boolean;currentName:string;currentUser:CurrentUser;onOpen:(work:Work)=>void;onStage:(work:Work,stage:Stage)=>void;onDragStart?:(event:DragEvent<HTMLElement>,work:Work)=>void;onDragEnd?:()=>void;className?:string};
/** 任务卡：看板和日历旁边的「没定日期」用同一张 */
export function WorkCard({work,project,stage,today,notes,movable,currentName,currentUser,onOpen,onStage,onDragStart,onDragEnd,className=''}:CardProps) {
 const latest=notes?newestFirst(work.subs).find(({sub})=>sub.done)?.sub:undefined,overdue=isTaskOverdue(work)&&work.stage!=='待验收',done=work.stage==='已完成';
 const reviewable=movable&&work.canReview===true&&work.stage==='待验收',withdrawable=movable&&work.canWithdraw===true&&!work.canReview;
 const wait=work.stage==='待跟进'?work.followUp:'',urgent=priorityIndex(work.priority)===0&&!done,tag=wait||(work.returned&&!done?'已退回':urgent?'紧急':'');
 return <article data-work-id={work.id} role="button" tabIndex={0} aria-label={work.title} className={'wm-card'+className} draggable={Boolean(onDragStart)&&movable&&(mayDrag(work)||work.canReview===true)}
  onDragStart={event=>onDragStart?.(event,work)} onDragEnd={onDragEnd} onClick={()=>onOpen(work)} onKeyDown={event=>{if(event.target===event.currentTarget&&(event.key==='Enter'||event.key===' ')){event.preventDefault();onOpen(work);}}}>
  {(project||stage||tag)&&<span className="wm-card-top"><span title={project||undefined}>{project}{stage&&<i data-only={!project||undefined}>{stage}</i>}</span>{tag&&<em className={wait?undefined:tag==='紧急'?'is-bad':'is-wait'} title={wait?wait:tag==='已退回'?'退回原因：'+work.returned!.note:priorities[0]}>{tag}</em>}</span>}
  <strong className="wm-card-name" title={work.title}>{work.title}</strong>
  <span className="wm-card-foot"><b className={work.ownerLeft&&!done?'is-overdue':undefined}>{work.ownerLeft&&!done?'没人负责':ownedByMe(work,currentName,currentUser)?'我':work.owner}</b><span title={latest?.title}>{work.stage==='待验收'?reviewable?'等你验收':'等上级验收':latest?.title}</span>
   <time className={overdue?'is-overdue':!done&&work.due===today?'is-today':undefined} title={work.due||undefined}>{overdue?'超 '+daysBetween(work.due,today)+' 天':work.due?dueText(work.due,today):'随时'}</time></span>
  {(reviewable||withdrawable)&&<span className="wm-review">{(withdrawable?[['撤回，再改改','处理中']] as const:[['退回','处理中'],['通过','已完成']] as const).map(([label,to])=><button key={label} type="button" className={label==='通过'?'is-pass':undefined} aria-label={label+'：'+work.title} onClick={event=>{event.stopPropagation();onStage(work,to);}}>{label}</button>)}</span>}
 </article>;
}

const stuck=(work:Work,to?:Stage)=>to==='已完成'||work.stage==='待验收'||work.stage==='已完成'||work.ownerLeft?reviewNote(work):'这不是你的任务，打开后填写修改原因才能改。';
const memo={tab:-1};
type Props={/** 筛完什么都没有时写的话 */none?:ReactNode;scene:string;rows:Work[];projectName:(work:Work)=>string;today:string;notes:boolean;movable:boolean;narrowed:boolean;notices:WorkNotices;currentName:string;currentUser:CurrentUser;
 onOpen:(work:Work)=>void;/** 换状态：要先问的由外面问 */onStage:(work:Work,stage:Stage)=>void;/** 同一列里换顺序 */onOrder:(id:string,target:Drop)=>void};
export function WorkManagementBoard({none,scene,rows,projectName,today,notes,movable,narrowed,notices,currentName,currentUser,onOpen,onStage,onOrder}:Props) {
 const byDue=(a:Work,b:Work)=>a.due.localeCompare(b.due),groups=(all:Work[]):BoardGroup<Work>[]=>{const working=all.filter(work=>work.stage!=='待验收'&&work.stage!=='已完成');return [
  {name:'超期',late:true,rows:working.filter(work=>work.due&&work.due<today).sort(byDue)},{name:'今天到期',rows:working.filter(work=>work.due===today)},
  {name:'等你验收',rows:all.filter(work=>work.stage==='待验收'&&work.canReview===true)},{name:'接下来几天',ahead:true,rows:working.filter(work=>work.due>today&&work.due<=addDays(today,7)).sort(byDue)}];};
 return <StageBoard {...{none,scene,rows,memo,movable,narrowed,groups,onOpen,onStage,onOrder}} may={mayMove} refuse={stuck} release={stage=>`松开，移到「${stage}」`} moveText={stage=>'移到'+stage} asks={(work,stage)=>Boolean(reviewAsk(work,stage,notices))}
  card={(work,{named,...drawn})=><WorkCard {...{work,today,notes,movable,currentName,currentUser,onStage}} project={projectName(work)} stage={named&&work.stage!=='待验收'?work.stage:undefined} {...drawn}/>}/>;
}
