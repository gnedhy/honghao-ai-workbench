// 看一份附件：图片放大着连着看，其余在预览窗里打开。成果共享和团队项目共用。
import {useState,type ReactNode} from 'react';
import ImagePreview from './ImagePreview';
import {sizeText} from './fileFacts';
import './filePreview.css';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {Maximize} from '../icons';

export type Openable={id:string;name:string;size?:number;image?:boolean;/** 图片或下载地址 */src:string;/** 能在窗里看的地址；没有就只给下载 */view?:string;download?:string};
export const formatOf=(name:string)=>name.split('.').pop()??'';
function FilePane({file,onClose}:{file:Openable;onClose:()=>void}){
 const [ready,setReady]=useState(false),[full,setFull]=useState(false),glyph=fileGlyph(formatOf(file.name));
 return <DialogPane label={file.name} className="file-pane" full={full} onClose={onClose} header={close=><><LibraryIcon name={glyph} size={24}/><b title={file.name}>{file.name}</b>{file.size!=null&&<em>{sizeText(file.size)}</em>}<span className="pane__gap"/>
  <a className="pane-act" href={file.download??file.src} download={file.name}>下载</a><button type="button" className="pane-tool" aria-label={full?'退出全屏':'全屏'} title={full?'退出全屏':'全屏'} aria-pressed={full} onClick={()=>setFull(on=>!on)}><Maximize size={20}/></button><PaneClose onClick={close}/></>}>
  <div className="pane__body" data-format={glyph}>{!ready&&<p className="file-face__wait" role="status"><i className="pane-spin" aria-hidden="true"/>{glyph==='pptx'?'正在转成页面，第一次会慢一点':'正在打开'}</p>}
   <iframe src={file.view+'#embedded'} title={file.name} onLoad={()=>setReady(true)}/></div>
 </DialogPane>;
}
export function useFiles():[ReactNode,(file:Openable,all?:Openable[])=>void]{
 const [open,setOpen]=useState<{file:Openable;all:Openable[]}|null>(null);
 const close=()=>setOpen(null);
 const node=open&&(open.file.image?<ImagePreview src={open.file.src} alt={open.file.name} images={open.all.filter(f=>f.image).map(f=>({src:f.src,alt:f.name}))} onClose={close}/>:<FilePane file={open.file} onClose={close}/>);
 return [node,(file,all=[file])=>{
  if(!file.image&&!file.view){const link=document.createElement('a');link.href=file.download??file.src;link.download=file.name;link.click();return;}
  setOpen({file,all});
 }];
}
