import {useBackStep} from "./backStep";
import {useEffect, useRef, useState} from 'react';
import {ArrowLeft, RefreshCw} from 'lucide-react';
import {type createAIConfigReader, fetchAdminAIQueue, fetchAdminAIUsage, saveAdminAIConfig, saveAICredential, syncAIPrices, testAIConnection, type AIAdminUsage, type AIConfig, type AIConfigValues, type AIModelSettings, type AIQueueState} from '../api';
import type {ManagedUser} from '../types';
import {AccessPage, PricingPage} from '../screens/AIModelPages';
import {MonitorPage, RunList} from '../screens/AIRunPages';
import {BudgetEditor, BudgetPage, UsageList, type Group, type Unit} from '../screens/AIUsagePages';
import {DiscardChangesDialog, useFadingScrollbars, useUnsavedChanges} from './Interaction';
import {brandOf} from './ModelBrand';
import {navigateTabs, SegmentedControl} from './SegmentedControl';
import {toast} from './Toaster';
import {WorkbenchLoading} from './WorkbenchLayout';
import {aiAmountError} from './aiConfigValues';
import './SettingsTabs.css';
import './AIConfigSettings.css';

const pages = [{id: 'models', label: '模型接入'}, {id: 'budget', label: '预算与用量'}, {id: 'concurrency', label: '运行监控'}] as const;
type Page = typeof pages[number]['id'];
const titles = {pricing: '计算口径', usage: '用量明细', limits: '每月预算', runs: '正在运行', recent: '最近结束'} as const;
type View = keyof typeof titles;
type Draft = Pick<AIConfigValues, 'budget' | 'models'>;
const draftOf = (config: AIConfig): Draft => ({models: config.models.value, budget: config.budget.value});
const message = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请重试。';

function invalidAmount(draft: Draft, section: keyof Draft): string {
  const {models, budget} = draft;
  const values = section === 'models' ? Object.values(models.prices).flatMap(rates => [rates.input, rates.cache, rates.output])
    : [budget.company_monthly_cny, budget.user_monthly_cny, ...Object.values(budget.user_overrides)];
  return values.map(value => aiAmountError(value === null ? '' : String(value), section === 'models' ? 1e4 : 1e9, section === 'budget')).find(Boolean) ?? '';
}

export function AIConfigSettings({reader, users, onBusy, onGuardChange}: {reader: ReturnType<typeof createAIConfigReader>; users: ManagedUser[]; onBusy: (value: boolean) => void; onGuardChange: (guard: (() => Promise<boolean>) | null) => void}) {
  const [page, setPage] = useState<Page>('models');
  const [view, setView] = useState<View | null>(null);
  const [config, setConfig] = useState<AIConfig | null>(() => reader.snapshot() ?? null);
  const [draft, setDraft] = useState<Draft | null>(() => config && draftOf(config));
  const [selected, setSelected] = useState('');
  const [unit, setUnit] = useState<Unit>('金额');
  const [group, setGroup] = useState<Group>('人员');
  const [limitField, setLimitField] = useState('');
  const [usage, setUsage] = useState<AIAdminUsage | null>(null);
  const [queue, setQueue] = useState<AIQueueState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [doing, setDoing] = useState<'test' | 'sync' | null>(null);
  const [error, setError] = useState<{text: string; stale: boolean} | null>(null);
  const [notice, setNotice] = useState('');
  const [key, setKey] = useState<string | null>(null);
  const [keyError, setKeyError] = useState('');
  const [dataError, setDataError] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const writing = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useFadingScrollbars(body);
  // 计算口径从两个页签都能进，改的是模型设置
  const section: keyof Draft | null = view === 'pricing' || page === 'models' ? 'models' : view === 'limits' ? 'budget' : null;
  const dirty = Boolean(config && draft && section && JSON.stringify(config[section].value) !== JSON.stringify(draft[section]));
  const leave = useUnsavedChanges(dirty, saving, '离开后，本页未保存的 AI 配置将不会保留。', 'ai-config-leave');
  useEffect(() => {onGuardChange(leave.request); return () => onGuardChange(null);}, [leave.request, onGuardChange]);
  useEffect(() => {if (view) heading.current?.focus();}, [view]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(null);
    void reader.read().then(value => {if (active) {setConfig(value); setDraft(draftOf(value));}})
      .catch(reason => {if (active) setError({text: message(reason), stale: false});}).finally(() => {if (active) setLoading(false);});
    return () => {active = false;};
  }, [reader, reload]);

  const recent = view === 'recent' ? 100 : 5;
  useEffect(() => {
    if (page === 'models') return;
    const controller = new AbortController(), live = () => !controller.signal.aborted;
    setDataError(''); setDataLoading(true);
    const request = page === 'budget' ? fetchAdminAIUsage(controller.signal).then(value => {if (live()) setUsage(value);})
      : fetchAdminAIQueue(controller.signal, recent).then(value => {if (live()) {setQueue(value); setReadAt(Date.now());}});
    void request.catch(reason => {if (live()) setDataError(message(reason));}).finally(() => {if (live()) setDataLoading(false);});
    return () => controller.abort();
  }, [page, recent, refresh]);
  useEffect(() => {
    if (page !== 'concurrency' || dataLoading || dataError) return;
    const timer = window.setInterval(() => {if (!document.hidden) setRefresh(value => value + 1);}, 10000);
    return () => clearInterval(timer);
  }, [page, dataLoading, dataError]);

  const open = async (nextPage: Page, nextView: View | null = null) => {
    if (!config || saving || (nextPage === page && nextView === view)) return;
    // 模型接入和它的计算口径是同一份草稿，来回看不用先保存
    if (!(page === 'models' && nextPage === 'models')) {
      if (!(await leave.request())) return;
      setDraft(draftOf(config)); setError(null); setNotice('');
    }
    setPage(nextPage); setView(nextView);
    body.current?.scrollTo({top: 0});
  };
  useBackStep(Boolean(view), () => void open(page));
  const change = (next: Partial<Draft>) => {setError(null); setDraft(current => current && {...current, ...next});};
  const run = async (action: () => Promise<void>, failed = (text: string) => setError({text, stale: true})) => {
    if (writing.current) return;
    writing.current = true; setSaving(true); onBusy(true); setError(null); setNotice('');
    try {await action();} catch (reason) {failed(message(reason));} finally {writing.current = false; setSaving(false); onBusy(false);}
  };
  const failToast = (text: string) => {toast(text, {tone: 'error'});};
  const save = () => {
    if (!config || !draft || !section || !dirty) return;
    const invalid = invalidAmount(draft, section);
    if (invalid) {setError({text: invalid, stale: false}); return;}
    void run(async () => {
      reader.clear();
      const saved = await saveAdminAIConfig(section, config[section].revision, draft[section]);
      setConfig(current => current && {...current, [section]: saved});
      setDraft(current => current && {...current, [section]: saved.value});
      toast('配置已保存。'); setRefresh(value => value + 1);
    });
  };
  const readLatest = () => run(async () => {
    reader.clear();
    const latest = await reader.read(), server = latest.models.value;
    setConfig(latest);
    // 同步来的官方价由服务器写入，草稿里只保留自己改的部分
    setDraft(current => current && {...current, models: {...current.models, validated_models: server.validated_models,
      pricing: Object.fromEntries(Object.entries(current.models.pricing).map(([id, {auto, periods, idle_ratio}]) => [id, {...server.pricing[id], auto, periods, idle_ratio}]))}});
    setNotice('已读取最新版本，草稿已保留，请核对后保存。');
  });
  const applyModels = (models: AIConfig['models']) => {
    setConfig(current => current && {...current, models: {...current.models, ...models}});
    setDraft(current => current && {...current, models: models.value});
  };
  const test = (model: string) => {
    setDoing('test');
    void run(async () => {
      if (!(await testAIConnection(model)).ok) throw new Error('模型连接测试未通过。');
      toast('连接正常。');
    }, failToast).finally(() => setDoing(null));
  };
  const sync = () => {
    setDoing('sync');
    void run(async () => {
      reader.clear();
      const {synced, changed, ...models} = await syncAIPrices();
      applyModels(models);
      if (synced) toast(changed ? '官方价有变化，已更新。' : '已同步，单价没有变化。'); else failToast('没读到官方价，沿用上次的单价。');
    }, failToast).finally(() => setDoing(null));
  };
  const saveKey = () => {
    if (!key?.trim()) return;
    setKeyError('');
    void run(async () => {
      reader.clear();
      const credential = await saveAICredential(key.trim());
      setConfig(current => current && {...current, credential});
      setKey(null); toast('密钥已更新。');
    }, setKeyError);
  };

  const tabs = <div role="tablist" aria-label="AI 配置分类" onKeyDown={navigateTabs}>{pages.map(item => <button key={item.id} id={`ai-config-tab-${item.id}`} type="button" role="tab" aria-selected={page === item.id} aria-controls="ai-config-panel" tabIndex={page === item.id ? 0 : -1} disabled={saving} onClick={() => void open(item.id)}>{item.label}</button>)}</div>;
  if (!config || !draft) return <section className="settings-page ai-config"><h2>AI 配置</h2><div className="feature-tabs">{tabs}</div>
    <div className="settings-page__scroll" aria-busy={loading}>{loading ? <WorkbenchLoading local title="正在读取 AI 配置…"/>
      : <div className="workspace-detail-empty"><p role="alert">{error?.text || 'AI 配置暂时不可用。'}</p><button className="secondary-button" type="button" onClick={() => setReload(value => value + 1)}>重新读取</button></div>}</div>
  </section>;

  // 只列接通过或已经开放的模型
  const {models, budget} = draft;
  const known = config.model_capabilities.filter(model => models.validated_models?.includes(model.id) || models.enabled_models.includes(model.id));
  const current = known.some(model => model.id === selected) ? selected : models.default_model;
  const modelProps = {config, models, known, selected: current, saving, dirty, onSelect: setSelected, onChange: (next: AIModelSettings) => change({models: next})};
  const usageProps = usage && {usage, users, config, unit, group, onGroup: setGroup};
  const total = queue ? queue.running + queue.waiting + queue.queued : 0;
  const waiting = !dataError && <WorkbenchLoading local title={page === 'budget' ? '正在读取本月用量…' : '正在读取运行状态…'}/>;
  const content = view === 'pricing' ? <PricingPage {...modelProps} syncing={doing === 'sync'} onSync={sync}/>
    : view === 'limits' ? <BudgetEditor budget={budget} users={users} saving={saving} focus={limitField} onChange={next => change({budget: next})}/>
    : page === 'models' ? <AccessPage {...modelProps} testing={doing === 'test'} onTest={() => test(current)} onKey={() => {setKeyError(''); setKey('');}} onPricing={() => void open('models', 'pricing')}/>
    : page === 'budget' ? usageProps ? view === 'usage' ? <UsageList {...usageProps}/>
      : <BudgetPage {...usageProps} onAll={() => void open('budget', 'usage')} onPricing={() => void open('budget', 'pricing')} onEdit={field => {setLimitField(field); void open('budget', 'limits');}}/> : waiting
    : !queue ? waiting : view === 'runs' ? <RunList runs={queue.items} total={total} users={users} readAt={readAt}/>
      : view === 'recent' ? <RunList runs={queue.recent} total={0} users={users} readAt={readAt}/>
      : <MonitorPage queue={queue} users={users} readAt={readAt} onOpen={next => void open('concurrency', next)}/>;

  const units = <SegmentedControl label="金额或 Token" value={unit} options={['金额', 'Token'] as const} onChange={setUnit}/>;
  return <section className="settings-page ai-config" aria-label="AI 配置">
    {view ? <div className="ai-title"><button type="button" className="icon-button" aria-label={`返回${pages.find(item => item.id === page)?.label}`} disabled={saving} onClick={() => void open(page)}><ArrowLeft size={18}/></button><h2 ref={heading} tabIndex={-1}>{titles[view]}</h2>{view === 'usage' && units}</div>
      : <><h2>AI 配置</h2><div className="feature-tabs">{tabs}
        {page === 'budget' && units}
        {page === 'concurrency' && <span className="ai-refresh">每 10 秒更新<button type="button" className="icon-button" aria-label="刷新状态" title="现在刷新" aria-busy={dataLoading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={16}/></button></span>}</div></>}
    <div className="settings-page__scroll fading-scrollbar" ref={body} id="ai-config-panel" role={view ? undefined : 'tabpanel'} aria-labelledby={view ? undefined : `ai-config-tab-${page}`} tabIndex={0}>
      {dataError && !section && <div className="ai-error" role="alert"><span>{dataError}</span><button type="button" className="secondary-button" onClick={() => setRefresh(value => value + 1)}>重试</button></div>}
      {content}
    </div>
    {section && (dirty || error || notice) && <footer className="ai-save"><span role={error ? 'alert' : 'status'} data-error={error ? true : undefined}>{error?.text || notice || '有未保存的修改'}</span>
      {error?.stale && <button type="button" className="secondary-button" disabled={saving} onClick={() => void readLatest()}>读取最新版本</button>}
      <button type="button" className="secondary-button" disabled={saving} onClick={() => {setDraft(draftOf(config)); setError(null); setNotice('');}}>取消</button>
      <button type="button" className="primary-button" disabled={saving || !dirty} onClick={save}>{saving ? '处理中…' : '保存'}</button></footer>}
    {leave.confirmation}
    {key !== null && <DiscardChangesDialog title={`${config.credential.configured ? '更换' : '填写'} ${brandOf(known.find(model => model.id === models.default_model)?.name ?? models.default_model)} 密钥`} description="只保存在服务器上，保存后不再显示。" cancelLabel="取消" confirmLabel="保存密钥" intent="primary" disabled={saving} confirmDisabled={!key.trim()} onCancel={() => setKey(null)} onDiscard={saveKey}>
      <div className="ai-key"><input type="password" aria-label="API Key" autoComplete="new-password" maxLength={256} disabled={saving} value={key} onChange={event => setKey(event.target.value)} onKeyDown={event => {if (event.key === 'Enter') {event.preventDefault(); saveKey();}}}/>{keyError && <p role="alert">{keyError}</p>}</div>
    </DiscardChangesDialog>}
  </section>;
}
