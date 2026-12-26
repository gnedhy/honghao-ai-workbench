import {SearchField} from "../components/SearchField";
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {FilterX,ListTodo,RotateCw} from 'lucide-react';
import {ViewButtons} from '../components/FileIcons';
import {SegmentedControl} from '../components/SegmentedControl';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {EmptyState,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {useFadingScrollbars} from '../components/Interaction';
import {HeaderCreate,TopBar,type ScreenChromeProps} from '../components/TopBar';
import {useTaskRuns} from '../chat/useTaskRuns';
import {taskTitle} from '../taskPresentation';
import {taskBoardGroups as groups} from '../tasks/taskBoardGroups';
import {TaskCard} from '../tasks/BoardColumn';
import {TaskBoard} from '../tasks/TaskBoard';
import {TaskDetails,type TaskDetailAction} from '../tasks/TaskDetails';
import {TaskListRows,TaskRunRows} from '../tasks/TaskPanelRows';
import {matchesTaskFilters,matchesTaskSearch} from '../tasks/taskFilters';
import type {Conversation,Project,TaskItem,TaskStatus} from '../types';

const statusOptions=[{value:'all',label:'全部状态'},...groups.map(({id,label})=>({value:id,label}))];

// 手机宽度（与全站 767px 断点一致）：看板换成按时间排的列表，顶部用状态页签筛选。
const mobileWidth=()=>matchMedia('(max-width:767px)');
// 手机状态页签顺序：先看需要我处理的。
const mobileTabs=['review','running','attention','pending','completed'].map(id=>groups.find(group=>group.id===id)!);
function watchWidth(notify:()=>void) {
  const media=mobileWidth();
  media.addEventListener('change',notify);
  return ()=>media.removeEventListener('change',notify);
}

export function TaskBoardScreen({ownerId,tasks,projects,conversations,dataState,selectedTask,detailContainer,runId,onRunChange,onSelectedTaskChange,onTaskInspect,onTaskOpen,onTaskSaved,onNewTask,chatEnabled,onDataRetry,onAccessLost,...chrome}:ScreenChromeProps & {
  ownerId:string;tasks:TaskItem[];projects:Project[];conversations:Conversation[];dataState:'loading'|'ready'|'error';selectedTask:TaskItem|null;
  detailContainer:HTMLDivElement|null;runId:string|null;onRunChange:(id:string)=>void;
  onSelectedTaskChange:(task:TaskItem)=>void;onTaskInspect:(task:TaskItem,runId?:string)=>Promise<boolean>;onTaskOpen:(task:TaskItem)=>void;onNewTask:(projectId:string|null)=>void;chatEnabled:boolean;onDataRetry:()=>void;onAccessLost:(error:unknown)=>void;
  onTaskSaved:(task:TaskItem)=>void;
}) {
  const scrolling=useRef<HTMLElement>(null);useFadingScrollbars(scrolling);
  const [tab,setTab]=useState<'任务'|'运行记录'>('任务');
  const [list,setList]=useState(false);
  const mobile=useSyncExternalStore(watchWidth,()=>mobileWidth().matches);
  const [query,setQuery]=useState('');const [projectFilter,setProjectFilter]=useState('all');const [statusFilter,setStatusFilter]=useState('all');
  const [detailAction,setDetailAction]=useState<{taskId:string;kind:TaskDetailAction}|null>(null);
  const inspect=async(task:TaskItem,kind?:TaskDetailAction,runId?:string)=>{
    if(await onTaskInspect(task,runId))setDetailAction(kind?{taskId:task.id,kind}:null);
  };
  const selected=selectedTask;
  // 拖动改了正打开的任务后，详情重新读取一次。
  const [moved,setMoved]=useState(0);
  const projectNames=Object.fromEntries(projects.map(row=>[row.id,row.title]));
  const project=(id:string|null)=>id?projectNames[id]??'项目暂不可读':'未关联项目';
  const conversation=(task:TaskItem)=>conversations.find(row=>row.id===task.conversation_id)?.title??'会话暂不可读';
  const reload=useRef(onDataRetry);reload.current=onDataRetry;
  const active=tasks.some(task=>['queued','running','waiting'].includes(task.status));
  useEffect(()=>{if(!active)return;const timer=setInterval(()=>reload.current(),1500);return()=>clearInterval(timer);},[active]);
  const isHistory=tab==='运行记录';
  const history=useTaskRuns(isHistory||chrome.contextOpen?selected?.id:undefined,onAccessLost,ownerId);
  const runs=history.rows.filter(row=>row.task_id===selected?.id);
  const selectedStatuses=groups.find(group=>group.id===statusFilter)?.statuses??[];
  const scoped=tasks.filter(task=>
    matchesTaskSearch(task,query,project(task.project_id)+' '+conversation(task))&&
    (projectFilter==='all'||(projectFilter==='none'?task.project_id===null:task.project_id===projectFilter))
  ).reverse();
  const visible=scoped.filter(task=>matchesTaskFilters(task,selectedStatuses));
  const count=Number(projectFilter!=='all')+Number(statusFilter!=='all');
  const historyTask=tasks.find(task=>task.id===selected?.id);
  const clear=()=>{setQuery('');setProjectFilter('all');setStatusFilter('all');};
  const filtering=Boolean(query.trim()||count);
  const showTasks=!isHistory&&(dataState==='ready'||visible.length>0);
  const refresh=<button className="icon-button" type="button" aria-label="刷新任务面板" onClick={()=>{onDataRetry();if(isHistory&&historyTask)history.reload()}}><RotateCw size={16} strokeWidth={1.75}/></button>;
  return <main ref={scrolling} className="app-main task-panel-screen fading-scrollbar"><TopBar {...chrome} title="任务面板" subtitle={`${!isHistory&&filtering?`${visible.length} / `:''}${tasks.length} 个任务`} tabs={<div className="module-tabs"><SegmentedControl value={tab} options={['任务','运行记录'] as const} onChange={setTab} label="任务面板视图"/></div>} action={<HeaderCreate label="创建任务" disabled={!chatEnabled} title={!chatEnabled?'聊天模块当前不可用':undefined} onClick={()=>onNewTask(projectFilter==='all'||projectFilter==='none'?null:projectFilter)}/>}/>
    <section className="task-board task-panel">
      {!isHistory&&mobile&&<>
        <div className="task-panel-toolbar">
          <SearchField label="搜索任务" placeholder="搜索任务、项目或会话" value={query} onValue={setQuery}/>
          <WorkbenchOptionMenu label="筛选任务项目" value={projectFilter} className="task-panel-menu" options={[{value:'all',label:'全部项目'},{value:'none',label:'未关联项目'},...projects.map(row=>({value:row.id,label:row.title}))]} onSelect={setProjectFilter}/>
          {refresh}
        </div>
        <div className="task-status-tabs" role="group" aria-label="按状态筛选">
          {[{id:'all',label:'全部',statuses:[] as TaskStatus[]},...mobileTabs].map(group=><button key={group.id} type="button" aria-pressed={statusFilter===group.id} onClick={()=>setStatusFilter(group.id)}>{group.label}<span>{group.id==='all'?scoped.length:scoped.filter(task=>matchesTaskFilters(task,group.statuses)).length}</span></button>)}
        </div>
      </>}
      {!isHistory&&!mobile&&<div className="task-panel-toolbar">
          <SearchField className="search-field--short" label="搜索任务" placeholder="搜索任务、项目或会话" value={query} onValue={setQuery}/>
          <button type="button" className="secondary-button task-filter-toggle" popoverTarget="task-filters">筛选{count>0&&` · ${count}`}</button>
          <div id="task-filters" className="task-panel-filters" popover={mobile?'auto':undefined}>
          <WorkbenchOptionMenu label="筛选任务项目" value={projectFilter} className="task-panel-menu" options={[{value:'all',label:'全部项目'},{value:'none',label:'未关联项目'},...projects.map(row=>({value:row.id,label:row.title}))]} onSelect={setProjectFilter}/>
          <WorkbenchOptionMenu label="筛选任务状态" value={statusFilter} className="task-panel-menu" options={statusOptions} onSelect={setStatusFilter}/>
          <button className="icon-button" type="button" aria-label="清除筛选" data-tooltip="清除筛选" disabled={!filtering} onClick={clear}><FilterX size={16} strokeWidth={1.75}/></button>
          </div>
          <ViewButtons list={list} onChange={setList} labels={['状态分组','列表']}/>
          {refresh}
      </div>}
      {dataState==='loading'&&!tasks.length&&<WorkbenchLoading local skeleton="list" title="正在读取任务…"/>}
      {dataState==='error'&&<PageState error onRetry={onDataRetry}>任务刷新失败，已确认记录保留。</PageState>}
      {showTasks&&mobile&&<div className="task-mobile-list" role="region" aria-label="任务列表">
        {visible.map(task=><TaskCard key={task.id} task={task} projectName={project(task.project_id)} ownerId={ownerId} chatEnabled={chatEnabled} onOpenTask={inspect} onOpenConversation={onTaskOpen} showStatus/>)}
        {!visible.length&&dataState==='ready'&&<EmptyState inline icon={ListTodo} title={filtering||statusFilter!=='all'?'没有符合条件的任务':'暂无任务'}/>}
      </div>}
      {showTasks&&!mobile&&!list&&<TaskBoard tasks={visible} project={project} ownerId={ownerId} chatEnabled={chatEnabled} onOpenTask={inspect} onOpenConversation={onTaskOpen} onTaskSaved={onTaskSaved} onDataRetry={onDataRetry} onAccessLost={onAccessLost} onMoved={task=>{if(task.id===selected?.id){history.reload();setMoved(value=>value+1);}}}/>}
      {showTasks&&!mobile&&list&&<TaskListRows tasks={visible} ownerId={ownerId} project={project} conversation={conversation} selectedId={chrome.contextOpen?selected?.id:undefined} emptyText={dataState==='ready'?(filtering?'没有匹配任务，请调整筛选。':'暂无任务'):null} onInspect={inspect} onOpenConversation={onTaskOpen} chatEnabled={chatEnabled}/>}
      {isHistory&&<>
        <div className="task-panel-history-choice" aria-busy={history.state==='loading'}>{tasks.length>0&&<><span>查看任务</span><WorkbenchOptionMenu label="选择运行记录任务" side="right" className="task-panel-menu task-panel-task-choice" value={historyTask?.id??''} display={historyTask?undefined:'选择任务'} options={[...tasks].reverse().map(task=>({value:task.id,label:taskTitle(task)}))} onSelect={id=>onSelectedTaskChange(tasks.find(task=>task.id===id)!)}/>{historyTask&&<small role="status">{history.state==='loading'?'正在读取…':`${runs.length} 次运行`}</small>}</>}{refresh}</div>
        {historyTask&&history.state==='error'&&<PageState error onRetry={history.reload}>运行记录读取失败，已确认记录保留。</PageState>}
        {historyTask&&history.state==='loading'&&!runs.length&&<WorkbenchLoading local title="正在读取运行记录…"/>}
        {(historyTask||dataState==='ready')&&<TaskRunRows runs={historyTask?runs:[]} selectedId={chrome.contextOpen?runId:undefined} emptyText={historyTask?(history.state==='ready'?'这项任务尚未运行。':null):tasks.length?'选择任务查看运行记录':'暂无运行记录'} onInspect={id=>historyTask&&void inspect(historyTask,undefined,id)}/>}
      </>}
    </section>
    {chrome.contextOpen&&detailContainer&&selected&&createPortal(<TaskDetails key={selected.id+'/'+moved} task={selected} ownerId={ownerId} projectTitle={project(selected.project_id)} conversationTitle={conversation(selected)}
      history={history} action={detailAction?.taskId===selected.id?detailAction:null} onActionHandled={()=>setDetailAction(current=>current?.taskId===selected.id?{...current,kind:'progress'}:current)} chatEnabled={chatEnabled} runId={runId} onRunChange={onRunChange} onTaskOpen={onTaskOpen} onTaskSaved={onTaskSaved} onDataRetry={onDataRetry} onAccessLost={onAccessLost}/>,detailContainer)}
  </main>;
}
