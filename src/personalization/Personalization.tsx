import {Suspense,useEffect,useRef,useState} from 'react';
import {BookOpen,ChevronRight,FileText,Pencil} from 'lucide-react';
import {fetchPersonalization,updatePersonalization,fetchPersonalMemories,clearPersonalMemories,removePersonalMemory,fetchProjectInstructions,updateProjectInstructions} from '../api';
import type {PersonalizationSettings,PersonalMemory,ProjectInstructions} from '../types';
import {Drawer} from '../components/Drawer';
import {DiscardChangesDialog,useUnsavedChanges} from '../components/Interaction';
import {Switch} from '../components/Switch';
import {EmptyState, PageState, WorkbenchLoading} from '../components/WorkbenchLayout';
import {previewLines} from './previewText';
import './Personalization.css';

import MessageBody from '../chat/LazyMessageBody';
const failureText=(error:unknown)=>{
  if(error instanceof Error&&(error instanceof TypeError||/Failed to fetch|NetworkError|Network request failed|Load failed/i.test(error.message)))return '连接失败，输入已保留，请重试。';
  return error instanceof Error?error.message:'操作未完成，请重试。';
};
const denied=(error:unknown)=>[401,403].includes((error as {status?:number})?.status??0);
const dateText=(value:string|null)=>value?new Date(value).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'}):'尚未保存';
type TextRecord={content:string;revision:number;updated_at:string|null};

function TextEditor({title,description,initial,required=false,onSave,onReload,onClose,onRestore}:{title:string;description:string;initial:TextRecord;required?:boolean;onSave:(value:string,revision:number)=>Promise<TextRecord>;onReload:()=>Promise<TextRecord>;onClose:()=>void;onRestore?:()=>Promise<void>}){
  const [baseline,setBaseline]=useState(initial);const [draft,setDraft]=useState(initial.content);
  const [busy,setBusy]=useState(false);const writing=useRef(false);const [error,setError]=useState('');const [blocked,setBlocked]=useState(false);const [conflict,setConflict]=useState(false);const [restore,setRestore]=useState(false);
  const [latest,setLatest]=useState<string|null>(null);
  const [editing,setEditing]=useState(false);const editButton=useRef<HTMLButtonElement>(null);const editorInput=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{if(editing)editorInput.current?.focus();else editButton.current?.focus();},[editing]);
  const dirty=draft!==baseline.content;
  const leave=useUnsavedChanges(dirty,busy,'修改尚未保存，是否放弃？','workbench-before-leave');
  const save=async()=>{if(writing.current||blocked||conflict||draft.length>16000||(required&&!draft.trim()))return;writing.current=true;setBusy(true);setError('');try{const value=await onSave(draft,baseline.revision);setBaseline(value);setDraft(value.content);setLatest(null);setEditing(false);}catch(error){setBlocked(denied(error));setConflict((error as {status?:number}).status===409);setError(failureText(error));}finally{writing.current=false;setBusy(false);}};
  return <Drawer title={title} className="personalization-editor personalization-instructions settings-dialog settings-dialog--admin" bodyClassName="personalization-editor__body" mobileSheet={false} onClose={onClose} beforeClose={leave.request} busy={busy} closeLabel={`关闭${title}`}>{requestClose=><>
    <div className="personalization-editor__intro"><p className="personalization-help">{description}</p></div>
    <div className="personalization-editor__content">
    {!editing?<><div className="personalization-reader__toolbar"><span>AGENTS.md</span><button ref={editButton} type="button" className="secondary-button" disabled={busy||blocked} onClick={()=>setEditing(true)}><Pencil size={14}/>编辑{title}</button></div><div className="personalization-reader" role="region" aria-label={`${title} Markdown 内容`} tabIndex={0}>{baseline.content.trim()?<Suspense fallback={<WorkbenchLoading local title="正在显示指令…"/>}><MessageBody content={baseline.content} pending/></Suspense>:<EmptyState icon={FileText} title={`尚未设置${title}`}>点击编辑添加指令。</EmptyState>}</div></>:<label className="personalization-editor__field"><span>{title}内容</span><textarea ref={editorInput} aria-label={`${title}内容`}  value={draft} disabled={busy||blocked} maxLength={16000} placeholder="写下规则、流程、边界和偏好…" onChange={event=>setDraft(event.target.value)}/></label>}
    {(error||latest!==null)&&<div className="personalization-editor__notice">
    {error&&<PageState error>{error}{conflict&&<><p>其他窗口已更新。请读取最新版本，核对后保存；当前输入已保留。</p><button type="button" className="secondary-button" disabled={busy} onClick={async()=>{setBusy(true);try{const current=await onReload();setBaseline(current);setLatest(current.content);setConflict(false);setError('已读取，请核对后保存。');}catch(reason){setBlocked(denied(reason));setError(failureText(reason));}finally{setBusy(false);}}}>读取最新版本</button></>}</PageState>}
    {latest!==null&&<section aria-label="最新已保存内容"><strong>最新已保存内容</strong><pre className="personalization-baseline">{latest||"（空）"}</pre></section>}
    </div>}
    </div>
    <div className="personalization-editor__dock">
    <div className="personalization-editor__status" role="status"><span>{dirty?'有未保存修改':baseline.updated_at?`已保存 · ${dateText(baseline.updated_at)}`:'尚未保存'}</span>{editing&&<span>{draft.length.toLocaleString()} / 16,000 字符</span>}</div>
    <footer className="personalization-editor__footer">{onRestore&&<button type="button" className="secondary-button" disabled={busy||blocked||conflict} onClick={()=>setRestore(true)}>移除项目指令</button>}<span/><button type="button" className="secondary-button" disabled={busy} onClick={async()=>{if(!editing){requestClose();return;}if(await leave.request()){setDraft(baseline.content);setEditing(false);setError('');setLatest(null);setConflict(false);}}}>{!editing?'返回':'取消'}</button>{editing&&<button type="button" className="primary-button" disabled={busy||blocked||conflict||draft.length>16000||!dirty||(required&&!draft.trim())} onClick={()=>void save()}>{busy?'正在保存…':'保存'}</button>}</footer>
    </div>
    {leave.confirmation}
    {restore&&onRestore&&<DiscardChangesDialog title="移除项目指令？" description="项目指令和未保存的编辑会一起清掉，下一轮只使用个人指令。" confirmLabel="移除" cancelLabel="取消" intent="primary" disabled={busy} onCancel={()=>setRestore(false)} onDiscard={async()=>{if(writing.current)return;writing.current=true;setBusy(true);try{await onRestore();onClose();}catch(reason){setError(failureText(reason));setBlocked(denied(reason));setConflict((reason as {status?:number}).status===409);setRestore(false);}finally{writing.current=false;setBusy(false);}}}/>}
  </>}</Drawer>;
}

const updatedOn=(value:string)=>{const date=new Date(value);return `${date.getFullYear()===new Date().getFullYear()?'':`${date.getFullYear()}年`}${date.getMonth()+1}月${date.getDate()}日更新`;};

/** 常规设置里的「个人记忆」和「个人指令」：管理、编辑入口和两行预览。 */
export function PersonalizationSettingsPanel({ownerId,onBusy}:{ownerId:string;onBusy:(value:boolean)=>void}){
  const [settings,setSettings]=useState<PersonalizationSettings|null>(null);const [error,setError]=useState('');const [blocked,setBlocked]=useState(false);const [reload,setReload]=useState(0);
  const [busy,setBusy]=useState(false);const writing=useRef(false);const [editor,setEditor]=useState(false);const [memories,setMemories]=useState(false);
  // 摘要只供预览：null 表示还没读到，读取失败只影响预览块，开关照常可用
  const [summary,setSummary]=useState<PersonalMemory|false|null>(null);const [summaryError,setSummaryError]=useState(false);
  useEffect(()=>{const controller=new AbortController();void fetchPersonalization(controller.signal,ownerId).then(value=>{if(!controller.signal.aborted){setSettings(value);setError('');setBlocked(false);}}).catch(reason=>{if(!controller.signal.aborted){setError(failureText(reason));setBlocked(denied(reason));}});return()=>controller.abort();},[reload,ownerId]);
  useEffect(()=>{const controller=new AbortController();void fetchPersonalMemories(controller.signal,ownerId).then(value=>{if(!controller.signal.aborted){setSummary(value.items.find(row=>row.id==='memory_summary.md')??false);setSummaryError(false);}}).catch(()=>{if(!controller.signal.aborted)setSummaryError(true);});return()=>controller.abort();},[reload,ownerId]);
  const run=async(action:()=>Promise<void>)=>{if(writing.current)return;writing.current=true;setBusy(true);onBusy(true);try{await action();}finally{writing.current=false;setBusy(false);onBusy(false);}};
  useUnsavedChanges(false,busy,'正在保存设置，请稍候。','workbench-before-leave');
  const record=(value:PersonalizationSettings):TextRecord=>({content:value.instructions,revision:value.revision,updated_at:value.updated_at});
  if(!settings&&!error)return <WorkbenchLoading local title="正在读取个性化设置…"/>;
  const lines=(items:string[])=>items.map((line,index)=><span key={index}>{line}</span>);const remembered=summary?previewLines(summary.content):[];const instructed=settings?previewLines(settings.instructions):[];
  return <section className="personalization" aria-label="个人记忆和个人指令">
    {error&&<PageState error className="personalization-error">{error}{!blocked&&<button className="secondary-button" type="button" disabled={busy} onClick={()=>setReload(value=>value+1)}>重新读取</button>}</PageState>}
    {settings&&<>
      <div className="settings-row"><div><strong>个人记忆</strong><p>AI 记住你的习惯，也能翻看以前的对话</p></div><button type="button" className="secondary-button" aria-label="管理个人记忆" disabled={busy||blocked} onClick={()=>setMemories(true)}>管理</button></div>
      <div className="personalization-preview"><div className="personalization-preview__head"><span>记忆摘要{summary&&!summaryError&&` · ${updatedOn(summary.updated_at)}`}</span></div>
        <p role={summaryError?'status':undefined}>{summaryError?'预览暂时读不到，可以点「管理」。':summary===null?'正在读取…':remembered.length?lines(remembered):'还没有记忆'}</p></div>
      <div className="settings-row personalization-instruction-row"><div><strong>个人指令</strong><p>你写的要求，AI 聊天和工作时照着做</p></div><button type="button" className="secondary-button" aria-label="编辑个人指令" disabled={busy||blocked} onClick={()=>setEditor(true)}>编辑</button></div>
      <div className="personalization-preview"><p>{settings.instructions_default?'正在用系统默认的指令':lines(instructed.length?instructed:settings.instructions.trim().split(/\r?\n/).slice(0,2))}</p></div>
    {editor&&<TextEditor title="个人指令" description="支持 Markdown。没有填写时使用系统默认的一份，可以直接改；清空并保存后恢复默认。聊天和工作都会使用，项目可以再叠加自己的指令。指令不改变账号权限。" initial={record(settings)} onClose={()=>setEditor(false)} onReload={async()=>{const value=await fetchPersonalization(undefined,ownerId);setSettings(value);return record(value);}} onSave={async(instructions,revision)=>{const value=await updatePersonalization({revision,instructions},ownerId);setSettings(value);return record(value);}}/>}
    {memories&&<MemoryManager settings={settings} onSwitch={values=>run(async()=>setSettings(await updatePersonalization({revision:settings.revision,...values},ownerId)))} ownerId={ownerId} saved={settings.memory_count} legacy={settings.legacy_memory_count} busy={busy} onClear={()=>run(async()=>{await clearPersonalMemories(ownerId);setSettings({...settings,memory_count:0,legacy_memory_count:0});})} onClose={()=>{setMemories(false);setReload(value=>value+1);}}/>}
    </>}
  </section>;
}

const MEMORY_SWITCHES=[
  ['memory_enabled','从对话里记住','AI 自动整理你的习惯，你说“记住”的也会存'],
  ['memory_use','回答时参考记忆','关掉后记忆还留着，只是暂时不用'],
  ['history_search','参考以前的对话','问到聊过的事，AI 会去找，并写明出处'],
] as const;

/** 导出成一个 Markdown 文件，内容就是这一页看到的 */
function exportMemories(notes:PersonalMemory[],files:PersonalMemory[]){
  const parts=[...(notes.length?[`# 你要求记住的\n\n${notes.map(row=>`- ${row.content}（${dateText(row.updated_at)}）`).join('\n')}`]:[]),...files.map(row=>`# ${row.id==='memory_summary.md'?'记忆摘要':'详细记忆'}\n\n${row.content.trim()}`)];
  const url=URL.createObjectURL(new Blob([parts.join('\n\n')+'\n'],{type:'text/markdown;charset=utf-8'})),link=document.createElement('a');
  link.href=url;link.download=`个人记忆-${new Date().toLocaleDateString('sv')}.md`;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function MemoryManager({settings,onSwitch,ownerId,saved,legacy,busy:clearing,onClear,onClose}:{settings:PersonalizationSettings;onSwitch:(values:Partial<Pick<PersonalizationSettings,'memory_enabled'|'memory_use'|'history_search'>>)=>Promise<void>;ownerId:string;saved:number;legacy:number;busy:boolean;onClear:()=>Promise<void>;onClose:()=>void}){
  const [items,setItems]=useState<PersonalMemory[]|null>(null);const [error,setError]=useState('');const [blocked,setBlocked]=useState(false);const [retry,setRetry]=useState(0);
  useEffect(()=>{const controller=new AbortController();void fetchPersonalMemories(controller.signal,ownerId).then(value=>{if(!controller.signal.aborted){setItems(value.items);setError('');}}).catch(reason=>{if(!controller.signal.aborted){setError(failureText(reason));setBlocked(denied(reason));}});return()=>controller.abort();},[retry,ownerId]);
  const [busy,setBusy]=useState('');const [confirming,setConfirming]=useState(false);
  const notes=items?.filter(row=>!row.id.endsWith('.md'))??[],files=items?.filter(row=>row.id.endsWith('.md'))??[];
  const undo=async(id:string)=>{setBusy(id);setError('');try{await removePersonalMemory(id,ownerId);}catch(reason){if((reason as {status?:number}).status!==404){setError(failureText(reason));setBlocked(denied(reason));setBusy('');return;}}setItems(current=>current?.filter(row=>row.id!==id)??null);setBusy('');};
  const toggle=async(key:typeof MEMORY_SWITCHES[number][0])=>{setError('');try{await onSwitch({[key]:!settings[key]});}catch(reason){setError(failureText(reason));setBlocked(denied(reason));}};
  const clear=async()=>{setError('');try{await onClear();setItems([]);}catch(reason){setError(failureText(reason));setBlocked(denied(reason));}setConfirming(false);};
  return <Drawer title="个人记忆" className="personalization-editor personalization-instructions personalization-native-memory settings-dialog settings-dialog--admin" bodyClassName="personalization-editor__body" mobileSheet={false} busy={clearing} onClose={onClose}>{requestClose=><>
    <div className="personalization-editor__content">
      <div className="settings-card personalization-switches">{MEMORY_SWITCHES.map(([key,title,help])=><div className="settings-row" key={key}><div><strong>{title}</strong><p>{help}</p></div><Switch aria-label={title} aria-checked={settings[key]} disabled={clearing||blocked} onClick={()=>void toggle(key)}/></div>)}</div>
      {error&&<PageState error>{error}{!blocked&&<button type="button" className="secondary-button" onClick={()=>setRetry(value=>value+1)}>重新读取</button>}</PageState>}
      {!items&&!error&&<WorkbenchLoading local skeleton="text" title="正在读取个人记忆…"/>}
      {items?.length===0&&<EmptyState icon={BookOpen} className="task-rows-empty personalization-memory-empty" title="暂无个人记忆">对 AI 说“记住”，或等后台整理闲置会话。</EmptyState>}
      {!!items?.length&&<div className="personalization-reader personalization-markdown" role="region" aria-label="个人记忆内容" tabIndex={0}>{notes.length>0&&<section><h3>你要求记住的</h3><ul className="personalization-notes">{notes.map(row=><li key={row.id}><span>{row.content}<small>{dateText(row.updated_at)}</small></span><button type="button" className="secondary-button" disabled={Boolean(busy)||blocked} onClick={()=>void undo(row.id)}>{busy===row.id?'正在撤销…':'撤销'}</button></li>)}</ul></section>}<Suspense fallback={<WorkbenchLoading local title="正在准备预览…"/>}>{files.map(row=><section key={row.id}><h3>{row.id==='memory_summary.md'?'记忆摘要':'详细记忆'}</h3><p className="personalization-help">更新于 {dateText(row.updated_at)}</p><MessageBody content={row.content}/></section>)}</Suspense></div>}
    </div>
    <div className="personalization-editor__dock"><footer className="personalization-editor__footer"><button type="button" className="secondary-button" disabled={Boolean(busy)||clearing||blocked||(!(items?.length??saved)&&!legacy)} onClick={()=>setConfirming(true)}>清除全部记忆</button>{legacy>0&&<small>旧版记忆清除时一并删除。</small>}<span/><button type="button" className="secondary-button" disabled={!items?.length} onClick={()=>exportMemories(notes,files)}>导出</button><button type="button" className="secondary-button" disabled={clearing} onClick={requestClose}>返回</button></footer></div>
    {confirming&&<DiscardChangesDialog title="清除全部个人记忆？" description="清除当前及旧版记忆，保留会话。后续对话可能重新记住。" confirmLabel="清除全部记忆" cancelLabel="取消" disabled={clearing} onCancel={()=>setConfirming(false)} onDiscard={()=>void clear()}/>}
  </>}</Drawer>;
}

export function ProjectInstructionsEntry({projectId,ownerId}:{projectId:string;ownerId:string}){
  const [value,setValue]=useState<ProjectInstructions|null>(null);const [error,setError]=useState('');const [open,setOpen]=useState(false);const [retry,setRetry]=useState(0);
  useEffect(()=>{const controller=new AbortController();void fetchProjectInstructions(projectId,controller.signal,ownerId).then(row=>{if(!controller.signal.aborted){setValue(row);setError('');}}).catch(reason=>{if(!controller.signal.aborted)setError(failureText(reason));});return()=>controller.abort();},[projectId,retry,ownerId]);
  const record=(row:ProjectInstructions):TextRecord=>({content:row.content??'',revision:row.revision,updated_at:row.updated_at});
  return <section className="personalization-project"><button type="button" className="personalization-row personalization-entry" disabled={!value} onClick={()=>setOpen(true)}><FileText size={18}/><span><strong>项目指令</strong><small>{value?(value.source==='project'?'个人指令＋项目指令':'只使用个人指令'):'正在读取项目指令…'}</small></span><ChevronRight size={16}/></button>{error&&<PageState error>{error}<button type="button" className="secondary-button" onClick={()=>setRetry(number=>number+1)}>重新读取</button></PageState>}
    {open&&value&&<TextEditor title="项目指令" description="支持 Markdown。项目指令叠加在个人指令之上，冲突时以项目指令为准，下一轮生效。" initial={record(value)} required onClose={()=>setOpen(false)} onSave={async(content,revision)=>{const row=await updateProjectInstructions(projectId,{revision,content},ownerId);setValue(row);return record(row);}} onReload={async()=>{const row=await fetchProjectInstructions(projectId,undefined,ownerId);setValue(row);return record(row);}} onRestore={value.source==='project'?async()=>{setValue(await updateProjectInstructions(projectId,{revision:value.revision,content:null},ownerId));}:undefined}/>}
  </section>;
}
