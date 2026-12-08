import {ArrowUp,FolderClosed,LoaderCircle,Square,X} from 'lucide-react';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import {ProjectMark} from './ProjectMark';
import type {Project} from '../types';
import {useLayoutEffect,useRef,useState,type ComponentProps,type ReactNode} from 'react';
import {LibraryIcon} from './FileIcons';
import {Drawer} from './Drawer';
import {useMeasuredContent} from './Interaction';

function copySelection(from:HTMLTextAreaElement,to:HTMLTextAreaElement) {
  to.setSelectionRange(from.selectionStart,from.selectionEnd,from.selectionDirection);
}

function GrowingDraft(props:ComponentProps<'textarea'> & {value:string;maxLength:number}) {
  const inline=useRef<HTMLTextAreaElement>(null);
  const editor=useRef<HTMLTextAreaElement>(null);
  const [editing,setEditing]=useState(false);
  const {contentRef,height}=useMeasuredContent();
  const chat=props.rows===1;
  const length=props.value.length;
  const probe=useMeasuredContent(chat);

  useLayoutEffect(()=>{
    if(editing){
      editor.current!.focus();
      copySelection(inline.current!,editor.current!);
    }
  },[editing]);
  function finish(){
    copySelection(editor.current!,inline.current!);
    setEditing(false);
  }
  return <>{chat&&<div ref={probe.contentRef} className="draft-probe" aria-hidden="true">{props.value}</div>}
  <div className="draft-field" style={{height:Math.min(height,350)}}>
    <div ref={contentRef} aria-hidden="true">{props.value}</div>
    <textarea {...props} ref={inline} style={{overflowY:chat && probe.height < 2 ? 'hidden' : undefined}}/>
  </div>
  {(chat?probe.height>1:height>72)&&<button type="button" className="icon-button draft-expand" aria-label="展开编辑" title="展开编辑" onClick={()=>setEditing(true)}><LibraryIcon name="expand" size={16}/></button>}
  {editing&&<Drawer title="编辑草稿" className="draft-editor" closeIcon="shrink" closeLabel="收起编辑" restoreFocus={()=>inline.current} onClose={finish}>
    <textarea {...props} ref={editor} onKeyDown={undefined}/>
    <small data-near={length>=props.maxLength*.9||undefined}>{length.toLocaleString()} / {props.maxLength.toLocaleString()}</small>
  </Drawer>}</>;
}

export function RemovableTag({label,action,icon,disabled,onRemove,busy,description}: {
  label:string;action:string;icon:ReactNode;disabled:boolean;onRemove:()=>void;busy?:boolean;description?:string;
}) {
  const glyph=<><span className="composer__project-icon-default">{icon}</span><span className="composer__project-icon-remove"><X size={14} strokeWidth={1.75}/></span></>;
  const text=<span>{label}</span>;
  const props={type:'button' as const,disabled,'aria-label':action,onClick:onRemove};
  if(description)return <span className="composer__project composer-plan-preview" title={description}>
    <button {...props} className="composer__project-icon composer-plan-close">{glyph}</button>{text}
  </span>;
  return <button {...props} className="composer__project composer__project--selected" aria-busy={busy} title={action}>
    <span className="composer__project-icon" aria-hidden="true">{glyph}</span>{text}
  </button>;
}

export function Composer({compact,empty,mode,value,onChange,onSubmit,onStop,steering,stopDisabled,projects,projectId,onProjectChange,busy,disabled,readOnly,projectSaving,contextInfo,modeControl,workActions,sourceContext,maxLength=10000,modelControl,fileControl,fileChips}: {
  compact?:boolean;empty?:boolean;mode:'聊天'|'工作';value:string;onChange:(value:string)=>void;onSubmit:()=>void;
  steering?:boolean;onStop?:()=>void;stopDisabled?:boolean;projects:Project[];projectId?:string|null;onProjectChange?:(id:string|null)=>void;busy?:boolean;disabled?:boolean;readOnly?:boolean;projectSaving:boolean;
  contextInfo?:ReactNode;modeControl?:ReactNode; workActions?:ReactNode;
  sourceContext?:ReactNode;
  maxLength?:number;
  modelControl?:ReactNode;fileControl?:ReactNode;fileChips?:ReactNode;
}) {
  const work=mode==='工作';

  const project=projects.find(project=>project.id===projectId);
  const availableProjects=projects.filter(project=>!project.removed);
  const projectControl=project?<RemovableTag label={project.title} action={`移除项目：${project.title}`} icon={<ProjectMark icon={project.icon} color={project.color}/>}
    disabled={projectSaving} busy={projectSaving} onRemove={()=>onProjectChange?.(null)}/>:<WorkbenchOptionMenu className="composer__project-picker" label="选择项目" value="" side="right" anchorSelector=".composer__project-picker"
    display={<><FolderClosed size={14}/><span>选择项目</span></>}
    options={availableProjects.length?availableProjects.map(project=>({value:project.id,label:project.title,disabled:projectSaving})):[{value:'unavailable',label:'暂无可选项目',disabled:true}]}
    onSelect={id=>{if(!projectSaving)onProjectChange?.(id);}}/>;
  const text=value.trim();
  const canSubmit=text.length>0&&text.length<=maxLength&&!busy&&(steering||(!onStop&&!disabled&&!projectSaving));
  const sendLabel=steering?'发送本轮补充':work?'交给智能体执行':'发送消息';
  const input=<GrowingDraft aria-label={work?'输入工作要求':'输入聊天消息'} placeholder={steering?'补充本轮要求…':work?empty?'描述任务目标和交付要求…':'补充信息，或输入下一步要求…':'向 AI小组 发送消息'} rows={compact?1:2}
      value={value} readOnly={readOnly} maxLength={maxLength} onChange={event=>onChange(event.target.value)} onKeyDown={event=>{
        if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();if(canSubmit)onSubmit();}
      }} />;
  const sendIcon=<ArrowUp size={16} strokeWidth={1.75}/>;
  const submit=<div className="draft-actions">{steering&&text&&<button className="icon-button" type="button" disabled={!canSubmit} aria-label={sendLabel} title={sendLabel} onClick={onSubmit}>{sendIcon}</button>}
    <button className="round-action composer__submit" type="button" aria-busy={busy}
    aria-label={onStop?'停止执行':sendLabel} title={onStop?'停止回复':undefined}
    disabled={onStop?readOnly||stopDisabled:!canSubmit} onClick={onStop??onSubmit}>
    {busy&&(!onStop||stopDisabled)?<LoaderCircle size={16} strokeWidth={1.75} className="composer__busy"/>:onStop?<Square size={16} strokeWidth={1.75} fill="currentColor"/>:sendIcon}
  </button></div>;
  return <div className="conversation-composer">
    {fileChips}
    <div className={`composer${compact?' composer--compact':''}`}>
      {sourceContext}{!empty&&work&&<div className="composer-tags">{contextInfo}</div>}
      {!compact&&<div className="draft-body">{input}</div>}
      <div className={compact?'chat-entry':'composer__toolbar'}>
        {fileControl}{compact?input:!empty&&work&&projectControl}{!compact&&modeControl}{modelControl}{submit}
      </div>
    </div>
    {empty&&work&&<div className="conversation-composer__context">{projectControl}{workActions}{contextInfo}</div>}
  </div>;
}
