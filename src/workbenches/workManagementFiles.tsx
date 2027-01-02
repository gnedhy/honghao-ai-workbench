// 节点和提交验收的附件：选、拖、粘贴都马上传，保存时只带编号。
import {lazy,Suspense,useRef,useState,type ClipboardEvent,type DragEvent} from 'react';
import {FileText,Paperclip,X} from '../icons';
import {uploadWorkFile,workFileUrl,type WorkFile} from '../api';
import {toast} from '../components/Toaster';
const ImagePreview=lazy(()=>import('../chat/ImagePreview'));
const LIMIT=10,EXTENSIONS='.png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.pptx,.html,.md,.txt,.csv,.zip';
type Item=WorkFile&{waiting?:boolean;/** 还没建任务，先留在页面上 */held?:boolean};
const sizeText=(bytes:number)=>bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.max(1,Math.round(bytes/1024))+' KB';

export function FileList({files,onRemove}:{files:Item[];onRemove?:(id:string)=>void}) {
 const [shown,setShown]=useState<WorkFile|null>(null);
 const pictures=files.filter(file=>file.image&&!file.waiting).map(file=>({src:workFileUrl(file.id),alt:file.name}));
 return files.length?<><ul className="wm-files">{files.map(file=><li key={file.id}><FileText size={18}/>
  {file.waiting||file.held?<span>{file.name}</span>:file.image?<button type="button" onClick={()=>setShown(file)}>{file.name}</button>:<a href={workFileUrl(file.id,true)} download={file.name}>{file.name}</a>}
  <small>{file.waiting?'正在上传':sizeText(file.size)}</small>
  {onRemove&&<button type="button" className="wm-files__off" aria-label={'移除 '+file.name} onClick={()=>onRemove(file.id)}><X size={14}/></button>}</li>)}</ul>
  {shown&&<Suspense fallback={null}><ImagePreview src={workFileUrl(shown.id)} alt={shown.name} images={pictures} onClose={()=>setShown(null)}/></Suspense>}</>:null;
}
/** 还能加几个；放不下的当场说。 */
export function fitFiles<T>(list:Iterable<T>,had:number) {
 const files=[...list],room=Math.max(0,LIMIT-had);
 if(files.length>room)toast(room?'一处最多 '+LIMIT+' 个文件，只加了前 '+room+' 个':'一处最多 '+LIMIT+' 个文件，先移除几个再加',{tone:'info'});
 return files.slice(0,room);
}
/** 一处能加附件的地方。had 是这里原来就有的个数。 */
export function useFiles(task:string,had=0) {
 const [items,setItems]=useState<Item[]>([]),next=useRef(0),picker=useRef<HTMLInputElement>(null);
 function add(list:Iterable<File>) {
  for(const file of fitFiles(list,had+items.length)) {
   const id='waiting-'+next.current++;
   setItems(all=>[...all,{id,name:file.name,size:file.size,image:false,waiting:true}]);
   uploadWorkFile(task,file).then(saved=>setItems(all=>all.map(item=>item.id===id?saved:item)),(error:Error)=>{setItems(all=>all.filter(item=>item.id!==id));toast(file.name+'没有传上：'+error.message,{tone:'error'});});
  }
 }
 const take=(event:DragEvent|ClipboardEvent,data:DataTransfer|null)=>{if(data?.files.length){event.preventDefault();event.stopPropagation();add(data.files);}};
 return {items,add,accept:EXTENSIONS,ready:items.filter(item=>!item.waiting),busy:items.some(item=>item.waiting),setItems,remove:(id:string)=>setItems(all=>all.filter(item=>item.id!==id)),
  zone:{onDragOver:(event:DragEvent)=>{if(event.dataTransfer.types.includes('Files'))event.preventDefault();},onDrop:(event:DragEvent)=>take(event,event.dataTransfer),onPaste:(event:ClipboardEvent)=>take(event,event.clipboardData)},
  button:<><button type="button" aria-label="加文件" data-tooltip="加文件" onClick={()=>picker.current?.click()}><Paperclip size={18}/></button>
   <input ref={picker} type="file" multiple hidden accept={EXTENSIONS} aria-label="选择附件" onChange={event=>{add(event.target.files??[]);event.target.value='';}}/></>};
}
