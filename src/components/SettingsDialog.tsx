import {aiScopes,mcpScopes} from '../moduleAccess';
import {PersonalizationSettingsPanel} from '../personalization/Personalization';
import {AIConfigSettings} from './AIConfigSettings';
import type {ChangelogEntry} from './Changelog';
import { sectionNavigation, workbenchSettings } from "../workbenchRegistry";
import {EmptyState, PageState, WorkbenchLoading} from "./WorkbenchLayout";
import { positionWorkbenchDisplayMenu, WorkbenchOptionMenu } from "./WorkbenchMenus";
import { Switch } from "./Switch";
import { DiscardChangesDialog, SettingsGroup, useFadingScrollbars, useExitTransition, useMeasuredContent, useUnloadGuard } from "./Interaction";
import { Puzzle, Archive, Check, ChevronRight, ChevronLeft, Columns3, CircleUserRound, ClipboardList, Info, PanelsTopLeft, PenLine, Plus, ShieldCheck, Server, X,  } from "lucide-react";
import { type CSSProperties, type ReactNode, useId, useEffect, useRef, useState } from "react";
import {
  createUser,
  fetchAdminModuleSettings,
  fetchPersonalProfile,
  fetchActivationGrants,
  fetchProcurementOverview,
  fetchAuditEvents,
  fetchUsers,
  fetchDepartments,
  fetchJson,
  workspaceHeaders,
  deleteDepartment,
  updateAdminModuleSetting,
  updateAdminWorkbenchSetting,
  updateUser,
  updateUserProfile,
  type ServiceConnection,
} from "../api";
import type {
  AccessLevel,
  AccessScope,
  ActivationReview,
  AdminModuleSettings,
  AuditEvent,
  CurrentUser,
  ManagedUser,
  ModuleMode,
  ModuleStatus,
  RuntimeEnvironment,
  ModuleId,
  WorkbenchId,
  WorkbenchStatus,
} from "../types";
import { ProcurementActivationGrants } from "./ActivationGrants";
import procurementStyles from "./WorkbenchSurface.module.css";
import { DepartmentEditor, MembershipFields, OrganizationDirectory, departmentPath } from './OrganizationControls';
import type { OrganizationDepartment, DepartmentMembership } from '../types';
import {ConversationManagement,type ConversationManagementProps} from '../chat/ConversationManagement';

type SettingsTab = "general" | "ai-config" | "personalization" | "accounts" | "audit" | "about" | "conversations";
export type UiFontSize = 1 | 2 | 3 | 4 | 5;

function PluginBranch({label, row, children}: {label: string; row: (trigger: ReactNode) => ReactNode; children: ReactNode}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const {contentRef, height} = useMeasuredContent();
  const trigger = <button type="button" className="plugin-disclosure" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
    {label}<ChevronRight size={14} aria-hidden="true"/>
  </button>;
  return <div data-open={open}>{row(trigger)}
    <div id={id} className="settings-group-collapse" style={{height: open ? height : 0}} aria-hidden={!open} inert={!open}>
      <div ref={contentRef}><div className="plugin-children" role="group" aria-label={label}>{children}</div></div>
    </div>
  </div>;
}

const UI_FONT_SIZES: { id: UiFontSize; label: string }[] = [
  { id: 1, label: "小" },
  { id: 2, label: "较小" },
  { id: 3, label: "标准" },
  { id: 4, label: "较大" },
  { id: 5, label: "大" },
];

const MODULE_OPTIONS = [...sectionNavigation,
  {id:'library',label:'资料空间',description:'文件上传、搜索、预览及下载',icon:Archive},
  {id:'plugins',label:'插件',description:'统一控制技能和 MCP，关闭时保留子项设置。',icon:Puzzle},
  {id:'skills',label:'技能',description:'技能管理和工作调用',icon:ClipboardList},
  {id:'mcp',label:'MCP',description:'外部服务连接与只读调用',icon:Server},
] as const;
const WORKBENCH_OPTIONS = workbenchSettings;

const ACCESS_LEVELS: { id: AccessLevel; label: string; summary: string }[] = [
  { id: 2, label: "查看", summary: "查看授权范围内的数据，不可修改。" },
  { id: 3, label: "编辑", summary: "包含查看权限，可新增和修改数据。" },
  { id: 4, label: "管理", summary: "包含编辑权限，可执行授权范围内的管理操作。" },
];

const ACCESS_SCOPES: { id: AccessScope; name: string }[] = [
  { id: "procurement", name: "采购工作台" },
  { id: "research", name: "研发工作台" },
  { id: "sales", name: "销售工作台" },
  { id: "management", name: "总经办工作台" },
  { id: "knowledge", name: "知识库" },
];

const AUDIT_LABELS: Record<string, string> = {
  "login.succeeded": "登录成功",
  "login.failed": "登录失败",
  "field.policy.updated": "修改敏感字段策略",
  "field.created": "新增敏感字段",
  "user.created": "创建账号",
  "user.updated": "修改账号",
  "user.profile.updated": "修改用户资料",
  "user.departments.updated": "调整人员部门归属",
  "department.created": "新增部门",
  "department.updated": "调整部门",
  "department.deleted": "删除部门",
  "password.reset": "管理员重置初始密码并退出账号会话",
  "password.changed": "本人修改密码并退出全部会话",
  "password.wrong": "修改密码：当前密码校验失败",
  "password.limited": "修改密码：触发尝试限制",
  "password.same": "修改密码：新旧密码相同",
  "module.mode.off": "关闭功能模块",
  "module.mode.prototype": "切换功能模块为原型",
  "module.mode.active": "启用功能模块",
  "workbench.mode.off": "关闭职能工作台",
  "workbench.mode.prototype": "切换职能工作台为原型",
  "workbench.mode.active": "启用职能工作台",
};

type SettingsDialogProps = {
  currentUser: CurrentUser;
  onUserChanged: (user: CurrentUser) => void;
  serviceConnection: ServiceConnection;
  moduleStatuses: ModuleStatus[];
  moduleRegistryState: "loading" | "ready" | "error";
  workbenchStatuses: WorkbenchStatus[];
  workbenchRegistryState: "loading" | "ready" | "error";
  uiFontSize: UiFontSize;
  onUiFontSizeChange: (size: UiFontSize) => void;
  onClose: () => void;
  onOpenProfile: () => void;
  initialTab?: 'general'|'conversations';
  conversationManagement?: Omit<ConversationManagementProps,'ownerId'|'onBusy'>;
};


export function SettingsDialog({ currentUser, onUserChanged, serviceConnection, moduleStatuses, moduleRegistryState, workbenchStatuses, workbenchRegistryState, uiFontSize, onUiFontSizeChange, onClose, onOpenProfile, initialTab='general',conversationManagement }: SettingsDialogProps) {
  const exit = useExitTransition(onClose);
  const modal = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => {
    const element = modal.current;
    const previous = previousFocus.current;
    element?.showModal();
    return () => {
      element?.close();
      let target=previous;
      if(!target?.isConnected||target.closest('[inert]')||!target.getClientRects().length)target=document.querySelector<HTMLElement>('.profile-trigger');
      if(target?.closest('[inert]'))target=document.querySelector<HTMLElement>('.mobile-nav-trigger');
      target?.focus({preventScroll:true});
    };
  }, []);
  const scrollBody = useRef<HTMLDivElement>(null);
  useFadingScrollbars(scrollBody);
  const isAdmin = currentUser.is_system_admin;
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [loadState, setLoadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [adminModuleSettings, setAdminModuleSettings] = useState<AdminModuleSettings | null>(null);
  const [notice, setNotice] = useState("");
  const [canManageGrants, setCanManageGrants] = useState(false);
  const [canManageResearchGrants, setCanManageResearchGrants] = useState(false);
  useEffect(() => { const refresh = () => { void fetchPersonalProfile().then(profile => setCanManageResearchGrants(profile.research_capabilities.can_manage_grants)).catch(() => setCanManageResearchGrants(false)); }; refresh(); window.addEventListener("activation-grants-changed", refresh); return () => window.removeEventListener("activation-grants-changed", refresh); }, [currentUser.id]);
  const procurementEnabled = moduleRegistryState === "ready" && workbenchRegistryState === "ready"
    && moduleStatuses.some((item) => item.id === "workbench" && item.mode === "active")
    && workbenchStatuses.some((item) => item.id === "procurement" && item.mode === "active");

  useEffect(() => {
    setCanManageGrants(false);
    if (!procurementEnabled) return;
    const controller = new AbortController();
    void fetchProcurementOverview(controller.signal)
      .then((data) => { if (!controller.signal.aborted) setCanManageGrants(Boolean(data.capabilities?.can_manage_grants)); })
      .catch(() => { if (!controller.signal.aborted) setCanManageGrants(false); });
    return () => controller.abort();
  }, [procurementEnabled, currentUser.id]);
  const [newUserOpen, setNewUserOpen] = useState(false);
  const emptyUser = () => ({ username: '', display_name: '', primary_department_id: null as string | null, additional_department_ids: [] as string[], password: '123456', is_system_admin: false, ai_enabled: false, scope_levels: {} as Partial<Record<AccessScope, AccessLevel>> });
  const [newUser, setNewUser] = useState(emptyUser);
  const [departments, setDepartments] = useState<OrganizationDepartment[]>([]);
  const [departmentToDelete, setDepartmentToDelete] = useState<string | null>(null);
  const [departmentError, setDepartmentError] = useState("");
  const [departmentEdit, setDepartmentEdit] = useState<{ id: string | null; parent: string | null } | null>(null);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [profileDirty, setProfileDirty] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileRevision, setProfileRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const aiLeaveGuard = useRef<(() => Promise<boolean>) | null>(null);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [userAdminDraft, setUserAdminDraft] = useState(false);
  const [userAiDraft, setUserAiDraft] = useState(false);
  const [userScopeDraft, setUserScopeDraft] = useState<Partial<Record<AccessScope, AccessLevel>>>({});

  useEffect(() => {
    if (!isAdmin) return;
    setLoadState("loading");
    const loadUsers = fetchUsers().then(loadedUsers => {
      setUsers(loadedUsers);
      setSelectedUserId(loadedUsers[0]?.id ?? "");
    });
    Promise.all([loadUsers, fetchAuditEvents(), fetchAdminModuleSettings(), fetchDepartments()])
      .then(([, loadedEvents, loadedModuleSettings, loadedDepartments]) => {
        setDepartments(loadedDepartments);
        setAuditEvents(loadedEvents);
        setAdminModuleSettings(loadedModuleSettings);
        setLoadState("ready");
      })
      .catch(() => setLoadState("error"));
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin || tab !== "audit" || loadState !== "ready") return;
    void fetchAuditEvents().then(setAuditEvents).catch(() => showNotice("审计日志刷新失败"));
  }, [isAdmin, loadState, tab]);

  const selectedUser = users.find((user) => user.id === selectedUserId) ?? null;
  const selectedScopeLevels = JSON.stringify(Object.fromEntries(Object.entries(selectedUser?.scope_levels ?? {}).sort(([a], [b]) => a.localeCompare(b))));

  useEffect(() => {
    setUserAdminDraft(selectedUser?.is_system_admin ?? false);
    setUserAiDraft(selectedUser?.ai_enabled ?? false);
    setUserScopeDraft(JSON.parse(selectedScopeLevels) as Partial<Record<AccessScope, AccessLevel>>);
  }, [selectedUserId, selectedUser?.is_system_admin, selectedUser?.ai_enabled, selectedScopeLevels]);

  const accessRuntime = { moduleStatuses, moduleRegistryState, workbenchStatuses, workbenchRegistryState };

  const serviceCopy = serviceConnection.state === "online"
    ? { label: "已连接", detail: `API ${serviceConnection.health.api_version} · 运行状态正常` }
    : serviceConnection.state === "checking"
      ? { label: "连接中", detail: "正在检查本地 API 与数据库。" }
      : { label: "未连接", detail: "请启动本地 API 后刷新页面。" };
  const runtimeEnvironment = adminModuleSettings?.environment ?? (serviceConnection.state === "online" ? serviceConnection.health.environment : null);

  const showNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 2200);
  };

  const accessDirty = Boolean(selectedUser) && (userAdminDraft !== selectedUser!.is_system_admin
    || userAiDraft !== Boolean(selectedUser!.ai_enabled)
    || [...Object.keys(userScopeDraft),...Object.keys(selectedUser!.scope_levels)].some(id => userScopeDraft[id as AccessScope] !== selectedUser!.scope_levels[id as AccessScope]));
  const newUserDirty = newUserOpen && Boolean(newUser.username || newUser.display_name || newUser.primary_department_id || newUser.additional_department_ids.length || newUser.password !== '123456' || newUser.is_system_admin || newUser.ai_enabled || Object.keys(newUser.scope_levels).length);
  const dirty = profileDirty || accessDirty || newUserDirty;
  const closeProfile = () => { setProfileOpen(false); setProfileDirty(false); setProfileRevision(value => value + 1); };
  const resetDrafts = () => {
    setUserAdminDraft(selectedUser?.is_system_admin ?? false);
    setUserAiDraft(selectedUser?.ai_enabled ?? false);
    setUserScopeDraft(selectedUser?.scope_levels ?? {});
    closeProfile();
    setNewUser(emptyUser());
    setDepartmentEdit(null);
    setNewUserOpen(false);
  };
  const requestLeave = async (action: () => void, changed = dirty, discard = resetDrafts) => {
    if (busy.current) return;
    if (aiLeaveGuard.current && !(await aiLeaveGuard.current())) return;
    if (changed) setPendingLeave(() => () => { discard(); action(); });
    else action();
  };
  useUnloadGuard(dirty, busy);

  const refreshOrganization = async () => {
    const [loadedDepartments, loadedUsers] = await Promise.all([fetchDepartments(), fetchUsers()]);
    setDepartments(loadedDepartments); setUsers(loadedUsers);
    const me = loadedUsers.find(u => u.id === currentUser.id); if (me) onUserChanged(me);
  };

  const submitUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true; setSaving(true);
    try {
      const created = await createUser({ ...newUser, scope_levels: newUser.is_system_admin ? {} : newUser.scope_levels });
      setUsers((current) => [...current, created]);
      setNewUser(emptyUser());
      setNewUserOpen(false);
      setSelectedUserId(created.id);
      showNotice("账号已创建");
    } catch {
      showNotice("账号信息有误或账号名已存在");
    } finally { busy.current = false; setSaving(false); }
  };

  const saveUserAccess = async () => {
    if (!selectedUser || busy.current || !accessDirty) return;
    busy.current = true; setSaving(true);
    try {
      const updated = await updateUser(selectedUser.id, { is_system_admin: userAdminDraft, ai_enabled: userAiDraft, scope_levels: userAdminDraft ? {} : userScopeDraft });
      setUsers((current) => current.map((user) => user.id === updated.id ? updated : user));
      setUserAdminDraft(updated.is_system_admin); setUserScopeDraft(updated.scope_levels);
      showNotice("工作台与功能权限已更新，原登录会话已失效");
    } catch {
      showNotice(selectedUser.id === currentUser.id ? "不能移除当前管理员自己的系统权限" : "账号授权更新失败");
    } finally { busy.current = false; setSaving(false); }
  };

  const toggleUserActive = async () => {
    if (!selectedUser || selectedUser.id === currentUser.id || busy.current) return;
    busy.current = true; setSaving(true);
    try {
      const updated = await updateUser(selectedUser.id, { is_active: !selectedUser.is_active });
      setUsers((current) => current.map((user) => user.id === updated.id ? updated : user));
      showNotice(updated.is_active ? "账号已启用" : "账号已停用");
    } catch {
      showNotice("账号状态更新失败");
    } finally { busy.current = false; setSaving(false); }
  };

  const saveModuleMode = async (moduleId: ModuleId, mode: ModuleMode, reviews: ActivationReview[] = [], issueUrl?: string, pullRequestUrl?: string) => {
    try {
      const updated = await updateAdminModuleSetting(moduleId, mode, reviews, issueUrl, pullRequestUrl);
      setAdminModuleSettings((current) => current ? { ...current, modules: current.modules.map((module) => module.id === updated.id ? updated : module) } : current);
      showNotice(updated.current_mode === updated.pending_mode ? "模块状态未变化" : "已保存，重启服务后生效");
    } catch {
      showNotice("模块状态保存失败");
      throw new Error("Module mode update failed");
    }
  };

  const saveWorkbenchMode = async (workbenchId: WorkbenchId, mode: ModuleMode, reviews: ActivationReview[] = [], issueUrl?: string, pullRequestUrl?: string) => {
    try {
      const updated = await updateAdminWorkbenchSetting(workbenchId, mode, reviews, issueUrl, pullRequestUrl);
      setAdminModuleSettings((current) => current ? { ...current, workbenches: current.workbenches.map((workbench) => workbench.id === updated.id ? updated : workbench) } : current);
      showNotice(updated.current_mode === updated.pending_mode ? "工作台状态未变化" : "已保存，重启服务后生效");
    } catch {
      showNotice("工作台状态保存失败");
      throw new Error("Workbench mode update failed");
    }
  };

  const navItems: { id: SettingsTab; label: string; icon: typeof CircleUserRound }[] = [
    { id: "general", label: "常规设置", icon: PanelsTopLeft },
    ...(isAdmin ? [{id: 'ai-config' as const, label: 'AI 配置', icon: Server}] : []),
    ...((isAdmin||currentUser.ai_enabled)?[{id:"personalization" as const,label:"个性化",icon:PenLine}]:[]),
    ...(conversationManagement?[{id:'conversations' as const,label:'会话管理',icon:Archive}]:[]),
    ...(isAdmin ? [
      { id: "accounts" as const, label: "用户管理", icon: CircleUserRound },
      { id: "audit" as const, label: "审计日志", icon: ClipboardList },
    ] : []),
    { id: "about", label: "关于系统", icon: Info },
  ];

  return (
    <dialog inert={exit.closing} ref={modal} className="settings-dialog settings-dialog--admin" data-closing={exit.closing || undefined} aria-labelledby="settings-title"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!pendingLeave) requestLeave(exit.close); }}
      onMouseDown={event => { if (event.target !== event.currentTarget) return;
      event.preventDefault(); const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestLeave(exit.close); }}>
        <header><div><h1 id="settings-title">系统设置</h1><p>{isAdmin ? "管理账号、访问边界和安全记录。" : "查看当前系统运行状态。"}</p></div><button className="icon-button" type="button" aria-label="关闭设置" disabled={saving} onClick={() => requestLeave(exit.close)}><X size={18} /></button></header>
        <div className="settings-dialog__body" ref={scrollBody}>
          <nav aria-label="设置分类">{navItems.map(({ id, label, icon: Icon }) => <button className={tab === id ? "is-active" : ""} key={id} type="button" disabled={saving} onClick={() => { if (id !== tab) requestLeave(() => { resetDrafts(); setTab(id); }); }}><span><Icon size={15} />{label}</span><ChevronRight size={15} /></button>)}</nav>
          <article className={tab === "ai-config" ? "settings-ai-content" : tab === "accounts" ? "settings-accounts-content" : tab === "audit" || tab === "about" || tab === "conversations" ? "settings-log-content" : undefined}>
            {departmentToDelete && <DiscardChangesDialog title="删除部门？" description={<>将删除“{departments.find(d => d.id === departmentToDelete)?.name}”。仅可删除没有人员或子部门的空部门。{departmentError && <span role="alert" className="login-error">{departmentError}</span>}</>} cancelLabel="取消" confirmLabel="删除部门" disabled={saving} onCancel={() => { if (!busy.current) { setDepartmentToDelete(null); setDepartmentError(""); } }} onDiscard={async () => { if (busy.current) return; busy.current = true; setSaving(true); setDepartmentError(""); try { await deleteDepartment(departmentToDelete); setDepartmentToDelete(null); showNotice("部门已删除"); try { await refreshOrganization(); } catch { showNotice("部门已删除，列表刷新失败，请重新打开设置"); } } catch (error) { setDepartmentError(error instanceof Error ? error.message : "删除失败，请重试"); } finally { busy.current = false; setSaving(false); } }} />}
            {pendingLeave && <DiscardChangesDialog onCancel={() => setPendingLeave(null)} onDiscard={() => { const action = pendingLeave; setPendingLeave(null); action(); }} />}
            {notice && <div className="settings-notice" role="status"><Check size={14} />{notice}</div>}
            {tab === "general" && <><FontSizeSetting value={uiFontSize} onChange={onUiFontSizeChange} /><GeneralSettings serviceCopy={serviceCopy} environment={runtimeEnvironment} moduleStatuses={moduleStatuses} moduleRegistryState={moduleRegistryState} workbenchStatuses={workbenchStatuses} workbenchRegistryState={workbenchRegistryState} isAdmin={isAdmin} adminModuleSettings={adminModuleSettings} onModeChange={saveModuleMode} onWorkbenchModeChange={saveWorkbenchMode} canManageGrants={canManageGrants} canManageResearchGrants={canManageResearchGrants} onGrantsChanged={() => showNotice("授权已更新")} /></>}
            {tab === 'personalization' && (isAdmin||currentUser.ai_enabled)&&<PersonalizationSettingsPanel key={currentUser.id} ownerId={currentUser.id} onBusy={value=>{busy.current=value;setSaving(value);}}/>}
            {tab === 'ai-config' && isAdmin && <AIConfigSettings key={currentUser.id} users={users} onBusy={value => {busy.current=value;setSaving(value);}} onGuardChange={guard => {aiLeaveGuard.current=guard;}}/>}
            {tab === 'conversations' && (conversationManagement?<ConversationManagement {...conversationManagement} ownerId={currentUser.id} onBusy={value=>{busy.current=value;setSaving(value);}}/>:<PageState>会话模块当前不可用。</PageState>)}
            {(tab === "accounts" || tab === "audit") && loadState === "loading" && <WorkbenchLoading local title="正在读取管理数据…" />}
            {(tab === "accounts" || tab === "audit") && loadState === "error" && <PageState error className="settings-state is-error">管理数据暂时无法读取，请稍后重试。</PageState>}
            {tab === "accounts" && loadState === "ready" && <section className="admin-settings-section">
              <div className="admin-section-heading"><div><h2>用户管理</h2><p>在一个入口管理账号资料、工作台访问与操作权限。</p></div><button className="secondary-button" type="button" disabled={saving} onClick={() => requestLeave(() => { resetDrafts(); setNewUserOpen(true); })}><Plus size={14} />新建账号</button></div>
              {newUserOpen && <form className="admin-create-form" onSubmit={submitUser}><fieldset className="admin-edit-fields" disabled={saving}><div className="admin-detail-heading"><h3>新建账号</h3><span className="admin-dirty">{newUserDirty ? "未保存" : "填写账号资料"}</span></div><div className="admin-form-grid"><label>姓名<input required maxLength={100} value={newUser.display_name} onChange={(event) => setNewUser({ ...newUser, display_name: event.target.value })} /></label><label>账号名<input required maxLength={100} pattern="[A-Za-z0-9._-]+" autoComplete="off" value={newUser.username} onChange={(event) => setNewUser({ ...newUser, username: event.target.value })} /></label><label>初始密码（默认 123456）<input required pattern="123456|.{12,1000}" title="使用默认初始密码，或设置至少12个字符的自定义密码" maxLength={1000} type="password" autoComplete="new-password" value={newUser.password} onChange={(event) => setNewUser({ ...newUser, password: event.target.value })} /></label></div><MembershipFields departments={departments} value={newUser} onChange={membership => setNewUser({ ...newUser, ...membership })} disabled={saving} /><AccountAccessEditor id="new-user-access" runtime={accessRuntime} dirty={newUserDirty} isSystemAdmin={newUser.is_system_admin} aiEnabled={newUser.ai_enabled} onAiChange={(ai_enabled) => setNewUser({ ...newUser, ai_enabled })} scopeLevels={newUser.scope_levels} onAdminChange={(is_system_admin) => setNewUser({ ...newUser, is_system_admin })} onScopeLevelChange={(scopeId, level) => setNewUser({ ...newUser, scope_levels: setScopeLevel(newUser.scope_levels, scopeId, level) })} /><div className="admin-form-actions"><button type="button" className="secondary-button" onClick={resetDrafts}>取消</button><button type="submit" className="primary-button">{saving ? "正在创建…" : "创建账号"}</button></div></fieldset></form>}
              {!newUserOpen && <div className="admin-split">
                <OrganizationDirectory departments={departments} users={users} selectedId={departmentEdit ? '' : selectedUserId} disabled={saving}
                  onSelect={id => { if (id !== selectedUserId || departmentEdit) requestLeave(() => { resetDrafts(); setSelectedUserId(id); }); }}
                  onDepartment={(id, parent) => requestLeave(() => { resetDrafts(); setDepartmentEdit({ id, parent }); })}
                  onDelete={id => requestLeave(() => { resetDrafts(); setDepartmentToDelete(id); })}
                  renderUser={(user, extra) => <><span className="org-user-name"><strong title={user.display_name}>{user.display_name}</strong>{user.is_system_admin && <span className="org-person-tag" title="系统管理员">管理员</span>}{extra && <span className="org-person-tag">兼属</span>}</span><i data-active={user.is_active}>{user.is_active ? "启用" : "停用"}</i></>} />
                <div className="admin-detail-panel">{departmentEdit ? <DepartmentEditor key={(departmentEdit.id || "new") + ":" + departmentEdit.parent} departments={departments} {...departmentEdit} disabled={saving} onDirty={setProfileDirty} onSaving={value => { busy.current = value; setSaving(value); }} onCancel={resetDrafts} onSaved={async () => { resetDrafts(); showNotice("部门已保存"); try { await refreshOrganization(); } catch { showNotice("部门已保存，列表刷新失败，请重新打开设置"); } }} /> : selectedUser ? <>
                  <div className="admin-detail-heading"><div className="admin-person-identity"><span className="admin-user-mark admin-detail-avatar" aria-hidden="true">{Array.from(selectedUser.display_name)[0]}</span><div><h3 className="admin-person-name">{selectedUser.display_name}{!profileOpen && <button className="admin-edit-pencil" type="button" aria-label="编辑资料与部门" title="编辑资料与部门" disabled={saving} onClick={() => requestLeave(() => { resetDrafts(); setProfileOpen(true); })}><PenLine size={14} /></button>}</h3><p>@{selectedUser.username} · {departmentPath(departments, selectedUser.primary_department_id || null)}</p>{!!selectedUser.additional_department_ids?.length && <p>兼属：{selectedUser.additional_department_ids.map(id => departmentPath(departments, id)).join("、")}</p>}</div></div><div className="admin-detail-heading-actions"><span className="status-chip" data-active={selectedUser.is_active}>{selectedUser.is_active ? "使用中" : "已停用"}</span></div></div>
                  <div className="admin-user-scroll" key={selectedUser.id} tabIndex={0} role="region" aria-label="账号资料与访问权限">
                  {profileOpen && <UserProfileEditor departments={departments} key={selectedUser.id + ":" + profileRevision} user={selectedUser} disabled={saving} onDirty={setProfileDirty} onSaving={value => { busy.current = value; setSaving(value); }} onCancel={closeProfile} onSaved={updated => { setUsers(current => current.map(user => user.id === updated.id ? updated : user)); if (updated.id === currentUser.id) onUserChanged(updated); closeProfile(); showNotice("资料已保存"); }} />}
                  {!profileOpen && <><h3 className="settings-section-label settings-permissions-title" id="account-access-title">访问权限 <AccessPolicyHelp /></h3>
                  <fieldset aria-labelledby="account-access-title" className="admin-edit-fields admin-access-section" disabled={saving}>
                    <ResearchGrantStatus user={selectedUser}/><AccountAccessEditor key={selectedUser.id} id="user-access" runtime={accessRuntime} dirty={accessDirty} isSystemAdmin={userAdminDraft} aiEnabled={userAiDraft} onAiChange={setUserAiDraft} scopeLevels={userScopeDraft} onAdminChange={setUserAdminDraft} onScopeLevelChange={(scopeId, level) => setUserScopeDraft(current => setScopeLevel(current, scopeId, level))} disabledAdmin={selectedUser.id === currentUser.id}>
                    {accessDirty && <div className="admin-form-actions account-access-actions"><span className="admin-dirty">授权有未保存修改</span><button className="secondary-button" type="button" onClick={() => { setUserAdminDraft(selectedUser.is_system_admin); setUserAiDraft(Boolean(selectedUser.ai_enabled)); setUserScopeDraft({ ...selectedUser.scope_levels }); }}>取消</button><button className="primary-button" type="button" disabled={selectedUser.id === currentUser.id} onClick={saveUserAccess}>保存授权</button></div>}
                    </AccountAccessEditor>
                  </fieldset>
                  <h3 className="settings-section-label" id="account-status-title">账号状态</h3><section aria-labelledby="account-status-title" className="admin-account-status"><div><p>{selectedUser.id === currentUser.id ? "当前登录账号不可停用或修改自身授权。" : selectedUser.is_active ? "停用后无法登录，已有会话立即失效。" : "启用后可使用原有工作台与功能权限。"}</p></div><button className={selectedUser.is_active ? "secondary-button account-disable-button" : "secondary-button"} type="button" disabled={saving || selectedUser.id === currentUser.id} onClick={toggleUserActive}>{selectedUser.is_active ? "停用账号" : "启用账号"}</button></section></>}
                  </div>
                </> : <EmptyState icon={CircleUserRound} className="settings-state" title="选择账号查看详情"/>}</div>
              </div>}
            </section>}
            {tab === "audit" && loadState === "ready" && <AuditLog events={auditEvents} />}
            {tab === "about" && <AboutSystem key={currentUser.id} ownerId={currentUser.id} connection={serviceConnection} />}
          </article>
        </div>
    </dialog>
  );
}

const AUDIT_TYPES = [
  ["all", "全部类型"], ["security", "登录与安全"], ["accounts", "账号管理"],
  ["permissions", "权限配置"], ["modules", "模块与工作台"], ["other", "其他"],
] as const;
function AboutSystem({ connection, ownerId }: { connection: ServiceConnection; ownerId: string }) {
  const [changelog, setChangelog] = useState<ReactNode>(null);
  const [logError, setLogError] = useState(false);
  useEffect(() => {
    let active = true;
    setLogError(false);
    void import('./Changelog')
      .then(async ({default: View,changelogUrl}) => <View entries={await fetchJson<ChangelogEntry[]>(changelogUrl)}/>)
      .then(content => {if (active) setChangelog(content);})
      .catch(() => {if (active) setLogError(true);});
    return () => {active = false;};
  }, []);
  const [harnessVersion, setHarnessVersion] = useState('正在读取…');
  useEffect(() => {
    const controller = new AbortController();
    void fetchJson<{status: string; version?: string; reason: string | null}>('/api/conversations/runtime-status', {signal: controller.signal, headers: workspaceHeaders(ownerId)})
      .then(value => {if (!controller.signal.aborted) setHarnessVersion(value.status === 'configured' && typeof value.version === 'string' ? `Codex ${value.version}` : value.reason === 'runtime_not_configured' ? '未配置' : '版本暂不可用');})
      .catch(() => {if (!controller.signal.aborted) setHarnessVersion('版本暂不可用');});
    return () => controller.abort();
  }, [ownerId]);
  const health = connection.state === "online" ? connection.health : null;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const environment = !health ? "环境未知" : health.environment === "test" ? "测试" : local ? "本地" : "服务器";
  return <section className="settings-about">
    <h2>关于系统</h2>
    <div className="settings-about-info">
      <div><strong>宏昊化工 · 工作台</strong></div>
      <div><strong>系统版本</strong><span>{health?.api_version ?? "版本暂不可用"} · {environment}</span></div>
      <div><strong>AI Harness</strong><span>{harnessVersion}</span></div>
    </div>
    <h3 className="settings-section-label">更新日志</h3>
    <ol className="settings-timeline" tabIndex={0} aria-label="更新日志">{changelog ?? <li style={{display: 'block'}}>{!logError?<WorkbenchLoading local title="正在读取更新日志…"/>:<PageState error={logError} className="settings-state"><p>{logError ? '更新日志暂时无法读取。' : '正在读取更新日志…'}</p>{logError && <button type="button" className="secondary-button" onClick={() => window.location.reload()}>重新加载页面</button>}</PageState>}</li>}</ol>
  </section>;
}

function auditType(action: string) {
  if (action.startsWith("login.") || action.startsWith("password.")) return "security";
  if (action.startsWith("user.") || action.startsWith("department.")) return "accounts";
  if (action.startsWith("field.")) return "permissions";
  if (action.startsWith("module.") || action.startsWith("workbench.")) return "modules";
  return "other";
}
function AuditLog({ events }: { events: AuditEvent[] }) {
  const [category, setCategory] = useState("all");
  const [view, setView] = useState("paged");
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const root = useRef<HTMLElement>(null);
  const filtered = events.filter(event => category === "all" || auditType(event.action) === category);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = view === "scroll" ? filtered : filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => { root.current?.querySelector(".audit-list")?.scrollTo({ top: 0 }); }, [category, view, pageSize, currentPage]);
  const goToPage = (next: number) => setPage(next);
  return <section ref={root} className="admin-settings-section">
    <div className="admin-section-heading"><div><h2>审计日志</h2><p>仅记录操作主体、对象和时间，不保存正文及字段值。</p></div><span className="admin-count">最近 {events.length} 条</span></div>
    <div className="audit-toolbar">
      <WorkbenchOptionMenu label="日志类型" value={category} options={AUDIT_TYPES.map(([value,label])=>({value,label}))} onSelect={value=>{setCategory(value);setPage(1);}}/>
      <span className="audit-filter-count">{filtered.length} 条记录</span>
      <details className={`${procurementStyles.columnMenu} ${procurementStyles.displayMenu}`} onToggle={event=>positionWorkbenchDisplayMenu(event.currentTarget)}
        onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}}
        onKeyDown={event=>{if(event.key==="Escape"&&event.currentTarget.open){event.preventDefault();event.stopPropagation();event.currentTarget.open=false;event.currentTarget.querySelector("summary")?.focus();}}}><summary><Columns3 size={14} />显示</summary><div>
        <span className={procurementStyles.menuLabel}>浏览方式</span>
        <div className={procurementStyles.ledgerMode} role="group" aria-label="日志查看模式">{[["scroll", "连续"], ["paged", "分页"]].map(([value, label]) => <button type="button" key={value} aria-pressed={view === value} onClick={() => { setView(value); setPage(1); }}>{label}</button>)}</div>
        {view === "paged" && <><span className={procurementStyles.menuLabel}>每页条数</span><div className={procurementStyles.ledgerMode} role="group" aria-label="日志每页条数">{[25, 50, 100].map(size => <button type="button" key={size} aria-pressed={pageSize === size} onClick={() => { setPageSize(size); setPage(1); }}>{size}</button>)}</div></>}
      </div></details>
    </div>
    <div className="audit-list" tabIndex={0} role="region" aria-label="审计日志记录">{filtered.length === 0 ? <EmptyState icon={ClipboardList} className="settings-state" title="暂无该类型日志"/> : visible.map((event) => <div className="audit-row" key={event.id}><span className="audit-row__icon"><ClipboardList size={14} /></span><div><strong>{AUDIT_LABELS[event.action] ?? event.action}</strong><p>{event.actor_name ?? "未知账号"}</p><small className="audit-target">{({ user: "账号", account: "账号", field: "历史字段策略", session: "登录会话", module: "功能模块", workbench: "职能工作台" } as Record<string, string>)[event.target_type] ?? event.target_type} · {event.target_id}</small></div><time dateTime={event.created_at}><span>{formatDate(event.created_at)}</span><small>{new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(new Date(event.created_at))}</small></time></div>)}</div>
    <footer className="audit-footer"><span>仅查看最近 200 条日志</span>{view === "paged" && filtered.length > 0 && <div className="audit-pagination" role="group" aria-label="日志分页"><button type="button" className="icon-button" aria-label="日志上一页" disabled={currentPage === 1} onClick={() => goToPage(currentPage - 1)}><ChevronLeft size={16} /></button><span aria-live="polite">{currentPage} / {pages}</span><button type="button" className="icon-button" aria-label="日志下一页" disabled={currentPage === pages} onClick={() => goToPage(currentPage + 1)}><ChevronRight size={16} /></button></div>}</footer>
  </section>;
}

function UserProfileEditor({ departments, user, onSaved, onDirty, onSaving, onCancel, disabled }: { departments: OrganizationDepartment[]; onCancel: () => void; user: ManagedUser; onSaved: (user: ManagedUser) => void; onDirty: (value: boolean) => void; onSaving: (value: boolean) => void; disabled: boolean }) {
  const [name, setName] = useState(user.display_name);
  const [membership, setMembership] = useState<DepartmentMembership>({ primary_department_id: user.primary_department_id || null, additional_department_ids: user.additional_department_ids || [] });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const dirty = name !== user.display_name || membership.primary_department_id !== (user.primary_department_id || null) || [...membership.additional_department_ids].sort().join(",") !== [...(user.additional_department_ids || [])].sort().join(",");
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  return <form className="admin-profile-form org-member-editor" onSubmit={async (event) => {
    event.preventDefault();
    if (busy.current || disabled || !dirty) return;
    if (!name.trim()) { setError("姓名不能为空。"); return; }
    busy.current = true; setSaving(true); onSaving(true); setError("");
    try {
      const updated = await updateUserProfile(user.id, { display_name: name.trim(), membership });
      setName(updated.display_name); onSaved(updated);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "资料保存失败，请重试。"); }
    finally { busy.current = false; setSaving(false); onSaving(false); }
  }} aria-label="编辑基本资料"><h3 className="admin-profile-form-title">编辑资料与部门</h3><div className="admin-form-grid"><label>姓名<input required maxLength={100} disabled={disabled} value={name} onChange={(event) => setName(event.target.value)} /></label></div><MembershipFields departments={departments} value={membership} onChange={setMembership} disabled={disabled} />
    <p className="admin-profile-form-note">仅更新姓名与部门，账号、权限及历史记录保持不变。</p>
    {error && <p className="login-error" role="alert">{error}</p>}
    <div className="admin-form-actions"><span className="admin-dirty">{dirty ? "有未保存修改" : ""}</span><button className="secondary-button" type="button" disabled={disabled} onClick={onCancel}>取消</button>{dirty && <button className="primary-button" type="submit" disabled={disabled}>{saving ? "正在保存…" : "保存资料"}</button>}</div>
  </form>;
}

type AccessRuntime = Pick<SettingsDialogProps, "moduleStatuses" | "moduleRegistryState" | "workbenchStatuses" | "workbenchRegistryState">;

function AccountAccessEditor({ id, runtime, dirty, isSystemAdmin, aiEnabled, onAiChange, scopeLevels, onAdminChange, onScopeLevelChange, disabledAdmin = false, children }: {
  id: string; runtime: AccessRuntime; dirty: boolean; isSystemAdmin: boolean; aiEnabled: boolean; onAiChange: (value: boolean) => void; scopeLevels: Partial<Record<AccessScope, AccessLevel>>;
  onAdminChange: (value: boolean) => void; onScopeLevelChange: (scopeId: AccessScope, level: AccessLevel | null) => void; disabledAdmin?: boolean; children?: ReactNode;
}) {
  const summary = (scopes: AccessScope[], additional = 0) => (isSystemAdmin ? "系统管理员" : `已授权 ${scopes.filter(scope => scopeLevels[scope]).length + additional} 个范围`) + (dirty ? " · 未保存" : "");
  const showKnowledge = runtime.moduleRegistryState === "ready" && runtime.moduleStatuses.some(item => item.id === "knowledge" && item.mode === "active");
  const scopeRow = (scope: typeof ACCESS_SCOPES[number]) => {
    const registry = runtime.moduleRegistryState !== "ready" ? runtime.moduleRegistryState : scope.id === "knowledge" ? "ready" : runtime.workbenchRegistryState;
    const parentMode = runtime.moduleStatuses.find(module => module.id === (scope.id === "knowledge" ? "knowledge" : "workbench"))?.mode ?? "off";
    const mode = scope.id === "knowledge" || parentMode !== "active" ? parentMode : runtime.workbenchStatuses.find(workbench => workbench.id === scope.id)?.mode ?? "off";
    const enabled = registry === "ready" && mode === "active";
    const status = registry === "error" ? "状态不可用" : registry === "loading" ? "读取中" : mode === "active" ? "已启用" : mode === "prototype" ? "原型" : "未启用";
    return <div className="scope-access-row" key={scope.id} data-inactive={!enabled}><div className="scope-access-name"><strong>{scope.name}</strong><small data-enabled={enabled}>{status}</small></div>{!isSystemAdmin && <div role="group" aria-label={`${scope.name}业务权限`}>{[{ id: null, label: "未授权" }, ...ACCESS_LEVELS].map(level => { const selected = (scopeLevels[scope.id] || null) === level.id; return <button key={level.id ?? "none"} type="button" disabled={!enabled} aria-pressed={selected} data-selected={selected} onClick={() => onScopeLevelChange(scope.id, level.id)}>{level.label}</button>; })}</div>}</div>;
  };
  const aiRow = (scope:'chat'|keyof typeof aiScopes, children?: ReactNode) => {
    const label = scope === 'chat' ? '聊天' : aiScopes[scope];
    const service = scope === 'crm' || scope === 'mes';
    const checked = isSystemAdmin || (scope === 'chat' ? aiEnabled : !!scopeLevels[scope]);
    const active = (id:ModuleId) => runtime.moduleRegistryState === 'ready' && runtime.moduleStatuses.some(m => m.id === id && m.mode === 'active');
    const running = (scope === 'tasks' || active('chat')) && active(service ? 'mcp' : scope);
    const parent = service ? 'mcp' : scope === 'skills' || scope === 'mcp' ? 'plugins' : null;
    const status = runtime.moduleRegistryState !== 'ready' ? '模块状态待确认' : !running ? '模块未启用' : scope !== 'chat' && !aiEnabled && !isSystemAdmin ? '需先授权聊天' : parent && !scopeLevels[parent] && !isSystemAdmin ? '随上级停用' : '';
    const inheritedOff = !isSystemAdmin && ((parent && !scopeLevels[parent]) || (service && !scopeLevels.plugins));
    const control = <Switch aria-label={label+'使用权'} aria-checked={checked} disabled={disabledAdmin||isSystemAdmin||!!inheritedOff||(!running&&!checked)}
      onClick={()=>scope==='chat'?onAiChange(!checked):onScopeLevelChange(scope,checked?null:2)}/>;
    const note = status && <small>{status}</small>;
    return children ? <PluginBranch label={label} row={trigger => <div className="permission-toggle-row"><span>{trigger}{note}</span>{control}</div>}>{children}</PluginBranch>
      : <label key={scope} className="permission-toggle-row"><span>{label}{note}</span>{control}</label>;
  };
  return <fieldset className="scope-access-editor" data-admin={isSystemAdmin}>
      <legend className="scope-access-help">访问权限</legend>
      <label className="system-admin-option" data-selected={isSystemAdmin}><input type="checkbox" checked={isSystemAdmin} disabled={disabledAdmin} onChange={event => onAdminChange(event.target.checked)} /><span><strong>系统管理</strong><small>{isSystemAdmin ? "拥有全部范围，无需逐项授权；业务仍按模块启用状态开放。" : "拥有全部范围，并可管理账号、模块配置与审计。"}</small></span></label>
      <SettingsGroup id={id + "-modules"} title="功能模块" description="工作、资料空间和插件需先授权聊天。" summary={summary(["tasks","library","plugins"], Number(aiEnabled) + Number(showKnowledge && !!scopeLevels.knowledge))}>
        <div className="scope-access-list">{aiRow('chat')}{aiRow('tasks')}{aiRow('library')}{aiRow('plugins', <>
          {aiRow('skills')}{aiRow('mcp', mcpScopes.map(scope => aiRow(scope)))}
        </>)}
          {showKnowledge && scopeRow({id:"knowledge",name:"知识库"})}
        </div>
      </SettingsGroup>
      <SettingsGroup id={id + "-workbenches"} title="职能工作台" description="各工作台独立授权，未运行时保留原有配置。" summary={summary(ACCESS_SCOPES.filter(scope => scope.id !== "knowledge").map(scope => scope.id))}>
        <div className="scope-access-list" aria-disabled={isSystemAdmin}>{ACCESS_SCOPES.filter(scope => scope.id !== "knowledge").map(scopeRow)}</div>
      </SettingsGroup>
      {(runtime.moduleRegistryState !== "ready" || runtime.workbenchRegistryState !== "ready") && <p role="status">模块状态{runtime.moduleRegistryState === "error" || runtime.workbenchRegistryState === "error" ? "读取失败" : "读取中"}，对应范围暂不可修改；已有授权保持不变。</p>}
      {children}
    </fieldset>;
}

function AccessPolicyHelp() {
  return <button className="access-policy-help" type="button" aria-label="查看权限说明"><Info size={13} /><span role="tooltip"><strong>查看</strong><small>{ACCESS_LEVELS[0].summary}</small><strong>编辑</strong><small>{ACCESS_LEVELS[1].summary}</small><strong>管理</strong><small>{ACCESS_LEVELS[2].summary}</small><strong>系统</strong><small>拥有全部访问权限，可管理账号、系统配置和审计日志。</small></span></button>;
}

function FontSizeSetting({ value, onChange }: { value: UiFontSize; onChange: (size: UiFontSize) => void }) {
  const selected = UI_FONT_SIZES[value - 1];
  const sliderStyle = { "--ui-font-progress": `${(value - 1) * 25}%` } as CSSProperties;
  return <section className="ui-preferences"><h2>常规设置</h2><div className="ui-font-setting"><div><strong id="ui-font-size-title">界面字号</strong><p>调整导航、正文、表格和表单文字大小。</p></div><div className="ui-font-control"><div className="ui-font-current" aria-live="polite"><span>当前</span><strong>{selected.label}</strong></div><input className="ui-font-range" type="range" min="1" max="5" step="1" value={value} aria-labelledby="ui-font-size-title" aria-valuetext={selected.label} style={sliderStyle} onChange={(event) => onChange(Number(event.currentTarget.value) as UiFontSize)} /><div className="ui-font-ticks" role="group" aria-label="字号档位">{UI_FONT_SIZES.map((option) => <button key={option.id} type="button" aria-pressed={value === option.id} onClick={() => onChange(option.id)}>{option.label}</button>)}</div></div></div></section>;
}


function GeneralSettings({ serviceCopy, environment: serviceEnvironment, moduleStatuses, moduleRegistryState, workbenchStatuses, workbenchRegistryState, isAdmin, adminModuleSettings, onModeChange, onWorkbenchModeChange, canManageGrants, canManageResearchGrants, onGrantsChanged }: {
  serviceCopy: { label: string; detail: string };
  environment: RuntimeEnvironment | null;
  moduleStatuses: ModuleStatus[];
  moduleRegistryState: "loading" | "ready" | "error";
  workbenchStatuses: WorkbenchStatus[];
  workbenchRegistryState: "loading" | "ready" | "error";
  isAdmin: boolean;
  adminModuleSettings: AdminModuleSettings | null;
  canManageGrants: boolean;
  canManageResearchGrants: boolean;
  onGrantsChanged: () => void;
  onModeChange: (moduleId: ModuleId, mode: ModuleMode, reviews?: ActivationReview[], issueUrl?: string, pullRequestUrl?: string) => Promise<void>;
  onWorkbenchModeChange: (workbenchId: WorkbenchId, mode: ModuleMode, reviews?: ActivationReview[], issueUrl?: string, pullRequestUrl?: string) => Promise<void>;
}) {
  const [activationTarget, setActivationTarget] = useState<{ kind: "module"; id: ModuleId } | { kind: "workbench"; id: WorkbenchId } | null>(null);
  const [reviews, setReviews] = useState<ActivationReview[]>([]);
  const canRestore = !!activationTarget && !!(activationTarget.kind === "module" ? adminModuleSettings?.modules.find(item => item.id === activationTarget.id) : adminModuleSettings?.workbenches.find(item => item.id === activationTarget.id))?.can_reactivate;

  const environment = serviceEnvironment ?? adminModuleSettings?.environment ?? null;
  const pendingCount = adminModuleSettings ? [...adminModuleSettings.modules, ...adminModuleSettings.workbenches].filter((item) => item.current_mode !== item.pending_mode).length : 0;
  const visibleModules = MODULE_OPTIONS.filter((item) => isAdmin || (moduleRegistryState === "ready" && moduleStatuses.some((module) => module.id === item.id && module.mode === "active")));
  const visibleWorkbenches = WORKBENCH_OPTIONS.filter((item) => isAdmin || (workbenchRegistryState === "ready" && visibleModules.some((module) => module.id === "workbench") && workbenchStatuses.some((workbench) => workbench.id === item.id && workbench.mode === "active")));
  const enabledCount = moduleStatuses.filter((module) => isAdmin ? module.mode !== "off" : module.mode === "active").length;
  const modeLabel = (mode: ModuleMode) => mode === "active" ? "启用" : mode === "prototype" ? "原型" : "关闭";
  const clearGate = () => { setActivationTarget(null); setReviews([]); };
  const [changingMode, setChangingMode] = useState(false);
  const modeBusy = useRef(false);
  const chooseMode = (kind: "module" | "workbench", id: ModuleId | WorkbenchId, mode: ModuleMode) => {
    if (modeBusy.current) return;
    if (environment === "production" && mode === "active") { setActivationTarget(kind === "module" ? { kind, id: id as ModuleId } : { kind, id: id as WorkbenchId }); setReviews([]); return; }
    modeBusy.current = true; setChangingMode(true);
    const update = kind === "module" ? onModeChange(id as ModuleId, mode) : onWorkbenchModeChange(id as WorkbenchId, mode);
    void update.catch(() => undefined).finally(() => { modeBusy.current = false; setChangingMode(false); });
  };
  const confirmActivation = () => {
    if (!activationTarget || modeBusy.current || (!canRestore && reviews.length !== 4)) return;
    modeBusy.current = true; setChangingMode(true);
    const update = activationTarget.kind === "module"
      ? onModeChange(activationTarget.id, "active", canRestore ? [] : reviews)
      : onWorkbenchModeChange(activationTarget.id, "active", canRestore ? [] : reviews);
    void update.then(clearGate).catch(() => undefined).finally(() => { modeBusy.current = false; setChangingMode(false); });
  };
  const pendingPlugins = adminModuleSettings?.modules.find(module => module.id === "plugins")?.pending_mode;
  const list = visibleModules.filter(item => isAdmin
    ? adminModuleSettings?.modules.some(module => module.id === item.id && module.can_change)
    : item.id !== "workbench");
  const child = (item: typeof MODULE_OPTIONS[number]) => item.id === "skills" || item.id === "mcp";
  function moduleRow(item: typeof MODULE_OPTIONS[number], children?: ReactNode) {
    const managed = adminModuleSettings?.modules.find(module => module.id === item.id);
    const current = managed?.current_mode ?? "active", pending = managed?.pending_mode ?? current;
    const changed = current !== pending;
    const Icon = item.icon;
    const row = (name: ReactNode) => <div className="module-setting-row" key={item.id}>
      <span className="module-setting-row__icon"><Icon size={16}/></span>
      <div><strong>{name}</strong><p>{item.description}{changed && ` · 当前${modeLabel(current)}`}</p></div>
      {isAdmin ? <div className="settings-mode-control"><span>{child(item) && pendingPlugins === "off" ? "随插件停用" : (changed ? "待重启 · " : "") + modeLabel(pending)}</span>
        <Switch aria-label={item.label+"启用"} aria-checked={pending !== "off"} disabled={changingMode || !managed?.can_change || (child(item) && pendingPlugins !== "active")}
          onClick={() => chooseMode("module", item.id, pending === "off" ? "active" : "off")}/></div>
        : <span className="module-mode-label" data-mode="active">已启用</span>}
    </div>;
    return children ? <PluginBranch key={item.id} label={item.label} row={row}>{children}</PluginBranch> : row(item.label);
  }
  const hasParent = list.some(item => item.id === "plugins");
  const submodules = list.filter(child);
  const moduleRows = list.filter(item => !hasParent || !child(item)).map(item =>
    moduleRow(item, item.id === "plugins" && submodules.length > 0 ? submodules.map(sub => moduleRow(sub)) : undefined));
  return <section className="admin-settings-section settings-general"><h2>常规设置</h2>{pendingCount > 0 && <p className="settings-availability-note" role="status">{pendingCount} 项设置待重启生效</p>}{isAdmin && <><h3 className="settings-section-label" id="module-panel-title">模块与工作台</h3><section className="settings-module-panel" aria-labelledby="module-panel-title"><SettingsGroup id="module-settings" title="功能模块" description="状态只影响当前服务器；关闭时入口和业务接口同时停用。" summary={moduleRegistryState === "ready" ? `${enabledCount} 个运行中` : moduleRegistryState === "loading" ? "读取中" : "状态不可用"}><div className="module-settings__list">{moduleRows}</div></SettingsGroup><SettingsGroup id="workbench-settings" title="职能工作台" description="每个工作台独立启用、停用和回退。" summary={workbenchRegistryState === "ready" ? `${visibleWorkbenches.length} 个工作台` : workbenchRegistryState === "loading" ? "读取中" : "状态不可用"}><div className="module-settings__list">{visibleWorkbenches.map((item) => { const managed = adminModuleSettings?.workbenches.find((workbench) => workbench.id === item.id); const currentMode = managed?.current_mode ?? workbenchStatuses.find((workbench) => workbench.id === item.id)?.mode ?? "off"; const pendingMode = managed?.pending_mode ?? currentMode; const hasPending = currentMode !== pendingMode; return <div className="module-setting-row" key={item.id}><span className="module-setting-row__icon"><PanelsTopLeft size={16} /></span><div><strong>{item.label}</strong><p>{item.description}{hasPending ? ` · 当前${modeLabel(currentMode)}` : ""}</p></div>{isAdmin && adminModuleSettings ? <div className="settings-mode-control"><span>{hasPending ? `待重启 · ${modeLabel(pendingMode)}` : modeLabel(pendingMode)}</span><Switch type="button" role="switch" className="settings-mode-switch" aria-label={`${item.label}启用`} aria-checked={pendingMode !== "off"} disabled={changingMode || !managed?.can_change} onClick={() => chooseMode("workbench", item.id, pendingMode === "off" ? (item.id === "procurement" || currentMode === "active" ? "active" : "prototype") : "off")}><span /></Switch>{item.id === "sales" && pendingMode === "prototype" && managed?.can_change && <button type="button" className="secondary-button settings-mode-activate" disabled={changingMode} onClick={() => chooseMode("workbench", item.id, "active")}>正式启用</button>}</div> : <span className="module-mode-label" data-mode={currentMode}>{modeLabel(currentMode)}</span>}{((item.id === "procurement" && canManageGrants) || (item.id === "research" && canManageResearchGrants)) && <ActivationGrantsEntry scope={item.id as "procurement" | "research"} isAdmin={isAdmin} onGrantsChanged={onGrantsChanged}/>}</div>; })}</div></SettingsGroup></section></>}{!isAdmin && <section className="module-settings" aria-labelledby="available-settings-title"><div className="module-settings__heading"><strong id="available-settings-title">可用功能</strong></div><div className="module-settings__list">{moduleRows}{visibleWorkbenches.map((item) => <div className="module-setting-row" key={item.id}><span className="module-setting-row__icon"><PanelsTopLeft size={16} /></span><div><strong>{item.label}</strong><p>{item.description}</p></div><span className="module-mode-label" data-mode="active">已启用</span>{((item.id === "procurement" && canManageGrants) || (item.id === "research" && canManageResearchGrants)) && <ActivationGrantsEntry scope={item.id as "procurement" | "research"} isAdmin={isAdmin} onGrantsChanged={onGrantsChanged}/>}</div>)}</div>{(moduleRegistryState !== "ready" || workbenchRegistryState !== "ready") ? <p className="settings-availability-note" role="status">{moduleRegistryState === "error" || workbenchRegistryState === "error" ? "可用功能暂时无法读取，请刷新重试。" : "正在读取可用功能…"}</p> : visibleModules.every((item) => item.id === "workbench") && visibleWorkbenches.length === 0 && <p className="settings-availability-note">暂无可用功能。</p>}</section>}{activationTarget && <div className="production-review-gate"><strong>{canRestore ? "确认恢复启用？" : "启用前，请确认以下事项"}</strong><p>{canRestore ? "沿用已有确认记录。未重启的关闭操作会被撤销，已关闭的模块将在重启后恢复。" : "请按实际情况勾选，系统自动记录确认人和时间，无需填写技术地址。"}</p>{!canRestore && <div>{([ ["business", "业务负责人已确认可以使用"], ["security", "已确认数据和人员访问范围合适"], ["code", "开发或维护人员已完成检查"], ["rollback", "已确认出现问题时可以恢复"] ] as const).map(([id, label]) => <label key={id}><input type="checkbox" checked={reviews.includes(id)} onChange={() => setReviews(toggleId(reviews, id) as ActivationReview[])} />{label}</label>)}</div>}<div className="admin-form-actions"><button className="secondary-button" type="button" onClick={clearGate}>取消</button><button className="primary-button" type="button" disabled={changingMode || (!canRestore && reviews.length !== 4)} onClick={confirmActivation}>{changingMode ? "正在保存…" : canRestore ? "确认恢复" : "确认启用"}</button></div></div>}<h3 id="settings-security-title" className="settings-section-label">运行与安全</h3><section className="settings-security" aria-labelledby="settings-security-title"><div className="settings-security-row"><span className="settings-security-icon"><Server size={19} /></span><div><strong>本地服务</strong><p>{serviceCopy.label === "已连接" ? "工作台与本地服务连接正常" : serviceCopy.label === "连接中" ? "正在检查工作台服务连接" : "服务尚未连接，请启动服务后刷新"}</p></div><span className={`setting-connection setting-connection--${serviceCopy.label === "已连接" ? "online" : serviceCopy.label === "连接中" ? "checking" : "offline"}`}><i />{serviceCopy.label}</span></div><div className="settings-security-row"><span className="settings-security-icon"><ShieldCheck size={19} /></span><div><strong>访问保护</strong><p>按账号权限限制查看和操作</p></div><span className="setting-enabled"><Check size={14} />已启用</span></div></section></section>;
}

function toggleId<T extends string>(ids: T[], id: T): T[] { return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]; }
function setScopeLevel(levels: Partial<Record<AccessScope, AccessLevel>>, scopeId: AccessScope, level: AccessLevel | null) { const updated = { ...levels }; if (level === null) delete updated[scopeId]; else updated[scopeId] = level; return updated; }
function formatDate(value: string) { return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)); }

function ActivationGrantsEntry({scope,isAdmin,onGrantsChanged}: {scope:"procurement"|"research";isAdmin:boolean;onGrantsChanged:()=>void}) {
  const [grantsLoaded, setGrantsLoaded] = useState(false);
  const [grantsOpen, setGrantsOpen] = useState(false);
  const [grantsInstant, setGrantsInstant] = useState(false);
  const { contentRef: grantsContent, height: grantsHeight } = useMeasuredContent(grantsLoaded);
  return <div className="settings-grants" data-open={grantsOpen} data-instant={grantsInstant}><button id={`settings-${scope}-grants-entry`} type="button" className="settings-grants-entry" aria-expanded={grantsOpen} aria-controls={`settings-${scope}-grants-content`} onClick={(event) => { setGrantsInstant(event.detail === 0); setGrantsLoaded(true); setGrantsOpen((open) => !open); }}><ShieldCheck size={15} /><span>{scope === "research" ? "成本启用授权" : "价格启用授权"}</span><ChevronRight className="settings-grants-chevron" size={14} /></button><div id={`settings-${scope}-grants-content`} className="settings-grants-collapse" style={{ height: grantsOpen ? grantsHeight : 0 }} aria-hidden={!grantsOpen} inert={!grantsOpen}><div ref={grantsContent} className="settings-activation">{grantsLoaded && <ProcurementActivationGrants admin={isAdmin} scope={scope} onChanged={onGrantsChanged} />}</div></div></div>;
}

function ResearchGrantStatus({user}: {user:ManagedUser}) {
  const [grant,setGrant] = useState<{granted:boolean;manager:boolean} | null>(null);
  const [state,setState] = useState("loading");
  useEffect(() => { let active=true; const refresh=()=>{setState("loading");void fetchActivationGrants("research").then(data=>{if(active){setGrant(data.users.find(item=>item.id===user.id)??null);setState("ready");}}).catch(()=>{if(active)setState("error");});}; refresh();window.addEventListener("activation-grants-changed",refresh);return()=>{active=false;window.removeEventListener("activation-grants-changed",refresh);}; },[user]);
  const manager=user.is_system_admin || (user.scope_levels.research??0)>=4;
  const eligible=user.is_active && (user.is_system_admin || (user.scope_levels.research??0)>=3);
  return <p>研发成本启用：{!eligible ? "不可用（账号或编辑权限不足）" : manager ? "管理权限已包含启用权" : state === "loading" ? "正在读取授权…" : state === "error" ? "授权状态暂时无法读取" : grant?.granted ? "独立授权" : "未授权"}{grant?.manager && " · 启用授权管理人员"}。独立授权在设置的研发工作台中调整。</p>;
}
