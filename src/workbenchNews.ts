// 工作台「有新回复」：全系统共用这一份没看过的消息，侧栏、首页卡片、标签页和列表都从这里取。业务说明见 docs/business/AI成果共享.md。
import type {PageNews} from './components/newsText';
import {useEffect,useLayoutEffect,useRef,useSyncExternalStore} from 'react';
import {fetchJson} from './api';
import {pollVisible} from './pollVisible';

export type NewsReply={id:string;name:string;/** 几个人回复了。 */count:number;who:string;text:string;at:string};
export type NewsFinal={userid:string;name:string;at:string};
export type NewsFilled={id:string;name:string;department:string;owner:string;text:string;at:string};
export type AirNews={/** 正在评审的期次和它的提报数。 */period:string|null;total:number;replies:NewsReply[];finals:NewsFinal[];filled:NewsFilled[];filled_period:string|null};

const URL_='/api/workbenches/airesults/news';
let news:AirNews|null=null,turn=0,marking=0;
const listeners=new Set<()=>void>();
const publish=(next:AirNews|null)=>{news=next;listeners.forEach(listener=>listener());};
const subscribe=(listener:()=>void)=>{listeners.add(listener);return ()=>{listeners.delete(listener);};};
export const useNews=()=>useSyncExternalStore(subscribe,()=>news);
/** 已经停在那一页时又点了带角标的那一行：页面据此切到新消息所在的位置。 */
let asked=0;
export const askNews=()=>{asked++;listeners.forEach(listener=>listener());};
export const useAsked=()=>useSyncExternalStore(subscribe,()=>asked);
/** 页面上正显示着数字的几类：侧栏不再重复提醒，离开后还没看的再出现。 */
type NewsKind='replies'|'finals';
let shown='';const showing:NewsKind[]=[];
const reshow=()=>{shown=[...new Set(showing)].sort().join();listeners.forEach(listener=>listener());};
export function useShown(kind:NewsKind,on:boolean){
  useLayoutEffect(()=>{if(!on)return;showing.push(kind);reshow();return()=>{showing.splice(showing.indexOf(kind),1);reshow();};},[kind,on]);
}
export const useShownNews=()=>useSyncExternalStore(subscribe,()=>shown);
/** 侧栏各行的数字；shown 是页面上已经显示着的几类。 */
export const pageNewsOf=(value:AirNews|null,shown=''):PageNews=>{
  if(!value)return {};
  const count=(kind:NewsKind)=>shown.includes(kind)?0:value[kind].length;
  return {airesults:{review:count('replies')+count('finals'),manage:value.filled.length}};
};

/** 读取最新的；读不到时保留原来的，没有权限了才清空。正在标记看过时不读，免得盖回旧的。 */
export async function loadNews(){
  if(marking)return;
  const mine=++turn;
  try{const next=await fetchJson<AirNews>(URL_);if(mine===turn)publish(next);}
  catch(error){if(mine===turn&&[401,403].includes((error as {status?:number}).status??0))publish(null);}
}
/** 看过了：{哪一条: 看到的最新时间}。只清自己的。失败时提醒留着，下次打开再记。 */
export async function markSeen(kind:'reply'|'final'|'done',items:Record<string,string>){
  const mine=++turn;marking++;
  try{const next=await fetchJson<AirNews>(URL_+'/seen',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,items})});if(mine===turn)publish(next);}
  catch{/* 没记上就继续提醒 */}finally{marking--;}
}
/** user 为空表示这个账号没有提醒可看。 */
export function useNewsPolling(user:string|null){
  useEffect(()=>{
    if(!user)return;
    const stop=new AbortController(),refresh=()=>{if(!document.hidden)void loadNews();};
    pollVisible(refresh,30000,stop.signal);
    window.addEventListener('focus',refresh,{signal:stop.signal});
    return()=>{stop.abort();turn++;publish(null);};
  },[user]);
}
/** 停留在这一页期间，看过的也先留着，离开才收走。 */
export function useStay<T extends {at:string}>(rows:T[],key:(row:T)=>string):T[]{
  const kept=useRef(new Map<string,T>());
  for(const row of rows)kept.current.set(key(row),row);
  return [...kept.current.values()].sort((a,b)=>b.at.localeCompare(a.at));
}
