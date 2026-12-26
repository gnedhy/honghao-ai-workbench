// 节点和提交验收的附件：选、拖、粘贴都马上传，保存时只带编号。
import {lazy,Suspense,useRef,useState,type ClipboardEvent,type DragEvent} from 'react';
import {Paperclip,X} from 'lucide-react';
import {uploadWorkFile,workFileUrl,type WorkFile} from '../api';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {toast} from '../components/Toaster';
const ImagePreview=lazy(()=>import('../chat/ImagePreview'));
const LIMIT=10,EXTENSIONS='.png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.pptx,.md,.txt,.csv,.zip';
type Item=WorkFile&{waiting?:boolean};
const sizeText=(bytes:number)=>bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.max(1,Math.round(bytes/1024))+' KB';

export function FileList({files,onRemove}:{files:Item[];onRemove?:(id:string)=>void}) {
 const [shown,setShown]=useState<WorkFile|null>(null);
 const pictures=files.filter(file=>file.image&&!file.waiting).map(file=>({src:workFileUrl(file.id),alt:file.name}));
 return files.length?<><ul className="wm-files">{files.map(file=><li key={file.id}><LibraryIcon name={fileGlyph(file.name.split('.').pop()??'')} size={20}/>
  {file.waiting?<span>{file.name}</span>:file.image?<button type="button" onClick={()=>setShown(file)}>{file.name}</button>:<a href={workFileUrl(file.id,true)} download={file.name}>{file.name}</a>}
  <small>{file.waiting?'正在上传':sizeText(file.size)}</small>
  {onRemove&&<button type="button" className="icon-button" aria-label={'移除 '+file.name} onClick={()=>onRemove(file.id)}><X size={14} strokeWidth={1.75}/></button>}</li>)}</ul>
  {shown&&<Suspense fallback={null}><ImagePreview src={workFileUrl(shown.id)} alt={shown.name} images={pictures} onClose={()=>setShown(null)}/></Suspense>}</>:null;
}
/** 一处能加附件的地方。take 给出已传好的并清空。 */
export function useFiles(task:string,initial:WorkFile[]=[]) {
 const [items,setItems]=useState<Item[]>(initial),next=useRef(0),picker=useRef<HTMLInputElement>(null);
 function add(list:Iterable<File>) {
  const files=[...list],room=LIMIT-items.length;
  if(files.length>room)toast('一次最多 '+LIMIT+' 个附件。',{tone:'info'});
  for(const file of files.slice(0,Math.max(0,room))) {
   const id='waiting-'+next.current++;
   setItems(all=>[...all,{id,name:file.name,size:file.size,image:false,waiting:true}]);
   uploadWorkFile(task,file).then(saved=>setItems(all=>all.map(item=>item.id===id?saved:item)),(error:Error)=>{setItems(all=>all.filter(item=>item.id!==id));toast(file.name+'没有传上：'+error.message,{tone:'error'});});
  }
 }
 const take=(event:DragEvent|ClipboardEvent,data:DataTransfer|null)=>{if(data?.files.length){event.preventDefault();event.stopPropagation();add(data.files);}};
 return {items,ready:items.filter(item=>!item.waiting),busy:items.some(item=>item.waiting),setItems,remove:(id:string)=>setItems(all=>all.filter(item=>item.id!==id)),
  zone:{onDragOver:(event:DragEvent)=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();},onDrop:(event:DragEvent)=>take(event,event.dataTransfer),onPaste:(event:ClipboardEvent)=>take(event,event.clipboardData)},
  button:<><button type="button" className="icon-button" aria-label="添加附件" data-tooltip="添加附件" onClick={()=>picker.current?.click()}><Paperclip size={16} strokeWidth={1.75}/></button>
   <input ref={picker} type="file" multiple hidden accept={EXTENSIONS} aria-label="选择附件" onChange={event=>{add(event.target.files??[]);event.target.value='';}}/></>};
}
