import {Users} from 'lucide-react';
import type {AIAdminUsage} from '../api';
import type {ManagedUser} from '../types';
import {EmptyState} from './WorkbenchLayout';
import {budgetUsage, money} from './aiConfigValues';

export default function AIBudgetUsageTable({usage, users}: {usage: AIAdminUsage; users: ManagedUser[]}) {
  return <>
    <div className="ai-config__table-scroll"><table><thead><tr><th>用户</th><th>部门</th><th>预算占用</th><th>月度额度</th><th>Token</th></tr></thead><tbody>{usage.users.map(user => {
      const summary = budgetUsage(user, user.monthly_cny);
      return <tr key={user.owner_id}><td><span>{user.display_name}</span><small className="ai-config__cell-note">{users.find(item => item.id === user.owner_id)?.username ?? `账号已移除 · ${user.owner_id}`}</small></td><td>{user.department || '未分配'}</td><td>{summary.used}{Number(user.pending_cny) > 0 && <small className="ai-config__cell-note">含待核算 {money(user.pending_cny)}</small>}{summary.notice && <span className="ai-config__quota">{summary.notice}</span>}</td><td>{user.monthly_cny === null ? '未设置' : money(user.monthly_cny)}</td><td>{user.total_tokens.toLocaleString('zh-CN')}</td></tr>;
    })}</tbody></table></div>
    {!usage.users.length && <EmptyState compact icon={Users} title="本月暂无模型用量"/>}
    {usage.departments.length > 0 && <div className="ai-config__table-scroll"><table><thead><tr><th>部门汇总</th><th>预算占用</th><th>Token</th></tr></thead><tbody>{usage.departments.map(department => <tr key={department.department}><td>{department.department || '未分配'}</td><td>{budgetUsage(department).used}{Number(department.pending_cny) > 0 && <small className="ai-config__cell-note">含待核算 {money(department.pending_cny)}</small>}</td><td>{department.total_tokens.toLocaleString('zh-CN')}</td></tr>)}</tbody></table></div>}
    <p className="ai-config__note">会话删除后，已记录的用量仍计入本月统计。</p>
  </>;
}
