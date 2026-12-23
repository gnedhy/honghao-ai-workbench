import {CheckCircle2,Circle,CircleAlert,CirclePause,CircleX,ClipboardCheck,Folder,History,List,LoaderCircle} from 'lucide-react';
import type {TaskRun} from '../api';
import type {TaskItem,TaskStatus} from '../types';
import {EmptyState} from '../components/WorkbenchLayout';
import {taskDate,taskLabel,taskStatusLabel,taskTitle} from '../taskPresentation';

const statusIcons={created:Circle,queued:Circle,running:LoaderCircle,waiting:CirclePause,blocked:CircleAlert,failed:CircleX,stopped:CirclePause,review:ClipboardCheck,completed:CheckCircle2};
function Status({status,label,run=false}:{status:TaskStatus;label?:string;run?:boolean}) {
  const Icon=statusIcons[status];
  return <span className={`task-status task-status--${status}`}><Icon className={status==='running'?'run-activity__spinner':undefined} size={14} strokeWidth={1.75} aria-hidden="true"/>{label??(run&&status==='completed'?'运行成功':taskStatusLabel(status))}</span>;
}
function TableHead({labels}:{labels:string[]}) {
  return <><colgroup>{labels.map(label=><col key={label}/>)}</colgroup><thead><tr>{labels.map(label=><th key={label} scope="col">{label}</th>)}</tr></thead></>;
}
function EmptyRows({runs=false,children}:{runs?:boolean;children:string}) {
  const Icon=runs?History:List;
  return <EmptyState icon={Icon} title={children} className="task-rows-empty"/>;
}

export function TaskListRows({tasks,ownerId,project,conversation,selectedId,emptyText,onInspect,onOpenConversation,chatEnabled}:{
  tasks:TaskItem[];ownerId:string;project:(id:string|null)=>string;conversation:(task:TaskItem)=>string;selectedId?:string;emptyText:string|null;
  onInspect:(task:TaskItem)=>void;onOpenConversation:(task:TaskItem)=>void;chatEnabled:boolean;
}) {
  return <div className="task-table-wrap task-panel-rows fading-scrollbar" tabIndex={0} role="region" aria-label="任务列表">
    <table className="task-table task-list-table" aria-label="任务列表"><TableHead labels={['任务','状态','项目','来源会话','创建时间']}/>
      <tbody>{tasks.map(task=><tr key={task.id} className={selectedId===task.id?'is-active':undefined}>
        <td><button className="ai-task-open task-row-title" type="button" title={task.title??task.objective} aria-label={`查看任务：${taskTitle(task)}`} onClick={()=>onInspect(task)}>{taskTitle(task)}</button><small title={task.objective}>{task.owner_id!==ownerId?'历史只读':task.needs_input?'需要补充信息':task.progress_label??task.objective}</small></td>
        <td><Status status={task.status} label={taskLabel(task)}/></td><td><span className="ui-meta-tag task-row-project" data-empty={!task.project_id||undefined} title={project(task.project_id)}><Folder size={14} strokeWidth={1.75} aria-hidden="true"/><span>{project(task.project_id)}</span></span></td>
        <td><button className="ai-task-open task-row-truncate" type="button" title={conversation(task)} disabled={!chatEnabled||task.owner_id!==ownerId} onClick={()=>onOpenConversation(task)}>{conversation(task)}</button></td><td><time dateTime={task.created_at}>{taskDate(task.created_at)}</time></td>
      </tr>)}</tbody>
    </table>
    {!tasks.length&&emptyText&&<EmptyRows>{emptyText}</EmptyRows>}
  </div>;
}

export function TaskRunRows({runs,selectedId,emptyText,onInspect}:{runs:TaskRun[];selectedId?:string|null;emptyText:string|null;onInspect:(runId:string)=>void}) {
  return <div className="task-table-wrap task-panel-rows fading-scrollbar" tabIndex={0} role="region" aria-label="运行记录列表">
    <table className="task-table task-run-table" aria-label="运行记录"><TableHead labels={['运行','运行状态','开始时间','结束时间','人工验收']}/>
      <tbody>{[...runs].reverse().map((row,index)=><tr key={row.id} className={selectedId===row.id?'is-active':undefined}>
        <td><button id={row.id} className="ai-run-row" type="button" aria-label={`查看第 ${runs.length-index} 次运行`} onClick={()=>onInspect(row.id)}><History size={18} strokeWidth={1.75} aria-hidden="true"/><span>第 {runs.length-index} 次运行</span></button></td>
        <td><Status status={row.status} run/></td><td><time dateTime={row.started_at??undefined}>{taskDate(row.started_at)}</time></td><td>{row.ended_at?<time dateTime={row.ended_at}>{taskDate(row.ended_at)}</time>:<span className="task-row-muted">—</span>}</td>
        <td><span className={row.accepted_at?'task-run-accepted':'task-row-muted'} title={row.accepted_at?`验收时间：${taskDate(row.accepted_at)}`:undefined}>{row.accepted_at?'已验收':row.status==='completed'?'未验收':'—'}</span></td>
      </tr>)}</tbody>
    </table>
    {!runs.length&&emptyText&&<EmptyRows runs>{emptyText}</EmptyRows>}
  </div>;
}
