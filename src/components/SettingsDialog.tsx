import {useStaticJson} from '../useStaticJson';
import { BrandIcon } from "./ModelBrand";
import { BrandMark } from "./BrandMark";
import { AccessRoleHelp, ROLE_MATRICES } from "./AccessRoleHelp";
import { UserAvatar } from "./UserAvatar";
import {aiScopes,mcpScopes,moduleAccess} from '../moduleAccess';
import {AccessConfirmDialog,type AccessNoticeText} from './AccessConfirmDialog';
import {accessItems,accessMarks} from './AccessList';
import {PersonalizationSettingsPanel} from '../personalization/Personalization';
import {AIConfigSettings} from './AIConfigSettings';
import type {ChangelogAuthor,ChangelogEntry} from './Changelog';
import { sectionNavigation, workbenchSettings, workbenchLabels } from "../workbenchRegistry";
import {EmptyState, PageState, WorkbenchLoading} from "./WorkbenchLayout";
import { positionWorkbenchDisplayMenu, WorkbenchOptionMenu } from "./WorkbenchMenus";
import { Switch } from "./Switch";
import { toast } from "./Toaster";
import { SegmentedControl } from "./SegmentedControl";
import { DirectoryBar, JobTitle, MemberPreview, PeopleDirectory, WecomBadge, WecomBinding, type PersonRow } from "./DirectoryControls";
import { DiscardChangesDialog, SettingsGroup, useFadingScrollbars, useExitTransition, useMeasuredContent, useUnloadGuard } from "./Interaction";
import { useSheetMode } from "./sheet";
import { ArrowLeft, Puzzle, Archive, Check, ChevronRight, ChevronLeft, Columns3, CircleUserRound, ClipboardList, Info, KeyRound, PanelsTopLeft, PenLine, Plus, ShieldCheck, Server, TriangleAlert, X,  } from "lucide-react";
import { Fragment, type CSSProperties, type ReactNode, useId, useEffect, useMemo, useRef, useState } from "react";
import {
  createAIConfigReader,
  createUser,
  fetchAdminModuleSettings,
  fetchPersonalProfile,
  fetchAuditEvents,
  fetchUsers,
  fetchDepartments,
  fetchDirectory,
  syncDirectory,
  bindWecomMember,
  openWecomAccount,
  fetchJson,
  workspaceHeaders,
  deleteDepartment,
  updateAdminModuleSetting,
  updateAdminWorkbenchSetting,
  updateUser,
  updateUserProfile,
  sendAccessNotice,
  testAccessNotice,
  reviseAccessNotice,
  type ServiceConnection,
} from "../api";
import type {
  AccessLevel,
  AccessScope,
  AdminModuleSettings,
  AuditEvent,
  CurrentUser,
  ManagedUser,
  DirectoryStatus,
  ModuleMode,
  ModuleStatus,
  RuntimeEnvironment,
  ModuleId,
  WorkbenchId,
  WorkbenchStatus,
} from "../types";
import surfaceStyles from "./WorkbenchSurface.module.css";
import { DepartmentEditor, MembershipFields, OrganizationDirectory, departmentPath } from './OrganizationControls';
import type { DirectoryMember, OrganizationDepartment, DepartmentMembership } from '../types';
import {ConversationManagement,type ConversationManagementProps} from '../chat/ConversationManagement';

type SettingsTab = "general" | "ai-config" | "personalization" | "accounts" | "audit" | "about" | "conversations";
export type UiFontSize = 1 | 2 | 3 | 4 | 5;

function PluginBranch({label, row, children, open: controlled, onOpen}: {label: string; row: (trigger: ReactNode) => ReactNode; children: ReactNode; open?: boolean; onOpen?: (open: boolean) => void}) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own, setOpen = onOpen ?? setOwn;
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

// 顺序与左侧导航一致：新聊天、插件（技能、连接器）、资料库（文件和成果、知识）、工作台、任务面板。
// 资料库本身不是模块，只是把 library 和 knowledge 两个模块收在一个可展开的分组里。
// 自动化页面目前在前端固定关闭（见 moduleAccess），这里不提供无效开关。
const navigationItem=(id:typeof sectionNavigation[number]['id'])=>sectionNavigation.find(item=>item.id===id)!;
const MODULE_OPTIONS = [
  navigationItem('chat'),
  {id:'plugins',label:'插件',description:'统一控制技能和连接器，关闭时保留子项设置。',icon:Puzzle},
  {id:'skills',label:'技能',description:'技能管理和工作调用',icon:ClipboardList},
  {id:'mcp',label:'连接器',description:'MCP、CLI 外部服务连接与只读调用',icon:Server},
  {id:'library',label:'文件和成果',description:'资料库的文件和成果页签：上传、搜索、预览及下载',icon:Archive},
  {...navigationItem('knowledge'),label:'知识',description:'资料库的知识页签：按级别查看和上传资料'},
  navigationItem('workbench'),
  navigationItem('tasks'),
] as const;
const WORKBENCH_OPTIONS = workbenchSettings;
type SettingId = ModuleId | WorkbenchId;
function isWorkbench(id: SettingId): id is WorkbenchId { return id in workbenchLabels; }

const AIRESULTS_ROLE_LABELS: Record<AccessLevel, string> = { 2: "提报", 3: "评审", 4: "管理" };
const ACCESS_LEVELS: { id: AccessLevel; label: string; summary: string }[] = [
  { id: 2, label: "查看", summary: "查看授权范围内的数据，不可修改。" },
  { id: 3, label: "编辑", summary: "包含查看权限，可新增和修改数据。" },
  { id: 4, label: "管理", summary: "包含编辑权限，可执行授权范围内的管理操作。" },
];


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
  const aiConfigReader = useMemo(createAIConfigReader, [currentUser.id, isAdmin]);
  useEffect(() => () => aiConfigReader.clear(), [aiConfigReader]);
  const preloadAIConfig = () => {void aiConfigReader.read().catch(() => {});};
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  // 手机上按 Tone MobileNavStack：先看分类列表，点进详情横向推入，左上返回。从入口直达某一页时直接进详情。
  const phone = useSheetMode();
  const [stage, setStage] = useState<"list" | "detail">(initialTab === "general" ? "list" : "detail");
  const [loadState, setLoadState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [adminModuleSettings, setAdminModuleSettings] = useState<AdminModuleSettings | null>(null);
  const [newUserOpen, setNewUserOpen] = useState(false);
  const emptyUser = () => ({ username: '', display_name: '', primary_department_id: null as string | null, additional_department_ids: [] as string[], password: '123456', is_system_admin: false, ai_enabled: false, disabled_workbenches: [] as WorkbenchId[], scope_levels: {} as Partial<Record<AccessScope, AccessLevel>> });
  const [newUser, setNewUser] = useState(emptyUser);
  const [departments, setDepartments] = useState<OrganizationDepartment[]>([]);
  const [directory, setDirectory] = useState<DirectoryStatus | null>(null);
  const [userFilter, setUserFilter] = useState<UserFilter>("使用中");
  const [departmentToDelete, setDepartmentToDelete] = useState<string | null>(null);
  const [departmentError, setDepartmentError] = useState("");
  const [departmentEdit, setDepartmentEdit] = useState<{ id: string | null; parent: string | null } | null>(null);
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const [profileDirty, setProfileDirty] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileRevision, setProfileRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const aiLeaveGuard = useRef<(() => Promise<boolean>) | null>(null);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const [userAdminDraft, setUserAdminDraft] = useState(false);
  const [userAiDraft, setUserAiDraft] = useState(false);
  const [paused, setPaused] = useState<WorkbenchId[]>([]);
  const [userScopeDraft, setUserScopeDraft] = useState<Partial<Record<AccessScope, AccessLevel>>>({});
  const [confirmingAccess, setConfirmingAccess] = useState<ReturnType<typeof accessPreviewOf> | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    setLoadState("loading");
    const loadUsers = fetchUsers().then(loadedUsers => {
      setUsers(loadedUsers);
      setSelectedUserId(loadedUsers[0]?.id ?? "");
    });
    Promise.all([loadUsers, fetchAuditEvents(), fetchAdminModuleSettings(), fetchDepartments(), fetchDirectory()])
      .then(([, loadedEvents, loadedModuleSettings, loadedDepartments, loadedDirectory]) => {
        setDepartments(loadedDepartments);
        setDirectory(loadedDirectory);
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
  const selectedScopeLevels = JSON.stringify(selectedUser?.scope_levels ?? {});
  const selectedPaused = JSON.stringify(selectedUser?.disabled_workbenches ?? []);

  useEffect(() => {
    setUserAdminDraft(selectedUser?.is_system_admin ?? false);
    setUserAiDraft(selectedUser?.ai_enabled ?? false);
    setPaused(JSON.parse(selectedPaused));
    setUserScopeDraft(JSON.parse(selectedScopeLevels) as Partial<Record<AccessScope, AccessLevel>>);
  }, [selectedUserId, selectedUser?.is_system_admin, selectedUser?.ai_enabled, selectedScopeLevels, selectedPaused]);

  const accessRuntime = { moduleStatuses, moduleRegistryState, workbenchRegistryState, workbenchStatuses: adminModuleSettings?.workbenches.map(w=>({id:w.id,mode:w.current_mode})) ?? workbenchStatuses };

  const serviceCopy = serviceConnection.state === "online"
    ? { label: "已连接", detail: `API ${serviceConnection.health.api_version} · 运行状态正常` }
    : serviceConnection.state === "checking"
      ? { label: "连接中", detail: "正在检查本地 API 与数据库。" }
      : { label: "未连接", detail: "请启动本地 API 后刷新页面。" };
  const runtimeEnvironment = adminModuleSettings?.environment ?? (serviceConnection.state === "online" ? serviceConnection.health.environment : null);

  const showNotice = (message: string) => {
    toast(message, { tone: /失败|有误/.test(message) ? "error" : "success" });
  };

  const managed = Boolean(directory?.managed);
  const wecomChanged = async (updated: ManagedUser, message: string) => { setUsers(current => current.map(user => user.id === updated.id ? updated : user)); if (updated.id === currentUser.id) onUserChanged(updated); showNotice(message); try { await refreshOrganization(); } catch { showNotice(message + "，列表刷新失败，请重新打开设置"); } };
  const userFilters: readonly UserFilter[] = managed ? ["已开通", "未开通", "已停用"] : ["使用中", "已停用"];
  const activeFilter: UserFilter = userFilters.includes(userFilter) ? userFilter : userFilters[0];
  const inFilter = (user: ManagedUser, filter: UserFilter) => filter === "未开通" ? false : filter === "已停用" ? !user.is_active : user.is_active;
  const listedUsers = users.filter(user => inFilter(user, activeFilter));
  const unopened = (directory?.members ?? []).filter(member => !member.account_id);
  const filterCount = (filter: UserFilter) => filter === "未开通" ? unopened.length : users.filter(user => inFilter(user, filter)).length;
  const selectedMember = managed && activeFilter === "未开通" ? unopened.find(member => member.userid === selectedMemberId) ?? null : null;
  const UNBOUND_GROUP = "未绑定企业微信";
  // 整个通讯录只有一个顶级部门（公司）时，分组标题不重复写公司名。
  const roots = departments.filter(department => !department.parent_id);
  const shortPath = (path: string) => roots.length === 1 && path.startsWith(roots[0].name + " / ") ? path.slice(roots[0].name.length + 3) : path;
  const jobs = new Map((directory?.members ?? []).map(member => [member.userid, member.job_title]));
  const jobOf = (user: ManagedUser) => user.wecom_userid ? jobs.get(user.wecom_userid) : null;
  const memberRow = (member: DirectoryMember, labelled: boolean): PersonRow => ({ key: "m:" + member.userid, name: member.name, job: member.job_title, group: shortPath(member.department) || "未分配部门", search: member.userid, meta: labelled ? "未开通" : undefined });
  const userRow = (user: ManagedUser, labelled: boolean): PersonRow => {
    const granted = Object.values(user.scope_levels).filter(Boolean).length;
    return { key: user.id, name: user.display_name, job: jobOf(user), search: user.username,
      group: user.is_active && !user.wecom_userid ? UNBOUND_GROUP : shortPath(departmentPath(departments, user.primary_department_id || null)) || "未分配部门",
      tag: user.is_system_admin ? "管理员" : undefined,
      meta: !user.is_active ? (labelled ? "已停用" : user.left_directory ? "已离开通讯录" : "") : !user.is_system_admin && granted ? `${granted} 项授权` : "" };
  };
  const groupOrder = [UNBOUND_GROUP, ...departments.map(item => shortPath(departmentPath(departments, item.id))), "未分配部门"];
  const unboundFirst = (a: PersonRow, b: PersonRow) => Number(b.group === UNBOUND_GROUP) - Number(a.group === UNBOUND_GROUP);
  const personRows: PersonRow[] = !managed ? [] : activeFilter === "未开通" ? unopened.map(member => memberRow(member, false)) : listedUsers.map(user => userRow(user, false)).sort(unboundFirst);
  const searchRows: PersonRow[] = !managed ? [] : [...users.map(user => userRow(user, true)).sort(unboundFirst), ...unopened.map(member => memberRow(member, true))];
  const selectPerson = (key: string) => {
    if (key.startsWith("m:")) { requestLeave(() => { resetDrafts(); setUserFilter("未开通"); setSelectedMemberId(key.slice(2)); setDetailOpen(true); }); return; }
    const target = users.find(user => user.id === key);
    const filter: UserFilter = target && !target.is_active ? "已停用" : "已开通";
    if (key === selectedUserId && filter === activeFilter) { setDetailOpen(true); return; }
    requestLeave(() => { resetDrafts(); setUserFilter(filter); setSelectedMemberId(""); setSelectedUserId(key); setDetailOpen(true); });
  };
  const changeFilter = (filter: UserFilter) => requestLeave(() => { resetDrafts(); setUserFilter(filter); setSelectedMemberId(filter === "未开通" ? unopened[0]?.userid ?? "" : ""); setSelectedUserId(users.find(user => inFilter(user, filter))?.id ?? ""); setDetailOpen(false); });
  const filterBar = <div className="directory-filter"><SegmentedControl label="账号筛选" value={activeFilter} options={userFilters} disabled={saving} renderOption={option => <>{option} <span className="directory-num">{filterCount(option)}</span></>} onChange={changeFilter} /></div>;
  const scopesChanged = selectedUser && [...Object.keys(userScopeDraft),...Object.keys(selectedUser.scope_levels)].some(id => userScopeDraft[id as AccessScope] !== selectedUser.scope_levels[id as AccessScope]);
  const pausesChanged = selectedPaused !== JSON.stringify(paused);
  const accessDirty = Boolean(selectedUser) && (userAdminDraft !== selectedUser!.is_system_admin
    || userAiDraft !== Boolean(selectedUser!.ai_enabled)
    || pausesChanged || !!scopesChanged);
  const newUserDirty = newUserOpen && Boolean(newUser.username || newUser.display_name || newUser.primary_department_id || newUser.additional_department_ids.length || newUser.password !== '123456' || newUser.is_system_admin || newUser.ai_enabled || Object.keys(newUser.scope_levels).length);
  const dirty = profileDirty || accessDirty || newUserDirty;
  const closeProfile = () => { setProfileOpen(false); setProfileDirty(false); setProfileRevision(value => value + 1); };
  const resetDrafts = () => {
    setUserAdminDraft(selectedUser?.is_system_admin ?? false);
    setUserAiDraft(selectedUser?.ai_enabled ?? false);
    setPaused(selectedUser?.disabled_workbenches ?? []);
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
    const [loadedDepartments, loadedUsers, loadedDirectory] = await Promise.all([fetchDepartments(), fetchUsers(), fetchDirectory()]);
    setDepartments(loadedDepartments); setUsers(loadedUsers); setDirectory(loadedDirectory);
    const me = loadedUsers.find(u => u.id === currentUser.id); if (me) onUserChanged(me);
  };

  const submitUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true; setSaving(true);
    try {
      const created = await createUser(newUser);
      setUsers((current) => [...current, created]);
      setNewUser(emptyUser());
      setNewUserOpen(false);
      setSelectedUserId(created.id);
      showNotice("账号已创建");
    } catch {
      showNotice("账号信息有误或账号名已存在");
    } finally { busy.current = false; setSaving(false); }
  };

  // 保存授权前先弹「确认权限」：按「我的账号」的列表预览改动，可选发企业微信通知。
  const accessPreview = () => accessPreviewOf(selectedUser, { moduleStatuses, workbenchStatuses, adminModuleSettings, draft: { is_system_admin: userAdminDraft, ai_enabled: userAiDraft, scope_levels: userScopeDraft, disabled_workbenches: paused } });
  const saveUserAccess = async (notice: AccessNoticeText | null) => {
    if (!selectedUser || busy.current || !accessDirty) return false;
    busy.current = true; setSaving(true);
    try {
      const roleChanged = userAdminDraft !== selectedUser.is_system_admin;
      const updated = await updateUser(selectedUser.id, {
        is_system_admin: roleChanged ? userAdminDraft : undefined,
        ai_enabled: roleChanged || userAiDraft !== selectedUser.ai_enabled ? userAiDraft : undefined,
        scope_levels: roleChanged || scopesChanged ? userScopeDraft : undefined,
        disabled_workbenches: pausesChanged ? paused : undefined,
      });
      setUsers((current) => current.map((user) => user.id === updated.id ? updated : user));
      if (updated.id === currentUser.id) onUserChanged(updated);
      if (!notice) { showNotice("账号授权已保存"); return true; }
      try { await sendAccessNotice(updated.id, notice); showNotice("账号授权已保存，已发送企业微信通知"); }
      catch (error) { toast("账号授权已保存，通知没有发出：" + (error instanceof Error ? error.message : "请稍后重试"), { tone: "error" }); }
      return true;
    } catch {
      showNotice("账号授权更新失败");
      return false;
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

  const saveMode = async (id: SettingId, mode: ModuleMode, confirmed = false) => {
    if (isWorkbench(id)) {
      const updated = await updateAdminWorkbenchSetting(id, mode, confirmed);
      setAdminModuleSettings(current => current && { ...current, workbenches: current.workbenches.map(item => item.id === id ? updated : item) });
    } else {
      const updated = await updateAdminModuleSetting(id, mode, confirmed);
      setAdminModuleSettings(current => current && { ...current, modules: current.modules.map(item => item.id === id ? updated : item) });
    }
  };

  const personalizationNotice = !currentUser.ai_enabled ? "当前账号尚未获得聊天使用权。"
    : moduleRegistryState === "error" ? "暂时无法读取聊天模块状态。"
    : moduleStatuses.some(m => m.id === "chat" && m.mode !== "off") ? "" : "聊天模块未启用，启用后可设置个人指令和记忆。";
  // 分类分三组：通用、管理（仅管理员）、关于。每类前面一个灰色细线图标；右侧状态只在手机列表显示，且只用页面已经拿到的数据，不为它多发请求。
  type NavItem = { id: SettingsTab; label: string; icon: typeof CircleUserRound; status?: string };
  const fontLabel = UI_FONT_SIZES[uiFontSize - 1]?.label;
  const navGroups: { label: string; items: NavItem[] }[] = [
    { label: "通用", items: [
      { id: "general", label: "常规设置", icon: PanelsTopLeft, status: fontLabel && `字号 ${fontLabel}` },
      { id: "personalization", label: "个性化", icon: PenLine },
      ...(conversationManagement ? [{ id: "conversations" as const, label: "会话管理", icon: Archive }] : []),
    ] },
    ...(isAdmin ? [{ label: "管理", items: [
      { id: "ai-config" as const, label: "AI 配置", icon: Server },
      { id: "accounts" as const, label: "用户管理", icon: CircleUserRound },
      { id: "audit" as const, label: "审计日志", icon: ClipboardList },
    ] }] : []),
    { label: "关于", items: [
      { id: "about", label: "关于系统", icon: Info, status: serviceConnection.state === "online" ? `v${serviceConnection.health.api_version}` : undefined },
    ] },
  ];
  const navItems = navGroups.flatMap(group => group.items);

  return (
    <dialog inert={exit.closing} ref={modal} className="settings-dialog settings-dialog--admin" data-closing={exit.closing || undefined} aria-labelledby="settings-title"
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!pendingLeave) requestLeave(exit.close); }}
      onMouseDown={event => { if (event.target !== event.currentTarget) return;
      event.preventDefault(); const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestLeave(exit.close); }}>
        <header>{phone && stage === "detail" && <button className="icon-button settings-back" type="button" aria-label="返回设置分类" disabled={saving} onClick={() => requestLeave(() => { resetDrafts(); setStage("list"); })}><ArrowLeft size={18} /></button>}<div><h1 id="settings-title">{phone && stage === "detail" ? navItems.find(item => item.id === tab)?.label ?? "系统设置" : "系统设置"}</h1></div><button className="icon-button" type="button" aria-label="关闭设置" disabled={saving} onClick={() => requestLeave(exit.close)}><X size={18} /></button></header>
        <div className="settings-dialog__body" ref={scrollBody} data-stage={phone ? stage : undefined}>
          <nav aria-label="设置分类">
            <button className="settings-account" type="button" disabled={saving} onClick={() => requestLeave(onOpenProfile)}>
              <UserAvatar user={currentUser} className="settings-account__avatar" />
              <span className="settings-account__text"><strong>{currentUser.display_name}</strong><span>{isAdmin ? "系统管理员" : currentUser.department ?? "个人资料"}</span></span>
              <ChevronRight className="settings-nav-chevron" size={16} aria-hidden="true" />
            </button>
            {navGroups.map(group => <div className="settings-nav-group" key={group.label} role="group" aria-label={group.label}>
              <p className="settings-nav-group__label" aria-hidden="true">{group.label}</p>
              {group.items.map(({ id, label, icon: Icon, status }) => <button className={tab === id ? "is-active" : ""} key={id} type="button" disabled={saving} onPointerEnter={id === 'ai-config' ? preloadAIConfig : undefined} onFocus={id === 'ai-config' ? preloadAIConfig : undefined} onClick={() => { if (id !== tab) requestLeave(() => { resetDrafts(); setTab(id); setStage("detail"); }); else setStage("detail"); }}><span><span className="settings-nav-icon" aria-hidden="true"><Icon size={15} /></span>{label}</span>{status && <span className="settings-nav-status" aria-hidden="true">{status}</span>}<ChevronRight className="settings-nav-chevron" size={16} aria-hidden="true" /></button>)}
            </div>)}
          </nav>
          <article className={tab === "ai-config" ? "settings-ai-content" : tab === "accounts" ? "settings-accounts-content" : tab === "audit" || tab === "about" || tab === "conversations" ? "settings-log-content" : undefined}>
            {departmentToDelete && <DiscardChangesDialog title="删除部门？" description={<>将删除“{departments.find(d => d.id === departmentToDelete)?.name}”。仅可删除没有人员或子部门的空部门。{departmentError && <span role="alert" className="login-error">{departmentError}</span>}</>} cancelLabel="取消" confirmLabel="删除部门" disabled={saving} onCancel={() => { if (!busy.current) { setDepartmentToDelete(null); setDepartmentError(""); } }} onDiscard={async () => { if (busy.current) return; busy.current = true; setSaving(true); setDepartmentError(""); try { await deleteDepartment(departmentToDelete); setDepartmentToDelete(null); showNotice("部门已删除"); try { await refreshOrganization(); } catch { showNotice("部门已删除，列表刷新失败，请重新打开设置"); } } catch (error) { setDepartmentError(error instanceof Error ? error.message : "删除失败，请重试"); } finally { busy.current = false; setSaving(false); } }} />}
            {confirmingAccess && selectedUser && <AccessConfirmDialog key={selectedUser.id} user={selectedUser} department={departmentPath(departments, selectedUser.primary_department_id || null)} items={confirmingAccess.items} marks={confirmingAccess.marks} selfBound={Boolean(users.find(user => user.id === currentUser.id)?.wecom_userid)} onTest={testAccessNotice} onRevise={reviseAccessNotice} onCancel={() => setConfirmingAccess(null)} onConfirm={saveUserAccess} />}
            {pendingLeave && <DiscardChangesDialog onCancel={() => setPendingLeave(null)} onDiscard={() => { const action = pendingLeave; setPendingLeave(null); action(); }} />}
            {tab === "general" && <><FontSizeSetting value={uiFontSize} onChange={onUiFontSizeChange} /><GeneralSettings serviceCopy={serviceCopy} environment={runtimeEnvironment} moduleStatuses={moduleStatuses} moduleRegistryState={moduleRegistryState} workbenchStatuses={workbenchStatuses} workbenchRegistryState={workbenchRegistryState} isAdmin={isAdmin} adminModuleSettings={adminModuleSettings} onModeChange={saveMode} onNotice={showNotice} /></>}
            {tab === 'personalization' && (moduleRegistryState === "loading" ? <WorkbenchLoading local title="正在读取个性化设置…"/> : !personalizationNotice ? <PersonalizationSettingsPanel key={currentUser.id} ownerId={currentUser.id} onBusy={value=>{busy.current=value;setSaving(value);}}/> : <EmptyState icon={PenLine} className="settings-state" title="个性化">{personalizationNotice}</EmptyState>)}
            {tab === 'ai-config' && isAdmin && <AIConfigSettings reader={aiConfigReader} key={currentUser.id} users={users} onBusy={value => {busy.current=value;setSaving(value);}} onGuardChange={guard => {aiLeaveGuard.current=guard;}}/>}
            {tab === 'conversations' && (conversationManagement?<ConversationManagement {...conversationManagement} ownerId={currentUser.id} onBusy={value=>{busy.current=value;setSaving(value);}}/>:<PageState>会话模块当前不可用。</PageState>)}
            {(tab === "accounts" || tab === "audit") && loadState === "loading" && <WorkbenchLoading local title="正在读取管理数据…" />}
            {(tab === "accounts" || tab === "audit") && loadState === "error" && <PageState error className="settings-state is-error">管理数据暂时无法读取，请稍后重试。</PageState>}
            {tab === "accounts" && loadState === "ready" && <section className="admin-settings-section">
              {directory?.configured && !newUserOpen ? <DirectoryBar status={directory} sync={syncDirectory} disabled={saving} onBusy={value => { busy.current = value; setSaving(value); }} onNotice={showNotice} onSynced={async () => { try { await refreshOrganization(); } catch { showNotice("通讯录已同步，列表刷新失败，请重新打开设置"); } }} /> : <><div className="admin-section-heading"><div><h2>用户管理</h2><p>{managed ? "人员和部门来自企业微信通讯录，在这里管理账号的访问与操作权限。" : "在一个入口管理账号资料、工作台访问与操作权限。"}</p></div><button className="secondary-button" type="button" disabled={saving} onClick={() => requestLeave(() => { resetDrafts(); setNewUserOpen(true); })}><Plus size={14} />{managed ? "新建本地账号" : "新建账号"}</button></div>
              {directory && !newUserOpen && <DirectoryBar status={directory} sync={syncDirectory} disabled={saving} onBusy={value => { busy.current = value; setSaving(value); }} onNotice={showNotice} onSynced={async () => { try { await refreshOrganization(); } catch { showNotice("通讯录已同步，列表刷新失败，请重新打开设置"); } }} />}</>}
              {newUserOpen && <form className="admin-create-form" onSubmit={submitUser}><fieldset className="admin-edit-fields" disabled={saving}><div className="admin-detail-heading"><h3>新建账号</h3><span className="admin-dirty">{newUserDirty ? "未保存" : "填写账号资料"}</span></div><div className="admin-form-grid"><label>姓名<input required maxLength={100} value={newUser.display_name} onChange={(event) => setNewUser({ ...newUser, display_name: event.target.value })} /></label><label>账号名<input required maxLength={100} pattern="[A-Za-z0-9._-]+" autoComplete="off" value={newUser.username} onChange={(event) => setNewUser({ ...newUser, username: event.target.value })} /></label><label>初始密码（默认 123456）<input required pattern="123456|.{12,1000}" title="使用默认初始密码，或设置至少12个字符的自定义密码" maxLength={1000} type="password" autoComplete="new-password" value={newUser.password} onChange={(event) => setNewUser({ ...newUser, password: event.target.value })} /></label></div>{managed ? <p className="admin-profile-form-note">这里新建的是用账号名和密码登录的本地账号，用于管理员或应急。员工从企业微信进入时会自动开通账号，不需要在这里新建。</p> : <MembershipFields departments={departments} value={newUser} onChange={membership => setNewUser({ ...newUser, ...membership })} disabled={saving} />}<AccountAccessEditor id="new-user-access" paused={newUser.disabled_workbenches} onPause={disabled_workbenches=>setNewUser(current=>({...current,disabled_workbenches}))} runtime={accessRuntime} dirty={newUserDirty} isSystemAdmin={newUser.is_system_admin} aiEnabled={newUser.ai_enabled} onAiChange={(ai_enabled) => setNewUser({ ...newUser, ai_enabled })} scopeLevels={newUser.scope_levels} onAdminChange={(is_system_admin) => setNewUser({ ...newUser, is_system_admin })} onScopeLevelChange={(scopeId, level) => setNewUser(current=>({ ...current, scope_levels: setScopeLevel(current.scope_levels, scopeId, level) }))} /><div className="admin-form-actions"><button type="button" className="secondary-button" onClick={resetDrafts}>取消</button><button type="submit" className="primary-button">{saving ? "正在创建…" : "创建账号"}</button></div></fieldset></form>}
              {!newUserOpen && <div className="admin-split" data-view={managed ? (detailOpen ? "detail" : "list") : undefined}>
                {managed ? <PeopleDirectory rows={personRows} searchRows={searchRows} order={groupOrder} selectedKey={activeFilter === "未开通" ? (selectedMember ? "m:" + selectedMember.userid : "") : selectedUserId} disabled={saving} toolbar={filterBar} emptyTitle={activeFilter === "未开通" ? "通讯录成员都已开通账号" : activeFilter === "已停用" ? "没有停用的账号" : "还没有开通的账号"} onSelect={selectPerson} />
                : <OrganizationDirectory departments={departments} users={listedUsers} selectedId={departmentEdit ? '' : selectedUserId} disabled={saving}
                  toolbar={filterBar}
                  onSelect={id => { if (id !== selectedUserId || departmentEdit) requestLeave(() => { resetDrafts(); setSelectedUserId(id); }); }}
                  onDepartment={(id, parent) => requestLeave(() => { resetDrafts(); setDepartmentEdit({ id, parent }); })}
                  onDelete={id => requestLeave(() => { resetDrafts(); setDepartmentToDelete(id); })}
                  renderUser={user => <><span className="org-user-name"><strong title={user.display_name}>{user.display_name}</strong>{user.is_system_admin && <span className="org-person-tag" title="系统管理员">管理员</span>}</span><i data-active={user.is_active}>{user.is_active ? "启用" : "停用"}</i></>} />}
                <div className="admin-detail-panel">{managed && <button className="secondary-button directory-back" type="button" onClick={() => requestLeave(() => { resetDrafts(); setDetailOpen(false); })}><ChevronLeft size={14} strokeWidth={1.75} />返回名单</button>}{selectedMember ? <MemberPreview key={selectedMember.userid} member={selectedMember} disabled={saving} open={() => openWecomAccount(selectedMember.userid)} onBusy={value => { busy.current = value; setSaving(value); }} onOpened={async opened => { setUsers(current => [...current.filter(user => user.id !== opened.id), opened]); setUserFilter("已开通"); setSelectedMemberId(""); setSelectedUserId(opened.id); setDetailOpen(true); showNotice("账号已开通，可以设置权限"); try { await refreshOrganization(); } catch { showNotice("账号已开通，列表刷新失败，请重新打开设置"); } }} /> : managed && activeFilter === "未开通" ? <EmptyState icon={CircleUserRound} className="settings-state" title={unopened.length ? "选择成员查看详情" : "通讯录成员都已开通账号"} /> : departmentEdit ? <DepartmentEditor key={(departmentEdit.id || "new") + ":" + departmentEdit.parent} departments={departments} {...departmentEdit} disabled={saving} onDirty={setProfileDirty} onSaving={value => { busy.current = value; setSaving(value); }} onCancel={resetDrafts} onSaved={async () => { resetDrafts(); showNotice("部门已保存"); try { await refreshOrganization(); } catch { showNotice("部门已保存，列表刷新失败，请重新打开设置"); } }} /> : selectedUser ? <>
                  <div className="admin-detail-heading"><div className="admin-person-identity"><UserAvatar user={selectedUser} className="admin-user-mark admin-detail-avatar" /><div><h3 className="admin-person-name">{selectedUser.display_name}{managed && <JobTitle title={jobOf(selectedUser)} />}{managed && <WecomBadge user={selectedUser} />}{!profileOpen && !(managed && selectedUser.wecom_userid) && <button className="admin-edit-pencil" type="button" aria-label={managed ? "编辑姓名" : "编辑资料与部门"} title={managed ? "编辑姓名" : "编辑资料与部门"} disabled={saving} onClick={() => requestLeave(() => { resetDrafts(); setProfileOpen(true); })}><PenLine size={14} /></button>}</h3><p>@{selectedUser.username} · {departmentPath(departments, selectedUser.primary_department_id || null)}</p></div></div><div className="admin-detail-heading-actions"><span className="status-chip" data-active={selectedUser.is_active}>{selectedUser.is_active ? "使用中" : "已停用"}</span></div></div>
                  <div className="admin-user-scroll" key={selectedUser.id} tabIndex={0} role="region" aria-label="账号资料与访问权限">
                  {profileOpen && <UserProfileEditor managed={managed} departments={departments} key={selectedUser.id + ":" + profileRevision} user={selectedUser} disabled={saving} onDirty={setProfileDirty} onSaving={value => { busy.current = value; setSaving(value); }} onCancel={closeProfile} onSaved={updated => { setUsers(current => current.map(user => user.id === updated.id ? updated : user)); if (updated.id === currentUser.id) onUserChanged(updated); closeProfile(); showNotice("资料已保存"); }} />}
                  {!profileOpen && <>{directory && managed && <WecomBinding key={selectedUser.id + ":wecom"} user={selectedUser} status={directory} bind={userid => bindWecomMember(selectedUser.id, userid)} disabled={saving} onBusy={value => { busy.current = value; setSaving(value); }} onChanged={wecomChanged} />}<h3 className="settings-section-label settings-permissions-title" id="account-access-title">访问权限 <AccessPolicyHelp /></h3>
                  <fieldset aria-labelledby="account-access-title" className="admin-edit-fields admin-access-section" disabled={saving}>
                    <AccountAccessEditor key={selectedUser.id} id="user-access" paused={paused} onPause={setPaused} runtime={accessRuntime} dirty={accessDirty} isSystemAdmin={userAdminDraft} aiEnabled={userAiDraft} onAiChange={setUserAiDraft} scopeLevels={userScopeDraft} onAdminChange={setUserAdminDraft} onScopeLevelChange={(scopeId, level) => setUserScopeDraft(current => setScopeLevel(current, scopeId, level))} disabledAdmin={selectedUser.id === currentUser.id}>
                    {accessDirty && <div className="admin-form-actions account-access-actions"><span className="admin-dirty">授权有未保存修改</span><button className="secondary-button" type="button" onClick={resetDrafts}>取消</button><button className="primary-button" type="button" onClick={() => setConfirmingAccess(accessPreview())}>保存授权</button></div>}
                    </AccountAccessEditor>
                  </fieldset>
                  <h3 className="settings-section-label" id="account-status-title">账号状态</h3><section aria-labelledby="account-status-title" className="admin-account-status"><div><p>{selectedUser.id === currentUser.id ? "当前登录账号不可停用。" : selectedUser.is_active ? "停用后无法登录，已有会话立即失效。" : selectedUser.left_directory ? "成员已不在通讯录，同步时自动停用。数据和授权保留。" : "启用后可使用原有工作台与功能权限。"}</p></div><button className={selectedUser.is_active ? "secondary-button account-disable-button" : "secondary-button"} type="button" disabled={saving || selectedUser.id === currentUser.id} onClick={toggleUserActive}>{selectedUser.is_active ? "停用账号" : "启用账号"}</button></section></>}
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

function AboutSystem({ connection, ownerId }: { connection: ServiceConnection; ownerId: string }) {
  const [changelog, setChangelog] = useState<ReactNode>(null);
  const [logError, setLogError] = useState(false);
  // 系统版本后面写最近一次更新的日期（如 20261207），取更新日志最新一条
  const [released, setReleased] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setLogError(false);
    void import('./Changelog')
      .then(async ({default: View,changelogUrl,authorIds}) => {
        const entries = await fetchJson<ChangelogEntry[]>(changelogUrl);
        if (active) setReleased([...entries].sort((a, b) => b.date.localeCompare(a.date))[0]?.date.slice(0, 10) ?? null);
        const ids = authorIds(entries);
        const authors = ids.length ? await fetchJson<Record<string,ChangelogAuthor>>(`/api/changelog/authors?avatars=1&ids=${ids.join(',')}`).catch(() => ({})) : {};
        return <View entries={entries} authors={authors}/>;
      })
      .then(content => {if (active) setChangelog(content);})
      .catch(() => {if (active) setLogError(true);});
    return () => {active = false;};
  }, []);
  const [harnessVersion, setHarnessVersion] = useState('正在读取…');
  useEffect(() => {
    const controller = new AbortController();
    void fetchJson<{status: string; version?: string; reason: string | null}>('/api/conversations/runtime-status', {signal: controller.signal, headers: workspaceHeaders(ownerId)})
      .then(value => {if (!controller.signal.aborted) setHarnessVersion(value.status === 'configured' && typeof value.version === 'string' ? `v${value.version}` : value.reason === 'runtime_not_configured' ? '未配置' : '版本暂不可用');})
      .catch(() => {if (!controller.signal.aborted) setHarnessVersion('版本暂不可用');});
    return () => controller.abort();
  }, [ownerId]);
  const health = connection.state === "online" ? connection.health : null;
  return <section className="settings-about">
    <h2>关于系统</h2>
    <div className="settings-about-info">
      <BrandMark/>
      <div><strong>AI小组</strong><span><em className="about-released">{released && <>最近更新 {released}</>}</em>
        {/^v\d/.test(harnessVersion) ? <span className="about-harness"><span>集成</span><BrandIcon brand="codex" size={14}/>Codex Harness<small>{harnessVersion.slice(1)}</small></span> : <span>AI Harness {harnessVersion}</span>}</span></div>
      <span className="about-version">{health ? `v${health.api_version}` : "版本暂不可用"}</span>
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
const AUDIT_ICONS = { security: KeyRound, accounts: CircleUserRound, permissions: ShieldCheck, modules: PanelsTopLeft, other: ClipboardList };
const auditDanger = (action: string) => action === "login.failed" || /\.(deleted|retained|unbound)$/.test(action);
function auditDay(value: string) {
  const date = new Date(value), today = new Date(), yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "今天";
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", ...(date.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) }).format(date);
}
const auditTime = (value: string) => new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(value));
function AuditLog({ events }: { events: AuditEvent[] }) {
  const [labels,error,retry]=useStaticJson<typeof import('./auditLabels.json')>(new URL('./auditLabels.json?no-inline',import.meta.url).href);
  const [category, setCategory] = useState("all");
  const [actor, setActor] = useState("all");
  const [hideLogins, setHideLogins] = useState(true);
  const [alertsOnly, setAlertsOnly] = useState(false);
  const [view, setView] = useState("paged");
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const root = useRef<HTMLElement>(null);
  const actors = useMemo(() => [...new Set(events.map(event => event.actor_name).filter((name): name is string => !!name))].sort((a, b) => a.localeCompare(b, "zh-CN")), [events]);
  const filtered = events.filter(event => (category === "all" || auditType(event.action) === category) && (actor === "all" || event.actor_name === actor) && !(hideLogins && event.action === "login.succeeded") && (!alertsOnly || auditDanger(event.action)));
  const alerts = events.filter(event => auditDanger(event.action)).length;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = view === "scroll" ? filtered : filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => { root.current?.querySelector(".audit-list")?.scrollTo({ top: 0 }); }, [category, actor, hideLogins, alertsOnly, view, pageSize, currentPage]);
  if(error)return <button type="button" onClick={retry}>重新读取日志说明</button>;
  if(!labels)return <WorkbenchLoading local title="正在读取日志说明…"/>;
  const goToPage = (next: number) => setPage(next);
  const categoryLabel = (id: string) => labels.categories.find(row => row.value === id)?.label ?? "其他";
  const targetText = (event: AuditEvent) => {
    if (event.target_name) return event.target_name === event.actor_name ? "" : event.target_name;
    const kind = (labels.targets as Record<string,string>)[event.target_type] ?? event.target_type;
    return /^[0-9a-f-]{32,}$/i.test(event.target_id) || !event.target_id ? (event.target_type === "account" || event.target_type === "user" ? "" : kind) : `${kind} ${event.target_id}`;
  };
  return <section ref={root} className="admin-settings-section">
    <div className="admin-section-heading"><div><h2>审计日志</h2><p>仅记录操作主体、对象和时间，不保存正文及字段值。</p></div></div>
    <div className="audit-toolbar">
      <WorkbenchOptionMenu label="日志类型" value={category} options={labels.categories} onSelect={value=>{setCategory(value);setPage(1);}}/>
      <WorkbenchOptionMenu label="操作人" value={actor} options={[{value:"all",label:"全部人员"},...actors.map(name=>({value:name,label:name}))]} onSelect={value=>{setActor(value);setPage(1);}}/>
      <div className="audit-switch"><Switch aria-label="隐藏登录成功记录" aria-checked={hideLogins} onClick={()=>{setHideLogins(value=>!value);setPage(1);}}/><span>隐藏登录成功</span></div>
      {alerts > 0 && <button type="button" className="audit-alerts" aria-pressed={alertsOnly} onClick={()=>{setAlertsOnly(value=>!value);setPage(1);}}><TriangleAlert size={13} aria-hidden="true"/>需留意 {alerts} 条</button>}
      <details className={`${surfaceStyles.columnMenu} ${surfaceStyles.displayMenu}`} onToggle={event=>positionWorkbenchDisplayMenu(event.currentTarget)}
        onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}}
        onKeyDown={event=>{if(event.key==="Escape"&&event.currentTarget.open){event.preventDefault();event.stopPropagation();event.currentTarget.open=false;event.currentTarget.querySelector("summary")?.focus();}}}><summary><Columns3 size={14} />显示</summary><div>
        <span className={surfaceStyles.menuLabel}>浏览方式</span>
        <div className={surfaceStyles.ledgerMode} role="group" aria-label="日志查看模式">{[["scroll", "连续"], ["paged", "分页"]].map(([value, label]) => <button type="button" key={value} aria-pressed={view === value} onClick={() => { setView(value); setPage(1); }}>{label}</button>)}</div>
        {view === "paged" && <><span className={surfaceStyles.menuLabel}>每页条数</span><div className={surfaceStyles.ledgerMode} role="group" aria-label="日志每页条数">{[25, 50, 100].map(size => <button type="button" key={size} aria-pressed={pageSize === size} onClick={() => { setPageSize(size); setPage(1); }}>{size}</button>)}</div></>}
      </div></details>
    </div>
    <div className="audit-list" tabIndex={0} role="region" aria-label="审计日志记录">{filtered.length === 0 ? <EmptyState icon={ClipboardList} className="settings-state" title="没有符合条件的日志"/> : visible.map((event, index) => {
      const type = auditType(event.action) as keyof typeof AUDIT_ICONS, Icon = AUDIT_ICONS[type], day = auditDay(event.created_at), target = targetText(event);
      return <Fragment key={event.id}>
        {(index === 0 || auditDay(visible[index - 1].created_at) !== day) && <h3 className="audit-day">{day}</h3>}
        <div className="audit-row" data-tone={auditDanger(event.action) ? "danger" : undefined}>
          <span className="audit-row__icon" aria-hidden="true"><Icon size={15}/></span>
          <div><p><strong>{event.actor_name ?? (event.action === "login.failed" ? "未登录" : "系统")}</strong><span>{(labels.actions as Record<string,string>)[event.action] ?? event.action}</span></p>
            <small className="audit-target" title={event.target_id || undefined}>{categoryLabel(type)}{target && <> · {target}</>}</small></div>
          <time dateTime={event.created_at}>{auditTime(event.created_at)}</time>
        </div>
      </Fragment>;
    })}</div>
    <footer className="audit-footer"><span>{filtered.length} 条 · 仅显示最近 200 条日志</span>{view === "paged" && filtered.length > 0 && <div className="audit-pagination" role="group" aria-label="日志分页"><button type="button" className="icon-button" aria-label="日志上一页" disabled={currentPage === 1} onClick={() => goToPage(currentPage - 1)}><ChevronLeft size={16} /></button><span aria-live="polite">{currentPage} / {pages}</span><button type="button" className="icon-button" aria-label="日志下一页" disabled={currentPage === pages} onClick={() => goToPage(currentPage + 1)}><ChevronRight size={16} /></button></div>}</footer>
  </section>;
}

type UserFilter = "使用中" | "已开通" | "未开通" | "已停用";

function UserProfileEditor({ departments, user, onSaved, onDirty, onSaving, onCancel, disabled, managed = false }: { managed?: boolean; departments: OrganizationDepartment[]; onCancel: () => void; user: ManagedUser; onSaved: (user: ManagedUser) => void; onDirty: (value: boolean) => void; onSaving: (value: boolean) => void; disabled: boolean }) {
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
      const updated = await updateUserProfile(user.id, managed ? { display_name: name.trim() } : { display_name: name.trim(), membership });
      setName(updated.display_name); onSaved(updated);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "资料保存失败，请重试。"); }
    finally { busy.current = false; setSaving(false); onSaving(false); }
  }} aria-label="编辑基本资料"><h3 className="admin-profile-form-title">{managed ? "编辑姓名" : "编辑资料与部门"}</h3><div className="admin-form-grid"><label>姓名<input required maxLength={100} disabled={disabled} value={name} onChange={(event) => setName(event.target.value)} /></label></div>{!managed && <MembershipFields departments={departments} value={membership} onChange={setMembership} disabled={disabled} />}
    <p className="admin-profile-form-note">{managed ? "本地账号只能改姓名；绑定企业微信成员后，姓名和部门跟随通讯录。" : "仅更新姓名与部门，账号、权限及历史记录保持不变。"}</p>
    {error && <p className="login-error" role="alert">{error}</p>}
    <div className="admin-form-actions"><span className="admin-dirty">{dirty ? "有未保存修改" : ""}</span><button className="secondary-button" type="button" disabled={disabled} onClick={onCancel}>取消</button>{dirty && <button className="primary-button" type="submit" disabled={disabled}>{saving ? "正在保存…" : "保存资料"}</button>}</div>
  </form>;
}

type AccessRuntime = Pick<SettingsDialogProps, "moduleStatuses" | "moduleRegistryState" | "workbenchStatuses" | "workbenchRegistryState">;

function AccountAccessEditor({ id, runtime, paused, onPause, dirty, isSystemAdmin, aiEnabled, onAiChange, scopeLevels, onAdminChange, onScopeLevelChange, disabledAdmin = false, children }: {
  paused: WorkbenchId[]; onPause: (ids: WorkbenchId[]) => void;
  id: string; runtime: AccessRuntime; dirty: boolean; isSystemAdmin: boolean; aiEnabled: boolean; onAiChange: (value: boolean) => void; scopeLevels: Partial<Record<AccessScope, AccessLevel>>;
  onAdminChange: (value: boolean) => void; onScopeLevelChange: (scopeId: AccessScope, level: AccessLevel | null) => void; disabledAdmin?: boolean; children?: ReactNode;
}) {
  // 摘要用小标签写实际授权数；有未保存修改时跟一句提示
  const countTag = (count: number) => <><span className="ui-meta-tag">已授权 {count}</span>{dirty && <small>未保存</small>}</>;
  const summary = (scopes: AccessScope[], additional = 0) => countTag(scopes.filter(scope => scopeLevels[scope]).length + additional);
  const showKnowledge = runtime.moduleRegistryState === "ready" && runtime.moduleStatuses.some(item => item.id === "knowledge" && item.mode === "active");
  const enabled = (id: WorkbenchId) => !paused.includes(id) && (isSystemAdmin || !!scopeLevels[id]);
  // 面板走顶层（side），不然会被可折叠分组的 overflow 裁掉；AI成果共享的级别是业务角色：提报／评审／管理
  const levelMenu = (id: AccessScope) => <WorkbenchOptionMenu label="业务权限" side="right" value={String(scopeLevels[id] || 0)}
    options={[...ACCESS_LEVELS.map(level=>({value:String(level.id),label:id === "airesults" ? AIRESULTS_ROLE_LABELS[level.id] : level.label}))]}
    onSelect={value=>onScopeLevelChange(id,Number(value) as AccessLevel || null)}/>;
  const workbenchRow = (id: WorkbenchId) => {
    const label = workbenchLabels[id];
    const checked = enabled(id);
    const running = runtime.moduleStatuses.find(item=>item.id==="workbench")?.mode === "active"
      ? runtime.workbenchStatuses.find(item => item.id === id)?.mode : "off";
    if (runtime.moduleRegistryState === "ready" && runtime.workbenchRegistryState === "ready" && running !== "active" && running !== "prototype") return null;
    return <div className="permission-toggle-row" key={id}><span>{label}{id === "airesults" && <AccessRoleHelp matrix={ROLE_MATRICES.airesults} current={isSystemAdmin ? "管理" : checked && scopeLevels[id] ? AIRESULTS_ROLE_LABELS[scopeLevels[id]!] : undefined} />}<small>{running === "active" ? "" : running === "prototype" ? "工作台原型" : "工作台未启用"}</small></span>
      <div className="account-workbench-controls">{checked && !isSystemAdmin && levelMenu(id)}
        <Switch aria-label={label+"使用权"} aria-checked={checked} onClick={()=>{
          if (!checked && !isSystemAdmin && !scopeLevels[id]) onScopeLevelChange(id,2);
          onPause(checked ? [...paused,id].sort() : paused.filter(key=>key!==id));
        }}/></div></div>;
  };
  // 上级开关带着下级一起开关，并展开或收起，让管理员看到改了哪些
  const [branches, setBranches] = useState<Partial<Record<AccessScope, boolean>>>({});
  const branchProps = (scope: AccessScope) => ({ open: !!branches[scope], onOpen: (open: boolean) => setBranches(current => ({ ...current, [scope]: open })) });
  const cascade = (scope: 'plugins' | 'mcp', on: boolean) => {
    const below = (scope === 'plugins' ? ['skills', 'mcp', ...mcpScopes] as const : mcpScopes).filter(item => aiRow(item));
    for (const item of [scope, ...below]) if (on !== !!scopeLevels[item]) onScopeLevelChange(item, on ? 2 : null);
    setBranches(current => ({ ...current, [scope]: on, ...(scope === 'plugins' && { mcp: on }) }));
  };
  const aiRow = (scope:'chat'|keyof typeof aiScopes, children?: ReactNode, name?: string, partial?: string) => {
    const label = name ?? (scope === 'chat' ? '聊天' : aiScopes[scope]);
    const service = scope === 'crm' || scope === 'mes';
    const checked = scope === 'chat' ? aiEnabled : !!scopeLevels[scope];
    const active = (id:ModuleId) => runtime.moduleRegistryState === 'ready' && runtime.moduleStatuses.some(m => m.id === id && m.mode === 'active');
    const running = (scope === 'tasks' || active('chat')) && active(service ? 'mcp' : scope);
    const parent = service ? 'mcp' : scope === 'skills' || scope === 'mcp' ? 'plugins' : null;
    const status = runtime.moduleRegistryState !== 'ready' ? '模块状态待确认' : !running ? '模块未启用' : scope !== 'chat' && !aiEnabled ? '需先授权聊天' : parent && !scopeLevels[parent] ? '随上级停用' : '';
    if (runtime.moduleRegistryState === 'ready' && !running && !checked) return null;
    const control = <Switch aria-label={label+'使用权'} aria-checked={checked}
      onClick={()=>scope==='chat'?onAiChange(!checked):scope==='plugins'||scope==='mcp'?cascade(scope,!checked):onScopeLevelChange(scope,checked?null:2)}/>;
    const note = (status || (checked && partial)) && <small>{status || partial}</small>;
    return children ? <PluginBranch label={label} {...branchProps(scope as AccessScope)} row={trigger => <div className="permission-toggle-row"><span>{trigger}{note}</span>{control}</div>}>{children}</PluginBranch>
      : <label key={scope} className="permission-toggle-row"><span>{label}{note}</span>{control}</label>;
  };
  const workbenchIds = (['airesults'] as const).filter(id => workbenchRow(id));
  const workbenchRows = workbenchIds.map(workbenchRow);
  // 子项只开了一部分时，和「功能模块」页一样写开了几项
  const partOf = (ids: AccessScope[]) => { const on = ids.filter(scope => scopeLevels[scope]).length; return ids.length > 1 && on < ids.length ? `${on} / ${ids.length} 项已授权` : undefined; };
  const pluginChildren = (['skills','mcp'] as const).filter(scope => aiRow(scope));
  // 知识和 AI成果共享一样：开关管有没有权限，打开后在开关左边选级别；系统管理员本来就能用，只显示级别说明
  const knowledgeRow = showKnowledge && <div className="permission-toggle-row"><span>知识<AccessRoleHelp matrix={ROLE_MATRICES.knowledge} current={isSystemAdmin ? "管理" : scopeLevels.knowledge ? ACCESS_LEVELS.find(level => level.id === scopeLevels.knowledge)?.label : undefined} /></span>{!isSystemAdmin && <div className="account-workbench-controls">{!!scopeLevels.knowledge && levelMenu("knowledge")}
      <Switch aria-label="知识使用权" aria-checked={!!scopeLevels.knowledge} onClick={() => onScopeLevelChange("knowledge", scopeLevels.knowledge ? null : 2)}/></div>}</div>;
  // 资料库不是单独的权限，总开关一次开关文件和知识：全开时都关掉，否则把没开的都打开
  const fileRow = aiRow('library', undefined, '文件');
  const libraryIds = [...(fileRow ? ['library' as const] : []), ...(knowledgeRow ? ['knowledge' as const] : [])];
  // 系统管理员本来就能用知识，只有文件要单独授权
  const libraryOnOf = (scope: AccessScope) => scope === 'knowledge' && isSystemAdmin || !!scopeLevels[scope];
  const libraryAllOn = libraryIds.length > 0 && libraryIds.every(libraryOnOf);
  const libraryOn = libraryIds.filter(libraryOnOf).length;
  const libraryChangeable = libraryIds.filter(scope => !(scope === 'knowledge' && isSystemAdmin));
  const libraryRow = libraryIds.length > 0 && <PluginBranch key="library" label="资料库" {...branchProps("library")} row={trigger => <div className="permission-toggle-row"><span>{trigger}{libraryOn > 0 && !libraryAllOn && <small>{libraryOn} / {libraryIds.length} 项已授权</small>}</span>
      {libraryChangeable.length > 0 && <Switch aria-label="资料库使用权" aria-checked={libraryAllOn} onClick={() => { branchProps("library").onOpen(!libraryAllOn); libraryChangeable.forEach(scope => libraryAllOn ? onScopeLevelChange(scope, null) : !scopeLevels[scope] && onScopeLevelChange(scope, 2)); }}/>}</div>}>
      {fileRow}{knowledgeRow}
    </PluginBranch>;
  // 连接器按类归成卡片：MCP 一张（一行两个服务），CLI 一张；总开关一开全开、一关全关，只开一部分时写开了几项
  const mcpRows = mcpScopes.filter(scope => aiRow(scope));
  const connectorCards = <div className="connector-cards">
    <section className="connector-card" aria-label="MCP"><h4>MCP</h4>{mcpRows.length ? <div className="connector-card__grid">{mcpRows.map(scope => aiRow(scope))}</div> : <p className="connector-card__empty">还没有可用的服务</p>}</section>
    <section className="connector-card" aria-label="CLI"><h4>CLI</h4><p className="connector-card__empty">还没有接入</p></section>
  </div>;
  const moduleRows = [aiRow('chat'), aiRow('tasks'), libraryRow, aiRow('plugins', <>
          {aiRow('skills')}{aiRow('mcp', connectorCards, undefined, partOf([...mcpRows]))}
        </>, undefined, partOf([...pluginChildren]))].filter(Boolean);
  return <fieldset className="scope-access-editor" data-admin={isSystemAdmin}>
      <legend className="scope-access-help">访问权限</legend>
      <label className="system-admin-option" data-selected={isSystemAdmin}><input type="checkbox" checked={isSystemAdmin} disabled={disabledAdmin} onChange={event => onAdminChange(event.target.checked)} /><span><strong>系统管理</strong><small>可管理账号、模块配置与审计。</small></span></label>
      {moduleRows.length > 0 && <SettingsGroup id={id + "-modules"} title="功能模块" description="仅对当前账号生效。工作、资料库文件和插件需先授权聊天。" summary={summary(["tasks","library","plugins"], Number(aiEnabled) + Number(showKnowledge && !!scopeLevels.knowledge))}>
        <div className="scope-access-list">{moduleRows.map((row, index) => <Fragment key={index}>{row}</Fragment>)}</div>
      </SettingsGroup>}
      {workbenchRows.length > 0 && <SettingsGroup id={id + "-workbenches"} title="工作台" description="各工作台独立授权，未运行时保留原有配置。" summary={countTag(workbenchIds.filter(enabled).length)}>
        <div className="scope-access-list">{workbenchRows}</div>
      </SettingsGroup>}
      {runtime.moduleRegistryState === "ready" && runtime.workbenchRegistryState === "ready" && !moduleRows.length && !workbenchRows.length && <p className="settings-availability-note">目前没有启用的功能模块或工作台；启用后可在这里按账号授权。</p>}
      {(runtime.moduleRegistryState !== "ready" || runtime.workbenchRegistryState !== "ready") && <p role="status">模块状态{runtime.moduleRegistryState === "error" || runtime.workbenchRegistryState === "error" ? "读取失败" : "读取中"}，请稍后刷新。</p>}
      {children}
    </fieldset>;
}

function AccessPolicyHelp() {
  return <button className="access-policy-help" type="button" aria-label="查看权限说明"><Info size={14} /><span role="tooltip"><strong>查看</strong><small>{ACCESS_LEVELS[0].summary}</small><strong>编辑</strong><small>{ACCESS_LEVELS[1].summary}</small><strong>管理</strong><small>{ACCESS_LEVELS[2].summary}</small><strong>系统</strong><small>可管理账号、系统配置和审计日志。</small></span></button>;
}

function FontSizeSetting({ value, onChange }: { value: UiFontSize; onChange: (size: UiFontSize) => void }) {
  const selected = UI_FONT_SIZES[value - 1];
  const sliderStyle = { "--ui-font-progress": `${(value - 1) * 25}%` } as CSSProperties;
  return <section className="ui-preferences"><h2>常规设置</h2><div className="ui-font-setting"><div><strong id="ui-font-size-title">界面字号</strong><p>调整导航、正文、表格和表单文字大小。</p></div><div className="ui-font-control"><input className="ui-font-range" type="range" min="1" max="5" step="1" value={value} aria-labelledby="ui-font-size-title" aria-valuetext={selected.label} style={sliderStyle} onChange={(event) => onChange(Number(event.currentTarget.value) as UiFontSize)} /><div className="ui-font-ticks" role="group" aria-label="字号档位">{UI_FONT_SIZES.map((option) => <button key={option.id} type="button" aria-pressed={value === option.id} onClick={() => onChange(option.id)}>{option.label}</button>)}</div></div></div></section>;
}


function GeneralSettings({ serviceCopy, environment: serviceEnvironment, moduleStatuses, moduleRegistryState, workbenchStatuses, workbenchRegistryState, isAdmin, adminModuleSettings, onModeChange, onNotice }: {
  serviceCopy: { label: string; detail: string };
  environment: RuntimeEnvironment | null;
  moduleStatuses: ModuleStatus[];
  moduleRegistryState: "loading" | "ready" | "error";
  workbenchStatuses: WorkbenchStatus[];
  workbenchRegistryState: "loading" | "ready" | "error";
  isAdmin: boolean;
  adminModuleSettings: AdminModuleSettings | null;
  onModeChange: (id: SettingId, mode: ModuleMode, confirmed?: boolean) => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const [selected, setSelected] = useState<SettingId[]>([]);
  const environment = serviceEnvironment ?? adminModuleSettings?.environment ?? null;
  const pendingCount = adminModuleSettings ? [...adminModuleSettings.modules, ...adminModuleSettings.workbenches].filter((item) => item.current_mode !== item.pending_mode).length : 0;
  const visibleModules = MODULE_OPTIONS.filter((item) => isAdmin || (moduleRegistryState === "ready" && moduleStatuses.some((module) => module.id === item.id && module.mode === "active")));
  const visibleWorkbenches = WORKBENCH_OPTIONS.filter((item) => isAdmin ? true : (workbenchRegistryState === "ready" && visibleModules.some((module) => module.id === "workbench") && workbenchStatuses.some((workbench) => workbench.id === item.id && workbench.mode === "active")));
  // 只统计设置里列出的模块，避免把已隐藏的自动化也算进去。
  const enabledCount = moduleStatuses.filter((module) => MODULE_OPTIONS.some(item => item.id === module.id) && (isAdmin ? module.mode !== "off" : module.mode === "active")).length;
  const modeLabel = (mode: ModuleMode) => mode === "active" ? "启用" : mode === "prototype" ? "原型" : "关闭";
  const [changingMode, setChangingMode] = useState(false);
  const modeBusy = useRef(false);
  const removeSelection = (id: SettingId, includeChildren = false) => setSelected(ids => ids.filter(
    item => item !== id && !(includeChildren && id === "plugins" && (item === "skills" || item === "mcp"))
  ));
  const saveModes = async (ids: SettingId[], mode: ModuleMode, confirmed = false) => {
    if (modeBusy.current) return;
    modeBusy.current = true;
    setChangingMode(true);
    try {
      for (const id of ids) {
        await onModeChange(id, mode, confirmed);
        removeSelection(id, mode === "off");
      }
      onNotice("设置已保存");
    } catch {
      onNotice(confirmed ? "保存中断，请重试剩余项" : "状态保存失败");
    } finally {
      modeBusy.current = false;
      setChangingMode(false);
    }
  };
  const chooseMode = (id: SettingId, mode: ModuleMode) => {
    if (modeBusy.current) return;
    if (selected.includes(id)) removeSelection(id, true);
    else if (environment === "production" && mode === "active") setSelected(ids => [...ids, id]);
    else void saveModes([id], mode);
  };
  const pendingPlugins = selected.includes("plugins") ? "active" : adminModuleSettings?.modules.find(module => module.id === "plugins")?.pending_mode;
  const list = visibleModules.filter(item => isAdmin
    ? adminModuleSettings?.modules.some(module => module.id === item.id && module.can_change)
    : item.id !== "workbench");
  const child = (item: typeof MODULE_OPTIONS[number]) => item.id === "skills" || item.id === "mcp";
  const hasParent = list.some(item => item.id === "plugins");
  const submodules = list.filter(child);
  // 插件开着时，子项没全开就和资料库一样显示开了几项
  const pluginsOn = submodules.filter(item => selected.includes(item.id) || (adminModuleSettings?.modules.find(module => module.id === item.id)?.pending_mode ?? "active") !== "off").length;
  function moduleRow(item: typeof MODULE_OPTIONS[number], children?: ReactNode) {
    const managed = adminModuleSettings?.modules.find(module => module.id === item.id);
    const current = managed?.current_mode ?? "active", pending = managed?.pending_mode ?? current;
    const staged = selected.includes(item.id);
    const changed = current !== pending;
    const Icon = item.icon;
    const row = (name: ReactNode) => <div className="module-setting-row" key={item.id}>
      <span className="module-setting-row__icon"><Icon size={16}/></span>
      <div><strong>{name}</strong><p>{item.description}{changed && ` · 当前${modeLabel(current)}`}</p></div>
      {isAdmin ? <div className="settings-mode-control"><span>{staged ? "待确认" : child(item) && pendingPlugins === "off" ? "随插件停用" : (changed ? "待重启 · " : "") + (item.id === "plugins" && pending !== "off" && pluginsOn < submodules.length ? `${pluginsOn} / ${submodules.length} 项启用` : modeLabel(pending))}</span>
        <Switch aria-label={item.label+"启用"} aria-checked={staged || pending !== "off"} disabled={changingMode || !managed?.can_change || (child(item) && pendingPlugins !== "active")}
          onClick={() => chooseMode(item.id, pending === "off" ? "active" : "off")}/></div>
        : <span className="module-mode-label" data-mode="active">已启用</span>}
    </div>;
    return children ? <PluginBranch key={item.id} label={item.label} row={row}>{children}</PluginBranch> : row(item.label);
  }
  const libraryItems = list.filter(item => item.id === "library" || item.id === "knowledge");
  const libraryOn = libraryItems.filter(item => {
    const managed = adminModuleSettings?.modules.find(module => module.id === item.id);
    return selected.includes(item.id) || (managed?.pending_mode ?? "active") !== "off";
  }).length;
  // 资料库不是模块，总开关只是一次开关两个子项：全开时关掉两项，否则把关着的都打开（正式环境放进同一个启用确认）。
  const libraryAllOn = libraryItems.length > 0 && libraryOn === libraryItems.length;
  const libraryChangeable = libraryItems.some(item => adminModuleSettings?.modules.find(module => module.id === item.id)?.can_change);
  const toggleLibrary = () => {
    if (modeBusy.current) return;
    const pendingOf = (id: SettingId) => adminModuleSettings?.modules.find(module => module.id === id)?.pending_mode ?? "active";
    const changeable: SettingId[] = libraryItems.filter(item => adminModuleSettings?.modules.find(module => module.id === item.id)?.can_change).map(item => item.id);
    if (libraryAllOn) {
      setSelected(ids => ids.filter(id => !changeable.includes(id)));
      const active = changeable.filter(id => pendingOf(id) !== "off");
      if (active.length) void saveModes(active, "off");
      return;
    }
    const off = changeable.filter(id => pendingOf(id) === "off" && !selected.includes(id));
    if (environment === "production") setSelected(ids => [...ids, ...off]);
    else if (off.length) void saveModes(off, "active");
  };
  const libraryGroup = <PluginBranch key="library-group" label="资料库" row={trigger => <div className="module-setting-row">
    <span className="module-setting-row__icon"><Archive size={16}/></span>
    <div><strong>{trigger}</strong><p>文件和成果、知识</p></div>
    {isAdmin ? <div className="settings-mode-control"><span>{libraryAllOn ? "启用" : libraryOn === 0 ? "关闭" : `${libraryOn} / ${libraryItems.length} 项启用`}</span>
      <Switch aria-label="资料库启用" aria-checked={libraryAllOn} disabled={changingMode || !libraryChangeable} onClick={toggleLibrary}/></div>
      : <span className="module-mode-label" data-mode="active">已启用</span>}
  </div>}>{libraryItems.map(item => moduleRow(item))}</PluginBranch>;
  const moduleRows = list.filter(item => !hasParent || !child(item)).flatMap(item =>
    item.id === "knowledge" && libraryItems[0]?.id !== "knowledge" ? []
      : item.id === libraryItems[0]?.id ? [libraryGroup]
      : [moduleRow(item, item.id === "plugins" && submodules.length > 0 ? submodules.map(sub => moduleRow(sub)) : undefined)]);
  return <section className="admin-settings-section settings-general"><h2>常规设置</h2>{pendingCount > 0 && <p className="settings-availability-note" role="status">{pendingCount} 项设置待重启生效</p>}{isAdmin && <><h3 className="settings-section-label" id="module-panel-title">模块与工作台</h3><section className="settings-module-panel" aria-labelledby="module-panel-title"><SettingsGroup id="module-settings" title="功能模块" description="状态只影响当前服务器；关闭时入口和业务接口同时停用。" summary={moduleRegistryState === "ready" ? `${enabledCount} 个运行中` : moduleRegistryState === "loading" ? "读取中" : "状态不可用"}><div className="module-settings__list">{moduleRows}</div></SettingsGroup><SettingsGroup id="workbench-settings" title="工作台" description="每个工作台独立启用、停用和回退。" summary={workbenchRegistryState === "ready" ? `${visibleWorkbenches.length} 个工作台` : workbenchRegistryState === "loading" ? "读取中" : "状态不可用"}><div className="module-settings__list">{visibleWorkbenches.map((item) => { const managed = adminModuleSettings?.workbenches.find((workbench) => workbench.id === item.id); const currentMode = managed?.current_mode ?? workbenchStatuses.find((workbench) => workbench.id === item.id)?.mode ?? "off"; const pendingMode = managed?.pending_mode ?? currentMode; const staged = selected.includes(item.id); const hasPending = currentMode !== pendingMode; return <div className="module-setting-row" key={item.id}><span className="module-setting-row__icon"><PanelsTopLeft size={16} /></span><div><strong>{item.label}</strong><p>{item.description}{hasPending ? ` · 当前${modeLabel(currentMode)}` : ""}</p></div>{isAdmin && adminModuleSettings ? <div className="settings-mode-control"><span>{staged ? "待确认" : hasPending ? `待重启 · ${modeLabel(pendingMode)}` : modeLabel(pendingMode)}</span><Switch type="button" role="switch" className="settings-mode-switch" aria-label={`${item.label}启用`} aria-checked={staged || pendingMode !== "off"} disabled={changingMode || !managed?.can_change} onClick={() => chooseMode(item.id, pendingMode === "off" ? (item.id === "airesults" || currentMode === "active" ? "active" : "prototype") : "off")}><span /></Switch></div> : <span className="module-mode-label" data-mode={currentMode}>{modeLabel(currentMode)}</span>}</div>; })}</div></SettingsGroup></section></>}{!isAdmin && <section className="module-settings" aria-labelledby="available-settings-title"><div className="module-settings__heading"><strong id="available-settings-title">可用功能</strong></div><div className="module-settings__list">{moduleRows}{visibleWorkbenches.map((item) => <div className="module-setting-row" key={item.id}><span className="module-setting-row__icon"><PanelsTopLeft size={16} /></span><div><strong>{item.label}</strong><p>{item.description}</p></div><span className="module-mode-label" data-mode="active">已启用</span></div>)}</div>{(moduleRegistryState !== "ready" || workbenchRegistryState !== "ready") ? <p className="settings-availability-note" role="status">{moduleRegistryState === "error" || workbenchRegistryState === "error" ? "可用功能暂时无法读取，请刷新重试。" : "正在读取可用功能…"}</p> : visibleModules.every((item) => item.id === "workbench") && visibleWorkbenches.length === 0 && <p className="settings-availability-note">暂无可用功能。</p>}</section>}{selected.length > 0 && <section className="production-review-gate" aria-label="启用确认">
    <span role="status">{selected.length} 项待启用 · 重启后生效</span>
    <div className="admin-form-actions">
      <button className="secondary-button" type="button" disabled={changingMode} onClick={() => setSelected([])}>取消</button>
      <button className="primary-button" type="button" disabled={changingMode} onClick={() => void saveModes(selected, "active", true)}>{changingMode ? "正在保存…" : "确认启用"}</button>
    </div>
  </section>}<h3 id="settings-security-title" className="settings-section-label">运行与安全</h3><section className="settings-security" aria-labelledby="settings-security-title"><div className="settings-security-row"><span className="settings-security-icon"><Server size={20} /></span><div><strong>本地服务</strong><p>{serviceCopy.label === "已连接" ? "工作台与本地服务连接正常" : serviceCopy.label === "连接中" ? "正在检查工作台服务连接" : "服务尚未连接，请启动服务后刷新"}</p></div><span className={`setting-connection setting-connection--${serviceCopy.label === "已连接" ? "online" : serviceCopy.label === "连接中" ? "checking" : "offline"}`}><i />{serviceCopy.label}</span></div><div className="settings-security-row"><span className="settings-security-icon"><ShieldCheck size={20} /></span><div><strong>访问保护</strong><p>按账号权限限制查看和操作</p></div><span className="setting-enabled"><Check size={14} />已启用</span></div></section></section>;
}


type AccessDraft = Pick<ManagedUser, "is_system_admin" | "ai_enabled" | "scope_levels" | "disabled_workbenches">;
/** 「确认权限」的预览：用「我的账号」的同一套开通判断，比较保存前后的列表。 */
function accessPreviewOf(user: ManagedUser | null, { moduleStatuses, workbenchStatuses, adminModuleSettings, draft }: { moduleStatuses: ModuleStatus[]; workbenchStatuses: WorkbenchStatus[]; adminModuleSettings: AdminModuleSettings | null; draft: AccessDraft }) {
  if (!user) return null;
  const modes = new Map<ModuleId, ModuleMode>(moduleStatuses.map(item => [item.id, item.mode]));
  adminModuleSettings?.modules.forEach(item => modes.set(item.id, item.current_mode));
  const statuses = [...modes].map(([id, mode]) => ({ id, mode }));
  const airesults = adminModuleSettings?.workbenches.find(item => item.id === "airesults")?.current_mode ?? workbenchStatuses.find(item => item.id === "airesults")?.mode ?? "off";
  const running = (id: ModuleId) => (modes.get(id) ?? "off") !== "off" && (id !== "workbench" || airesults !== "off");
  const listOf = (value: AccessDraft) => {
    const items = accessItems(moduleAccess({ ...user, ...value }, statuses), running, value.scope_levels, value.is_system_admin, true);
    return value.is_system_admin || user.is_system_admin ? [{ id: "system-admin", name: "系统管理", on: value.is_system_admin }, ...items] : items;
  };
  const before = listOf(user), after = listOf(draft);
  return { items: after, marks: accessMarks(before, after) };
}

function setScopeLevel(levels: Partial<Record<AccessScope, AccessLevel>>, scopeId: AccessScope, level: AccessLevel | null) { const updated = { ...levels }; if (level === null) delete updated[scopeId]; else updated[scopeId] = level; return updated; }
function formatDate(value: string) { return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)); }

