import {useSyncExternalStore} from 'react';

/** 成果共享开着时，底部输入框的提示，以及能不能把一句话直接填成申报表。 */
export type AwardTalk={hint:string;fill:((said:string)=>void)|null};
let now:AwardTalk|null=null;const seen=new Set<()=>void>();
export function setAwardTalk(next:AwardTalk|null) {now=next;seen.forEach(call=>call());}
export const useAwardTalk=()=>useSyncExternalStore(call=>{seen.add(call);return()=>{seen.delete(call);};},()=>now);
/** 说的是自己做成了什么，不是在提问 */
export const isMyResult=(said:string)=>/(我|我们).{0,4}用 ?AI|(原来|以前).+现在/i.test(said)&&!/[?？吗]$/.test(said);
