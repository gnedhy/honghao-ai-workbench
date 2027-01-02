import type {WorkDuties} from "./types";
import type { AIAdminUsage, AccessLevel, AccessScope, AdminModuleSetting, AdminModuleSettings, AdminWorkbenchSetting, AuditPage, Conversation, ConversationMessage, CurrentUser, ConversationUpdate, ManagedUser, ModuleMode, ModuleStatus, Project, RuntimeEnvironment, ModuleId, TaskItem, WorkbenchId, WorkbenchStatus } from "./types";

export type ServiceHealth = {
  status: "ok";
  service: string;
  api_version: string;
  environment: RuntimeEnvironment | null;
};

export type AIRates = {input: number | string; cache: number | string; output: number | string};
/** periods 是北京时间工作日的高峰时段，按当天第几分钟计；空数组表示全天同价。official 等三项由服务器同步时写入。 */
export type AIPricingRule = {auto: boolean; periods: number[][]; idle_ratio: string; official: (AIRates & {periods: number[][]; idle_ratio: string}) | null; synced_at: string | null; failed_at: string | null};
export type AIModelSettings = {
  pricing: Record<string, AIPricingRule>;
  default_model: string; default_effort: string; enabled_models: string[]; allowed_efforts: string[];
  validated_models?: string[];
  prices: Record<string, AIRates>;
};
export type AIBudgetSettings = {company_monthly_cny: number | string | null; user_monthly_cny: number | string | null; user_overrides: Record<string, number | string | null>};
export type AIConcurrencySettings = {queue_timeout_seconds: number};
export type AIConfigValues = {models: AIModelSettings; budget: AIBudgetSettings; concurrency: AIConcurrencySettings};
export type AIConfigSection = keyof AIConfigValues;
export type AIConfig = {[K in AIConfigSection]: {revision: number; value: AIConfigValues[K]; updated_at?: string; pricing_source?: string}} & {
  credential: {configured: boolean; last_four?: string | null}; runtime: {status: string; version: string};
  model_capabilities: {id: string; name: string; validated: boolean; supports_images?: boolean; context_window: number; provider_max_output_tokens: number; output_tokens: number; auto_compact_tokens: number; efforts: string[]}[];
};
export type {AIAdminUsage, AIUsageTotals} from './types';
export type AIRunSummary = {id:string; owner_id:string; owner_name:string; title:string|null; work:boolean; status:TaskItem['status']; phase:string; native_status:string|null; stop_requested:number; queued_at:string|null; started_at:string|null; ended_at:string|null};
export type AIQueueState = {running:number; queued:number; waiting:number; items:AIRunSummary[]; recent:AIRunSummary[]; hours:{at:string; total:number; failed:number}[]};
export const fetchAdminAIConfig = (signal?: AbortSignal) => fetchJson<AIConfig>("/api/admin/ai-config", {signal});
// This reader lives only as long as one administrator's settings dialog.
export function createAIConfigReader() {
  let entry: {request: Promise<AIConfig>; controller: AbortController; value?: AIConfig; expires: number} | undefined;
  const snapshot = () => entry && Date.now() < entry.expires ? entry.value : undefined;
  return {
    snapshot,
    read() {
      if (entry && Date.now() < entry.expires) return entry.request;
      const controller = new AbortController();
      const request = fetchAdminAIConfig(controller.signal);
      entry = {request, controller, expires: Infinity};
      void request.then(value => {
        if (entry?.request !== request) return;
        entry.value = value;
        entry.expires = Date.now() + 30_000;
      }, () => {if (entry?.request === request) entry = undefined;});
      return request;
    },
    clear() {entry?.controller.abort(); entry = undefined;},
  };
}
export const saveAdminAIConfig = <K extends AIConfigSection>(section: K, revision: number, value: AIConfigValues[K]) => fetchJson<AIConfig[K]>(`/api/admin/ai-config/${section}`, workspaceJson('PUT', {revision, value}));
export const saveAICredential = (key: string) => fetchJson<AIConfig['credential']>("/api/admin/ai-config/credential", workspaceJson('POST', {key}));
export const testAIConnection = (model: string) => fetchJson<{ok: boolean; model: string}>("/api/admin/ai-config/test", workspaceJson('POST', {model}));
export const fetchAdminAIUsage = (signal?: AbortSignal) => fetchJson<AIAdminUsage>("/api/admin/ai-usage", {signal});
export const fetchAdminAIQueue = (signal?: AbortSignal, recent = 5) => fetchJson<AIQueueState>(`/api/admin/ai-queue?recent=${recent}`, {signal});
export const syncAIPrices = () => fetchJson<AIConfig['models'] & {synced: boolean; changed: boolean}>("/api/admin/ai-config/prices/sync", workspaceJson('POST', {}));

export type ServiceConnection =
  | { state: "checking" }
  | { state: "online"; health: ServiceHealth }
  | { state: "offline" };

export type ConversationExecution = {
  plan?:string|null;
  memories?:import('./types').MemoryUpdate[]|null;
  chats?:import('./types').PastChat[]|null;
  execution_mode?:import("./types").ExecutionMode;
  question?:{id:string;can_remember?:boolean;questions:{id:string;header:string;question:string;options?:{label:string;description:string}[]|null}[]}|null;
  goal?:{objective:string;status:string}|null;
  id: string; conversation_id: string; input_message_id: string; task_id: string | null;
  status: "queued" | "running" | "waiting" | "completed" | "stopped" | "failed" | "blocked";
  phase: "queued" | "starting" | "generating" | "ended"; output: string; event_seq: number;
  stop_requested: number; stop_reason: string | null; runtime_version: string;
  started_at:string|null; queued_at?:string|null; model?:string;effort?:string; ended_at:string|null;
  conversation?:Conversation;
  task_title?:string|null;
  progress?:{seq:number;kind:'message'|'tool'|'status';id?:string;text:string;label?:string;detail?:string;answers?:{label:string;value:string;note?:string;skipped?:boolean}[]|null;references?:import('./types').WebReference[];replace?:boolean}[];
  thinking_summary?:string; thinking_started?:boolean;
  context_usage?:{used_tokens:number;window_tokens:number;auto_compact_tokens:number}|null;
  configured_auto_compact_tokens?:number;
  context_compacting?:boolean|null;
  activity?:{seq:number;at:string|null;status:ConversationExecution['status'];phase:ConversationExecution['phase'];thinking?:boolean;model_stream_started?:boolean}[];
};
export const workspaceHeaders=(actor?:string|null):Record<string,string> => actor?{'X-Workspace-Actor':actor}:{};
export function workspaceRead(signal?: AbortSignal, actor?: string) {
  return {signal, headers: workspaceHeaders(actor)};
}
export function workspaceJson(method: string, value: unknown, actor?: string | null): RequestInit {
  return {method, headers: {'Content-Type':'application/json', ...workspaceHeaders(actor)}, body: JSON.stringify(value)};
}
export const fetchExecution = (conversation: string, message: string, signal?: AbortSignal, actor?:string) =>
  fetchJson<ConversationExecution | null>(`/api/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(message)}/execution`, workspaceRead(signal, actor));
export const startExecution = (conversation: string, message: string, actor?:string, selection?:{model:string;effort:string}) =>
  fetchJson<ConversationExecution>(`/api/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(message)}/execution`, workspaceJson('POST', selection??{}, actor));
export const regenerateReply = (conversation: string, answer: string, actor?:string, selection?:{model:string;effort:string}) =>
  fetchJson<ConversationExecution>(`/api/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(answer)}/regenerate`, workspaceJson('POST', selection??{}, actor));
export const editMessage = (conversation: string, message: string, content: string, actor?:string, selection?:{model:string;effort:string}) =>
  fetchJson<ConversationExecution>(`/api/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(message)}/edit`, workspaceJson('POST', {content,...selection}, actor));
export const branchConversation = (conversation: string, answer: string, actor?:string) =>
  fetchJson<Conversation>(`/api/conversations/${encodeURIComponent(conversation)}/messages/${encodeURIComponent(answer)}/branch`, workspaceJson('POST', {}, actor));
export const steerExecution = (conversation: string, run: string, text: string, requestId: string, actor: string) =>
  fetchJson<{accepted:true}>(`/api/conversations/${encodeURIComponent(conversation)}/executions/${encodeURIComponent(run)}/steer`, workspaceJson('POST',{text,request_id:requestId},actor));
export const stopExecution = (conversation: string, run: string, actor?:string) =>
  fetchJson<ConversationExecution>(`/api/conversations/${encodeURIComponent(conversation)}/executions/${encodeURIComponent(run)}/stop`, workspaceJson('POST', {}, actor));

export async function fetchServiceHealth(signal?: AbortSignal): Promise<ServiceHealth> {
  // 两项一起查：手机网络每多一次来回，打开就慢一截
  const [response, readiness] = await Promise.all([fetch("/api/health", { signal }), fetch("/api/readiness", { signal })]);
  if (!response.ok) throw new Error(`Health request failed with ${response.status}`);

  const health = await response.json() as ServiceHealth;
  if (health.status !== "ok" || typeof health.api_version !== "string") {
    throw new Error("Health response is invalid");
  }
  if (!readiness.ok) throw new Error(`Readiness request failed with ${readiness.status}`);
  return health;
}

/** 存成功一次就发一声，铃铛听到马上重取，处理完的那条不用等下一轮 */
export const SAVED = "dazi:saved";

export async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  // 连不上时浏览器给的是英文，换成大家看得懂的
  const result = await responseJson<T>(await fetch(path, init).catch((error: unknown) => { throw error instanceof TypeError ? new TypeError("网断了") : error; }));
  if (init?.method && init.method !== "GET" && path !== "/api/notices/seen") window.dispatchEvent(new Event(SAVED));
  return result;
}

export async function responseJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { detail?: unknown } | null;
    const detail = payload?.detail;
    // 服务器有些报错是英文，界面上不照搬
    const message = typeof detail === "string" && /[\u4e00-\u9fa5]/.test(detail) ? detail : Array.isArray(detail)
      ? detail.map(item => /[\u4e00-\u9fa5]/.test(item?.msg ?? "") ? String(item.msg).replace(/^Value error, /, "") : "").find(Boolean) || "有一处内容太长或格式不对，改一下再试"
      : typeof detail === "string" && detail.startsWith("Version changed") ? "别处刚改过，载入最新内容后再保存"
      : response.status >= 500 ? "服务器没有回应，再试一次" : "没有成功，再试一次";
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export function fetchCurrentUser(signal?: AbortSignal): Promise<CurrentUser> {
  return fetchJson<CurrentUser>("/api/me", { signal });
}

export function login(username: string, password: string, new_password?: string): Promise<CurrentUser> {
  return fetchJson<CurrentUser>("/api/login", workspaceJson('POST', { username, password, new_password }));
}

export async function logout(): Promise<void> {
  const response = await fetch("/api/logout", { method: "POST" });
  if (!response.ok) throw new Error(`Logout failed with ${response.status}`);
}

export function fetchProjects(signal?: AbortSignal, actor?:string): Promise<Project[]> {
  return fetchJson<Project[]>("/api/projects", workspaceRead(signal, actor));
}

export function fetchConversations(signal?: AbortSignal, actor?:string): Promise<Conversation[]> {
  return fetchJson<Conversation[]>("/api/conversations", workspaceRead(signal, actor));
}

export function fetchTasks(signal?: AbortSignal, actor?:string): Promise<TaskItem[]> {
  return fetchJson<TaskItem[]>("/api/tasks", workspaceRead(signal, actor));
}

export function fetchWorkbenches(signal?: AbortSignal): Promise<WorkbenchStatus[]> {
  return fetchJson<WorkbenchStatus[]>("/api/workbenches", { signal });
}

export function fetchPersonalProfile(signal?: AbortSignal): Promise<import("./types").PersonalProfile> {
  return fetchJson("/api/me/profile", { signal });
}

export function changeMyPassword(input: { current_password: string; new_password: string; confirm_password: string }): Promise<{ message: string }> {
  return fetchJson("/api/me/password", workspaceJson('POST', input));
}

/** 从企业微信进入时可用：不填原密码，当前登录保留。 */
export function resetMyPassword(input: { new_password: string; confirm_password: string }): Promise<void> {
  return fetchJson("/api/me/password/reset", workspaceJson('POST', input));
}

/** 管理员给别人生成临时密码，只返回这一次。 */
export function issueTemporaryPassword(userId: string): Promise<{ temporary_password: string; expires_at: string }> {
  return fetchJson(`/api/users/${userId}/temporary-password`, workspaceJson('POST', {}));
}

export function updateMyCompanion(changes: { companion?: 'owl' | 'cat' | 'none'; nickname?: string; welcomed?: true }): Promise<import('./types').CurrentUser> {
  return fetchJson("/api/me/companion", workspaceJson('PATCH', changes));
}
export function updateMyAvatar(avatar_id: number): Promise<import('./types').CurrentUser> {
  return fetchJson("/api/me/avatar", workspaceJson('PATCH', { avatar_id }));
}

export function fetchWecomLogin(signal?: AbortSignal): Promise<{ enabled: boolean }> {
  return fetchJson('/api/auth/wecom/config', { signal });
}

export function updateUserProfile(id: string, input: { display_name: string; membership?: import('./types').DepartmentMembership }): Promise<ManagedUser> {
  return fetchJson(`/api/users/${id}/profile`, workspaceJson('PATCH', input));
}

export function fetchModules(signal?: AbortSignal): Promise<ModuleStatus[]> {
  return fetchJson<ModuleStatus[]>("/api/modules", { signal });
}

/** 服务器开着、但当前账号没权限的模块编号（/api/modules 只列有权限的）。 */
export function fetchAdminModuleSettings(): Promise<AdminModuleSettings> {
  return fetchJson<AdminModuleSettings>("/api/admin/module-settings");
}

export function updateAdminModuleSetting(
  moduleId: ModuleId,
  mode: ModuleMode,
  confirmed = false,
): Promise<AdminModuleSetting> {
  return fetchJson<AdminModuleSetting>(`/api/admin/module-settings/${moduleId}`, workspaceJson('PUT', { mode, confirmed }));
}

export function updateAdminWorkbenchSetting(
  workbenchId: WorkbenchId,
  mode: ModuleMode,
  confirmed = false,
): Promise<AdminWorkbenchSetting> {
  return fetchJson<AdminWorkbenchSetting>(`/api/admin/workbench-settings/${workbenchId}`, workspaceJson('PUT', { mode, confirmed }));
}

export function fetchUsers(): Promise<ManagedUser[]> {
  return fetchJson<ManagedUser[]>("/api/users");
}

export function fetchDepartments(): Promise<import('./types').OrganizationDepartment[]> {
  return fetchJson('/api/departments');
}
export function saveDepartment(input: { name: string; parent_id: string | null }, id?: string): Promise<import('./types').OrganizationDepartment> {
  return fetchJson(`/api/departments${id ? '/' + encodeURIComponent(id) : ''}`, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
}
export function deleteDepartment(id: string): Promise<void> {
  return fetchJson(`/api/departments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function updateUser(userId: string, input: { is_active?: boolean; is_system_admin?: boolean; ai_enabled?: boolean; disabled_workbenches?: WorkbenchId[]; scope_levels?: Partial<Record<AccessScope, AccessLevel>> }): Promise<ManagedUser> {
  return fetchJson<ManagedUser>(`/api/users/${userId}`, workspaceJson('PATCH', input));
}

/** 保存授权后发给这个人的企业微信通知；试发只发给当前管理员自己；改写只返回改完的样子。 */
type AccessNoticeText = { title: string; text: string };
export function sendAccessNotice(userId: string, notice: AccessNoticeText): Promise<void> {
  return fetchJson<void>(`/api/users/${userId}/access-notice`, workspaceJson('POST', notice));
}
export function testAccessNotice(notice: AccessNoticeText): Promise<void> {
  return fetchJson<void>('/api/admin/access-notice/test', workspaceJson('POST', notice));
}
export function reviseAccessNotice(notice: AccessNoticeText, ask: string, signal?: AbortSignal): Promise<AccessNoticeText> {
  return fetchJson<AccessNoticeText>('/api/admin/access-notice/revise', { ...workspaceJson('POST', { ...notice, ask }), signal });
}

export function fetchDirectory(): Promise<import('./types').DirectoryStatus> {
  return fetchJson('/api/admin/directory');
}
/** 同步通讯录；会停用较多账号时不执行，返回待确认的姓名。 */
export async function syncDirectory(confirm = false): Promise<{ status: import('./types').DirectoryStatus } | { names: string[] }> {
  const response = await fetch('/api/admin/directory/sync', workspaceJson('POST', { confirm }));
  if (response.status === 409) {
    const payload = await response.clone().json().catch(() => null) as { needs_confirmation?: boolean; names?: string[] } | null;
    if (payload?.needs_confirmation) return { names: payload.names ?? [] };
  }
  return { status: await responseJson<import('./types').DirectoryStatus>(response) };
}
export function bindWecomMember(userId: string, userid: string | null): Promise<ManagedUser> {
  return fetchJson(`/api/users/${encodeURIComponent(userId)}/wecom`, workspaceJson('PUT', { userid }));
}

export function openWecomAccount(userid: string): Promise<ManagedUser> {
  return fetchJson(`/api/admin/directory/members/${encodeURIComponent(userid)}/account`, workspaceJson('POST', {}));
}

export function fetchAuditEvents(query: { category: string; actor?: string; since?: string; until?: string; hide_logins: boolean; attention_only: boolean; page: number; limit: number }, signal?: AbortSignal): Promise<AuditPage> {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
  return fetchJson<AuditPage>(`/api/admin/audit-events?${params}`, { signal });
}

export function fetchMessages(conversationId: string, signal?: AbortSignal, actor?:string): Promise<ConversationMessage[]> {
  return fetchJson<ConversationMessage[]>(`/api/conversations/${conversationId}/messages`, workspaceRead(signal, actor));
}

export function createProject(title: string, submissionKey?: string, actor?:string, options:Pick<Project,'icon'|'color'>&{instructions?:string}={}): Promise<Project> {
  return fetchJson<Project>("/api/projects", workspaceJson('POST', { title, submission_key: submissionKey, ...options }, actor));
}

/** 团队项目下自己的聊天归处，没有就建好。 */
export const openTeamProject=(team:string,actor:string):Promise<Project>=>fetchJson<Project>('/api/projects/team/'+encodeURIComponent(team),workspaceJson('POST',{},actor));
export const saveTeamProjectLook=(team:string,look:Pick<Project,'icon'|'color'>):Promise<WorkManagementState>=>fetchJson<WorkManagementState>('/api/workbenches/workmanagement/projects/'+encodeURIComponent(team)+'/look',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(look)});

export function renameProject(project: Project, title: string, appearance:Pick<Project,'icon'|'color'|'removed'>={}): Promise<Project> {
  return fetchJson(`/api/projects/${project.id}`, workspaceJson('PATCH', {title,revision:project.revision,...appearance}, project.owner_id));
}
export function fetchAIUsage(period:'7'|'30'|'all',actor:string,signal?:AbortSignal):Promise<import('./types').AIUsage> {
  return fetchJson(`/api/me/ai-usage?period=${period}`,workspaceRead(signal, actor));
}
export type TaskRun = {
  id:string; task_id:string; owner_id:string|null; input_message_id:string;
  status:Exclude<TaskItem['status'],'created'|'review'>; phase:'queued'|'starting'|'generating'|'ended';
  started_at:string|null; queued_at?:string|null; model?:string;effort?:string; ended_at:string|null; stop_reason:string|null; waiting_reason:string|null;
  runtime_version:string; output:string; model_requests:number; reported_model_tokens:number; model_network_ms:number;
  accepted_at?:string|null;accepted_by?:string|null;
};
export function acceptTask(task:TaskItem,runId:string,actor:string):Promise<TaskItem> {
  return fetchJson(`/api/tasks/${task.id}/acceptance`,workspaceJson('POST', {revision:task.revision,run_id:runId}, actor));
}
export function undoAcceptance(task:TaskItem,actor:string):Promise<TaskItem> {
  return fetchJson(`/api/tasks/${task.id}/acceptance/undo`,workspaceJson('POST', {revision:task.revision}, actor));
}
export function fetchTaskRuns(taskId:string, signal?:AbortSignal,actor?:string):Promise<TaskRun[]> {
  return fetchJson(`/api/tasks/${taskId}/runs`, workspaceRead(signal, actor));
}
export function fetchActiveExecution(conversationId:string, signal?:AbortSignal,actor?:string):Promise<ConversationExecution|null> {
  return fetchJson(`/api/conversations/${conversationId}/active-execution`, workspaceRead(signal, actor));
}

export type {ConversationUpdate} from './types';
export function deleteConversation(conversation:Conversation,actor:string):Promise<void> {
  return fetchJson(`/api/conversations/${conversation.id}`,workspaceJson('DELETE', {revision:conversation.revision}, actor));
}
export function updateConversation(conversation:Conversation,changes:ConversationUpdate,actor:string):Promise<Conversation> {
  return fetchJson(`/api/conversations/${conversation.id}`,workspaceJson('PATCH', {...changes,revision:conversation.revision}, actor));
}

export function submitConversation(
  conversationId: string,
  mode: "chat" | "work",
  content: string,
  submissionKey: string,
  taskId?: string,
  actor?:string,
  fileIds?:string[],
  executionMode?:import("./types").ExecutionMode,
  skillIds?:string[],
): Promise<{ message: ConversationMessage; task: TaskItem | null }> {
  return fetchJson(`/api/conversations/${conversationId}/submissions`, workspaceJson('POST', { mode, content, submission_key: submissionKey, task_id: taskId, file_ids: fileIds, execution_mode:executionMode, skill_ids:skillIds }, actor));
}

export function createConversationSubmission(
  title: string,
  projectId: string | null,
  mode: "chat" | "work",
  content: string,
  submissionKey: string,
  actor?:string,
  fileIds?:string[],
  executionMode?:import("./types").ExecutionMode,
  skillIds?:string[],
): Promise<{ conversation: Conversation; message: ConversationMessage; task: TaskItem | null }> {
  return fetchJson("/api/conversation-submissions", workspaceJson('POST', { title, project_id: projectId, mode, content, submission_key: submissionKey, file_ids: fileIds, execution_mode:executionMode, skill_ids:skillIds }, actor));
}

export const fetchPersonalization = (signal?:AbortSignal,actor?:string) => fetchJson<import('./types').PersonalizationSettings>('/api/personalization',workspaceRead(signal, actor));
export const updatePersonalization = (payload:{revision:number;memory_enabled?:boolean;memory_use?:boolean;history_search?:boolean;instructions?:string},actor?:string) => fetchJson<import('./types').PersonalizationSettings>('/api/personalization',workspaceJson('PATCH', payload, actor));
export const fetchProjectInstructions = (id:string,signal?:AbortSignal,actor?:string) => fetchJson<import('./types').ProjectInstructions>(`/api/projects/${encodeURIComponent(id)}/instructions`,workspaceRead(signal, actor));
export const updateProjectInstructions = (id:string,payload:{revision:number;content:string|null},actor?:string) => fetchJson<import('./types').ProjectInstructions>(`/api/projects/${encodeURIComponent(id)}/instructions`,workspaceJson('PUT', payload, actor));
export const fetchPersonalMemories = (signal?:AbortSignal,actor?:string) => fetchJson<{items:import('./types').PersonalMemory[]}>('/api/personalization/memories',workspaceRead(signal, actor));
export const removePersonalMemory = (id:string,actor?:string) => fetchJson<void>(`/api/personalization/memories/${encodeURIComponent(id)}`,{method:'DELETE',headers:workspaceHeaders(actor)});
export const clearPersonalMemories = (actor?:string) => fetchJson<void>('/api/personalization/memories',{method:'DELETE',headers:workspaceHeaders(actor)});

// 团队工作（总经办日常任务）：看板与日历任务的整批读写；写入携带版本号，冲突时返回 409。
/** 节点和提交验收的附件；image 能直接在页面里看大图。 */
export type WorkFile = {id: string; name: string; image: boolean; size: number};
/** 提交验收时写的完成情况，或退回原因。 */
export type WorkReview = {note: string; files: WorkFile[]; by: string; mine?: boolean; at: string};
export type WorkManagementApiSub = {id: string; title: string; done: boolean; due: string | null; files?: WorkFile[]; step?: boolean};
export type WorkManagementApiTask = {id: string; title: string; stage: string; start: string | null; due: string | null; priority: string; tags: string[]; note: string; follow_up: string; owner_user_id: string | null; owner_name: string; board_order: number; unscheduled_order: number | null; revision: number; project_id: string | null; completed_at: string | null; repeat?: ''|'weekly'; subs: WorkManagementApiSub[]; files?: WorkFile[]; department_id: string | null; department: string; can_edit: boolean; can_delete: boolean; needs_reason: boolean; edited: {by: string; changes: string[]; reason: string; at: string} | null; can_assign: boolean; can_review: boolean; can_withdraw: boolean; can_log?: boolean; submission?: WorkReview | null; returned?: WorkReview | null; reviewers: string[]; unreachable: string[]; owner_left: boolean; needs_owner: boolean; can_remind?: boolean; reminded?: {by: string; mine: boolean; at: string} | null; owner_unbound?: boolean; assigned: {from: string; by: string; at: string} | null};
export type WorkManagementApiProject = {id: string; name: string; owner_user_id: string | null; owner_name: string; owner_avatar_id: number | null; start: string; end: string; ended: boolean; revision: number; can_edit: boolean; icon?: import("./types").ProjectIcon | null; color?: import("./types").ProjectColor | null};
export type WorkPerson = {id: string; name: string; department: string; avatar_id?: number | null; reviewers?: string[]};
/** people：能选作负责人的人，一线只有自己。 */
export type WorkManagementState = {tasks: WorkManagementApiTask[]; projects: WorkManagementApiProject[]; level: number; people: WorkPerson[]; notices: WorkNotices; notice?: {sent: string[]; failed: string[]} | null};
/** 哪些改动会发企业微信；notice 是这次保存发给了谁、没送达谁。 */
export type WorkNotices = Record<"submitted" | "withdrawn" | "result" | "assigned" | "reminded", boolean>;
export type WorkNoticeSettings = {available: boolean; enabled: WorkNotices};
export const fetchWorkNotices = () => fetchJson<WorkNoticeSettings>("/api/workbenches/workmanagement/notices");
export const saveWorkNotices = (change: Partial<WorkNotices>) => fetchJson<WorkNoticeSettings>("/api/workbenches/workmanagement/notices", {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(change)});
export type {WorkDuties} from "./types";
export const fetchWorkDuties = () => fetchJson<WorkDuties>("/api/workbenches/workmanagement/access");
export const saveWorkDuties = (userId: string, choice: import("./types").WorkDutyChoice) => fetchJson<WorkDuties>("/api/workbenches/workmanagement/access/" + encodeURIComponent(userId), {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(choice)});
export const fetchWorkManagementState = (signal?: AbortSignal) => fetchJson<WorkManagementState>("/api/workbenches/workmanagement/state", {signal});
/** 新建（没有 id）或修改项目，返回最新的任务和项目。 */
export const workFileUrl = (id: string, download = false) => "/api/workbenches/workmanagement/files/" + id + (download ? "?download=true" : "");
export const uploadWorkFile = (task: string, file: File) => fetchJson<WorkFile>("/api/workbenches/workmanagement/tasks/" + encodeURIComponent(task) + "/files?filename=" + encodeURIComponent(file.name), {method: "PUT", headers: {"Content-Type": "application/octet-stream"}, body: file});
/** 团队项目页：共用的说明、谁能写、项目资料。leads：我是项目负责人；task：任务里的附件，在这里不能删。 */
export type TeamProjectFile = {id: string; name: string; image: boolean; size: number; by: string; mine: boolean; at: string; task: {id: string; title: string} | null; can_delete: boolean};
export type TeamProjectPage = {note: {text: string; revision: number; by: string; at: string | null}; can_write: boolean; leads: boolean; members: {id: string; name: string; avatar_id: number | null; writes: boolean}[]; faces: Record<string, number | null>; can_add: boolean; files: TeamProjectFile[]};
const teamProjectUrl = (id: string, part: string) => "/api/workbenches/workmanagement/projects/" + encodeURIComponent(id) + "/" + part;
const teamProjectJson = (id: string, part: string, body: unknown) => fetchJson<TeamProjectPage>(teamProjectUrl(id, part), {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
export const fetchTeamProjectPage = (id: string, signal?: AbortSignal) => fetchJson<TeamProjectPage>(teamProjectUrl(id, "page"), {signal});
export const saveTeamProjectNote = (id: string, revision: number, note: string) => teamProjectJson(id, "note", {revision, note});
export const saveTeamProjectWriters = (id: string, people: string[]) => teamProjectJson(id, "writers", {user_ids: people});
export const teamProjectFileUrl = (id: string, file: string) => teamProjectUrl(id, "files/" + file);
export const addTeamProjectFile = (id: string, file: File) => fetchJson<TeamProjectPage>(teamProjectUrl(id, "files?filename=" + encodeURIComponent(file.name)), {method: "PUT", headers: {"Content-Type": "application/octet-stream"}, body: file});
export const shareToTeamProject = (id: string, file: string) => fetchJson<TeamProjectPage>(teamProjectUrl(id, "files/from/" + file), {method: "POST"});
export const removeTeamProjectFile = (id: string, file: string) => fetchJson<TeamProjectPage>(teamProjectUrl(id, "files/" + file), {method: "DELETE"});
export const restoreTeamProjectFile = (id: string, file: string) => fetchJson<TeamProjectPage>(teamProjectUrl(id, "files/" + file + "/restore"), {method: "POST"});
/** 用企业微信提醒负责人；notice 说明送达了没有。 */
export const remindWorkTask = (task: string, note: string, revision: number) => fetchJson<WorkManagementState>("/api/workbenches/workmanagement/tasks/" + encodeURIComponent(task) + "/remind", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({note, revision})});
export const saveWorkManagementProject = ({id, name, ownerUserId, start, end, ended, revision, icon, color}: {id?: string; name: string; ownerUserId?: string; start: string; end: string; ended: boolean; revision?: number; icon?: import("./types").ProjectIcon; color?: import("./types").ProjectColor}) => fetchJson<WorkManagementState>("/api/workbenches/workmanagement/projects" + (id ? "/" + encodeURIComponent(id) : ""), {method: id ? "PUT" : "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({name, owner_id: ownerUserId ?? null, start, end, ended, revision, icon, color})});
export const saveWorkManagementState = (tasks: unknown[], known: {id: string; revision: number}[]) => fetchJson<WorkManagementState>("/api/workbenches/workmanagement/state", {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify({tasks, known})});
/** 每周总结：week 是那一周的周一。写稿在后台跑，job 有值时表示正在写或没写成。 */
export type WorkManagementBasis = {id: string; title: string; stage: string; due: string | null; completed_at: string | null; follow_up: string; gone: boolean};
export type WorkManagementSentence = {id: string; section: "progress" | "issues" | "plan"; label: string; text: string; reason: string; source: "ai" | "ai_edited" | "human"; tasks: string[]; basis: WorkManagementBasis[]; missing: boolean; undoable: boolean};
export type WorkManagementReport = {week: string; status: "draft" | "final"; generated_at: string | null; finalized_at: string | null; finalized_name: string; revision: number; changed: number; job: {kind: "write" | "revise" | "sentence"; sentence: string | null; state: "running" | "failed"; error: string; started_at: string} | null; sentences: WorkManagementSentence[]};
/** parts：下属小组现在的内容，只读；units：能看的部门和小组；source：跟着哪个上级部门的定时。 */
export type WorkManagementReportState = {report: WorkManagementReport | null; written: string[]; material: boolean; can_edit: boolean; department: string; below: string[]; mine: boolean; complete: boolean; units: {id: string; name: string; depth: number}[]; parts: {id: string; name: string; report: WorkManagementReport | null}[]; schedule: WorkManagementSchedule};
export type WorkManagementSchedule = {enabled: boolean; weekday: number; time: string; next_at: string | null; source: string};
const reportUrl = (week: string, unit: string, path = "") => "/api/workbenches/workmanagement/reports/" + week + path + (unit ? "?department=" + encodeURIComponent(unit) : "");
const reportCall = (url: string, body: unknown, method = "POST") => fetchJson<WorkManagementReportState>(url, {method, headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
export const fetchWorkManagementReport = (week: string, unit: string) => fetchJson<WorkManagementReportState>(reportUrl(week, unit));
export const saveWorkManagementSchedule = (unit: string, body: {enabled: boolean; weekday: number; time: string}) => fetchJson<WorkManagementSchedule>(reportUrl("schedule", unit), {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
export const writeWorkManagementReport = (week: string, unit: string, body: {revision: number; ask: string; sentence: string | null; replace: boolean}) => reportCall(reportUrl(week, unit, "/write"), body);
export const stopWorkManagementReport = (week: string, unit: string) => reportCall(reportUrl(week, unit, "/stop"), {});
export const finalizeWorkManagementReport = (week: string, unit: string, body: {revision: number; final: boolean}) => reportCall(reportUrl(week, unit, "/final"), body);
export const editWorkManagementSentence = (week: string, unit: string, id: string, body: {revision: number; text?: string; reason?: string; deleted?: boolean; undo?: boolean}) => reportCall(reportUrl(week, unit, "/sentences/" + encodeURIComponent(id)), body, "PUT");
