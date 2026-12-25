import {createContext} from 'react';
import type {AccessScope, CurrentUser, ModuleId, ModuleStatus, ModuleVisibility, WorkbenchId} from './types';

export const aiScopes = {
  tasks: '工作与任务面板', library: '资料库 · 文件', plugins: '插件', skills: '技能', mcp: '连接器', crm: 'CRM', mes: 'MES',
} as const;
export const mcpScopes = ['crm', 'mes'] as const;
export const ModuleAccess = createContext<ModuleVisibility>({
  chat:false, tasks:false, knowledge:false, automation:false, workbench:false, library:false, plugins:false, skills:false, mcp:false,
});

export function workbenchAllowed(user: CurrentUser, id: WorkbenchId) {
  return !user.disabled_workbenches?.includes(id) && (user.is_system_admin || (user.scope_levels[id] ?? 0) >= 2);
}

export function moduleAccess(user: CurrentUser, modules: ModuleStatus[]): ModuleVisibility {
  const running = (id: ModuleId) => modules.some(module => module.id === id && module.mode !== 'off');
  const allowed = (id: AccessScope) => (user.scope_levels[id] ?? 0) >= 2;
  const chat = running('chat') && !!user.ai_enabled;
  const plugins = chat && running('plugins') && allowed('plugins');
  return {
    chat, automation:false, knowledge:running('knowledge') && (user.is_system_admin || allowed('knowledge')),
    workbench:running('workbench') && (workbenchAllowed(user,'airesults') || workbenchAllowed(user,'workmanagement')),
    tasks:running('tasks') && !!user.ai_enabled && allowed('tasks'),
    library:chat && running('library') && allowed('library'),
    plugins, skills:plugins && running('skills') && allowed('skills'),
    mcp:plugins && running('mcp') && allowed('mcp') && mcpScopes.some(allowed),
  };
}

/** 侧栏里置灰列出的模块：服务器开着、但这个账号没授权。服务器关掉的模块对谁都不可用，不列。 */
export type LockedModule = 'chat' | 'plugins' | 'library' | 'workbench' | 'tasks';
export function lockedModules(modules: ModuleStatus[], visible: ModuleVisibility, unauthorized: ModuleId[]): LockedModule[] {
  // /api/modules 只列有权限的模块；没权限但开着的由 /api/modules/locked 单独给出
  const running = (id: ModuleId) => unauthorized.includes(id) || modules.some(module => module.id === id && module.mode !== 'off');
  const locked: [LockedModule, boolean][] = [
    ['chat', running('chat') && !visible.chat],
    ['plugins', running('plugins') && (running('skills') || running('mcp')) && !visible.skills && !visible.mcp],
    ['library', (running('knowledge') || running('library')) && !visible.knowledge && !visible.library],
    ['workbench', running('workbench') && !visible.workbench],
    ['tasks', running('tasks') && !visible.tasks],
  ];
  return locked.filter(([, value]) => value).map(([id]) => id);
}
