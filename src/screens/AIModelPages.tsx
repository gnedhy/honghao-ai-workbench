import {Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode} from 'react';
import {ArrowUp, ChevronLeft, ChevronRight, Plus, RefreshCw, X} from 'lucide-react';
import type {AIConfig, AIModelSettings, AIPricingRule, AIRates} from '../api';
import {BrandIcon, brandOf, modelVersion} from '../components/ModelBrand';
import {SegmentedControl} from '../components/SegmentedControl';
import {Switch} from '../components/Switch';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {clock, daySegments, rate, SAMPLE, sampleCost, yuan} from '../components/aiConfigValues';

type Capability = AIConfig['model_capabilities'][number];
const effortName: Record<string, string> = {auto: '自动', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高'};
const LOGO = 24; // ds-allow: 模型卡里的品牌标志，定稿 23px
const rateLabels = {input: '输入', cache: '命中缓存的输入', output: '输出'} as const;
const rateKeys = Object.keys(rateLabels) as (keyof AIRates)[];

/** 员工在系统里用得到的能力：图片只有部分模型能看，其余是接入的模型都有的（联网由系统提供搜索）。 */
const abilities = (model: Capability) => [...(model.supports_images ? ['图片理解'] : []), '联网搜索', '深度思考', '工具调用'];

/** 一排模型卡：放不下时左右滑，两端用箭头按钮提示。 */
export function ModelCards({models, selected, disabled, onSelect, tags, closed}: {closed?: (model: Capability) => boolean; models: Capability[]; selected: string; disabled: boolean; onSelect: (id: string) => void; tags: (model: Capability) => ReactNode}) {
  const list = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({left: false, right: false});
  // 黑边只跟着点击走：刚打开时不标，只有一个模型时没得选，也不标
  const [clicked, setClicked] = useState(false), many = models.length > 1;
  // 卡片只写品牌；同一家有几个模型时写全名，才分得清
  const label = (name: string) => models.filter(model => brandOf(model.name) === brandOf(name)).length > 1 ? name : brandOf(name);
  const measure = useCallback(() => {
    const node = list.current;
    if (!node) return;
    const left = node.scrollLeft > 4, right = node.scrollLeft + node.clientWidth < node.scrollWidth - 4;
    setEdges(current => current.left === left && current.right === right ? current : {left, right});
  }, []);
  useEffect(() => {
    measure();
    const resize = new ResizeObserver(measure);
    if (list.current) resize.observe(list.current);
    return () => resize.disconnect();
  }, [measure, models.length]);
  const move = (side: number) => list.current?.scrollBy({left: side * 234, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  return <div className="ai-models" data-left={edges.left || undefined} data-right={edges.right || undefined}>
    <div ref={list} role="group" aria-label="选择模型" onScroll={measure}>{models.map(model => <button key={model.id} type="button" className="ai-model" data-choice={many || undefined} data-picked={many && clicked && model.id === selected || undefined} aria-pressed={model.id === selected} data-closed={closed?.(model) || undefined} disabled={disabled} onClick={() => {setClicked(true); onSelect(model.id);}}>
      <span className="ai-model__logo"><i>{/^deepseek/i.test(model.name) ? <BrandIcon brand={model.name} size={LOGO}/> : model.name[0]}</i></span>
      <span><strong>{label(model.name)}</strong><span className="ai-model__tags">{tags(model)}</span></span>
    </button>)}</div>
    {edges.left && <button type="button" className="ai-models__move" data-side="left" aria-label="往前看模型" onClick={() => move(-1)}><ChevronLeft size={18}/></button>}
    {edges.right && <button type="button" className="ai-models__move" data-side="right" aria-label="往后看模型" onClick={() => move(1)}><ChevronRight size={18}/></button>}
  </div>;
}

type PageProps = {config: AIConfig; models: AIModelSettings; known: Capability[]; selected: string; saving: boolean; dirty: boolean; onSelect: (id: string) => void; onChange: (models: AIModelSettings) => void};

export function AccessPage({config, models, known, selected, saving, dirty, testing, onSelect, onChange, onTest, onKey, onPricing}: PageProps & {testing: boolean; onTest: () => void; onKey: () => void; onPricing: () => void}) {
  const model = known.find(item => item.id === selected) ?? known[0];
  if (!model) return null;
  const isDefault = model.id === models.default_model, enabled = models.enabled_models.includes(model.id);
  const provider = brandOf(model.name), configured = config.credential.configured;
  const allowed = model.efforts.filter(effort => models.allowed_efforts.includes(effort));
  const setDefault = () => {
    const efforts = models.allowed_efforts.filter(effort => model.efforts.includes(effort));
    onChange({...models, default_model: model.id, enabled_models: enabled ? models.enabled_models : [...models.enabled_models, model.id],
      allowed_efforts: efforts.length ? efforts : ['high'], default_effort: efforts.includes(models.default_effort) ? models.default_effort : efforts[0] ?? 'high'});
  };
  const index = Math.max(0, allowed.indexOf(models.default_effort));
  return <>
    <ModelCards models={known} selected={model.id} disabled={saving} onSelect={onSelect} closed={item => !models.enabled_models.includes(item.id)} tags={item => <>
      {item.id === models.default_model && <b>默认</b>}
      {!models.enabled_models.includes(item.id) ? <em>未开放</em> : item.supports_images && <span>图片理解</span>}
    </>}/>
    <section className="ai-card ai-access" aria-label={`${model.name} 设置`}>
      <header><h3 className="ai-tagged">{model.name}<span className="ai-tag ai-tag--mono">{modelVersion(model.id).replace(`${provider}-`, '')}</span>{abilities(model).map(name => <span className="ai-tag ai-tag--ability" key={name}>{name}</span>)}</h3><span id="ai-model-open">员工可用</span>
        <Switch aria-labelledby="ai-model-open" aria-checked={enabled} title={isDefault ? '默认模型一直开放' : undefined} disabled={saving || isDefault}
          onClick={() => onChange({...models, enabled_models: enabled ? models.enabled_models.filter(id => id !== model.id) : [...models.enabled_models, model.id]})}/>
        {!isDefault && <button type="button" className="secondary-button" disabled={saving} onClick={setDefault}>设为默认</button>}
      </header>
      <div className="ai-effort">
        <div>
          <h4>推理强度</h4><p>越高想得越细，也越慢、花费越多</p>
          <strong>默认档位</strong>
          <SegmentedControl label="默认推理档位" value={models.default_effort} options={model.efforts} renderOption={effort => effortName[effort] ?? effort} disabled={saving}
            onChange={effort => onChange({...models, default_effort: effort, allowed_efforts: model.efforts.filter(item => item === effort || models.allowed_efforts.includes(item))})}/>
          <strong>员工可以选</strong>
          <div className="ai-effort__choices">{model.efforts.map(effort => <label key={effort}><input type="checkbox" checked={models.allowed_efforts.includes(effort)} disabled={models.default_effort === effort}
            onChange={event => onChange({...models, allowed_efforts: event.target.checked ? model.efforts.filter(item => item === effort || models.allowed_efforts.includes(item)) : models.allowed_efforts.filter(item => item !== effort)})}/>{effortName[effort] ?? effort}</label>)}</div>
        </div>
        {/* 员工在输入栏里看到的样子，只看不点 */}
        <div className="ai-preview" aria-hidden="true">
          <div className="ai-preview__menu"><strong>{effortName[models.default_effort]}</strong><span>{model.name}<ChevronRight size={14}/></span>
            {allowed.length > 1 && <><div className="effort-track" style={{'--effort-fill': `${100 * index / (allowed.length - 1)}%`} as CSSProperties}><div className="effort-stops">{allowed.map(effort => <i key={effort}/>)}</div></div>
              <div className="ai-preview__levels">{allowed.map(effort => effort === models.default_effort ? <b key={effort}>{effortName[effort]}</b> : <span key={effort}>{effortName[effort]}</span>)}</div></>}
          </div>
          <div className="ai-preview__composer"><Plus size={16}/><span><b>{provider}</b>{effortName[models.default_effort]}</span><i><ArrowUp size={16}/></i></div>
        </div>
      </div>
      <div className="ai-row"><div><h4 className="ai-tagged">{provider} 连接<span className="ai-tag"><i className="ai-dot" data-on={configured || undefined}/>{configured ? '已配置' : '未配置'}</span></h4></div>
        <button type="button" className="secondary-button" title={dirty ? '先保存修改再测试' : '会产生少量用量，计入预算'} disabled={!configured || dirty || saving} onClick={onTest}>{testing ? '测试中…' : '测试连接'}</button>
        <button type="button" className="secondary-button" disabled={saving} onClick={onKey}>{configured ? '更换密钥' : '填写密钥'}</button></div>
      <button type="button" className="ai-row" disabled={saving} onClick={onPricing}><div><h4>单价和模型说明</h4><p>{models.pricing[model.id]?.periods.length ? '高峰和空闲单价' : '单价'}、上下文长度</p></div><ChevronRight size={18}/></button>
    </section>
  </>;
}

const today = (at: string) => {
  const date = new Date(at), time = date.toLocaleTimeString('zh-CN', {timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false});
  const day = (value: Date) => value.toLocaleDateString('zh-CN', {timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric'});
  return `${day(date) === day(new Date()) ? '今天' : day(date)} ${time}`;
};

function syncState(rule: AIPricingRule) {
  if (rule.failed_at && (!rule.synced_at || Date.parse(rule.failed_at) > Date.parse(rule.synced_at))) return {text: '没读到官方价，沿用上次的单价', failed: true};
  return {text: rule.synced_at ? `${today(rule.synced_at)} 已同步` : '还没有同步过', failed: false};
}

const hours = Array.from({length: 25}, (_, hour) => hour * 60);
function PeriodEditor({periods, onChange}: {periods: number[][]; onChange: (periods: number[][]) => void}) {
  const last = periods.at(-1)?.[1] ?? 480;
  const pick = (index: number, side: 0 | 1, value: number) => onChange(periods.map((period, at) => at !== index ? period : side ? [period[0], value] : [value, period[1]]));
  // 只给不会重叠的时刻；官方价带分钟时，把当前值也留在选项里。
  const options = (from: number, to: number, value: number) => [...new Set([...hours.filter(item => item >= from && item <= to), value])].sort((a, b) => a - b).map(item => ({value: String(item), label: clock(item)}));
  return <div className="ai-periods__edit">{periods.map(([start, end], index) => <span key={index}>高峰
    <WorkbenchOptionMenu label={`第 ${index + 1} 段开始`} value={String(start)} options={options((periods[index - 1]?.[1] ?? -60) + 60, end - 60, start)} onSelect={value => pick(index, 0, Number(value))}/>至
    <WorkbenchOptionMenu label={`第 ${index + 1} 段结束`} value={String(end)} options={options(start + 60, (periods[index + 1]?.[0] ?? 1500) - 60, end)} onSelect={value => pick(index, 1, Number(value))}/>
    <button type="button" className="icon-button" aria-label={`删除第 ${index + 1} 段高峰`} title="删除" onClick={() => onChange(periods.filter((_, at) => at !== index))}><X size={14}/></button></span>)}
    <button type="button" className="secondary-button" disabled={last > 1320} onClick={() => onChange([...periods, [last + 60, last + 120]])}><Plus size={14}/>加一段高峰</button></div>;
}

export function PricingPage({models, known, selected, saving, dirty, syncing, onSelect, onChange, onSync}: PageProps & {syncing: boolean; onSync: () => void}) {
  const [editing, setEditing] = useState(false);
  const model = known.find(item => item.id === selected) ?? known[0];
  if (!model) return null;
  const rates = models.prices[model.id], rule = models.pricing[model.id], state = syncState(rule), cost = sampleCost(rates);
  const setRule = (next: Partial<AIPricingRule>, prices: AIRates = rates) => onChange({...models, prices: {...models.prices, [model.id]: prices}, pricing: {...models.pricing, [model.id]: {...rule, ...next}}});
  const toggle = () => {
    setEditing(false);
    if (rule.auto || !rule.official) return setRule({auto: !rule.auto});
    const {periods, idle_ratio, ...official} = rule.official;
    setRule({auto: true, periods, idle_ratio}, official);
  };
  const segments = daySegments(rule.periods), split = rule.periods.length > 0;
  return <>
    <ModelCards models={known} selected={model.id} disabled={saving} onSelect={id => {setEditing(false); onSelect(id);}} tags={item => <span>{models.pricing[item.id]?.auto ? '官方价' : '手动价'}</span>}/>
    <section className="ai-card ai-price" aria-label={`${model.name} 单价`}>
      <header><h3>{model.name} 单价</h3><small>元 / 百万 Token</small>
        {rule.auto && <span className="ai-price__sync" data-failed={state.failed || undefined} role="status">{syncing ? '正在读取官方价…' : state.text}<button type="button" className="icon-button" aria-label="现在同步官方价" title={dirty ? '先保存修改再同步' : '现在同步'} aria-busy={syncing} disabled={syncing || dirty || saving} onClick={onSync}><RefreshCw size={14}/></button></span>}
        <strong id="ai-price-auto">自动同步官方价</strong><Switch aria-labelledby="ai-price-auto" aria-checked={rule.auto} disabled={saving || syncing} onClick={toggle}/>
      </header>
      <div className="ai-price__rates">{rateKeys.map(key => <div key={key}><label htmlFor={`ai-rate-${key}`}>{rateLabels[key]}</label>
        {rule.auto ? <p id={`ai-rate-${key}`}><strong>{rate(rates[key])}</strong>{split ? `空闲 ${rate(Number(rates[key]) * Number(rule.idle_ratio))}` : '全天'}</p>
          : <p><input id={`ai-rate-${key}`} inputMode="decimal" autoComplete="off" maxLength={24} disabled={saving} value={String(rates[key])} onChange={event => setRule({}, {...rates, [key]: event.target.value.trim()})}/>{rule.official && `官方 ${rate(rule.official[key])}`}</p>}
      </div>)}</div>
      <div className="ai-periods">
        <div><h4>计价时段</h4>{!rule.auto ? <button type="button" className="ai-link" aria-expanded={editing} disabled={saving} onClick={() => setEditing(value => !value)}>{editing ? '收起' : '改时段'}</button>
          : split && <p>{Number(rule.idle_ratio) === .5 ? '空闲按半价' : `空闲按 ${rate(Number(rule.idle_ratio) * 100)}% 计`}，周末和法定节假日全天算空闲</p>}</div>
        <div className="ai-periods__bar">{segments.map(item => <span key={item.start} data-peak={item.peak || undefined} style={{flexGrow: item.end - item.start}}>{split ? item.peak ? '高峰' : '空闲' : '全天同价'}</span>)}</div>
        <div className="ai-periods__scale" aria-hidden="true">{[0, ...segments.map(item => item.end)].map(at => <span key={at} data-at={at === 0 ? 'start' : at === 1440 ? 'end' : undefined} style={{left: `${at / 14.4}%`}}>{clock(at)}</span>)}</div>
        {editing && !rule.auto && <PeriodEditor periods={rule.periods} onChange={periods => setRule({periods, idle_ratio: periods.length && Number(rule.idle_ratio) === 1 ? '0.5' : rule.idle_ratio})}/>}
      </div>
    </section>
    <section className="ai-card ai-sample" aria-label="一次对话怎么算">
      <header><h3>一次对话怎么算</h3><small>{split ? '按高峰单价' : '按现在的单价'}</small></header>
      <div>{([['input', '新输入'], ['cache', '命中缓存'], ['output', '输出']] as const).map(([key, label], index) => <Fragment key={key}>{index > 0 && <i aria-hidden="true">+</i>}
        <span className="ai-sample__part"><small>{label} {SAMPLE[key].toLocaleString('zh-CN')}</small><strong>{yuan(cost[key], 4)}</strong><small>× {rate(Number(rates[key]) || 0)} 元 / 百万</small></span></Fragment>)}
        <i aria-hidden="true">=</i><span className="ai-sample__total"><small>这次花了</small><strong>{yuan(cost.total, 4)}</strong></span></div>
    </section>
    <p className="ai-note">{model.name} 一次最多读 {model.context_window.toLocaleString('zh-CN')} Token，最多写 {model.output_tokens.toLocaleString('zh-CN')} Token。<br/>按北京时间自然月统计，每月 1 日从零开始。这里是估算，实际扣费以服务商账单为准。</p>
  </>;
}
