import type { AIAdminUsage, AccessLevel, AccessScope, AdminModuleSetting, AdminModuleSettings, AdminWorkbenchSetting, AuditEvent, Conversation, ConversationMessage, CurrentUser, ConversationUpdate, ManagedUser, ModuleMode, ModuleStatus, ProcurementBatch, ProcurementBatchDetail, ProcurementHistoryBatch, ProcurementHistoryBatchDetail, ProcurementImportPreview, ProcurementIssue, ProcurementMaterialDetail, ProcurementOverview, ProcurementPreferences, ProcurementPriceHistory, ProcurementUpdate, Project, RuntimeEnvironment, ModuleId, TaskItem, WorkbenchId, WorkbenchStatus } from "./types";

export type ServiceHealth = {
  status: "ok";
  service: string;
  api_version: string;
  environment: RuntimeEnvironment | null;
};

export type AIModelSettings = {
  default_model: string; default_effort: string; enabled_models: string[]; allowed_efforts: string[];
  validated_models?: string[];
  prices: Record<string, {input: number | string; cache: number | string; output: number | string}>;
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
type AIRunSummary = {id:string; owner_name:string; title:string|null; work:boolean; status:TaskItem['status']; phase:string; native_status:string|null; stop_requested:number; queued_at:string|null; started_at:string|null; ended_at:string|null};
export type AIQueueState = {running:number; queued:number; waiting:number; items:AIRunSummary[]; recent:AIRunSummary[]};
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
export const fetchAdminAIQueue = (signal?: AbortSignal) => fetchJson<AIQueueState>("/api/admin/ai-queue", {signal});

export function createProcurementMaterial(payload: { code: string; name: string; department_ids: string[]; price: string | null; effective_date: string | null; reason: string; update_id: string | null; updated_at: string | null; baseline_id: string | null }): Promise<{ id: string }> {
  return fetchJson("/api/workbenches/procurement/materials", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)});
}

export type ServiceConnection =
  | { state: "checking" }
  | { state: "online"; health: ServiceHealth }
  | { state: "offline" };

export type ConversationExecution = {
  plan?:string|null;
  execution_mode?:import("./types").ExecutionMode;
  question?:{id:string;questions:{id:string;header:string;question:string;options?:{label:string;description:string}[]|null}[]}|null;
  goal?:{objective:string;status:string}|null;
  id: string; conversation_id: string; input_message_id: string; task_id: string | null;
  status: "queued" | "running" | "waiting" | "completed" | "stopped" | "failed" | "blocked";
  phase: "queued" | "starting" | "generating" | "ended"; output: string; event_seq: number;
  stop_requested: number; stop_reason: string | null; runtime_version: string;
  started_at:string|null; queued_at?:string|null; model?:string;effort?:string; ended_at:string|null;
  conversation?:Conversation;
  task_title?:string|null;
  progress?:{seq:number;kind:'message'|'tool'|'status';id?:string;text:string;detail?:string;references?:import('./types').WebReference[];replace?:boolean}[];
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
export const steerExecution = (conversation: string, run: string, text: string, requestId: string, actor: string) =>
  fetchJson<{accepted:true}>(`/api/conversations/${encodeURIComponent(conversation)}/executions/${encodeURIComponent(run)}/steer`, workspaceJson('POST',{text,request_id:requestId},actor));
export const stopExecution = (conversation: string, run: string, actor?:string) =>
  fetchJson<ConversationExecution>(`/api/conversations/${encodeURIComponent(conversation)}/executions/${encodeURIComponent(run)}/stop`, workspaceJson('POST', {}, actor));

export async function fetchServiceHealth(signal?: AbortSignal): Promise<ServiceHealth> {
  const response = await fetch("/api/health", { signal });
  if (!response.ok) throw new Error(`Health request failed with ${response.status}`);

  const health = await response.json() as ServiceHealth;
  if (health.status !== "ok" || typeof health.api_version !== "string") {
    throw new Error("Health response is invalid");
  }
  const readiness = await fetch("/api/readiness", { signal });
  if (!readiness.ok) throw new Error(`Readiness request failed with ${readiness.status}`);
  return health;
}

export async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  return responseJson<T>(await fetch(path, init));
}

export async function responseJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { detail?: unknown } | null;
    const detail = payload?.detail;
    const message = typeof detail === "string" ? detail : Array.isArray(detail)
      ? detail.map(item => typeof item?.msg === "string" ? item.msg : "输入格式不正确").join("；")
      : `请求未完成（${response.status}），请核对输入后重试`;
    throw Object.assign(new Error(message), { status: response.status });
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export function fetchCurrentUser(signal?: AbortSignal): Promise<CurrentUser> {
  return fetchJson<CurrentUser>("/api/me", { signal });
}

export function login(username: string, password: string): Promise<CurrentUser> {
  return fetchJson<CurrentUser>("/api/login", workspaceJson('POST', { username, password }));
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

export function fetchProcurementNews(source = 'all', page = 1, signal?: AbortSignal): Promise<import('./types').NewsData> {
  return fetchJson(`/api/workbenches/procurement/news?source=${encodeURIComponent(source)}&page=${page}`, {signal});
}

export function fetchPersonalProfile(signal?: AbortSignal): Promise<import("./types").PersonalProfile> {
  return fetchJson("/api/me/profile", { signal });
}


export function changeMyPassword(input: { current_password: string; new_password: string; confirm_password: string }): Promise<{ message: string }> {
  return fetchJson("/api/me/password", workspaceJson('POST', input));
}

export function fetchWecomLogin(signal?: AbortSignal): Promise<{ enabled: boolean }> {
  return fetchJson('/api/auth/wecom/config', { signal });
}

export function updateUserProfile(id: string, input: { display_name: string; membership?: import('./types').DepartmentMembership }): Promise<ManagedUser> {
  return fetchJson(`/api/users/${id}/profile`, workspaceJson('PATCH', input));
}

export function fetchProcurementOverview(signal?: AbortSignal): Promise<ProcurementOverview> {
  return fetchJson<ProcurementOverview>("/api/workbenches/procurement/overview", { signal });
}

export type ActivationGrants = { total:number; has_more:boolean; users: Array<{ id: string; name: string; eligible: boolean; granted: boolean; role_granted: boolean; manager: boolean }>; events: Array<{ id: string; actor: string; action: string; target_id: string; target_name:string; created_at: string; detail?: {manager?:boolean|null} }> };
export function fetchActivationGrants(scope: "procurement" | "research" = "procurement", offset=0, limit=10): Promise<ActivationGrants> { return fetchJson(`/api/workbenches/${scope}/activation-grants?offset=${offset}&limit=${limit}`); }
export function saveActivationGrant(id: string, enabled: boolean, manager?: boolean, scope: "procurement" | "research" = "procurement"): Promise<ActivationGrants> {
  return fetchJson(`/api/workbenches/${scope}/activation-grants/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({enabled, manager}) });
}
export function saveDepartmentMaterials(id: string, material_ids: string[]): Promise<ProcurementOverview> {
  return fetchJson(`/api/workbenches/procurement/departments/${id}/materials`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({material_ids}) });
}
export type ExcelPreview = { default_sheet: string; sheets: Array<{ name: string; dates: string[]; rows: number }>; selection?: { content: string; valid: number; blocked: number; unreported: number; rows: Array<{ purchaser: string; row: number; code: string; name: string; unit: string; raw_price: string; state: string; raw_inventory_quantity?: string; raw_inventory_price?: string; inventory_quantity?: string | null; inventory_price?: string | null }> } };
export function previewProcurementExcel(file: File, sheet?: string, price_date?: string): Promise<ExcelPreview> {
  const body = new FormData(); body.append("file", file); if (sheet) body.append("sheet", sheet); if (price_date) body.append("price_date", price_date);
  return fetchJson("/api/workbenches/procurement/excel-preview", { method: "POST", body });
}

export function fetchProcurementPriceHistory(signal?: AbortSignal): Promise<ProcurementPriceHistory[]> {
  return fetchJson<ProcurementPriceHistory[]>("/api/workbenches/procurement/price-history", { signal });
}

export function fetchProcurementHistoryBatches(signal?: AbortSignal): Promise<ProcurementHistoryBatch[]> {
  return fetchJson<ProcurementHistoryBatch[]>("/api/workbenches/procurement/history/batches", { signal });
}

export function fetchProcurementHistoryBatch(id: string, signal?: AbortSignal): Promise<ProcurementHistoryBatchDetail> {
  return fetchJson<ProcurementHistoryBatchDetail>(`/api/workbenches/procurement/history/batches/${id}`, { signal });
}

export function fetchProcurementBatch(id: string, signal?: AbortSignal): Promise<ProcurementBatchDetail> {
  return fetchJson<ProcurementBatchDetail>(`/api/workbenches/procurement/batches/${id}`, { signal });
}

export function fetchProcurementMaterial(id: string, signal?: AbortSignal): Promise<ProcurementMaterialDetail> {
  return fetchJson<ProcurementMaterialDetail>(`/api/workbenches/procurement/materials/${id}`, { signal });
}

export type PriceConfirmation = { baseline_id: string | null; references: Record<string, string | null> };
export type PricePreview = { baseline_id: string | null; rows: Array<{ material_id: string; code: string; name: string; reference_price: string | null; comparison_basis: "published" | "previous_inquiry"; price: string; change: number | null; high_risk: boolean }> };
export function previewPriceAdjustments(effective_date: string, items: Array<{ material_id: string; price: string }>, signal?: AbortSignal): Promise<PricePreview> {
  return fetchJson<PricePreview>("/api/workbenches/procurement/prices/preview-adjustments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ effective_date, items }), signal });
}

export function adjustProcurementPrice(id: string, input: { price: string; effective_date: string; reason: string; updated_at: string; target_history_id?: string | null; price_confirmation?: PriceConfirmation }): Promise<void> {
  return fetchJson<void>(`/api/workbenches/procurement/materials/${id}/adjustments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function bulkAdjustProcurementPrices(input: { update_id: string | null; updated_at: string | null; effective_date: string; reason: string; items: Array<{ material_id: string; price: string }>; price_confirmation?: PriceConfirmation }): Promise<ProcurementOverview> {
  return fetchJson<ProcurementOverview>("/api/workbenches/procurement/prices/bulk-adjustments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}

export async function cancelProcurementUpdate(id: string, reason: string): Promise<ProcurementOverview> {
  await fetchJson(`/api/workbenches/procurement/updates/${id}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) });
  return fetchProcurementOverview();
}

export function updateProcurementMaterial(id: string, input: { code: string; name: string }): Promise<ProcurementMaterialDetail> {
  return fetchJson<ProcurementMaterialDetail>(`/api/workbenches/procurement/materials/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function fetchProcurementPreferences(signal?: AbortSignal): Promise<ProcurementPreferences> {
  return fetchJson<ProcurementPreferences>("/api/workbenches/procurement/preferences", { signal });
}

export function saveProcurementPreferences(input: ProcurementPreferences): Promise<ProcurementPreferences> {
  return fetchJson<ProcurementPreferences>("/api/workbenches/procurement/preferences", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function previewProcurementImport(sourceName: string, effectiveDate: string, content: string, signal?: AbortSignal): Promise<ProcurementImportPreview> {
  return fetchJson<ProcurementImportPreview>("/api/workbenches/procurement/import-preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_name: sourceName, effective_date: effectiveDate, content }),
    signal,
  });
}

export function confirmProcurementImport(sourceName: string, effectiveDate: string, content: string, revision: {update_id: string | null; updated_at: string | null}, reason?: string): Promise<void> {
  return fetchJson<void>("/api/workbenches/procurement/imports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source_name: sourceName, effective_date: effectiveDate, content, ...revision, reason }),
  });
}

export function reviewProcurementIssue(updateId: string, issueId: string, reason: string, updated_at: string): Promise<ProcurementIssue> {
  return fetchJson<ProcurementIssue>(`/api/workbenches/procurement/updates/${updateId}/issues/${issueId}/review`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason, updated_at }),
  });
}

export function submitProcurementUpdate(updateId: string): Promise<ProcurementUpdate> {
  return fetchJson<ProcurementUpdate>(`/api/workbenches/procurement/updates/${updateId}/submit`, { method: "POST" });
}

export function returnProcurementUpdate(updateId: string, reason: string): Promise<ProcurementUpdate> {
  return fetchJson<ProcurementUpdate>(`/api/workbenches/procurement/updates/${updateId}/return`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
  });
}

export function publishProcurementUpdate(updateId: string, input: { mode: "immediate" | "scheduled"; activate_at?: string; updated_at: string; baseline_id: string | null }): Promise<ProcurementBatch | ProcurementUpdate> {
  return fetchJson<ProcurementBatch | ProcurementUpdate>(`/api/workbenches/procurement/updates/${updateId}/publish`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
}

export function cancelProcurementSchedule(updateId: string, reason: string, copyToDraft = false): Promise<ProcurementUpdate & { copied_update?: ProcurementUpdate | null }> {
  return fetchJson<ProcurementUpdate & { copied_update?: ProcurementUpdate | null }>(`/api/workbenches/procurement/updates/${updateId}/cancel-schedule`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason, copy_to_draft: copyToDraft }),
  });
}

export function submitProcurementPrices(): Promise<void> {
  return fetchJson<void>("/api/workbenches/procurement/submit", { method: "POST" });
}

export function publishProcurementBatch(): Promise<ProcurementBatch> {
  return fetchJson<ProcurementBatch>("/api/workbenches/procurement/batches/publish", { method: "POST" });
}

export function fetchModules(signal?: AbortSignal): Promise<ModuleStatus[]> {
  return fetchJson<ModuleStatus[]>("/api/modules", { signal });
}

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

export function createUser(input: {
  username: string;
  display_name: string;
  primary_department_id: string | null;
  additional_department_ids: string[];
  password?: string;
  is_system_admin: boolean;
  ai_enabled?: boolean;
  scope_levels: Partial<Record<AccessScope, AccessLevel>>;
}): Promise<ManagedUser> {
  return fetchJson<ManagedUser>("/api/users", workspaceJson('POST', input));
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

export function fetchAuditEvents(): Promise<AuditEvent[]> {
  return fetchJson<AuditEvent[]>("/api/admin/audit-events");
}

export function fetchMessages(conversationId: string, signal?: AbortSignal, actor?:string): Promise<ConversationMessage[]> {
  return fetchJson<ConversationMessage[]>(`/api/conversations/${conversationId}/messages`, workspaceRead(signal, actor));
}

export function createProject(title: string, submissionKey?: string, actor?:string, options:Pick<Project,'icon'|'color'>&{instructions?:string}={}): Promise<Project> {
  return fetchJson<Project>("/api/projects", workspaceJson('POST', { title, submission_key: submissionKey, ...options }, actor));
}

export function createConversation(
  title: string,
  projectId: string | null,
): Promise<Conversation> {
  return fetchJson<Conversation>("/api/conversations", workspaceJson('POST', { title, project_id: projectId }));
}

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
  sourceAnswer?:string,
): Promise<{ conversation: Conversation; message: ConversationMessage; task: TaskItem | null }> {
  return fetchJson("/api/conversation-submissions", workspaceJson('POST', { title, project_id: projectId, mode, content, source_answer_id:sourceAnswer, submission_key: submissionKey, file_ids: fileIds, execution_mode:executionMode, skill_ids:skillIds }, actor));
}

export const fetchPersonalization = (signal?:AbortSignal,actor?:string) => fetchJson<import('./types').PersonalizationSettings>('/api/personalization',workspaceRead(signal, actor));
export const updatePersonalization = (payload:{revision:number;memory_enabled?:boolean;instructions?:string},actor?:string) => fetchJson<import('./types').PersonalizationSettings>('/api/personalization',workspaceJson('PATCH', payload, actor));
export const fetchProjectInstructions = (id:string,signal?:AbortSignal,actor?:string) => fetchJson<import('./types').ProjectInstructions>(`/api/projects/${encodeURIComponent(id)}/instructions`,workspaceRead(signal, actor));
export const updateProjectInstructions = (id:string,payload:{revision:number;content:string|null},actor?:string) => fetchJson<import('./types').ProjectInstructions>(`/api/projects/${encodeURIComponent(id)}/instructions`,workspaceJson('PUT', payload, actor));
export const fetchPersonalMemories = (signal?:AbortSignal,actor?:string) => fetchJson<{items:import('./types').PersonalMemory[]}>('/api/personalization/memories',workspaceRead(signal, actor));
export const clearPersonalMemories = (actor?:string) => fetchJson<void>('/api/personalization/memories',{method:'DELETE',headers:workspaceHeaders(actor)});
