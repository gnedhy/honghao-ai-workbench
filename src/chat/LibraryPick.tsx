import {useEffect,useState} from 'react';
import {fetchJson,workspaceHeaders} from '../api';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {Panel} from '../components/Pop';
import {useBackStep} from '../components/backStep';
import {Check} from '../icons';
import type {FileVersion} from './fileVersions';
import './libraryPick.css';

const day=(value:string)=>{const at=new Date(value),gap=Math.round((new Date().setHours(0,0,0,0)-new Date(value).setHours(0,0,0,0))/864e5);return gap===0?'今天':gap===1?'昨天':`${at.getMonth()+1}月${at.getDate()}日`;};
/** 从资料库选文件放进输入框；点一下选上，再点取消。 */
export default function LibraryPick({owner,anchor,picked,onPicked,onUnpicked,onClose}:{owner:string;anchor:()=>Element|null;picked:readonly string[];onPicked:(file:FileVersion)=>void;onUnpicked:(id:string)=>void;onClose:()=>void}) {
  const [at]=useState(anchor),[query,setQuery]=useState(''),[rows,setRows]=useState<FileVersion[]|null>(null),[failed,setFailed]=useState(false);
  useBackStep(true,onClose);
  // 手机上一打开就落光标会弹出键盘，挡住列表
  useEffect(()=>{if(matchMedia('(max-width: 767px)').matches)(document.activeElement as HTMLElement|null)?.blur();},[]);
  useEffect(()=>{
    const stop=new AbortController(),timer=setTimeout(()=>void fetchJson<FileVersion[]>('/api/ai-files?'+new URLSearchParams({q:query.trim(),limit:'30'}),{signal:stop.signal,headers:workspaceHeaders(owner)}).then(found=>{setFailed(false);setRows(found);},()=>{if(!stop.signal.aborted)setFailed(true);}),query?180:0);
    return()=>{clearTimeout(timer);stop.abort();};
  },[query,owner]);
  return <Panel title="从资料库选" className="library-pick" at={at} onClose={onClose}>
    <input className="library-pick__search" placeholder="搜文件" aria-label="搜文件" value={query} onChange={event=>setQuery(event.target.value)}/>
    <div className="library-pick__list">{failed?<p>资料库没有读出来，稍后再试。</p>:rows===null?<p>正在读取…</p>:!rows.length?<p>{query.trim()?`没有找到「${query.trim()}」，换个词试试。`:'资料库里还没有文件。'}</p>
      :rows.map(file=>{const name=file.path.split('/').pop()!,on=picked.includes(file.id);return <button key={file.id} type="button" aria-pressed={on} onClick={()=>on?onUnpicked(file.id):onPicked(file)}>
        <LibraryIcon name={fileGlyph(name.split('.').pop()??'')} size={24}/><span><b>{name}</b><small>{day(file.created_at)}</small></span>{on&&<Check size={18}/>}</button>;})}</div>
  </Panel>;
}
