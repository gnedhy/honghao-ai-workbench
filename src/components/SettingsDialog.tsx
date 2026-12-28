import { setColorMode, useColorMode, type ColorMode } from "../colorMode";
import { setMotion, useMotion } from "../motion";
import {useStaticJson} from '../useStaticJson';
import { BrandIcon } from "./ModelBrand";
import { BrandMark } from "./BrandMark";
import { AccessRoleHelp, ROLE_MATRICES } from "./AccessRoleHelp";
import { UserAvatar } from "./UserAvatar";
import {aiScopes,mcpScopes,moduleAccess,workbenchAllowed} from '../moduleAccess';
import {AccessConfirmDialog,type AccessNoticeText} from './AccessConfirmDialog';
import {accessItems,accessMarks} from './AccessList';
import {PersonalizationSettingsPanel} from '../personalization/Personalization';
import {AIConfigSettings} from './AIConfigSettings';
import {AuditLog} from '../screens/AuditLog';
import type {ChangelogAuthor,ChangelogEntry} from './Changelog';
import { workbenches, workbenchSettings, workbenchLabels } from "../workbenchRegistry";
import {EmptyState, PageState, WorkbenchLoading} from "./WorkbenchLayout";
import { positionWorkbenchDisplayMenu, WorkbenchOptionMenu } from "./WorkbenchMenus";
import { Switch } from "./Switch";
import { TemporaryPassword } from "./TemporaryPassword";
import { toast } from "./Toaster";
import { SegmentedControl } from "./SegmentedControl";
import { DirectoryBar, MemberPreview, PeopleDirectory, PersonHeading, WecomTag, WecomBinding, type PersonRow } from "./DirectoryControls";
import { DiscardChangesDialog, useFadingScrollbars, useExitTransition, useMeasuredContent, useUnloadGuard } from "./Interaction";
import { useSheetMode } from "./sheet";
import { WorkDutyRow, WorkLevelMenu, hasWorkDuties, workRange } from "./WorkAccessRow";
import { ArrowLeft, Archive, ChevronRight, CircleUserRound, ClipboardList, Info, KeyRound, Maximize, Minimize, PanelsTopLeft, PenLine, Rabbit, Server, ToggleRight, Turtle, X } from "lucide-react";
import { Fragment, type ComponentType, type CSSProperties, type ReactNode, useId, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchWorkDuties,
  saveWorkDuties,
  type WorkDuties,
  createAIConfigReader,
  fetchAdminModuleSettings,
  fetchPersonalProfile,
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
  issueTemporaryPassword,
  updateUser,
  updateUserProfile,
  sendAccessNotice,
  testAccessNotice,
  reviseAccessNotice,
  type ServiceConnection,
} from "../api";
import { WORK_ROLE_LABELS, type WorkDutyChoice } from "../types";
import type {
  AccessLevel,
  AccessScope,
  AdminModuleSettings,
  CurrentUser,
  ManagedUser,
  DirectoryStatus,
  ModuleMode,
  ModuleStatus,
  ModuleId,
  WorkbenchId,
  WorkbenchStatus,
} from "../types";
import surfaceStyles from "./WorkbenchSurface.module.css";
import { DepartmentEditor, MembershipFields, OrganizationDirectory, departmentPath } from './OrganizationControls';
import type { DirectoryMember, OrganizationDepartment, DepartmentMembership } from '../types';
import type {ConversationManagementProps} from '../chat/ConversationManagement';
import type {SettingId} from './FeatureSettings';
import {retry} from '../chat/retry';
import {onDemand} from './onDemand';
import { openModal, useBackStep } from "./backStep";

// 这两页打开时才下载；一直下载不到时在原位说明，不影响其他设置
const settingsPage = <P extends object>(load: () => Promise<{ default: ComponentType<P> }>, title: string) => onDemand(() => retry(load).then(module => module.default, () => (() => <PageState error className="settings-state is-error">页面没有加载成功，请刷新后重试。</PageState>) as ComponentType<P>), <WorkbenchLoading local title={title}/>);
const FeatureSettings = settingsPage(() => import('./FeatureSettings'), "正在读取功能模块…");
const ConversationManagement = settingsPage(() => import('../chat/ConversationManagement'), "正在读取会话…");

type SettingsTab = "general" | "conversations" | "features" | "ai-config" | "accounts" | "audit" | "about";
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
    if (element) openModal(element);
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
  const [adminModuleSettings, setAdminModuleSettings] = useState<AdminModuleSettings | null>(null);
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
    Promise.all([loadUsers, fetchAdminModuleSettings(), fetchDepartments(), fetchDirectory()])
      .then(([, loadedModuleSettings, loadedDepartments, loadedDirectory]) => {
        setDepartments(loadedDepartments);
        setDirectory(loadedDirectory);
        setAdminModuleSettings(loadedModuleSettings);
        setLoadState("ready");
      })
      .catch(() => setLoadState("error"));
  }, [isAdmin]);

  const selectedUser = users.find((user) => user.id === selectedUserId) ?? null;
  // 团队工作管哪些部门，和级别一起保存；工作台没启用时读不到，这一行就不显示。
  const [workDuties, setWorkDuties] = useState<WorkDuties | null>(null);
  const [dutyDraft, setDutyDraft] = useState<WorkDutyChoice>({ departments: [], members: [] });
  const savedDuty = JSON.stringify({ departments: workDuties?.people[selectedUserId]?.chosen ?? [], members: workDuties?.people[selectedUserId]?.members ?? [] });
  useEffect(() => { if (isAdmin) void fetchWorkDuties().then(setWorkDuties).catch(() => setWorkDuties(null)); }, [isAdmin, users]);
  useEffect(() => setDutyDraft(JSON.parse(savedDuty)), [selectedUserId, savedDuty]);
  const selectedScopeLevels = JSON.stringify(selectedUser?.scope_levels ?? {});
  const selectedPaused = JSON.stringify(selectedUser?.disabled_workbenches ?? []);

  useEffect(() => {
    setUserAdminDraft(selectedUser?.is_system_admin ?? false);
    setUserAiDraft(selectedUser?.ai_enabled ?? false);
    setPaused(JSON.parse(selectedPaused));
    setUserScopeDraft(JSON.parse(selectedScopeLevels) as Partial<Record<AccessScope, AccessLevel>>);
  }, [selectedUserId, selectedUser?.is_system_admin, selectedUser?.ai_enabled, selectedScopeLevels, selectedPaused]);

  const accessRuntime = { moduleStatuses, moduleRegistryState, workbenchRegistryState, workbenchStatuses: adminModuleSettings?.workbenches.map(w=>({id:w.id,mode:w.current_mode})) ?? workbenchStatuses };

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
  const memberRow = (member: DirectoryMember, labelled: boolean): PersonRow => ({ key: "m:" + member.userid, name: member.name, avatar_id: null, job: member.job_title, group: shortPath(member.department) || "未分配部门", search: member.userid, meta: labelled ? "未开通" : undefined });
  const userRow = (user: ManagedUser, labelled: boolean): PersonRow => {
    return { key: user.id, name: user.display_name, avatar_id: user.avatar_id, job: jobOf(user), search: user.username,
      group: user.is_active && !user.wecom_userid && !(user.is_ai && user.primary_department_id) ? UNBOUND_GROUP : shortPath(departmentPath(departments, user.primary_department_id || null)) || "未分配部门",
      tags: [user.is_ai && "AI", user.is_system_admin && "管理员"].filter((tag): tag is string => Boolean(tag)),
      meta: !user.is_active ? (labelled ? "已停用" : user.left_directory ? "已离开通讯录" : "") : "" };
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
  const filterBar = <div className="directory-filter"><SegmentedControl label="账号筛选" value={activeFilter} options={userFilters} disabled={saving} renderOption={option => <>{option} {filterCount(option)}</>} onChange={changeFilter} /></div>;
  const scopesChanged = !selectedUser ? 0 : [...new Set([...Object.keys(userScopeDraft),...Object.keys(selectedUser.scope_levels)])].filter(id => userScopeDraft[id as AccessScope] !== selectedUser.scope_levels[id as AccessScope]).length;
  const pausesChanged = selectedPaused !== JSON.stringify(paused);
  const dutyChanged = savedDuty !== JSON.stringify(dutyDraft);
  // 改了几项：保存条上写的数字，也用来判断有没有改动
  // 其他管理员的账号只有主管理员能换绑、重新启用；主管理员不能被他人停用。后台同样拦截。
  const adminLocked = Boolean(selectedUser?.is_system_admin && selectedUser.id !== currentUser.id && !currentUser.is_owner);
  const activeLocked = adminLocked && (selectedUser?.is_owner || !selectedUser?.is_active);
  const accessChanges = !selectedUser ? 0 : Number(userAdminDraft !== selectedUser.is_system_admin) + Number(userAiDraft !== Boolean(selectedUser.ai_enabled)) + Number(pausesChanged) + scopesChanged + Number(dutyChanged);
  const accessDirty = accessChanges > 0;
  const dirty = profileDirty || accessDirty;
  const closeProfile = () => { setProfileOpen(false); setProfileDirty(false); setProfileRevision(value => value + 1); };
  const resetDrafts = () => {
    setUserAdminDraft(selectedUser?.is_system_admin ?? false);
    setUserAiDraft(selectedUser?.ai_enabled ?? false);
    setPaused(selectedUser?.disabled_workbenches ?? []);
    setUserScopeDraft(selectedUser?.scope_levels ?? {});
    setDutyDraft(JSON.parse(savedDuty));
    closeProfile();
    setDepartmentEdit(null);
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

  // 保存授权前先弹「确认权限」：按「我的账号」的列表预览改动，可选发企业微信通知。
  const accessPreview = () => accessPreviewOf(selectedUser, { moduleStatuses, workbenchStatuses, adminModuleSettings, dutyChanged, draft: { is_system_admin: userAdminDraft, ai_enabled: userAiDraft, scope_levels: userScopeDraft, disabled_workbenches: paused } });
  const saveUserAccess = async (notice: AccessNoticeText | null) => {
    if (!selectedUser || busy.current || !accessDirty) return false;
    busy.current = true; setSaving(true);
    try {
      const roleChanged = userAdminDraft !== selectedUser.is_system_admin;
      if (dutyChanged) setWorkDuties(await saveWorkDuties(selectedUser.id, dutyDraft));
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

  // 更新日志放大：窗口变大，只留日志。手机本来就是全屏，不提供
  const [logExpanded, setLogExpanded] = useState(false);
  const roomy = logExpanded && tab === "about" && !phone;
  const [disablingUser, setDisablingUser] = useState(false);
  const personalBusy = (value: boolean) => { busy.current = value; setSaving(value); };

  const personalizationNotice = !currentUser.ai_enabled ? "当前账号尚未获得聊天使用权。"
    : moduleRegistryState === "error" ? "暂时无法读取聊天模块状态。"
    : moduleStatuses.some(m => m.id === "chat" && m.mode !== "off") ? "" : "聊天模块未启用，启用后可设置个人指令和记忆。";
  // 分类分三组：通用、管理（仅管理员）、关于。每类前面一个灰色细线图标；右侧状态只在手机列表显示，且只用页面已经拿到的数据，不为它多发请求。
  type NavItem = { id: SettingsTab; label: string; icon: typeof CircleUserRound; status?: string };
  const fontLabel = UI_FONT_SIZES[uiFontSize - 1]?.label;
  const navGroups: { label: string; items: NavItem[] }[] = [
    { label: "通用", items: [
      { id: "general", label: "常规设置", icon: PanelsTopLeft, status: fontLabel && `字号 ${fontLabel}` },
      ...(conversationManagement ? [{ id: "conversations" as const, label: "已归档会话", icon: Archive }] : []),
    ] },
    ...(isAdmin ? [{ label: "管理", items: [
      { id: "features" as const, label: "功能模块", icon: ToggleRight },
      { id: "ai-config" as const, label: "AI 配置", icon: Server },
      { id: "accounts" as const, label: "用户管理", icon: CircleUserRound },
      { id: "audit" as const, label: "审计日志", icon: ClipboardList },
    ] }] : []),
    { label: "关于", items: [
      { id: "about", label: "关于系统", icon: Info, status: serviceConnection.state === "online" ? `v${serviceConnection.health.api_version}` : undefined },
    ] },
  ];
  const navItems = navGroups.flatMap(group => group.items);
  const closeButton = <button className="icon-button settings-close" type="button" aria-label="关闭设置" disabled={saving} onClick={() => requestLeave(exit.close)}><X size={18} /></button>;
  const account = <button className="settings-account" type="button" disabled={saving} onClick={() => requestLeave(onOpenProfile)}>
    <UserAvatar user={currentUser} className="settings-account__avatar" />
    <span className="settings-account__text"><strong>{currentUser.display_name}</strong><span>{isAdmin ? "系统管理员" : currentUser.department ?? "个人资料"}</span></span>
    <ChevronRight className="settings-nav-chevron" size={16} aria-hidden="true" />
  </button>;

  const personOpen = tab === "accounts" && managed && detailOpen;
  const goBack = () => { if (!saving) void requestLeave(() => { resetDrafts(); if (personOpen) setDetailOpen(false); else setStage("list"); }); };
  useBackStep(phone && stage === "detail", goBack);
  useBackStep(phone && stage === "detail" && personOpen, goBack);
  return (
    <dialog inert={exit.closing} ref={modal} className="settings-dialog settings-dialog--admin" data-closing={exit.closing || undefined} data-roomy={roomy || undefined} aria-labelledby="settings-title"
      onKeyDown={event => { if (roomy && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setLogExpanded(false); } }}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!pendingLeave) requestLeave(exit.close); }}
      onMouseDown={event => { if (event.target !== event.currentTarget) return;
      event.preventDefault(); const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestLeave(exit.close); }}>
        {phone ? <header>{stage === "detail" && <button className="icon-button settings-back" type="button" aria-label={personOpen ? "返回名单" : "返回设置分类"} disabled={saving} onClick={goBack}><ArrowLeft size={18} /></button>}<div><h1 id="settings-title">{stage === "detail" ? navItems.find(item => item.id === tab)?.label ?? "系统设置" : "系统设置"}</h1></div>{closeButton}</header> : closeButton}
        <div className="settings-dialog__body" ref={scrollBody} data-stage={phone ? stage : undefined}>
          <nav aria-label="设置分类">
            {phone ? account : <h1 id="settings-title">系统设置</h1>}
            {navGroups.map(group => <div className="settings-nav-group" key={group.label} role="group" aria-label={group.label}>
              <p className="settings-nav-group__label" aria-hidden="true">{group.label}</p>
              {group.items.map(({ id, label, icon: Icon, status }) => <button className={tab === id ? "is-active" : ""} key={id} type="button" disabled={saving} onPointerEnter={id === 'ai-config' ? preloadAIConfig : undefined} onFocus={id === 'ai-config' ? preloadAIConfig : undefined} onClick={() => { if (id !== tab) requestLeave(() => { resetDrafts(); setTab(id); setStage("detail"); }); else setStage("detail"); }}><span><span className="settings-nav-icon" aria-hidden="true"><Icon size={16} strokeWidth={1.75} /></span>{label}</span>{status && <span className="settings-nav-status" aria-hidden="true">{status}</span>}<ChevronRight className="settings-nav-chevron" size={16} aria-hidden="true" /></button>)}
            </div>)}
            {!phone && <div className="settings-nav-footer">{account}</div>}
          </nav>
          <article className={tab === "ai-config" ? "settings-ai-content" : tab === "accounts" ? "settings-accounts-content" : tab !== "general" ? "settings-log-content" : undefined}>
            {departmentToDelete && <DiscardChangesDialog title="删除部门？" description={<>将删除“{departments.find(d => d.id === departmentToDelete)?.name}”。仅可删除没有人员或子部门的空部门。{departmentError && <span role="alert" className="login-error">{departmentError}</span>}</>} cancelLabel="取消" confirmLabel="删除部门" disabled={saving} onCancel={() => { if (!busy.current) { setDepartmentToDelete(null); setDepartmentError(""); } }} onDiscard={async () => { if (busy.current) return; busy.current = true; setSaving(true); setDepartmentError(""); try { await deleteDepartment(departmentToDelete); setDepartmentToDelete(null); showNotice("部门已删除"); try { await refreshOrganization(); } catch { showNotice("部门已删除，列表刷新失败，请重新打开设置"); } } catch (error) { setDepartmentError(error instanceof Error ? error.message : "删除失败，请重试"); } finally { busy.current = false; setSaving(false); } }} />}
            {confirmingAccess && selectedUser && <AccessConfirmDialog key={selectedUser.id} user={selectedUser} department={departmentPath(departments, selectedUser.primary_department_id || null)} items={confirmingAccess.items} marks={confirmingAccess.marks} selfBound={Boolean(users.find(user => user.id === currentUser.id)?.wecom_userid)} onTest={testAccessNotice} onRevise={reviseAccessNotice} onCancel={() => setConfirmingAccess(null)} onConfirm={saveUserAccess} />}
            {disablingUser && selectedUser && <DiscardChangesDialog title="停用这个账号？" cancelLabel="取消" confirmLabel="停用账号" disabled={saving} onCancel={() => setDisablingUser(false)} onDiscard={() => { void toggleUserActive().then(() => setDisablingUser(false)); }}
              description={<><span className="settings-disable-person"><UserAvatar user={selectedUser} className="admin-user-mark"/><span><strong>{selectedUser.display_name}</strong><small>{departmentPath(departments, selectedUser.primary_department_id || null) || "未分配部门"}</small></span></span>会立即退出登录，正在运行的 AI 任务也会停止。<br/>资料和权限都保留，{adminLocked ? "之后只有主管理员能重新启用" : "之后可以重新启用"}。</>} />}
            {pendingLeave && <DiscardChangesDialog onCancel={() => setPendingLeave(null)} onDiscard={() => { const action = pendingLeave; setPendingLeave(null); action(); }} />}
            {tab === "general" && <section className="settings-general">
              <h2>常规设置</h2>
              <div className="settings-card"><AppearanceSetting /><FontSizeSetting value={uiFontSize} onChange={onUiFontSizeChange} /></div>
              <div className="settings-card">{moduleRegistryState === "loading" && currentUser.ai_enabled ? <WorkbenchLoading local title="正在读取个性化设置…"/>
                : personalizationNotice ? <div className="settings-row"><div><strong>个人记忆和个人指令</strong><p>{personalizationNotice}</p></div></div>
                : <PersonalizationSettingsPanel key={currentUser.id} ownerId={currentUser.id} onBusy={personalBusy}/>}</div>
            </section>}
            {tab === 'ai-config' && isAdmin && <AIConfigSettings reader={aiConfigReader} key={currentUser.id} users={users} onBusy={value => {busy.current=value;setSaving(value);}} onGuardChange={guard => {aiLeaveGuard.current=guard;}}/>}
            {tab === 'conversations' && (conversationManagement?<ConversationManagement {...conversationManagement} ownerId={currentUser.id} onBusy={personalBusy}/>:<PageState>会话模块当前不可用。</PageState>)}
            {(tab === "features" || tab === "accounts") && loadState === "loading" && <WorkbenchLoading local title="正在读取管理数据…" />}
            {(tab === "features" || tab === "accounts") && loadState === "error" && <PageState error className="settings-state is-error">管理数据暂时无法读取，请稍后重试。</PageState>}
            {tab === "features" && loadState === "ready" && adminModuleSettings && <FeatureSettings settings={adminModuleSettings} onModeChange={saveMode} onNotice={showNotice}/>}
            {tab === "accounts" && loadState === "ready" && <section className="admin-settings-section" data-person={personOpen || undefined}>
              {!directory?.configured && <div className="admin-section-heading"><div><h2>用户管理</h2><p>{managed ? "人员和部门来自企业微信通讯录，在这里管理账号的访问与操作权限。" : "管理账号资料、工作台访问与操作权限。"}</p></div></div>}
              {directory && <DirectoryBar status={directory} sync={syncDirectory} disabled={saving} onBusy={value => { busy.current = value; setSaving(value); }} onNotice={showNotice} onSynced={async () => { try { await refreshOrganization(); } catch { showNotice("通讯录已同步，列表刷新失败，请重新打开设置"); } }} />}
              <div className="admin-split" data-view={managed ? (detailOpen ? "detail" : "list") : undefined}>
                {managed ? <PeopleDirectory rows={personRows} searchRows={searchRows} order={groupOrder} selectedKey={activeFilter === "未开通" ? (selectedMember ? "m:" + selectedMember.userid : "") : selectedUserId} disabled={saving} toolbar={filterBar} emptyTitle={activeFilter === "未开通" ? "通讯录成员都已开通账号" : activeFilter === "已停用" ? "没有停用的账号" : "还没有开通的账号"} onSelect={selectPerson} />
                : <OrganizationDirectory departments={departments} users={listedUsers} selectedId={departmentEdit ? '' : selectedUserId} disabled={saving}
                  toolbar={filterBar}
                  onSelect={id => { if (id !== selectedUserId || departmentEdit) requestLeave(() => { resetDrafts(); setSelectedUserId(id); }); }}
                  onDepartment={(id, parent) => requestLeave(() => { resetDrafts(); setDepartmentEdit({ id, parent }); })}
                  onDelete={id => requestLeave(() => { resetDrafts(); setDepartmentToDelete(id); })}
                  renderUser={user => <><span className="org-user-name"><strong title={user.display_name}>{user.display_name}</strong>{user.is_ai && <span className="org-person-tag" title="AI 使用的账号">AI</span>}{user.is_system_admin && <span className="org-person-tag" title="系统管理员">管理员</span>}</span><i data-active={user.is_active}>{user.is_active ? "启用" : "停用"}</i></>} />}
                <div className="admin-detail-panel">{selectedMember ? <MemberPreview key={selectedMember.userid} member={selectedMember} department={shortPath(selectedMember.department)} disabled={saving} open={() => openWecomAccount(selectedMember.userid)} onBusy={value => { busy.current = value; setSaving(value); }} onOpened={async opened => { setUsers(current => [...current.filter(user => user.id !== opened.id), opened]); setUserFilter("已开通"); setSelectedMemberId(""); setSelectedUserId(opened.id); setDetailOpen(true); showNotice("账号已开通，可以设置权限"); try { await refreshOrganization(); } catch { showNotice("账号已开通，列表刷新失败，请重新打开设置"); } }} /> : managed && activeFilter === "未开通" ? <EmptyState icon={CircleUserRound} className="settings-state" title={unopened.length ? "选择成员查看详情" : "通讯录成员都已开通账号"} /> : departmentEdit ? <DepartmentEditor key={(departmentEdit.id || "new") + ":" + departmentEdit.parent} departments={departments} {...departmentEdit} disabled={saving} onDirty={setProfileDirty} onSaving={value => { busy.current = value; setSaving(value); }} onCancel={resetDrafts} onSaved={async () => { resetDrafts(); showNotice("部门已保存"); try { await refreshOrganization(); } catch { showNotice("部门已保存，列表刷新失败，请重新打开设置"); } }} /> : selectedUser ? <>
                  <PersonHeading user={selectedUser} detail={[managed && jobOf(selectedUser), shortPath(departmentPath(departments, selectedUser.primary_department_id || null)) || "未分配部门"].filter(Boolean).join(" · ")} status={selectedUser.is_active ? undefined : "已停用"}>
                    {selectedUser.is_ai && <span className="ui-meta-tag" title="AI 使用的账号">AI</span>}
                    {managed && selectedUser.wecom_userid && <WecomTag userid={selectedUser.wecom_userid} />}
                    {!profileOpen && !(managed && selectedUser.wecom_userid) && <button className="admin-edit-pencil" type="button" aria-label={managed && !selectedUser.is_ai ? "编辑姓名" : "编辑资料与部门"} title={managed && !selectedUser.is_ai ? "编辑姓名" : "编辑资料与部门"} disabled={saving} onClick={() => requestLeave(() => { resetDrafts(); setProfileOpen(true); })}><PenLine size={14} /></button>}
                  </PersonHeading>
                  <div className="admin-user-scroll" key={selectedUser.id} tabIndex={0} role="region" aria-label="账号资料与访问权限">
                  {profileOpen && <UserProfileEditor managed={managed && !selectedUser.is_ai} departments={departments} key={selectedUser.id + ":" + profileRevision} user={selectedUser} disabled={saving} onDirty={setProfileDirty} onSaving={value => { busy.current = value; setSaving(value); }} onCancel={closeProfile} onSaved={updated => { setUsers(current => current.map(user => user.id === updated.id ? updated : user)); if (updated.id === currentUser.id) onUserChanged(updated); closeProfile(); showNotice("资料已保存"); }} />}
                  {!profileOpen && <>{directory && managed && !selectedUser.is_ai && <WecomBinding key={selectedUser.id + ":wecom"} user={selectedUser} status={directory} bind={userid => bindWecomMember(selectedUser.id, userid)} disabled={saving || adminLocked} onBusy={value => { busy.current = value; setSaving(value); }} onChanged={wecomChanged} />}
                  <fieldset className="admin-edit-fields" disabled={saving}>
                    <AccountAccessEditor key={selectedUser.id} paused={paused} onPause={setPaused} runtime={accessRuntime} isSystemAdmin={userAdminDraft} aiEnabled={userAiDraft} onAiChange={setUserAiDraft} scopeLevels={userScopeDraft} onAdminChange={setUserAdminDraft} onScopeLevelChange={(scopeId, level) => setUserScopeDraft(current => setScopeLevel(current, scopeId, level))} disabledAdmin={selectedUser.id === currentUser.id || !currentUser.is_owner} userId={selectedUser.id} duties={workDuties} duty={dutyDraft} onDuty={setDutyDraft} />
                  </fieldset>
                  <h4 className="settings-section-label" id="account-status-title">账号</h4><section aria-labelledby="account-status-title" className="settings-card">
                    <div className="settings-row"><div><strong>登录方式</strong></div><div className="login-methods">{selectedUser.wecom_userid && <WecomTag userid={selectedUser.wecom_userid} />}{(directory?.configured ? selectedUser.is_system_admin || selectedUser.is_ai : selectedUser.source !== "wecom") && <span className="ui-meta-tag" title="用账号名和密码登录"><KeyRound size={14} strokeWidth={1.75} aria-hidden="true" /><span>账号 {selectedUser.username}</span></span>}{directory?.configured && !selectedUser.wecom_userid && !selectedUser.is_system_admin && !selectedUser.is_ai && <span className="ui-meta-tag">绑定企业微信后才能登录</span>}</div></div>
                    {currentUser.is_owner && selectedUser.id !== currentUser.id && selectedUser.is_active && (!directory?.configured || selectedUser.is_system_admin || selectedUser.is_ai) && <TemporaryPassword key={selectedUser.id} user={selectedUser} disabled={saving} issue={() => issueTemporaryPassword(selectedUser.id)} />}
                    <div className="settings-row"><div><strong>{selectedUser.is_active ? "停用账号" : "启用账号"}</strong><p>{selectedUser.id === currentUser.id ? "当前登录账号不可停用" : activeLocked ? (selectedUser.is_active ? "主管理员账号不可停用" : "管理员账号只能由主管理员启用") : adminLocked ? "停用后立即退出登录，只有主管理员能重新启用" : selectedUser.is_active ? "停用后立即退出登录，资料和权限保留" : selectedUser.left_directory ? "已不在通讯录，同步时自动停用。资料和权限保留" : "启用后恢复原有的权限"}</p></div><button className={selectedUser.is_active ? "secondary-button account-disable-button" : "secondary-button"} type="button" aria-label={selectedUser.is_active ? "停用账号" : "启用账号"} disabled={saving || selectedUser.id === currentUser.id || activeLocked} onClick={() => { if (selectedUser.is_active) setDisablingUser(true); else void toggleUserActive(); }}>{selectedUser.is_active ? "停用" : "启用"}</button></div>
                  </section></>}
                  </div>
                  {accessDirty && <div className="admin-save-bar"><span role="status">{accessChanges} 项权限未保存</span><button className="secondary-button" type="button" disabled={saving} onClick={resetDrafts}>取消</button><button className="primary-button" type="button" disabled={saving} onClick={() => setConfirmingAccess(accessPreview())}>保存授权</button></div>}
                </> : <EmptyState icon={CircleUserRound} className="settings-state" title="选择账号查看详情"/>}</div>
              </div>
            </section>}
            {tab === "audit" && <AuditLog />}
            {tab === "about" && <AboutSystem key={currentUser.id} ownerId={currentUser.id} connection={serviceConnection} phone={phone} roomy={roomy} onRoomy={setLogExpanded} />}
          </article>
        </div>
    </dialog>
  );
}

function AboutSystem({ connection, ownerId, phone, roomy, onRoomy }: { connection: ServiceConnection; ownerId: string; phone: boolean; roomy: boolean; onRoomy: (value: boolean) => void }) {
  const timeline = useRef<HTMLOListElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const wasRoomy = useRef(roomy);
  // 放大和收回时每行字数会变：记住正在看的那一条，窗口变化过程中让它停在原来的位置
  const anchor = useRef<{ element: Element; offset: number; until: number } | null>(null);
  const remember = () => {
    const list = timeline.current;
    if (!list) return;
    const top = list.getBoundingClientRect().top;
    const element = list.scrollTop > 0 && [...list.querySelectorAll(".changelog-items > li, .changelog-group")].find(item => item.getBoundingClientRect().top >= top);
    anchor.current = element ? { element, offset: element.getBoundingClientRect().top - top, until: performance.now() + 600 } : null;
  };
  useEffect(() => {
    const list = timeline.current!;
    const observer = new ResizeObserver(() => {
      const kept = anchor.current;
      if (kept && performance.now() < kept.until) list.scrollTop += kept.element.getBoundingClientRect().top - list.getBoundingClientRect().top - kept.offset;
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  // 按 Esc 收回时按钮没被点过，焦点同样回到放大按钮
  useEffect(() => { if (wasRoomy.current !== roomy) { wasRoomy.current = roomy; toggle.current?.focus({ preventScroll: true }); } }, [roomy]);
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
      .then(value => {if (!controller.signal.aborted) setHarnessVersion(value.status === 'configured' && typeof value.version === 'string' ? `v${value.version}` : value.reason === 'runtime_not_configured' ? '未配置' : '未连接');})
      .catch(() => {if (!controller.signal.aborted) setHarnessVersion('未连接');});
    return () => controller.abort();
  }, [ownerId]);
  const health = connection.state === "online" ? connection.health : null;
  const label = roomy ? "收回更新日志" : "放大更新日志", Icon = roomy ? Minimize : Maximize;
  return <section className="settings-about" onKeyDownCapture={event => { if (event.key === "Escape" && roomy) remember(); }}>
    <h2>{roomy ? "更新日志" : "关于系统"}</h2>
    <div className="settings-about-info">
      <BrandMark/>
      <div><strong>AI小组</strong><span><em className="about-released">{released && <>最近更新 {released}</>}</em>
        {/^v\d/.test(harnessVersion) ? <span className="about-harness"><span>集成</span><BrandIcon brand="codex" size={14}/>Codex Harness<small>{harnessVersion.slice(1)}</small></span> : <span>AI Harness {harnessVersion}</span>}</span></div>
      <span className="about-version">{health ? `v${health.api_version}` : "未连接"}</span>
    </div>
    <div className="settings-about-log"><h3 className="settings-section-label">更新日志</h3>
      {!phone && <button ref={toggle} className="icon-button" type="button" aria-label={label} data-tooltip={roomy ? "收回" : "放大"} onClick={() => { remember(); onRoomy(!roomy); }}><Icon size={16} strokeWidth={1.75}/></button>}</div>
    <ol ref={timeline} className="settings-timeline" tabIndex={0} aria-label="更新日志">{changelog ?? <li style={{display: 'block'}}>{!logError?<WorkbenchLoading local title="正在读取更新日志…"/>:<PageState error={logError} className="settings-state"><p>{logError ? '更新日志暂时无法读取。' : '正在读取更新日志…'}</p>{logError && <button type="button" className="secondary-button" onClick={() => window.location.reload()}>重新加载页面</button>}</PageState>}</li>}</ol>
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

function AccountAccessEditor({ runtime, paused, onPause, isSystemAdmin, aiEnabled, onAiChange, scopeLevels, onAdminChange, onScopeLevelChange, disabledAdmin = false, userId, duties, duty, onDuty }: {
  userId: string; duties: WorkDuties | null; duty: WorkDutyChoice; onDuty: (choice: WorkDutyChoice) => void;
  paused: WorkbenchId[]; onPause: (ids: WorkbenchId[]) => void;
  runtime: AccessRuntime; isSystemAdmin: boolean; aiEnabled: boolean; onAiChange: (value: boolean) => void; scopeLevels: Partial<Record<AccessScope, AccessLevel>>;
  onAdminChange: (value: boolean) => void; onScopeLevelChange: (scopeId: AccessScope, level: AccessLevel | null) => void; disabledAdmin?: boolean;
}) {
  const showKnowledge = runtime.moduleRegistryState === "ready" && runtime.moduleStatuses.some(item => item.id === "knowledge" && item.mode === "active");
  const enabled = (id: WorkbenchId) => !paused.includes(id) && (isSystemAdmin || !!scopeLevels[id]);
  // 面板走顶层（side），不然会被可折叠分组的 overflow 裁掉；AI成果共享的级别是业务角色：提报／评审／管理
  const levelMenu = (id: AccessScope) => <WorkbenchOptionMenu label="业务权限" side="right" value={String(scopeLevels[id] || 0)}
    options={[...ACCESS_LEVELS.map(level=>({value:String(level.id),label:id === "airesults" ? AIRESULTS_ROLE_LABELS[level.id] : level.label}))]}
    onSelect={value=>onScopeLevelChange(id,Number(value) as AccessLevel || null)}/>;
  const [branches, setBranches] = useState<Partial<Record<AccessScope, boolean>>>({});
  const workbenchRow = (id: WorkbenchId) => {
    const label = workbenchLabels[id];
    const checked = enabled(id);
    const running = runtime.moduleStatuses.find(item=>item.id==="workbench")?.mode === "active"
      ? runtime.workbenchStatuses.find(item => item.id === id)?.mode : "off";
    if (runtime.moduleRegistryState === "ready" && runtime.workbenchRegistryState === "ready" && running !== "active" && running !== "prototype") return null;
    const state = running === "active" ? "" : running === "prototype" ? "工作台原型" : "工作台未启用";
    if (id === "workmanagement") {
      const work = { level: scopeLevels.workmanagement ?? 2, duties, userId, choice: duty } as const;
      const row = (trigger: ReactNode) => <div className="permission-toggle-row"><span>{trigger}<AccessRoleHelp matrix={ROLE_MATRICES.workmanagement} current={checked ? WORK_ROLE_LABELS[work.level] : undefined} /><small>{checked ? workRange(work) : state}</small></span>
        <div className="account-workbench-controls">{checked && <WorkLevelMenu level={work.level} onSelect={level => { onScopeLevelChange(id, level); if (level !== work.level) onDuty({ departments: [], members: [] }); }} />}
          <Switch aria-label={label+"使用权"} aria-checked={checked} onClick={() => {
            // 第一次打开时，按通讯录的职位和负责人先带出层级。
            if (!checked && !scopeLevels[id]) onScopeLevelChange(id, (userId && duties?.people[userId]?.suggested) || 2);
            onPause(checked ? [...paused,id].sort() : paused.filter(key=>key!==id));
          }}/></div></div>;
      return checked && hasWorkDuties(work) ? <PluginBranch key={id} label={label} open={branches[id] ?? true} onOpen={open => setBranches(current => ({ ...current, [id]: open }))} row={row}><WorkDutyRow {...work} onChange={onDuty} /></PluginBranch>
        : <Fragment key={id}>{row(label)}</Fragment>;
    }
    return <div className="permission-toggle-row" key={id}><span>{label}{id === "airesults" && <AccessRoleHelp matrix={ROLE_MATRICES.airesults} current={isSystemAdmin ? "管理" : checked && scopeLevels[id] ? AIRESULTS_ROLE_LABELS[scopeLevels[id]!] : undefined} />}<small>{state}</small></span>
      <div className="account-workbench-controls">{checked && !isSystemAdmin && levelMenu(id)}
        <Switch aria-label={label+"使用权"} aria-checked={checked} onClick={()=>{
          if (!checked && !isSystemAdmin && !scopeLevels[id]) onScopeLevelChange(id,2);
          onPause(checked ? [...paused,id].sort() : paused.filter(key=>key!==id));
        }}/></div></div>;
  };
  // 上级开关带着下级一起开关，并展开或收起，让管理员看到改了哪些
  const branchProps = (scope: AccessScope) => ({ open: !!branches[scope], onOpen: (open: boolean) => setBranches(current => ({ ...current, [scope]: open })) });
  const cascade = (scope: 'plugins' | 'mcp', on: boolean) => {
    const below = (scope === 'plugins' ? ['skills', 'mcp', ...mcpScopes] as const : mcpScopes).filter(item => aiRow(item));
    for (const item of [scope, ...below]) if (on !== !!scopeLevels[item]) onScopeLevelChange(item, on ? 2 : null);
    setBranches(current => ({ ...current, [scope]: on, ...(scope === 'plugins' && { mcp: on }) }));
  };
  const aiRow = (scope:'chat'|keyof typeof aiScopes, children?: ReactNode, name?: string, included?: string) => {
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
    const note = (status || (included && !branches[scope as AccessScope])) && <small>{status || included}</small>;
    return children ? <PluginBranch label={label} {...branchProps(scope as AccessScope)} row={trigger => <div className="permission-toggle-row"><span>{trigger}{note}</span>{control}</div>}>{children}</PluginBranch>
      : <label key={scope} className="permission-toggle-row"><span>{label}{note}</span>{control}</label>;
  };
  const workbenchIds = (['airesults', 'workmanagement'] as const).filter(id => workbenchRow(id));
  const workbenchRows = workbenchIds.map(workbenchRow);
  // 收起时写明里面开了哪几项，知识带上级别；展开后逐项都看得到，就不写
  const listOf = (ids: AccessScope[]): string => ids.filter(scope => scopeLevels[scope] || scope === 'knowledge' && isSystemAdmin).map(scope => scope === 'library' ? '文件' : scope === 'knowledge' ? `知识（${isSystemAdmin ? '管理' : ACCESS_LEVELS.find(level => level.id === scopeLevels.knowledge)?.label}）`
    : scope === 'mcp' ? '连接器' : aiScopes[scope as keyof typeof aiScopes]).join('、');
  const partOf = (ids: AccessScope[]) => { const on = ids.filter(scope => scopeLevels[scope]).length; return ids.length > 1 && on < ids.length ? `${on} / ${ids.length} 项已授权` : undefined; };
  const mcpRows = mcpScopes.filter(scope => aiRow(scope));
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
  const libraryChangeable = libraryIds.filter(scope => !(scope === 'knowledge' && isSystemAdmin));
  const libraryRow = libraryIds.length > 0 && <PluginBranch key="library" label="资料库" {...branchProps("library")} row={trigger => <div className="permission-toggle-row"><span>{trigger}{!branches.library && listOf(libraryIds) && <small>{listOf(libraryIds)}</small>}</span>
      {libraryChangeable.length > 0 && <Switch aria-label="资料库使用权" aria-checked={libraryAllOn} onClick={() => { branchProps("library").onOpen(!libraryAllOn); libraryChangeable.forEach(scope => libraryAllOn ? onScopeLevelChange(scope, null) : !scopeLevels[scope] && onScopeLevelChange(scope, 2)); }}/>}</div>}>
      {fileRow}{knowledgeRow}
    </PluginBranch>;
  // 连接器按 MCP、CLI 分类，小标题下一行一个服务，没有服务时写在标题右侧；总开关一开全开、一关全关
  const connectorGroups = <>
    <div className="access-connector-group" role="group" aria-label="MCP"><h4>MCP{!mcpRows.length && <small>还没有可用的服务</small>}</h4>{mcpRows.length > 0 && <div className="plugin-children">{mcpRows.map(scope => aiRow(scope))}</div>}</div>
    <div className="access-connector-group" role="group" aria-label="CLI"><h4>CLI<small>还没有接入</small></h4></div>
  </>;
  const moduleRows = [aiRow('chat'), aiRow('tasks'), libraryRow, aiRow('plugins', <>
          {aiRow('skills')}{aiRow('mcp', connectorGroups, undefined, listOf([...mcpRows]))}
        </>, undefined, listOf([...pluginChildren]))].filter(Boolean);
  const ready = runtime.moduleRegistryState === "ready" && runtime.workbenchRegistryState === "ready";
  return <div className="scope-access-editor" role="group" aria-label="访问权限">
      <div className="settings-card"><div className="settings-row"><div><strong>系统管理员</strong><p>可管理账号、功能模块和审计日志</p></div><Switch aria-label="系统管理员" aria-checked={isSystemAdmin} disabled={disabledAdmin} onClick={() => onAdminChange(!isSystemAdmin)} /></div></div>
      {moduleRows.length > 0 && <section aria-label="功能"><h4 className="settings-section-label">功能</h4>
        <div className="settings-card">{moduleRows.map((row, index) => <Fragment key={index}>{row}</Fragment>)}</div></section>}
      {workbenchRows.length > 0 && <section aria-label="工作台"><h4 className="settings-section-label">工作台</h4>
        <div className="settings-card">{workbenchRows}</div></section>}
      {ready && !moduleRows.length && !workbenchRows.length && <p className="settings-availability-note">目前没有启用的功能模块或工作台；启用后可在这里按账号授权。</p>}
      {!ready && <p role="status">模块状态{runtime.moduleRegistryState === "error" || runtime.workbenchRegistryState === "error" ? "读取失败" : "读取中"}，请稍后刷新。</p>}
    </div>;
}

function FontSizeSetting({ value, onChange }: { value: UiFontSize; onChange: (size: UiFontSize) => void }) {
  const selected = UI_FONT_SIZES[value - 1];
  return <div className="settings-row">
    <div><strong id="ui-font-size-title">界面字号</strong><p>{selected.label}</p></div>
    <div className="ui-font-control"><span aria-hidden="true">A</span>
      <span className="ui-font-slider" style={{ "--ui-font-step": (value - 1) / 4 } as CSSProperties}><input className="ui-font-range" type="range" min="1" max="5" step="1" value={value} aria-labelledby="ui-font-size-title" aria-valuetext={selected.label} onChange={event => onChange(Number(event.currentTarget.value) as UiFontSize)}/></span>
      <span aria-hidden="true">A</span></div>
  </div>;
}


const COLOR_MODES: { id: ColorMode; label: string }[] = [{ id: "light", label: "浅色" }, { id: "dark", label: "深色" }, { id: "system", label: "跟随系统" }];

/** 小画面画的是工作台缩略，不随当前外观变，所以颜色写死。依次为底、侧栏、深条、浅条、线 */
const LOOKS = {
  light: ["var(--look-base, #F4F4F5)", "var(--look-side, #E7E7EA)", "#C6C6CC", "#DADADE", "#DEDEE2"], // ds-allow: 外观预览的固定颜色
  dark: ["#19191C", "#141416", "#66666F", "#38383E", "#34343A"], // ds-allow: 外观预览的固定颜色
};
const BRAND = "rgb(var(--c-primary))";

function LookPicture({ look: [base, side, strong, soft, line] }: { look: string[] }) {
  return <><rect width="224" height="112" fill={base}/><rect width="54" height="112" fill={side}/><rect x="53" width="1" height="112" fill={line}/><rect x="10" y="12" width="11" height="11" rx="3" fill={BRAND}/>
    {[32, 24, 29, 20].map((width, index) => <rect key={index} x="10" y={34 + index * 12} width={width} height="4" rx="2" fill={index ? soft : strong}/>)}
    <rect x="158.5" y="14.5" width="51" height="12" rx="4.5" fill={side} stroke={line}/><rect x="68" y="42" width="98" height="4" rx="2" fill={strong}/><rect x="68" y="53" width="78" height="4" rx="2" fill={soft}/>
    <rect x="68.5" y="80.5" width="141" height="17" rx="5.5" fill="none" stroke={soft}/><rect x="76" y="87.5" width="38" height="3" rx="1.5" fill={soft}/><rect x="195" y="84" width="10" height="10" rx="3" fill={strong}/></>;
}

/** 界面动画的两格：兔子是开，乌龟是关；点哪一格都切到另一边 */
const MOVING = ["开", "关"] as const;
function AppearanceSetting() {
  const mode = useColorMode(), moving = useMotion() !== "less";
  const light = <LookPicture look={LOOKS.light}/>, dark = <LookPicture look={LOOKS.dark}/>;
  return <div className="ui-look"><header><strong id="ui-look-title">外观</strong>
      <span data-tooltip={`界面动画：${moving ? "开" : "关"}`} data-tooltip-tap="brief"><SegmentedControl label="界面动画" value={moving ? "开" : "关"} options={MOVING} onChange={() => setMotion(moving ? "less" : "standard")}
        renderOption={option => <span>{option === "开" ? <Rabbit size={16} strokeWidth={1.75} aria-hidden="true"/> : <Turtle size={16} strokeWidth={1.75} aria-hidden="true"/>}<span className="sr-only">{option}</span></span>}/></span></header>
    <div role="group" aria-labelledby="ui-look-title">{COLOR_MODES.map(({ id, label }) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => setColorMode(id)}>
      <svg viewBox="0 0 224 112" aria-hidden="true">{id !== "dark" && light}{id === "dark" ? dark : id === "system" && <g style={{ clipPath: "inset(0 0 0 50%)" }}>{dark}</g>}</svg>{label}</button>)}</div>
  </div>;
}

type AccessDraft = Pick<ManagedUser, "is_system_admin" | "ai_enabled" | "scope_levels" | "disabled_workbenches">;
/** 「确认权限」的预览：用「我的账号」的同一套开通判断，比较保存前后的列表。 */
function accessPreviewOf(user: ManagedUser | null, { moduleStatuses, workbenchStatuses, adminModuleSettings, draft, dutyChanged }: { moduleStatuses: ModuleStatus[]; workbenchStatuses: WorkbenchStatus[]; adminModuleSettings: AdminModuleSettings | null; draft: AccessDraft; dutyChanged: boolean }) {
  if (!user) return null;
  const modes = new Map<ModuleId, ModuleMode>(moduleStatuses.map(item => [item.id, item.mode]));
  adminModuleSettings?.modules.forEach(item => modes.set(item.id, item.current_mode));
  const statuses = [...modes].map(([id, mode]) => ({ id, mode }));
  const benches = workbenches.map(({ id }) => id).filter(id => (adminModuleSettings?.workbenches.find(item => item.id === id)?.current_mode ?? workbenchStatuses.find(item => item.id === id)?.mode ?? "off") !== "off");
  const running = (id: ModuleId) => (modes.get(id) ?? "off") !== "off";
  const listOf = (value: AccessDraft) => {
    const items = accessItems(moduleAccess({ ...user, ...value }, statuses), running, value.scope_levels, value.is_system_admin,
      Object.fromEntries(benches.map(id => [id, workbenchAllowed({ ...user, ...value }, id)])), true);
    return value.is_system_admin || user.is_system_admin ? [{ id: "system-admin", name: "系统管理", on: value.is_system_admin }, ...items] : items;
  };
  const before = listOf(user), after = listOf(draft);
  const marks = accessMarks(before, after), work = after.find(item => item.id === "workmanagement");
  if (dutyChanged && work?.on && !marks.workmanagement) marks.workmanagement = { kind: "changed", note: `${work.role}，范围有调整` };
  return { items: after, marks };
}

function setScopeLevel(levels: Partial<Record<AccessScope, AccessLevel>>, scopeId: AccessScope, level: AccessLevel | null) { const updated = { ...levels }; if (level === null) delete updated[scopeId]; else updated[scopeId] = level; return updated; }
function formatDate(value: string) { return new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)); }

