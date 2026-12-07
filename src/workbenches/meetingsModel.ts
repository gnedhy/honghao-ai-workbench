import {fetchJson,workspaceJson} from "../api";

export const base = "/api/workbenches/meetings";
export const statusNames = {draft:"草稿", pending:"待承接", adjustment:"待确认调整", active:"进行中", blocked:"受阻", acceptance:"待验收", done:"已关闭"};
export const actionNames = {dispatch:"派发",accept:"确认承接",adjust:"改期",reschedule:"改期",approve:"同意调整",retain:"保留原约定",blocked:"反馈受阻",progress:"反馈进展",complete:"我做完了",reassign:"更正分工",pass:"通过验收",return:"退回补充",correct_progress:"重新打开（进行中）",correct_blocked:"重新打开（受阻）",reopen:"重新打开"};
export type Action = keyof typeof actionNames;
export type Cue = {seq:number;speaker_label:string;t_start:number|null;words:string};
export type RecordInfo = {id:string;title:string;date:string;has_audio:boolean;cue_count:number;duration:number|null};
export type Meeting = RecordInfo & {cues:Cue[]};
export type Member = {id:string;display_name:string;access_level:number};
export type Task = {id:string;meeting_id:string;title:string;owner_id:string|null;reviewer_id:string|null;owner:string|null;reviewer:string|null;due:string|null;initial_due?:string|null;mode:"direct"|"confirm";status:keyof typeof statusNames;version:number;cue_seq:number|null;proposed_due:string|null;helper_id:string|null};
export type Workspace = {meetings:RecordInfo[];members:Member[];tasks:Task[]};
export type TaskEvent = {kind:string;actor:string;at:string;payload:{reason?:string;due?:string;status?:keyof typeof statusNames}};
// Meeting deadlines are wall-clock values in the same business timezone.
export function dueHours(initial:string|null|undefined,candidate:string|null|undefined) {
  if (!initial || !candidate) return NaN;
  return (Date.parse(candidate.slice(0,19)+"Z")-Date.parse(initial.slice(0,19)+"Z"))/3600000;
}
export function save(path:string, method:string, body:unknown) {
  return fetchJson(base+path,workspaceJson(method,body));
}

export type Notice = {id:number;kind:string;title:string;body:string;task_id:string|null;briefing_id:string|null;read_at:string|null};
export type Brief = {id:string;version:number;status:string;sections:Record<string,{text:string;evidence:number}[]>};
export type Overview = Workspace & {briefing:Brief|null;briefing_revision:number;notifications:Notice[];unread:number;issued:number;closed:number;risks:string[];mine:Record<string,("accept"|"help"|"pass"|"approve"|"dispatch"|"due_soon"|"overdue")[]>;recent:string[];as_of:string};
