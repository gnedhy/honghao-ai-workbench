// 团队工作各页共用的任务类型、接口转换和小标记。
import {CircleCheck} from 'lucide-react';
import {UserAvatar} from '../components/UserAvatar';
import type {WorkManagementApiProject,WorkManagementApiTask,WorkNotices} from '../api';
import type {CurrentUser} from '../types';
import type {Project} from './workManagementProgress';

// 与任务面板（src/tasks/taskBoardGroups.ts）同名同序。
export const stages = ['待执行','处理中','待跟进','待验收','已完成'] as const;
export type Stage = typeof stages[number];
export type Sub = {id?:string; title:string; done:boolean; due:string};
export type Work = {id:string; title:string; stage:Stage; owner:string; ownerUserId?:string; start?:string; due:string; priority:string; tags:string; note:string; followUp?:string; subs:Sub[]; boardOrder?:number; unscheduledOrder?:number; revision?:number; projectId?:string; completedAt?:string;
 departmentId?:string; department?:string; canEdit?:boolean; canDelete?:boolean; needsReason?:boolean; editReason?:string; edited?:{by:string; changes:string[]; reason:string; at:string}; canAssign?:boolean; canReview?:boolean; canWithdraw?:boolean; reviewers?:string[]; unreachable?:string[]; ownerLeft?:boolean; needsOwner?:boolean; assigned?:{from:string; by:string; at:string}};
export const priorities=['重要且紧急','重要不紧急','紧急不重要','不重要不紧急'];
export function priorityIndex(p:string){return p==='高'?0:p==='中'?1:p==='低'?3:Math.max(0,priorities.indexOf(p));}
// 服务端任务与界面任务的互转：接口字段为 snake_case，界面上标签是顿号连接的字符串。
export function fromApi(task:WorkManagementApiTask):Work {
 return {id:task.id,title:task.title,stage:(stages as readonly string[]).includes(task.stage)?task.stage as Stage:'待执行',owner:task.owner_name,ownerUserId:task.owner_user_id??undefined,
  start:task.start??undefined,due:task.due??'',priority:task.priority,tags:task.tags.join('、'),note:task.note,followUp:task.follow_up,
  subs:task.subs.map(sub=>({id:sub.id,title:sub.title,done:sub.done,due:sub.due??''})),
  boardOrder:task.board_order,unscheduledOrder:task.unscheduled_order??undefined,revision:task.revision,projectId:task.project_id??undefined,completedAt:task.completed_at??undefined,
  departmentId:task.department_id??undefined,department:task.department,canEdit:task.can_edit,canDelete:task.can_delete,needsReason:task.needs_reason,edited:task.edited??undefined,canAssign:task.can_assign,canReview:task.can_review,canWithdraw:task.can_withdraw,reviewers:task.reviewers,unreachable:task.unreachable,ownerLeft:task.owner_left,needsOwner:task.needs_owner,assigned:task.assigned??undefined};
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
export const reviewNote=(work:Work)=>work.ownerLeft?'负责人已离职或没有账号，重新指派后才能提交验收。':!work.reviewers?.length?'还没有人能验收，请系统管理员在用户管理里设置。'
 :work.stage==='待验收'?'已提交验收，等'+work.reviewers.join('、')+'通过或退回。':'先移到「待验收」，由'+work.reviewers.join('、')+'通过后才算完成。';
export function ownedByMe(work:Work,currentName:string,currentUser?:CurrentUser) {
 return currentUser&&work.ownerUserId?work.ownerUserId===currentUser.id:(work.owner||currentName)===currentName;
}
// 状态标记：圆点，已完成用对勾；五个状态各用一色。
export function StageMark({stage,size=16}:{stage:Stage;size?:number}) {
 return stage==='已完成'?<CircleCheck className="wm-stage-check" size={size} strokeWidth={1.75} aria-hidden="true"/>:<i className={'wm-stage-mark'+(stage==='处理中'?' is-active':stage==='待执行'?'':stage==='待验收'?' is-review':' is-attention')} aria-hidden="true"/>;
}
export function OwnerAvatar({work,currentName,currentUser}:{work:Work;currentName:string;currentUser?:CurrentUser}) {
 const name=work.owner||currentName;
 const mine=currentUser&&(work.ownerUserId?work.ownerUserId===currentUser.id:name===currentUser.display_name);
 return <span className="wm-owner" title={name}><UserAvatar className="wm-avatar" user={{id:work.ownerUserId||name,display_name:name,avatar_id:mine?currentUser.avatar_id:null}}/></span>;
}
/** 服务端项目转成界面项目。 */
export const projectFromApi=(item:WorkManagementApiProject):Project=>({id:item.id,name:item.name,ownerUserId:item.owner_user_id??undefined,owner:item.owner_name,ownerAvatarId:item.owner_avatar_id,start:item.start,end:item.end,ended:item.ended,revision:item.revision,canEdit:item.can_edit});
/** 从首页面板进来时要直接打开的内容，进入工作台后用一次就清掉。 */
export const arrival:{taskId?:string;calendarDate?:string}={};
/** 从企业微信卡片进来时，打开卡片说的那件。 */
const landing=new URLSearchParams(location.search);
if(landing.get('go')==='team-work')arrival.taskId=landing.get('task')||undefined;
/** 提交验收和撤回前要先确认的内容；验收人自己动的不用确认。 */
export function reviewAsk(work:Work,to:Stage,notices:WorkNotices):{title:string;text:string;action:string}|null {
 const from=work.stage;
 if(from===to||work.canReview!==false||from!=='待验收'&&to!=='待验收')return null;
 const names=(work.reviewers??[]).join('、')||'上一级',lost=work.unreachable??[],reached=(work.reviewers??[]).filter(name=>!lost.includes(name)).join('、')||(lost.length?'':names);
 const tell=(on:boolean,what:string)=>!on?'':(reached?reached+what:'')+(lost.length?lost.join('、')+'没有绑定企业微信，收不到消息，请自己说一声。':'');
 if(to==='待验收')return !work.reviewers?.length&&work.revision?{title:'提交验收？',text:'还没有人能验收，请系统管理员在用户管理里设置。',action:'提交验收'}
  :{title:'提交给'+names+'验收？',text:tell(notices.submitted,'会马上收到企业微信消息。')+'验收前可以撤回。',action:'提交验收'};
 return {title:'撤回验收？',text:'任务会放回「'+to+'」。'+tell(notices.withdrawn,'会收到撤回消息，不用再验收。'),action:'撤回'};
}
