import {ChevronRight,MessagesSquare} from 'lucide-react';
import type {PastChat} from '../types';

/** AI 这次翻看过的以前对话；点标题打开那次对话，已归档或不在了的只显示名字。 */
export function PastChats({items,openable,onOpen}:{items:PastChat[];openable:(id:string)=>boolean;onOpen:(id:string)=>void}){
  return <details className="run-activity__tool memory-updates past-chats"><summary className="run-activity__action"><MessagesSquare size={14} aria-hidden="true"/><span>翻看了 {items.length} 次以前的对话</span><ChevronRight size={14} className="run-activity__chevron" aria-hidden="true"/></summary>
    <ul>{items.map(item=><li key={item.id}>{openable(item.id)?<button type="button" onClick={()=>onOpen(item.id)}>{item.title}</button>:<span>{item.title}</span>}<small>{item.date}</small></li>)}</ul>
  </details>;
}
