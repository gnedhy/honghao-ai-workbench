import {useEffect,useState,type ReactNode} from 'react';
import {fetchJson,workspaceHeaders,type ConversationExecution} from '../api';
import {ClipboardList,Database,FolderKanban,Gauge,History,Plus,Server,Unlink} from 'lucide-react';
import {ProjectMark} from '../components/ProjectMark';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {ProjectInstructionsEntry} from '../personalization/Personalization';
import {formatDateTime} from '../formatDateTime';
import {taskStatusLabel} from '../taskPresentation';
import type {ConversationMessage,Project,TaskItem} from '../types';
import type {Evidence} from './AnswerEvidence';
import type {AnswerSourceCache} from './useAnswerSourceCache';
import {states} from './McpStatus';
import './WorkInspector.css';

type Scope=Evidence['sources'][number]['scope'];
type Tab='会话状态'|'项目详情';
export type WorkInspectorControls={
  tab:Tab;target:HTMLElement|null;select:(tab:Tab)=>void;scopes:Scope[];
  onTask:(task:TaskItem)=>void;onCreate:()=>void;
};
const sourceNames:Record<Scope,string>={procurement:'采购台账',research:'研发工作台',sales:'销售工作台',crm:'CRM',mes:'MES',management:'总经办',airesults:'AI成果共享'};
function Card({title,icon,meta,children}:{title:string;icon?:ReactNode;meta?:ReactNode;children?:ReactNode}){
  return <section className="inspector-card">
    <header className="inspector-card__head">{icon}<h2>{title}</h2>{meta!=null&&meta!==false&&<span className="inspector-card__meta">{meta}</span>}</header>
    {children&&<div className="inspector-card__body">{children}</div>}
  </section>;
}
function Row({label,children}:{label:string;children:ReactNode}){
  return <div className="inspector-row"><span>{label}</span><div>{children}</div></div>;
}
function TaskState({task}:{task:TaskItem}){
  return <span className={'task-status task-status--'+task.status}>{taskStatusLabel(task.status)}</span>;
}

function Sources({cache,ids,scopes,messageState}:{cache:AnswerSourceCache;ids:string;scopes:Scope[];messageState:string}){
  const available=messageState==='ready'&&scopes.length>0;
  const [result,setResult]=useState<{cache:AnswerSourceCache;ids:string;scopes:Set<Scope>;failed:boolean}|null>(null);
  useEffect(()=>{
    if(!ids||!available)return;
    const controller=new AbortController();
    void cache.summarize(JSON.parse(ids),controller.signal).then(summary=>{
      if(!controller.signal.aborted)setResult({cache,ids,...summary});
    });
    return ()=>controller.abort();
  },[ids,cache,available]);
  const current=available&&result?.ids===ids&&result.cache===cache?result:null;
  const pending=messageState==='error'||current?.failed?'暂时无法读取':messageState!=='ready'||ids&&!current?'正在读取…':null;
  const used=pending?[]:scopes.filter(scope=>current?.scopes.has(scope));
  const rest=scopes.filter(scope=>!used.includes(scope));
  const meta=!scopes.length?'暂无可用':pending??(used.length?`已引用 ${used.length} 个`:'尚未引用');
  return <Card title="会话数据源" icon={<Database size={16}/>} meta={meta}>{scopes.length>0&&<>
    {used.map(scope=><Row key={scope} label={sourceNames[scope]}><span className="inspector-referenced">已引用</span></Row>)}
    {rest.length>0&&<div className="inspector-sources">{used.length>0&&<span>其余可用</span>}<ul>{rest.map(scope=><li key={scope}>{sourceNames[scope]}</li>)}</ul></div>}
  </>}</Card>;
}
type Connection={name:string;state:keyof typeof states;checked_at:string};
const connectionTone:Record<Connection['state'],'ok'|'error'|'idle'>={connected:'ok',degraded:'error',unavailable:'error',unconfigured:'idle'};
function checkedLabel(value:string){
  const date=new Date(value),now=new Date();
  const time=date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
  return date.toDateString()===now.toDateString()?time:`${date.getMonth()+1}月${date.getDate()}日 ${time}`;
}
export type ConnectionState={rows:Connection[]|null;failed:boolean};
export function useConnections(owner:string,enabled:boolean,refresh:unknown):ConnectionState{
  const [state,setState]=useState<ConnectionState&{owner:string}>({owner,rows:null,failed:false});
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    fetchJson<Connection[]>('/api/mcp-connections?status=true',{signal:controller.signal,headers:workspaceHeaders(owner)})
      .then(data=>{if(!controller.signal.aborted)setState({owner,rows:data,failed:false});})
      .catch(()=>{if(!controller.signal.aborted)setState(current=>({owner,rows:current.owner===owner?current.rows:null,failed:true}));});
    return ()=>controller.abort();
  },[owner,enabled,refresh]);
  return state.owner===owner?state:{rows:null,failed:false};
}
export function connectionAlert({rows}:ConnectionState){
  const broken=rows?.filter(row=>connectionTone[row.state]==='error').map(row=>row.name)??[];
  return broken.length?broken.join('、')+' 连接异常':null;
}
function Connections({rows,failed}:ConnectionState){
  const earliest=rows?.length?rows.reduce((first,row)=>Date.parse(row.checked_at)<Date.parse(first.checked_at)?row:first).checked_at:null;
  const meta=earliest?<time dateTime={earliest} title={'检测于 '+formatDateTime(earliest)}>{checkedLabel(earliest)} 检测</time>:failed?'暂时无法检测':rows?'暂无可用连接':'正在检测…';
  return <Card title="连接检测" icon={<Server size={16}/>} meta={meta}>{rows?.length?rows.map(row=><Row key={row.name} label={row.name}>
    <span className="inspector-state" data-tone={connectionTone[row.state]} title={'检测于 '+formatDateTime(row.checked_at)}>{states[row.state]}</span>
  </Row>):null}</Card>;
}
type LastRun={id:string;instructions:'project'|'personal'|null;tokens:number|null;unsettled:boolean}|null;
// 最近一轮使用的指令来源与 Token 回执，来自服务端会话状态快照。
function LastRunCard({conversation,owner,revision}:{conversation:string;owner:string;revision?:string}){
  const [run,setRun]=useState<LastRun|undefined>();
  const [error,setError]=useState(false);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    const refresh=()=>setReload(value=>value+1);
    setError(false);
    fetchJson<{last_run:LastRun}>(`/api/conversations/${encodeURIComponent(conversation)}/status`,{signal:controller.signal,headers:workspaceHeaders(owner)})
      .then(value=>{if(!controller.signal.aborted)setRun(value.last_run)})
      .catch(()=>{if(!controller.signal.aborted)setError(true)});
    window.addEventListener('focus',refresh);
    return ()=>{controller.abort();window.removeEventListener('focus',refresh)};
  },[conversation,owner,revision,reload]);
  const meta=error?<button type="button" className="source-link" onClick={()=>setReload(value=>value+1)}>重新读取</button>:run===undefined?'读取中':run===null?'尚无运行':undefined;
  return <Card title="最近一轮" icon={<History size={16}/>} meta={meta}>{!error&&run&&<>
    <Row label="使用指令">{run.instructions==='project'?'项目指令':run.instructions==='personal'?'个人指令':'无已记录的指令'}</Row>
    <Row label="用量">{run.tokens===null?(run.unsettled?'待核算':'暂无回执'):`${Number(run.tokens).toLocaleString('zh-CN')} Token${run.unsettled?' · 部分待核算':''}`}</Row></>}</Card>;
}
export function SessionStatus({mode,sourceCache,messages,messageState,scopes,connections,task,projectControl,taskProject,context,percent,conversation,owner}:{
  mode:'工作'|'聊天';sourceCache:AnswerSourceCache;messages:ConversationMessage[];messageState:string;scopes:Scope[];connections:ConnectionState|null;task:TaskItem|null;
  projectControl:ReactNode;taskProject?:string;context:ConversationExecution['context_usage'];percent:number;conversation?:string|null;owner:string;
}){
  const answers=messages.filter(row=>row.role==='assistant'&&row.business_evidence).map(row=>row.id);
  return <>
    <Card title="项目关联" icon={<FolderKanban size={16}/>}>{projectControl}</Card>
    {mode==='工作'&&<Card title="当前任务" icon={<ClipboardList size={16}/>} meta={task?<TaskState task={task}/>:'暂无任务'}>{task&&<>
      <p className="inspector-goal">{task.objective}</p>
      <Row label="任务归属">{taskProject??'未关联项目'}</Row><Row label="最近运行">{task.latest_run?<span className="inspector-run">已有运行记录</span>:'尚未运行'}</Row></>}</Card>}
    <Sources cache={sourceCache} ids={answers.length?JSON.stringify(answers):''} messageState={messageState} scopes={scopes}/>
    {connections&&<Connections {...connections}/>}
    <Card title="上下文用量" icon={<Gauge size={16}/>} meta={context&&context.window_tokens>0?<span className="inspector-usage">{percent}%</span>:'尚无运行'}>{context&&context.window_tokens>0&&<>
      <progress max={100} value={percent} aria-label="上下文用量"/>
      <p className="inspector-usage-detail">{context.used_tokens.toLocaleString('zh-CN')} / {context.window_tokens.toLocaleString('zh-CN')} Token</p></>}</Card>

    {conversation&&<LastRunCard key={owner+':'+conversation} conversation={conversation} owner={owner} revision={messages.at(-1)?.id}/>}
  </>;
}
const UNLINK='__unlink',CREATE='__create';
export function ProjectControl({mode,owner,projects,projectId,locked,onProject,onCreate}:{mode:'工作'|'聊天';owner:string;projects:Project[];projectId:string|null;locked:boolean;onProject:(id:string|null)=>void;onCreate:()=>void}){
  const project=projects.find(row=>row.id===projectId);
  const choices=projects.filter(row=>row.owner_id===owner&&!row.removed&&row.id!==projectId)
    .map(row=>({value:row.id,label:row.title,icon:<ProjectMark icon={row.icon} color={row.color}/>}));
  const options=[...choices,{value:CREATE,label:'新建项目',icon:<Plus size={14}/>},...(projectId?[{value:UNLINK,label:'取消关联',icon:<Unlink size={14}/>}]:[])];
  const header=choices.length?<p className="inspector-menu-note">{projectId?'移到其他项目':'选择项目'}</p>:undefined;
  const action=!projectId&&!choices.length
    ?<button type="button" className="inspector-link" disabled={locked} onClick={onCreate}>新建项目</button>
    :<WorkbenchOptionMenu className="inspector-link-menu" label={projectId?'更换关联项目':'关联项目'} value="" header={header}
      display={projectId?'更换':'关联'} options={options} disabled={locked}
      onSelect={value=>value===CREATE?onCreate():onProject(value===UNLINK?null:value)}/>;
  return <>
    <div className="inspector-association">
      {projectId?<><ProjectMark icon={project?.icon} color={project?.color}/><span className="inspector-association__title">{project?.title??'项目暂不可用'}</span></>
        :<span className="inspector-association__empty">未关联项目</span>}
      {action}
    </div>
    {projectId&&mode==='聊天'&&<p className="inspector-association__hint">聊天模式不使用项目指令</p>}
  </>;
}
export function ProjectDetails({owner,projects,projectId,tasks,tasksReady,locked,onProject,onCreate,onTask}:{
  owner:string;projects:Project[];projectId:string|null;tasks:TaskItem[];tasksReady:boolean;locked:boolean;
  onProject:(id:string|null)=>void;onCreate:()=>void;onTask:(task:TaskItem)=>void;
}){
  const project=projects.find(row=>row.id===projectId);
  if(!project)return <Card title={projectId?'项目暂不可用':'项目关联'} icon={<FolderKanban size={16}/>}>{!projectId&&<ProjectControl mode="工作" owner={owner} projects={projects} projectId={null} locked={locked} onProject={onProject} onCreate={onCreate}/>}</Card>;
  const personal=project.owner_id===owner&&!project.removed;
  const related=tasks.filter(row=>row.project_id===projectId);
  return <><section className="inspector-card inspector-project"><ProjectMark icon={project.icon} color={project.color} size={20}/>
    <div><h2>{project.title}</h2><p>{personal?'个人项目 · 仅你可访问':'历史项目 · 只读'}</p></div></section>
    {personal&&<ProjectInstructionsEntry key={project.id} projectId={project.id} ownerId={owner}/>}
    <Card title="项目任务" icon={<ClipboardList size={16}/>} meta={!tasksReady?'暂不可用':related.length?`${related.length} 个`:'暂无任务'}>{tasksReady&&related.length>0?related.map(task=>
      <button type="button" className="inspector-task" key={task.id} title={task.title&&task.title!==task.objective?task.title+'\n'+task.objective:task.objective} onClick={()=>onTask(task)}><span>{task.title??task.objective}</span><TaskState task={task}/></button>):null}</Card>
  </>;
}
