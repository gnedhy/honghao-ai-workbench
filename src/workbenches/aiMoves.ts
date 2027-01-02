// AI工作：真的去开始、继续、停止、通过，和说一句让它接着做。
import {acceptTask,fetchMessages,fetchTaskRuns,startExecution,stopExecution,submitConversation} from '../api';
import {createClientId} from '../clientId';
import {EXECUTE_PLAN} from '../chat/plans';
import type {ConversationMessage,TaskItem} from '../types';
import {RESUME,type AiMove} from './aiState';

/** 已经交代了、还没有做过的那一句 */
const unstarted=(rows:ConversationMessage[],task:string)=>rows.find(row=>row.task_id===task&&row.role==='user'&&row.mode==='work'&&!row.execution_status);

/** 通过以后返回新的任务；其余的由列表刷新得到 */
export async function performMove(task:TaskItem,move:AiMove,owner:string):Promise<TaskItem|void> {
  if(move==='accept')return acceptTask(task,task.latest_run!,owner);
  if(move==='stop'){
    const run=(await fetchTaskRuns(task.id,undefined,owner)).find(row=>row.phase!=='ended');
    if(run)await stopExecution(task.conversation_id,run.id,owner);
    return;
  }
  const rows=await fetchMessages(task.conversation_id,undefined,owner),input=unstarted(rows,task.id);
  // 上次说了话但没开始成的，接着做那一句，不再多说一遍
  if(input){await startExecution(task.conversation_id,input.id,owner);return;}
  if(move==='start')throw new Error('没有找到要求');
  const last=(await fetchTaskRuns(task.id,undefined,owner)).at(-1);
  // 停在写计划时的，继续写计划，不能跳过确认直接做
  await say(task,RESUME[0],rows.find(row=>row.id===last?.input_message_id)?.execution_mode==='plan'?'plan':undefined,owner,last);
}
type Last=Awaited<ReturnType<typeof fetchTaskRuns>>[number]|undefined;
async function say(task:TaskItem,text:string,mode:'plan'|undefined,owner:string,last:Last,key=createClientId()) {
  const {message}=await submitConversation(task.conversation_id,'work',text,key,task.id,owner,undefined,mode);
  await startExecution(task.conversation_id,message.id,owner,last?.model&&last.effort&&last.stop_reason!=='configuration_changed'?{model:last.model,effort:last.effort}:undefined);
}
/** 退回、改计划、补充以后接着做；execute 是同意计划 */
export async function tell(task:TaskItem,text:string,mode:'default'|'plan'|'execute',owner:string,run?:string) {
  const last=(await fetchTaskRuns(task.id,undefined,owner)).at(-1);
  // 同意计划用这一版计划的编号，重复点不会做两遍
  await say(task,mode==='execute'?EXECUTE_PLAN:text,mode==='plan'?'plan':undefined,owner,last,mode==='execute'?run:undefined);
}
