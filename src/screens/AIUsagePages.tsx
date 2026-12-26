import {useState, type CSSProperties, type ReactNode} from 'react';
import {ChartColumn, ChevronRight, Search} from 'lucide-react';
import type {AIAdminUsage, AIBudgetSettings, AIConfig} from '../api';
import type {AIUsageTotals, ManagedUser} from '../types';
import {BrandIcon} from '../components/ModelBrand';
import {SearchField} from '../components/SearchField';
import {SegmentedControl} from '../components/SegmentedControl';
import {UserAvatar} from '../components/UserAvatar';
import {EmptyState} from '../components/WorkbenchLayout';
import {axisDays, cumulative, limit, spent, ticks, tokens, yuan} from '../components/aiConfigValues';

export type Unit = '金额' | 'Token';
export type Group = '人员' | '部门' | '模型';
const groups = ['人员', '部门', '模型'] as const;
const top = (height: number) => ({bottom: `${height * 100}%`});

/** 当月累计曲线。线和底色用 SVG 拉伸，字和圆点按百分比摆，宽度变化时不会变形。 */
function MonthChart({points, last, budget, projected}: {points: number[]; last: number; budget: number | null; projected: number | null}) {
  const used = points.at(-1) ?? 0, today = points.length;
  const peak = Math.max(used, budget ?? 0, projected ?? 0) || 1;
  const scale = (budget === null ? .82 : .887) / peak;
  const x = (day: number) => 100 * (day - 1) / (last - 1);
  const y = (value: number) => 100 - value * scale * 100;
  const line = points.map((value, index) => `${x(index + 1)},${y(value)}`).join(' ');
  // 预算线和提醒线挨得太近时只留预算线
  const marks = budget === null ? ticks(peak).map(value => ({value, label: tokens(value), kind: 'tick'}))
    : [{value: budget, label: `预算 ¥${limit(budget)}`, kind: 'budget'}, ...(budget * scale * .2 > .1 ? [{value: budget * .8, label: '80% 提醒', kind: 'warn'}] : [])];
  return <div className="ai-chart" role="img" aria-label={`从 1 日到今天的累计曲线${budget === null ? '' : `，预算 ¥${limit(budget)}`}`}>
    <div>{marks.map(mark => <span key={mark.kind + mark.value} className="ai-chart__mark" data-kind={mark.kind} style={top(mark.value * scale)}>{mark.label}</span>)}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="ai-chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs>
        {today > 1 && <><polygon points={`0,100 ${line} ${x(today)},100`} fill="url(#ai-chart-fill)"/><polyline points={line}/></>}
        {projected !== null && today < last && <line x1={x(today)} y1={y(used)} x2="100" y2={y(projected)}/>}</svg>
      <i style={{left: `${x(today)}%`, ...top(used * scale)}}/></div>
    <div aria-hidden="true">{axisDays(today, last).map(item => <span key={item.day} data-at={item.day === 1 ? 'start' : item.day === last ? 'end' : undefined} data-today={item.day === today || undefined} style={{left: `${x(item.day)}%`}}>{item.label}</span>)}</div>
  </div>;
}

type Row = AIUsageTotals & {id: string; name: string; note?: string; mark?: ReactNode; quota: number | null};
function rowsOf(usage: AIAdminUsage, users: ManagedUser[], config: AIConfig, group: Group, unit: Unit) {
  const value = (row: AIUsageTotals) => unit === '金额' ? spent(row) : row.total_tokens;
  const rows: Row[] = group === '人员' ? usage.users.map(row => {
    const user = users.find(item => item.id === row.owner_id);
    return {...row, id: row.owner_id, name: row.display_name, note: row.department || '未分配', quota: row.monthly_cny === null ? null : Number(row.monthly_cny),
      mark: <UserAvatar className="ai-avatar" user={user ?? {id: row.owner_id, display_name: row.display_name}}/>};
  }) : group === '部门' ? usage.departments.map(row => ({...row, id: row.department, name: row.department || '未分配', quota: null}))
    : usage.models.map(row => {
      const name = config.model_capabilities.find(item => item.id === row.model)?.name ?? row.model;
      return {...row, id: row.model, name, quota: null, mark: <BrandIcon brand={name} size={20}/>};
    });
  return rows.filter(row => row.requests > 0).map(row => ({...row, value: value(row)})).sort((a, b) => b.value - a.value);
}

function UsageRows({rows, unit, peak}: {rows: (Row & {value: number})[]; unit: Unit; peak: number}) {
  return <ul className="ai-list">{rows.map(row => {
    const quota = unit === '金额' ? row.quota : null, share = quota === null ? row.value / (peak || 1) : quota > 0 ? row.value / quota : 1;
    return <li key={row.id}>{row.mark}<strong title={row.name} data-wide={row.note === undefined || undefined}>{row.name}</strong>{row.note !== undefined && <small title={row.note}>{row.note.split('/').at(-1)!.trim()}</small>}
      <i className="ai-bar" style={{'--ai-share': `${Math.min(100, share * 100)}%`} as CSSProperties}/>
      <span>{quota !== null && share >= .8 && <em>{share > 1 ? '超出额度' : '快到额度'}</em>}<b>{unit === '金额' ? yuan(row.value) : tokens(row.value)}</b>{quota !== null && <small> / {limit(quota)}</small>}</span></li>;
  })}</ul>;
}

type UsageProps = {usage: AIAdminUsage; users: ManagedUser[]; config: AIConfig; unit: Unit; group: Group; onGroup: (group: Group) => void};
const noun = {人员: '人', 部门: '个部门', 模型: '个模型'} as const;

export function BudgetPage({usage, users, config, unit, group, onGroup, onAll, onPricing, onEdit}: UsageProps & {onAll: () => void; onPricing: () => void; onEdit: (field: string) => void}) {
  const {totals} = usage, money = unit === '金额', budget = config.budget.value;
  const [year, month, today] = usage.today.split('-').map(Number), last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const used = spent(totals), company = budget.company_monthly_cny === null ? null : Number(budget.company_monthly_cny);
  const projected = used / today * last, share = company ? used / company : null;
  const points = cumulative(usage.days.map(row => ({day: row.day, value: money ? spent(row) : row.total_tokens})), today);
  const rows = rowsOf(usage, users, config, group, unit), shown = rows.slice(0, 4), rest = rows.slice(4);
  const others = rest.reduce((sum, row) => sum + row.value, 0);
  const facts: [string, string][] = money ? [company !== null && used > company ? ['已超出', yuan(used - company)] : ['还剩', company === null ? '未设预算' : yuan(company - used)], ['预计月底', yuan(projected, 0)]]
    : [['输入', tokens(totals.input_tokens)], ['其中缓存', tokens(totals.cached_tokens)], ['输出', tokens(totals.output_tokens)]];
  const setting = (label: string, value: string, field: string) => <button type="button" onClick={() => onEdit(field)}><strong>{label}</strong><span>{value}</span><ChevronRight size={16}/></button>;
  const amount = (value: AIBudgetSettings['company_monthly_cny']) => value === null ? '未设置' : `¥${limit(value)}`;
  return <>
    <section className="ai-card ai-hero" aria-label={`${month} 月用量`}>
      <div className="ai-hero__head"><div><span>{month} 月已用</span><p><strong>{money ? yuan(used) : tokens(totals.total_tokens)}</strong>{money ? share !== null && <b data-warn={share >= .8 || undefined}>{Math.floor(share * 100)}%</b> : <b>Token</b>}
        {money && Number(totals.pending_cny) > 0 && <small title="已经发出、还没拿到用量的请求，先按上限估算">含待核算 {yuan(totals.pending_cny)}</small>}</p></div>
        <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></div>
      <MonthChart points={points} last={last} budget={money ? company : null} projected={money ? projected : null}/>
    </section>
    <div className="ai-pair">
      <section className="ai-card ai-panel"><header><h3>{money ? '钱花在哪' : '用在哪'}</h3><SegmentedControl label="按什么看" value={group} options={groups} onChange={onGroup}/></header>
        {shown.length ? <UsageRows rows={shown} unit={unit} peak={rows[0]?.value ?? 0}/> : <EmptyState compact icon={ChartColumn} title="这个月还没有用量"/>}
        {shown.length > 0 && <footer><button type="button" className="ai-link" onClick={onAll}>查看全部 {rows.length} {noun[group]}<ChevronRight size={16}/></button>{rest.length > 0 && <span>其余 {rest.length} {noun[group]} {money ? yuan(others) : tokens(others)}</span>}</footer>}
      </section>
      <section className="ai-card ai-panel ai-budget"><header><h3>每月预算</h3><button type="button" className="ai-link" onClick={onPricing}>计算口径<ChevronRight size={16}/></button></header>
        <div>{setting('公司', amount(budget.company_monthly_cny), 'company')}{setting('每人默认', amount(budget.user_monthly_cny), 'user')}{setting('单独设置', `${Object.keys(budget.user_overrides).length} 人`, 'overrides')}</div>
        <footer><span>到 80% 会提醒，用完也不会停</span></footer>
      </section>
    </div>
  </>;
}

export function UsageList({usage, users, config, unit, group, onGroup}: UsageProps) {
  const rows = rowsOf(usage, users, config, group, unit);
  return <><section className="ai-card ai-panel ai-panel--full"><header><h3>{Number(usage.month.slice(5))} 月 · {rows.length} {noun[group]}</h3><SegmentedControl label="按什么看" value={group} options={groups} onChange={onGroup}/></header>
    <UsageRows rows={rows} unit={unit} peak={rows[0]?.value ?? 0}/></section>
    <p className="ai-note">会话删除后，已记录的用量仍计入本月。</p></>;
}

/** 每月预算：公司、每人默认、单独设置，留空就是不提醒。 */
export function BudgetEditor({budget, users, saving, focus, onChange}: {budget: AIBudgetSettings; users: ManagedUser[]; saving: boolean; focus: string; onChange: (budget: AIBudgetSettings) => void}) {
  const [query, setQuery] = useState('');
  const text = (value: AIBudgetSettings['company_monthly_cny']) => value === null ? '' : String(value);
  const field = (label: string, value: AIBudgetSettings['company_monthly_cny'], change: (value: string | null) => void, autoFocus = false) => <span className="ai-amount">¥<input aria-label={label} inputMode="decimal" autoComplete="off" maxLength={24} placeholder="不提醒" autoFocus={autoFocus} disabled={saving} value={text(value)} onChange={event => change(event.target.value.trim() || null)}/></span>;
  const words = query.trim().toLocaleLowerCase();
  const matches = users.filter(user => `${user.display_name} ${user.username} ${user.department ?? ''}`.toLocaleLowerCase().includes(words)).sort((a, b) => Number(b.id in budget.user_overrides) - Number(a.id in budget.user_overrides));
  const toggle = (id: string, on: boolean) => {
    const overrides = {...budget.user_overrides};
    if (on) overrides[id] = budget.user_monthly_cny; else delete overrides[id];
    onChange({...budget, user_overrides: overrides});
  };
  return <>
    <section className="ai-card ai-limits">
      <div className="ai-row"><div><h4>公司</h4><p>所有人加起来，每月 1 日从零开始</p></div>{field('公司每月预算（元）', budget.company_monthly_cny, value => onChange({...budget, company_monthly_cny: value}), focus === 'company')}</div>
      <div className="ai-row"><div><h4>每人默认</h4><p>没有单独设置的人都按这个数</p></div>{field('每人默认额度（元）', budget.user_monthly_cny, value => onChange({...budget, user_monthly_cny: value}), focus === 'user')}</div>
    </section>
    <section className="ai-card ai-limits"><header><h3>单独设置</h3><small>{Object.keys(budget.user_overrides).length} 人</small><SearchField className="search-field--compact" type="search" label="查找员工" placeholder="搜索姓名、账号或部门" value={query} onValue={setQuery}/></header>
      {matches.map(user => {
        const on = user.id in budget.user_overrides;
        return <div className="ai-row" key={user.id}><label><input type="checkbox" checked={on} aria-label={`给 ${user.display_name}（${user.username}）单独设置`} disabled={saving} onChange={event => toggle(user.id, event.target.checked)}/><UserAvatar className="ai-avatar" user={user}/><span><strong>{user.display_name}</strong><small>{user.department || '未分配部门'}</small></span></label>
          {on ? field(`${user.display_name} 每月额度（元）`, budget.user_overrides[user.id], value => onChange({...budget, user_overrides: {...budget.user_overrides, [user.id]: value}})) : <small>按默认</small>}</div>;
      })}
      {!matches.length && <EmptyState compact icon={Search} title={words ? '没有匹配的员工' : '还没有员工账号'}/>}
    </section>
    <p className="ai-note">到 80% 会提醒，用完也不会停。留空就是不提醒。</p>
  </>;
}
