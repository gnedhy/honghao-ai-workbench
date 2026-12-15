import {useEffect,useRef,useState} from 'react';
import {fetchJson,workspaceHeaders} from '../api';
import {ChevronRight, RotateCcw} from 'lucide-react';
import type {CSSProperties, ReactNode} from 'react';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {BrandIcon,brandOf} from '../components/ModelBrand';

type Catalog={models:{id:string;name:string}[];allowed_efforts:string[];default_model:string;default_effort:string;quota:{warning:boolean;reached:boolean}};
const effortLabels: Record<string,string> = {auto:'自动',low:'低',high:'高',max:'最高'};
const effortName=(key:string)=>effortLabels[key]??key;
export function useModelSelection(owner:string,onAccessLost:()=>void) {
  const accessLost=useRef(onAccessLost);accessLost.current=onAccessLost;
  const [catalog,setCatalog]=useState<Catalog|null>(null);
  const [picked,setPicked]=useState<{model?:string;effort?:string}>({});
  const selection=catalog?{
    model:catalog.models.find(model=>model.id===picked.model)?.id??catalog.default_model,
    effort:picked.effort&&catalog.allowed_efforts.includes(picked.effort)?picked.effort:catalog.default_effort,
  }:undefined;
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const [models,setModels]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();setCatalog(null);setPicked({});setError('');
    const read=()=>fetchJson<Catalog>('/api/me/ai-models',{signal:controller.signal,headers:workspaceHeaders(owner)}).then(value=>{
      if(controller.signal.aborted)return;
      setCatalog(value);setError('');
    }).catch(failure=>{
      if(controller.signal.aborted)return;
      if([401,403].includes(failure.status))accessLost.current();else setError('模型配置读取失败，请重试。');
    });
    void read();
    const focus=()=>{if(document.visibilityState==='visible')void read();};
    window.addEventListener('focus',focus);
    return()=>{controller.abort();window.removeEventListener('focus',focus);};
  },[owner,retry]);
  const name=catalog?.models.find(model=>model.id===selection?.model)?.name??selection?.model;
  const levels=Object.keys(effortLabels).filter(key=>catalog?.allowed_efforts.includes(key));
  const index=selection ? levels.indexOf(selection.effort) : -1;
  const control=(disabled:boolean,usage?:ReactNode)=><div className="conversation-model-controls">{usage}
    {catalog&&selection?<><WorkbenchOptionMenu className={'conversation-reasoning-menu '+(models?'model-list':'effort-picker')} label="模型和推理强度" onOpen={()=>setModels(false)}
      value={models?selection.model:selection.effort} display={<><BrandIcon brand={brandOf(name??'')}/><strong>{brandOf(name??'')}</strong><small>{effortName(selection.effort)}</small></>}
      header={models ? <header>选择模型<button type="button" data-option onClick={()=>setModels(false)}>返回推理强度</button></header>
        : <header className="effort-heading"><strong key={selection.effort}>{effortName(selection.effort)}</strong>
            <button type="button" data-option aria-label="选择模型" onClick={()=>setModels(true)}>{name}<ChevronRight size={14}/></button>
            <button type="button" className="effort-reset" title={`默认推理强度：${effortName(catalog.default_effort)}`} aria-label="恢复默认推理强度" disabled={disabled} aria-disabled={disabled||selection.effort===catalog.default_effort}
              onClick={()=>{if(selection.effort!==catalog.default_effort)setPicked(previous=>({...previous,effort:undefined}));}}><RotateCcw size={14}/></button></header>}
      options={catalog.models.map(model=>({value:model.id,label:model.name,disabled}))}
      onSelect={model=>setPicked(previous=>({...previous,model}))}>
      {!models ? <>
        {levels.length>1 && <><div className="effort-track" style={{'--effort-fill':`${100*index/(levels.length-1)}%`} as CSSProperties}>
          <div className="effort-stops" aria-hidden="true">{levels.map(level=><i key={level}/>)}</div>
          <input className="ui-font-range" type="range" aria-label="推理强度" aria-valuetext={effortName(selection.effort)} min={0} max={Math.max(0,levels.length-1)} step={1} value={Math.max(0,index)}
            disabled={disabled||levels.length<2} onKeyDown={event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))event.stopPropagation();}}
            onChange={event=>{const effort=levels[Number(event.currentTarget.value)];setPicked(previous=>({...previous,effort}));}}/>
        </div><div className="effort-labels" role="group" aria-label="选择推理档位">{levels.map(effort=><button type="button" key={effort}
          disabled={disabled} aria-pressed={effort===selection.effort} onClick={()=>setPicked(previous=>({...previous,effort}))}>{effortName(effort)}</button>)}</div></>}
        {catalog.quota.warning&&<small role="status">{catalog.quota.reached?'本月已达预算':'本月预算占用已达 80%'}</small>}
      </> : undefined}
    </WorkbenchOptionMenu>
    </>:error?<button className="text-button" type="button" onClick={()=>setRetry(value=>value+1)}>{error}</button>:<span role="status">正在读取模型…</span>}
  </div>;
  return {selection,control,ready:!!catalog&&!!selection};
}
