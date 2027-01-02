import type { TaskItem } from "./types";

export function taskTitle(task: TaskItem) {
  return task.title ?? (task.objective.length>28?task.objective.slice(0,28)+'…':task.objective);
}

export function taskStatusLabel(status: TaskItem["status"]) {
  return ({ created: "待执行", queued:"排队中", running: "执行中", waiting: "等待补充／确认", review:"待验收", completed: "已完成", stopped: "已停止", failed: "失败", blocked: "执行受阻" })[status];
}

/** 任务当前状态；计划写好但还没执行时不算「待验收」。运行记录用 taskStatusLabel。 */
export const taskLabel=(task:TaskItem)=>task.plan_ready?'计划待确认':taskStatusLabel(task.status);

/** 停下的原因：一句短的，一句长的 */
const REASON:Record<string,[string,string]>={queue_expired:['排队太久','排队等得太久，没有轮到。点「继续做」再排一次。'],budget_exhausted:['超过了当时的用量','超过了当时的用量限制，中途停下了。'],configuration_changed:['选的模型停用了','选的模型已经不能用了，接着做会换成现在能用的。'],user_stop:['你停下的','你停下的，随时能接着做。'],
  controller_restart:['系统更新时断开了','系统更新时断开了，做到一半的内容还在。'],permission_changed:['权限有变化','你的权限有变化，这件事没有做下去。'],time_budget:['做得太久','一次能做的时间用完了，可以接着做。'],model_budget:['内容太多','一次能处理的内容用完了，可以接着做。'],model_failed:['AI 没有答上来','AI 没有答上来，可以接着做。'],runtime_recovery:['还没收拾好','上一次还没有收拾干净，请告诉管理员。']};
export const shortReason=(task:TaskItem)=>REASON[task.stop_reason??'']?.[0]??(task.status==='stopped'?'中途停下了':'中途断开了');
export const longReason=(reason:string|null|undefined)=>REASON[reason??'']?.[1]??'中途断开了，已经做好的内容还在。可以接着做。';
