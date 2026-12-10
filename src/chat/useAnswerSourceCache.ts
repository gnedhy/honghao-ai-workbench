import {useEffect,useMemo} from 'react';
import {fetchActiveExecution,fetchJson,workspaceHeaders} from '../api';
import type {Evidence} from './AnswerEvidence';

type Scope=Evidence['sources'][number]['scope'];
type Summary={scopes:Set<Scope>;failed:boolean};
type Binding={owner:string;conversation:string|null;grantKey:string;visibleScopes:string};
export type AnswerSourceCache=ReturnType<typeof createCache>;

function createCache({owner,conversation}:Binding,onAccessLost:(error:unknown)=>boolean) {
  const saved=new Map<string,Scope[]>();
  const pending=new Map<string,Promise<void>>();
  let controller=new AbortController();
  let checking:ReturnType<typeof fetchActiveExecution>|undefined;
  let denied=false;

  function clear(){
    controller.abort();
    controller=new AbortController();
    checking=undefined;
    pending.clear();
    saved.clear();
  }
  function checkAccess(error:unknown,signal:AbortSignal){
    const status=(error as {status?:number})?.status;
    if(signal.aborted||denied||(status!==401&&status!==403))return;
    denied=true;
    clear();
    onAccessLost(error);
  }
  function readAnswer(id:string){
    const existing=pending.get(id);
    if(existing)return existing;
    const signal=controller.signal;
    const request=fetchJson<Evidence>('/api/feedback/answers/'+encodeURIComponent(id)+'/evidence',{headers:workspaceHeaders(owner),signal})
      .then(data=>{if(!signal.aborted)saved.set(id,[...new Set(data.sources.map(source=>source.scope))]);})
      .catch(error=>{checkAccess(error,signal);throw error;})
      .finally(()=>{if(pending.get(id)===request)pending.delete(id);});
    pending.set(id,request);
    return request;
  }
  function verifySaved(conversationId:string){
    if(checking)return checking;
    const signal=controller.signal;
    const request=fetchActiveExecution(conversationId,signal,owner)
      .catch(error=>{checkAccess(error,signal);throw error;})
      .finally(()=>{if(checking===request)checking=undefined;});
    checking=request;
    return request;
  }
  async function summarize(ids:string[],signal:AbortSignal):Promise<Summary>{
    const missing=ids.filter(id=>!saved.has(id));
    let verified=false;
    let failed=false;
    for(let i=0;i<missing.length&&!signal.aborted&&!denied;i+=4){
      const results=await Promise.allSettled(missing.slice(i,i+4).map(readAnswer));
      verified ||= results.some(result=>result.status==='fulfilled');
      failed ||= results.some(result=>result.status==='rejected');
    }
    const scopes=new Set<Scope>();
    if(signal.aborted||denied)return {scopes,failed:true};
    if(!verified&&conversation&&ids.some(id=>saved.has(id))){
      // The same conversation guard checks source and department access before returning this optional run.
      // Revalidate before revealing previously read scopes, even when client grants have not refreshed yet.
      try{await verifySaved(conversation);}
      catch{return {scopes,failed:true};}
    }
    for(const id of ids)for(const scope of saved.get(id)??[])scopes.add(scope);
    return {scopes,failed};
  }
  return {clear,summarize};
}

export function useAnswerSourceCache(owner:string,conversation:string|null,grantKey:string,scopes:Scope[]|undefined,onAccessLost:(error:unknown)=>boolean){
  const visibleScopes=scopes?.join(',')??'';
  const cache=useMemo(()=>createCache({owner,conversation,grantKey,visibleScopes},onAccessLost),[owner,conversation,grantKey,visibleScopes,onAccessLost]);
  useEffect(()=>()=>cache.clear(),[cache]);
  return cache;
}
