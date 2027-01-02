import {useSyncExternalStore} from 'react';
import type {Companion} from './art';

/** 本人选的伙伴，给空页面、铃铛和断网提示用；没选或不要时是 null。 */
let now:Companion|null=null;
const heard=new Set<()=>void>();
export function keepCompanion(who:Companion|'none'|null|undefined){const next=who==='owl'||who==='cat'?who:null;if(next===now)return;now=next;heard.forEach(tell=>tell());}
export const useCompanion=()=>useSyncExternalStore(tell=>{heard.add(tell);return()=>{heard.delete(tell);};},()=>now);
