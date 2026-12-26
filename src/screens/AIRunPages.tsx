import {useState, type CSSProperties} from 'react';
import {Activity, ChevronRight} from 'lucide-react';
import type {AIQueueState, AIRunSummary} from '../api';
import type {ManagedUser} from '../types';
import {taskDate} from '../taskPresentation';
import {LedgerPagination} from '../components/LedgerPagination';
import {UserAvatar} from '../components/UserAvatar';
import {EmptyState} from '../components/WorkbenchLayout';
import {duration, elapsedSeconds} from '../components/aiConfigValues';

const WINDOW = 30 * 60;
const time = (at: string | null) => at ? new Date(at).toLocaleTimeString('zh-CN', {timeZone: 'Asia/Shanghai', hour: 'numeric', minute: '2-digit', hour12: false}) : '—';
const spanOf = (run: AIRunSummary, readAt: number | null) => elapsedSeconds(run.started_at ?? run.queued_at, run.ended_at ? Date.parse(run.ended_at) : readAt);
const spanText = (seconds: number | null) => seconds === null ? '—' : duration(seconds);

function stateOf(run: AIRunSummary): {text: string; tone?: 'wait' | 'fail' | 'quiet'} {
  if (run.ended_at) return run.status === 'failed' || run.status === 'blocked' ? {text: '失败', tone: 'fail'} : run.status === 'stopped' ? {text: '已停止', tone: 'quiet'} : {text: '已完成', tone: 'quiet'};
  if (run.stop_requested) return {text: '正在停止', tone: 'quiet'};
  if (run.native_status === 'waitingOnApproval') return {text: '等待审批', tone: 'wait'};
  if (run.native_status === 'waitingOnUserInput' || run.status === 'waiting') return {text: '等待输入', tone: 'wait'};
  if (run.native_status === 'systemError') return {text: '运行异常', tone: 'fail'};
  return {text: run.status === 'queued' ? '排队中' : run.phase === 'starting' ? '正在启动' : '运行中', tone: run.status === 'queued' ? 'quiet' : undefined};
}

function Person({run, users}: {run: AIRunSummary; users: ManagedUser[]}) {
  return <><UserAvatar className="ai-avatar" user={users.find(user => user.id === run.owner_id) ?? {id: run.owner_id, display_name: run.owner_name}}/><strong title={run.owner_name}>{run.owner_name}</strong></>;
}

function HourChart({hours}: {hours: AIQueueState['hours']}) {
  const peak = Math.max(1, ...hours.map(hour => hour.total));
  const label = (at: string, index: number) => {
    const hour = new Date(new Date(at).getTime() + 288e5).getUTCHours();
    if (index === hours.length - 1) return '现在';
    if (index === 0) return `${hour === 0 ? '今天' : '昨天'} ${hour}:00`;
    return hour % 4 === 0 && index > 3 && index < hours.length - 2 ? `${hour}:00` : '';
  };
  return <div className="ai-hours" role="group" aria-label="近 24 小时，每小时多少次">{hours.map((hour, index) => {
    const now = index === hours.length - 1, title = `${time(hour.at)} 起一小时：${hour.total} 次${hour.failed ? `，失败 ${hour.failed} 次` : ''}`;
    return <div key={hour.at} role="img" aria-label={title} title={title} data-now={now || undefined} data-empty={!hour.total || undefined}>
      <span style={{height: hour.total ? `${Math.max(5, hour.total / peak * 88)}%` : undefined}}>{now && hour.total > 0 && <b>{hour.total}</b>}{hour.failed > 0 && <i/>}</span><small aria-hidden="true">{label(hour.at, index)}</small></div>;
  })}</div>;
}

type Props = {queue: AIQueueState; users: ManagedUser[]; readAt: number | null};
export function MonitorPage({queue, users, readAt, onOpen}: Props & {onOpen: (view: 'runs' | 'recent') => void}) {
  const total = queue.hours.reduce((sum, hour) => sum + hour.total, 0), failed = queue.hours.reduce((sum, hour) => sum + hour.failed, 0);
  const all = queue.running + queue.waiting + queue.queued;
  const shown = queue.items.filter(run => run.status !== 'queued').slice(0, 5);
  const rest = ([['个运行中', queue.running - shown.filter(run => run.status === 'running').length], ['个等待回应', queue.waiting - shown.filter(run => run.status === 'waiting').length], ['个排队', queue.queued]] as const).filter(([, count]) => count > 0);
  return <>
    <section className="ai-card ai-hero ai-hero--runs" aria-label="运行概况">
      <div className="ai-hero__head"><div><span>正在运行</span><p><strong>{queue.running}</strong><b>个</b></p></div>
        <dl><div><dt>等待回应</dt><dd>{queue.waiting}</dd></div><div><dt>排队</dt><dd>{queue.queued}</dd></div><div><dt>24 小时内</dt><dd>{total} 次</dd></div><div data-fail={failed > 0 || undefined}><dt>失败</dt><dd>{failed} 次</dd></div></dl></div>
      <small>近 24 小时，每小时多少次</small><HourChart hours={queue.hours}/>
    </section>
    <div className="ai-pair ai-pair--runs">
      <section className="ai-card ai-panel"><header><h3>谁在用</h3></header>
        {shown.length ? <><div className="ai-window" aria-hidden="true"><span>30 分钟前</span><span>现在</span></div>
          <ul className="ai-list">{shown.map(run => {
            const state = stateOf(run), seconds = spanOf(run, readAt);
            return <li key={run.id}><Person run={run} users={users}/><small>{run.work ? '任务' : '聊天'}</small><i className="ai-bar ai-bar--now" data-tone={state.tone} style={{'--ai-share': `${Math.min(100, (seconds ?? 0) / WINDOW * 100)}%`} as CSSProperties}/><span><em data-tone={state.tone ?? 'run'}>{state.text}</em><b>{spanText(seconds)}</b></span></li>;
          })}</ul></> : <EmptyState compact icon={Activity} title={queue.queued ? '都在排队' : '现在没有人在用'}/>}
        {all > 0 && <footer><button type="button" className="ai-link" onClick={() => onOpen('runs')}>查看全部 {all} 个<ChevronRight size={16}/></button>{rest.length > 0 && <span>还有 {rest.map(([label, count]) => `${count} ${label}`).join('、')}</span>}</footer>}
      </section>
      <section className="ai-card ai-panel ai-recent"><header><h3>最近结束</h3></header>
        {queue.recent.length ? <ul className="ai-list">{queue.recent.slice(0, 5).map(run => {
          const state = stateOf(run);
          return <li key={run.id}><Person run={run} users={users}/><small>{time(run.ended_at)}</small><span>{run.status === 'completed' ? <b>{spanText(spanOf(run, readAt))}</b> : <em data-tone={state.tone}>{state.text}</em>}</span></li>;
        })}</ul> : <EmptyState compact icon={Activity} title="还没有运行记录"/>}
        {queue.recent.length > 0 && <footer><button type="button" className="ai-link" onClick={() => onOpen('recent')}>查看全部<ChevronRight size={16}/></button></footer>}
      </section>
    </div>
  </>;
}

const PAGE = 10;
export function RunList({runs, total, users, readAt}: {runs: AIRunSummary[]; total: number; users: ManagedUser[]; readAt: number | null}) {
  const [page, setPage] = useState(1);
  const current = Math.min(page, Math.max(1, Math.ceil(runs.length / PAGE)));
  return <><section className="ai-card ai-panel ai-panel--full">{runs.length ? <ul className="ai-list">{runs.slice((current - 1) * PAGE, current * PAGE).map(run => {
    const state = stateOf(run);
    return <li key={run.id}><Person run={run} users={users}/><small data-wide>{run.work ? '任务' : '聊天'}{run.title && ` · ${run.title}`}</small><small>{taskDate(run.ended_at ?? run.started_at ?? run.queued_at)}</small><span><em data-tone={state.tone ?? 'run'}>{state.text}</em><b>{spanText(spanOf(run, readAt))}</b></span></li>;
  })}</ul> : <EmptyState compact icon={Activity} title="现在没有运行"/>}
    {runs.length > PAGE && <LedgerPagination total={runs.length} page={current} pageSize={PAGE} onPageChange={setPage}/>}</section>
    {total > runs.length && <p className="ai-note">这里列出最早提交的 {runs.length} 个，一共 {total} 个。</p>}</>;
}
