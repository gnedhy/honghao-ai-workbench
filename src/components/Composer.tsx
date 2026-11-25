import {ArrowUp,FolderClosed,LoaderCircle,Square,X} from 'lucide-react';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import {ProjectMark} from './ProjectMark';
import type {Project} from '../types';
import type {ReactNode} from 'react';

export function RemovableTag({label,action,icon,disabled,onRemove,busy,description}: {
  label:string;action:string;icon:ReactNode;disabled:boolean;onRemove:()=>void;busy?:boolean;description?:string;
}) {
  const glyph=<><span className="composer__project-icon-default">{icon}</span><span className="composer__project-icon-remove"><X size={10}/></span></>;
  const props={type:'button' as const,disabled,'aria-label':action,onClick:onRemove};
  if(description)return <span className="composer__project composer-plan-preview" title={description}>
    <button {...props} className="composer__project-icon composer-plan-close">{glyph}</button><span>{label}</span>
  </span>;
  return <button {...props} className="composer__project composer__project--selected" aria-busy={busy} title={action}>
    <span className="composer__project-icon" aria-hidden="true">{glyph}</span><span>{label}</span>
  </button>;
}

export function Composer({compact=false,empty=false,mode='工作',value,onChange,onSubmit,onStop,steering=false,stopDisabled=false,projects=[],projectId=null,onProjectChange,busy=false,disabled=false,readOnly=false,projectSaving=false,contextInfo,modeControl,workActions,sourceContext,maxLength=10000,modelControl,fileControl,fileChips}: {
  compact?:boolean;empty?:boolean;mode?:'聊天'|'工作';value:string;onChange:(value:string)=>void;onSubmit:()=>void;
  steering?:boolean;onStop?:()=>void;stopDisabled?:boolean;projects?:Project[];projectId?:string|null;onProjectChange?:(id:string|null)=>void;busy?:boolean;disabled?:boolean;readOnly?:boolean;projectSaving?:boolean;
  contextInfo?:ReactNode;modeControl?:ReactNode; workActions?:ReactNode;
  sourceContext?:ReactNode;
  maxLength?:number;
  modelControl?:ReactNode;fileControl?:ReactNode;fileChips?:ReactNode;
}) {
  const project=projects.find(project=>project.id===projectId);
  const availableProjects=projects.filter(project=>!project.removed);
  const projectControl=project?<RemovableTag label={project.title} action={`移除项目：${project.title}`} icon={<ProjectMark icon={project.icon} color={project.color}/>}
    disabled={projectSaving} busy={projectSaving} onRemove={()=>onProjectChange?.(null)}/>:<WorkbenchOptionMenu className="composer__project-picker" label="选择项目" value="" side="right" anchorSelector=".composer__project-picker"
    display={<><FolderClosed size={14}/><span>选择项目</span></>}
    options={availableProjects.length?availableProjects.map(project=>({value:project.id,label:project.title,disabled:projectSaving})):[{value:'unavailable',label:'暂无可选项目',disabled:true}]}
    onSelect={id=>{if(!projectSaving)onProjectChange?.(id);}}/>;
  const canSubmit=Boolean(value.trim())&&value.trim().length<=maxLength&&!busy&&(steering||(!onStop&&!disabled&&!projectSaving));
  const sendLabel=steering?'发送本轮补充':mode==='工作'?'交给智能体执行':'发送消息';
  const input=<textarea aria-label={mode==='工作'?'输入工作要求':'输入聊天消息'} placeholder={steering?'补充本轮要求…':mode==='工作'?empty?'描述任务目标和交付要求…':'补充信息，或输入下一步要求…':'向宏昊 AI 发送消息'} rows={compact?1:2}
      value={value} readOnly={readOnly} maxLength={maxLength} onChange={event=>onChange(event.target.value)} onKeyDown={event=>{
        if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();if(canSubmit)onSubmit();}
      }} />;
  const submit=<>{steering&&value.trim()&&<button className="icon-button" type="button" disabled={!canSubmit} aria-label={sendLabel} title={sendLabel} onClick={onSubmit}><ArrowUp size={16}/></button>}
    <button className="round-action composer__submit" type="button" aria-busy={busy}
    aria-label={onStop?'停止执行':sendLabel} title={onStop?'停止回复':undefined}
    disabled={onStop?readOnly||stopDisabled:!canSubmit} onClick={onStop??onSubmit}>
    {busy&&(!onStop||stopDisabled)?<LoaderCircle size={16} className="composer__busy"/>:onStop?<Square size={12} fill="currentColor"/>:<ArrowUp size={16}/>}
  </button></>;
  return <div className={`conversation-composer${empty?' conversation-composer--empty':''}`}>
    {fileChips}
    <div className={`composer${compact?' composer--compact':''}`}>
      {sourceContext}{!empty&&mode==='工作'&&<div className="composer-tags">{contextInfo}</div>}
      {compact?<div className="composer__compact-row">{fileControl}{input}{modelControl}{submit}</div>:<>{input}<div className="composer__toolbar">{fileControl}{!empty&&mode==='工作'&&projectControl}{modeControl}{modelControl}{submit}</div></>}
    </div>
    {empty&&mode==='工作'&&<div className="conversation-composer__context">{projectControl}{workActions}{contextInfo}</div>}
  </div>;
}
