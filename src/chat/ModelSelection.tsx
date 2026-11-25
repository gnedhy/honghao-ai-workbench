import {useEffect,useRef,useState} from 'react';
import {fetchJson,workspaceHeaders} from '../api';
import {ChevronRight} from 'lucide-react';
import type {ReactNode} from 'react';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';

type Catalog={models:{id:string;name:string}[];allowed_efforts:string[];default_model:string;default_effort:string;quota:{warning:boolean;blocked:boolean;company_exhausted:boolean}};
export function useModelSelection(owner:string,onAccessLost:()=>void) {
  const accessLost=useRef(onAccessLost);accessLost.current=onAccessLost;
  const [catalog,setCatalog]=useState<Catalog|null>(null);
  const [selection,setSelection]=useState<{model:string;effort:string}|undefined>();
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const [models,setModels]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();setCatalog(null);setSelection(undefined);setError('');
    const read=()=>fetchJson<Catalog>('/api/me/ai-models',{signal:controller.signal,headers:workspaceHeaders(owner)}).then(value=>{
      if(controller.signal.aborted)return;
      setCatalog(value);setError('');setSelection(previous=>previous&&value.models.some(model=>model.id===previous.model)&&value.allowed_efforts.includes(previous.effort)?previous:{model:value.default_model,effort:value.default_effort});
    }).catch(failure=>{
      if(controller.signal.aborted)return;
      if([401,403].includes(failure.status))accessLost.current();else setError('模型配置读取失败，请重试。');
    });
    void read();
    const focus=()=>{if(document.visibilityState==='visible')void read();};
    window.addEventListener('focus',focus);
    return()=>{controller.abort();window.removeEventListener('focus',focus);};
  },[owner,retry]);
  const effortName=(key:string)=>(({low:'低',high:'高',max:'最高'} as Record<string,string>)[key]??key);
  const name=catalog?.models.find(model=>model.id===selection?.model)?.name??selection?.model;
  const control=(disabled:boolean,usage?:ReactNode)=><div className="conversation-model-controls">{usage}
    {catalog&&selection?<><WorkbenchOptionMenu className={'conversation-reasoning-menu '+(models?'model-list':'effort-picker')} label="模型和推理强度" onClose={()=>setModels(false)}
      value={models?selection.model:selection.effort} display={<><strong>{name}</strong><small>{effortName(selection.effort)}</small></>}
      header={<header><span>{models?'选择模型':'推理强度'}</span><button type="button" data-option aria-label={models?'返回推理强度':'选择模型'} onClick={()=>setModels(!models)}>{models?'返回':name}<ChevronRight size={13}/></button></header>}
      options={models?catalog.models.map(model=>({value:model.id,label:model.name,disabled})):catalog.allowed_efforts.map(effort=>({value:effort,label:effortName(effort),disabled}))}
      onSelect={value=>setSelection({...selection,[models?'model':'effort']:value})}/>
      {catalog.quota.blocked||catalog.quota.company_exhausted?<span role="status">本月预算已用完</span>:catalog.quota.warning?<span role="status">本月额度已使用超过 80%</span>:null}
    </>:error?<button className="text-button" type="button" onClick={()=>setRetry(value=>value+1)}>{error}</button>:<span role="status">正在读取模型…</span>}
  </div>;
  return {selection,control,ready:!!catalog&&!!selection};
}
