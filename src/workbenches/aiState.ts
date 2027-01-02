// AI工作：交给 AI 的一件事现在是什么状态、能不能移动、卡片上写什么。
import type {TaskRun} from '../api';
import {EXECUTE_PLAN} from '../chat/plans';
import {momentText} from '../chat/fileFacts';
import {taskTitle} from '../taskPresentation';
import type {ConversationMessage,TaskItem} from '../types';
import type {Stage} from './workManagementShared';

export type AiState='new'|'queue'|'run'|'ask'|'plan'|'fail'|'stop'|'review'|'done';
export const stateOf=(task:TaskItem):AiState=>task.plan_ready?'plan':({created:'new',queued:'queue',running:'run',waiting:'ask',failed:'fail',blocked:'fail',stopped:'stop',review:'review',completed:'done'} as const)[task.status];
export const STAGE:Record<AiState,Stage>={new:'待执行',queue:'待执行',run:'处理中',ask:'待跟进',plan:'待跟进',fail:'待跟进',stop:'待跟进',review:'待验收',done:'已完成'};
export const TAG:Partial<Record<AiState,string>>={queue:'排队中',ask:'等你回答',plan:'计划待确认',fail:'没做成',stop:'已停止'};
/** 筛选里的「只看」 */
export const ONLY:[AiState,string][]=[['review','等你验收'],['ask','等你回答'],['plan','计划待确认'],['fail','没做成'],['stop','已停止'],['queue','排队中']];
export type AiRow={id:string;title:string;stage:Stage;state:AiState;task:TaskItem;project:string;mine:boolean};
export const rowOf=(task:TaskItem,project:string,owner:string):AiRow=>{const state=stateOf(task);return {id:task.id,title:taskTitle(task),stage:STAGE[state],state,task,project,mine:task.owner_id===owner};};

/** 要用户处理的：等验收、等跟进；自己停下的不算，免得数字一直挂着。 */
export const pressing=(row:AiRow)=>row.state==='review'||row.stage==='待跟进'&&row.state!=='stop';

export type AiMove='start'|'resume'|'stop'|'accept';
export const MOVE_TEXT:Record<AiMove,string>={start:'开始任务',resume:'继续做',stop:'停止',accept:'通过'};
/** 只有真能做的事才能拖：开始、继续、停止、通过 */
export function moveOf({state,mine,task}:Pick<AiRow,'state'|'mine'|'task'>,to:Stage,chat:boolean):AiMove|null {
  if(!mine)return null;
  if(state==='review')return to==='已完成'&&task.latest_run?'accept':null;
  if(!chat)return null;
  return to==='处理中'?state==='new'?'start':state==='stop'?'resume':null:to==='待跟进'&&state==='run'?'stop':null;
}
export function refusal({state,mine}:Pick<AiRow,'state'|'mine'>,to?:Stage):string {
  if(!mine)return '这是以前留下的，只能看';
  if(!to)return '点开它就能处理';
  if(state==='done')return '已经完成了，要接着做就点开它';
  if(to==='待执行')return '已经开始过，不能放回「待执行」';
  if(to==='已完成')return 'AI 做完、你通过以后才算完成';
  if(to==='待验收')return 'AI 做完会自己到「待验收」';
  return ({queue:'正在排队，轮到就会自己开始',review:to==='处理中'?'要改就点开它，再点「退回」':'AI 已经做完了',ask:'AI 在等你回答，点开就能回',plan:'先点开看计划，再开始',fail:'先点开看看哪里没做成',new:'还没开始，不用停止'} as Partial<Record<AiState,string>>)[state]??'聊天现在用不了，稍后再试';
}

const REASON:Record<string,[string,string]>={queue_expired:['排队太久','排队等得太久，没有轮到。点「继续做」再排一次。'],budget_exhausted:['超过了当时的用量','超过了当时的用量限制，中途停下了。'],configuration_changed:['选的模型停用了','选的模型已经不能用了，接着做会换成现在能用的。'],user_stop:['你停下的','你停下的，随时能接着做。'],
  controller_restart:['系统更新时断开了','系统更新时断开了，做到一半的内容还在。'],permission_changed:['权限有变化','你的权限有变化，这件事没有做下去。'],time_budget:['做得太久','一次能做的时间用完了，可以接着做。'],model_budget:['内容太多','一次能处理的内容用完了，可以接着做。'],model_failed:['AI 没有答上来','AI 没有答上来，可以接着做。'],runtime_recovery:['还没收拾好','上一次还没有收拾干净，请告诉管理员。']};
export const shortReason=(task:TaskItem)=>REASON[task.stop_reason??'']?.[0]??(task.status==='stopped'?'中途停下了':'中途断开了');
export const longReason=(reason:string|null|undefined)=>REASON[reason??'']?.[1]??'中途断开了，已经做好的内容还在。可以接着做。';

const kindOf=(path:string)=>path.split('.').pop()?.toLowerCase()??'';
export function filesText(files:string[]|null|undefined) {
  if(!files?.length)return '文字回复';
  if(files.length>1)return files.length+' 个文件';
  const kind=kindOf(files[0]);
  return ['xlsx','csv'].includes(kind)?'1 张表':kind==='pptx'?'1 份幻灯片':['png','jpg','jpeg','webp','svg'].includes(kind)?'1 张图':'1 份文档';
}
/** 卡片左下角的一句 */
export function lineOf({state,task}:AiRow):string {
  switch(state){
    case 'queue':return task.ahead?`前面还有 ${task.ahead} 件`:'马上就轮到';
    case 'run':return task.progress_label&&!['正在处理请求','正在准备执行'].includes(task.progress_label)?task.progress_label:'正在做';
    case 'ask':return task.question??'等你回答';
    case 'plan':return '看过计划再开始';
    case 'fail':case 'stop':return shortReason(task);
    case 'review':case 'done':return filesText(task.files);
    default:return '';
  }
}
const lasted=(from:string,now:number)=>{const minutes=Math.floor((now-Date.parse(from))/60000);return minutes<1?'':minutes<60?minutes+' 分钟':minutes<1440?Math.floor(minutes/60)+' 小时':Math.floor(minutes/1440)+' 天';};
/** 一分钟以内写「刚刚」 */
export const whenText=(at:string)=>lasted(at,Date.now())?momentText(at):'刚刚';
/** 右下角：没开始和做完的写日期，在做的写做了多久，要你处理的写等了多久 */
export function timeOf({state,task}:AiRow,now:number):string {
  const day=(at:string)=>momentText(at).split(' ')[0];
  if(state==='stop'&&task.moved_at&&!lasted(task.moved_at,now))return '刚刚';
  if(['new','queue','done','stop'].includes(state)||!task.moved_at)return day(state==='stop'&&task.moved_at?task.moved_at:task.created_at);
  const long=lasted(task.moved_at,now);
  return !long?'刚刚':state==='run'?long:'等了 '+long;
}

/* —— 进展 —— */
const spent=(run:TaskRun)=>{if(!run.started_at||!run.ended_at)return '';const seconds=Math.max(1,Math.round((Date.parse(run.ended_at)-Date.parse(run.started_at))/1000)),minutes=Math.floor(seconds/60),rest=seconds%60;
  return '，用了 '+(minutes?minutes+' 分'+(rest?' '+String(rest).padStart(2,'0')+' 秒':'钟'):seconds+' 秒');};
export const RESUME=['请从停下的地方继续。','接着把这件事做完。'];
export type LogLine={at:string;text:string;/** 点开看这一次写了什么 */run?:TaskRun};
/** 每次做完、没做成，和中间说过的话，新的在前 */
export function historyOf(runs:TaskRun[],messages:ConversationMessage[]):LogLine[] {
  const lines:LogLine[]=[],said=new Map(messages.map(row=>[row.id,row]));let count=0,last:'plan'|'done'|'passed'|'broken'|''='';
  for(const run of runs){
    const input=said.get(run.input_message_id),plan=input?.execution_mode==='plan';
    if(input&&last){
      const text=input.content.trim();
      lines.push({at:input.created_at,text:text===EXECUTE_PLAN?'你同意了计划':RESUME.includes(text)?'你让 AI 接着做':(last==='plan'?'你说计划要改：':last==='done'?'你退回：':last==='passed'?'你接着交代：':'你补充：')+text});
    }
    if(run.phase!=='ended'||!run.ended_at)continue;
    if(run.status==='completed'){
      if(plan){lines.push({at:run.ended_at,text:'计划写好了'+spent(run),run});last='plan';}
      else{lines.push({at:run.ended_at,text:`第 ${++count} 次做完`+spent(run),run});last=run.accepted_at?'passed':'done';if(run.accepted_at)lines.push({at:run.accepted_at,text:'你通过了'});}
    }else if(run.status==='stopped'&&run.stop_reason==='user_stop'){lines.push({at:run.ended_at,text:'你停止了',run:run.output?run:undefined});last='broken';}
    else{lines.push({at:run.ended_at,text:`第 ${++count} 次没做成`+spent(run),run:run.output?run:undefined});last='broken';}
  }
  return lines.map((line,index)=>({line,index})).sort((a,b)=>Date.parse(b.line.at)-Date.parse(a.line.at)||b.index-a.index).map(({line})=>line);
}
/** 计划只是一串编号的步骤时，拆成一条条；有别的内容就照原样显示。 */
export function planSteps(plan:string):string[]|null {
  const rows=plan.split('\n').map(row=>row.trim()).filter(Boolean).map(row=>row.match(/^\d+[.、)]\s*(.+)$/)?.[1].replaceAll('**',''));
  return rows.length&&rows.every(Boolean)?rows as string[]:null;
}
