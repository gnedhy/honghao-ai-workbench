import {createContext} from 'react';
import type {AccessScope, CurrentUser, ModuleId, ModuleStatus, ModuleVisibility, WorkbenchId} from './types';

export const aiScopes = {
  tasks: '工作与任务面板', library: '资料空间', plugins: '插件', skills: '技能', mcp: 'MCP', crm: 'CRM', mes: 'MES',
} as const;
export const mcpScopes = ['crm', 'mes'] as const;
export const ModuleAccess = createContext<ModuleVisibility>({
  chat:false, tasks:false, knowledge:false, automation:false, workbench:false, library:false, plugins:false, skills:false, mcp:false,
});

export function meetingLevel(user: CurrentUser) {
  const paused = user.disabled_workbenches ?? [];
  if (paused.includes("meetings")) return 0;
  const explicit = user.scope_levels.meetings;
  if (explicit !== undefined) return explicit >= 2 ? explicit : 0;
  return Number((["procurement","research","sales","management"] as const)
    .some(id => !paused.includes(id) && (user.scope_levels[id] ?? 0) >= 2));
}

export function workbenchAllowed(user: CurrentUser, id: WorkbenchId) {
  if (id === "meetings") return meetingLevel(user) > 0;
  return !user.disabled_workbenches?.includes(id) && (user.is_system_admin || (user.scope_levels[id] ?? 0) >= 2);
}

export function moduleAccess(user: CurrentUser, modules: ModuleStatus[]): ModuleVisibility {
  const running = (id: ModuleId) => modules.some(module => module.id === id && module.mode !== 'off');
  const allowed = (id: AccessScope) => (user.scope_levels[id] ?? 0) >= 2;
  const chat = running('chat') && !!user.ai_enabled;
  const plugins = chat && running('plugins') && allowed('plugins');
  return {
    chat, automation:false, knowledge:running('knowledge') && (user.is_system_admin || allowed('knowledge')),
    workbench:running('workbench') && (['procurement','research','sales','management','meetings'] as const).some(id => workbenchAllowed(user,id)),
    tasks:running('tasks') && !!user.ai_enabled && allowed('tasks'),
    library:chat && running('library') && allowed('library'),
    plugins, skills:plugins && running('skills') && allowed('skills'),
    mcp:plugins && running('mcp') && allowed('mcp') && mcpScopes.some(allowed),
  };
}
