import {useEffect,useState,type ReactNode} from 'react';
import {CheckCircle2} from 'lucide-react';
import {fetchJson,workspaceHeaders,type ConversationExecution} from '../api';
import {ProjectMark} from '../components/ProjectMark';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {ProjectInstructionsEntry} from '../personalization/Personalization';
import {formatDateTime} from '../formatDateTime';
import {taskStatusLabel} from '../taskPresentation';
import type {ConversationMessage,Project,TaskItem} from '../types';
import type {Evidence} from './AnswerEvidence';
import {Status,states} from './McpStatus';
import './WorkInspector.css';

type Scope=Evidence['sources'][number]['scope'];
type Tab='会话状态'|'项目详情';
export type WorkInspectorControls={
  tab:Tab;target:HTMLElement|null;select:(tab:Tab)=>void;scopes:Scope[];
  onTask:(task:TaskItem)=>void;onCreate:()=>void;
};
const sourceNames:Record<Scope,string>={procurement:'采购台账',research:'研发工作台',sales:'销售工作台',crm:'CRM',mes:'MES',management:'总经办'};
function Card({title,children}:{title:string;children:ReactNode}){
  return <section className="inspector-card"><h2>{title}</h2>{children}</section>;
}
function Row({label,children}:{label:string;children:ReactNode}){
  return <div className="inspector-row"><span>{label}</span><div>{children}</div></div>;
}
function TaskState({task}:{task:TaskItem}){
  return <span className={'task-status task-status--'+task.status}>{taskStatusLabel(task.status)}</span>;
}

function Sources({owner,ids,scopes,messageState}:{owner:string;ids:string;scopes:Scope[];messageState:string}){
  const [result,setResult]=useState<{ids:string;scopes:Set<Scope>;failed:boolean}|null>(null);
  useEffect(()=>{
    if(!ids)return;
    const controller=new AbortController();
    async function read(){
      const scopes=new Set<Scope>();
      let failed=false;
      const answers:string[]=JSON.parse(ids);
      for(let i=0;i<answers.length&&!controller.signal.aborted;i+=4){
        await Promise.all(answers.slice(i,i+4).map(async id=>{
          try{
            const data=await fetchJson<Evidence>('/api/feedback/answers/'+encodeURIComponent(id)+'/evidence',{signal:controller.signal,headers:workspaceHeaders(owner)});
            for(const source of data.sources)scopes.add(source.scope);
          }catch{failed=true;}
        }));
      }
      if(!controller.signal.aborted)setResult({ids,scopes,failed});
    }
    void read();
    return ()=>controller.abort();
  },[ids,owner]);
  const current=result?.ids===ids?result:null;
  return <Card title="会话数据源">{scopes.length?scopes.map(scope=>{
    const used=current?.scopes.has(scope);
    const label=used?'已引用':messageState==='error'||current?.failed?'暂时无法读取':messageState!=='ready'||ids&&!current?'正在读取…':'未引用';
    return <Row key={scope} label={sourceNames[scope]}><span className={used?'inspector-referenced':'inspector-muted'}>{label}</span></Row>;
  }):<p>暂无可用数据源</p>}</Card>;
}
type Connection={name:string;state:keyof typeof states;checked_at:string};
function Connections({owner}:{owner:string}){
  const [rows,setRows]=useState<Connection[]|null>(null);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetchJson<Connection[]>('/api/mcp-connections?status=true',{signal:controller.signal,headers:workspaceHeaders(owner)})
      .then(data=>{if(!controller.signal.aborted)setRows(data);})
      .catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return ()=>controller.abort();
  },[owner]);
  return <Card title="连接检测">{rows?.length?rows.map(row=><div className="inspector-connection" key={row.name}>
    <Row label={row.name}><Status text={states[row.state]}/></Row>
    <time dateTime={row.checked_at}>{formatDateTime(row.checked_at)}</time>
  </div>):<p>{failed?'暂时无法检测':rows?'暂无可用连接':'正在检测…'}</p>}</Card>;
}
export function SessionStatus({mode,owner,messages,messageState,scopes,mcp,task,project,taskProject,context,percent}:{
  mode:'工作'|'聊天';owner:string;messages:ConversationMessage[];messageState:string;scopes:Scope[];mcp:boolean;task:TaskItem|null;
  project?:string;taskProject?:string;context:ConversationExecution['context_usage'];percent:number;
}){
  const answers=messages.filter(row=>row.role==='assistant'&&row.business_evidence).map(row=>row.id);
  return <>
    <Card title="当前会话"><Row label="会话项目">{project??'未关联项目'}</Row><Row label="提交模式">{mode}</Row></Card>
    {mode==='工作'&&<Card title="当前任务">{task?<><Row label="目标">{task.objective}</Row><Row label="状态"><TaskState task={task}/></Row>
      <Row label="任务归属">{taskProject??'未关联项目'}</Row><Row label="最近运行">{task.latest_run?<span className="inspector-run">已有运行记录</span>:'尚未运行'}</Row></>:<p>暂无任务</p>}</Card>}
    <Sources owner={owner} ids={answers.length?JSON.stringify(answers):''} messageState={messageState} scopes={scopes}/>
    {mcp&&<Connections owner={owner}/>}
    <Card title="上下文用量">{context&&context.window_tokens>0?<><span className="inspector-usage">{context.used_tokens.toLocaleString('zh-CN')} Token · {percent}%</span>
      <progress max={100} value={percent} aria-label="上下文用量"/></>:<p>尚无运行</p>}</Card>
  </>;
}
export function ProjectDetails({owner,projects,projectId,tasks,tasksReady,locked,onProject,onCreate,onTask}:{
  owner:string;projects:Project[];projectId:string|null;tasks:TaskItem[];tasksReady:boolean;locked:boolean;
  onProject:(id:string)=>void;onCreate:()=>void;onTask:(task:TaskItem)=>void;
}){
  const project=projects.find(row=>row.id===projectId);
  if(!project){
    const options=projects.filter(row=>row.owner_id===owner&&!row.removed).map(row=>({value:row.id,label:row.title}));
    return <Card title={projectId?'项目暂不可用':'未关联项目'}>{!projectId&&(options.length?
      <WorkbenchOptionMenu label="关联项目" value="" display="关联项目" options={options} disabled={locked} onSelect={onProject}/>:
      <button className="secondary-button" disabled={locked} title="新建并关联项目" onClick={onCreate}>关联项目</button>)}</Card>;
  }
  const personal=project.owner_id===owner&&!project.removed;
  const related=tasks.filter(row=>row.project_id===projectId);
  return <><div className="inspector-project"><div className="inspector-mark"><ProjectMark icon={project.icon} color={project.color} size={20}/></div>
    <div><h2>{project.title}</h2><p>{personal?'个人项目 · 仅你可访问':'历史项目 · 只读'}</p></div>
    <CheckCircle2 aria-label="已保存" size={16} strokeWidth={1.75}/></div>
    {personal&&<ProjectInstructionsEntry key={project.id} projectId={project.id} ownerId={owner}/>}
    <Card title={tasksReady?'项目任务 · '+related.length:'项目任务'}>{!tasksReady?<p>任务当前不可用</p>:related.length?related.map(task=>
      <button type="button" className="inspector-task" key={task.id} title={task.title&&task.title!==task.objective?task.title+'\n'+task.objective:task.objective} onClick={()=>onTask(task)}><span>{task.title??task.objective}</span><TaskState task={task}/></button>):<p>暂无项目任务</p>}</Card>
  </>;
}
