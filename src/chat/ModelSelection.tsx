import {useEffect,useRef,useState} from 'react';
import {fetchJson,workspaceHeaders} from '../api';
import type {CSSProperties, ReactNode} from 'react';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import './modelMenu.css';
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
  useEffect(()=>{
    const controller=new AbortController();setCatalog(null);setPicked({});setError('');
    const read=()=>fetchJson<Catalog>('/api/me/ai-models',{signal:controller.signal,headers:workspaceHeaders(owner)}).then(value=>{
      if(controller.signal.aborted)return;
      setCatalog(value);setError('');
    }).catch(failure=>{
      if(controller.signal.aborted)return;
      if([401,403].includes(failure.status))accessLost.current();else setError('模型没有读出来，再试一次');
    });
    void read();
    const focus=()=>{if(document.visibilityState==='visible')void read();};
    window.addEventListener('focus',focus);
    return()=>{controller.abort();window.removeEventListener('focus',focus);};
  },[owner,retry]);
  const name=catalog?.models.find(model=>model.id===selection?.model)?.name??selection?.model;
  const levels=Object.keys(effortLabels).filter(key=>catalog?.allowed_efforts.includes(key));
  const index=selection ? levels.indexOf(selection.effort) : -1;
  const last=Math.max(1,levels.length-1);
  const choose=(effort:string)=>setPicked(previous=>({...previous,effort}));
  const control=(disabled:boolean,usage?:ReactNode)=><div className="conversation-model-controls">{usage}
    {catalog&&selection?<WorkbenchOptionMenu className="conversation-reasoning-menu" label="模型和思考深度" anchorSelector=".composer" align="r" value={selection.model}
      display={<><BrandIcon brand={brandOf(name??'')}/><strong>{brandOf(name??'')}</strong><small>{effortName(selection.effort)}</small></>}
      options={[{value:'models',label:name??'',icon:<BrandIcon brand={brandOf(name??'')}/>,back:'选择模型',children:catalog.models.map(model=>({value:model.id,label:model.name,icon:<BrandIcon brand={brandOf(model.name)}/>,disabled}))}]}
      onSelect={model=>setPicked(previous=>({...previous,model}))}
      footer={levels.length>1&&<div className="effort"><div className="effort__head"><span>思考深度</span>{selection.effort!==catalog.default_effort&&<button type="button" disabled={disabled} onClick={()=>setPicked(previous=>({...previous,effort:undefined}))}>恢复默认</button>}</div>
        <div className="effort__track" style={{'--at':Math.max(0,index)/last} as CSSProperties}><i/>{levels.map((level,step)=><s key={level} data-in={step<index||undefined} style={{'--step':step/last} as CSSProperties}/>)}<u/>
          <input type="range" aria-label="思考深度" aria-valuetext={effortName(selection.effort)} min={0} max={levels.length-1} step={1} value={Math.max(0,index)} disabled={disabled}
            onKeyDown={event=>{if(event.key!=='Escape'&&event.key!=='Tab')event.stopPropagation();}} onChange={event=>choose(levels[Number(event.currentTarget.value)])}/></div>
        <div className="effort__names" role="group" aria-label="选择思考深度">{levels.map(effort=><button type="button" key={effort} disabled={disabled} aria-pressed={effort===selection.effort} onClick={()=>choose(effort)}>{effortName(effort)}</button>)}</div>
        {catalog.quota.warning&&<small role="status">{catalog.quota.reached?'这个月的预算用完了':'这个月的预算用了八成'}</small>}</div>}/>
    :error?<button className="text-button" type="button" onClick={()=>setRetry(value=>value+1)}>{error}</button>:<span className="sr-only" role="status">正在读模型</span>}
  </div>;
  return {selection,control,ready:!!catalog&&!!selection,failed:!!error,reload:()=>setRetry(value=>value+1),pick:setPicked};
}
