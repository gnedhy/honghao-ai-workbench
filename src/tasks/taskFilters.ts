// Adapted from chuspeeism/dashi-taskboard web/src/taskFilters.ts (Apache-2.0).
// Uses our task fields; priority, labels and external links are not part of this panel.
import type {TaskItem,TaskStatus} from '../types';

export function matchesTaskSearch(task:TaskItem,search:string,context:string):boolean {
  const needle=search.trim().toLowerCase();
  if(!needle)return true;
  return [task.id,task.title,task.objective,context].join(' ').toLowerCase().includes(needle);
}

export function matchesTaskFilters(task:TaskItem,statuses:TaskStatus[]):boolean {
  // 计划写好待确认的任务要用户处理，归入「待跟进」，不算「待验收」
  if(statuses.length&&!statuses.includes(task.plan_ready?'waiting':task.status))return false;
  return true;
}

/** 侧栏「任务面板」的提醒：本人还要处理的任务。自己停止的不算，否则数字会一直挂着；颜色与看板列的圆点同一规则。 */
export function taskReminder(tasks:TaskItem[],ownerId:string) {
  const mine=tasks.filter(task=>task.owner_id===ownerId);
  const review=mine.filter(task=>task.status==='review'&&!task.plan_ready).length;
  const attention=mine.filter(task=>task.plan_ready||['waiting','failed','blocked'].includes(task.status)).length;
  const count=attention+review;
  if(!count)return null;
  return {
    count:count>99?'99+':String(count),
    tone:mine.some(task=>['failed','blocked'].includes(task.status))?'error':'warning',
    detail:[attention&&`待跟进 ${attention}`,review&&`待验收 ${review}`].filter(Boolean).join(' · '),
  };
}
export type TaskReminder=ReturnType<typeof taskReminder>;
