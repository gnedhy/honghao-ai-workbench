import {useContext,useEffect,useEffectEvent,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {Check,Download,Zap} from '../icons';
import {ModuleAccess} from '../moduleAccess';
import {fileName,formatOf,isSkill,sizeText} from './fileFacts';
import FilePreview,{useFileActions} from './FilePreview';
import {ReplyFilesSetter} from './replyFiles';
import {fileError,listFileVersions,type FileVersion} from './fileVersions';
import './fileCards.css';

type Lost=(error:unknown)=>unknown;

/** 聊天里的文件：点卡片看内容，右边下载；有改动的写明和上一版差多少。 */
export default function FileCards({owner,ids,runId,terminal,onAccessLost}:{owner:string;ids?:string[];runId?:string|null;terminal?:boolean;onAccessLost:Lost}){
  const {skills}=useContext(ModuleAccess),actions=useFileActions(owner,onAccessLost);
  const [rows,setRows]=useState<FileVersion[]>([]),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  const [open,setOpen]=useState<{file:FileVersion;compare:boolean}|null>(null);
  const query=ids?.length?new URLSearchParams(ids.map(id=>['file_id',id])).toString():runId&&terminal?'run_id='+encodeURIComponent(runId):'';
  const lost=useEffectEvent(onAccessLost);
  useEffect(()=>{
    if(!query){setRows([]);return;}
    const stop=new AbortController();setError('');
    listFileVersions(query,owner,stop.signal).then(files=>{if(!stop.signal.aborted)setRows(files);})
      .catch(failure=>{if(!stop.signal.aborted&&!lost(failure))setError(fileError(failure));});
    return()=>stop.abort();
  },[owner,query,attempt]);
  // 正文里写到的文件名，点了也走同一个下载
  const register=useContext(ReplyFilesSetter),get=useEffectEvent((path:string)=>{const file=rows.filter(row=>row.path===path).sort((a,b)=>b.version-a.version)[0];if(file)void actions.download(file);});
  useEffect(()=>{
    if(!register)return;
    register({paths:rows.map(file=>file.path),download:path=>get(path)});
    return()=>register(null);
  },[register,rows]);
  if(error)return <p className="file-cards__failed" role="alert">文件没有读出来<button type="button" onClick={()=>setAttempt(n=>n+1)}>再试</button></p>;
  if(!rows.length)return null;
  return <><div className="file-cards">{rows.map(file=>{
    const got=actions.done.includes(file.id),change=file.changes,saved=actions.saved.includes(file.id),name=fileName(file.path);
    return <div key={file.id} className="file-card">
      <button type="button" aria-haspopup="dialog" aria-label={`打开${name}`} title={file.path} onClick={()=>setOpen({file,compare:false})}><LibraryIcon name={fileGlyph(formatOf(file))} size={30}/>{/* ds-allow: 文件图标 30，照定稿 */}
        <span><b>{name}</b><small>{[file.version>1&&`第 ${file.version} 版`,sizeText(file.size_bytes)].filter(Boolean).join(' · ')}</small></span></button>
      {change&&<button type="button" className="file-card__change" aria-haspopup="dialog" title="看改了哪里" aria-label={`看${name}改了哪里：加了 ${change.added} 行，删了 ${change.removed} 行`} onClick={()=>setOpen({file,compare:true})}>{change.added>0&&<i data-op="added">+{change.added}</i>}{change.removed>0&&<i data-op="removed">−{change.removed}</i>}{!change.added&&!change.removed&&'没改字'}</button>}
      {skills&&isSkill(file)&&<button type="button" className="file-card__tool" disabled={saved} aria-label={saved?'已存成技能':'存成技能'} title={saved?'已存成技能':'存成技能'} onClick={()=>void actions.save(file)}>{saved?<Check size={20}/>:<Zap size={20}/>}</button>}
      <button type="button" className="file-card__tool" disabled={!!actions.busy} aria-label={`${got?'再下载一次':'下载'}${name}`} title={got?'再下载一次':'下载'} onClick={()=>void actions.download(file)}>{actions.busy===file.id?<i className="pane-spin" aria-hidden="true"/>:got?<Check size={20}/>:<Download size={20}/>}</button>
    </div>;})}</div>
    {open&&<FilePreview key={open.file.id+open.compare} file={open.file} compare={open.compare} owner={owner} actions={actions} onAccessLost={onAccessLost} onClose={()=>setOpen(null)}/>}</>;
}

/** 输入框里的文件：传好的用同一个预览框；还没传的只有图片和 PDF 能直接看。 */
export function ChipPreview({file,local,path,owner,onAccessLost,onClose}:{file?:FileVersion;local?:File;path:string;owner:string;onAccessLost:Lost;onClose:()=>void}){
  const actions=useFileActions(owner,onAccessLost),[url,setUrl]=useState('');
  useEffect(()=>{if(file||!local)return;const next=URL.createObjectURL(local);setUrl(next);return()=>URL.revokeObjectURL(next);},[file,local]);
  if(file)return <FilePreview file={file} owner={owner} actions={actions} onAccessLost={onAccessLost} onClose={onClose}/>;
  const glyph=fileGlyph(path.split('.').pop()?.toLowerCase()??''),name=fileName(path);
  return <DialogPane label={name} className="file-pane" onClose={onClose} header={close=><><LibraryIcon name={glyph} size={24}/><b title={path}>{name}</b><em>还没传上去</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
    <div className="pane__body" data-format={glyph}>{url&&(glyph==='image'?<div className="file-page"><img src={url} alt={name}/></div>:<iframe src={url} title={name}/>)}</div>
  </DialogPane>;
}
