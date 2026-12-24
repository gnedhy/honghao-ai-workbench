import type {ConversationMessage} from '../types';

/** 确认计划时发出的固定要求；也用来认出哪版计划已经执行。 */
export const EXECUTE_PLAN='确认并执行上一条已完成的计划。请按已确认的范围执行。';

/** 计划是一段 Markdown：取开头的标题，其余作为正文。没有标题时用通用名称，正文保持原样。 */
export function planParts(plan:string) {
  const text=plan.trim();
  const heading=text.match(/^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/);
  const title=heading?.[1].replaceAll('**','').replace(/`([^`]*)`/g,'$1').trim();
  return title?{title,body:text.slice(heading![0].length).trim()}:{title:'执行计划',body:text};
}

/** 回复里除计划以外的文字；计划由卡片展示，不再重复。找不到时返回 null，按普通回复显示。 */
export function besidesPlan(content:string,plan:string) {
  const text=plan.trim(),at=content.lastIndexOf(text);
  return at<0?null:[content.slice(0,at),content.slice(at+text.length)].map(part=>part.trim()).filter(Boolean).join('\n\n');
}

export type PlanMark={version:number;state:'已执行'|'已调整'|null};
/** 每版计划的版本号和去向：连续调整依次加一，执行后重新从第 1 版开始。 */
export function planMarks(messages:ConversationMessage[]) {
  const marks=new Map<string,PlanMark>();
  let version=0,last:PlanMark|null=null;
  for(const message of messages){
    if(message.role==='assistant'&&message.plan&&message.run_id){last={version:++version,state:null};marks.set(message.run_id,last);}
    else if(message.role==='user'&&last){
      if(message.content===EXECUTE_PLAN){last.state='已执行';version=0;}
      else if(message.execution_mode==='plan')last.state='已调整';
      else version=0;
      last=null;
    }
  }
  return {marks,next:version+1};
}
