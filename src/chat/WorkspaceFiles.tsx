import {ModuleAccess} from '../moduleAccess';
import {useContext,useCallback,useEffect,useRef,useState} from 'react';
import {BookOpen,Check,Download,ArrowUpRight,Eye,FileText,Lightbulb,LoaderCircle,MoreHorizontal,Plus,RotateCw,Target,Upload,X} from 'lucide-react';
import {toast} from '../components/Toaster';
import {createClientId} from '../clientId';
import {fetchJson,responseJson,workspaceHeaders,workspaceRead,workspaceJson} from '../api';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {Drawer} from '../components/Drawer';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {SegmentedControl} from '../components/SegmentedControl';
import './workspaceFiles.css';

import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {ReplyFilesSetter} from './replyFiles';
export type FileVersion={id:string;family?:string;project_id:string|null;path:string;version:number;size_bytes:number;kind:'original'|'artifact';run_id:string|null;validation:{format:string};created_at:string;changes?:{added:number;removed:number}};
type FileChange={previous_version:number;added:number;removed:number;lines:{op:'same'|'added'|'removed'|'gap';text:string}[]};
type Limits={file_bytes:number;batch_bytes:number;batch_files:number;extensions:string[]};
type Entry={id:string;path:string;local?:File;version?:FileVersion;error?:string};
type Batch={id:string;manifest:{files:{id:string;path:string;status:'pending'|'saved'|'failed';file:FileVersion|null;error:string|null}[]}};
const size=(bytes:number)=>bytes<1000?`${bytes} B`:bytes<1000**2?`${Math.ceil(bytes/1000)} KB`:`${Number((bytes/1000**2).toFixed(1))} MB`;
const fileName=(path:string)=>path.split('/').pop()!;
// 企业微信内置浏览器不一定认页面里生成的 blob 地址：改为打开服务器的下载地址，由客户端打开或保存
const inWecom=()=>/wxwork/i.test(navigator.userAgent);
function uploadFormats(extensions:string[]) {
  const groups:Record<string,string[]>={};
  for(const ext of extensions){
    const format=ext.slice(1);
    const glyph=fileGlyph(format);
    const group=({txt:'文档',md:'文档',docx:'文档',pdf:'文档',xlsx:'表格',csv:'表格',pptx:'演示',html:'网页',image:'图片'} as Record<string,string>)[glyph]??'其他';
    (groups[group]??=[]).push(format.toUpperCase());
  }
  return <dl className="upload-formats">{Object.entries(groups).map(([label,formats])=>
    <div key={label}><dt><LibraryIcon name={fileGlyph(formats[0])} />{label}</dt><dd>{formats.join(' · ')}</dd></div>)}</dl>;
}
const versionLabel=(file:FileVersion)=>`v${file.version} · ${size(file.size_bytes)}`;
export const fileError=(error:unknown)=>error instanceof Error?error.message:'操作失败，请重试';

export function listFileVersions(query:string|URLSearchParams, owner:string, signal:AbortSignal) {
  return fetchJson<FileVersion[]>('/api/ai-files?'+query,workspaceRead(signal,owner));
}

export function useWorkspaceFiles(binding:string,owner:string,projectId:string|null,onAccessLost:(error:unknown)=>boolean,library?:{open:boolean}) {
  const {library:allowed}=useContext(ModuleAccess);
  binding += '/'+allowed;
  const [storedEntries,setEntries]=useState<Entry[]>([]);
  const storedBinding=useRef(binding);const entries=storedBinding.current===binding?storedEntries:[];
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [open,setOpen]=useState(false);const [revision,setRevision]=useState(0);const [limits,setLimits]=useState<Limits|null>(null);
  const [reading,setReading]=useState(false);
  const [dragging,setDragging]=useState(false);const dragDepth=useRef(0);
  useEffect(()=>{dragDepth.current=0;setDragging(false);},[open,busy,reading]);
  const [append,setAppend]=useState(false);
  const [previewId,setPreviewId]=useState<string|null>(null);
  const controller=useRef<AbortController|null>(null);
  const batch=useRef<{body:{id:string;project_id:string|null;files:{path:string;size:number}[];append_versions:boolean};entryIds:string[]}|null>(null);
  const live=useRef(binding);live.current=binding;
  const isCurrent=()=>live.current===binding;
  const destination=useRef<string|null>(null);
  const working=useRef(false);const files=useRef<HTMLInputElement>(null);
  useEffect(()=>{storedBinding.current=binding;setEntries([]);setError('');setOpen(false);setBusy(false);setReading(false);batch.current=null;return ()=>controller.current?.abort();},[binding]);
  useEffect(()=>()=>{live.current='';controller.current?.abort();},[]);
  const libraryMode=Boolean(library),libraryOpen=Boolean(library?.open);
  useEffect(()=>{
    // 输入框里选文件不经过上传窗口，所以先读好上传要求
    if(!allowed||(libraryMode&&!open&&!libraryOpen))return;
    const request=new AbortController();setError('');
    void fetchJson<Limits>('/api/ai-files/limits',workspaceRead(request.signal,owner))
      .then(rules=>{if(!request.signal.aborted)setLimits(rules);})
      .catch(error=>{if(!request.signal.aborted&&!onAccessLost(error))setError(fileError(error));});
    return()=>request.abort();
  },[allowed,open,owner,onAccessLost,libraryMode,libraryOpen]);
  const pending=entries.filter(row=>row.local&&!row.version);
  const pendingBytes=pending.reduce((sum,row)=>sum+row.local!.size,0);
  const select=(chosen:{file:File;path:string}[])=>{
    if(!limits||!chosen.length)return;
    if(pending.length+chosen.length>limits.batch_files||pendingBytes+chosen.reduce((n,row)=>n+row.file.size,0)>limits.batch_bytes)throw Error('本批文件数量或总大小超限，请减少文件。');
    const paths=new Set(pending.map(row=>row.path));
    for(const {file,path} of chosen){
      if(file.size>limits.file_bytes||!limits.extensions.some(ext=>path.toLowerCase().endsWith(ext)))throw Error(`${path}：格式不支持或文件过大。`);
      if(paths.has(path))throw Error(`${path}：本批已选择同名文件。`);
      paths.add(path);
    }
    batch.current=null;setError('');
    setEntries(current=>[...current,...chosen.map(({file,path})=>({id:createClientId(),path,local:file}))]);
  };
  const choose=(chosen:FileList|null)=>{
    if(!chosen||working.current)return;
    try{select(Array.from(chosen,file=>({file,path:file.webkitRelativePath||file.name})));}catch(error){setError(fileError(error));if(!library&&!open)toast(fileError(error),{tone:'error'});}
  };
  const drop=async(items:DataTransferItemList)=>{
    if(working.current||!limits)return;
    const roots=Array.from(items,item=>({entry:item.webkitGetAsEntry?.(),file:item.getAsFile()}));
    working.current=true;setReading(true);setError('');
    const chosen:{file:File;path:string}[]=[];let bytes=0;
    const add=(file:File,path:string)=>{bytes+=file.size;if(chosen.length>=limits.batch_files||bytes>limits.batch_bytes)throw Error('本批文件数量或总大小超限，请减少文件。');chosen.push({file,path});};
    const walk=async(entry:FileSystemEntry,path:string):Promise<void>=>{
      if(!isCurrent())return;
      if(entry.isFile){add(await new Promise<File>((resolve,reject)=>(entry as FileSystemFileEntry).file(resolve,reject)),path);return;}
      const reader=(entry as FileSystemDirectoryEntry).createReader();
      for(;;){const children=await new Promise<FileSystemEntry[]>((resolve,reject)=>reader.readEntries(resolve,reject));if(!children.length)break;for(const child of children)await walk(child,path+'/'+child.name);}
    };
    try{
      for(const {entry,file} of roots){if(entry)await walk(entry,entry.name);else if(file)add(file,file.name);}
      if(isCurrent()){if(!chosen.length)throw Error('没有可上传的文件。');select(chosen);}
    }catch(error){if(isCurrent()){setError(fileError(error));if(!library&&!open)toast(fileError(error),{tone:'error'});}}
    finally{working.current=false;if(isCurrent())setReading(false);}
  };
  const upload=async()=>{
    if(working.current||!pending.length)return;
    working.current=true;setBusy(true);setError('');
    const request=new AbortController();controller.current=request;
    const current=batch.current??{body:{id:createClientId(),project_id:library?destination.current:projectId,files:pending.map(e=>({path:e.path,size:e.local!.size})),append_versions:append},entryIds:pending.map(e=>e.id)};
    batch.current=current;
    const options=workspaceRead(request.signal,owner);
    const show=(result:Batch)=>{
      if(!isCurrent()||request.signal.aborted)return;
      setEntries(rows=>rows.map(row=>{const index=current.entryIds.indexOf(row.id);const state=result.manifest.files[index];return !state?row:{...row,version:state.file??undefined,error:state.error??undefined};}));
    };
    try{
      // Reuse the same key even when the create response was lost.
      let result=await fetchJson<Batch>('/api/ai-files/uploads',{...workspaceJson('POST',current.body,owner),signal:request.signal});
      result=await fetchJson<Batch>('/api/ai-files/uploads/'+current.body.id,options);show(result);
      let complete=true;
      for(const [index,slot] of result.manifest.files.entries()){
        if(slot.status==='saved')continue;
        const entry=pending.find(row=>row.id===current.entryIds[index]);if(!entry?.local)continue;
        try{
          result=await fetchJson<Batch>(`/api/ai-files/uploads/${current.body.id}/${slot.id}`,{...options,method:'PUT',headers:{...options.headers,'Content-Type':'application/octet-stream'},body:entry.local});show(result);
        }catch(error){
          complete=false;
          if(request.signal.aborted||onAccessLost(error))throw error;
          if(isCurrent())setEntries(rows=>rows.map(row=>row.id===entry.id?{...row,error:fileError(error)}:row));
        }
      }
      if(complete&&!request.signal.aborted&&isCurrent()){setOpen(false);setRevision(x=>x+1);if(library){setEntries([]);batch.current=null;}}
    }catch(error){if(isCurrent()&&!onAccessLost(error)){
      const message=request.signal.aborted?'上传已取消；已保存资料保留，重试前会先核对结果。':fileError(error);
      setError(message);
      // 输入框里的胶囊靠自身状态提示失败，避免一直显示「上传中」
      if(!library)setEntries(rows=>rows.map(row=>row.local&&!row.version&&!row.error?{...row,error:message}:row));
    }}
    finally{working.current=false;controller.current=null;if(isCurrent())setBusy(false);}
  };
  const clear=()=>{if(isCurrent()){setEntries([]);batch.current=null;setError('');}};
  const remove=(id:string)=>{if(!working.current){batch.current=null;setEntries(rows=>rows.filter(row=>row.id!==id));}};
  // 输入框里选好文件就直接上传，状态显示在胶囊上
  const uploadRef=useRef(upload);uploadRef.current=upload;
  useEffect(()=>{
    // 拖入的文件夹读完（reading 结束）后再开始上传
    if(!library&&!reading&&!working.current&&storedBinding.current===binding&&storedEntries.some(row=>row.local&&!row.version&&!row.error))void uploadRef.current();
  },[storedEntries,library,binding,reading]);
  // 本地图片缩略图用 object URL，文件移除后释放
  const localUrls=useRef(new Map<string,string>());
  useEffect(()=>{for(const [id,url] of localUrls.current)if(!storedEntries.some(row=>row.id===id)){URL.revokeObjectURL(url);localUrls.current.delete(id);}},[storedEntries]);
  useEffect(()=>()=>{for(const url of localUrls.current.values())URL.revokeObjectURL(url);},[]);
  const chipState=(id:string):FileChipState|null=>{
    const row=entries.find(entry=>entry.id===id);if(!row)return null;
    const source=chipSource(row,owner);
    let thumb=source.image?source.url:null;
    if(source.image&&!thumb&&row.local){thumb=localUrls.current.get(id)??null;if(!thumb){thumb=URL.createObjectURL(row.local);localUrls.current.set(id,thumb);}}
    const state=row.version?'saved':row.error?'failed':busy?'uploading':'waiting';
    // 上传进行中整批不能移除，传完或失败后才能移除
    return {path:row.path,glyph:fileGlyph(extensionOf(row.path)),state,thumb,previewable:source.previewable,removable:!busy,error:row.error??null,
      meta:{saved:'',failed:'上传失败',uploading:'上传中…',waiting:'等待上传'}[state]};
  };
  const pick=()=>{if(!limits){toast('上传要求还没读取完成，请稍后再试。',{tone:'info'});return;}files.current?.click();};
  const selectSaved=useCallback((chosen:FileVersion[])=>{if(working.current)return;batch.current=null;setEntries(rows=>[...rows,...chosen.filter(file=>!rows.some(row=>row.version?.id===file.id)).map(file=>({id:createClientId(),path:file.path,version:file}))]);},[]);
  const removeButton=(row:Entry,size:number)=><button type="button" className="icon-button" disabled={busy} aria-label={`移除 ${row.path}`} onClick={event=>{
    event.currentTarget.closest('dialog')?.querySelector<HTMLButtonElement>('.workspace-file-drop')?.focus();
    remove(row.id);
  }}><X size={size}/></button>;
  const uploading=busy||reading;
  const panel=allowed&&open&&storedBinding.current===binding&&<Drawer title="上传文件" className="workspace-file-dialog" bodyClassName="workspace-file-dialog__body" onClose={()=>setOpen(false)} busy={uploading}>
    <div className="workspace-file-dialog__scroll">
      <button type="button" className="workspace-file-drop" data-dragging={dragging} aria-label="选择文件" disabled={uploading||!limits} onClick={()=>files.current?.click()}
        onDragEnter={e=>{e.preventDefault();if(!uploading&&limits&&e.dataTransfer.types.includes('Files')){dragDepth.current++;setDragging(true);}}}
        onDragLeave={()=>{dragDepth.current=Math.max(0,dragDepth.current-1);if(!dragDepth.current)setDragging(false);}}
        onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect=uploading||!limits||!e.dataTransfer.types.includes('Files')?'none':'copy';}}
        onDrop={e=>{e.preventDefault();dragDepth.current=0;setDragging(false);if(!uploading)void drop(e.dataTransfer.items);}}>
        <Upload size={20} aria-hidden="true"/><strong>{reading?'正在读取文件…':dragging?'松开以添加文件':'点击选择或拖入文件'}</strong>
        <small className="workspace-file-limits">{limits?<>单文件最多 {size(limits.file_bytes)} · 每次最多 {limits.batch_files} 个</>:error?'上传要求暂不可用':'正在读取上传要求…'}</small>
      </button>
      <details inert={!limits} key={entries.length>0?1:0} className="upload-guide fold"><summary>支持的文件格式</summary>{limits&&uploadFormats(limits.extensions)}</details>

      {entries.length>0&&<section aria-label="本次选取"><h3>已选文件</h3><ul className="workspace-file-list">{entries.map(row=><li key={row.id}><LibraryIcon name={fileGlyph(fileName(row.path).split('.').pop()??'')} /><div><span title={row.path}>{row.path}</span><small>{row.version?`v${row.version.version} · 已保存`:`${size(row.local?.size??0)} · ${row.error?'上传失败':'待上传'}`}</small>{row.error&&<p role="alert">{row.error}</p>}</div>{removeButton(row,16)}</li>)}</ul></section>}
      {pending.length>0&&<label className="workspace-file-check"><input type="checkbox" checked={append} disabled={busy} onChange={e=>{setAppend(e.target.checked);batch.current=null;}}/>同名文件有改动时追加新版本，保留原版本</label>}
      {error&&<p role="alert" className="workspace-file-error">{error}</p>}

    </div>
    {(entries.length>0||uploading)&&<footer className="workspace-file-dialog__footer"><span role="status">{reading?'正在读取…':busy?'正在上传…':pending.length?`${pending.length} 项 · ${size(pendingBytes)}`:`${entries.length} 项已选`}</span><div className="workspace-file-submit">{busy&&<button type="button" className="secondary-button" onClick={()=>controller.current?.abort()}>取消上传</button>}{pending.length>0&&<button type="button" className="primary-button" disabled={uploading} onClick={()=>void upload()}>{busy&&<LoaderCircle size={16} className="composer__busy"/>}确认上传</button>}</div></footer>}
  </Drawer>;
  const pickers=<input ref={files} type="file" multiple hidden accept={limits?.extensions.join(',')} onChange={e=>{choose(e.target.files);e.target.value='';}}/>;
  return {entries,busy:uploading,selectSaved,revision,limits,error,pickers,openUpload:()=>library?setOpen(true):pick(),
    openForProject:(project:string|null)=>{if(!pending.length)destination.current=project;setOpen(true);},
    uploadProject:destination.current,pending:pending.length>0,dirty:entries.length>0,ids:entries.flatMap(e=>e.version?[e.version.id]:[]),clear,
    control:(disabled:boolean,mode?:{active:string;select:(value:string)=>void;skills?:()=>void})=>(allowed||mode)&&<div className="workspace-file-trigger" aria-disabled={disabled||busy} inert={disabled||busy}>
      <WorkbenchOptionMenu key={disabled||busy?'disabled':'ready'} className={`workspace-file-menu${mode?' workspace-file-menu--work':''}`} label={allowed?'添加文件':'工作模式'} value={mode?.active??''} side="right" display={<Plus size={18}/>}
        options={[...(allowed?[{value:'file',label:'上传文件',icon:<FileText size={16}/>}]:[]),...(mode?[{value:'plan',label:'计划模式',description:'先讨论方案，再执行',icon:<Lightbulb size={16}/>},{value:'goal',label:'目标模式',description:'围绕目标持续推进',icon:<Target size={16}/>},...(mode.skills?[{value:'skills',label:'选择技能',icon:<BookOpen size={16}/>}]:[])]:[])]} onSelect={value=>{if(value==='file'){if(library)setOpen(true);else pick();}else if(value==='skills')mode?.skills?.();else mode?.select(value);}}/>{allowed&&pickers}
    </div>,
    // 输入框里的文件胶囊：状态、预览、重新上传、移除
    // 拖到聊天界面松开即添加：和选文件一样，放进输入框后直接上传
    dropFiles:(items:DataTransferItemList)=>{if(working.current){toast('正在上传，请等这批传完再拖入。',{tone:'info'});return;}if(!limits){toast('上传要求还没读取完成，请稍后再试。',{tone:'info'});return;}void drop(items);},
    inline:{state:chipState,preview:(id:string)=>setPreviewId(id),retry:()=>{if(!working.current)void upload();},remove,busy},
    panel:<>{panel}{(()=>{const row=entries.find(entry=>entry.id===previewId);return row&&<ChipPreview row={row} owner={owner} onClose={()=>setPreviewId(null)}/>;})()}</>};
}



// 输入框文件胶囊的预览来源：已上传的走预览接口；未上传的本地文件只有图片和 PDF 能直接在浏览器里看。
export type FileChipState={path:string;glyph:string;state:'saved'|'failed'|'uploading'|'waiting';meta:string;thumb:string|null;previewable:boolean;removable:boolean;error:string|null};
const extensionOf=(path:string)=>fileName(path).split('.').pop()?.toLowerCase()??'';
function chipSource(row:Entry,owner:string){
  const image=fileGlyph(extensionOf(row.path))==='image';
  if(row.version)return {image,previewable:row.version.validation.format!=='skill',url:`/api/ai-files/${row.version.id}/preview?actor=${owner}`};
  // 还没上传的本地文件只有图片和 PDF 能直接在浏览器里看
  return {image,previewable:!!row.local&&(image||extensionOf(row.path)==='pdf'),url:null};
}
function useLocalUrl(file:File|undefined,enabled:boolean){
  const [url,setUrl]=useState<string|null>(null);
  useEffect(()=>{if(!file||!enabled){setUrl(null);return;}const next=URL.createObjectURL(file);setUrl(next);return ()=>URL.revokeObjectURL(next);},[file,enabled]);
  return url;
}
function ChipPreview({row,owner,onClose}:{row:Entry;owner:string;onClose:()=>void}){
  const source=chipSource(row,owner);
  const local=useLocalUrl(row.local,!row.version);
  const url=source.url??local;
  return <Drawer expandable title={fileName(row.path)} className={'file-reader '+(row.version?.validation.format??extensionOf(row.path))} label={row.version?versionLabel(row.version):'待上传'} closeLabel="关闭预览" onClose={onClose}>
    {url&&(row.version?<PreviewFrame key={url} url={url} file={row.version}/>:<div className="file-reader-frame">{source.image?<img src={url} alt={row.path}/>:<iframe src={url} title={row.path}/>}</div>)}
  </Drawer>;
}

function PreviewFrame({url,file}:{url:string;file:FileVersion}) {
  const [ready,setReady]=useState(false);
  const loaded=()=>setReady(true);
  const Content=fileGlyph(file.validation.format)==='image'?'img':'iframe';
  return <div className="file-reader-frame">
    {!ready&&<WorkbenchLoading local title="正在打开预览…"/>}
    <Content src={url+'#embedded'} title={file.path} alt={file.path} onLoad={loaded} onError={loaded}/>
  </div>;
}

// 这一版和上一版的文字差异：只列改动处和前后两行，其余折叠
function FileChanges({owner,file,onAccessLost}:{owner:string;file:FileVersion;onAccessLost:(error:unknown)=>unknown}) {
  const [state,setState]=useState<FileChange|'loading'|'failed'>('loading');const [attempt,setAttempt]=useState(0);
  const accessLost=useRef(onAccessLost);useEffect(()=>{accessLost.current=onAccessLost;});
  useEffect(()=>{
    const request=new AbortController();setState('loading');
    fetchJson<FileChange>(`/api/ai-files/${file.id}/changes`,workspaceRead(request.signal,owner)).then(setState)
      .catch(error=>{if(!request.signal.aborted&&!accessLost.current(error))setState('failed');});
    return()=>request.abort();
  },[file.id,owner,attempt]);
  if(state==='loading')return <div className="file-reader-frame"><WorkbenchLoading local title="正在比较两个版本…"/></div>;
  if(state==='failed')return <p role="alert" className="file-changes__state">改动没有读取成功。<button type="button" className="secondary-button" onClick={()=>setAttempt(value=>value+1)}>重试</button></p>;
  return <div className="file-changes" tabIndex={0} role="region" aria-label="改动明细">
    <p className="file-changes__summary">与 v{state.previous_version} 相比<span data-op="added">新增 {state.added} 行</span><span data-op="removed">删除 {state.removed} 行</span></p>
    <ol>{state.lines.map((line,index)=><li key={index} data-op={line.op}>{line.op==='gap'?<span aria-label="中间内容未改动">⋯</span>:<><i aria-hidden="true">{line.op==='added'?'+':line.op==='removed'?'−':''}</i><span>{line.op!=='same'&&<b className="sr-only">{line.op==='added'?'新增：':'删除：'}</b>}{line.text}</span></>}</li>)}</ol>
  </div>;
}

export function FileVersions({owner,ids,runId,terminal,files,compact,onHistory,folders,projectNames,onSelect,workEnabled,selectionDisabled,onAccessLost}:{owner:string;ids?:string[];runId?:string|null;terminal?:boolean;files?:FileVersion[];compact?:boolean;onHistory?:(file:FileVersion)=>void;folders?:React.ReactNode;projectNames?:Map<string,string>;onSelect?:(file:FileVersion,target:'聊天'|'工作')=>void;workEnabled?:boolean;selectionDisabled?:boolean;onAccessLost:(error:unknown)=>unknown}) {
  const {skills}=useContext(ModuleAccess);
  const [rows,setRows]=useState<FileVersion[]>([]);const [error,setError]=useState('');const [attempt,setAttempt]=useState(0);const [downloading,setDownloading]=useState<string|null>(null);const [notice,setNotice]=useState('');
  const downloadRequest=useRef<AbortController|null>(null);
  const failedDownload=useRef<FileVersion|null>(null);
  const [savedSkills,setSavedSkills]=useState<string[]>([]);
  const [downloaded,setDownloaded]=useState<string[]>([]);
  useEffect(()=>()=>downloadRequest.current?.abort(),[owner]);
  const query=ids?.length
    ? new URLSearchParams(ids.map(id=>['file_id',id])).toString()
    : runId&&terminal?'run_id='+encodeURIComponent(runId):'';
  useEffect(()=>{
    if(files)return;
    if(!query){setRows([]);return;}
    const request=new AbortController();setError('');failedDownload.current=null;
    void listFileVersions(query,owner,request.signal)
      .then(rows=>{if(!request.signal.aborted)setRows(rows);}).catch(error=>{if(!request.signal.aborted&&!onAccessLost(error))setError(fileError(error));});
    return()=>request.abort();
  },[owner,query,attempt,onAccessLost,files]);
  const download=async(file:FileVersion)=>{
    if(downloading)return;setDownloading(file.id);setDownloaded(ids=>ids.filter(id=>id!==file.id));setNotice('');setError('');failedDownload.current=null;
    const request=new AbortController();downloadRequest.current=request;
    try{
      const response=await fetch('/api/ai-files/'+encodeURIComponent(file.id)+'/download',workspaceRead(request.signal,owner));
      if(!response.ok){await responseJson(response);return;}
      if(inWecom()){
        // 前面只确认了文件可以下载，内容交给下载地址
        await response.body?.cancel();
        window.location.assign(`/api/ai-files/${encodeURIComponent(file.id)}/download?actor=${encodeURIComponent(owner)}`);
        return;
      }
      const blob=await response.blob();if(request.signal.aborted)return;const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=fileName(file.path);link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);setDownloaded(ids=>[...ids,file.id]);
    }catch(error){if(!request.signal.aborted&&!onAccessLost(error)){failedDownload.current=file;setError(fileError(error));}}finally{if(!request.signal.aborted)setDownloading(null);downloadRequest.current=null;}
  };
  // 卡片在回复下方时，让正文里的文件链接走同一个下载
  const registerFiles=useContext(ReplyFilesSetter);
  const downloadLatest=useRef(download);downloadLatest.current=download;
  useEffect(()=>{
    if(!registerFiles)return;
    registerFiles({paths:rows.map(file=>file.path),download:path=>{
      const file=rows.filter(row=>row.path===path).sort((a,b)=>b.version-a.version)[0];
      if(file)void downloadLatest.current(file);
    }});
    return()=>registerFiles(null);
  },[registerFiles,rows]);
  const saveSkill=async(file:FileVersion)=>{
    if(downloading)return;setDownloading(file.id);setError('');setNotice('');
    try{await fetchJson('/api/skills/from-file/'+file.id,{method:'POST',headers:workspaceHeaders(owner)});setSavedSkills(ids=>[...ids,file.id]);setNotice('已保存到技能库。');}
    catch(error){if(!onAccessLost(error))setError(fileError(error));}finally{setDownloading(null);}
  };
  const [previewId,setPreviewId]=useState<string|null>(null);const [previewView,setPreviewView]=useState<'预览'|'改动'>('预览');
  const visible=files??rows;
  const preview=visible.find(file=>file.id===previewId);
  const previewUrl=`/api/ai-files/${previewId}/preview?actor=${owner}`;
  const downloadLabel=(done:boolean)=>done?'已下载，再次下载':'下载';
  const downloadButton=(file:FileVersion)=>{
    const done=downloaded.includes(file.id);const label=downloadLabel(done);
    return <button type="button" className={done?'icon-button is-downloaded':'icon-button'} disabled={!!downloading}
      aria-label={`${label} ${file.path} v${file.version}`} data-tooltip={label} onClick={()=>void download(file)}>
      {downloading===file.id?<LoaderCircle size={16} className="composer__busy"/>:done?<Check size={16}/>:<Download size={16}/>}
    </button>;
  };
  return <>{(visible.length>0||!!folders)&&<ul className="workspace-file-downloads">{folders}{visible.map(file=>{
    const format=file.validation.format;
    const isSaved=savedSkills.includes(file.id);
    const saveLabel=isSaved?'已保存':'保存技能';
    const destinations=(['聊天','工作'] as const).map(target=>({value:target,label:'用于新'+target,disabled:selectionDisabled||(target==='工作'&&!workEnabled)}));
    const openPreview=()=>{setPreviewView('预览');setPreviewId(file.id);};
    const fileLabel=`${file.path} v${file.version}`;
    const selectFile=(action:string)=>{if(action==='聊天'||action==='工作')onSelect?.(file,action);};
    const canSave=skills&&file.kind==='artifact'&&(format==='skill'||fileName(file.path)==='SKILL.md');
    const suffix=file.path.match(/\.[^./]+$/)?.[0]??'';
    const glyph=<LibraryIcon name={fileGlyph(format||suffix.slice(1))}/>;
    const Tile=format==='skill'?'span':'button';
    const project=projectNames&&((file.project_id&&projectNames.get(file.project_id))||'未关联项目');
    return <li key={file.id} data-format={format}>
      {compact?<Tile className="library-tile" title={`${file.path} · ${versionLabel(file)}`} onClick={Tile==='button'?openPreview:undefined}>
        {glyph}<span>{file.path}</span>{(file.version>1||project)&&<small>{[file.version>1&&`v${file.version}`,project].filter(Boolean).join(' · ')}</small>}
      </Tile>:<><i className="file-type-icon" aria-hidden="true">{glyph}</i>
      <span title={file.path}>{file.path}<small>{versionLabel(file)}{project&&` · ${project}`}{files&&<time dateTime={file.created_at}> · {new Date(file.created_at).toLocaleString('zh-CN')}</time>}</small></span>
      {file.changes&&<button type="button" className="file-change-mark" aria-haspopup="dialog" aria-label={`查看改动 ${fileLabel}：新增 ${file.changes.added} 行，删除 ${file.changes.removed} 行`} data-tooltip={`和 v${file.version-1} 相比的改动`}
        onClick={()=>{setPreviewView('改动');setPreviewId(file.id);}}>改动{file.changes.added>0&&<span data-op="added">+{file.changes.added}</span>}{file.changes.removed>0&&<span data-op="removed">−{file.changes.removed}</span>}</button>}</>}
      {compact?<WorkbenchOptionMenu className="workspace-file-menu" side="right" label={`更多操作：${fileLabel}`} value=""
        display={<MoreHorizontal size={16}/>}
        options={[
          ...(format!=='skill'?[{value:'preview',label:'预览'}]:[]),
          {value:'download',label:downloadLabel(downloaded.includes(file.id)),disabled:!!downloading},
          ...(onHistory&&file.version>1?[{value:'history',label:'历史版本'}]:[]),
          {value:'use',label:'选用',disabled:selectionDisabled,children:destinations},
          ...(canSave?[{value:'save',label:saveLabel,disabled:!!downloading||isSaved}]:[]),
        ]}
        onSelect={action=>{
          if(action==='history')onHistory?.(file);
          if(action==='preview')openPreview();
          if(action==='download')void download(file);
          selectFile(action);
          if(action==='save')void saveSkill(file);
        }}/>:<>{canSave&&
        <button type="button" className="secondary-button" disabled={!!downloading||isSaved} onClick={()=>void saveSkill(file)}>{saveLabel}</button>}
      {onSelect&&<WorkbenchOptionMenu className="file-use" side="right" label={`选用 ${fileLabel}`} value="" display="选用" options={destinations} onSelect={selectFile}/>}
      {format!=='skill'&&<button type="button" className="icon-button" data-tooltip="预览" aria-haspopup="dialog"
        aria-label={`预览 ${fileLabel}`} onClick={openPreview}><Eye size={16}/></button>}
      {downloadButton(file)}</>}
    </li>;
  })}</ul>}
  {preview&&<Drawer expandable title={preview.path} className={"file-reader "+preview.validation.format} label={versionLabel(preview)} closeLabel="关闭预览" onClose={()=>setPreviewId(null)}
    titleAction={<><a className="icon-button" href={previewUrl} target="_blank" rel="noopener noreferrer" title="在新窗口打开"><ArrowUpRight size={16}/></a>{downloadButton(preview)}</>}>
    {error&&<p role="alert">{error}</p>}
    {preview.changes&&<div className="file-reader-views"><SegmentedControl label="查看方式" value={previewView} options={['预览','改动'] as const} onChange={setPreviewView}/></div>}
    {preview.changes&&previewView==='改动'?<FileChanges key={preview.id} owner={owner} file={preview} onAccessLost={onAccessLost}/>:<PreviewFrame key={previewUrl} url={previewUrl} file={preview}/>}
  </Drawer>}
  {error&&<p role="alert" className="workspace-file-error">{error}<button className="secondary-button" onClick={()=>{if(failedDownload.current)void download(failedDownload.current);else setAttempt(x=>x+1);}}>重试</button></p>}{notice&&<p className="workspace-file-help" role="status">{notice}</p>}</>;
}

