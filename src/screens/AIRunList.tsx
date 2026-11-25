import {useState} from 'react';
import type {AIQueueState} from '../api';
import {taskDate, taskStatusLabel} from '../taskPresentation';
import {queueElapsed} from '../components/aiConfigValues';
import {LedgerPagination} from '../components/LedgerPagination';

export default function RunList({rows,readAt}: {rows: AIQueueState['items']; readAt: number | null}) {
  const pageSize = 3;
  const [page, setPage] = useState(1);
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));
  if (page !== current) setPage(current);
  return <>{rows.slice((current - 1) * pageSize, current * pageSize).map(item => {
    const mode = item.work ? '工作任务' : '聊天会话';
    const state = item.ended_at ? taskStatusLabel(item.status) : item.stop_requested ? '正在停止' : item.native_status === 'waitingOnApproval' ? '等待审批' : item.native_status === 'waitingOnUserInput' ? '等待输入' : item.native_status === 'systemError' ? '运行异常' : item.status === 'running' && item.phase === 'starting' ? '正在启动' : taskStatusLabel(item.status);
    const start = item.started_at ?? item.queued_at;
    return <div key={item.id} className="ai-config__row">
      <div><strong>{item.title || mode}</strong><p>{item.owner_name}{item.title && ` · ${mode}`} · {taskDate(item.ended_at ?? start)}{item.ended_at ? ' 结束' : item.started_at ? ' 开始' : ' 入队'}</p></div>
      <div className="ai-config__tag">{state}<p>{queueElapsed(start, item.ended_at ? Date.parse(item.ended_at) : readAt)}</p></div>
    </div>;
  })}{rows.length > pageSize && <LedgerPagination total={rows.length} page={current} pageSize={pageSize} onPageChange={setPage}/>}</>;
}
