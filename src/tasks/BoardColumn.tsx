// Adapted from chuspeeism/dashi-taskboard BoardColumn.tsx and TaskCard.tsx (Apache-2.0).
// Our AI execution states replace issue states; each card footer shows only the main next step,
// every other action (stop, continue, extend) lives in the task detail.
import type {DragEvent} from 'react';
import {CalendarDays,CircleCheck,Eye,Lock,MessageCircle,Play} from 'lucide-react';
import {DragSlot,DropHint,dropColumnClass} from '../components/BoardDrag';
import type {taskBoardGroups} from './taskBoardGroups';
import type {TaskDetailAction} from './TaskDetails';
import type {TaskMove} from './taskMoves';
import {taskTitle,taskLabel} from '../taskPresentation';
import type {TaskItem} from '../types';
import {EmptyState} from '../components/WorkbenchLayout';

const emptyGlyphs = new URL('./board-empty.svg?no-inline',import.meta.url).href;
const cardDate = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit'});
// 与所在列同名的状态不在卡片上重复；同一列里有区分意义的状态（排队中、失败、受阻等）仍显示。
const columnStatuses=new Set<TaskItem['status']>(['created','running','review','completed']);
const busyLabels:Record<TaskMove['kind'],string>={start:'正在开始',resume:'正在继续',stop:'正在停止',accept:'正在验收'};

export type TaskCardActions={ownerId:string;chatEnabled:boolean;onOpenTask:(task:TaskItem,action?:TaskDetailAction)=>void;onOpenConversation:(task:TaskItem)=>void};
export type ColumnDrop={
  /** 手里的卡片放进来会做什么；null 表示放不进来或没在拖。 */
  move:TaskMove|null;over:boolean;closed:boolean;height:number;heldId?:string;
  busy:(task:TaskItem)=>TaskMove['kind']|undefined;
  onLift:(event:DragEvent<HTMLElement>,task:TaskItem)=>void;onEnd:()=>void;
  onOver:(event:DragEvent<HTMLElement>)=>void;onLeave:(event:DragEvent<HTMLElement>)=>void;onDrop:(event:DragEvent<HTMLElement>)=>void;
};
const idle:ColumnDrop={move:null,over:false,closed:false,height:0,busy:()=>undefined,onLift:event=>event.preventDefault(),onEnd:()=>{},onOver:()=>{},onLeave:()=>{},onDrop:()=>{}};
export function BoardColumn({group:{id,label},tasks,project,drop=idle,...actions}:TaskCardActions&{group:(typeof taskBoardGroups)[number];tasks:TaskItem[];project:(id:string|null)=>string;drop?:ColumnDrop}) {
  const {move,over}=drop;
  return <section className={`board-column status-${id}${dropColumnClass(move?over?'target':'open':drop.closed?'closed':null)}`} aria-labelledby={`column-${id}`} onDragEnter={drop.onOver} onDragOver={drop.onOver} onDragLeave={drop.onLeave} onDrop={drop.onDrop}>
    <header className="column-header">{id==='completed'&&<CircleCheck size={16} strokeWidth={1.75} aria-hidden="true"/>}<h2 id={`column-${id}`}>{label}</h2><span>{tasks.length}</span></header>
    {move&&<DropHint icon={move.icon} hint={move.hint} active={over} height={drop.height}/>}
    <div className="column-list fading-scrollbar" tabIndex={0} role="region" aria-label={`${label}任务列表`}>
      {tasks.map(task=><DragSlot key={task.id} active={drop.heldId===task.id}><TaskCard task={task} projectName={project(task.project_id)} busy={drop.busy(task)} onLift={drop.onLift} onDragEnd={drop.onEnd} {...actions}/></DragSlot>)}
      {!tasks.length&&!move&&<EmptyState icon={emptyGlyphs+'#'+id} className="column-empty" title={`暂无${label}任务`}/>}
    </div>
  </section>;
}

/** 手机任务列表复用同一张卡片；列表里没有列标题，所以状态始终显示（showStatus）。 */
export function TaskCard({task,projectName,ownerId,chatEnabled,onOpenTask,onOpenConversation,showStatus=false,busy,onLift,onDragEnd}:TaskCardActions&{task:TaskItem;projectName:string;showStatus?:boolean;busy?:TaskMove['kind'];onLift?:ColumnDrop['onLift'];onDragEnd?:()=>void}) {
  const readonly=task.owner_id!==ownerId;
  const action=(label:string,Icon:typeof Eye,click:()=>void,disabled=false)=><button type="button" onClick={click} disabled={disabled||Boolean(busy)}><Icon size={14} strokeWidth={1.75}/>{label}</button>;
  const inspect=(label:string,Icon:typeof Eye,kind?:TaskDetailAction,disabled=false)=>action(label,Icon,()=>onOpenTask(task,kind),disabled);
  const resume=(label:string,Icon=MessageCircle)=>action(label,Icon,()=>onOpenConversation(task),!chatEnabled);
  const badge=busy&&task.status!=='queued'?busyLabels[busy]:showStatus||task.plan_ready||!columnStatuses.has(task.status)?taskLabel(task):null;
  return <article className={`task-card status-${task.plan_ready?'waiting':task.status}`} draggable={Boolean(onLift)&&!readonly&&!busy} onDragStart={event=>onLift?.(event,task)} onDragEnd={onDragEnd}>
    <button className="task-card-open" type="button" aria-label={`查看任务：${taskTitle(task)}`} onClick={()=>onOpenTask(task)}>
      <span className="card-topline">{task.project_id&&<span className="ui-meta-tag" title={projectName}><span>{projectName}</span></span>}{readonly&&<span className="ui-meta-tag" title="历史只读"><Lock size={14} strokeWidth={1.75} aria-hidden="true"/><span>只读</span></span>}{badge&&<span className={`task-status task-status--${busy?'running':task.status}`} title={badge}><span>{badge}</span></span>}</span>
      <h3>{task.title??task.objective}</h3>{task.progress_label&&<p className="task-card-body">{task.progress_label}</p>}
    </button>
    <footer>
      <span className="task-card-date"><CalendarDays size={14} strokeWidth={1.75} aria-hidden="true"/><time dateTime={task.created_at}>{cardDate.format(new Date(task.created_at))}</time></span>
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
