export type Section = "chat" | "knowledge" | "workbench" | "tasks";

/** 联网回答引用的公开网页。 */
export type WebReference={url:string;title:string;site?:string;date?:string};

export type ModuleId = "chat" | "knowledge" | "workbench" | "tasks" | "library" | "plugins" | "skills" | "mcp";
export type ModuleVisibility = Record<ModuleId, boolean>;

export type ModuleMode = "off" | "prototype" | "active";

export type RuntimeEnvironment = "test" | "production";

export type ModuleStatus = {
  id: ModuleId;
  mode: ModuleMode;
};

export type AccessLevel = 2 | 3 | 4;

export type AccessScope = "airesults" | "workmanagement" | "knowledge" | "tasks" | "library" | "plugins" | "skills" | "mcp" | "crm" | "mes";

export type AIUsageTotals = {cost_cny: number | string; input_tokens: number; cached_tokens: number; output_tokens: number; total_tokens: number; pending_cny: number | string; requests: number};
export type AIAdminUsage = {month: string; totals: AIUsageTotals; users: (AIUsageTotals & {owner_id: string; display_name: string; department: string; monthly_cny: number | string | null})[]; departments: (AIUsageTotals & {department: string})[]; models: (AIUsageTotals & {model: string})[]; days: (AIUsageTotals & {day: number})[]; today: string};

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
  avatar_id?: number | null;
  /** AI 使用的账号，名字后显示「AI」。 */
  is_ai?: boolean;
  /** is_owner：只有这一位能分配管理员。 */
  is_owner?: boolean;
  /** 主页上的伙伴；null 是还没选过，none 是不要。只有本人的资料里才有，别人的读不到。 */
  companion?: 'owl' | 'cat' | 'none' | null;
  /** 主页怎么称呼本人；空的就不带称呼。 */
  nickname?: string;
  /** 第一次进来的介绍看过没有。 */
  welcomed?: boolean;
};

export type PersonalProfile = CurrentUser & { running_modules: ModuleId[]; password_login?: boolean; password_reset?: boolean };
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

export type ManagedUser = CurrentUser & {
  is_active: boolean;
  source?: "local" | "wecom";
  wecom_userid?: string | null;
  left_directory?: boolean;
};

export type DirectoryMember = { userid: string; name: string; department: string; job_title?: string | null; account_id: string | null };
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

export type AuditCategory = "security" | "accounts" | "modules" | "ai" | "airesults" | "workmanagement" | "other";
export type AuditPage = { items: AuditEvent[]; total: number; attention: number; daily: { date: string; total: number; attention: number }[]; actors: { id: string; name: string }[] };
export type AuditEvent = {
  category: AuditCategory;
  attention: boolean;
  id: string;
  action: string;
  target_type: string;
  target_id: string;
  created_at: string;
  actor_name: string | null;
  target_name?: string | null;
};

export type WorkbenchId = "airesults" | "workmanagement";
/** 团队工作的三层，系统管理员也按这个算。 */
export const WORK_ROLE_LABELS: Record<AccessLevel,string> = {2:"一线",3:"中层",4:"高层"};
/** 用户管理里的团队工作设置：chosen 是手动选的部门，leads、expected 是按通讯录识别的。 */
/** chosen、members 是管理员选过的；leads、range、followers 是按通讯录识别的：中层管的部门、高层只看的部门、直属下级。 */
export type WorkDuty = {name: string; enabled: boolean; department: string | null; chosen: string[]; members: string[]; leads: string[]; range: string[]; followers: string[]; suggested: AccessLevel};
export type WorkDutyChoice = {departments: string[]; members: string[]};
export type WorkDuties = {departments: {id: string; name: string; parent_id: string | null}[]; people: Record<string, WorkDuty>};
export type WorkManagementPage = "overview" | "arrange" | "projects" | "weekly";
export const WORK_MANAGEMENT_PAGE_LABELS: Record<WorkManagementPage,string> = {overview:"概览",projects:"项目",arrange:"待办",weekly:"周报"};
/** 每个工作台当前停在哪一页；新工作台在这里加一行。 */
export type WorkbenchPages = {airesults:AiresultsPage; workmanagement:WorkManagementPage};
export type WorkbenchPageChange = <Id extends WorkbenchId>(id:Id,page:WorkbenchPages[Id])=>void;

export type WorkbenchMode = "prototype" | "active" | "off";

export type WorkbenchStatus = {
  id: WorkbenchId;
  mode: WorkbenchMode;
};

export type ConversationView = "new" | "existing";

export type ProjectIcon = 'folder'|'briefcase'|'flask'|'chart'|'code'|'book'|'lightbulb'|'palette'|'users'|'target'|'rocket'|'megaphone'|'cart'|'package'|'factory'|'truck'|'wrench'|'shield'|'graduation'|'calendar'|'mail'|'message'|'database'|'file'|'calculator'|'wallet'|'scale'|'heart'|'globe'|'leaf'|'star'|'zap';
export type ProjectColor = 'blue'|'green'|'amber'|'violet'|'rose'|'slate'|'teal'|'orange';
export type Project = {
  removed?: boolean;
  owner_id?: string | null;
  revision: number;
  id: string;
  title: string;
  icon?: ProjectIcon;
  color?: ProjectColor;
  /** 团队项目下自己的聊天归在这里；名字和图标以团队项目为准 */
  team_id?: string | null;
};

export type Conversation = {
  /** 从哪段聊天交出去的；有值时在聊天里已经有卡片，侧栏不再单独列 */
  origin_conversation_id?: string | null;
  needs_input?: boolean;
  is_running?: boolean;
  pinned?: boolean;
  archived?: boolean;
  mode?: "chat" | "work" | null;
  /** 最后一条消息的时间；没有消息时为空 */
  last_message_at?: string | null;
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
  /** 从别的会话复制来的提问为 false：只是历史，不会被执行 */
  accepted?: boolean;
  business_evidence?: boolean;
  answer_rating?: {vote:'up'|'down'|null;reason:string;note:string}|null;
  skill_ids?: string[];
  execution_mode?:ExecutionMode;
  /** 计划模式的回复：这一版计划的 Markdown 正文 */
  plan?:string|null;
  /** 这次回复真正写入的个人记忆；active 为 false 表示已撤销、被替换或清除 */
  memories?:MemoryUpdate[]|null;
  /** 这次回复翻看过的以前对话 */
  chats?:PastChat[]|null;
  execution_run_id?:string|null;
  file_ids?:string[];
  run_id?: string | null;
  execution_status?: Exclude<TaskStatus,'created'|'review'> | null;
  execution_started_at?: string | null;
  execution_ended_at?: string | null;
  execution_steps?: number;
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
  /** 最新一次运行写好了计划，还没确认执行。 */
  plan_ready?: boolean;
  needs_input?: boolean;
  /** 停下来等回答时，问的第一句 */
  question?: string|null;
  /** 最近一次从什么时候开始、停下或做完 */
  moved_at?: string|null;
  /** 排队时前面还有几件 */
  ahead?: number|null;
  stop_reason?: string|null;
  /** 做好的文件 */
  files?: string[]|null;
  origin_conversation_id?: string | null;
};

export type AiresultsPage = "overview" | "cases" | "submit" | "manage" | "review";
export const AIRESULTS_PAGE_LABELS: Record<AiresultsPage,string> = {overview:"概览",cases:"案例库",submit:"我的提报",manage:"提报管理",review:"成果评审"};
export type PersonalizationSettings = {revision:number; /** 从对话里记住 */ memory_enabled:boolean; /** 回答时参考记忆 */ memory_use:boolean; /** 参考以前的对话 */ history_search:boolean; instructions:string; /** 没写过个人指令，正在用系统默认的一份 */ instructions_default:boolean; updated_at:string|null; memory_count:number; legacy_memory_count:number; /** 卡片上改过什么的记录 */ card_signal_count:number};
export type ProjectInstructions = {revision:number; content:string|null; updated_at:string|null; source:'project'|'personal'; effective_content:string};
export type PastChat = {id:string; title:string; date:string};
export type MemoryUpdate = {id:string; text:string; removed?:boolean; active?:boolean};
export type PersonalMemory = {id:string; content:string; revision:number; updated_at:string; source_conversation_id:string|null; source_title:string|null};
