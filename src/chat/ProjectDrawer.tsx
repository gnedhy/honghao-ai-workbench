import {ProjectInstructionsEntry} from '../personalization/Personalization';
import {useEffect,useRef,useState} from 'react';
import {createProject,fetchProjects,renameProject} from '../api';
import {createClientId} from '../clientId';
import {Drawer} from '../components/Drawer';
import {DiscardChangesDialog,useUnsavedChanges} from '../components/Interaction';
import {PageState} from '../components/WorkbenchLayout';
import {ProjectMark,projectIcons,projectColors} from '../components/ProjectMark';
import {MessageCircle,MessagesSquare,CheckCircle2,ChevronLeft,ChevronRight,CircleDot,CircleHelp,ListChecks,LoaderCircle,Pencil,Plus} from 'lucide-react';
import {taskStatusLabel,taskTitle} from '../taskPresentation';
import type {Conversation,Project,ProjectIcon,ProjectColor,TaskItem} from '../types';

const ICONS_PER_PAGE=16;
const iconKeys=Object.keys(projectIcons) as ProjectIcon[];
const iconPages=Math.ceil(iconKeys.length/ICONS_PER_PAGE);

export function ProjectDrawer({project,owner,conversations,tasks,tasksReady=true,onSaved,onClose,onNewConversation,onConversation,onTask,onAccessLost}: {
  project:Project|null;owner:string;conversations:Conversation[];tasks:TaskItem[];tasksReady?:boolean;onSaved:(project:Project)=>void;onClose:()=>void;
  onNewConversation:(projectId:string)=>void;onConversation:(id:string)=>void;onTask:(task:TaskItem)=>void;onAccessLost:()=>void;
}) {
  const [baseline,setBaseline]=useState(project);
  const [editing,setEditing]=useState(false);
  const [name,setName]=useState(project?.title??'');
  const [instructions,setInstructions]=useState('');
  const [icon,setIcon]=useState<ProjectIcon>(project?.icon??'folder');
  const [color,setColor]=useState<ProjectColor>(project?.color??'blue');
  const initiallyNew=useRef(!project);
  const nameInput=useRef<HTMLInputElement>(null);
  const saveButton=useRef<HTMLButtonElement>(null);
  const pageOf=(key:ProjectIcon)=>Math.max(0,Math.floor(iconKeys.indexOf(key)/ICONS_PER_PAGE));
  const [iconPage,setIconPage]=useState(()=>pageOf(project?.icon??'folder'));
  const appearanceMenu=useRef<HTMLDetailsElement>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [unknown,setUnknown]=useState(false);
  const [confirmRemoval,setConfirmRemoval]=useState(false);
  const pending=useRef<{title:string;icon:ProjectIcon;color:ProjectColor;instructions?:string;key:string}|null>(null);
  const writing=useRef(false);const live=useRef(true);const reading=useRef<AbortController|null>(null);
  const value=useRef({name,icon,color});value.current={name,icon,color};
  useEffect(()=>{
    live.current=true;
    if(initiallyNew.current)nameInput.current?.focus();
    const outside=(event:PointerEvent)=>{if(appearanceMenu.current&&!appearanceMenu.current.contains(event.target as Node))appearanceMenu.current.open=false;};
    document.addEventListener('pointerdown',outside);
    return()=>{live.current=false;reading.current?.abort();document.removeEventListener('pointerdown',outside);};
  },[]);
  const readonly=Boolean(baseline&&(baseline.owner_id!==owner||baseline.removed));
  const dirty=!readonly&&(name!==(baseline?.title??'')||icon!==(baseline?.icon??'folder')||color!==(baseline?.color??'blue')||(!baseline&&!!instructions.trim())||unknown);
  const leave=useUnsavedChanges(dirty,busy,'项目设置尚未保存。放弃后只丢弃本次编辑，服务器已创建的项目会保留。','workbench-before-leave');
  const denied=(failure:unknown)=>{if([401,403].includes((failure as {status?:number}).status??0)){onAccessLost();return true;}return false;};
  const reload=async()=>{
    reading.current?.abort();const controller=new AbortController();reading.current=controller;
    const rows=await fetchProjects(controller.signal,owner);
    if(!live.current||controller.signal.aborted)return;
    const current=rows.find(row=>row.id===baseline?.id);
    if(current){setBaseline(current);onSaved(current);}
    return current;
  };
  const save=async(removing=false)=>{
    if(writing.current||readonly||(removing?!baseline:!pending.current&&!name.trim()))return;
    const focusedBeforeSave=document.activeElement as HTMLElement;
    writing.current=true;setBusy(true);setError('');
    const submitted=pending.current??{title:name.trim(),icon,color,instructions:instructions.trim()?instructions:undefined,key:createClientId()};
    if(!baseline)pending.current=submitted;
    try{
      const appearance={icon:submitted.icon,color:submitted.color};
      const saved=baseline?await renameProject(baseline,removing?baseline.title:submitted.title,removing?{removed:true}:appearance):await createProject(submitted.title,submitted.key,owner,{...appearance,instructions:submitted.instructions});
      if(!live.current)return;
      setBaseline(saved);onSaved(saved);pending.current=null;setUnknown(false);
      if(removing){onClose();return;}
      const unchanged=value.current.name.trim()===submitted.title&&value.current.icon===submitted.icon&&value.current.color===submitted.color;
      if(baseline&&unchanged&&(focusedBeforeSave===nameInput.current||focusedBeforeSave===saveButton.current)&&(document.activeElement===focusedBeforeSave||document.activeElement===document.body||document.activeElement?.tagName==='DIALOG')&&appearanceMenu.current){appearanceMenu.current.open=false;appearanceMenu.current.querySelector('summary')?.focus();}
      if(value.current.name.trim()===submitted.title)setName(saved.title);
      if(value.current.icon===submitted.icon)setIcon(saved.icon??'folder');
      if(value.current.color===submitted.color)setColor(saved.color??'blue');
      if(!baseline){
        if(unchanged)onClose();
        else if(appearanceMenu.current){setIconPage(pageOf(value.current.icon));appearanceMenu.current.open=true;}
      }
    }catch(failure){
      if(!live.current||denied(failure))return;
      const status=(failure as {status?:number}).status;
      if(baseline){
        try{const current=await reload();if(removing&&current?.removed){onClose();return;}setError('操作未确认或版本已变化，请核对后重试。');}
        catch(readFailure){if(!denied(readFailure))setError('当前项目读取失败，提议已保留；请重新读取。');}
      }else if(status&&status<500){pending.current=null;setUnknown(false);setError('创建未被接受，已保留输入，请核对后重试。');}
      else{setUnknown(true);setError('创建结果未确认。请重新确认原请求，避免重复创建项目。');}
    }finally{writing.current=false;if(live.current){setBusy(false);setConfirmRemoval(false);}}
  };
  const related=conversations.filter(row=>row.project_id===baseline?.id&&!row.archived);
  const relatedTasks=tasks.filter(row=>row.project_id===baseline?.id);
  const saveStatus=busy?'正在确认…':unknown?'创建结果待确认':dirty?'有未保存修改':editing&&baseline?'正在编辑':baseline?'已保存':'设置确认后创建';
  const StatusIcon=busy?LoaderCircle:unknown?CircleHelp:dirty||editing||!baseline?CircleDot:CheckCircle2;
  const pageIcons=iconKeys.slice(iconPage*ICONS_PER_PAGE,(iconPage+1)*ICONS_PER_PAGE);
  const appearanceLabel=baseline?'编辑项目设置':'设置项目外观';
  const nameField=<label className={baseline?'ai-project-name-field':undefined}>项目名称<span className="ai-project-name-box"><ProjectMark icon={icon} color={color} size={16}/><input ref={nameInput} type="text" aria-label="项目名称" placeholder="为项目取个名称" maxLength={200} value={name} onChange={event=>setName(event.target.value)}/></span></label>;
  return <>
    <Drawer panel title={baseline?'项目详情':'新建项目'} className="ai-project-drawer" bodyClassName="ai-project-drawer__body" onClose={onClose} beforeClose={leave.request} busy={busy} closeLabel="关闭项目详情">
      <div className="ai-project-identity panel-card"><ProjectMark icon={baseline?.icon??icon} color={baseline?.color??color} size={20}/><div className="ai-project-identity-text"><h3>{baseline?.title??(name.trim()||'新建项目')}</h3><p>{readonly?'历史项目 · 只读':'个人项目 · 仅你可访问'}</p></div>
      {!readonly&&<details className="ai-project-appearance" ref={appearanceMenu} onToggle={event=>{const menu=event.currentTarget;setEditing(menu.open);if(menu.open&&!menu.querySelector('form')?.contains(document.activeElement))requestAnimationFrame(()=>(baseline?nameInput.current:menu.querySelector<HTMLInputElement>('input[name=project-color]:checked'))?.focus());}} onBlur={event=>{if(event.target===event.currentTarget.querySelector('summary')&&event.currentTarget.open)return;if(!event.currentTarget.contains(event.relatedTarget)&&(event.relatedTarget||!writing.current))event.currentTarget.open=false;}} onKeyDown={event=>{if(event.key==='Escape'&&event.currentTarget.open){event.preventDefault();event.stopPropagation();event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();}}}>
        <summary aria-label={appearanceLabel} title={appearanceLabel} onClick={event=>{const menu=appearanceMenu.current;if(!menu||menu.open)return;event.preventDefault();setIconPage(pageOf(icon));menu.open=true;requestAnimationFrame(()=>(baseline?nameInput.current:menu.querySelector<HTMLInputElement>('input[name=project-color]:checked'))?.focus());}}><Pencil size={16} aria-hidden="true"/></summary>
        <form id="ai-project-settings" className="ai-project-appearance-panel" onSubmit={event=>{event.preventDefault();if(baseline)void save();}}>
          <strong>{baseline?'编辑项目':'项目外观'}</strong>
          {baseline&&<div className="ai-project-editor-section">{nameField}</div>}
          <fieldset className="ai-project-editor-section"><legend>颜色</legend><div className="ai-project-color-options">{(Object.keys(projectColors) as ProjectColor[]).map(key=><label className={`ai-project-color-option project-mark--${key}`} key={key} title={projectColors[key]}>
            <input type="radio" name="project-color" aria-label={projectColors[key]} checked={color===key} onChange={()=>setColor(key)}/><span aria-hidden="true"/>
          </label>)}</div></fieldset>
          <fieldset className="ai-project-editor-section"><legend>图标</legend>
            {iconPages>1&&<div className="ai-project-icon-pager"><button type="button" className="icon-button" aria-label="上一页图标" aria-disabled={iconPage===0} onClick={()=>setIconPage(page=>Math.max(0,page-1))}><ChevronLeft size={16}/></button><span aria-live="polite">{iconPage+1} / {iconPages}</span><button type="button" className="icon-button" aria-label="下一页图标" aria-disabled={iconPage>=iconPages-1} onClick={()=>setIconPage(page=>Math.min(iconPages-1,page+1))}><ChevronRight size={16}/></button></div>}
            <div className="ai-project-icon-options">{pageIcons.map(key=><label className="ai-project-icon-option" key={key} title={projectIcons[key].label}>
            <input type="radio" name="project-icon" aria-label={`${projectIcons[key].label}图标`} checked={icon===key} onChange={()=>setIcon(key)}/><ProjectMark icon={key} color={color} size={18}/>
          </label>)}</div></fieldset>
          {baseline&&name!==baseline.title&&<p className="ai-project-current">当前已保存名称：{baseline.title}</p>}
          {baseline&&<div className="ai-project-editor-actions"><button ref={saveButton} className="primary-button" type="submit" disabled={busy||!dirty||!name.trim()}>保存项目</button></div>}
        </form>
      </details>}
      {!readonly&&<span className="ai-project-save-status" data-state={busy?'saving':dirty||editing||!baseline?'unsaved':'saved'} role="status" title={saveStatus} tabIndex={0}><StatusIcon className={busy?'run-activity__spinner':undefined} size={18}/><span className="sr-only">{saveStatus}</span></span>}
      </div>
      {!baseline&&<form className="admin-form-grid ai-project-create panel-card" onSubmit={event=>{event.preventDefault();void save();}}>
        {nameField}
        <label><span>项目指令 <small>（选填）</small></span><textarea aria-label="项目指令" aria-describedby="project-instruction-help" rows={5} maxLength={16000} value={instructions} disabled={busy||unknown} onChange={event=>setInstructions(event.target.value)} placeholder="写下本项目的术语、输出格式或核对要求…"/><small id="project-instruction-help">支持 Markdown。叠加在个人指令之上，冲突时以项目指令为准；留空则只使用个人指令。</small></label>
        <div className="admin-form-actions"><button ref={saveButton} className="primary-button" type="submit" disabled={busy||(!unknown&&!name.trim())}>{unknown?'重新确认创建结果':'创建项目'}</button></div>
      </form>}
      {error&&<PageState error>{error}{baseline&&<button className="secondary-button" type="button" disabled={busy} onClick={()=>void reload().then(()=>setError('已重新读取当前设置，提议保留。')).catch(failure=>{if(!denied(failure))setError('读取失败，请重试。');})}>重新读取项目</button>}</PageState>}
      {baseline&&!readonly&&<ProjectInstructionsEntry key={baseline.id} projectId={baseline.id} ownerId={owner}/>}
      {baseline&&<div className="ai-project-content">
        <section className="panel-card"><div className="ai-project-heading"><MessagesSquare size={16} aria-hidden="true"/><h3>项目会话</h3><small>{related.length}</small>{!readonly&&<button className="ai-project-new-conversation" type="button" aria-label="在项目中开启新会话" disabled={busy} onClick={async()=>{if(await leave.request()){onClose();onNewConversation(baseline.id);}}}><Plus size={14}/>新建会话</button>}</div>
        <div className="ai-project-links">{related.length?related.map(row=><button className="ai-project-link" type="button" key={row.id} title={row.title} onClick={async()=>{if(await leave.request()){onClose();onConversation(row.id);}}}><MessageCircle size={16}/><span><strong>{row.title}</strong></span><ChevronRight size={14}/></button>):<p>暂无项目会话</p>}</div></section>
        <section className="panel-card"><div className="ai-project-heading"><ListChecks size={16} aria-hidden="true"/><h3>项目任务</h3><small>{tasksReady?relatedTasks.length:''}</small></div>
        <div className="ai-project-links">{!tasksReady?<PageState>任务当前不可用，请稍后重试。</PageState>:relatedTasks.length?relatedTasks.map(row=><button className="ai-project-link" type="button" key={row.id} title={row.objective} onClick={async()=>{if(await leave.request()){onClose();onTask(row);}}}><CheckCircle2 size={16}/><span><strong>{taskTitle(row)}</strong><small className={`ai-project-task-status task-status task-status--${row.status}`} data-status={row.status}>{taskStatusLabel(row.status)}</small></span><ChevronRight size={14}/></button>):<p>暂无项目任务</p>}</div></section>
      </div>}
      {baseline&&!readonly&&<footer className="admin-form-actions"><button className="secondary-button" type="button" disabled={busy} onClick={()=>setConfirmRemoval(true)}>移除项目</button></footer>}
    </Drawer>{leave.confirmation}
    {confirmRemoval&&<DiscardChangesDialog title="移除项目？" description={`项目将从列表移除，会话、任务和原来源记录保留。${dirty?'未保存修改将放弃。':''}`} cancelLabel="取消" confirmLabel="移除项目" disabled={busy} onCancel={()=>setConfirmRemoval(false)} onDiscard={()=>void save(true)}/>}
  </>;
}
