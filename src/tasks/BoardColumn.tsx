// Adapted from chuspeeism/dashi-taskboard BoardColumn.tsx and TaskCard.tsx (Apache-2.0).
// Our AI execution states replace issue states; each card footer shows only the main next step,
// every other action (stop, continue, extend) lives in the task detail.
import {CalendarDays,Eye,Folder,Lock,MessageCircle,Play} from 'lucide-react';
import type {taskBoardGroups} from './taskBoardGroups';
import type {TaskDetailAction} from './TaskDetails';
import {taskTitle,taskLabel} from '../taskPresentation';
import type {TaskItem} from '../types';
import {EmptyState} from '../components/WorkbenchLayout';

const emptyGlyphs = new URL('./board-empty.svg?no-inline',import.meta.url).href;
const cardDate = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric'});
// 与所在列同名的状态不在卡片上重复；同一列里有区分意义的状态（排队中、失败、受阻等）仍显示。
const columnStatuses=new Set<TaskItem['status']>(['created','running','review','completed']);

type Props={
  group:(typeof taskBoardGroups)[number];tasks:TaskItem[];project:(id:string|null)=>string;
  ownerId:string;chatEnabled:boolean;onOpenTask:(task:TaskItem,action?:TaskDetailAction)=>void;onOpenConversation:(task:TaskItem)=>void;
};
export function BoardColumn({group:{id,label},tasks,project,...actions}:Props) {
  return <section className={`board-column status-${id}`} aria-labelledby={`column-${id}`}>
    <header className="column-header"><div className="column-heading"><h2 id={`column-${id}`}>{label}</h2><span>{tasks.length} 项</span></div></header>
    <div className="column-list fading-scrollbar" tabIndex={0} role="region" aria-label={`${label}任务列表`}>
      {tasks.map(task=><TaskCard key={task.id} task={task} projectName={project(task.project_id)} {...actions}/>)}
      {!tasks.length&&<EmptyState icon={emptyGlyphs+'#'+id} className="column-empty" title={`暂无${label}任务`}/>}
    </div>
  </section>;
}

/** 手机任务列表复用同一张卡片；列表里没有列标题，所以状态始终显示（showStatus）。 */
export function TaskCard({task,projectName,ownerId,chatEnabled,onOpenTask,onOpenConversation,showStatus=false}:Omit<Props,'group'|'tasks'|'project'>&{task:TaskItem;projectName:string;showStatus?:boolean}) {
  const readonly=task.owner_id!==ownerId;
  const action=(label:string,Icon:typeof Eye,click:()=>void,disabled=false)=><button type="button" onClick={click} disabled={disabled}><Icon size={14} strokeWidth={1.75}/>{label}</button>;
  const inspect=(label:string,Icon:typeof Eye,kind?:TaskDetailAction,disabled=false)=>action(label,Icon,()=>onOpenTask(task,kind),disabled);
  const resume=(label:string,Icon=MessageCircle)=>action(label,Icon,()=>onOpenConversation(task),!chatEnabled);
  return <article className={`task-card status-${task.plan_ready?'waiting':task.status}`}>
    <button className="task-card-open" type="button" aria-label={`查看任务：${taskTitle(task)}`} onClick={()=>onOpenTask(task)}>
      <div className="card-topline">{(showStatus||task.plan_ready||!columnStatuses.has(task.status))&&<span className={`task-status task-status--${task.status}`}>{taskLabel(task)}</span>}</div>
      <h3>{task.title??task.objective}</h3>{(task.progress_label||(task.title&&task.title!==task.objective))&&<p className="task-card-body">{task.progress_label??task.objective}</p>}<div className="task-card-meta"><span className="ui-meta-tag task-card-project" data-empty={!task.project_id||undefined} title={projectName}><Folder size={14} strokeWidth={1.75} aria-hidden="true"/><span>{projectName}</span></span>{readonly&&<span className="ui-meta-tag" title="历史只读"><Lock size={14} strokeWidth={1.75} aria-hidden="true"/><span>只读</span></span>}<span className="ui-meta-tag task-card-date"><CalendarDays size={14} strokeWidth={1.75} aria-hidden="true"/><time dateTime={task.created_at}>{cardDate.format(new Date(task.created_at))}</time></span></div>
    </button>
    <footer>
      {readonly?inspect('查看详情',Eye):
        task.status==='created'?inspect('开始任务',Play,'start',!chatEnabled):
        task.status==='running'?inspect('查看进度',Eye,'progress'):
        task.plan_ready?resume('查看并确认计划'):
        task.status==='review'?inspect('查看并验收',Eye,'result'):
        task.status==='completed'?inspect('查看结果',Eye,'result'):
        resume(task.needs_input?'补充信息':'继续处理')}

    </footer>
  </article>;
}
