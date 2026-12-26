import type {DropTone} from '../components/BoardDrag';
import {CircleCheck,Pause,Play,type LucideIcon} from 'lucide-react';
import {acceptTask,fetchMessages,fetchTaskRuns,startExecution,stopExecution,submitConversation} from '../api';
import {createClientId} from '../clientId';
import type {ConversationMessage,TaskItem} from '../types';
import {taskBoardGroups} from './taskBoardGroups';
import {matchesTaskFilters} from './taskFilters';

export type TaskColumn=(typeof taskBoardGroups)[number]['id'];
export type TaskMove={kind:'start'|'resume'|'stop'|'accept';hint:string;release:string;icon:LucideIcon;tone:DropTone;failed:string};

const moves={
  start:{kind:'start',hint:'放过来开始',release:'松开就开始',icon:Play,tone:'active',failed:'没有确认开始成功'},
  resume:{kind:'resume',hint:'放回来继续',release:'松开继续处理',icon:Play,tone:'active',failed:'没有确认继续成功'},
  stop:{kind:'stop',hint:'放过来停止',release:'松开停止任务',icon:Pause,tone:'attention',failed:'没有确认停止成功'},
  accept:{kind:'accept',hint:'放过来通过',release:'松开验收通过',icon:CircleCheck,tone:'done',failed:'没有确认验收成功'},
} satisfies Record<string,TaskMove>;

export const columnOf=(task:TaskItem)=>taskBoardGroups.find(group=>matchesTaskFilters(task,group.statuses))!.id;

/** 这张卡片放到某一列会做什么；放不进去返回 null。 */
export function taskMove(task:TaskItem,to:TaskColumn,chatEnabled:boolean):TaskMove|null {
  if(task.status==='review'&&!task.plan_ready)return to==='completed'&&task.latest_run?moves.accept:null;
  if(!chatEnabled)return null;
  if(to==='running')return task.status==='created'?moves.start:task.status==='stopped'?moves.resume:null;
  return to==='attention'&&task.status==='running'?moves.stop:null;
}

/** 放不进去的原因，松手后告诉用户。 */
export function moveRefusal(task:TaskItem,to:TaskColumn,chatEnabled:boolean):string {
  const status=task.plan_ready?'plan':task.status;
  if(status==='completed')return '已经验收通过。要接着做，打开任务点「延伸任务」。';
  if(to==='pending')return '任务已经开始过，不能放回「待执行」。';
  if(to==='completed')return 'AI 做完、你验收通过后才算完成。';
  if(to==='review')return 'AI 做完后会自动移到「待验收」。';
  if(status==='review')return to==='running'?'要接着改，打开任务点「继续修改」。':'AI 已经做完，不用停止。';
  if(to==='attention')return status==='queued'?'还在排队。要取消，打开任务点「停止任务」。':status==='created'?'还没开始，不用停止。':'聊天模块当前不可用。';
  if(status==='queued')return '正在排队，轮到后会自动开始。';
  if(status==='waiting')return 'AI 在等你补充或确认，先点「补充信息」回复。';
  if(status==='plan')return '先到会话里确认计划，才会开始执行。';
  if(status==='failed'||status==='blocked')return '先打开任务看看没完成的原因，再继续处理。';
  return '聊天模块当前不可用。';
}

/** 已提交、还没有执行过的工作要求。 */
export const unstartedInput=(rows:ConversationMessage[],taskId:string)=>
  rows.find(row=>row.task_id===taskId&&row.role==='user'&&row.mode==='work'&&!row.execution_status);

/** 执行一次拖动。返回验收后的任务；其余由列表刷新得到最新状态。 */
export async function performMove(task:TaskItem,move:TaskMove,owner:string):Promise<TaskItem|void> {
  if(move.kind==='accept')return acceptTask(task,task.latest_run!,owner);
  if(move.kind==='stop'){
    const run=(await fetchTaskRuns(task.id,undefined,owner)).find(row=>row.phase!=='ended');
    if(run)await stopExecution(task.conversation_id,run.id,owner);
    return;
  }
  const rows=await fetchMessages(task.conversation_id,undefined,owner);
  // 上次说了话但没启动成功的，直接接着执行那一条，不再多发一句。
  let input=unstartedInput(rows,task.id);
  if(move.kind==='start'){
    if(!input)throw new Error('没有可开始的工作要求');
    await startExecution(task.conversation_id,input.id,owner);
    return;
  }
  const last=(await fetchTaskRuns(task.id,undefined,owner)).at(-1);
  if(!input){
    // 停在写计划阶段的，继续写计划，不能跳过确认直接执行。
    const planning=rows.find(row=>row.id===last?.input_message_id)?.execution_mode==='plan';
    input=(await submitConversation(task.conversation_id,'work','请从停下的地方继续。',createClientId(),task.id,owner,undefined,planning?'plan':undefined)).message;
  }
  const selection=last?.model&&last.effort&&last.stop_reason!=='configuration_changed'?{model:last.model,effort:last.effort}:undefined;
  await startExecution(task.conversation_id,input.id,owner,selection);
}
