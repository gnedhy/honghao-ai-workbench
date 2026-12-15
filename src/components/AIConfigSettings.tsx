import {SearchField} from "./SearchField";
import {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {ArrowLeft, Banknote, Bot, ChevronRight, CircleCheck, Gauge, KeyRound, RefreshCw, Search, Users} from 'lucide-react';
import {type createAIConfigReader, fetchAdminAIQueue, fetchAdminAIUsage, saveAdminAIConfig, saveAICredential, testAIConnection, type AIAdminUsage, type AIConfig, type AIConfigSection, type AIConfigValues, type AIQueueState} from '../api';
import type {ManagedUser} from '../types';
import {useFadingScrollbars, useUnsavedChanges} from './Interaction';
import {toast} from './Toaster';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import {BrandIcon,modelVersion} from './ModelBrand';
import {EmptyState,WorkbenchLoading} from './WorkbenchLayout';
import {aiAmountError, budgetUsage, money} from './aiConfigValues';
import './AIConfigSettings.css';

const pages = ['模型接入', '预算与用量', '运行监控'] as const;
const sections: Record<typeof pages[number], AIConfigSection> = {'模型接入': 'models', '预算与用量': 'budget', '运行监控': 'concurrency'};
const effortName: Record<string, string> = {auto: '自动', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高', none: '关闭推理'};
type EditableConfig = Pick<AIConfigValues, 'budget' | 'models'>;
const editableConfig = (config: AIConfig): EditableConfig => ({models: config.models.value, budget: config.budget.value});
const count = (value: number) => Number(value).toLocaleString('zh-CN');
const message = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请重试。';

function numericFields(config: AIConfig, section: AIConfigSection): Record<string, string> {
  if (section === 'models') return Object.fromEntries(Object.entries(config.models.value.prices).flatMap(([model, rates]) => Object.entries(rates).map(([name, value]) => [`${model}:${name}`, String(value)])));
  if (section === 'budget') {
    const budget = config.budget.value;
    return {company_monthly_cny: budget.company_monthly_cny == null ? '' : String(budget.company_monthly_cny), user_monthly_cny: budget.user_monthly_cny == null ? '' : String(budget.user_monthly_cny), ...Object.fromEntries(Object.entries(budget.user_overrides).map(([owner, amount]) => [`user:${owner}`, amount == null ? '' : String(amount)]))};
  }
  return {};
}

const rateLabels = {input:'未缓存输入', cache:'缓存输入', output:'输出'};
function detailRows(values: Record<string, string>) {
  return Object.entries(values).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>);
}

function Card({icon, title, hint, action, children}: {icon: ReactNode; title: string; hint?: string; action?: ReactNode; children: ReactNode}) {
  return <section className="ai-config__group"><div className="ai-config__group-heading"><h3 title={hint}>{icon}{title}</h3>{action}</div><div className="ai-config__card">{children}</div></section>;
}

const BudgetUsageTable = lazy(() => import('./AIBudgetUsageTable'));
const RunList = lazy(() => import('../screens/AIRunList'));

export function AIConfigSettings({reader, users, onBusy, onGuardChange}: {reader: ReturnType<typeof createAIConfigReader>; users: ManagedUser[]; onBusy: (value: boolean) => void; onGuardChange: (guard: (() => Promise<boolean>) | null) => void}) {
  const [page, setPage] = useState<typeof pages[number]>('模型接入');
  const [editingOverrides, setEditingOverrides] = useState(false);
  const [detail, setDetail] = useState<'reasoning' | 'access' | 'billing' | 'usage' | null>(null);
  const [editingPrices, setEditingPrices] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const section = sections[page];
  const [config, setConfig] = useState<AIConfig | null>(() => reader.snapshot() ?? null);
  const [draft, setDraft] = useState<EditableConfig | null>(() => config && editableConfig(config));
  const [numbers, setNumbers] = useState<Record<string, string>>(() => config ? numericFields(config, 'models') : {});
  const [key, setKey] = useState('');
  const [usage, setUsage] = useState<AIAdminUsage | null>(null);
  const [queue, setQueue] = useState<AIQueueState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [validationError, setValidationError] = useState(false);
  const [notice, setNotice] = useState('');
  const [dataError, setDataError] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const [dataReadAt, setDataReadAt] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const writing = useRef(false);
  const body = useRef<HTMLDivElement>(null);
  const subheading = useRef<HTMLHeadingElement>(null);
  const overrideEntry = useRef<HTMLButtonElement>(null);
  useFadingScrollbars(body);
  useEffect(() => {if (editingOverrides) subheading.current?.focus(); else overrideEntry.current?.focus();}, [editingOverrides]);
  useEffect(() => {if (detail) subheading.current?.focus();}, [detail]);
  const dirty = Boolean(config && draft && section !== 'concurrency' && (JSON.stringify(config[section].value) !== JSON.stringify(draft[section]) || JSON.stringify(numericFields(config, section)) !== JSON.stringify(numbers) || key));
  const leave = useUnsavedChanges(dirty, saving, '离开后，本页未保存的 AI 配置将不会保留。', 'ai-config-leave');
  useEffect(() => {onGuardChange(leave.request); return () => onGuardChange(null);}, [leave.request, onGuardChange]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    void reader.read().then(value => {
      if (!active) return;
      setConfig(value); setDraft(editableConfig(value));
      setNumbers(numericFields(value, 'models'));
    }).catch(reason => {if (active) setError(message(reason));}).finally(() => {if (active) setLoading(false);});
    return () => {active = false;};
  }, [reader, reload]);
  useEffect(() => {
    if (section === 'models') return;
    const controller = new AbortController();
    setDataError(''); setDataLoading(true);
    const request = section === 'budget' ? fetchAdminAIUsage(controller.signal).then(value => {if (!controller.signal.aborted) setUsage(value);}) : fetchAdminAIQueue(controller.signal).then(value => {if (!controller.signal.aborted) setQueue(value);});
    void request.then(() => {if (!controller.signal.aborted) setDataReadAt(Date.now());}).catch(reason => {if (!controller.signal.aborted) setDataError(message(reason));}).finally(() => {if (!controller.signal.aborted) setDataLoading(false);});
    return () => controller.abort();
  }, [section, refresh]);

  useEffect(() => {
    if (section !== 'concurrency' || dataLoading || dataError) return;
    const timer = window.setInterval(() => {if (!document.hidden) setRefresh(value => value + 1);}, 10000);
    return () => clearInterval(timer);
  }, [section, dataLoading, dataError]);

  const changePage = async (next: typeof pages[number]) => {
    if (next === page || !config || !(await leave.request())) return;
    setDraft(editableConfig(config));
    setNumbers(numericFields(config, sections[next])); setKey(''); setError(''); setNotice(''); setEditingOverrides(false); setDetail(null); setDataReadAt(null); setPage(next);
    body.current?.scrollTo({top: 0});
  };
  const run = async (action: () => Promise<void>) => {
    if (writing.current) return;
    writing.current = true; setSaving(true); onBusy(true); setError(''); setValidationError(false); setNotice('');
    try {await action();} catch (reason) {setError(message(reason));} finally {writing.current = false; setSaving(false); onBusy(false);}
  };
  const numberField = (name: string, label: string, optional = false) => <label key={name} className="ai-config__field">{label}<input ref={element => {if (element) element.setCustomValidity(aiAmountError(numbers[name] ?? '', section === 'models' ? 10000 : 1000000000, optional));}} aria-label={label} inputMode="decimal" type="number" step="any" min={0} max={section === 'models' ? 10000 : 1000000000} required={!optional} value={numbers[name] ?? ''} placeholder={optional ? '未设置' : undefined} onChange={event => {if (validationError) {setError(''); setValidationError(false);} setNumbers(current => ({...current, [name]: event.target.value}));}}/></label>;
  const cancel = async () => {
    if (!config || !(await leave.request())) return;
    setDraft(editableConfig(config));
    setNumbers(numericFields(config, section)); setKey(''); setError(''); setNotice('');
  };
  const save = async () => {
    if (!config || !draft || !dirty || section === 'concurrency') return;
    for (const amount of Object.values(numbers)) {
      const invalid = aiAmountError(amount, section === 'models' ? 10000 : 1000000000, section === 'budget');
      if (invalid) {setError(invalid); setValidationError(true); return;}
    }
    await run(async () => {
      reader.clear();
      const value = structuredClone(draft[section]);
      let credentialUpdated = false;
      if (section === 'models') {
        const models = value as AIConfigValues['models'];
        models.prices = Object.fromEntries(Object.keys(models.prices).map(model => [model, {input: numbers[`${model}:input`], cache: numbers[`${model}:cache`], output: numbers[`${model}:output`]}]));
        if (key.trim()) {
          const credential = await saveAICredential(key.trim());
          setConfig(current => current ? {...current, credential} : current); setKey('');
          credentialUpdated = true;
        }
      } else {
        const budget = value as AIConfigValues['budget'];
        budget.company_monthly_cny = numbers.company_monthly_cny === '' ? null : numbers.company_monthly_cny;
        budget.user_monthly_cny = numbers.user_monthly_cny === '' ? null : numbers.user_monthly_cny;
        budget.user_overrides = Object.fromEntries(Object.keys(budget.user_overrides).map(owner => [owner, numbers[`user:${owner}`] === '' ? null : numbers[`user:${owner}`]]));
      }
      const saved = await saveAdminAIConfig(section, config[section].revision, value).catch(reason => {
        if (credentialUpdated) throw new Error(`密钥已更新；模型配置未保存：${message(reason)}`);
        throw reason;
      });
      const updated = {...config, [section]: saved};
      // Credential may have been saved independently before this section succeeds.
      setConfig(current => current ? {...current, [section]: saved} : updated);
      setDraft(current => current ? {...current, [section]: saved.value} : current);
      setNumbers(numericFields(updated, section)); toast('配置已保存。'); setRefresh(current => current + 1);
    });
  };
  const readLatest = () => run(async () => {
    reader.clear();
    const latest = await reader.read();
    setConfig(latest);
    setDraft(current => current ? {...current,
      models: {...current.models, validated_models: latest.models.value.validated_models},
    } : current);
    setNotice('已读取最新版本，草稿已保留，请核对后保存。');
  });
  // 页签指示条：量出选中页签的位置，交给 CSS 滑过去（见 COMPONENTS「页签」）
  const tabList=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{const list=tabList.current;const tab=list?.querySelector<HTMLElement>('[aria-selected=true]');if(!list||!tab)return;
    list.style.setProperty('--tab-x',`${tab.offsetLeft}px`);list.style.setProperty('--tab-w',`${tab.offsetWidth}px`);
    if(!list.dataset.ready)requestAnimationFrame(()=>{list.dataset.ready='true';});});
  const navigation = <><div className="ai-config__heading"><h2>AI 配置</h2><p>管理模型接入、预算和运行状态。</p></div>
    <div className="ai-config__tabs" ref={tabList} role="tablist" aria-label="AI 配置分类">{pages.map(item => <button key={item} id={`ai-config-tab-${sections[item]}`} type="button" role="tab" aria-selected={page === item} aria-controls="ai-config-panel" tabIndex={page === item ? 0 : -1} disabled={saving || !config} onClick={() => void changePage(item)} onKeyDown={event => {
      const index = pages.indexOf(item);
      const next = event.key === 'ArrowRight' ? pages[(index + 1) % pages.length] : event.key === 'ArrowLeft' ? pages[(index + pages.length - 1) % pages.length] : event.key === 'Home' ? pages[0] : event.key === 'End' ? pages[pages.length - 1] : null;
      if (next) {event.preventDefault(); document.getElementById(`ai-config-tab-${sections[next]}`)?.focus();}
    }}>{item}</button>)}</div></>;
  if (!config || !draft) return <section className="ai-config">{navigation}
    <div className="ai-config__scroll" id="ai-config-panel" role="tabpanel" aria-labelledby={`ai-config-tab-${section}`} aria-busy={loading}>
      {loading ? <WorkbenchLoading local title="正在读取 AI 配置…"/> : <div className="workspace-detail-empty"><p role="alert">{error || 'AI 配置暂时不可用。'}</p><button className="secondary-button" type="button" onClick={() => setReload(value => value + 1)}>重新读取</button></div>}
    </div>
  </section>;
  const models = draft.models;
  const capabilities = config.model_capabilities;
  const allowed = capabilities.filter(model => models.enabled_models.includes(model.id));
  const efforts = capabilities.find(model => model.id === models.default_model)?.efforts ?? [];
  const monthly = usage && budgetUsage(usage.totals, config.budget.value.company_monthly_cny);
  const refreshStatus = <div className="ai-config__refresh"><span>{dataLoading ? '正在刷新…' : dataReadAt ? `更新于 ${new Date(dataReadAt).toLocaleTimeString('zh-CN', {hour12: false})}` : '尚未读取'}</span><button type="button" className="ai-config__text-action" disabled={dataLoading || saving} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14}/>刷新状态</button></div>;
  const openDetail = (next: 'reasoning' | 'access' | 'billing' | 'usage') => {setDetail(next); setEditingPrices(false); body.current?.scrollTo({top: 0});};
  const nested = editingOverrides || detail !== null;
  const nestedTitle = editingOverrides ? '个人额度' : detail ? {reasoning: '推理设置', access: '管理接入', billing: '模型与计费详情', usage: '用量明细'}[detail] : '';
  const returnToPage = () => {setDetail(null); editOverrides(false); body.current?.focus();};
  const overrideCount = Object.keys(draft.budget.user_overrides).length;
  const visibleUsers = users.filter(user => `${user.display_name} ${user.username} ${user.department ?? ''}`.toLocaleLowerCase().includes(userSearch.trim().toLocaleLowerCase()));
  const editOverrides = (open: boolean) => {
    setEditingOverrides(open); setUserSearch(''); body.current?.scrollTo({top: 0});
  };
  const toggleOverride = (owner: string, enabled: boolean) => {
    const overrides = {...draft.budget.user_overrides};
    if (enabled) overrides[owner] = null; else delete overrides[owner];
    setDraft({...draft, budget: {...draft.budget, user_overrides: overrides}});
    setNumbers(current => {const next = {...current}; if (enabled) next[`user:${owner}`] = ''; else delete next[`user:${owner}`]; return next;});
  };

  return <section className="ai-config">
    {leave.confirmation}
    {nested ? <div className="ai-config__subheading"><button type="button" className="ai-config__back" disabled={saving} onClick={returnToPage}><ArrowLeft size={16}/>返回{page}</button><h2 ref={subheading} tabIndex={-1}>{nestedTitle}</h2>{editingOverrides && <p>个人预算按月统计，可为指定员工单独设置。</p>}</div> : navigation}
    <form className="ai-config__form" onSubmit={event => {event.preventDefault(); void save();}}>
      <div className="ai-config__scroll fading-scrollbar" style={{paddingBottom: nested ? 24 : 6}} ref={body} id="ai-config-panel" role={nested ? undefined : 'tabpanel'} tabIndex={0} aria-labelledby={nested ? undefined : `ai-config-tab-${section}`}>
        <fieldset disabled={saving}>
          {section === 'models' && !detail && <>
            <Card icon={<Bot size={16}/>} title="使用模型">

              <div className="ai-config__row"><strong>默认模型</strong>{allowed.length === 1 ? <span className="ai-config__model"><BrandIcon brand={models.default_model} size={16}/>{modelVersion(models.default_model)}</span> : <WorkbenchOptionMenu label="默认模型" value={models.default_model} options={allowed.map(model => ({value: model.id, label: modelVersion(model.id)}))} onSelect={value => {const model = capabilities.find(item => item.id === value); const supported = models.allowed_efforts.filter(effort => model?.efforts.includes(effort)); setDraft({...draft, models: {...models, default_model: value, allowed_efforts: supported.length ? supported : ['high'], default_effort: supported.includes(models.default_effort) ? models.default_effort : 'high'}});}}/>}</div>

              <button type="button" className="ai-config__entry" onClick={() => openDetail('reasoning')}><span><strong>推理设置</strong><small>默认{effortName[models.default_effort] ?? models.default_effort} · 用户可选 {models.allowed_efforts.map(effort => effortName[effort] ?? effort).join('、')}</small></span><ChevronRight size={16}/></button>
            </Card>
            <Card icon={<KeyRound size={16}/>} title="接入与维护">
              <button type="button" className="ai-config__entry" onClick={() => openDetail('access')}><span><strong>管理接入</strong><span className="ai-config__provider"><span className="ui-meta-tag" title={config.credential.configured ? 'DeepSeek 已配置' : 'DeepSeek 未配置'}><BrandIcon brand="DeepSeek"/><span>DeepSeek</span>
                  {/* 已配置只亮绿点；未配置时灰点后写明「未配置」 */}
                  <span className="ai-config__status" data-state={config.credential.configured ? 'on' : 'off'}>{config.credential.configured ? <span className="sr-only">已配置</span> : '未配置'}</span></span>
                {key && <small>有未保存的密钥</small>}</span></span><ChevronRight size={16}/></button>
              <button type="button" className="ai-config__entry" onClick={() => openDetail('billing')}><span><strong>模型与计费详情</strong><small>价格快照、运行限制及单价维护</small></span><ChevronRight size={16}/></button>
            </Card>
          </>}
          {section === 'models' && detail === 'reasoning' && <Card icon={<Bot size={16}/>} title="默认与可选档位">
              <div className="ai-config__row"><strong>默认推理档位</strong><WorkbenchOptionMenu label="默认推理档位" value={models.default_effort} options={efforts.map(value => ({value, label: effortName[value] ?? value}))} onSelect={value => setDraft({...draft, models: {...models, default_effort: value, allowed_efforts: efforts.filter(effort => effort === value || models.allowed_efforts.includes(effort))}})}/></div>
              <div className="ai-config__choices"><span>允许用户选择</span>{efforts.map(effort => <label key={effort}><input type="checkbox" checked={models.allowed_efforts.includes(effort)} disabled={models.default_effort === effort} onChange={event => setDraft({...draft, models: {...models, allowed_efforts: event.target.checked ? [...models.allowed_efforts, effort] : models.allowed_efforts.filter(value => value !== effort)}})}/>{effortName[effort] ?? effort}</label>)}</div>
          </Card>}
          {section === 'models' && detail === 'access' && <>
            <Card icon={<KeyRound size={16}/>} title="DeepSeek 接入">
              <div className="ai-config__row"><div><strong>API Key</strong><p>密钥仅保存在服务端</p></div><span className="ai-config__tag">{config.credential.configured ? '已配置' : '待配置'}</span></div>
              <label className="ai-config__field">{config.credential.configured ? '更换密钥' : '填写密钥'}<input type="password" autoComplete="new-password" maxLength={256} value={key} onChange={event => setKey(event.target.value)} placeholder={config.credential.configured ? '留空保留现有密钥' : '仅保存在服务器上'}/></label>
              <div className="ai-config__test"><button type="button" className="secondary-button" disabled={!config.credential.configured || dirty || saving} onClick={() => void run(async () => {const result = await testAIConnection(models.default_model); if (!result.ok) throw new Error('模型连接测试未通过。'); setNotice('模型连接正常。'); setRefresh(value => value + 1);})}>连接测试</button><p>使用已保存配置，测试会产生少量用量并计入预算。</p></div>
            </Card>
          </>}
          {section === 'models' && detail === 'billing' && <>
            <div className="ai-config__maintenance"><p className="ai-config__note">模型配置 v{config.models.revision}{config.models.updated_at ? ` · 本地配置更新时间 ${new Date(config.models.updated_at).toLocaleString('zh-CN')}` : ''}</p><p className="ai-config__note"><a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noreferrer">DeepSeek 官方计价来源</a> · 北京时间周一至周五 09:00–12:00、14:00–18:00 为高峰，法定节假日及其他时段按半价估算。</p><button type="button" className="secondary-button" disabled={editingPrices} onClick={() => setEditingPrices(true)}>调整计费单价</button></div>
            {allowed.map(model => <Card icon={<Bot size={16}/>} title={model.name} key={model.id}>
              {model.id in models.prices && (editingPrices ? <div className="ai-config__fields">{Object.entries(rateLabels).map(([key, label]) => numberField(`${model.id}:${key}`, '高峰' + label))}</div> :
                <table aria-label={model.name+' 单价（元／百万 Token）'}><thead><tr><th>元／百万 Token</th><th>高峰</th><th>空闲</th></tr></thead><tbody>
                  {Object.entries(rateLabels).map(([key,label]) => {
                    const rate = numbers[`${model.id}:${key}`];
                    return <tr key={key}><th scope="row">{label}</th><td>{rate}</td><td>{(Number(rate)/2).toLocaleString('zh-CN',{maximumFractionDigits:13})}</td></tr>;
                  })}
                </tbody></table>)}
              <dl className="ai-config__details ai-config__runtime-details">{detailRows({
                '上下文／自动压缩': `${count(model.context_window)} / ${count(model.auto_compact_tokens)} Token`,
                '模型单次最大输出': `${count(model.provider_max_output_tokens)} Token`,
              })}</dl>
            </Card>)}
            <p className="ai-config__note">Harness {config.runtime.version || '未读取到'} · 按请求开始时的单价估算，实际扣费以服务商账单为准。</p>
          </>}
          {section === 'budget' && editingOverrides && <>
            {numberField('user_monthly_cny', '个人默认额度（元）', true)}
            <h3>个人例外额度</h3>
            <SearchField className="search-field--compact" type="search" label="查找额度用户" placeholder="搜索姓名、账号或部门" value={userSearch} onValue={setUserSearch}/>
            <p className="ai-config__note ai-config__override-count">已单独设置 {overrideCount} 人。未勾选时沿用默认额度，勾选后留空可关闭该员工的个人预算提醒。</p>
            <div className="ai-config__user-list">{visibleUsers.map(user => {
              const enabled = user.id in draft.budget.user_overrides;
              return <div className="ai-config__user-row" key={user.id}><label className="ai-config__user-select"><input type="checkbox" checked={enabled} aria-label={`为 ${user.display_name}（${user.username}）设置例外额度`} onChange={event => toggleOverride(user.id, event.target.checked)}/><span><strong>{user.display_name}</strong><small>{user.username} · {user.department || '未分配部门'}</small></span></label>{enabled ? numberField(`user:${user.id}`, `${user.display_name} 月度额度（元）`, true) : <span className="ai-config__tag">使用默认额度</span>}</div>;
            })}</div>
            {!visibleUsers.length && <EmptyState compact icon={Search} title={userSearch.trim() ? '没有匹配的用户' : '暂无可配置用户'}/>}
          </>}
          {section === 'budget' && !editingOverrides && !detail && <>
            <Card icon={<Banknote size={16}/>} title="本月预算占用" hint={usage ? `${usage.month} · 按北京时间自然月统计` : undefined} action={refreshStatus}>
              {usage && monthly ? <>
                <div className="ai-config__usage"><div><span>已用额度</span><strong>{monthly.used}</strong></div><div><span>剩余额度</span><strong>{monthly.remaining}</strong></div></div>
                {Number(usage.totals.pending_cny) > 0 && <p className="ai-config__note">含待核算 {money(usage.totals.pending_cny)}</p>}
                {(monthly.notice || monthly.percent) && <p className={monthly.notice ? 'ai-config__quota' : 'ai-config__note'} role="status">{monthly.notice || monthly.percent}</p>}
                <button type="button" className="ai-config__text-action" onClick={() => openDetail('usage')}>查看用量明细<ChevronRight size={14}/></button>
              </> : <>{dataError?<p className="ai-config__note">本月用量暂时不可用。</p>:<WorkbenchLoading local title="正在读取本月用量…"/>}</>}
            </Card>
            <Card icon={<Gauge size={16}/>} title="预算管理">
              <div className="ai-config__budget">
                {numberField('company_monthly_cny', '预算上限（元）', true)}
                <p className="ai-config__note">预算仅用于查看用量和提醒。占用达 80% 时提醒，超出后仍可正常使用。留空关闭该项提醒。</p>
              </div>
              <button ref={overrideEntry} type="button" className="ai-config__entry" onClick={() => editOverrides(true)}><strong>个人额度</strong><small>{numbers.user_monthly_cny ? `默认每人 ${numbers.user_monthly_cny} 元／月` : '未设置默认额度'}{overrideCount > 0 && ` · ${overrideCount} 人单独设置`}</small><ChevronRight size={16}/></button>
            </Card>

          </>}
          {section === 'budget' && detail === 'usage' && usage && monthly && <>
            <Card icon={<Banknote size={16}/>} title="费用与 Token" action={refreshStatus}>
            <dl className="ai-config__details">{detailRows({
              '预算占用': monthly.used, '已核算预估费用': money(usage.totals.cost_cny), '待核算预估': money(usage.totals.pending_cny),
              '总 Token': count(usage.totals.total_tokens), '输入 Token': count(usage.totals.input_tokens),
              '其中缓存命中': count(usage.totals.cached_tokens), '输出 Token': count(usage.totals.output_tokens),
            })}</dl>
            <p className="ai-config__note">{usage.month}（北京时间自然月） · 仅有总用量的历史请求可能没有输入与输出拆分。</p>
            </Card>
            <Card icon={<Users size={16}/>} title="用户与部门用量">
              <Suspense fallback={<WorkbenchLoading local title="正在读取用量明细…"/>}><BudgetUsageTable usage={usage} users={users}/></Suspense>
            </Card>
          </>}
          {section === 'concurrency' && <Suspense fallback={<WorkbenchLoading local title="正在读取运行状态…"/>}>
            <Card icon={<Gauge size={16}/>} title="当前运行" action={refreshStatus}>
              {queue ? <>{queue.items.length ? <>
                <p className="ai-config__note">{queue.running} 运行中 · {queue.waiting} 等待输入 · {queue.queued} 排队中</p>
                <RunList rows={queue.items} readAt={dataReadAt}/>
                {queue.running + queue.waiting + queue.queued > queue.items.length && <small>显示最早提交的 {queue.items.length} 条</small>}
              </> : <span>当前空闲</span>}</> : !dataError && <WorkbenchLoading local title="正在读取运行状态…"/>}
            </Card>
            {queue && !queue.items.length && <Card icon={<Bot size={16}/>} title="最近结束">
              {queue.recent.length ? <RunList rows={queue.recent} readAt={dataReadAt}/> : <span className="ai-config__note">暂无运行记录</span>}
            </Card>}
          </Suspense>}
        </fieldset>
        {dataError && <div className="ai-config__error" role="alert">{dataError}<button type="button" className="secondary-button" disabled={saving} onClick={() => setRefresh(value => value + 1)}>重试</button></div>}
      </div>
      {section !== 'concurrency' && <footer className="ai-config__footer"><div aria-live="polite">{error ? <span className="ai-config__error" role="alert">{error}</span> : notice ? <span className="ai-config__saved"><CircleCheck size={14}/>{notice}</span> : <span>{dirty ? '有未保存的修改' : '配置已保存'}</span>}</div><div className="ai-config__actions">{error && !validationError && <button type="button" className="secondary-button" disabled={saving} onClick={() => void readLatest()}>读取最新版本</button>}<button className="secondary-button" type="button" disabled={saving || !dirty} onClick={() => void cancel()}>取消</button><button className="primary-button" type="submit" disabled={saving || !dirty}>{saving ? '处理中…' : '保存'}</button></div></footer>}
    </form>
  </section>;
}
