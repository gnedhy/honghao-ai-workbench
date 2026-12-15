export type Section = "chat" | "knowledge" | "automation" | "workbench" | "tasks";

/** 联网回答引用的公开网页。 */
export type WebReference={url:string;title:string;site?:string;date?:string};

export type ModuleId = Section | "library" | "plugins" | "skills" | "mcp";
export type ModuleVisibility = Record<ModuleId, boolean>;

export type ModuleMode = "off" | "prototype" | "active";

export type RuntimeEnvironment = "test" | "production";

export type ModuleStatus = {
  id: ModuleId;
  mode: ModuleMode;
};

export type AccessLevel = 2 | 3 | 4;

export type AccessScope = "management" | "procurement" | "research" | "sales" | "airesults" | "knowledge" | "tasks" | "library" | "plugins" | "skills" | "mcp" | "crm" | "mes";

export type AIUsageTotals = {cost_cny: number | string; input_tokens: number; cached_tokens: number; output_tokens: number; total_tokens: number; pending_cny: number | string; requests: number};
export type AIAdminUsage = {month: string; totals: AIUsageTotals; users: (AIUsageTotals & {owner_id: string; display_name: string; department: string; monthly_cny: number | string | null})[]; departments: (AIUsageTotals & {department: string})[]};

export type CurrentUser = {
  id: string;
  username: string;
  display_name: string;
  department: string | null;
  primary_department_id?: string | null;
  additional_department_ids?: string[];
  departments?: { id: string; name: string; is_primary: boolean }[];
  is_system_admin: boolean;
  ai_enabled?: boolean;
  disabled_workbenches?: WorkbenchId[];
  scope_levels: Partial<Record<AccessScope, AccessLevel>>;
  avatar_version?: string | null;
};

export type PersonalProfile = CurrentUser & {
  research_capabilities: { can_edit: boolean; can_activate: boolean; can_manage_grants: boolean };
  procurement_capabilities: { can_edit: boolean; can_activate: boolean; can_manage_grants: boolean };
};
export type AIUsage = {
  cost_cny?:string;pending_cny?:string;accounting_since?:string|null;
  executions:number;chats:number;work:number;tokens:number;active_days:number;accepted_tasks:number;
  successful:number;failed:number;stopped:number;today:string;
  activity:{date:string;runs:number;tokens:number}[];
};

export type AdminModuleSetting = {
  can_change?: boolean;
  can_reactivate?: boolean;
  id: ModuleId;
  current_mode: ModuleMode;
  pending_mode: ModuleMode;
};

export type AdminWorkbenchSetting = {
  can_change?: boolean;
  can_reactivate?: boolean;
  id: WorkbenchId;
  current_mode: WorkbenchMode;
  pending_mode: WorkbenchMode;
};

export type AdminModuleSettings = {
  environment: RuntimeEnvironment;
  modules: AdminModuleSetting[];
  workbenches: AdminWorkbenchSetting[];
};

export type ActivationReview = "business" | "security" | "code" | "rollback";

export type ManagedUser = CurrentUser & {
  is_active: boolean;
  source?: "local" | "wecom";
  wecom_userid?: string | null;
  left_directory?: boolean;
};

export type DirectoryMember = { userid: string; name: string; department: string; account_id: string | null };
export type DirectoryStatus = {
  configured: boolean;
  managed: boolean;
  department_count: number;
  member_count: number;
  opened_count: number;
  last_run: { status: "succeeded" | "failed" | "needs_confirmation"; finished_at: string; trigger: "manual" | "auto"; error: string | null; disabled_count: number; restored_count: number } | null;
  last_success_at: string | null;
  members: DirectoryMember[];
  suggestions: Record<string, string[]>;
};

export type OrganizationDepartment = { id: string; name: string; parent_id: string | null };
export type DepartmentMembership = { primary_department_id: string | null; additional_department_ids: string[] };

export type AuditEvent = {
  id: string;
  action: string;
  target_type: string;
  target_id: string;
  created_at: string;
  actor_name: string | null;
};

export type WorkbenchId = "management" | "procurement" | "research" | "sales" | "airesults";

export type ProcurementPage = "dashboard" | "updates" | "materials" | "distribution" | "history" | "batches";

export const PROCUREMENT_PAGE_LABELS: Record<ProcurementPage, string> = {
  dashboard: "采购看板",
  updates: "原料价格",
  materials: "原料价格",
  distribution: "数据分流",
  history: "价格历史",
  batches: "价格历史",
};

export type WorkbenchMode = "prototype" | "active" | "off";

export type WorkbenchStatus = {
  id: WorkbenchId;
  mode: WorkbenchMode;
};

export type PriceModifier = { kind: "system" | "source" | "unknown"; name: string; id: string | null };

export type ProcurementMaterial = {
  inventory_source?: { source: string; catalog_source: string; as_of: string; imported_at: string } | null;
  price_modifier?: PriceModifier | null;
  source_purchasers?: string[];
  participants?: Array<{ id: string; name: string }>;
  round_participants?: Array<{ id: string; name: string }>;
  reported?: boolean;
  id: string;
  code: string;
  name: string;
  unit: string;
  latest_price?: string | null;
  previous_latest_price?: string | null;
  inventory_price?: string | null;
  inventory_quantity?: string | null;
  in_transit_price?: string | null;
  suggested_price?: string | null;
  published_price?: string | null;
  previous_published_price?: string | null;
  published_price_date?: string | null;
  draft_price?: string | null;
  draft_change?: number | null;
  draft_status?: ProcurementUpdateStatus | null;
  price_date: string;
  updated_at: string;
};

export type ProcurementIssue = {
  id: string;
  material_id: string;
  material_code: string;
  material_name: string;
  kind: "missing_price" | "price_spike";
  label: string;
  status: "open" | "reviewed" | "resolved";
  created_at: string;
  reviewed_at: string | null;
  review_reason?: string | null;
};

export type ProcurementBatch = {
  revision_note?: string | null;
  provenance?: { origin: string; filename: string; imported_at: string; imported_by: string; reported_count: number };
  published_by_name?: string | null;
  comparison?: { added_material_ids?: string[]; previous_version: number | null; up: number; down: number; unchanged: number; first: number; missing: number; incomparable?: number; items: Record<string, { previous: string | null; previous_raw?: string | null; change: number | null; kind: string; version?: number; previous_version?: number | null }> };
  id: string;
  version: number;
  published_at: string;
  item_count: number;
  price_date?: string | null;
  activated_at?: string | null;
  source_name?: string | null;
  status?: "active" | "historical";
};

export type ProcurementBatchDetail = ProcurementBatch & {
  snapshot_sources?: Record<string, { price_date: string; raw_price: string | null; price_kind: string; sheet: string | null; cell: string | null }>;
  changes?: Array<{ id: string; status?: string; event: string; reason: string | null; created_at: string; actor: string; items?: Array<{ id: string; code: string; name: string; unit: string; before: string | null; after: string | null; before_recorded: boolean; before_basis?: "saved" | "published" | "unknown"; change: number | null }> }>;
  activation_mode?: "immediate" | "scheduled";
  submitted_by_name?: string | null;
  published_by_name?: string | null;
  items: Array<{
    material_id: string;
    code: string;
    name: string;
    unit: string;
    latest_price?: string | null;
    inventory_price?: string | null;
    in_transit_price?: string | null;
    recommended_price?: string | null;
  }>;
};

export type ProcurementUpdateStatus = "draft" | "returned" | "submitted" | "scheduled" | "revalidation_required" | "published" | "cancelled";

export type ProcurementUpdate = {
  changes?: ProcurementBatchDetail["changes"];
  id: string;
  price_date: string;
  source_name: string;
  status: ProcurementUpdateStatus;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  return_reason: string | null;
  activate_at: string | null;
  created_by_name: string;
  submitted_by_name: string | null;
  summary: { coverage_count: number; changed_count: number; unchanged_count: number; error_count: number; risk_count: number };
  items: Array<{ material_id: string; code: string; name: string; unit: string; published_price: string | null; draft_price: string | null; change: number | null; comparison_basis: "published" | "previous_inquiry" | "none" }>;
  input_items: ProcurementUpdate["items"];
  inventory_items?: Array<{ material_id: string; code: string; inventory_quantity: string; inventory_price: string | null }>;
  issues: ProcurementIssue[];
  events: Array<{ id: string; event: string; actor_name: string; reason: string | null; created_at: string }>;
};

export type ProcurementPriceHistory = {
  id: string;
  material_code: string;
  material_name: string;
  unit: string;
  source_name: string;
  latest_price?: string | null;
  inventory_price?: string | null;
  in_transit_price?: string | null;
  recorded_at: string;
};

export type ProcurementHistoryBatch = {
  id: string;
  effective_date: string;
  source_name: string;
  material_count: number;
  up_count: number;
  down_count: number;
  flat_count: number;
  missing_count: number;
  created_by: string;
  created_at: string;
};

export type ProcurementHistoryEntry = {
  id: string;
  material_id: string;
  material_code: string;
  material_name: string;
  unit: string;
  source_name: string;
  effective_date: string;
  created_at: string;
  created_by_name: string;
  latest_price?: string | null;
  previous_price?: string | null;
  inventory_price?: string | null;
  in_transit_price?: string | null;
  change?: number | null;
};

export type ProcurementHistoryBatchDetail = ProcurementHistoryBatch & {
  previous_date: string | null;
  items: ProcurementHistoryEntry[];
};

export type ProcurementMaterialDetail = {
  history_read?: {base:string;version?:string;total:number;start_date:string|null;end_date:string|null};
  comparison?: NonNullable<ProcurementBatch["comparison"]>["items"][string] | null;
  official_history: Array<{id: string; version: number; version_date: string; latest_price?: string | null; price_date: string | null; raw_price?: string | null; price_kind: string; sheet: string | null; cell: string | null; modifier?: PriceModifier | null}>;
  sources: Array<{sheet: string; row: number; purchaser: string | null; filename: string}>;
  changes?: ProcurementBatchDetail["changes"];
  material: { id: string; code: string; name: string; unit: string; archived: boolean; updated_at: string; inventory_quantity?: string | null; inventory_price?: string | null; inventory_source?: ProcurementMaterial['inventory_source'] };
  latest_price?: string | null;
  previous_price?: string | null;
  change?: number | null;
  price_date: string | null;
  status: "active" | "missing";
  history: ProcurementHistoryEntry[];
  adjustments: Array<{ id: string; target_history_id: string | null; replacement_history_id: string; reason: string; created_by: string; created_at: string }>;
};

export type ProcurementPreferences = {
  ledger_columns: string[];
  history_view: "batches" | "materials";
  ledger_view: "scroll" | "paged";
  ledger_page_size: number;
};

export type ProcurementOverview = {
  read_page?: {total:number;scope_total:number;page:number;page_size:number;mode:string;version?:string;preferred?:string;task_counts?:{involved:number;missing:number;risk:number}};
  ledger_comparison?: ProcurementBatch["comparison"] | null;
  editors?: Array<{ id: string; name: string }>;
  environment?: string;
  capabilities?: { can_edit: boolean; can_activate: boolean; can_manage_grants: boolean; can_cancel_round: boolean; can_manage_catalog: boolean };
  departments?: Array<{ id: string; name: string; material_ids: string[]; priced: number }>;
  metrics: {
    material_count: number;
    open_issue_count: number;
    missing_price_count: number;
    published_batch_count: number;
  };
  materials: ProcurementMaterial[];
  issues: ProcurementIssue[];
  batches: ProcurementBatch[];
  current_update: ProcurementUpdate | null;
  scheduled_update: ProcurementUpdate | null;
  next_action: string;
  working_state: {
    status: "draft" | "ready" | "submitted";
    submitted_by: string | null;
    submitted_at: string | null;
    submitted_by_name: string | null;
    latest_import: {
      id: string;
      source_name: string;
      effective_date: string;
      item_count: number;
      created_at: string;
      created_by_name: string;
    } | null;
  };
};

export type ProcurementImportPreview = {
  baseline_id: string | null;
  received_count: number;
  importable_count: number;
  skipped_count: number;
  rows: Array<{
      raw_values: Record<string, string>; purchaser: string;
    code: string;
    name: string;
    unit: string;
    latest_price: string | null;
    inventory_price: string | null;
    inventory_quantity?: string | null;
    in_transit_price: string | null;
    suggested_price: string | null;
    reference_price: string | null;
    change: number | null;
    issues: string[];
    importable: boolean;
  }>;
};

export type ConversationView = "new" | "existing";

export type WorkApproval = "pending" | "approved" | "rejected";

export type ProjectIcon = 'folder'|'briefcase'|'flask'|'chart'|'code'|'book'|'lightbulb'|'palette';
export type ProjectColor = 'blue'|'green'|'amber'|'violet'|'rose'|'slate';
export type Project = {
  removed?: boolean;
  owner_id?: string | null;
  revision: number;
  id: string;
  title: string;
  icon?: ProjectIcon;
  color?: ProjectColor;
};

export type Conversation = {
  needs_input?: boolean;
  is_running?: boolean;
  pinned?: boolean;
  archived?: boolean;
  mode?: "chat" | "work" | null;
  owner_id?: string | null;
  revision: number;
  id: string;
  title: string;
  project_id: string | null;
};

export type ConversationUpdate = {title?:string;pinned?:boolean;archived?:boolean;project_id?:string|null};

export type TaskStatus = "created" | "queued" | "running" | "waiting" | "review" | "completed" | "stopped" | "failed" | "blocked";

export type ExecutionMode = "default" | "plan" | "goal";
export type ConversationMessage = {
  business_evidence?: boolean;
  answer_rating?: {vote:'up'|'down'|null;reason:string;note:string}|null;
  skill_ids?: string[];
  execution_mode?:ExecutionMode;
  execution_run_id?:string|null;
  file_ids?:string[];
  run_id?: string | null;
  execution_status?: Exclude<TaskStatus,'created'|'review'> | null;
  execution_started_at?: string | null;
  execution_ended_at?: string | null;
  owner_id?: string | null;
  role?: "user" | "assistant" | "tool";
  id: string;
  conversation_id: string;
  mode: "chat" | "work";
  content: string;
  created_at: string;
  task_id: string | null;
  task_status: TaskStatus | null;
};

export type KnowledgeItem = {
  title: string;
  scope: string;
  updated: string;
  tags: string[];
  project?: string;
};

export type SkillItem = {
  title: string;
  version: string;
  status: string;
  description: string;
  runs: number;
};

export type WorkflowItem = {
  title: string;
  version: string;
  status: string;
  description: string;
  runs: number;
  updated: string;
  owner: string;
  steps: string[];
};

export type TaskItem = {
  owner_id?: string | null;
  revision?: number;
  id: string;
  conversation_id: string;
  objective: string;
  title?: string | null;
  project_id: string | null;
  status: TaskStatus;
  created_at: string;
  latest_run: string | null;
  progress_label?: string|null;
  needs_input?: boolean;
};

export type ResearchPage = "dashboard" | "materials" | "products" | "formulas" | "history";
export const RESEARCH_PAGE_LABELS: Record<ResearchPage, string> = { dashboard: "研发看板", materials: "原料价格", products: "产品成本", formulas: "配方管理", history: "价格历史" };

export type ResearchMaterial = ProcurementMaterial & { in_formula_scope: boolean };
export type ResearchMaterialPrices = {
  batch: { version: number; price_date: string | null } | null;
  batches: Array<{ id: string; comparison?: { added_material_ids?: string[] } }>;
  ledger_comparison: ProcurementBatch["comparison"] | null;
  materials: ResearchMaterial[];
};
export type ResearchMaterialDetail = Pick<ProcurementMaterialDetail, "material" | "comparison" | "official_history" | "sources" | "adjustments" | "changes" | "history_read">;


export type SalesPage = "dashboard" | "calculate" | "estimator" | "quotes";
export const SALES_PAGE_LABELS: Record<SalesPage,string> = {dashboard:"销售看板",calculate:"产品报价",estimator:"测算工具",quotes:"报价历史"};
export type AiresultsPage = "overview" | "cases" | "submit" | "manage";
export const AIRESULTS_PAGE_LABELS: Record<AiresultsPage,string> = {overview:"概览",cases:"案例库",submit:"我的提报",manage:"提报管理"};
export type NewsItem = { title: string; source: string; url: string; published_at: string };
export type NewsData = { items: NewsItem[]; total: number; page: number; page_size: number; updated_at: string | null; delayed: boolean; sources: { name: string; status: 'ok' | 'pending' | 'delayed'; last_success: string | null }[] };
export type PersonalizationSettings = {revision:number; memory_enabled:boolean; instructions:string; updated_at:string|null; memory_count:number; legacy_memory_count:number};
export type ProjectInstructions = {revision:number; content:string|null; updated_at:string|null; source:'project'|'personal'; effective_content:string};
export type PersonalMemory = {id:string; content:string; revision:number; updated_at:string; source_conversation_id:string|null; source_title:string|null};
