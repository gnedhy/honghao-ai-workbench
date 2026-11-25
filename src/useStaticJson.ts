import {useEffect,useState} from 'react';
import {fetchJson} from './api';

// Static display assets only; authenticated business reads retain their own lifecycles.
export function useStaticJson<T>(url:string|null){
  const [value,setValue]=useState<T|null>(null),[error,setError]=useState(false),[revision,setRevision]=useState(0);
  useEffect(()=>{if(!url)return;const controller=new AbortController();setError(false);
    void fetchJson<T>(url,{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setValue(data)}).catch(()=>{if(!controller.signal.aborted)setError(true)});
    return()=>controller.abort();
  },[url,revision]);
  return [value,error,()=>setRevision(n=>n+1)] as const;
}
