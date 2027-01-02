// 铃铛里的通知：主页长条、各页的铃铛、侧栏的小黄点都从这一份取。后台说明见 api/notices.py。
import {useEffect,useSyncExternalStore} from 'react';
import {fetchJson,SAVED} from '../api';
import {pollVisible} from '../pollVisible';

export type Notice={id:string;kind:'team'|'task'|'award'|'chat'|'update';at:string;text:string;/** 按钮上的字 */action:string;/** 等本人处理的；看过也在，处理完才没 */todo:boolean;seen:boolean;/** 今天到期 */due?:boolean;
  target:{task?:string;nodes?:boolean;conversation?:string;page?:'review'|'manage';day?:string}};
export type Notices={rows:Notice[]|null;/** 刚来的几条，铃铛展开说一下；同一阵来的放在一起 */fresh:Notice[];/** 最后一件刚处理完 */done:boolean};
const EMPTY:Notices={rows:null,fresh:[],done:false},JSON_={'Content-Type':'application/json'};
let state=EMPTY,turn=0,busy=0,late=false,watched:string|null=null,tasks:string[]=[];
const known=new Set<string>(),/** 这次打开以后才来的 */arrived=new Set<string>(),listeners=new Set<()=>void>();
const publish=(next:Notices)=>{state=next;listeners.forEach(listener=>listener());};
const listen=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
export const useNotices=()=>useSyncExternalStore(listen,()=>state);
/** 有新回复还没看的聊天，编号用空格隔开；没变化时不会引起重画。 */
export const useUnreadChats=()=>useSyncExternalStore(listen,()=>state.rows?.flatMap(row=>row.kind==='chat'&&!row.seen&&row.target.conversation||[]).join(' ')??'');

/** 正开着的那段聊天有新回复，或聊天里交给 AI 的事有进展，人就在看，不提醒。 */
const reading=(row:Notice)=>!document.hidden&&(row.kind==='chat'?row.target.conversation===watched:row.kind==='task'&&tasks.includes(row.target.task??''));
const waits=(rows:Notice[]|null)=>rows?.filter(row=>row.todo||!row.seen)??[];
/** 长条轮着写的顺序：刚来的，等本人处理的，其他没看过的。 */
export const queueOf=(rows:Notice[])=>{const rank=(row:Notice)=>arrived.has(row.id)&&!row.seen?0:row.todo?1:2;return waits(rows).sort((a,b)=>rank(a)-rank(b));};
export const loadedNow=()=>performance.now();
export const settleFresh=()=>{if(state.fresh.length)publish({...state,fresh:[]});};
export const settleDone=()=>{if(state.done)publish({...state,done:false});};
/** 主页长条有没有东西可写；没有时铃铛在右上角。 */
export const useHomeBar=()=>useSyncExternalStore(listen,()=>state.done||waits(state.rows).length>0);
/** 最后一件处理完时记一下，好说一声「都处理完了」 */
function put(rows:Notice[],fresh:Notice[]){const busy=waits(rows).length>0;publish({rows,fresh,done:!busy&&(state.done||waits(state.rows).length>0)});}
function take(all:Notice[]){
  // 发新版前打开的页面不认识新加的通知，跳过它，不能让整页打不开
  const rows=all.filter(row=>row.kind in NOTICE_FROM);
  const read=rows.filter(row=>!row.seen&&reading(row)).map(row=>row.id);
  // 看着的回复不进铃铛；等本人处理的还要留在单子里，只是不算没看过
  const shown=rows.flatMap(row=>!read.includes(row.id)?row:row.todo?{...row,seen:true}:[]);
  const first=!known.size&&!state.rows,fresh=first?[]:shown.filter(row=>!row.seen&&!known.has(row.id));
  rows.forEach(row=>known.add(row.id));fresh.forEach(row=>arrived.add(row.id));
  put(shown,[...fresh,...state.fresh]);
  if(read.length)void markNotices(read);
}
export async function loadNotices(){
  if(busy){late=true;return;}
  late=false;
  const mine=++turn;
  try{const rows=await fetchJson<Notice[]>('/api/notices');if(mine===turn)take(rows);}
  catch(error){if(mine===turn&&[401,403].includes((error as {status?:number}).status??0))publish(EMPTY);}
}
/** 先在界面上改，再存；没存上就等下次读取时恢复。 */
export async function markNotices(ids:string[],seen=true){
  if(!ids.length)return;
  const mine=++turn;busy++;
  if(state.rows)put(state.rows.map(row=>ids.includes(row.id)?{...row,seen}:row),state.fresh.filter(row=>!ids.includes(row.id)));
  try{const rows=await fetchJson<Notice[]>('/api/notices/seen',{method:'POST',headers:JSON_,body:JSON.stringify({ids,seen})});if(mine===turn)take(rows);}
  catch{/* 下次读取会是真实的样子 */}finally{busy--;if(!busy&&late)void loadNotices();}
}
/** 离开一段聊天时，已经写完的回复刚才就看到了，不用等下一次读取。 */
async function leave(conversation:string){
  const rows=await fetchJson<Notice[]>('/api/notices').catch(()=>[] as Notice[]);
  await markNotices(rows.filter(row=>!row.seen&&row.kind==='chat'&&row.target.conversation===conversation).map(row=>row.id));
}
/** ids：正开着的聊天里交给 AI 的事，编号用空格隔开。 */
export function useWatchedTasks(ids:string){
  useEffect(()=>{
    if(!ids)return;
    tasks=ids.split(' ');
    const read=state.rows?.filter(row=>!row.seen&&reading(row)).map(row=>row.id);
    if(read?.length)void markNotices(read);
    return()=>{tasks=[];};
  },[ids]);
}
/** conversation：右边正开着的那段聊天。 */
export function useNoticesPolling(user:string|null,conversation:string|null){
  useEffect(()=>{
    watched=conversation;
    const read=state.rows?.filter(row=>!row.seen&&reading(row)).map(row=>row.id);
    if(read?.length)void markNotices(read);
    return()=>{watched=null;if(conversation&&!document.hidden)void leave(conversation);};
  },[conversation]);
  useEffect(()=>{
    if(!user)return;
    const stop=new AbortController(),refresh=()=>{if(!document.hidden)void loadNotices();};
    pollVisible(refresh,20000,stop.signal);
    window.addEventListener('focus',refresh,{signal:stop.signal});
    let soon=0;window.addEventListener(SAVED,()=>{clearTimeout(soon);soon=window.setTimeout(refresh,80);},{signal:stop.signal});
    return()=>{stop.abort();turn++;known.clear();arrived.clear();publish(EMPTY);};
  },[user]);
}
export const NOTICE_FROM={team:'团队工作',task:'AI工作',award:'AI成果共享',chat:'会话',update:'搭子更新'} as const;
const monthDay=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric'}),hourMinute=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false});
/** 今天只写几点，昨天写「昨天 17:40」，更早写日期。 */
export function noticeTime(at:string){
  if(!at)return '';
  const day=(value:Date)=>monthDay.format(value).replace('/','月')+'日';
  const moment=new Date(at),now=new Date(),clock=hourMinute.format(moment);
  if(now.getTime()-moment.getTime()<6e4)return '刚刚';
  return day(moment)===day(now)?clock:day(moment)===day(new Date(now.getTime()-864e5))?`昨天 ${clock}`:day(moment);
}
