import {Fragment, useEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, CircleUserRound, ClipboardList, Columns3, KeyRound, PanelsTopLeft, ShieldCheck, TriangleAlert, Trophy, UsersRound} from 'lucide-react';
import {fetchAuditEvents} from '../api';
import type {AuditCategory, AuditEvent, AuditPage} from '../types';
import {useStaticJson} from '../useStaticJson';
import {EmptyState, PageState, WorkbenchLoading} from '../components/WorkbenchLayout';
import {positionWorkbenchDisplayMenu, WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {Switch} from '../components/Switch';
import surfaceStyles from '../components/WorkbenchSurface.module.css';

const ICONS: Record<AuditCategory, typeof KeyRound> = {security: KeyRound, accounts: CircleUserRound, permissions: ShieldCheck, modules: PanelsTopLeft, airesults: Trophy, workmanagement: UsersRound, other: ClipboardList};
const PERIODS = [{value: 'all', label: '全部时间'}, {value: '1', label: '今天'}, {value: '7', label: '近 7 天'}, {value: '30', label: '近 30 天'}];
/** 连续浏览时每次接着取多少条。 */
const SCROLL_SIZE = 50;

function sinceOf(period: string) {
  if (period === 'all') return undefined;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - Number(period) + 1);
  return start.toISOString();
}
function dayOf(value: string) {
  const date = new Date(value), today = new Date(), yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return '今天';
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  return new Intl.DateTimeFormat('zh-CN', {month: 'long', day: 'numeric', ...(date.getFullYear() !== today.getFullYear() ? {year: 'numeric'} : {})}).format(date);
}
const timeOf = (value: string) => new Intl.DateTimeFormat('zh-CN', {hour: '2-digit', minute: '2-digit', hour12: false}).format(new Date(value));

const FIRST = {category: 'all', actor: 'all', period: 'all', hideLogins: true, attentionOnly: false, view: 'paged', pageSize: 25, page: 1};

/** 审计日志：筛选、翻页和条数都由服务端给，这里只负责显示。 */
export function AuditLog() {
  const [labels, labelsError, retryLabels] = useStaticJson<typeof import('../components/auditLabels.json')>(new URL('../components/auditLabels.json?no-inline', import.meta.url).href);
  const [query, setQuery] = useState(FIRST);
  const [data, setData] = useState<AuditPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const list = useRef<HTMLDivElement>(null), more = useRef<HTMLDivElement>(null);
  const scrolling = query.view === 'scroll', limit = scrolling ? SCROLL_SIZE : query.pageSize;
  // 改筛选、换浏览方式都回到第 1 页
  const change = (next: Partial<typeof FIRST>) => setQuery(current => ({...current, page: 1, ...next}));

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetchAuditEvents({category: query.category, actor: query.actor === 'all' ? undefined : query.actor, since: sinceOf(query.period), hide_logins: query.hideLogins, attention_only: query.attentionOnly, page: query.page, limit}, controller.signal)
      .then(next => {
        if (controller.signal.aborted) return;
        const append = scrolling && query.page > 1;
        // 翻看期间有新记录时，下一页开头会和已有的重复，按编号去掉
        setData(current => append && current ? {...next, items: [...current.items, ...next.items.filter(item => !current.items.some(row => row.id === item.id))]} : next);
        if (!append) list.current?.scrollTo({top: 0});
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [query, limit, scrolling, attempt]);

  const items = data?.items ?? [], total = data?.total ?? 0, pages = Math.max(1, Math.ceil(total / limit));
  const hasMore = scrolling && !failed && query.page < pages;
  useEffect(() => {
    if (!hasMore || !more.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); setQuery(current => ({...current, page: current.page + 1})); }
    }, {root: list.current, rootMargin: '240px'});
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [hasMore, data]);

  if (labelsError) return <button type="button" onClick={retryLabels}>重新读取日志说明</button>;
  if (!labels || !data && !failed) return <WorkbenchLoading local title="正在读取审计日志…"/>;
  const names = labels.names as Record<string, string>, kinds = labels.targets as Record<string, string>;
  const categoryLabel = (id: string) => labels.categories.find(row => row.value === id)?.label ?? '其他';
  const targetText = (event: AuditEvent) => {
    const name = event.target_name || names[event.target_type + ':' + event.target_id];
    if (name) return name === event.actor_name || name === categoryLabel(event.category) ? '' : name;
    const kind = kinds[event.target_type] ?? event.target_type;
    if (/^[0-9a-f-]{32,}$/i.test(event.target_id) || !event.target_id) return event.target_type === 'account' || event.target_type === 'user' ? '' : kind;
    return `${kind} ${event.target_id}`;
  };
  const retry = () => setAttempt(value => value + 1);
  return <section className="admin-settings-section">
    <div className="admin-section-heading"><div><h2>审计日志</h2><p>仅记录操作主体、对象和时间，不保存正文及字段值。</p></div></div>
    <div className="audit-toolbar">
      <WorkbenchOptionMenu label="日志类型" value={query.category} options={labels.categories} onSelect={category => change({category})}/>
      <WorkbenchOptionMenu label="操作人" value={query.actor} options={[{value: 'all', label: '全部人员'}, ...(data?.actors ?? []).map(actor => ({value: actor.id, label: actor.name}))]} onSelect={actor => change({actor})}/>
      <WorkbenchOptionMenu label="时间" value={query.period} options={PERIODS} onSelect={period => change({period})}/>
      <div className="audit-switch"><Switch aria-label="隐藏登录成功记录" aria-checked={query.hideLogins} onClick={() => change({hideLogins: !query.hideLogins})}/><span>隐藏登录成功</span></div>
      {!!data?.attention && <button type="button" className="audit-alerts" aria-pressed={query.attentionOnly} onClick={() => change({attentionOnly: !query.attentionOnly})}><TriangleAlert size={14} aria-hidden="true"/>需留意 {data.attention.toLocaleString('zh-CN')} 条</button>}
      <details className={`${surfaceStyles.columnMenu} ${surfaceStyles.displayMenu}`} onToggle={event => positionWorkbenchDisplayMenu(event.currentTarget)}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
        onKeyDown={event => { if (event.key === 'Escape' && event.currentTarget.open) { event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}><summary><Columns3 size={14}/>显示</summary><div>
        <span className={surfaceStyles.menuLabel}>浏览方式</span>
        <div className={surfaceStyles.ledgerMode} role="group" aria-label="日志查看模式">{[['scroll', '连续'], ['paged', '分页']].map(([view, label]) => <button type="button" key={view} aria-pressed={query.view === view} onClick={() => change({view})}>{label}</button>)}</div>
        {!scrolling && <><span className={surfaceStyles.menuLabel}>每页条数</span><div className={surfaceStyles.ledgerMode} role="group" aria-label="日志每页条数">{[25, 50, 100].map(pageSize => <button type="button" key={pageSize} aria-pressed={query.pageSize === pageSize} onClick={() => change({pageSize})}>{pageSize}</button>)}</div></>}
      </div></details>
    </div>
    <div className="settings-card audit-card"><div ref={list} className="audit-list" tabIndex={0} role="region" aria-label="审计日志记录">
      {failed && !(scrolling && query.page > 1) ? <PageState error className="settings-state is-error" onRetry={retry}>审计日志暂时无法读取。</PageState>
        : items.length === 0 ? <EmptyState icon={ClipboardList} className="settings-state" title="没有符合条件的日志"/>
        : items.map((event, index) => {
          const Icon = ICONS[event.category] ?? ClipboardList, day = dayOf(event.created_at), target = targetText(event);
          return <Fragment key={event.id}>
            {(index === 0 || dayOf(items[index - 1].created_at) !== day) && <h3 className="audit-day">{day}</h3>}
            <div className="audit-row" data-tone={event.attention ? 'danger' : undefined}>
              <span className="audit-row__icon" aria-hidden="true"><Icon size={16} strokeWidth={1.75}/></span>
              <div><p><strong>{event.actor_name ?? (event.action === 'login.failed' ? '未登录' : '系统')}</strong><span>{(labels.actions as Record<string, string>)[event.action] ?? event.action}</span></p>
                <small className="audit-target" title={target || undefined}>{categoryLabel(event.category)}{target && <> · <b>{target}</b></>}</small></div>
              <time dateTime={event.created_at}>{timeOf(event.created_at)}</time>
            </div>
          </Fragment>;
        })}
      {hasMore && <div ref={more} className="audit-more"><WorkbenchLoading compact title="正在读取更早的记录…"/></div>}
      {failed && scrolling && query.page > 1 && <PageState error className="audit-more" onRetry={retry}>更早的记录没有读到。</PageState>}
    </div></div>
    <footer className="audit-footer"><span>共 {total.toLocaleString('zh-CN')} 条</span>{!scrolling && total > 0 && <div className="audit-pagination" role="group" aria-label="日志分页"><button type="button" className="icon-button" aria-label="日志上一页" disabled={query.page <= 1} onClick={() => setQuery(current => ({...current, page: current.page - 1}))}><ChevronLeft size={16}/></button><span aria-live="polite">{query.page} / {pages}</span><button type="button" className="icon-button" aria-label="日志下一页" disabled={query.page >= pages} onClick={() => setQuery(current => ({...current, page: current.page + 1}))}><ChevronRight size={16}/></button></div>}</footer>
  </section>;
}
