import {useState} from 'react';
import {BookOpen,ChevronRight} from 'lucide-react';
import {removePersonalMemory} from '../api';
import type {MemoryUpdate} from '../types';

/** 真正写进记忆后才有内容；展开能看到记了什么，也能撤销。 */
export function MemoryUpdates({items,owner,readonly,onAccessLost}:{items:MemoryUpdate[];owner:string;readonly:boolean;onAccessLost:()=>void}){
  const [undone,setUndone]=useState<string[]>([]);const [busy,setBusy]=useState('');const [error,setError]=useState('');
  const gone=(item:MemoryUpdate)=>undone.includes(item.id)||item.active===false;
  const undo=async(id:string)=>{
    setBusy(id);setError('');
    try{await removePersonalMemory(id,owner);setUndone(current=>[...current,id]);}
    catch(failure){
      const status=(failure as {status?:number}).status;
      if(status===404)setUndone(current=>[...current,id]);
      else if(status===401||status===403)onAccessLost();
      else setError('没有撤销成功，请重试。');
    }finally{setBusy('');}
  };
  const saved=items.filter(item=>!item.removed);
  return <details className="run-activity__tool memory-updates"><summary className="run-activity__action"><BookOpen size={14} aria-hidden="true"/><span>{saved.length>0&&saved.every(gone)?'记忆已撤销':'已更新记忆'}</span><ChevronRight size={14} className="run-activity__chevron" aria-hidden="true"/></summary>
    <ul>{items.map(item=><li key={item.id} data-gone={item.removed||gone(item)||undefined}><span>{item.text}</span>{item.removed||gone(item)?<small>不再使用</small>:!readonly&&<button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={()=>void undo(item.id)}>{busy===item.id?'正在撤销…':'撤销'}</button>}</li>)}</ul>
    {error&&<p role="alert">{error}</p>}
  </details>;
}
