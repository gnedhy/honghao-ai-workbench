import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {PillMenu} from '../components/MoreMenu';
import {ProjectMark} from '../components/ProjectMark';
import {useBackStep} from '../components/backStep';
import {toast} from '../components/Toaster';
import {Check,Plus,Upload,X} from '../icons';
import {lessMotion} from '../motion';
import type {Project} from '../types';
import {sizeText} from './fileFacts';
import {goes,type LibraryUpload,type UploadRow} from './libraryUpload';
import './filePreview.css';
import './uploadCard.css';

const glyphOf=(path:string)=>fileGlyph(path.split('.').pop()??'');
function note(row:UploadRow){
  if(row.blocked)return row.blocked;
  if(row.error)return row.error;
  if(row.saved)return '已上传';
  if(row.progress!==null)return '正在上传';
  return row.same?'已经有同名的文件':sizeText(row.file.size);
}

export async function readDropped(items:DataTransferItemList){
  const roots=Array.from(items,item=>({entry:item.webkitGetAsEntry?.(),file:item.getAsFile()})),files:{file:File;path:string}[]=[];
  const walk=async(entry:FileSystemEntry,path:string):Promise<void>=>{
    if(entry.isFile){files.push({file:await new Promise<File>((resolve,reject)=>(entry as FileSystemFileEntry).file(resolve,reject)),path});return;}
    const reader=(entry as FileSystemDirectoryEntry).createReader();
    for(;;){const children=await new Promise<FileSystemEntry[]>((resolve,reject)=>reader.readEntries(resolve,reject));if(!children.length)break;for(const child of children)await walk(child,path+'/'+child.name);}
  };
  for(const {entry,file} of roots){if(entry)await walk(entry,entry.name);else if(file)files.push({file,path:file.name});}
  return files;
}

/** 上传卡片：贴着底部的搜索框，选好、看清有没有问题，再传。 */
export function UploadCard({upload,projects,pick}:{upload:LibraryUpload;projects:Project[];pick:()=>void}){
  const {rows,open,running,target,limits}=upload,card=useRef<HTMLElement>(null),list=useRef<HTMLUListElement>(null);
  // 关掉时内容要留到动画走完，留的是最后一次打开时的样子
  const [shown,setShown]=useState(open),[leaving,setLeaving]=useState(false);
  if(open&&(!shown||leaving)){setShown(true);setLeaving(false);}
  if(!open&&shown&&!leaving)setLeaving(true);
  useEffect(()=>{if(!leaving)return;const timer=setTimeout(()=>{setShown(false);setLeaving(false);},lessMotion()?0:160);return()=>clearTimeout(timer);},[leaving]);
  const held=useRef(rows);if(open)held.current=rows;
  useBackStep(open&&!running,upload.hide);
  useLayoutEffect(()=>{if(open)card.current?.querySelector<HTMLElement>('.upload-card__drop')?.focus({preventScroll:true});},[open]);
  useLayoutEffect(()=>{list.current?.scrollTo(0,9e4);},[rows.length]);
  useEffect(()=>{
    if(!open||running)return;
    const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented&&!document.querySelector('dialog[open],[popover]:popover-open')){event.preventDefault();upload.hide();}};
    document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);
  });
  if(!shown)return null;
  const all=open?rows:held.current,ready=all.filter(goes),failed=all.some(row=>row.error),project=projects.find(row=>row.id===target);
  const options=[{value:'',label:'没归项目',icon:<LibraryIcon size={18}/>},...projects.filter(row=>!row.removed).map(row=>({value:row.id,label:row.title,icon:<ProjectMark icon={row.icon} color={row.color}/>}))];
  const total=all.filter(row=>!row.blocked&&(!row.same||row.newVersion)).length;
  return <section ref={card} className="upload-card" role="dialog" aria-label="上传文件" data-leaving={leaving||undefined} inert={leaving}>
    <header><b>上传到</b>
      <PillMenu label="上传到哪个项目" value={target??''} text={project?.title??'没归项目'} icon={project?<ProjectMark icon={project.icon} color={project.color}/>:<LibraryIcon size={18}/>} options={options} disabled={running} onSelect={id=>upload.setTarget(id||null)}/>
      <button type="button" className="upload-card__tool" aria-label="关闭" disabled={running} onClick={upload.hide}><X size={18}/></button></header>
    {all.length>0&&<ul ref={list}>{all.map(row=><li key={row.id} data-blocked={row.blocked?'':undefined} data-ask={row.same&&!running&&!row.blocked&&!row.saved?'':undefined}>
      <LibraryIcon name={glyphOf(row.path)} size={28}/>{/* ds-allow: 文件图标 28，照定稿 */}
      <span><b title={row.path}>{row.path}</b><small data-bad={row.blocked||row.error?'':undefined}>{note(row)}</small>
        {row.progress!==null&&!row.saved&&<i className="upload-card__bar" role="progressbar" aria-label={`${row.path} 上传进度`} aria-valuenow={Math.round(row.progress*100)} aria-valuemin={0} aria-valuemax={100}><u style={{width:`${row.progress*100}%`}}/></i>}</span>
      {row.saved?<Check size={20} className="upload-card__ok"/>
        :row.same&&!running&&!row.blocked?<div className="pill-switch" role="group" aria-label={`${row.path} 怎么处理`}><button type="button" aria-pressed={row.newVersion} onClick={()=>upload.choose(row.id,true)}>存成新版本</button><button type="button" aria-pressed={!row.newVersion} onClick={()=>upload.choose(row.id,false)}>不传</button></div>
        :!running&&<button type="button" className="upload-card__tool" aria-label={`拿掉${row.path}`} onClick={()=>upload.remove(row.id)}><X size={18}/></button>}
    </li>)}</ul>}
    {!running&&<button type="button" className="upload-card__drop" data-small={all.length?'':undefined} disabled={!limits} onClick={pick}>{all.length?<><Plus size={16}/>再选几个</>:<><Upload size={24}/><span className="for-mouse">选文件，或拖到这里</span><span className="for-touch">选文件</span></>}</button>}
    {!all.length&&<p>{limits?`Word、Excel、PPT、PDF、图片、网页和文字文件都能传。每个最大 ${Math.round(limits.file_bytes/1e6)} MB，一次最多 ${limits.batch_files} 个。`:'正在读上传要求…'}</p>}
    {all.length>0&&<footer>
      <button type="button" onClick={running?()=>{upload.stop();toast('已停下，传好的留着',{tone:'info'});}:upload.clear}>{running?'停下':'取消'}</button>
      <button type="button" className="is-main" disabled={running||!ready.length} onClick={()=>void upload.send()}>{running?`正在上传 ${all.filter(row=>row.saved).length} / ${total}`:failed&&ready.length?`再试 ${ready.length} 个`:ready.length?`上传 ${ready.length} 个`:'没有能传的'}</button>
    </footer>}
  </section>;
}
