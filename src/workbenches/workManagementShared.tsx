// 团队工作各页共用的任务类型、接口转换和小标记。
import {CircleCheck} from '../icons';
import {createClientId} from '../clientId';
import type {WorkManagementApiProject,WorkFile,WorkManagementApiTask,WorkNotices,WorkReview} from '../api';
import type {CurrentUser} from '../types';
import {beijingDay,daysBetween,type Project} from './workManagementProgress';

// 与AI工作（aiState.ts）同名同序。
export const stages = ['待执行','处理中','待跟进','待验收','已完成'] as const;
export type Stage = typeof stages[number];
/** 节点：done 是已经做了的，due 是做的那天；没做的 due 是计划哪天做，可以不定。 */
export type Sub = {id?:string; title:string; done:boolean; due:string; files?:WorkFile[]; /** 计划要做的一步；不是的就是进展 */step?:boolean};
export type Work = {id:string; title:string; stage:Stage; owner:string; ownerUserId?:string; start?:string; due:string; priority:string; tags:string; note:string; followUp?:string; subs:Sub[]; files?:WorkFile[]; boardOrder?:number; unscheduledOrder?:number; revision?:number; projectId?:string; completedAt?:string; /** 每周重复 */repeat?:''|'weekly';
 departmentId?:string; department?:string; canEdit?:boolean; canDelete?:boolean; needsReason?:boolean; editReason?:string; edited?:{by:string; changes:string[]; reason:string; at:string}; canAssign?:boolean; canReview?:boolean; canWithdraw?:boolean; canLog?:boolean; submission?:WorkReview; returned?:WorkReview; submit?:{note:string; files:string[]}; returnReason?:string; reviewers?:string[]; unreachable?:string[]; ownerLeft?:boolean; needsOwner?:boolean; canRemind?:boolean; reminded?:{by:string; mine:boolean; at:string}; ownerUnbound?:boolean; assigned?:{from:string; by:string; at:string}};
export const priorities=['重要且紧急','重要不紧急','紧急不重要','不重要不紧急'];
export function priorityIndex(p:string){return p==='高'?0:p==='中'?1:p==='低'?3:Math.max(0,priorities.indexOf(p));}
// 服务端任务与界面任务的互转：接口字段为 snake_case，界面上标签是顿号连接的字符串。
export function fromApi(task:WorkManagementApiTask):Work {
 return {id:task.id,title:task.title,stage:(stages as readonly string[]).includes(task.stage)?task.stage as Stage:'待执行',owner:task.owner_name,ownerUserId:task.owner_user_id??undefined,
  start:task.start??undefined,due:task.due??'',priority:task.priority,tags:task.tags.join('、'),note:task.note,followUp:task.follow_up,
  subs:task.subs.map(sub=>({id:sub.id,title:sub.title,done:sub.done,due:sub.due??'',files:sub.files??[],step:sub.step})),files:task.files??[],
  boardOrder:task.board_order,unscheduledOrder:task.unscheduled_order??undefined,revision:task.revision,projectId:task.project_id??undefined,completedAt:task.completed_at??undefined,repeat:task.repeat,
  departmentId:task.department_id??undefined,department:task.department,canEdit:task.can_edit,canDelete:task.can_delete,needsReason:task.needs_reason,edited:task.edited??undefined,canAssign:task.can_assign,canReview:task.can_review,canWithdraw:task.can_withdraw,canLog:task.can_log,submission:task.submission??undefined,returned:task.returned??undefined,reviewers:task.reviewers,unreachable:task.unreachable,ownerLeft:task.owner_left,needsOwner:task.needs_owner,canRemind:task.can_remind,reminded:task.reminded??undefined,ownerUnbound:task.owner_unbound,assigned:task.assigned??undefined};
}
export function blank(due=''):Work {return {id:createClientId(),title:'',stage:'待执行',owner:'',due,priority:'重要不紧急',tags:'',note:'',subs:[]};}
export function toApi(work:Work) {
 return {id:work.id,title:work.title,stage:work.stage,start:work.start||null,due:work.due||null,
  priority:work.priority,tags:work.tags?work.tags.split('、'):[],note:work.note,follow_up:work.followUp??'',edit_reason:work.editReason??'',owner_id:work.ownerUserId??null,
  project_id:work.projectId??null,repeat:work.repeat,
  subs:work.subs.map(sub=>({id:sub.id,title:sub.title,done:sub.done,due:sub.due||null,files:sub.files?.map(file=>file.id)??[],step:sub.step??false})),files:work.files?.map(file=>file.id)??[],submission:work.submit??null,return_reason:work.returnReason??'',
  board_order:work.boardOrder??0,unscheduled_order:work.unscheduledOrder??null};
}
// 本机预览没有权限信息，都当作可以。下面几条后台有同样的限制。
export const mayEdit=(work:Work)=>work.canEdit!==false;
/** 拖动时没法写原因，高层改别人的任务要打开详情。 */
export const mayDrag=(work:Work)=>mayEdit(work)&&!work.needsReason;
/** 进入「已完成」、动「待验收」的状态只有上一级能做，负责人自己可以把没验收的撤回来；负责人离职的要先指派才能提交验收。 */
export function mayMove(work:Work,to:Stage,withReason=false) {
 const review=work.canReview!==false,passing=work.stage==='待验收'||to==='已完成';
 return work.stage===to||(passing?review||work.canWithdraw===true&&to!=='已完成':(withReason?mayEdit:mayDrag)(work)&&!(to==='待验收'&&work.ownerLeft));
}
export const reviewNote=(work:Work)=>work.ownerLeft?'负责人已离职或没有账号，重新指派后才能提交验收。':!work.reviewers?.length?'还没有人能验收，让管理员在「用户和权限」里设置。'
 :work.stage==='待验收'?'已提交验收，等'+work.reviewers.join('、')+'通过或退回。':'先移到「待验收」，由'+work.reviewers.join('、')+'通过后才算完成。';
export function ownedByMe(work:Work,currentName:string,currentUser:CurrentUser) {
 return work.ownerUserId?work.ownerUserId===currentUser.id:(work.owner||currentName)===currentName;
}
// 状态标记：圆点，已完成用对勾；五个状态各用一色。
export function StageMark({stage,size=16,dot=false}:{stage:Stage;size?:number;/** 已完成也用圆点 */dot?:boolean}) {
 return stage==='已完成'&&!dot?<CircleCheck className="wm-stage-check" size={size} aria-hidden="true"/>:<i className={'wm-stage-mark'+(stage==='处理中'?' is-active':stage==='待执行'?'':stage==='待验收'?' is-review':stage==='已完成'?' is-done':' is-attention')} aria-hidden="true"/>;
}
/** 服务端项目转成界面项目。 */
export const projectFromApi=(item:WorkManagementApiProject):Project=>({id:item.id,name:item.name,ownerUserId:item.owner_user_id??undefined,owner:item.owner_name,ownerAvatarId:item.owner_avatar_id,start:item.start,end:item.end,ended:item.ended,icon:item.icon??undefined,color:item.color??undefined,revision:item.revision,canEdit:item.can_edit});
/** 从首页面板进来时要直接打开的内容，进入工作台后用一次就清掉。 */
export const arrival:{taskId?:string;/** 打开项目页，展开这一个 */project?:string;/** 到看板后让这张卡片鼓一下 */pulse?:string;atNodes?:boolean;calendarDate?:string;/** 从搜索里点「看某人的工作」 */person?:string;/** 卡片上点「…」：把写好的几项带进完整的新建窗口 */draft?:Partial<Work>}={};
/** 别处（底部输入框、聊天）存了任务，开着的页面跟着读一次。 */
export {WORK_SAVED} from './workSaved';
/** 从企业微信卡片进来时，打开卡片说的那件。 */
const landing=new URLSearchParams(location.search);
if(landing.get('go')==='team-work'){arrival.taskId=landing.get('task')||undefined;arrival.atNodes=landing.get('at')==='nodes';}
/** 12月26日；不是今年的带上年份。 */
export const dayText=(date:string)=>(date.slice(0,4)===String(new Date().getFullYear())?'':date.slice(0,4)+'年')+Number(date.slice(5,7))+'月'+Number(date.slice(8))+'日';
/** 带星期；十个月以内的不写年份 */
export const dayLabel=(day:string)=>`${Math.abs(Date.parse(day)-Date.parse(beijingDay(new Date())))<300*86400000?dayText(day).replace(/^\d+年/,''):dayText(day)} 周${'一二三四五六日'[(new Date(day).getUTCDay()+6)%7]}`;
/** 新的在前；没做的排在最上面。 */
export const newestFirst=(subs:Sub[])=>subs.map((sub,index)=>({sub,index,at:sub.due||(sub.done?'':'9999')})).sort((a,b)=>b.at.localeCompare(a.at)||b.index-a.index);
export type ReviewAsk={kind:'submit'|'return'|'withdraw'; title:string; text:string; action:string};
/** 提交验收、退回和撤回前要先填写或确认的内容；验收人自己提交、通过的不用。 */
export function reviewAsk(work:Work,to:Stage,notices:WorkNotices):ReviewAsk|null {
 const from=work.stage;
 if(from==='待验收'&&to!=='待验收'&&to!=='已完成'&&work.canReview&&!work.submission?.mine)return {kind:'return',title:'退回任务',text:notices.result&&!work.ownerLeft?work.owner+'会收到企业微信消息和退回原因。':'',action:'退回'};
 if(from===to||work.canReview!==false||from!=='待验收'&&to!=='待验收')return null;
 const names=(work.reviewers??[]).join('、')||'上一级',lost=work.unreachable??[],reached=(work.reviewers??[]).filter(name=>!lost.includes(name)).join('、')||(lost.length?'':names);
 const tell=(on:boolean,what:string)=>!on?'':(reached?reached+what:'')+(lost.length?lost.join('、')+'没有绑定企业微信，收不到消息，自己说一声。':'');
 if(to==='待验收')return !work.reviewers?.length&&work.revision?{kind:'submit',title:'提交验收？',text:'还没有人能验收，让管理员在「用户和权限」里设置。',action:'提交验收'}
  :{kind:'submit',title:'提交给'+names+'验收？',text:tell(notices.submitted,'会马上收到企业微信消息。')+'验收前可以撤回。',action:'提交验收'};
 return {kind:'withdraw',title:'撤回验收？',text:'任务会放回「'+to+'」。'+tell(notices.withdrawn,'会收到撤回消息，不用再验收。'),action:'撤回'};
}
/** 卡片右下角的日期：今天、明天、昨天，其余写「12-28」；不是今年的带上年份。 */
export function dueText(due:string,today:string) {
 if(!due)return '没定日期';
 const days=daysBetween(today,due);
 return days===0?'今天':days===1?'明天':due.slice(0,4)===today.slice(0,4)||Math.abs(days)<60?due.slice(5):due;
}
export const shortDay=(date:string)=>date.slice(5);
