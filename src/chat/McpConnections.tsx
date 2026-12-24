import {formatDateTime} from "../formatDateTime";
import {pollVisible} from '../pollVisible';
import {useEffect, useRef, useState} from 'react';
import {ChevronRight, PanelsTopLeft, RefreshCw, Server, Terminal, UserRound} from 'lucide-react';
import {fetchJson, workspaceHeaders} from '../api';
import {Drawer} from '../components/Drawer';
import {EmptyState, PageState, WorkbenchLoading} from '../components/WorkbenchLayout';
import {SearchField} from '../components/SearchField';

import {states, Status} from './McpStatus';
import {PluginCount,usePluginSlots} from './pluginSlots';
type Connection = {
  name: string;
  description: string;
  state: keyof typeof states;
  checked_at: string;
  message: string;
  version?: string;
  tools?: string[];
  tool_checks?: {name: string; status: string; reason?: string}[];
  steps: {label: string; status: string; detail?: string; ms?: number}[];
};

// 管理员看全部服务，每次打开和每分钟都实测；员工看授权给自己的服务，平时共用服务端最近一次的结果，点「重新检测／重新测试」才实测。
export default function McpConnections({owner,admin}: {owner:string;admin:boolean}) {
  const note=admin?'页面打开时每分钟检测一次。':'检测结果自动更新，也可以点「重新检测」。';
  const [rows, setRows] = useState<Connection[] | null>([]);
  const [loading, setLoading] = useState('*');

  const run = useRef<(service?: string, manual?: boolean) => void>(() => {});
  const [search, setSearch] = useState('');
  const [selected, setDetail] = useState<string | null>(null);
  const detail = rows?.find(row => row.name === selected);
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    async function check(service?: string, manual = false) {
      if (document.hidden || busy) return;
      busy = true;
      setLoading(service || '*');
      try {
        const query = new URLSearchParams();
        if (service) query.set('service', service);
        if (!admin) query.set('detail', 'true');
        if (!admin && manual) query.set('refresh', 'true');
        const data = await fetchJson<Connection[]>((admin ? '/api/admin/mcp-connections?' : '/api/mcp-connections?') + query, {
          headers: workspaceHeaders(owner), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(16000)]), cache: 'no-store',
        });
        if (!controller.signal.aborted) {
          setRows(previous => service && previous ? previous.map(row => row.name === service ? data[0] : row) : data);

        }
      } catch {
        if (!controller.signal.aborted) {
          setRows(null);
          setDetail(null);
        }
      } finally {
        busy = false;
        if (!controller.signal.aborted) setLoading('');
      }
    }
    run.current = check;
    pollVisible(() => void check(), 60000, controller.signal);
    return () => controller.abort();
  }, [owner, admin]);

  const query = search.trim().toLowerCase();
  const visible = rows?.filter(row => (row.name + ' ' + row.description).toLowerCase().includes(query));
  const refresh = () => run.current(undefined, true);
  const checking = (row: Connection) => loading === '*' || loading === row.name;
  const failed = detail?.steps.find(step => step.status === '失败')?.label;
  const failedRow = useRef<HTMLLIElement>(null);
  const slots = usePluginSlots();
  useEffect(() => {
    if (failed) failedRow.current?.scrollIntoView({block:'nearest'});
  }, [selected, failed]);
  // 连接器页签分两组：MCP（重新检测只管这一组）和 CLI（现在没有接入）。
  const recheck = <button className="secondary-button connector-group__action" disabled={!!loading} onClick={refresh}><RefreshCw size={16} aria-hidden="true"/><span>重新检测</span></button>;
  return <>
    {slots&&rows&&<PluginCount>{rows.length} 个连接</PluginCount>}
    <header className="skills-header">
      {!slots&&<div className="skills-heading"><h2>连接器</h2><p>{note}</p></div>}
      <div className="skills-toolbar">
        <SearchField className="catalog-search" label="搜索连接器" placeholder="搜索连接名称或描述" type="search" value={search} onValue={setSearch}/>
      </div>
      {slots&&<p className="plugins-note">{note}</p>}
    </header>
    <section className="connector-group" aria-labelledby="connector-mcp-title">
      <div className="connector-group__head"><h3 id="connector-mcp-title">MCP</h3>{recheck}</div>
      {!rows ? <PageState error onRetry={refresh}>无法读取连接状态。</PageState>
        : loading && !rows.length ? <WorkbenchLoading local title="正在检测连接…"/>
        : !visible?.length ? <EmptyState compact icon={Server} title={query ? '未找到匹配的连接' : '还没有接入'}/>
        : <div className="plugin-connections">{visible.map(row => {
            const Icon = row.name === 'CRM' ? UserRound : PanelsTopLeft;
            return <button className="skills-row" key={row.name} onClick={() => setDetail(row.name)}>
              <span className="skills-icon"><Icon size={20} aria-hidden="true"/></span>
              <span className="skills-row-text"><strong>{row.name}</strong><small>{row.description} · {formatDateTime(row.checked_at)}</small></span>
              <span className="plugin-prepare">{row.tools && row.tools.length + ' 个工具'}</span>
              <Status text={checking(row) ? '检测中' : states[row.state]}/>
              <ChevronRight size={16} aria-hidden="true"/>
            </button>;
          })}</div>}
    </section>
    <section className="connector-group" aria-labelledby="connector-cli-title">
      <div className="connector-group__head"><h3 id="connector-cli-title">CLI</h3></div>
      <EmptyState compact icon={Terminal} title="还没有接入"/>
    </section>
    {detail && <Drawer panel title={detail.name + ' 连接详情'} className="skill-detail" onClose={() => setDetail(null)}
      titleAction={<button className="secondary-button panel-title-action" disabled={!!loading} onClick={() => run.current(detail.name, true)}>重新测试</button>}>
      <section className="panel-card mcp-overview"><h3>连接状态<Status text={checking(detail) ? '检测中' : states[detail.state]}/></h3>
        <p>{detail.message}</p>
        <dl className="panel-rows"><div><dt>上次检测</dt><dd>{formatDateTime(detail.checked_at)}</dd></div>
          {detail.steps[0]?.detail && <div><dt>协议版本</dt><dd>{detail.steps[0].detail}</dd></div>}</dl>
      </section>
      <section className="panel-card skill-package mcp-tests">
        <details className="ui-fold" key={failed} open={!!failed}>
          <summary>连接测试<ChevronRight size={16} aria-hidden="true"/></summary>
          <ol>{detail.steps.map((step, index) => <li key={step.label} ref={failed === step.label ? failedRow : undefined} data-failed={step.status === '失败'}>
            <span>{step.label}{index > 0 && step.detail && <small>{step.detail}</small>}</span>
            <Status text={step.status}/><small>{step.ms !== undefined ? step.ms + ' ms' : '—'}</small>
          </li>)}</ol>
        </details>
      </section>
      {!!detail.tool_checks?.length && <section className="panel-card skill-package mcp-tools"><h3>工具检测 <small>{toolSummary(detail.tool_checks)}</small></h3>
        <p className="skill-source">完成只读实测的工具标为「调用通过」。</p>
        <ul>{detail.tool_checks.map(tool => {
          const label = <><span title={tool.name}>{tool.name}</span>{tool.reason && <ChevronRight size={14} aria-hidden="true"/>}<Status text={tool.status}/></>;
          return <li key={tool.name}>{tool.reason
            ? <details className="ui-fold"><summary>{label}</summary><p>{tool.reason}</p></details>
            : <div>{label}</div>}</li>;
        })}</ul>
      </section>}
    </Drawer>}
  </>;
}

// 工具检测摘要：按结果计数，例如「1 调用通过 · 11 定义通过」。
function toolSummary(checks: {status: string}[]) {
  const counts = new Map<string, number>();
  for (const check of checks) counts.set(check.status, (counts.get(check.status) ?? 0) + 1);
  return [...counts].map(([status, count]) => `${count} ${status}`).join(' · ');
}
