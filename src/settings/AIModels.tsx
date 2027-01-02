import {Fragment,useState,type CSSProperties} from 'react';
import type {AIConfig,AIModelSettings,AIPricingRule,AIRates} from '../api';
import {clock,daySegments,rate,SAMPLE,sampleCost} from '../components/aiConfigValues';
import {BrandIcon,brandOf,modelVersion} from '../components/ModelBrand';
import {PillMenu} from '../components/MoreMenu';
import {ArrowUp,Check,ChevronRight,Plus,RotateCw,X} from '../icons';
import {Seg} from './frame';
import {Toggle} from './ui';

type Model=AIConfig['model_capabilities'][number];
const DEPTH:Record<string,string>={auto:'自动',low:'低',medium:'中',high:'高',xhigh:'较高',max:'最高'};
const RATES=[['input','输入'],['cache','命中缓存的输入'],['output','输出']] as const;
/** 员工用得到的能力：看图只有部分模型行，其余接进来的都有。 */
const abilities=(model:Model)=>[...(model.supports_images?['图片理解']:[]),'联网搜索','深度思考','工具调用'].join('、');
const shortVersion=(model:Model)=>modelVersion(model.id).replace(new RegExp(`^${brandOf(model.name)}[-\\s]*`,'i'),'');
export type ModelProps={config:AIConfig;models:AIModelSettings;known:Model[];model:Model;busy:boolean;dirty:boolean;onPick:(id:string)=>void;onChange:(models:AIModelSettings)=>void};

const Cards=({known,models,model,busy,priced,onPick}:Pick<ModelProps,'known'|'models'|'model'|'busy'|'onPick'>&{priced?:boolean})=><div className="ai-models" role="radiogroup" aria-label="选择模型">{known.map(item=>{
  const open=models.enabled_models.includes(item.id),main=item.id===models.default_model,tag=priced?models.pricing[item.id].auto?'官方价':'手动设置':main?'默认':open?'':'未开放';
  return <button key={item.id} type="button" role="radio" aria-checked={item.id===model.id} className="sx-card" disabled={busy} onClick={()=>onPick(item.id)}><i data-off={!priced&&!open||undefined}><BrandIcon brand={brandOf(item.name)} size={28}/></i><span><b>{item.name}</b><small>{shortVersion(item)}</small></span>{tag&&<em data-main={!priced&&main||undefined}>{tag}</em>}</button>; /* ds-allow: 照定稿 */
})}</div>;

/** 员工选模型时看到的样子，跟着左边的设置变。 */
function Preview({model,efforts,value}:{model:Model;efforts:string[];value:string}) {
  const at=Math.max(0,efforts.indexOf(value)),share=efforts.length>1?at/(efforts.length-1):1,brand=brandOf(model.name);
  return <div className="ai-view" aria-hidden="true"><div className="ai-view__menu"><p><BrandIcon brand={brand} size={20}/>{model.name}<ChevronRight size={16}/></p><small>思考深度</small>
    <div className="ai-view__track" style={{'--at':share} as CSSProperties}><b/>{efforts.map((id,index)=><s key={id} data-in={index<at||undefined} style={{'--at':efforts.length>1?index/(efforts.length-1):1} as CSSProperties}/>)}<u/></div><div className="ai-view__names">{efforts.map(id=><span key={id} data-on={id===value||undefined}>{DEPTH[id]??id}</span>)}</div></div>
    <div className="ai-view__bar"><Plus size={20}/><span><BrandIcon brand={brand} size={16}/>{brand}<em>{DEPTH[value]??value}</em></span><b><ArrowUp size={18}/></b></div></div>;
}

/** 模型：谁能用、思考多深、连接和单价。 */
export function Models({config,models,known,model,busy,dirty,testing,tested,onPick,onChange,onTest,onKey,onPrice}:ModelProps&{testing:boolean;tested:'ok'|'bad'|null;onTest:()=>void;onKey:()=>void;onPrice:()=>void}) {
  const isDefault=model.id===models.default_model,open=models.enabled_models.includes(model.id),ready=config.credential.configured,price=models.prices[model.id],rule=models.pricing[model.id];
  const makeDefault=()=>{
    const efforts=models.allowed_efforts.filter(effort=>model.efforts.includes(effort));
    onChange({...models,default_model:model.id,enabled_models:open?models.enabled_models:[...models.enabled_models,model.id],allowed_efforts:efforts.length?efforts:['high'],default_effort:efforts.includes(models.default_effort)?models.default_effort:efforts[0]??'high'});
  };
  const allow=(effort:string)=>onChange({...models,allowed_efforts:models.allowed_efforts.includes(effort)?models.allowed_efforts.filter(item=>item!==effort):model.efforts.filter(item=>item===effort||models.allowed_efforts.includes(item))});
  const state:[string,string]=!ready?['wait','未配置密钥，配置后方可使用']:testing?['doing','正在测试连接']:tested==='ok'?['done','连接正常，刚刚测试']:tested==='bad'?['bad','连接失败，请检查密钥后重试']:['done',known.length>1?`密钥已配置，${known.length===2?'两':known.length} 个模型共用`.replace('两 ','两'):'密钥已配置'];
  return <>
    <Cards {...{known,models,model,busy,onPick}}/>
    <div className="sx-card ai-model">
      <header><div><h3>{model.name}</h3><small>{abilities(model)}</small></div><span>员工可用{isDefault?<small>默认模型始终开放</small>:<Toggle label="员工可用" on={open} disabled={busy} onChange={()=>onChange({...models,enabled_models:open?models.enabled_models.filter(id=>id!==model.id):[...models.enabled_models,model.id]})}/>}</span>{!isDefault&&<button type="button" className="sx-btn" disabled={busy} onClick={makeDefault}>设为默认</button>}</header>
      <div className="ai-depth"><div><h3>思考深度</h3><small>档位越高，思考越充分，耗时和费用也越高</small>
        <h4>默认档位</h4><Seg label="默认档位" value={models.default_effort} disabled={busy} items={model.efforts.map(id=>({id,label:DEPTH[id]??id}))} onChange={effort=>onChange({...models,default_effort:effort,allowed_efforts:model.efforts.filter(item=>item===effort||models.allowed_efforts.includes(item))})}/>
        <h4>员工可选</h4><div className="ai-checks" role="group" aria-label="员工可选">{model.efforts.map(id=>{const fixed=id===models.default_effort;return <button key={id} type="button" role="checkbox" aria-checked={models.allowed_efforts.includes(id)} aria-disabled={fixed||undefined} title={fixed?'默认档位始终可选':undefined} disabled={busy} onClick={()=>{if(!fixed)allow(id);}}><i><Check size={14}/></i>{DEPTH[id]??id}</button>;})}</div></div>
        <Preview model={model} efforts={model.efforts.filter(id=>models.allowed_efforts.includes(id))} value={models.default_effort}/></div>
      <div className="ai-row"><div><p>连接</p><small role="status"><i data-tone={state[0]}/>{state[1]}</small></div><button type="button" className="sx-btn" title={!ready?'请先配置密钥':dirty?'请先保存修改':'测试会产生少量用量'} disabled={!ready||dirty||busy} onClick={onTest}>测试连接</button><button type="button" className="sx-btn" disabled={busy} onClick={onKey}>{ready?'更换密钥':'配置密钥'}</button></div>
      <button type="button" className="ai-row" disabled={busy} onClick={onPrice}><div><p>单价和计费时段</p><small>输入 {rate(price.input)} 元，输出 {rate(price.output)} 元，每百万 Token，{rule.auto?'跟随官方价':'手动设置'}</small></div><ChevronRight size={18} aria-hidden="true"/></button>
    </div></>;
}

const dayText=(at:string)=>{
  const day=(value:Date)=>value.toLocaleDateString('sv',{timeZone:'Asia/Shanghai'}).slice(5),date=new Date(at);
  return `${day(date)===day(new Date())?'今天':day(date)} ${date.toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false})}`;
};
/** 单价和计费时段：跟着官方，或者自己填。 */
export function Prices({models,known,model,busy,dirty,syncing,changed,onPick,onChange,onSync}:Omit<ModelProps,'config'>&{syncing:boolean;changed:boolean|null;onSync:()=>void}) {
  const [editing,setEditing]=useState(false),rates=models.prices[model.id],rule=models.pricing[model.id],split=rule.periods.length>0,cost=sampleCost(rates),ratio=Number(rule.idle_ratio);
  const missed=rule.failed_at&&(!rule.synced_at||Date.parse(rule.failed_at)>Date.parse(rule.synced_at));
  const set=(next:Partial<AIPricingRule>,prices:AIRates=rates)=>onChange({...models,prices:{...models.prices,[model.id]:prices},pricing:{...models.pricing,[model.id]:{...rule,...next}}});
  const follow=()=>{
    setEditing(false);
    if(rule.auto||!rule.official)return set({auto:!rule.auto});
    const {periods,idle_ratio,...official}=rule.official;set({auto:true,periods,idle_ratio},official);
  };
  const setPeriods=(periods:number[][])=>set({periods,idle_ratio:periods.length&&ratio===1?'0.5':rule.idle_ratio}),last=rule.periods.at(-1)?.[1]??480,segments=daySegments(rule.periods);
  const idle=!split?'全天同价':`空闲时段${ratio===.5?'半价':`按 ${rate(ratio*100)}% 计算`}，周末和法定节假日全天按空闲计算`,marks=[...new Set([0,...segments.map(item=>item.end)])];
  return <div className="sx-page">
    {known.length>1&&<Cards priced {...{known,models,model,busy,onPick}}/>}
    <div className="sx-card ai-price">
      <header><h3>元 / 百万 Token</h3>{rule.auto&&<><small data-bad={missed||undefined} role="status">{syncing?'正在同步官方价':missed?'未读取到官方价，沿用上次单价':rule.synced_at?`${dayText(rule.synced_at)} 已同步${changed===false?'，单价无变化':''}`:'尚未同步'}</small><button type="button" className="sx-icon" aria-label="立即同步" title={dirty?'请先保存修改':'立即同步'} disabled={syncing||dirty||busy} onClick={onSync}><RotateCw size={18} className={syncing?'sx-spin':''}/></button></>}
        <span>跟随官方价<Toggle label="跟随官方价" on={rule.auto} disabled={busy||syncing} onChange={follow}/></span></header>
      <div className="ai-rates">{RATES.map(([key,label])=><div key={key}><small>{label}</small><p>{rule.auto?<strong>{rate(rates[key])}</strong>:<input className="ai-in" aria-label={`${label}单价`} inputMode="decimal" autoComplete="off" maxLength={24} disabled={busy} value={String(rates[key])} onChange={event=>set({},{...rates,[key]:event.target.value.trim()})}/>}
        <small>{[split&&`空闲 ${rate((Number(rates[key])||0)*ratio)}`,!rule.auto&&rule.official&&`官方 ${rate(rule.official[key])}`].filter(Boolean).join('，')}</small></p></div>)}</div>
      <div className="ai-times"><header><h3>计费时段</h3><small>{idle}</small>{!rule.auto&&<button type="button" className="sx-btn" aria-expanded={editing} disabled={busy} onClick={()=>setEditing(!editing)}>{editing?'收起':'调整时段'}</button>}</header>
        <div className="ai-day" role="img" aria-label={split?`高峰 ${rule.periods.map(([from,to])=>`${clock(from)} 到 ${clock(to)}`).join('、')}`:'全天同价'}>{segments.map(({start,end,peak})=><i key={start} data-peak={peak||undefined} style={{flex:end-start}}>{split?end-start>=120&&(peak?'高峰':'空闲'):'全天同价'}</i>)}</div>
        <div className="ai-axis">{marks.map((at,index)=><span key={at} data-near={index>1&&at-marks[index-1]<180&&at<1440||undefined} style={at&&at<1440?{left:`${at/14.4}%`}:undefined} data-end={at===1440||undefined}>{clock(at)}</span>)}</div>
        {editing&&!rule.auto&&<Periods periods={rule.periods} full={last>1320} onChange={setPeriods} onAdd={()=>setPeriods([...rule.periods,[last+60,last+120]])}/>}</div></div>
    <div className="sx-card ai-sample"><header><h3>单次聊天费用估算</h3>{split&&<small>按高峰单价</small>}</header><div>{([[`新输入 ${SAMPLE.input.toLocaleString()}`,cost.input],[`命中缓存 ${SAMPLE.cache.toLocaleString()}`,cost.cache],[`输出 ${SAMPLE.output}`,cost.output]] as const).map(([name,value],index)=><Fragment key={name}>{index>0&&<em>+</em>}<div><small>{name}</small><p>{value.toFixed(4)} 元</p></div></Fragment>)}<em>=</em><div><small>本次费用</small><p>{cost.total.toFixed(4)} 元</p></div></div></div>
    <small className="ai-note">单次最多读取 {model.context_window.toLocaleString()}、生成 {model.output_tokens.toLocaleString()} Token。每月 1 日（北京时间）重新统计；此处为估算，以服务商账单为准。</small>
  </div>;
}

const HOURS=Array.from({length:25},(_,hour)=>hour*60);
function Periods({periods,full,onChange,onAdd}:{periods:number[][];full:boolean;onChange:(periods:number[][])=>void;onAdd:()=>void}) {
  // 只给不会和别的段重叠的钟点；官方价带分钟时，把现在的值也留着
  const options=(from:number,to:number,value:number)=>[...new Set([...HOURS.filter(item=>item>=from&&item<=to),value])].sort((a,b)=>a-b).map(item=>({value:String(item),label:clock(item)}));
  const pick=(index:number,side:0|1,value:number)=>onChange(periods.map((period,at)=>at!==index?period:side?[period[0],value]:[value,period[1]]));
  return <div className="ai-periods">{periods.map(([from,to],index)=><span key={index}>
    <PillMenu label={`第 ${index+1} 段开始`} text={clock(from)} value={String(from)} options={options((periods[index-1]?.[1]??-60)+60,to-60,from)} onSelect={value=>pick(index,0,Number(value))}/>到
    <PillMenu label={`第 ${index+1} 段结束`} text={clock(to)} value={String(to)} options={options(from+60,(periods[index+1]?.[0]??1500)-60,to)} onSelect={value=>pick(index,1,Number(value))}/>
    <button type="button" className="sx-icon" aria-label={`移除第 ${index+1} 段`} title="移除" onClick={()=>onChange(periods.filter((_,at)=>at!==index))}><X size={16}/></button></span>)}
    <button type="button" className="sx-btn" disabled={full} onClick={onAdd}>添加时段</button></div>;
}
