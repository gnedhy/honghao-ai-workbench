import {ArrowUp,FolderClosed,LoaderCircle,Square,X} from 'lucide-react';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import {ProjectMark} from './ProjectMark';
import type {Project} from '../types';
import {useLayoutEffect,useRef,useState,type ReactNode,type RefObject} from 'react';
import {LibraryIcon} from './FileIcons';
import {Drawer} from './Drawer';
import {useSheetMode} from './sheet';
import {useMeasuredContent} from './Interaction';
import {SkillTextField,type DraftSelection,type InlineFileAction,type InlineFileState,type InlineSkillRef} from './SkillTextField';

type SkillDraft={
  refs:InlineSkillRef[];selection:RefObject<DraftSelection>;focusRequest:number;locked:boolean;
  onEdit:(value:string,refs:InlineSkillRef[])=>void;onRemove:(id:string)=>void;onExpand?:(id:string)=>void;fileState?:(id:string)=>InlineFileState|null;onFileAction?:(id:string,action:InlineFileAction)=>void;
};

function GrowingDraft({skillDraft,value,onChange,onSubmit,label,placeholder,readOnly,maxLength,chat}: {
  skillDraft?:SkillDraft;value:string;onChange:(value:string)=>void;onSubmit:()=>void;label:string;placeholder:string;readOnly?:boolean;maxLength:number;chat?:boolean;
}) {
  const inline=useRef<HTMLElement|null>(null);
  const editor=useRef<HTMLElement|null>(null);
  const localSelection=useRef<DraftSelection>({start:0,end:0});
  const selection=skillDraft?.selection??localSelection;
  const rich=Boolean(skillDraft?.refs.length);
  const [editing,setEditing]=useState(false);
  const {contentRef,height}=useMeasuredContent();
  const length=value.length;
  const probe=useMeasuredContent(Boolean(chat));

  // 没有胶囊时输入框是普通 textarea：收到聚焦请求（如点了预设题）也要把光标放回指定位置
  const focusRequest=skillDraft?.focusRequest,handledFocus=useRef(focusRequest);
  useLayoutEffect(()=>{
    if(focusRequest===handledFocus.current)return;
    handledFocus.current=focusRequest;
    const field=editing?editor.current:inline.current;
    if(!(field instanceof HTMLTextAreaElement))return;
    const {start,end}=selection.current;
    field.focus({preventScroll:true});field.setSelectionRange(start,end);
  },[focusRequest,editing,selection]);
  const previous=useRef({rich,editing});
  useLayoutEffect(()=>{
    const field=editing?editor.current:inline.current;
    if(field instanceof HTMLTextAreaElement&&(previous.current.rich||previous.current.editing!==editing)){
      const {start,end}=selection.current;
      field.setSelectionRange(start,end);
      field.focus({preventScroll:true});
    }
    previous.current={rich,editing};
  },[rich,editing,selection]);
  function field(expanded:boolean) {
    const ref=expanded?editor:inline;
    // 记住光标位置：附件和技能胶囊插在这里
    const remember=(target:HTMLTextAreaElement)=>{if(expanded===editing)selection.current={start:target.selectionStart,end:target.selectionEnd};};
    if(skillDraft&&rich)return <SkillTextField {...skillDraft} value={value} editorRef={ref} selection={selection}
      restoreSelection={editing===expanded?skillDraft.focusRequest:undefined} readOnly={Boolean(readOnly)} label={label}
      placeholder={placeholder} maxLength={maxLength} onSubmit={expanded?undefined:onSubmit}/>;
    return <textarea ref={element=>{ref.current=element;}} rows={chat?1:2} aria-label={label} placeholder={placeholder}
      readOnly={readOnly} maxLength={maxLength} value={value} onChange={event=>{remember(event.currentTarget);onChange(event.currentTarget.value);}}
      onSelect={({currentTarget})=>remember(currentTarget)} onKeyUp={({currentTarget})=>remember(currentTarget)} onClick={({currentTarget})=>remember(currentTarget)}
      style={!expanded&&chat&&probe.height<2?{overflowY:'hidden'}:undefined}
      onKeyDown={event=>{if(!expanded&&event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();onSubmit();}}}/>;
  }
  // 探针按纯文字估算是否该换成多行布局；胶囊比同样的字宽（图标、内边距、上传状态），按字宽补上，
  // 这样预设、附件和文字叠在一起时，和打字变长一样自然换行、输入框跟着变高
  const probeText=skillDraft?.refs.length?[...skillDraft.refs].sort((a,b)=>b.start-a.start).reduce((text,ref)=>
    text.slice(0,ref.start)+'中'.repeat(ref.file?6:ref.prompt!==undefined?3:1)+text.slice(ref.start),value):value;
  return <>{chat&&<div ref={probe.contentRef} className="draft-probe" aria-hidden="true">{probeText}</div>}
  <div className="draft-field" style={{height:Math.min(height,350)}}>
    <div ref={contentRef} className="draft-measure" aria-hidden={rich?undefined:true}>{rich?field(false):value}</div>
    {!rich&&field(false)}
  </div>
  {(chat?probe.height>1:height>72)&&<button type="button" className="icon-button draft-expand" aria-label="展开编辑" data-tooltip="展开编辑" onClick={()=>setEditing(true)}><LibraryIcon name="expand" size={16}/></button>}
  {editing&&<Drawer title="编辑草稿" className="draft-editor" mobileSheet={false} closeIcon="shrink" closeLabel="收起编辑" restoreFocus={()=>inline.current} onClose={()=>setEditing(false)}>
    {field(true)}
    <small data-near={length>=maxLength*.9||undefined}>{length.toLocaleString()} / {maxLength.toLocaleString()}</small>
  </Drawer>}</>;
}

export function RemovableTag({label,action,icon,disabled,onRemove,busy,description}: {
  label:string;action:string;icon:ReactNode;disabled:boolean;onRemove:()=>void;busy?:boolean;description?:string;
}) {
  const phone=useSheetMode();
  const glyph=<><span className="composer__project-icon-default">{icon}</span><span className="composer__project-icon-remove"><X size={14} strokeWidth={1.75}/></span></>;
  const text=<span>{label}</span>;
  const props={type:'button' as const,disabled,'aria-label':action,onClick:onRemove};
  // 手机没有悬停，看不出「点图标就关闭」：图标只作标识，关闭用行尾明确的 ×。
  if(phone)return <span className="composer__project composer-plan-preview composer-plan-preview--phone" title={description}>
    <span className="composer__project-icon" aria-hidden="true">{icon}</span>{text}
    <button {...props} className="composer__project-icon composer-plan-close" aria-busy={busy}><X size={14} strokeWidth={1.75}/></button>
  </span>;
  if(description)return <span className="composer__project composer-plan-preview" title={description}>
    <button {...props} className="composer__project-icon composer-plan-close">{glyph}</button>{text}
  </span>;
  return <button {...props} className="composer__project composer__project--selected" aria-busy={busy} title={action}>
    <span className="composer__project-icon" aria-hidden="true">{glyph}</span>{text}
  </button>;
}

export function Composer({placeholder,compact,empty,mode,value,onChange,onSubmit,onStop,steering,stopDisabled,projects,projectId,onProjectChange,busy,disabled,readOnly,projectSaving,modeControl,workActions,sourceContext,maxLength=10000,modelControl,fileControl,skillDraft}: {
  placeholder?:string;compact?:boolean;empty?:boolean;mode:'聊天'|'工作';value:string;onChange:(value:string)=>void;onSubmit:()=>void;
  steering?:boolean;onStop?:()=>void;stopDisabled?:boolean;projects:Project[];projectId?:string|null;onProjectChange?:(id:string|null)=>void;busy?:boolean;disabled?:boolean;readOnly?:boolean;projectSaving:boolean;
  modeControl?:ReactNode; workActions?:ReactNode;
  sourceContext?:ReactNode;
  maxLength?:number;skillDraft?:SkillDraft;
  modelControl?:ReactNode;fileControl?:ReactNode;
}) {
  const work=mode==='工作';
  const phone=useSheetMode();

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
  const input=<GrowingDraft label={work?'输入工作要求':'输入聊天消息'} placeholder={steering?'补充本轮要求…':work?empty?'描述任务目标和交付要求…':'补充信息，或输入下一步要求…':placeholder??'有什么想问的…'} chat={compact}
      value={value} readOnly={readOnly} maxLength={maxLength} onChange={onChange} skillDraft={skillDraft} onSubmit={()=>{if(canSubmit)onSubmit();}}/>;
  const sendIcon=<ArrowUp size={16} strokeWidth={1.75}/>;
  const submit=<div className="draft-actions">{steering&&text&&<button className="icon-button" type="button" disabled={!canSubmit} aria-label={sendLabel} data-tooltip={sendLabel} onClick={onSubmit}>{sendIcon}</button>}
    <button className="round-action composer__submit" type="button" aria-busy={busy}
    aria-label={onStop?'停止执行':sendLabel} title={onStop?'停止回复':undefined}
    disabled={onStop?readOnly||stopDisabled:!canSubmit} onClick={onStop??onSubmit}>
    {busy&&(!onStop||stopDisabled)?<LoaderCircle size={16} strokeWidth={1.75} className="composer__busy"/>:onStop?<Square size={16} strokeWidth={1.75} fill="currentColor"/>:sendIcon}
  </button></div>;
  // 手机上不放输入框下方那一栏：文件、插件已在「+」里；项目放在模型左边。项目下的新对话也在这里显示所属项目。
  // 手机没有悬停，已选项目不能「点一下就移除」：点开面板换项目，面板里给「不关联项目」
  const phonePicker=<WorkbenchOptionMenu className="composer__project-picker" label="选择项目" value={project?.id??''} side="right" anchorSelector=".composer__project-picker"
    display={project?<><ProjectMark icon={project.icon} color={project.color}/><span>{project.title}</span></>:<><FolderClosed size={14}/><span>选择项目</span></>}
    options={[...(project?[{value:'',label:'不关联项目',disabled:projectSaving}]:[]),...(availableProjects.length?availableProjects.map(item=>({value:item.id,label:item.title,disabled:projectSaving})):[{value:'unavailable',label:'暂无可选项目',disabled:true}])]}
    onSelect={id=>{if(!projectSaving&&id!==(project?.id??''))onProjectChange?.(id||null);}}/>;
  const phoneProject=empty&&(work?phonePicker:project&&<span className="composer__project composer__project--static" title={project.title}>
    <span className="composer__project-icon" aria-hidden="true"><ProjectMark icon={project.icon} color={project.color}/></span><span>{project.title}</span></span>);
  // 计划/目标模式单独放在输入框上方一行：和项目、模型挤在同一行时，窄屏上三个胶囊都会被压到只剩图标。
  const phoneMode=work&&modeControl&&<div className="composer__phone-mode">{modeControl}</div>;
  const phoneContext=phoneProject&&<div className="composer__phone-context">{phoneProject}</div>;
  return <div className="conversation-composer">
    <div className={`composer${compact?' composer--compact':''}`}>
      {sourceContext}
      {phone&&phoneMode}
      {!compact&&<div className="draft-body">{input}</div>}
      <div className={compact?'chat-entry':'composer__toolbar'}>
        {fileControl}{compact&&input}{phone?phoneContext:!empty&&work&&modeControl}{modelControl}{submit}
      </div>
    </div>
    {!phone&&empty&&work&&<div className="conversation-composer__context">{projectControl}{workActions}{modeControl}</div>}
  </div>;
}
