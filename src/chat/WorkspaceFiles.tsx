import {ModuleAccess} from '../moduleAccess';
import {useContext,useCallback,useEffect,useRef,useState} from 'react';
import {toast} from '../components/Toaster';
import {createClientId} from '../clientId';
import {fetchJson,workspaceRead,workspaceJson} from '../api';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {LoaderCircle,X} from '../icons';
import {lessMotion} from '../motion';
import {onDemand} from '../components/onDemand';
import {PlusMenu,type PlusActions} from './PlusMenu';
import {fileError,type FileVersion} from './fileVersions';

type Limits={file_bytes:number;batch_bytes:number;batch_files:number;extensions:string[]};
export type Entry={id:string;path:string;local?:File;version?:FileVersion;error?:string};
type Batch={id:string;manifest:{files:{id:string;path:string;status:'pending'|'saved'|'failed';file:FileVersion|null;error:string|null}[]}};
const fileName=(path:string)=>path.split('/').pop()!;


export function useWorkspaceFiles(binding:string,owner:string,projectId:string|null,onAccessLost:(error:unknown)=>boolean) {
  const {library:allowed}=useContext(ModuleAccess);
  binding += '/'+allowed;
  const [storedEntries,setEntries]=useState<Entry[]>([]);
  const storedBinding=useRef(binding);const entries=storedBinding.current===binding?storedEntries:[];
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [limits,setLimits]=useState<Limits|null>(null);
  const [reading,setReading]=useState(false);
  const [previewId,setPreviewId]=useState<string|null>(null);
  const controller=useRef<AbortController|null>(null);
  const batch=useRef<{body:{id:string;project_id:string|null;files:{path:string;size:number}[];append_versions:boolean};entryIds:string[]}|null>(null);
  const live=useRef(binding);live.current=binding;
  const isCurrent=()=>live.current===binding;
  const working=useRef(false);const files=useRef<HTMLInputElement>(null);
  useEffect(()=>{storedBinding.current=binding;setEntries([]);setError('');setBusy(false);setReading(false);batch.current=null;return ()=>controller.current?.abort();},[binding]);
  useEffect(()=>()=>{live.current='';controller.current?.abort();},[]);
  useEffect(()=>{
    // 输入框里选文件就直接上传，所以先读好上传要求
    if(!allowed)return;
    const request=new AbortController();setError('');
    void fetchJson<Limits>('/api/ai-files/limits',workspaceRead(request.signal,owner))
      .then(rules=>{if(!request.signal.aborted)setLimits(rules);})
      .catch(error=>{if(!request.signal.aborted&&!onAccessLost(error))setError(fileError(error));});
    return()=>request.abort();
  },[allowed,owner,onAccessLost]);
  const pending=entries.filter(row=>row.local&&!row.version);
  const pendingBytes=pending.reduce((sum,row)=>sum+row.local!.size,0);
  const select=(picked:{file:File;path:string}[])=>{
    if(!limits||!picked.length)return;
    // 同一个文件（名字、大小、修改时间都一样）只挂一份；改过再选的照常加
    const has=(file:File,path:string)=>entries.some(row=>row.path===path&&row.local?.size===file.size&&row.local.lastModified===file.lastModified),chosen=picked.filter(({file,path})=>!has(file,path));
    if(chosen.length<picked.length)toast(picked.length-chosen.length===1?`「${fileName(picked.find(({file,path})=>has(file,path))!.path)}」已经加过了`:`${picked.length-chosen.length} 个文件已经加过了`,{tone:'info'});
    if(!chosen.length)return;
    if(pending.length+chosen.length>limits.batch_files||pendingBytes+chosen.reduce((n,row)=>n+row.file.size,0)>limits.batch_bytes)throw Error('这次选得太多或太大，少选几个再传');
    const paths=new Set(pending.map(row=>row.path));
    for(const {file,path} of chosen){
      if(!limits.extensions.some(ext=>path.toLowerCase().endsWith(ext)))throw Error(`「${fileName(path)}」传不了，这里不收这种格式`);
      if(file.size>limits.file_bytes)throw Error(`「${fileName(path)}」超过 ${Math.round(limits.file_bytes/1e6)} MB，传不了`);
      if(paths.has(path))throw Error(`${path}：本批已选择同名文件。`);
      paths.add(path);
    }
    batch.current=null;setError('');
    setEntries(current=>[...current,...chosen.map(({file,path})=>({id:createClientId(),path,local:file}))]);
  };
  const choose=(chosen:FileList|File[]|null)=>{
    if(!chosen||working.current)return;
    try{select(Array.from(chosen,file=>({file,path:file.webkitRelativePath||file.name})));}catch(error){setError(fileError(error));toast(fileError(error),{tone:'error'});}
  };
  const drop=async(items:DataTransferItemList)=>{
    if(working.current||!limits)return;
    const roots=Array.from(items,item=>({entry:item.webkitGetAsEntry?.(),file:item.getAsFile()}));
    working.current=true;setReading(true);setError('');
    const chosen:{file:File;path:string}[]=[];let bytes=0;
    const add=(file:File,path:string)=>{bytes+=file.size;if(chosen.length>=limits.batch_files||bytes>limits.batch_bytes)throw Error('这次选得太多或太大，少选几个再传');chosen.push({file,path});};
    const walk=async(entry:FileSystemEntry,path:string):Promise<void>=>{
      if(!isCurrent())return;
      if(entry.isFile){add(await new Promise<File>((resolve,reject)=>(entry as FileSystemFileEntry).file(resolve,reject)),path);return;}
      const reader=(entry as FileSystemDirectoryEntry).createReader();
      for(;;){const children=await new Promise<FileSystemEntry[]>((resolve,reject)=>reader.readEntries(resolve,reject));if(!children.length)break;for(const child of children)await walk(child,path+'/'+child.name);}
    };
    try{
      for(const {entry,file} of roots){if(entry)await walk(entry,entry.name);else if(file)add(file,file.name);}
      if(isCurrent()){if(!chosen.length)throw Error('没有可上传的文件。');select(chosen);}
    }catch(error){if(isCurrent()){setError(fileError(error));toast(fileError(error),{tone:'error'});}}
    finally{working.current=false;if(isCurrent())setReading(false);}
  };
  const upload=async()=>{
    if(working.current||!pending.length)return;
    working.current=true;setBusy(true);setError('');
    const request=new AbortController();controller.current=request;
    const current=batch.current??{body:{id:createClientId(),project_id:projectId,files:pending.map(e=>({path:e.path,size:e.local!.size})),append_versions:false},entryIds:pending.map(e=>e.id)};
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
      for(const [index,slot] of result.manifest.files.entries()){
        if(slot.status==='saved')continue;
        const entry=pending.find(row=>row.id===current.entryIds[index]);if(!entry?.local)continue;
        try{
          result=await fetchJson<Batch>(`/api/ai-files/uploads/${current.body.id}/${slot.id}`,{...options,method:'PUT',headers:{...options.headers,'Content-Type':'application/octet-stream'},body:entry.local});show(result);
        }catch(error){
          if(request.signal.aborted||onAccessLost(error))throw error;
          if(isCurrent()){setEntries(rows=>rows.map(row=>row.id===entry.id?{...row,error:fileError(error)}:row));toast(`「${fileName(entry.path)}」没传上去。${fileError(error)}`,{tone:'error'});}
        }
      }
    }catch(error){if(isCurrent()&&!onAccessLost(error)){
      const message=request.signal.aborted?'停下了，已经传好的都在':fileError(error);
      setError(message);if(!request.signal.aborted)toast('文件没传上去。'+message,{tone:'error'});
      // 输入框里的胶囊靠自身状态提示失败，避免一直显示「上传中」
      setEntries(rows=>rows.map(row=>row.local&&!row.version&&!row.error?{...row,error:message}:row));
    }}
    finally{working.current=false;controller.current=null;if(isCurrent())setBusy(false);}
  };
  const clear=()=>{if(isCurrent()){setEntries([]);batch.current=null;setError('');}};
  const remove=(id:string)=>{if(!working.current){batch.current=null;setEntries(rows=>rows.filter(row=>row.id!==id));}};
  // 输入框里选好文件就直接上传，状态显示在胶囊上
  const uploadRef=useRef(upload);uploadRef.current=upload;
  useEffect(()=>{
    // 拖入的文件夹读完（reading 结束）后再开始上传
    if(!reading&&!working.current&&storedBinding.current===binding&&storedEntries.some(row=>row.local&&!row.version&&!row.error))void uploadRef.current();
  },[storedEntries,binding,reading]);
  // 新加的在最后面，滑过去让人看到
  const rail=useRef<HTMLDivElement>(null),failures=entries.filter(row=>row.error).length;
  useEffect(()=>{rail.current?.scrollTo({left:rail.current.scrollWidth,behavior:lessMotion()?'instant':'smooth'});},[entries.length,failures]);
  // 输入框里的一排文件：状态、预览、再试、拿掉；正在传时先不能拿掉
  const chips=entries.length>0&&<div className="composer-files" ref={rail}>{entries.map(row=>{
    const name=row.path.split('/').pop()!,state=row.version?'saved':row.error?'failed':busy?'uploading':'waiting';
    return <span key={row.id} data-state={state}>{row.version||row.error?<LibraryIcon name={fileGlyph(extensionOf(row.path))} size={20}/>:<LoaderCircle size={16} role="status" aria-label="正在上传"/>}
      {canPreview(row)?<button type="button" className="composer-files__name" title={row.path} aria-label={`预览${name}`} onClick={()=>setPreviewId(row.id)}>{name}</button>:<span className="composer-files__name" title={row.error?`${row.path}：${row.error}`:row.path}>{name}</span>}
      {state==='failed'&&<button type="button" className="composer-files__again" title="没传上去，点一下再试" disabled={busy} onClick={()=>{setEntries(rows=>rows.map(item=>item.id===row.id?{...item,error:undefined}:item));}}>再试</button>}
      <button type="button" className="composer-files__drop" aria-label={`拿掉${name}`} disabled={busy} onClick={()=>remove(row.id)}><X size={14}/></button></span>;})}</div>;
  const pick=()=>{if(!limits){toast('正在准备，过几秒再传',{tone:'info'});return;}files.current?.click();};
  const selectSaved=useCallback((chosen:FileVersion[])=>{if(working.current)return;batch.current=null;setEntries(rows=>[...rows,...chosen.filter(file=>!rows.some(row=>row.version?.id===file.id)).map(file=>({id:createClientId(),path:file.path,version:file}))]);},[]);
  const uploading=busy||reading;
  const pickers=<input ref={files} type="file" multiple hidden accept={limits?.extensions.join(',')} onChange={e=>{choose(e.target.files);e.target.value='';}}/>;
  const restore=useCallback((rows:Entry[])=>setEntries(rows),[]);
  return {entries,restore,busy:uploading,selectSaved,limits,error,pickers,openUpload:pick,
    pending:pending.length>0,dirty:entries.length>0,ids:entries.flatMap(e=>e.version?[e.version.id]:[]),clear,
    control:(disabled:boolean,actions?:PlusActions)=>(allowed||actions)&&<><PlusMenu owner={owner} off={disabled||busy} actions={actions} upload={allowed?pick:undefined}
      picked={entries.flatMap(row=>row.version?.id??[])} onPicked={file=>selectSaved([file])} onUnpicked={id=>{const row=entries.find(entry=>entry.version?.id===id);if(row)remove(row.id);}}/>{allowed&&pickers}</>,
    // 拖到聊天界面松开即添加：和选文件一样，放进输入框后直接上传
    /** 粘贴进来的截图都叫 image.png，按时间起名，连着贴几张也分得清 */
    pasteFiles:(list:File[])=>{if(working.current){toast('这批还在传，传完再贴',{tone:'info'});return;}if(!limits){toast('正在准备，过几秒再贴',{tone:'info'});return;}
      const at=new Date().toTimeString().slice(0,8).replaceAll(':','');choose(list.map((file,index)=>/^image\.\w+$/.test(file.name)?new File([file],`截图${at}${index?`-${index+1}`:''}.${file.name.split('.').pop()}`,{type:file.type}):file));},
    dropFiles:(items:DataTransferItemList)=>{if(working.current){toast('这批还在传，传完再拖进来',{tone:'info'});return;}if(!limits){toast('正在准备，过几秒再传',{tone:'info'});return;}void drop(items);},
    chips,
    panel:(()=>{const row=entries.find(entry=>entry.id===previewId);return row&&<ChipPreview file={row.version} local={row.local} path={row.path} owner={owner} onAccessLost={onAccessLost} onClose={()=>setPreviewId(null)}/>;})()};
}



// 输入框文件胶囊的预览来源：已上传的走预览接口；未上传的本地文件只有图片和 PDF 能直接在浏览器里看。
const extensionOf=(path:string)=>fileName(path).split('.').pop()?.toLowerCase()??'';
// 还没传完的本地文件只有图片和 PDF 能直接在浏览器里看
const canPreview=(row:Entry)=>row.version?row.version.validation.format!=='skill':Boolean(row.local)&&(fileGlyph(extensionOf(row.path))==='image'||extensionOf(row.path)==='pdf');
// 文件卡片和预览框用到才下载，不占首屏
export const FileVersions=onDemand(()=>import('./FileCards').then(module=>module.default));
const ChipPreview=onDemand(()=>import('./FileCards').then(module=>module.ChipPreview));
