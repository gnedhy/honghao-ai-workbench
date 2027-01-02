import {useSyncExternalStore} from 'react';

/** 周报页开着时，底部输入框说的话交给周报：改这一句、改整份、现在写。 */
export type ReportTalk={hint:string;/** 选中的那一句，写在输入框上面 */line:string;doing?:string;/** 每次加一，光标就到输入框 */focus:number;/** 空的表示这份不能改，说的话都当提问 */send:((text:string)=>Promise<boolean>)|null;stop?:()=>void;clear:()=>void};
let now:ReportTalk|null=null;const seen=new Set<()=>void>();
export function setReportTalk(next:ReportTalk|null) {now=next;seen.forEach(call=>call());}
export const useReportTalk=()=>useSyncExternalStore(call=>{seen.add(call);return()=>{seen.delete(call);};},()=>now);
