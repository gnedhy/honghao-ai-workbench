import {useId,useState} from 'react';
import {fetchJson,workspaceHeaders} from '../api';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {DiscardChangesDialog,useUnsavedChanges} from '../components/Interaction';
import {PluginIcon} from '../components/PluginIcon';
import {MoreMenu} from '../components/MoreMenu';
import {ChevronDown,Download,X} from '../icons';
import type {Project} from '../types';
import {TidyBody} from './LazyMessageBody';
import {fileName,sizeText} from './fileFacts';
import {readSkill,SKILL_LIMIT,type Skill,type SkillDetail} from './skillsData';

export function Fold({text,open:first=false,children}:{text:string;open?:boolean;children:React.ReactNode}) {
  const [open,setOpen]=useState(first),id=useId();
  return <><button type="button" className="plugin-fold" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>{text}<ChevronDown size={16}/></button>
    <div id={id} className="plugin-folded" data-open={open||undefined} inert={!open}><div>{children}</div></div></>;
}

/** 一个技能：说明、要不要用、怎么做事、里面的文件。 */
export function SkillPane({skill,detail,failure,where,busy,onClose,onToggle,onDownload,onRemove,onUse,onRetry}:{skill:Skill;detail:SkillDetail|null;failure:string;where:string;busy:boolean;onClose:()=>void;onToggle:()=>void;onDownload:()=>void;onRemove:()=>void;onUse?:()=>void;onRetry:()=>void}) {
  const [asking,setAsking]=useState(false),read=detail&&readSkill(detail),own=!skill.builtin&&!skill.official;
  return <DialogPane label={skill.title} className="plugin-pane" onClose={onClose} header={close=><>
    <PluginIcon name={skill.title}/><b>{skill.title}</b><em>{where}</em><span className="pane__gap"/>
    {own&&<MoreMenu className="pane-tool" label="更多操作" options={[{value:'get',label:'下载',icon:<Download size={20}/>},{value:'remove',label:'移除',icon:<X size={20}/>,disabled:busy}]} onSelect={value=>value==='get'?onDownload():setAsking(true)}/>}<PaneClose onClick={close}/></>}>
    <div className="pane__body plugin-pane__body" tabIndex={-1}>
      {(read?.about||skill.description)&&<p className="plugin-about">{read?.about||skill.description}</p>}
      {own?<button type="button" className="plugin-card" role="switch" aria-checked={skill.enabled} aria-busy={busy||undefined} onClick={onToggle}><span><b>AI 需要时会用</b><small>{skill.enabled?'做事时自己判断，也可以点名要它用':'关着，AI 不会用'}</small></span><i className="plugin-track"/></button>
        :<div className="plugin-card"><span><b>AI 需要时会用</b><small>自带的，一直能用</small></span></div>}
      {(detail?.requirements||skill.requirements)&&<p className="plugin-note">{detail?.requirements||skill.requirements}</p>}
      {failure?<p className="plugin-note is-bad" role="alert">说明没有读出来：{failure}<button type="button" onClick={onRetry}>再试</button></p>
        :!read?<div className="plugin-reading" role="status" aria-label="正在读取说明"><i/><i/><i/></div>
        :<div className="plugin-text"><TidyBody content={read.body} pending still/></div>}
      {detail&&detail.files.length>1&&<Fold text={`里面有 ${detail.files.length} 个文件`}><ul className="plugin-files">{detail.files.map(name=><li key={name}><LibraryIcon name={fileGlyph(name.split('.').pop()??'')} size={18}/>{name}</li>)}</ul></Fold>}
      {detail?.source&&<a className="plugin-fold" href={detail.source} target="_blank" rel="noreferrer">看官方说明</a>}
      {onUse&&<div className="plugin-acts"><button type="button" className="pane-act is-main" disabled={!skill.enabled||busy} onClick={onUse}>用它开始聊</button></div>}
    </div>
    {asking&&<DiscardChangesDialog title={`移除「${skill.title}」？`} description="正在用它的工作会停下，做过的记录都还在。" confirmLabel="移除" cancelLabel="返回" disabled={busy} onCancel={()=>setAsking(false)} onDiscard={()=>{setAsking(false);onRemove();}}/>}
  </DialogPane>;
}

/** 添加一个技能文件：先看能不能传，再选谁能用。 */
export function SkillUpload({file,owner,projects,onPick,onClose,onAdded}:{file:File;owner:string;projects:readonly Project[];onPick:()=>void;onClose:()=>void;onAdded:(id:string)=>void}) {
  const [project,setProject]=useState<string|null>(null),[busy,setBusy]=useState(false),[failed,setFailed]=useState<{file:File;text:string}|null>(null);
  useUnsavedChanges(false,busy,'正在保存技能','workbench-before-leave');
  const wrong=!/\.(md|zip)$/i.test(file.name)?'只能传 .md 或 .zip 文件':file.size>SKILL_LIMIT?'超过 1 MB，删掉里面的大图再传':failed?.file===file?failed.text:'';
  const blocked=!!wrong&&failed?.file!==file;
  const add=async()=>{
    setBusy(true);setFailed(null);
    try{
      const query=new URLSearchParams({title:file.name.replace(/\.(md|zip)$/i,''),filename:file.name});if(project)query.set('project_id',project);
      onAdded((await fetchJson<{id:string}>('/api/skills?'+query,{method:'POST',headers:workspaceHeaders(owner),body:file})).id);
    }catch(reason){setBusy(false);setFailed({file,text:reason instanceof Error?reason.message:'没有传上去，再试一次'});}
  };
  return <DialogPane label="添加技能" className="plugin-pane" busy={busy} onClose={onClose} header={close=><><b>添加技能</b><span className="pane__gap"/><PaneClose onClick={close}/></>}>
    {close=><div className="pane__body plugin-pane__body" tabIndex={-1}>
      <div className="plugin-card"><LibraryIcon name="skill" size={28}/>{/* ds-allow: 文件图标 28，照定稿 */}<span><b>{fileName(file.name)}</b><small className={wrong?'is-bad':undefined} role={wrong?'alert':undefined}>{wrong||sizeText(file.size)}</small></span><button type="button" className="pane-act" disabled={busy} onClick={onPick}>换一个</button></div>
      {!blocked&&<><h4>谁能用</h4><div className="plugin-who">{[{id:null,title:'只有我'},...projects].map(row=><button key={row.id??''} type="button" aria-pressed={project===row.id} disabled={busy} onClick={()=>setProject(row.id)}>{row.title}</button>)}</div>
        <p className="plugin-note">{project?`在「${projects.find(row=>row.id===project)?.title}」里做事时会用到。`:'传上去就能用，只有你看得到。'}</p></>}
      <div className="plugin-acts"><button type="button" className="pane-act" disabled={busy} onClick={close}>取消</button><button type="button" className="pane-act is-main" disabled={blocked||busy} aria-busy={busy||undefined} onClick={()=>void add()}>{busy?<><i className="pane-spin"/>正在添加</>:'添加'}</button></div>
    </div>}
  </DialogPane>;
}
