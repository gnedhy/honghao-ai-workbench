import {createPortal} from 'react-dom';
import {Drawer} from '../components/Drawer';
import {SearchField} from "../components/SearchField";
import {useCallback,useEffect,useEffectEvent,useRef,useState} from 'react';
import {ArrowLeft,FileText} from 'lucide-react';
import {HeaderCreate,TopBar,type ScreenChromeProps} from '../components/TopBar';
import {EmptyState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {LibraryTabs,useLibraryNav} from '../components/LibraryTabs';
import {ViewButtons,LibraryIcon} from '../components/FileIcons';
import {FileVersions,fileError,listFileVersions,type FileVersion,type useWorkspaceFiles} from './WorkspaceFiles';
import {fetchJson,workspaceRead} from '../api';
import type {Project} from '../types';
import {useBackStep} from '../components/backStep';

type Kind=FileVersion['kind'];
const kinds=['original','artifact'] as const;
type FileTarget='聊天'|'工作';
export default function FileLibrary({owner,projects,upload,workEnabled,onUse,onAccessLost,...chrome}:ScreenChromeProps & {
  owner:string;projects:Project[];upload:ReturnType<typeof useWorkspaceFiles>;workEnabled:boolean;
  onUse:(files:FileVersion[],target:FileTarget)=>Promise<void>;onAccessLost:(error:unknown)=>unknown;
}) {
  const [countSlot,setCountSlot]=useState<HTMLSpanElement|null>(null);
  const nav=useLibraryNav();
  const [localKind,setLocalKind]=useState<Kind>('original');
  const kind:Kind=nav&&nav.view!=='knowledge'?nav.view:localKind;
  const setKind=(next:Kind)=>nav?nav.go(next):setLocalKind(next);
  const [dirs,setDirs]=useState<Record<Kind,string|null>>({original:null,artifact:null});
  const folder=dirs[kind];
  const back=useRef<HTMLButtonElement>(null);
  const project=projects.find(row=>row.id===folder);
  const [localQuery,setLocalQuery]=useState('');
  const query=nav?nav.query:localQuery;
  const setQuery=nav?nav.setQuery:setLocalQuery;
  function enter(category:Kind,id:string|null){
    if(id)requestAnimationFrame(()=>back.current?.focus({preventScroll:true}));
    setDirs(previous=>({...previous,[category]:id}));
    if(category===kind)setQuery('');
  }
  useBackStep(Boolean(folder),()=>enter(kind,null));
  const preference='file-library-view/'+owner;
  const [list,setList]=useState(()=>{try{return localStorage.getItem(preference)==='list';}catch{return false;}});
  function view(next:boolean){setList(next);try{localStorage.setItem(preference,next?'list':'tiles');}catch{/* optional preference */}}
  const seenRevision=useRef(upload.revision);
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const showUpload=useEffectEvent((project:string|null)=>{enter('original',project);setKind('original');});
  useEffect(()=>{
    if(seenRevision.current===upload.revision)return;
    seenRevision.current=upload.revision;
    showUpload(upload.uploadProject);
  },[upload.revision,upload.uploadProject]);
  const choose=async(file:FileVersion,target:FileTarget)=>{
    if(request.current||!upload.limits||upload.pending||(target==='工作'&&!workEnabled))return;
    const controller=new AbortController();request.current=controller;setBusy(true);setError('');
    try{
      const files=await listFileVersions('file_id='+encodeURIComponent(file.id),owner,controller.signal);
      if(!controller.signal.aborted)await onUse(files,target);
    }catch(error){if(!controller.signal.aborted&&!onAccessLost(error))setError(fileError(error));}
    finally{request.current=null;if(!controller.signal.aborted)setBusy(false);}
  };
  return <main className="app-main conversation-screen">
    <TopBar {...chrome} title={project?.title??'资料库'} titleBadge={<span className="library-count-slot" ref={setCountSlot}/>}
      leading={folder&&<button ref={back} className="icon-button" data-tooltip="返回上一级" aria-label="返回上一级" onClick={()=>enter(kind,null)}><ArrowLeft size={18}/></button>} tabs={<LibraryTabs idPrefix="library-"/>} contextEnabled={false} action={<HeaderCreate label="上传文件" disabled={project?.removed} onClick={()=>upload.openForProject(folder)}/>}/>
    <section className="workspace-file-library">
      <div className="library-tools">
      <SearchField className="catalog-search" label="搜索文件" type="search" enterKeyHint="search" maxLength={200} placeholder="搜索" value={query} onValue={setQuery} onKeyDown={e=>{if(!e.nativeEvent.isComposing&&(e.key==='Enter'||e.key==='Escape'))e.currentTarget.blur();}}/>
        <ViewButtons list={list} onChange={view} labels={['平铺视图','列表视图']}/>
      </div>
      {kinds.map(value=><LibraryBrowser key={value} kind={value} active={value===kind} countSlot={countSlot}
        owner={owner} projects={projects} folder={dirs[value]} enter={id=>enter(value,id)} query={value===kind?query:''}
        list={list} revision={upload.revision} workEnabled={workEnabled} onSelect={choose}
        selectionDisabled={busy||upload.pending||!upload.limits} onAccessLost={onAccessLost}/>)}
      {upload.error&&<p className="workspace-file-error" role="alert">{upload.error}</p>}
      {upload.pending&&<p className="workspace-file-help" role="status">请先上传或移除待传文件。<button type="button" className="secondary-button" onClick={upload.openUpload}>继续上传</button></p>}
      {error&&<p className="workspace-file-error" role="alert">{error}</p>}
    </section>
    {upload.pickers}{upload.panel}
  </main>;
}


type BrowserProps={
  countSlot:HTMLSpanElement|null;
  owner:string;projects:Project[];kind:Kind;active:boolean;folder:string|null;enter:(id:string|null)=>void;
  list:boolean;query:string;revision:number;workEnabled:boolean;onSelect:(file:FileVersion,target:FileTarget)=>void;
  selectionDisabled:boolean;onAccessLost:(error:unknown)=>unknown;
};
function LibraryBrowser(props:BrowserProps){
  const {active,kind,owner,folder,enter,projects,list,query,onAccessLost,revision}=props;
  const [ids,setIds]=useState<string[]>([]);
  const [failure,setFailure]=useState('');
  const [refresh,setRefresh]=useState(0);
  const opened=useRef(active);
  if(active)opened.current=true;
  const location=useRef(props);
  location.current=props;
  const lastFolder=useRef(folder);
  const panel=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!active)return;
    const reload=()=>setRefresh(x=>x+1);
    window.addEventListener('focus',reload);
    return ()=>window.removeEventListener('focus',reload);
  },[active]);
  useEffect(()=>{
    if(!active)return;
    const request=new AbortController();
    setFailure('');
    fetchJson<string[]>('/api/ai-files/folders?kind='+kind,workspaceRead(request.signal,owner))
      .then(rows=>{
        if(request.signal.aborted)return;
        setIds(rows);
        const current=location.current;
        if(current.folder&&!rows.includes(current.folder))current.enter(null);
      })
      .catch(e=>{if(!request.signal.aborted){setIds([]);if(!onAccessLost(e))setFailure(fileError(e));}});
    return ()=>request.abort();
  },[active,owner,kind,revision,refresh,onAccessLost]);
  useEffect(()=>{
    if(!folder&&lastFolder.current){
      panel.current?.querySelector<HTMLButtonElement>(`[data-folder="${lastFolder.current}"]`)?.focus({preventScroll:true});
    }
    lastFolder.current=folder;
  },[folder,revision]);
  const [history,setHistory]=useState<FileVersion|null>(null);
  const term=query.trim();
  const folders=projects.filter(project=>ids.includes(project.id));
  const names=new Map(projects.map(p=>[p.id,p.title]));
  if(!opened.current)return null;
  const page=(scope:string|null,q:string,hidden:boolean,version?:FileVersion)=> <LibraryPage key={JSON.stringify([scope,q])} {...props}
    onHistory={setHistory} historyOf={version?.id} list={version?true:list} scope={scope} term={q} hidden={hidden} refresh={refresh} names={names} folderError={!version&&!scope&&!q&&failure?<p role="alert">{failure} <button onClick={()=>setRefresh(x=>x+1)}>重试</button></p>:null}>
    {!version&&!scope&&!q&&folders.length>0&&folders.map(p=><li key={p.id}><button className={list?"library-folder":"library-tile"} title={p.title} data-folder={p.id} onClick={()=>enter(p.id)}><LibraryIcon/><span>{p.title}{list&&<small>项目文件夹</small>}</span></button></li>)}
  </LibraryPage>;
  return <><div ref={panel} hidden={!active} className="workspace-file-library__panel" role="tabpanel" id={'library-'+kind} aria-labelledby={'library-'+kind+'-tab'} data-view={list?'list':'tiles'}>
    {page(null,'',!!folder||!!term)}
    {folder&&page(folder,'',!!term)}
    {term&&page(folder,term,false)}
  </div>{history&&active&&<Drawer panel title="历史版本" label={history.path} onClose={()=>setHistory(null)}><section className="panel-card library-history">{page(history.project_id,'',false,history)}</section></Drawer>}</>;
}

function LibraryPage({scope,kind,list,term,hidden,revision,refresh,names,children,folderError,onHistory,historyOf,...actions}:
  BrowserProps&{onHistory:(file:FileVersion)=>void;historyOf?:string;scope:string|null;term:string;hidden:boolean;refresh:number;names:Map<string,string>;children:React.ReactNode;folderError:React.ReactNode}){
  const {owner,onAccessLost}=actions;
  const [rows,setRows]=useState<FileVersion[]|null>(null);
  const [more,setMore]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const request=useRef<AbortController|null>(null);
  const loaded=useRef(false);
  const read=useCallback(async(before?:string)=>{
    request.current?.abort();
    const current=new AbortController();request.current=current;
    setLoading(!loaded.current||!!before);setError('');
    const params=new URLSearchParams({kind,limit:'100',q:term});
    if(historyOf)params.set('history_of',historyOf);
    if(scope)params.set('project_id',scope);else if(!term)params.set('unassigned','true');
    if(before)params.set('before',before);
    try{
      const files=await listFileVersions(params,owner,current.signal);
      if(!current.signal.aborted){setRows(previous=>before&&previous?[...previous,...files]:files);setMore(files.length===100);}
    }catch(e){if(!current.signal.aborted&&!onAccessLost(e)){setRows([]);setMore(false);setError(fileError(e));}}
    finally{if(!current.signal.aborted){loaded.current=true;setLoading(false);}}
  },[owner,scope,kind,term,onAccessLost,historyOf]);
  useEffect(()=>{
    const timer=setTimeout(()=>void read(),term?200:0);
    return ()=>{clearTimeout(timer);request.current?.abort();};
  },[read,term,revision,refresh]);
  const families=new Set<string>();
  const folderCount=Array.isArray(children)?children.length:0;
  const visible=list?rows:rows?.filter(file=>{
    const family=file.family??file.id;
    if(families.has(family))return false;
    families.add(family);
    return true;
  });
  return <div hidden={hidden} className="workspace-file-library__scroll" aria-busy={loading}>
    {actions.active&&!hidden&&!historyOf&&!error&&visible&&actions.countSlot&&createPortal(<span className="header-count">{folderCount>0&&`${folderCount} 个文件夹 · `}{more?'已显示 ':''}{visible.length} 个文件</span>,actions.countSlot)}
    {folderError}
    <FileVersions {...actions} compact={!list} onHistory={onHistory} folders={children} files={visible??[]} projectNames={term&&!scope?names:undefined}/>
    {loading?<WorkbenchLoading local compact={!!rows?.length||!!children} title="正在读取文件…"/>:error?<p role="alert">{error} <button onClick={()=>void read()}>重试</button></p>:
     !rows?.length&&!children?<EmptyState icon={FileText} title={term?'没有匹配的文件':kind==='original'?'暂无文件':'暂无成果'}/>:
     more&&<button className="secondary-button" onClick={()=>void read(rows!.at(-1)!.id)}>加载更多</button>}
  </div>;
}

