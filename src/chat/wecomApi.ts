import {useCallback,useEffect,useState} from 'react';
import {fetchJson,workspaceHeaders,workspaceJson,workspaceRead} from '../api';

/** missing 服务器没装；off 没连；waiting 等扫码；connected 连上了；failed 没连上，message 是原因 */
export type Wecom={state:'missing'|'off'|'waiting'|'connected'|'failed';name?:string;qr?:string;link?:string;message?:string};
export type WecomAction={id:string;run_id:string;title:string;summary:string;state:'pending'|'running'|'done'|'failed'|'cancelled'|'unknown';message:string;fields:{name:string;value:string}[]};

export const readWecom=(owner:string,signal?:AbortSignal)=>fetchJson<Wecom>('/api/wecom',workspaceRead(signal,owner));
export const connectWecom=(owner:string)=>fetchJson<Wecom>('/api/wecom',{method:'POST',headers:workspaceHeaders(owner)});
export const leaveWecom=(owner:string,scan=false)=>fetchJson<Wecom>(scan?'/api/wecom/scan':'/api/wecom',{method:'DELETE',headers:workspaceHeaders(owner)});
export const decideWecom=(id:string,confirm:boolean,owner:string)=>fetchJson<WecomAction>('/api/wecom/actions/'+id,workspaceJson('POST',{confirm},owner));

/** 搭子里已经存好的任务，在企业微信也建一条待办；任务通过后那条会一起完成 */
export const wecomTodo=(task:string,owner:string)=>fetchJson<{state:string;message:string}>('/api/wecom/todos',workspaceJson('POST',{task_id:task},owner));

/** 这段聊天里等本人确认的企业微信改动；每多一条消息、每答完一次重新读。 */
export function useWecomActions(chat:string|null,owner:string,turn:string){
  const [state,setState]=useState<{chat:string|null;rows:WecomAction[]}>({chat:null,rows:[]});
  useEffect(()=>{
    if(!chat)return;
    const stop=new AbortController();
    void fetchJson<WecomAction[]>('/api/wecom/actions?conversation_id='+encodeURIComponent(chat),workspaceRead(stop.signal,owner)).then(rows=>setState({chat,rows}),()=>{});
    return()=>stop.abort();
  },[chat,owner,turn]);
  const change=useCallback((next:WecomAction)=>setState(old=>({...old,rows:old.rows.map(row=>row.id===next.id?next:row)})),[]);
  return {actions:state.chat===chat?state.rows:[],change};
}
