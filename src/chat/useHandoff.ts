import {useEffect,useState} from 'react';
import {fetchJson,workspaceJson,workspaceRead} from '../api';

export function useReplyContext<T>(url:string|null,owner:string,lost:(error:unknown)=>boolean,prepare=false){
  const [attempt,retry]=useState(0);
  const [state,setState]=useState<{key:string;data?:T;error?:string}>();
  const key=JSON.stringify([url,owner,attempt]);
  useEffect(()=>{
    if(!url)return;
    const controller=new AbortController();
    fetchJson<T>(url,{...(prepare?workspaceJson('POST',{},owner):workspaceRead(undefined,owner)),signal:controller.signal})
      .then(data=>{if(!controller.signal.aborted)setState({key,data});})
      .catch(error=>{if(!controller.signal.aborted&&!lost(error))setState({key,error:error.message||'没有读出来'});});
    return ()=>controller.abort();
  },[url,owner,key,lost,prepare]);
  return {...(state?.key===key?state:undefined),retry:()=>retry(n=>n+1)};
}
