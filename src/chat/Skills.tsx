import {ModuleAccess} from '../moduleAccess';
import {SearchField} from "../components/SearchField";
import {confirmWorkbenchLeave} from '../components/interactionNavigation';
import {Suspense,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {BookOpen,FileText,Upload,Plus,ChevronRight} from 'lucide-react';

import McpConnections from './McpConnections';
import {SegmentedControl} from '../components/SegmentedControl';
import {fetchJson,workspaceHeaders,workspaceJson} from '../api';
import {Drawer} from '../components/Drawer';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {TopBar,type ScreenChromeProps} from '../components/TopBar';
import {Switch} from '../components/Switch';
import {DiscardChangesDialog,useUnsavedChanges} from '../components/Interaction';
import {PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import type {Project} from '../types';
import MessageBody from './LazyMessageBody';
import {PluginActions,PluginCount,PluginSlots,usePluginSlots} from './pluginSlots';
import './skills.css';
import './workspaceFiles.css';

export type Skill={id:string;title:string;project_id:string|null;revision:number;enabled:boolean;official?:boolean;builtin?:boolean;adapted?:boolean;description?:string;requirements?:string;source?:string;icon_url?:string;slug?:string};
type Detail=Skill&{content:string;files:string[]};
function usageLabel(skill:Skill){return skill.enabled?(skill.builtin?'默认启用':'已启用'):'未启用';}
function SkillStatus({skill}:{skill:Skill}){
  const className=skill.builtin&&skill.enabled?'skills-status':skill.enabled?'ui-status-badge ui-badge-success':'ui-status-badge';
  return <span className={className}>{usageLabel(skill)}</span>;
}
function SkillIcon({skill}:{skill:Skill}){return <span className="skills-icon">{skill.icon_url?<img src={skill.icon_url} alt=""/>:<BookOpen size={20} aria-hidden="true"/>}</span>;}
function SkillList({owner,projectId,onPick,onCreate,children}:{owner:string;projectId:string|null;onPick?:(skill:Skill)=>void;onCreate?:(skill:Skill)=>void;children?:ReactNode}){
  const [rows,setRows]=useState<Skill[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true),[search,setSearch]=useState(''),[reload,setReload]=useState(0),[detail,setDetail]=useState<Detail|null>(null),[remove,setRemove]=useState(false),[busy,setBusy]=useState(false);
  const input=useRef<HTMLInputElement>(null),working=useRef(false);
  const searchInput=useRef<HTMLInputElement>(null),opener=useRef<HTMLButtonElement>(null);
  useUnsavedChanges(false,busy,'正在保存技能，请稍候。','workbench-before-leave');
  useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');
    void fetchJson<Skill[]>('/api/skills'+(projectId?'?project_id='+encodeURIComponent(projectId):''),{signal:controller.signal,headers:workspaceHeaders(owner)}).then(setRows).catch(reason=>{if(!controller.signal.aborted)setError(reason.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return()=>controller.abort();
  },[owner,projectId,reload]);
  const perform=async(action:()=>Promise<void>)=>{if(working.current)return;working.current=true;setBusy(true);setError('');try{await action();}catch(reason){setError(reason instanceof Error?reason.message:'操作失败，请重试');}finally{working.current=false;setBusy(false);}};
  const change=(enabled:boolean|null)=>perform(async()=>{if(!detail)return;await fetchJson<void>('/api/skills/'+detail.id,workspaceJson('PATCH', {revision:detail.revision,enabled}, owner));if(enabled===null)opener.current=null;setDetail(enabled===null?null:{...detail,enabled,revision:detail.revision+1});setRemove(false);setReload(v=>v+1);});
  const instructions=detail?.content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,'')??'';
  // 技能说明（SKILL.md）用文件预览弹窗阅读；换技能或关闭详情时收起。
  const [reading,setReading]=useState<string|null>(null);
  const creator=rows.find(row=>row.slug==='skill-creator'&&row.enabled);
  const visible=rows.filter(row=>(!onPick||row.enabled)&&row.title.toLowerCase().includes(search.toLowerCase()));
  const inPluginPage=Boolean(usePluginSlots());
  const page=!onPick&&inPluginPage;
  const upload=!onPick&&<button className="secondary-button header-action" aria-label="上传技能" title="上传技能" disabled={busy} onClick={()=>input.current?.click()}><Upload size={16} aria-hidden="true"/><span>上传技能</span></button>;
  const create=onCreate&&<button className="primary-button header-action" aria-label="创建技能" title="创建技能" disabled={busy||!creator} onClick={async()=>{if(creator&&await confirmWorkbenchLeave())onCreate(creator);}}><Plus size={16} aria-hidden="true"/><span>创建技能</span></button>;
  const search_=<SearchField className="catalog-search" ref={searchInput} label="搜索技能" value={search} onValue={setSearch}/>;
  return <>{page?<><PluginActions>{upload}{create}</PluginActions>{!loading&&<PluginCount>{rows.length} 个技能</PluginCount>}
    <header className="skills-header">{children}<div className="skills-toolbar">{search_}</div></header></>
    :<><header className="skills-header">{!onPick&&<div className="skills-heading"><h2>我的技能</h2><p>把常用的工作方法交给 AI。</p></div>}<div className="skills-toolbar">{search_}{upload}{create}</div></header>{children}</>}
    <input hidden ref={input} type="file" accept=".md,.zip" onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file)void perform(async()=>{if(file.size>1048576)throw Error('技能包不能超过 1 MB');const query=new URLSearchParams({title:file.name.replace(/\.(md|zip)$/i,''),filename:file.name});if(projectId)query.set('project_id',projectId);await fetchJson('/api/skills?'+query,{method:'POST',headers:workspaceHeaders(owner),body:file});setReload(v=>v+1);});}}/>
    {error&&<PageState error>{error}<button className="secondary-button" disabled={busy} onClick={()=>setReload(v=>v+1)}>重新读取</button></PageState>}
    {loading&&rows.length>0&&<WorkbenchLoading compact title="正在更新技能…"/>}{loading&&!rows.length?<WorkbenchLoading local title="正在读取技能…"/>:!visible.length?<PageState>{search?'没有匹配的技能':onPick?'暂无已启用技能，请先到插件的技能页添加并启用。':'暂无技能。添加 SKILL.md 或包含脚本、模板的 ZIP 技能包。'}</PageState>:(
      <div className="skills-list">{visible.map(row=>(
        <button key={row.id} className="skills-row" disabled={busy} onClick={event=>{
          if(onPick)return onPick(row);
          opener.current=event.currentTarget;
          void perform(async()=>setDetail(await fetchJson<Detail>('/api/skills/'+row.id,{headers:workspaceHeaders(owner)})));
        }}>
          <SkillIcon skill={row}/>
          <span className="skills-row-text"><strong>{row.title}</strong><small title={row.description||undefined}>{row.description||(row.project_id?'项目专用技能':'个人技能')}</small></span>
          {!onPick&&<><SkillStatus skill={row}/><ChevronRight size={16} aria-hidden="true"/></>}
        </button>
      ))}</div>
    )}
    {detail&&<Drawer panel title="技能详情" className="skill-detail" bodyClassName="skill-detail-body" restoreFocus={()=>opener.current?.isConnected&&!opener.current.disabled?opener.current:searchInput.current} busy={busy} onClose={()=>setDetail(null)}>
      <section className="panel-card"><div className="skill-detail-heading"><SkillIcon skill={detail}/><div><h2>{detail.title}</h2><span>{detail.adapted?'内置技能':detail.official?'OpenAI 官方':detail.project_id?'项目专用技能':'个人技能'}</span></div></div>
      {detail.description&&<p className="skill-description">{detail.description}</p>}</section>
      <section className="panel-card"><div className="skills-detail-toggle"><div><strong>在工作中使用</strong><p>{detail.builtin?'系统内置，按需使用。':'在工作中按需使用或手动选择。'}</p></div>{detail.builtin?<SkillStatus skill={detail}/>:<Switch aria-label="启用技能" aria-checked={detail.enabled} disabled={busy} onClick={()=>void change(!detail.enabled)}/>}</div>
      {detail.requirements&&<p className="skill-requirements">{detail.requirements}</p>}</section>
      <section className="panel-card skill-readme"><button type="button" className="skill-readme__open" aria-haspopup="dialog" onClick={()=>setReading(detail.id)}><FileText size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>技能说明</strong><small>SKILL.md</small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button></section>
      <details className="panel-card skill-package ui-fold"><summary>包内文件 · {detail.files.length}</summary><ul>{detail.files.map(name=><li key={name}><FileText size={14} aria-hidden="true"/>{name}</li>)}</ul></details>
      {detail.source&&<a className="skill-source" href={detail.source} target="_blank" rel="noreferrer">{detail.adapted?'查看参考来源':'查看官方来源'}</a>}
      {error&&<PageState error>{error}</PageState>}
      {!detail.builtin&&!detail.official&&<footer className="skill-detail-footer"><button className="secondary-button" disabled={busy} onClick={()=>setRemove(true)}>移除技能</button></footer>}
    </Drawer>}
    {detail&&reading===detail.id&&<Drawer expandable title="SKILL.md" label={detail.title} className="file-reader skill-reader" closeLabel="关闭预览" onClose={()=>setReading(null)}>
      <div className="skill-reader__body"><Suspense fallback={<WorkbenchLoading local title="正在读取说明…"/>}><MessageBody content={detail.adapted?instructions.replace(/^\s*# [^\r\n]+(?:\r?\n|$)/,''):instructions} pending/></Suspense></div>
    </Drawer>}
    {remove&&detail&&<DiscardChangesDialog title="移除这个技能？" description="后续工作将无法使用它，正在使用它的运行会停止；已有运行记录保留。" confirmLabel="移除" cancelLabel="取消" disabled={busy} onCancel={()=>setRemove(false)} onDiscard={()=>void change(null)}/>}
  </>;
}
export function SkillPicker({owner,projectId,onPick,onClose}:{owner:string;projectId:string|null;onPick:(skill:Skill)=>void;onClose:()=>void}){return <Drawer panel title="选择技能" onClose={onClose}><SkillList owner={owner} projectId={projectId} onPick={onPick}/></Drawer>;}
export default function Skills({owner,projects,onCreate,admin=false,grantKey,...chrome}:ScreenChromeProps&{owner:string;projects:Project[];grantKey:string;onCreate?:(skill:Skill)=>void;admin?:boolean}){
  const access=useContext(ModuleAccess);
  const options:('技能'|'MCP')[]=[];
  if(access.skills)options.push('技能');
  if(access.mcp)options.push('MCP');
  const [scope,setScope]=useState(''),[selected,setTab]=useState<'技能'|'MCP'>('技能');
  const tab=options.includes(selected)?selected:options[0];
  const [countSlot,setCountSlot]=useState<HTMLElement|null>(null),[actionSlot,setActionSlot]=useState<HTMLElement|null>(null);
  return <main className="app-main"><PluginSlots.Provider value={{count:countSlot,action:actionSlot}}>
    <TopBar {...chrome} title="插件" contextEnabled={false} titleBadge={<span className="plugin-count-slot" ref={setCountSlot}/>} action={<span className="plugin-actions" ref={setActionSlot}/>} tabs={options.length>1&&
      <div className="module-tabs"><SegmentedControl label="插件类型" options={options} value={tab} onChange={async value=>{if(await confirmWorkbenchLeave())setTab(value);}}/></div>
    }/>
    <div className="plugins-page"><section role="tabpanel" aria-label={tab}>{tab==='技能'?<SkillList key={owner+'/'+scope} owner={owner} projectId={scope||null} onCreate={onCreate}><div className="skills-filter"><WorkbenchOptionMenu label="技能适用范围" value={scope} options={[{value:'',label:'我的技能'},...projects.filter(p=>!p.removed).map(p=>({value:p.id,label:p.title}))]} onSelect={async value=>{if(await confirmWorkbenchLeave())setScope(value);}}/></div></SkillList>:<McpConnections key={grantKey} owner={owner} admin={admin}/>}</section></div></PluginSlots.Provider></main>;
}
