import {useEffect,useEffectEvent,useRef,useState} from 'react';
import {fetchJson,responseJson,workspaceHeaders,workspaceJson,workspaceRead} from '../api';
import {createClientId} from '../clientId';
import type {FileVersion} from './fileVersions';

export type UploadLimits={file_bytes:number;batch_bytes:number;batch_files:number;extensions:string[]};
export type UploadRow={
  id:string;path:string;file:File;
  /** 传不了的原因：格式不对、太大 */
  blocked:string|null;
  /** 要传到的地方已经有同名文件；newVersion 为真时存成它的新版本，为假时不传 */
  same:boolean;newVersion:boolean;
  progress:number|null;error:string|null;saved:FileVersion|null;
};
type Batch={manifest:{files:{id:string;status:'pending'|'saved'|'failed';file:FileVersion|null;error:string|null}[]}};
const said=(error:unknown)=>error instanceof Error&&error.message?error.message:'没传上去，再试一次';
export const goes=(row:UploadRow)=>!row.blocked&&!row.saved&&(!row.same||row.newVersion);

function put(url:string,file:File,owner:string,signal:AbortSignal,onProgress:(share:number)=>void){
  return new Promise<Batch>((resolve,reject)=>{
    const request=new XMLHttpRequest();request.open('PUT',url);
    for(const [name,value] of Object.entries({...workspaceHeaders(owner),'Content-Type':'application/octet-stream'}))request.setRequestHeader(name,value);
    request.upload.onprogress=event=>{if(event.lengthComputable)onProgress(event.loaded/event.total);};
    request.onload=()=>responseJson<Batch>(new Response(request.responseText,{status:request.status,headers:{'Content-Type':'application/json'}})).then(resolve,reject);
    request.onerror=()=>reject(Error('没传上去，网断了一下'));
    request.onabort=()=>reject(new DOMException('stopped','AbortError'));
    signal.addEventListener('abort',()=>request.abort(),{once:true});
    request.send(file);
  });
}

/** 直接传进自己的项目，同名的存成新版本 */
export async function addProjectFile(project:string,file:File,owner:string){
  const id=createClientId(),batch=await fetchJson<Batch>('/api/ai-files/uploads',workspaceJson('POST',{id,project_id:project,files:[{path:file.name,size:file.size}],append_versions:true},owner));
  const slot=(await put(`/api/ai-files/uploads/${id}/${batch.manifest.files[0].id}`,file,owner,new AbortController().signal,()=>{})).manifest.files[0];
  if(!slot.file)throw Error(slot.error??'再试一次');
}

/** 资料库的上传：先选好、看清有没有问题，再传。离开资料库再回来，没传的还在。 */
export function useLibraryUpload(owner:string,active:boolean,onLost:(error:unknown)=>boolean){
  const [rows,setRows]=useState<UploadRow[]>([]),[open,setOpen]=useState(false),[running,setRunning]=useState(false);
  const [target,setTarget]=useState<string|null>(null),[limits,setLimits]=useState<UploadLimits|null>(null);
  /** 刚传好的一批：资料库据此跳过去并闪一下 */
  const [arrived,setArrived]=useState<{project:string|null;files:FileVersion[]}|null>(null);
  /** 每传完一轮加一，没全传上去时列表也要更新 */
  const [revision,setRevision]=useState(0);
  const work=useRef<AbortController|null>(null),keys=useRef(new Map<string,string>()),lost=useRef(onLost);
  useEffect(()=>{lost.current=onLost;});
  useEffect(()=>{setRows([]);setOpen(false);setArrived(null);keys.current.clear();return()=>work.current?.abort();},[owner]);
  useEffect(()=>{
    if(!active||limits)return;
    const stop=new AbortController();
    void fetchJson<UploadLimits>('/api/ai-files/limits',workspaceRead(stop.signal,owner)).then(setLimits).catch(error=>{if(!stop.signal.aborted)lost.current(error);});
    return()=>stop.abort();
  },[active,owner,limits]);
  // 连着加两次时，第二次要看得到第一次刚加的
  const now=useRef(rows);useEffect(()=>{now.current=rows;},[rows]);
  const change=(id:string,part:Partial<UploadRow>)=>setRows(all=>all.map(row=>row.id===id?{...row,...part}:row));
  // 目的地换了、加了文件，都要重新看有没有同名的
  const asked=rows.map(row=>row.id).join();
  const check=useEffectEvent(async(signal:AbortSignal)=>{
    const waiting=rows.filter(row=>!row.blocked&&!row.saved);if(running||!waiting.length)return;
    try{
      const result=await Promise.all(waiting.map(async row=>{
        const query=new URLSearchParams({kind:'original',limit:'100',q:row.path});
        if(target)query.set('project_id',target);else query.set('unassigned','true');
        const found=await fetchJson<FileVersion[]>('/api/ai-files?'+query,workspaceRead(signal,owner));
        return [row.id,found.some(file=>file.path.toLowerCase()===row.path.toLowerCase())] as const;
      }));
      if(signal.aborted)return;
      const same=new Map(result);setRows(all=>all.map(row=>same.has(row.id)?{...row,same:same.get(row.id)!}:row));
    }catch(error){if(!signal.aborted)onLost(error);}
  });
  useEffect(()=>{if(!open)return;const stop=new AbortController();void check(stop.signal);return()=>stop.abort();},[asked,target,open,owner]);
  /** 返回因为一次放不下而没放进来的个数 */
  const add=(files:{file:File;path:string}[])=>{
    // 正在传的那一批留着原样，传完才一起收起
    const next=now.current.filter(row=>!row.saved||work.current);let left=0;
    for(const {file,path} of files){
      if(next.some(row=>row.path===path))continue;
      if(limits&&next.filter(row=>!row.blocked).length>=limits.batch_files){left++;continue;}
      const blocked=!limits?null:!limits.extensions.some(ext=>path.toLowerCase().endsWith(ext))?'这种格式传不了':file.size>limits.file_bytes?`超过 ${Math.round(limits.file_bytes/1e6)} MB，传不了`:file.size===0?'是空的，传不了':null;
      next.push({id:createClientId(),path,file,blocked,same:false,newVersion:true,progress:null,error:null,saved:null});
    }
    now.current=next;setRows(next);return left;
  };
  const start=(project:string|null)=>{if(!rows.some(row=>!row.saved))setTarget(project);setOpen(true);};
  const send=async()=>{
    const queue=rows.filter(goes);if(work.current||!queue.length)return;
    const stop=new AbortController();work.current=stop;setRunning(true);
    setRows(all=>all.map(row=>goes(row)?{...row,error:null,progress:0}:row));
    const files:FileVersion[]=rows.flatMap(row=>row.saved??[]);let failed=false,gone=false;
    for(const row of queue){
      // 每个文件自己一批，同一批重试时用同一个编号，服务器不会存两份
      const id=keys.current.get(row.id)??createClientId();keys.current.set(row.id,id);
      try{
        let batch=await fetchJson<Batch>('/api/ai-files/uploads',{...workspaceJson('POST',{id,project_id:target,files:[{path:row.path,size:row.file.size}],append_versions:row.same&&row.newVersion},owner),signal:stop.signal});
        if(batch.manifest.files[0].status!=='saved')batch=await put(`/api/ai-files/uploads/${id}/${batch.manifest.files[0].id}`,row.file,owner,stop.signal,share=>change(row.id,{progress:share}));
        const slot=batch.manifest.files[0];if(!slot.file)throw Error(slot.error??'没传上去，再试一次');
        files.push(slot.file);change(row.id,{saved:slot.file,progress:1});
      }catch(error){
        if(stop.signal.aborted)break;
        if(lost.current(error)){gone=true;break;}
        failed=true;const message=said(error);
        // 服务器说有同名的：换成让人选，要不要存成新版本
        if(message.includes('同名')){keys.current.delete(row.id);change(row.id,{same:true,progress:null,error:null});}
        else change(row.id,{error:message,progress:null});
      }
    }
    work.current=null;setRunning(false);if(files.length)setRevision(n=>n+1);
    setRows(all=>all.map(row=>row.saved||row.progress===null?row:{...row,progress:null}));
    if(stop.signal.aborted||failed||gone)return;
    // 传的时候又加进来的，留在卡片上接着传
    const sent=new Set(queue.map(row=>row.id)),more=now.current.filter(row=>!row.saved&&!sent.has(row.id));
    setOpen(more.length>0);setRows(more);keys.current.clear();setArrived({project:target,files});
  };
  return {
    rows,open,running,target,limits,arrived,revision,add,start,send,
    choose:(id:string,newVersion:boolean)=>{keys.current.delete(id);change(id,{newVersion});},
    setTarget:(project:string|null)=>{keys.current.clear();setTarget(project);},
    remove:(id:string)=>setRows(all=>all.filter(row=>row.id!==id)),
    stop:()=>work.current?.abort(),
    hide:()=>{setRows(all=>all.filter(row=>!row.saved));setOpen(false);},
    clear:()=>{setRows([]);setOpen(false);keys.current.clear();},
    pending:rows.some(row=>!row.saved),busy:running,
  };
}
export type LibraryUpload=ReturnType<typeof useLibraryUpload>;
