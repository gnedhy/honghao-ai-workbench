import {useEffect,useRef,useState} from 'react';
import {fetchAdminAIQueue,fetchAdminAIUsage,saveAdminAIConfig,saveAICredential,syncAIPrices,testAIConnection,type AIAdminUsage,type AIConfig as Config,type AIConfigValues,type AIQueueState,type createAIConfigReader} from '../api';
import {aiAmountError} from '../components/aiConfigValues';
import {brandOf} from '../components/ModelBrand';
import {useSheetMode} from '../components/sheet';
import {RotateCw} from '../icons';
import type {ManagedUser} from '../types';
import {Models,Prices} from './AIModels';
import {Runs,RunsAll} from './AIRuns';
import {Budget,Usage,UsageAll,type Group,type Unit} from './AIUsage';
import {Dialog,Extra,Fail,Seg,Tools,Wait,Warn} from './frame';
import {reasonOf,say,sayBad} from './stack';
import {useGuard,useStack} from './ui';
import './aiConfig.css';

type Tab='models'|'usage'|'runs';
const TABS=[{id:'models',label:'模型'},{id:'usage',label:'预算和用量'},{id:'runs',label:'运行情况'}] as const;
type Draft=Pick<AIConfigValues,'models'|'budget'>;
const draftOf=(config:Config):Draft=>({models:config.models.value,budget:config.budget.value});
const wrong=(draft:Draft,part:keyof Draft)=>(part==='models'?Object.values(draft.models.prices).flatMap(rates=>[rates.input,rates.cache,rates.output]):[draft.budget.company_monthly_cny,draft.budget.user_monthly_cny,...Object.values(draft.budget.user_overrides)])
  .map(value=>aiAmountError(value===null?'':String(value),part==='models'?1e4:1e9,part==='budget')).find(Boolean)??'';

/** AI 配置：模型、预算和用量、运行情况。 */
export function AIConfig({reader,users}:{reader:ReturnType<typeof createAIConfigReader>;users:ManagedUser[]}) {
  const {top,push,leave,busy,setBusy}=useStack(),phone=useSheetMode();
  const [tab,setTab]=useState<Tab>('models'),[config,setConfig]=useState<Config|null>(()=>reader.snapshot()??null),[draft,setDraft]=useState<Draft|null>(()=>config&&draftOf(config));
  const [picked,setPicked]=useState(''),[unit,setUnit]=useState<Unit>('money'),[group,setGroup]=useState<Group>('人员');
  const [usage,setUsage]=useState<AIAdminUsage|null>(null),[queue,setQueue]=useState<AIQueueState|null>(null),[readAt,setReadAt]=useState<number|null>(null);
  const [error,setError]=useState<{text:string;stale:boolean}|null>(null),[reread,setReread]=useState(false),[failed,setFailed]=useState(''),[dataFailed,setDataFailed]=useState(''),[dataBusy,setDataBusy]=useState(false);
  const [doing,setDoing]=useState<'test'|'sync'|null>(null),[tested,setTested]=useState<{id:string;ok:boolean}|null>(null),[changed,setChanged]=useState<boolean|null>(null),[key,setKey]=useState<string|null>(null),[keyError,setKeyError]=useState('');
  const [again,setAgain]=useState(0),[refresh,setRefresh]=useState(0),working=useRef(false);
  const view=top?.id,part:keyof Draft|null=view==='budget'?'budget':tab==='models'?'models':null;
  const dirty=!!(config&&draft&&part&&JSON.stringify(config[part].value)!==JSON.stringify(draft[part]));
  const discard=()=>{if(config)setDraft(draftOf(config));setError(null);setReread(false);};
  // 单价那页和模型是同一份改动，来回看不用先保存
  useEffect(()=>{
    let live=true;setFailed('');
    void reader.read().then(value=>{if(live){setConfig(value);setDraft(draftOf(value));}}).catch(reason=>{if(live)setFailed(reasonOf(reason,'请检查网络后重试'));});
    return()=>{live=false;};
  },[reader,again]);
  const recent=view==='ended'?100:5;
  useEffect(()=>{
    if(tab==='models')return;
    const controller=new AbortController(),live=()=>!controller.signal.aborted;
    setDataFailed('');setDataBusy(true);
    const work=tab==='usage'?fetchAdminAIUsage(controller.signal).then(value=>{if(live())setUsage(value);}):fetchAdminAIQueue(controller.signal,recent).then(value=>{if(live()){setQueue(value);setReadAt(Date.now());}});
    void work.catch(reason=>{if(live())setDataFailed(reasonOf(reason,'请检查网络后重试'));}).finally(()=>{if(live())setDataBusy(false);});
    return()=>controller.abort();
  },[tab,recent,refresh]);
  useEffect(()=>{
    if(tab!=='runs'||dataBusy||dataFailed)return;
    const timer=window.setInterval(()=>{if(!document.hidden)setRefresh(value=>value+1);},10000);
    return()=>clearInterval(timer);
  },[tab,dataBusy,dataFailed]);

  const run=async(work:()=>Promise<void>,bad:(text:string)=>void=text=>setError({text,stale:true}))=>{
    if(working.current)return false;
    working.current=true;setBusy(true);setError(null);
    try{await work();return true;}catch(reason){bad(reasonOf(reason,'操作未完成，请重试'));return false;}finally{working.current=false;setBusy(false);}
  };
  const invalid=part&&draft?wrong(draft,part):'';
  const change=(next:Partial<Draft>)=>{setError(null);setDraft(current=>current&&{...current,...next});};
  const save=()=>run(async()=>{
    if(!part||!config||!draft)return;
    reader.clear();
    const saved=await saveAdminAIConfig(part,config[part].revision,draft[part]);
    setConfig(current=>current&&{...current,[part]:saved});setDraft(current=>current&&{...current,[part]:saved.value});setReread(false);setTested(null);
    say(part==='budget'?'预算已保存':'设置已保存，新的聊天开始生效');setRefresh(value=>value+1);
  });
  // 单价那页和模型是同一份改动，来回看不用先保存
  useGuard({dirty,busy,discard,keep:view==='price',save:dirty&&!invalid?save:undefined});
  const tabs=<div className="ai-tabs" role="tablist" aria-label="AI 配置分类">{TABS.map(item=><button key={item.id} type="button" role="tab" aria-selected={item.id===tab} disabled={busy} onClick={()=>{if(item.id!==tab)leave(()=>{setTab(item.id);setError(null);});}}>{item.label}</button>)}</div>;
  const head=!view&&(phone?tabs:<Extra>{tabs}</Extra>);
  if(!config||!draft)return <div className="sx-page sx-page--fill">{head}<div className="sx-card sx-fill">{failed?<Fail title="AI 配置未能读取" note={failed} onAction={()=>setAgain(value=>value+1)}/>:<Wait/>}</div></div>;
  const {models,budget}=draft;
  // 只列测通过或者已经开放的
  const known=config.model_capabilities.filter(model=>models.validated_models?.includes(model.id)||models.enabled_models.includes(model.id)),model=known.find(item=>item.id===picked)??known.find(item=>item.id===models.default_model)??known[0];
  const latest=()=>void run(async()=>{
    reader.clear();
    const next=await reader.read(),server=next.models.value;setConfig(next);
    // 同步来的官方价由服务器写入，草稿里只留自己改的部分
    setDraft(current=>current&&{...current,models:{...current.models,validated_models:server.validated_models,pricing:Object.fromEntries(Object.entries(current.models.pricing).map(([id,{auto,periods,idle_ratio}])=>[id,{...server.pricing[id],auto,periods,idle_ratio}]))}});
    setReread(true);
  });
  const test=()=>{setDoing('test');setTested(null);void run(async()=>{if(!(await testAIConnection(model.id)).ok)throw new Error('连接失败，请检查密钥后重试');setTested({id:model.id,ok:true});},text=>{setTested({id:model.id,ok:false});sayBad(text);}).finally(()=>setDoing(null));};
  const sync=()=>{setDoing('sync');void run(async()=>{
    reader.clear();
    const {synced,changed:moved,...next}=await syncAIPrices();
    setConfig(current=>current&&{...current,models:{...current.models,...next}});setDraft(current=>current&&{...current,models:next.value});setChanged(synced?moved:null);
    if(synced)say(moved?'官方价有变化，已更新':'同步完成，单价无变化');else sayBad('未读取到官方价，沿用上次单价');
  },sayBad).finally(()=>setDoing(null));};
  const saveKey=()=>{if(!key?.trim())return;setKeyError('');void run(async()=>{reader.clear();const credential=await saveAICredential(key.trim());setConfig(current=>current&&{...current,credential});setKey(null);setTested(null);say('密钥已保存');},setKeyError);};

  const bar=(dirty||!!error)&&<footer className="sx-bar ai-bar"><span role={error||invalid?'alert':'status'} data-bad={!!(error||invalid)||undefined}>{error?.text??(invalid||(reread?'已载入最新内容，你的修改仍保留，核对后保存':'未保存'))}</span>
    {error?.stale&&<button type="button" className="sx-btn" disabled={busy} onClick={latest}>载入最新内容</button>}<button type="button" className="sx-btn" disabled={busy} onClick={discard}>取消</button><button type="button" className="sx-btn is-main" disabled={busy||!dirty||!!invalid} onClick={()=>void save()}>{busy?'正在保存':'保存'}</button></footer>;
  const props={models,known,model,busy,dirty,onPick:(id:string)=>{setPicked(id);setChanged(null);},onChange:(next:Config['models']['value'])=>change({models:next})};
  const usageProps=usage&&{usage,users,config,unit,group,onGroup:setGroup},reload=()=>setRefresh(value=>value+1);
  const wait=<div className="sx-card sx-fill">{dataFailed?<Fail title={tab==='usage'?'用量未能读取':'运行情况未能读取'} note={dataFailed} onAction={reload}/>:<Wait/>}</div>,old=dataFailed&&<Warn onAction={reload}>未能更新，当前显示的是{readAt&&tab==='runs'?` ${new Date(readAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false})} `:'上次'}的数据。</Warn>;
  const units=<Seg label="显示单位" value={unit} items={[{id:'money',label:'金额'},{id:'tokens',label:'Token'}]} onChange={setUnit}/>,fresh=<Tools>{!phone&&<small>每 10 秒更新</small>}<button type="button" className="sx-icon" aria-label="立即更新" title="立即更新" disabled={dataBusy} onClick={reload}><RotateCw size={18}/></button></Tools>;
  if(view==='price'&&model)return <><Prices {...props} syncing={doing==='sync'} changed={changed} onSync={sync}/>{bar}</>;
  if(view==='budget')return <><Budget budget={budget} users={users} usage={usage} busy={busy} onChange={next=>change({budget:next})}/>{bar}</>;
  if(view==='usage')return usageProps?<><Tools>{units}</Tools>{old}<UsageAll {...usageProps}/></>:wait;
  if(view==='live'||view==='ended')return queue?<>{fresh}{old}<RunsAll live={view==='live'} runs={view==='live'?queue.items:queue.recent} total={queue.running+queue.waiting+queue.queued} users={users} readAt={readAt}/></>:wait;
  const brand=brandOf(model?.name??models.default_model),shut=()=>setKey(null);
  return <div className="sx-page">{head}
    {tab==='models'?model?<Models {...props} config={config} testing={doing==='test'} tested={tested?.id===model.id?tested.ok?'ok':'bad':null} onTest={test} onKey={()=>{setKeyError('');setKey('');}} onPrice={()=>push({id:'price',title:'单价和计费时段'})}/>:<div className="sx-card sx-fill"><Fail title="暂无可用的模型" note="请联系开发人员接入模型"/></div>
      :tab==='usage'?usageProps?<>{!phone&&<Tools>{units}</Tools>}{old}<Usage {...usageProps} phoneUnit={phone&&units} onAll={()=>push({id:'usage',title:'用量明细'})} onBudget={()=>push({id:'budget',title:'每月预算'})}/></>:wait
      :queue?<>{fresh}{old}<Runs queue={queue} users={users} readAt={readAt} onLive={()=>push({id:'live',title:'正在运行'})} onEnded={()=>push({id:'ended',title:'最近结束'})}/></>:wait}
    {bar}
    {key!==null&&<Dialog title={`${config.credential.configured?'更换':'配置'} ${brand} 密钥`} busy={busy} onClose={shut} note={`仅保存在服务器，保存后不再显示。${config.credential.configured&&known.length>1?`${known.length===2?'两个':'所有'}模型同时更换。`:''}`} acts={<><button type="button" className="sx-btn" disabled={busy} onClick={shut}>取消</button><button type="submit" form="ai-key" className="sx-btn is-main" disabled={busy||!key.trim()}>{busy?'正在保存':'保存'}</button></>}>
      <form id="ai-key" className="ai-key" onSubmit={event=>{event.preventDefault();saveKey();}}><input className="text-input" type="password" aria-label="新密钥" placeholder="粘贴新密钥" autoComplete="new-password" maxLength={256} disabled={busy} value={key} onChange={event=>setKey(event.target.value)}/>{keyError&&<p role="alert">{keyError}</p>}</form></Dialog>}
  </div>;
}
