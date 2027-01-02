import {useState} from 'react';
import {removePersonalMemory} from '../api';
import type {MemoryUpdate} from '../types';

/** 真正写进记忆后才有内容：一条一行，后面直接能撤销。 */
export function MemoryUpdates({items,owner,readonly,onAccessLost}:{items:MemoryUpdate[];owner:string;readonly:boolean;onAccessLost:()=>void}){
  const [undone,setUndone]=useState<string[]>([]),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const undo=async(id:string)=>{
    setBusy(id);setError('');
    try{await removePersonalMemory(id,owner);setUndone(current=>[...current,id]);}
    catch(failure){
      const status=(failure as {status?:number}).status;
      if(status===404)setUndone(current=>[...current,id]);
      else if(status===401||status===403)onAccessLost();
      else setError(id);
    }finally{setBusy('');}
  };
  return <>{items.map(item=>{const gone=item.removed||undone.includes(item.id)||item.active===false;return <p className="thread-note" key={item.id}>
    <span>{gone?`不再记着：${item.text}`:`记住了：${item.text}`}</span>{!gone&&!readonly&&<button type="button" disabled={Boolean(busy)} onClick={()=>void undo(item.id)}>{busy===item.id?'正在撤销…':error===item.id?'没有撤销成功，再试一次':'撤销'}</button>}</p>;})}</>;
}
