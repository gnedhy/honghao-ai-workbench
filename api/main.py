from __future__ import annotations

import asyncio
import gzip
import logging
import mimetypes
import re
from collections.abc import AsyncIterator
from contextlib import ExitStack, asynccontextmanager, suppress
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import psycopg
from api.postgres import transaction
from typing import Annotated, Literal, cast
from urllib.parse import quote
from uuid import UUID

from fastapi import FastAPI, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from starlette.datastructures import Headers
from starlette.middleware.gzip import GZipMiddleware, GZipResponder
from starlette.types import Message, Receive, Scope, Send
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, field_validator

from api.authorization import AuthorizationStore
from api.feedback import FeedbackStore, create_feedback_router
from api.workspace_files import FileValidationError, create_files_router
from api.mcp_connections import create_mcp_router
from api.wecom_cli import create_router as create_wecom_router
from api.workspace_skills import create_skills_router
from api.personalization import create_personalization_router
from api.database import Database, SubmissionConflictError, WorkspaceAccessError, WorkspaceNotFoundError, WorkspaceConflictError
from api.identity import ADMIN_SCOPES, AVATAR_COUNT, DuplicateIdentityError, IdentityStore, LoginRefused, PASSWORD_MIN_LENGTH, SESSION_COOKIE_NAME, INITIAL_ACCOUNT_PASSWORD
from api import chat_work, second_brain_chat, wecom, wecom_cards
from api.knowledge import InvalidKnowledgeSourceError, KnowledgeStore
from api.modules import (
    MODULE_IDS,
    ModuleId,
    ModuleMode,
    RuntimeEnvironment,
    REQUIRED_ACTIVATION_REVIEWS,
    create_activation_confirmation,
    create_activation_review_record,
    reusable_activation_review,
    load_persisted_module_modes,
    module_for_api_path,
    AI_MODULES,
    effective_module_mode,
    managed_module_ids,
    save_persisted_module_modes,
)
from api.settings import Settings
from api.codex_runtime import CodexRuntime, RuntimeBlocked
from api.workbenches import (
    WORKBENCH_IDS,
    WorkbenchId,
    WorkbenchMode,
    load_persisted_workbench_modes,
    save_persisted_workbench_modes,
)
from api.operations import readiness_checks, service_marker
from api.airesults import AiResultsStore, create_airesults_router
from api.airesults_review import ModelClient, ReviewDesk
from api.team_project import TeamProjects, create_team_project_router
from api.work_management import WorkManagementStore, create_work_management_router
from api.work_management_reports import ReportStore, create_reports_router
from api.notices import create_notices_router
from api.update_notice import UpdateNotice, create_update_notice_router
from api.access_notice import ASK_LIMIT, TEXT_LIMIT, TITLE_LIMIT, AccessNotice, NoticeUnavailable


API_VERSION = "1.2.1"
SERVICE_NAME = "honghao-ai-api"
PUBLIC_API_PATHS = ("/api/health", "/api/readiness", "/api/login", "/api/auth/wecom/config", "/api/auth/wecom/start", "/api/auth/wecom/callback")


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str
    api_version: str
    environment: RuntimeEnvironment | None


class ReadinessResponse(BaseModel):
    status: Literal["ready", "not_ready"]
    checks: dict[str, Literal["ok", "failed"]]


class WorkbenchStatusResponse(BaseModel):
    id: WorkbenchId
    mode: WorkbenchMode


class ModuleStatusResponse(BaseModel):
    id: ModuleId
    mode: ModuleMode


class AdminModuleStatusResponse(BaseModel):
    can_change: bool = False
    id: ModuleId
    current_mode: ModuleMode
    pending_mode: ModuleMode
    can_reactivate: bool = False


class AdminWorkbenchStatusResponse(BaseModel):
    can_change: bool = False
    id: WorkbenchId
    current_mode: WorkbenchMode
    pending_mode: WorkbenchMode
    can_reactivate: bool = False


class AdminModuleSettingsResponse(BaseModel):
    environment: RuntimeEnvironment
    modules: list[AdminModuleStatusResponse]
    workbenches: list[AdminWorkbenchStatusResponse]


class ModuleSettingUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: ModuleMode
    confirmed: bool = Field(default=False, strict=True)
    reviews: list[Literal["business", "security", "code", "rollback"]] = Field(default_factory=list)
    issue_url: Annotated[str, StringConstraints(pattern=r"^https://github\.com/[^/]+/[^/]+/issues/\d+$", max_length=500)] | None = None
    pull_request_url: Annotated[str, StringConstraints(pattern=r"^https://github\.com/[^/]+/[^/]+/pull/\d+$", max_length=500)] | None = None


def activation_record(update: ModuleSettingUpdate, actor_id: str, previous: dict[str, object] | None) -> dict[str, object]:
    if update.reviews:
        if set(update.reviews) != REQUIRED_ACTIVATION_REVIEWS:
            raise HTTPException(status_code=422, detail="Production activation requires business, security, code, and rollback reviews")
        return create_activation_review_record(
            update.reviews, reviewed_by=actor_id, issue_url=update.issue_url or "",
            pull_request_url=update.pull_request_url or "",
        )
    if update.confirmed:
        return create_activation_confirmation(actor_id)
    if previous is not None:
        return previous
    raise HTTPException(status_code=422, detail="请确认启用此功能")


class LoginRequest(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    password: Annotated[str, StringConstraints(min_length=1, max_length=1_000)]
    # 只在初始密码或重设后的密码第一次登录时带上。
    new_password: Annotated[str, StringConstraints(min_length=1, max_length=1_000)] | None = None


AccessLevel = Literal[2, 3, 4]
AccessScope = Literal["airesults", "workmanagement", "knowledge", "tasks", "library", "plugins", "skills", "mcp", "crm", "mes"]


class CurrentUserResponse(BaseModel):
    disabled_workbenches: list[WorkbenchId] = Field(default_factory=list)
    id: str
    username: str
    display_name: str
    department: str | None
    primary_department_id: str | None = None
    additional_department_ids: list[str] = Field(default_factory=list)
    departments: list[dict] = Field(default_factory=list)
    is_system_admin: bool
    ai_enabled: bool = False
    scope_levels: dict[AccessScope, AccessLevel]
    avatar_id: int | None = None
    is_ai: bool = False
    # is_owner：只有这一位能分配管理员。
    is_owner: bool = False


class MeResponse(CurrentUserResponse):
    # 主页上的伙伴和称呼只给本人看，管理员的人员列表里没有。companion 为空是还没选过。
    companion: Literal["owl", "cat", "none"] | None = None
    nickname: str = ""
    welcomed: bool = False


class CompanionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    companion: Literal["owl", "cat", "none"] | None = None
    nickname: Annotated[str, StringConstraints(strip_whitespace=True, max_length=8, pattern=r"^[^\x00-\x1f\x7f<>]*$")] | None = None

    welcomed: Literal[True] | None = None

    @field_validator("nickname")
    @classmethod
    def fits_four_characters(cls, value: str | None) -> str | None:
        # 最多 4 个中文字；英文、数字窄一半，两个算一个字。页面上 src/buddy/greet.ts 是同一个算法。
        if value and sum(2 if ord(letter) > 255 else 1 for letter in value) > 8:
            raise ValueError("称呼最多 4 个中文字，或 8 个字母")
        return value


class AvatarUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    avatar_id: Annotated[int, Field(ge=1, le=AVATAR_COUNT, strict=True)]


class UserResponse(CurrentUserResponse):
    is_active: bool
    source: Literal["local", "wecom"] = "local"
    wecom_userid: str | None = None
    left_directory: bool = False


class DirectorySync(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: bool = False


class WeComBinding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    userid: Annotated[str, StringConstraints(min_length=1, max_length=64)] | None


class UserCreate(BaseModel):
    disabled_workbenches: list[WorkbenchId] = Field(default_factory=list)
    model_config = ConfigDict(extra="forbid")

    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[A-Za-z0-9._-]+$")]
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    department: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)] | None = None
    password: Annotated[str, StringConstraints(min_length=1, max_length=1_000)] = INITIAL_ACCOUNT_PASSWORD
    is_system_admin: bool = False
    ai_enabled: bool = False
    scope_levels: dict[AccessScope, AccessLevel] = Field(default_factory=dict)
    primary_department_id: str | None = None
    additional_department_ids: list[str] = Field(default_factory=list)

    @field_validator('password')
    @classmethod
    def validate_initial_password(cls, value: str) -> str:
        if value != INITIAL_ACCOUNT_PASSWORD and len(value) < 12:
            raise ValueError('使用默认初始密码，或设置至少12个字符的自定义密码')
        return value


class UserUpdate(BaseModel):
    disabled_workbenches: list[WorkbenchId] | None = None
    model_config = ConfigDict(extra="forbid")

    is_active: bool | None = None
    is_system_admin: bool | None = None
    ai_enabled: bool | None = None
    scope_levels: dict[AccessScope, AccessLevel] | None = None


class AccessNoticeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Annotated[str, StringConstraints(max_length=TITLE_LIMIT * 2)]
    text: Annotated[str, StringConstraints(max_length=TEXT_LIMIT * 2)]


class AccessNoticeRevise(AccessNoticeBody):
    ask: Annotated[str, StringConstraints(max_length=ASK_LIMIT)]


class ProfileResponse(MeResponse):
    # 系统里没关掉的模块，不按本人权限过滤：资料页据此逐项标明「已开通／未开通」。
    running_modules: list[ModuleId] = Field(default_factory=list)
    # 能否用账号名和密码登录；不能的不显示修改密码。
    password_login: bool = True
    # 从企业微信进入的，可以不填原密码重设。
    password_reset: bool = False


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    department: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] | None = None


class MembershipUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    primary_department_id: str | None
    additional_department_ids: list[str] = Field(default_factory=list, max_length=1000)


class AdminProfileUpdate(ProfileUpdate):
    membership: MembershipUpdate | None = None
    is_ai: bool | None = None


class DepartmentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    parent_id: str | None = None


class PasswordReset(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    new_password: Annotated[str, StringConstraints(min_length=1, max_length=1000)]
    confirm_password: Annotated[str, StringConstraints(min_length=1, max_length=1000)]


class PasswordUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    current_password: Annotated[str, StringConstraints(min_length=1, max_length=1000)]
    new_password: Annotated[str, StringConstraints(min_length=1, max_length=1000)]
    confirm_password: Annotated[str, StringConstraints(min_length=1, max_length=1000)]

AuditCategory = Literal["security", "accounts", "modules", "ai", "airesults", "workmanagement", "other"]


class AuditEventResponse(BaseModel):
    id: str
    action: str
    target_type: str
    target_id: str
    created_at: str
    actor_name: str | None
    target_name: str | None = None
    category: AuditCategory
    attention: bool


class AuditActorResponse(BaseModel):
    id: str
    name: str


class AuditDayResponse(BaseModel):
    date: str
    total: int
    attention: int


class AuditPageResponse(BaseModel):
    items: list[AuditEventResponse]
    total: int
    attention: int
    daily: list[AuditDayResponse]
    actors: list[AuditActorResponse]


ProjectIcon = Literal['folder','briefcase','flask','chart','code','book','lightbulb','palette','users','target','rocket','megaphone','cart','package','factory','truck','wrench','shield','graduation','calendar','mail','message','database','file','calculator','wallet','scale','heart','globe','leaf','star','zap']
ProjectColor = Literal['blue','green','amber','violet','rose','slate','teal','orange']


class ProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class ProjectResponse(BaseModel):
    id: str
    title: str
    owner_id: str | None
    revision: int
    icon: ProjectIcon
    color: ProjectColor
    removed: bool = False
    # 团队项目下自己的聊天归在这里；名字和图标以团队项目为准。
    team_id: str | None = None


class ProjectSubmission(ProjectCreate):
    submission_key: UUID | None = None
    icon: ProjectIcon = 'folder'
    color: ProjectColor = 'blue'
    instructions: str | None = Field(default=None, max_length=16000)


class ProjectUpdate(ProjectCreate):
    revision: int | None = Field(default=None, gt=0, strict=True)
    icon: ProjectIcon | None = None
    color: ProjectColor | None = None
    removed: bool | None = None


class ConversationCreate(ProjectCreate):
    project_id: str | None = None


class ConversationResponse(BaseModel):
    origin_conversation_id: str | None = None
    needs_input: bool = False
    is_running: bool = False
    pinned: bool = False
    archived: bool = False
    id: str
    title: str
    owner_id: str | None
    revision: int
    project_id: str | None
    mode: Literal["chat", "work"] | None = None
    last_message_at: str | None = None


class ConversationProjectUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int | None = Field(default=None, gt=0, strict=True)
    project_id: str | None = None
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    pinned: bool | None = Field(default=None, strict=True)
    archived: bool | None = Field(default=None, strict=True)


class ConversationDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int | None = Field(default=None, gt=0, strict=True)


class ConversationSubmission(BaseModel):
    skill_ids: list[UUID] = Field(default_factory=list,max_length=20)
    execution_mode: Literal["default","plan","goal"] = "default"
    model_config = ConfigDict(extra="forbid")
    task_id: str | None = None
    mode: Literal["chat", "work"]
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10_000)]
    submission_key: UUID
    file_ids: list[UUID] = Field(default_factory=list,max_length=50)


class InitialConversationSubmission(ConversationSubmission):
    source_answer_id: UUID | None = None
    task_id: None = None
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    project_id: str | None = None


TaskStatus = Literal["created", "queued", "running", "waiting", "review", "completed", "stopped", "failed", "blocked"]


class MessageResponse(BaseModel):
    business_evidence: bool = False
    answer_rating: dict | None = None
    skill_ids: list[str] = Field(default_factory=list)
    execution_mode: Literal["default","plan","goal"] = "default"
    plan: str | None = None
    memories: list[dict] | None = None
    chats: list[dict] | None = None
    execution_run_id: str | None = None
    accepted: bool = True
    file_ids: list[str] = Field(default_factory=list)
    run_id: str | None = None
    execution_status: Literal['queued','running','waiting','completed','stopped','failed','blocked'] | None = None
    execution_started_at: str | None = None
    execution_ended_at: str | None = None
    execution_steps: int = 0
    owner_id: str | None
    role: Literal["user", "assistant", "tool"]
    id: str
    conversation_id: str
    mode: Literal["chat", "work"]
    content: str
    created_at: str
    task_id: str | None
    task_status: TaskStatus | None


class TaskResponse(BaseModel):
    owner_id: str | None
    revision: int
    id: str
    conversation_id: str
    objective: str
    title: str | None = None
    project_id: str | None
    status: TaskStatus
    created_at: str
    latest_run: str | None
    progress_label: str | None = None
    plan_ready: bool = False
    needs_input: bool = False
    question: str | None = None
    moved_at: str | None = None
    ahead: int | None = None
    stop_reason: str | None = None
    files: list[str] | None = None
    origin_conversation_id: str | None = None


class TaskRunResponse(BaseModel):
    id: str
    task_id: str
    owner_id: str | None
    input_message_id: str
    status: Literal["queued", "running", "waiting", "completed", "stopped", "failed", "blocked"]
    started_at: str | None
    queued_at: str | None = None
    ended_at: str | None
    waiting_reason: str | None
    stop_reason: str | None
    runtime_version: str
    model: str | None = None
    effort: str | None = None
    model_config_revision: int | None = None
    phase: Literal['queued', 'starting', 'generating', 'ended']
    output: str
    model_requests: int
    reported_model_tokens: int = Field(validation_alias='model_tokens')
    model_network_ms: int
    accepted_at: str | None = None
    accepted_by: str | None = None


class TaskAcceptance(BaseModel):
    model_config = ConfigDict(extra='forbid')
    revision: int = Field(gt=0, strict=True)
    run_id: str = Field(min_length=1, max_length=100)


class TaskAcceptanceUndo(BaseModel):
    model_config = ConfigDict(extra='forbid')
    revision: int = Field(gt=0, strict=True)


class SubmissionResponse(BaseModel):
    message: MessageResponse
    task: TaskResponse | None


class InitialSubmissionResponse(SubmissionResponse):
    conversation: ConversationResponse


class ExecutionAction(BaseModel):
    model_config = ConfigDict(extra='forbid')


class ExecutionSteer(ExecutionAction):
    request_id: UUID
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class ExecutionAnswer(ExecutionAction):
    question_id: UUID
    answers: Annotated[dict[Annotated[str, StringConstraints(min_length=1,max_length=4000)], Annotated[list[Annotated[str, StringConstraints(min_length=1,max_length=4000)]], Field(min_length=0,max_length=1)]], Field(min_length=1,max_length=3)]
    remember: bool = False


class ExecutionSelection(ExecutionAction):
    model: Literal['deepseek-flash','deepseek-v4-pro'] | None = None
    effort: Literal['auto','low','high','max'] | None = None


class MessageEdit(ExecutionSelection):
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10_000)]


class AIConfigUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    revision: int = Field(gt=0, strict=True)
    value: dict


class AICredentialUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    key: str = Field(min_length=8,max_length=512)


class AIConnectionTest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    model: Literal['deepseek-flash','deepseek-v4-pro'] = 'deepseek-flash'


class KnowledgeSourceResponse(BaseModel):
    id: str
    filename: str
    mime_type: str
    size_bytes: int
    sha256: str
    safety_status: Literal["quarantined", "confirmed"]
    processing_status: Literal["not_started", "processing", "parsed", "awaiting_ocr", "encrypted", "parse_failed"]
    failure_reason: str | None
    duplicate_of: str | None
    created_at: str
    read_min_level: int
    read_scope_ids: list[AccessScope]


class KnowledgeVersionResponse(BaseModel):
    id: str
    status: Literal["draft"]
    created_at: str
    source_ids: list[str]


class KnowledgeVersionCreate(BaseModel):
    source_ids: Annotated[list[str], Field(min_length=2)]


def create_app(settings: Settings | None = None, *, static_dir: Path | None = None) -> FastAPI:
    runtime_settings = settings or Settings.from_environment()
    static_root = static_dir.resolve() if static_dir is not None else None
    database = Database(runtime_settings.database_url)
    identities = IdentityStore(runtime_settings.database_url)
    authorization = AuthorizationStore(runtime_settings.database_url)
    knowledge = KnowledgeStore(runtime_settings.database_url, runtime_settings.data_dir)
    feedback = FeedbackStore(runtime_settings.database_url)
    ai_runtime = CodexRuntime(runtime_settings)
    directory = wecom.DirectoryStore(runtime_settings.database_url, wecom.WeComConfig.from_environment(), identities)
    airesults = AiResultsStore(runtime_settings.database_url, runtime_settings.data_dir, directory.client)
    work_management = WorkManagementStore(runtime_settings.database_url, runtime_settings.data_dir, directory.client)
    team_projects = TeamProjects(work_management)
    if runtime_settings.workbench_modes["workmanagement"] != "off":
        ai_runtime.personalization.team_instructions, ai_runtime.team_brief = team_projects.instructions, team_projects.brief
    model_client = ModelClient(ai_runtime)
    review_desk = ReviewDesk(airesults, model_client)
    work_reports = ReportStore(work_management, model_client, identities.get_user)
    access_notice = AccessNotice(directory.client, model_client)
    brain_keeper = second_brain_chat.Keeper(runtime_settings, ai_runtime)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.startup_error = None
        async def run_directory_sync() -> None:
            while True:
                try:
                    if await asyncio.to_thread(directory.auto_sync_due):
                        await asyncio.to_thread(directory.sync, trigger="auto")
                except (wecom.WeComError, wecom.SyncNeedsConfirmation, OSError, RuntimeError, ValueError, psycopg.Error):
                    pass  # 结果已记入同步记录，用户管理页会显示。
                await asyncio.sleep(600)

        directory_task: asyncio.Task[None] | None = None

        async def run_price_sync() -> None:
            while True:
                try:
                    if await asyncio.to_thread(ai_runtime.control.price_sync_due):
                        result = await asyncio.to_thread(ai_runtime.control.sync_prices)
                        if result['changed']:
                            await asyncio.to_thread(authorization.audit, 'ai.config.saved', actor_user_id=None, target_type='ai_config', target_id='models')
                except (OSError, RuntimeError, ValueError, psycopg.Error):
                    pass  # 读不到沿用上次的价，计算口径页会提示。
                await asyncio.sleep(600)

        price_task: asyncio.Task[None] | None = None

        async def run_airesults_notifications() -> None:
            # 启动后先把还没转过的分享 PPT 转好，第一次打开预览不用等
            await asyncio.to_thread(airesults.warm_deck_previews)
            while True:
                await asyncio.sleep(60)
                await asyncio.to_thread(airesults.send_due_notifications)  # 自己不抛错，没发成的下一轮再试。
                await asyncio.to_thread(review_desk.start_due, identities.get_user)  # 同上

        airesults_task: asyncio.Task[None] | None = None

        async def run_weekly_reports() -> None:
            while True:
                await asyncio.sleep(60)
                await asyncio.to_thread(work_reports.write_due)  # 自己不抛错。

        reports_task: asyncio.Task[None] | None = None

        async def run_second_brain() -> None:
            while True:
                await asyncio.sleep(60)
                await asyncio.to_thread(brain_keeper.tick)  # 自己不抛错，整理在后台线程里跑。

        brain_task: asyncio.Task[None] | None = None

        with ExitStack() as stack:
            try:
                runtime_settings.ensure_directories()
                stack.enter_context(service_marker(runtime_settings))
                if any(value != "ok" for value in readiness_checks(runtime_settings).values()):
                    raise RuntimeError("数据库尚未准备好，请由迁移账号显式完成迁移并核对环境")
                knowledge.initialize()
                app.state.database = database
                app.state.identities = identities
                app.state.authorization = authorization
                app.state.ai_runtime = ai_runtime
                ai_runtime.recover()
                app.state.knowledge = knowledge
                app.state.review_desk = review_desk
                if runtime_settings.workbench_modes["airesults"] == "active":
                    review_desk.recover()
                if runtime_settings.workbench_modes["workmanagement"] == "active":
                    work_reports.recover()
                    reports_task = asyncio.create_task(run_weekly_reports())
                if runtime_settings.environment == 'production' and runtime_settings.module_modes['chat'] == 'active':
                    price_task = asyncio.create_task(run_price_sync())
                if second_brain_chat.enabled(runtime_settings):
                    brain_keeper.recover()
                    brain_task = asyncio.create_task(run_second_brain())
                if directory.config is not None:
                    directory_task = asyncio.create_task(run_directory_sync())
                    if runtime_settings.workbench_modes["airesults"] == "active":
                        airesults_task = asyncio.create_task(run_airesults_notifications())
            except (OSError, RuntimeError, ValueError, psycopg.Error):
                app.state.startup_error = "数据库或运行配置未就绪"
            try:
                yield
            finally:
                if getattr(app.state, 'database', None) is not None:
                    await asyncio.to_thread(ai_runtime.close)
                for task in (directory_task, airesults_task, reports_task, brain_task, price_task):
                    if task is not None:
                        task.cancel()
                        with suppress(asyncio.CancelledError):
                            await task

    # 接口说明页不公开。
    app = FastAPI(title="搭子 API", version=API_VERSION, lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(JsonCompression, minimum_size=1000, compresslevel=6)

    @app.exception_handler(RuntimeBlocked)
    async def ai_execution_error(request: Request, error: RuntimeBlocked):
        if str(error)=='queue_full':
            return JSONResponse(status_code=429,content={'detail':'等待队列已满，请取消已有等待或稍后再试。'})
        return JSONResponse(status_code=503, content={'detail': 'AI 执行暂时不可用，请核对运行配置或稍后重试'})

    @app.exception_handler(psycopg.Error)
    async def database_error(request: Request, error: psycopg.Error):
        # 只记是哪一类错，不记语句和数据
        logging.getLogger(__name__).error("Database error on %s %s: %s %s", request.method, request.url.path, type(error).__name__, error.sqlstate or "")
        return JSONResponse(status_code=503, content={"detail": "数据库暂时不可用，请稍后重试"})

    @app.exception_handler(PermissionError)
    async def permission_error(request: Request, error: PermissionError):
        return JSONResponse(status_code=403, content={"detail": "当前账号无权执行此操作"})

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        if request.url.path == "/api/me/password":
            return JSONResponse(status_code=422, content={"detail": "请填写当前密码及两次新密码，新密码不可为空且不能超过 1000 个字符，且不能包含其他字段"})
        return await request_validation_exception_handler(request, error)

    def current_user(request: Request, *, revalidate: bool = False) -> dict:
        if request.method in {'GET','HEAD','OPTIONS'} and not revalidate and getattr(request.state,'current_user',None) is not None:
            return request.state.current_user
        token = request.cookies.get(SESSION_COOKIE_NAME)
        user = identities.user_for_session(token) if token else None
        if user is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        return user

    def require_system_admin(request: Request) -> dict:
        user = current_user(request)
        if not user["is_system_admin"]:
            raise HTTPException(status_code=403, detail="System administrator required")
        return user

    def require_owner(actor: dict) -> None:
        if not actor["is_owner"]:
            raise HTTPException(status_code=403, detail="你的账号无法分配系统管理员、重新启用管理员账号，也无法停用此管理员账号")

    def require_feature(module_id: ModuleId, user: dict) -> None:
        if effective_module_mode(runtime_settings.module_modes, module_id) == "off":
            raise HTTPException(status_code=404, detail="Module not available")
        if not authorization.has_module_access(
            user["is_system_admin"], user["scope_levels"], module_id, "POST", ai_enabled=user["ai_enabled"]
        ):
            raise HTTPException(status_code=403, detail="Permission denied")

    def feature_allowed(module_id: ModuleId, user: dict) -> bool:
        return effective_module_mode(runtime_settings.module_modes, module_id) != "off" and authorization.has_module_access(
            user["is_system_admin"], user["scope_levels"], module_id, "POST", ai_enabled=user["ai_enabled"])

    def ensure_submission_modules_available(mode: Literal["chat", "work"], user: dict) -> None:
        if mode == "work":
            require_feature("tasks", user)

    def can_read_source(source: dict, user: dict) -> bool:
        return user["is_system_admin"] or any(
            user["scope_levels"].get(scope_id, 0) >= source["read_min_level"]
            for scope_id in source["read_scope_ids"]
        )

    def readable_source(source_id: str, request: Request) -> dict:
        source = knowledge.get_source(source_id)
        if source is None:
            raise HTTPException(status_code=404, detail="Knowledge source not found")
        if not can_read_source(source, current_user(request)):
            raise HTTPException(status_code=404, detail="Knowledge source not found")
        return source

    @app.middleware("http")
    async def guard_disabled_modules(request: Request, call_next):
        module_id = module_for_api_path(request.url.path)
        expected_actor = request.headers.get('X-Workspace-Actor')
        if (module_id in AI_MODULES or request.url.path=='/api/me/ai-usage') and expected_actor:
            actor = getattr(request.state, 'current_user', None)
            if actor is None or actor['id'] != expected_actor:
                return JSONResponse(status_code=401, content={'detail':'Workspace identity changed; reload the session'})
        if module_id is not None and effective_module_mode(runtime_settings.module_modes, module_id) == "off":
            return JSONResponse(status_code=404, content={"detail": "Module not available"})
        if module_id is not None and request.url.path != "/api/admin/mcp-connections":
            user = getattr(request.state, "current_user", None)
            if module_id == "workbench" and user:
                scope = request.url.path.removeprefix("/api/workbenches/").split("/", 1)[0]
                if scope in user["disabled_workbenches"]:
                    return JSONResponse(status_code=403, content={"detail": "当前账号未获此工作台使用权"})
            access_method = request.method
            if request.url.path.startswith(("/api/workbenches/airesults/", "/api/workbenches/workmanagement/")):
                # 提报人只有查看级也要能提交自己的提报，团队工作的员工也能建任务；每个接口在工作台内部再按级别检查。
                access_method = "GET"
            if user is None or not authorization.has_module_access(
                user["is_system_admin"], user["scope_levels"], module_id, access_method, ai_enabled=user["ai_enabled"]
            ):
                return JSONResponse(status_code=403, content={"detail": "Permission denied"})
        if request.url.path.startswith("/api/skills/from-file/"):
            try:
                require_feature("library", request.state.current_user)
            except HTTPException as error:
                return JSONResponse(status_code=error.status_code, content={"detail": error.detail})
        return await call_next(request)

    @app.middleware("http")
    async def require_authentication(request: Request, call_next):
        if request.url.path.startswith("/api/") and request.url.path not in PUBLIC_API_PATHS:
            token = request.cookies.get(SESSION_COOKIE_NAME)
            try:
                user = await asyncio.to_thread(identities.user_for_session, token) if token else None
            except psycopg.Error:
                return JSONResponse(status_code=503, content={"detail": "Service not ready"})
            if user is None:
                return JSONResponse(status_code=401, content={"detail": "Authentication required"})
            request.state.current_user = user
        return await call_next(request)

    @app.middleware("http")
    async def reject_requests_while_unready(request: Request, call_next):
        if (
            getattr(request.app.state, "startup_error", None) is not None
            and request.url.path.startswith("/api/")
            and request.url.path not in {"/api/health", "/api/readiness"}
        ):
            return JSONResponse(status_code=503, content={"detail": "Service not ready"})
        return await call_next(request)

    @app.get("/api/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            service=SERVICE_NAME,
            api_version=API_VERSION,
            environment=runtime_settings.environment,
        )

    @app.get("/api/readiness", response_model=ReadinessResponse)
    def readiness() -> ReadinessResponse | JSONResponse:
        checks = readiness_checks(runtime_settings)
        checks["runtime_startup"] = (
            "failed" if app.state.startup_error is not None else "ok"
        )
        response = ReadinessResponse(
            status="ready" if all(value == "ok" for value in checks.values()) else "not_ready",
            checks=cast(dict[str, Literal["ok", "failed"]], checks),
        )
        if response.status == "not_ready":
            return JSONResponse(status_code=503, content=response.model_dump())
        return response

    def password_login_allowed(user: dict) -> bool:
        # 员工从企业微信进入后，密码登录只留给系统管理员和 AI 账号；没接企业微信时大家都用密码。
        return directory.config is None or user["is_system_admin"] or user["is_ai"]

    login_refusals = {
        "limited": (429, "密码错误次数过多，请 15 分钟后再试；从企业微信进入不受影响"),
        "closed": (403, "你的账号请从企业微信工作台进入"),
        "new_password": (428, "请先设定新密码"),
        "expired": (403, "临时密码已过期，请联系管理员重新生成"),
        "invalid": (422, f"新密码至少 {PASSWORD_MIN_LENGTH} 位，且不能与当前密码相同"),
    }

    @app.post("/api/login", response_model=MeResponse)
    def login(credentials: LoginRequest, response: Response) -> MeResponse:
        try:
            authenticated = identities.login(
                credentials.username,
                credentials.password,
                runtime_settings.session_ttl_seconds,
                staff_use_wecom=directory.config is not None,
                new_password=credentials.new_password,
            )
        except LoginRefused as refused:
            if refused.reason in ("limited", "closed", "expired"):
                authorization.audit("login.failed", actor_user_id=None, target_type="account", target_id=credentials.username)
            status, message = login_refusals[refused.reason]
            raise HTTPException(status_code=status, detail=message) from refused
        if authenticated is None:
            authorization.audit(
                "login.failed",
                actor_user_id=None,
                target_type="account",
                target_id=credentials.username,
            )
            raise HTTPException(status_code=401, detail="Invalid username or password")
        user, token = authenticated
        authorization.audit(
            "login.succeeded",
            actor_user_id=user["id"],
            target_type="account",
            target_id=user["id"],
        )
        response.set_cookie(
            SESSION_COOKIE_NAME,
            token,
            max_age=runtime_settings.session_ttl_seconds,
            httponly=True,
            samesite="strict",
            path="/api",
        )
        return MeResponse(**user)

    @app.get("/api/auth/wecom/config")
    def wecom_config() -> dict[str, bool]:
        return {"enabled": directory.config is not None}

    def _wecom_failed(reason: str) -> RedirectResponse:
        response = RedirectResponse("/?login_error=" + reason, status_code=303)
        response.delete_cookie(wecom.STATE_COOKIE_NAME, path="/api/auth/wecom")
        return response

    def _wecom_login_state(next_path: str) -> tuple[wecom.WeComConfig, str, str]:
        config = directory.config
        if config is None:
            raise HTTPException(status_code=404, detail="企业微信登录未启用")
        nonce = wecom.secrets.token_hex(16)
        return config, nonce, config.sign_state(next_path, nonce)

    def _set_wecom_state(response: Response, config: wecom.WeComConfig, cookie: str) -> None:
        # Lax：从企业微信授权页跳回来时浏览器要带上它。
        response.set_cookie(wecom.STATE_COOKIE_NAME, cookie, max_age=wecom.STATE_TTL_SECONDS,
                            httponly=True, samesite="lax", secure=config.secure_cookies, path="/api/auth/wecom")

    @app.get("/api/auth/wecom/start")
    def wecom_start(next: str = "/") -> RedirectResponse:
        config, nonce, cookie = _wecom_login_state(next)
        # 一律静默授权；头像用预设头像，不再向企业微信取。
        response = RedirectResponse(config.authorize_url(nonce), status_code=302)
        _set_wecom_state(response, config, cookie)
        return response

    @app.get("/api/auth/wecom/callback")
    def wecom_callback(request: Request, code: str = "", state: str = "") -> RedirectResponse:
        config = directory.config
        if config is None or directory.client is None:
            raise HTTPException(status_code=404, detail="企业微信登录未启用")
        target = config.read_state(request.cookies.get(wecom.STATE_COOKIE_NAME), state) if code and state else None
        if target is None:
            return _wecom_failed("wecom_state")
        try:
            userid = directory.client.userid_for_code(code)
            if userid is None:
                raise wecom.LoginDenied("not_member")
            user = directory.account_for_login(userid)
            token = identities.create_session(user["id"], runtime_settings.session_ttl_seconds, via_wecom=True)
            if token is None:
                raise wecom.LoginDenied("disabled")
        except wecom.LoginDenied as denied:
            authorization.audit("login.failed", actor_user_id=None, target_type="account", target_id="wecom:" + denied.reason)
            return _wecom_failed("wecom_" + denied.reason)
        except (wecom.WeComError, psycopg.Error):
            authorization.audit("login.failed", actor_user_id=None, target_type="account", target_id="wecom:error")
            return _wecom_failed("wecom_failed")
        authorization.audit("login.succeeded", actor_user_id=user["id"], target_type="account", target_id=user["id"])
        response = RedirectResponse(target, status_code=303)
        response.delete_cookie(wecom.STATE_COOKIE_NAME, path="/api/auth/wecom")
        response.set_cookie(SESSION_COOKIE_NAME, token, max_age=runtime_settings.session_ttl_seconds,
                            httponly=True, samesite="strict", secure=config.secure_cookies, path="/api")
        return response

    @app.get("/api/me", response_model=MeResponse)
    def me(request: Request) -> MeResponse:
        user = current_user(request)
        if user["avatar_id"] is None:
            # 清掉旧头像后还没分配的老账号：第一次进来时随机给一个。
            user = {**user, "avatar_id": (identities.set_avatar(user["id"]) or user)["avatar_id"]}
        return MeResponse(**user)

    @app.patch("/api/me/avatar", response_model=MeResponse)
    def me_avatar(update: AvatarUpdate, request: Request) -> MeResponse:
        user = identities.set_avatar(current_user(request)["id"], update.avatar_id)
        if user is None:
            raise HTTPException(status_code=404, detail="User not found")
        return MeResponse(**user)

    @app.patch("/api/me/companion", response_model=MeResponse)
    def me_companion(update: CompanionUpdate, request: Request) -> MeResponse:
        user = identities.set_companion(current_user(request)["id"], update.model_dump(exclude_none=True))
        if user is None:
            raise HTTPException(status_code=404, detail="User not found")
        return MeResponse(**user)

    @app.get("/api/me/profile", response_model=ProfileResponse)
    def me_profile(request: Request) -> ProfileResponse:
        running = [module_id for module_id in MODULE_IDS if effective_module_mode(runtime_settings.module_modes, module_id) != "off"]
        user = current_user(request)
        return ProfileResponse(**user, running_modules=running, password_login=password_login_allowed(user),
                               password_reset=password_login_allowed(user) and identities.session_via_wecom(request.cookies.get(SESSION_COOKIE_NAME, "")))

    @app.get('/api/me/ai-usage')
    def me_ai_usage(request: Request, period: Literal['7','30','all']='30'):
        user = current_user(request)
        usage = request.app.state.database.ai_usage(actor_id=user['id'], days=None if period=='all' else int(period))
        if not user['is_system_admin']:
            # 费用属于管理信息：普通账号的资料页只看用量，不看金额。
            for key in ('cost_cny', 'pending_cny', 'accounting_since'):
                usage.pop(key, None)
        return usage

    @app.patch("/api/me/profile", response_model=UserResponse)
    def update_me_profile(update: ProfileUpdate, request: Request) -> UserResponse:
        current_user(request)
        raise HTTPException(status_code=403, detail="账号资料只读，请由管理员在用户管理中调整")

    @app.post("/api/me/password")
    def me_password(update: PasswordUpdate, request: Request, response: Response) -> dict[str, str]:
        user = current_user(request)
        if not password_login_allowed(user):
            raise HTTPException(status_code=403, detail="你的账号从企业微信进入，不使用密码")
        result = identities.change_password(user["id"], request.cookies.get(SESSION_COOKIE_NAME, ""), update.current_password, update.new_password, update.confirm_password)
        errors = {"invalid": (422, f"两次新密码须一致，至少 {PASSWORD_MIN_LENGTH} 位"), "expired": (401, "登录状态已变化，请重新登录"), "wrong": (400, "当前密码不正确"), "same": (422, "新密码不能与当前密码相同"), "limited": (429, "当前密码错误次数过多，请在 15 分钟后重试")}
        if result in errors:
            status, message = errors[result]
            raise HTTPException(status_code=status, detail=message)
        response.delete_cookie(SESSION_COOKIE_NAME, path="/api", httponly=True, samesite="strict")
        return {"message": "密码已修改，所有登录会话已退出，请重新登录。"}

    @app.post("/api/me/password/reset", status_code=204)
    def me_password_reset(update: PasswordReset, request: Request) -> None:
        user = current_user(request)
        if not password_login_allowed(user):
            raise HTTPException(status_code=403, detail="你的账号从企业微信进入，不使用密码")
        if update.new_password != update.confirm_password or len(update.new_password) < PASSWORD_MIN_LENGTH:
            raise HTTPException(status_code=422, detail=f"两次新密码须一致，至少 {PASSWORD_MIN_LENGTH} 位")
        if not identities.reset_own_password(user["id"], request.cookies.get(SESSION_COOKIE_NAME, ""), update.new_password):
            raise HTTPException(status_code=403, detail="请从企业微信重新打开后再重设密码")

    @app.post("/api/users/{user_id}/temporary-password")
    def temporary_password(user_id: str, request: Request, response: Response) -> dict[str, str]:
        with transaction(runtime_settings.database_url, write=True):
            actor = require_system_admin(request)
            if not actor["is_owner"]:
                raise HTTPException(status_code=403, detail="你的账号无法重置他人的密码")
            if user_id == actor["id"]:
                raise HTTPException(status_code=422, detail="自己的密码请在“我的账号”里修改")
            target = identities.get_user(user_id)
            if target is None:
                raise HTTPException(status_code=404, detail="User not found")
            if not password_login_allowed(target):
                raise HTTPException(status_code=409, detail="这个账号从企业微信进入，不使用密码")
            issued = identities.issue_temporary_password(user_id, actor_id=actor["id"])
            if issued is None:
                raise HTTPException(status_code=409, detail="账号已停用，请先启用")
        response.headers["Cache-Control"] = "no-store"
        return {"temporary_password": issued[0], "expires_at": issued[1]}

    @app.patch("/api/users/{user_id}/profile", response_model=UserResponse)
    def update_profile(user_id: str, update: AdminProfileUpdate, request: Request) -> UserResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = require_system_admin(request)
            target = identities.get_user(user_id)
            if update.is_ai and target is not None and target["wecom_userid"]:
                raise HTTPException(status_code=409, detail="已绑定企业微信的账号不能设为 AI 账号")
            # AI 账号不在通讯录里，部门由管理员指定。
            is_ai = update.is_ai if update.is_ai is not None else bool(target and target["is_ai"])
            if update.membership is not None and not is_ai:
                require_manual_directory()
            if target is not None and target["wecom_userid"] and update.display_name != target["display_name"]:
                raise HTTPException(status_code=409, detail="姓名来自企业微信通讯录，请在企业微信里修改")
            try:
                user = identities.update_profile(user_id, actor_id=actor["id"], display_name=update.display_name, department=update.department or None, membership=update.membership.model_dump() if update.membership is not None else None, is_ai=update.is_ai)
            except PermissionError as error:
                raise HTTPException(status_code=403, detail="Administrator required") from error
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
            if user is None:
                raise HTTPException(status_code=404, detail="User not found")
            return UserResponse(**user)

    @app.post("/api/logout", status_code=204)
    def logout(request: Request, response: Response) -> None:
        token = request.cookies.get(SESSION_COOKIE_NAME)
        if token is None:
            raise HTTPException(status_code=401, detail="Authentication required")
        identities.logout(token)
        response.delete_cookie(SESSION_COOKIE_NAME, path="/api", httponly=True, samesite="strict")

    @app.post("/api/users", response_model=UserResponse, status_code=201)
    def create_user(user: UserCreate, request: Request) -> UserResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = require_system_admin(request)
            if user.is_system_admin:
                require_owner(actor)
            if user.primary_department_id or user.additional_department_ids or user.department:
                require_manual_directory()
            try:
                created = identities.create_user(
                    username=user.username,
                    display_name=user.display_name,
                    department=user.department,
                    password=user.password,
                    is_system_admin=user.is_system_admin,
                    ai_enabled=user.ai_enabled if "ai_enabled" in user.model_fields_set else None,
                    scope_levels=user.scope_levels if "scope_levels" in user.model_fields_set else None,
                    disabled_workbenches=user.disabled_workbenches,
                    primary_department_id=user.primary_department_id,
                    additional_department_ids=user.additional_department_ids,
                    must_change_password=user.password == INITIAL_ACCOUNT_PASSWORD,
                )
            except DuplicateIdentityError as error:
                raise HTTPException(status_code=409, detail="User already exists") from error
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
            authorization.audit(
                "user.created",
                actor_user_id=actor["id"],
                target_type="account",
                target_id=created["id"],
            )
            return UserResponse(**created)

    @app.get("/api/users", response_model=list[UserResponse])
    def list_users(request: Request) -> list[UserResponse]:
        require_system_admin(request)
        return [UserResponse(**user) for user in identities.list_users()]

    from api.organization import OrganizationStore
    organization = OrganizationStore(runtime_settings.database_url)

    @app.get('/api/departments')
    def list_departments(request: Request):
        require_system_admin(request)
        return organization.list_departments()

    def require_manual_directory() -> None:
        if directory.managed():
            raise HTTPException(status_code=409, detail="部门和人员归属来自企业微信通讯录，请在企业微信里调整后同步")

    @app.get("/api/admin/directory")
    def directory_status(request: Request):
        require_system_admin(request)
        return directory.status()

    @app.post("/api/admin/directory/sync")
    def directory_sync(update: DirectorySync, request: Request):
        actor = require_system_admin(request)
        if directory.config is None:
            raise HTTPException(status_code=409, detail="还没有配置企业微信")
        try:
            return directory.sync(trigger="manual", actor_id=actor["id"], confirm=update.confirm)
        except wecom.SyncNeedsConfirmation as pending:
            return JSONResponse(status_code=409, content={"detail": "本次同步会停用较多账号，请确认", "needs_confirmation": True, "names": pending.names})
        except wecom.WeComError as error:
            raise HTTPException(status_code=502, detail=str(error)) from error

    @app.post("/api/admin/directory/members/{userid}/account", response_model=UserResponse, status_code=201)
    def open_wecom_account(userid: str, request: Request):
        actor = require_system_admin(request)
        try:
            return UserResponse(**directory.open_account(userid, actor_id=actor["id"]))
        except LookupError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except wecom.WeComError as error:
            raise HTTPException(status_code=502, detail=str(error)) from error

    @app.put("/api/users/{user_id}/wecom", response_model=UserResponse)
    def bind_wecom(user_id: str, update: WeComBinding, request: Request):
        actor = require_system_admin(request)
        try:
            user = directory.bind(user_id, update.userid, actor_id=actor["id"])
        except PermissionError as error:
            raise HTTPException(status_code=403, detail=str(error)) from error
        except LookupError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        if user is None:
            raise HTTPException(status_code=404, detail="User not found")
        return UserResponse(**user)

    @app.post('/api/departments', status_code=201)
    def create_department(update: DepartmentUpdate, request: Request):
        actor = require_system_admin(request)
        require_manual_directory()
        try:
            return organization.save(actor['id'], update.name, update.parent_id)
        except PermissionError as error:
            raise HTTPException(status_code=403, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.patch('/api/departments/{department_id}')
    def edit_department(department_id: str, update: DepartmentUpdate, request: Request):
        actor = require_system_admin(request)
        require_manual_directory()
        try:
            return organization.save(actor['id'], update.name, update.parent_id, department_id)
        except PermissionError as error:
            raise HTTPException(status_code=403, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.delete('/api/departments/{department_id}', status_code=204)
    def remove_department(department_id: str, request: Request):
        actor = require_system_admin(request)
        require_manual_directory()
        try:
            organization.delete(actor['id'], department_id)
        except PermissionError as error:
            raise HTTPException(status_code=403, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.put('/api/users/{user_id}/departments', response_model=UserResponse)
    def assign_departments(user_id: str, update: MembershipUpdate, request: Request):
        actor = require_system_admin(request)
        require_manual_directory()
        user = identities.get_user(user_id)
        if user is None:
            raise HTTPException(status_code=404, detail='User not found')
        try:
            updated = identities.update_profile(user_id, actor_id=actor['id'], membership=update.model_dump())
        except PermissionError as error:
            raise HTTPException(status_code=403, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        if updated is None:
            raise HTTPException(status_code=404, detail='User not found')
        return UserResponse(**updated)

    @app.patch("/api/users/{user_id}", response_model=UserResponse)
    def update_user(user_id: str, update: UserUpdate, request: Request) -> UserResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = require_system_admin(request)
            if all(value is None for value in update.model_dump().values()):
                raise HTTPException(status_code=422, detail="No account changes supplied")
            editing_self = user_id == actor["id"]
            if editing_self and (update.is_active is not None or update.is_system_admin is not None
                                 or (update.scope_levels is not None and any(
                                     update.scope_levels.get(scope) != actor["scope_levels"].get(scope)
                                     for scope in {*update.scope_levels, *actor["scope_levels"]} - set(ADMIN_SCOPES)))):
                raise HTTPException(status_code=422, detail="不能更改自己的管理员身份和状态")
            if update.is_system_admin is not None:
                require_owner(actor)
            # 管理员之间可以停用；is_owner 那一位不能被他人停用，重新启用管理员等于给回权限，只由 is_owner 那一位操作。
            if update.is_active is not None and (target := identities.get_user(user_id)) and (
                target["is_owner"] or (update.is_active and target["is_system_admin"])
            ):
                require_owner(actor)
            try:
                user = identities.update_user(
                    user_id,
                    is_active=update.is_active,
                    is_system_admin=update.is_system_admin,
                    disabled_workbenches=update.disabled_workbenches,
                    ai_enabled=update.ai_enabled,
                    scope_levels=update.scope_levels,
                    keep_session=request.cookies.get(SESSION_COOKIE_NAME) if editing_self else None,
                )
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
            if user is None:
                raise HTTPException(status_code=404, detail="User not found")
            authorization.audit(
                "user.updated",
                actor_user_id=actor["id"],
                target_type="account",
                target_id=user_id,
            )
            return UserResponse(**user)

    # 保存授权时可选发给这个人的企业微信通知；只发通知、改写内容，不改权限。
    def notice_call(fn, *args):
        try:
            return fn(*args)
        except NoticeUnavailable as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.post("/api/users/{user_id}/access-notice", status_code=204)
    def send_access_notice(user_id: str, body: AccessNoticeBody, request: Request) -> Response:
        actor = require_system_admin(request)
        target = identities.get_user(user_id)
        if target is None:
            raise HTTPException(status_code=404, detail="User not found")
        notice_call(access_notice.send, target, body.title, body.text)
        with transaction(runtime_settings.database_url, write=True):
            authorization.audit("user.access_notice.sent", actor_user_id=actor["id"], target_type="account", target_id=user_id)
        return Response(status_code=204)

    @app.post("/api/admin/access-notice/test", status_code=204)
    def test_access_notice(body: AccessNoticeBody, request: Request) -> Response:
        actor = require_system_admin(request)
        notice_call(access_notice.test, actor, body.title, body.text)
        return Response(status_code=204)

    @app.post("/api/admin/access-notice/revise")
    def revise_access_notice(body: AccessNoticeRevise, request: Request) -> dict[str, str]:
        actor = require_system_admin(request)
        return notice_call(access_notice.revise, actor, body.title, body.text, body.ask)

    @app.get("/api/admin/audit-events", response_model=AuditPageResponse)
    def list_audit_events(request: Request, category: AuditCategory | Literal["all"] = "all", actor: str | None = None,
                          since: AwareDatetime | None = None, until: AwareDatetime | None = None, hide_logins: bool = False, attention_only: bool = False,
                          page: int = Query(1, ge=1, le=1_000_000), limit: int = Query(25, ge=1, le=100)) -> dict[str, Any]:
        require_system_admin(request)
        return authorization.list_audit_events(category=category, actor=actor, since=since, until=until, hide_logins=hide_logins,
                                               attention_only=attention_only, page=page, limit=limit)

    @app.get("/api/admin/module-settings", response_model=AdminModuleSettingsResponse)
    def get_admin_module_settings(request: Request) -> AdminModuleSettingsResponse:
        actor = require_system_admin(request)
        pending_modes = load_persisted_module_modes(
            runtime_settings.data_dir,
            runtime_settings.environment,
            runtime_settings.module_modes,
        )
        pending_workbench_modes = load_persisted_workbench_modes(
            runtime_settings.data_dir,
            runtime_settings.environment,
            runtime_settings.workbench_modes,
        )
        managed = managed_module_ids(runtime_settings.data_dir, runtime_settings.module_modes)
        return AdminModuleSettingsResponse(
            environment=runtime_settings.environment,
            modules=[
                AdminModuleStatusResponse(
                    id=module_id,
                    can_change=module_id in managed,
                    current_mode=runtime_settings.module_modes[module_id],
                    pending_mode=pending_modes[module_id],
                    can_reactivate=reusable_activation_review(runtime_settings.data_dir, "runtime-config.json", module_id) is not None,
                )
                for module_id in MODULE_IDS
            ],
            workbenches=[
                AdminWorkbenchStatusResponse(
                    id=workbench_id,
                    can_change=True,
                    current_mode=runtime_settings.workbench_modes[workbench_id],
                    pending_mode=pending_workbench_modes[workbench_id],
                    can_reactivate=reusable_activation_review(runtime_settings.data_dir, "workbench-runtime-config.json", workbench_id) is not None,
                )
                for workbench_id in WORKBENCH_IDS
            ],
        )

    @app.put(
        "/api/admin/module-settings/{module_id}",
        response_model=AdminModuleStatusResponse,
    )
    def update_admin_module_setting(
        module_id: str,
        update: ModuleSettingUpdate,
        request: Request,
    ) -> AdminModuleStatusResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = require_system_admin(request)
            if module_id not in MODULE_IDS:
                raise HTTPException(status_code=404, detail="Module not found")
            if module_id in AI_MODULES and update.mode == "prototype":
                raise HTTPException(status_code=422, detail="此功能仅支持启用或停用")
            if module_id not in managed_module_ids(runtime_settings.data_dir, runtime_settings.module_modes):
                raise HTTPException(status_code=403, detail="未启用的功能模块已锁定，暂不开放操作")
            previous_review = reusable_activation_review(runtime_settings.data_dir, "runtime-config.json", module_id)
            record = None
            if runtime_settings.environment == "production" and update.mode == "active":
                record = activation_record(update, actor["id"], previous_review)
            typed_module_id = cast(ModuleId, module_id)
            pending_modes = load_persisted_module_modes(
                runtime_settings.data_dir,
                runtime_settings.environment,
                runtime_settings.module_modes,
            )
            pending_modes[typed_module_id] = update.mode
            save_persisted_module_modes(
                runtime_settings.data_dir,
                runtime_settings.environment,
                pending_modes,
                approved_module=typed_module_id if record is not None else None,
                approved_review_record=record,
                changed_module=typed_module_id,
                changed_mode=update.mode,
                changed_by=actor["id"],
            )
            authorization.audit(
                f"module.mode.{update.mode}",
                actor_user_id=actor["id"],
                target_type="module",
                target_id=typed_module_id,
            )
            return AdminModuleStatusResponse(
                id=typed_module_id,
                can_change=True,
                current_mode=runtime_settings.module_modes[typed_module_id],
                pending_mode=update.mode,
                can_reactivate=previous_review is not None or record is not None,
            )

    @app.put(
        "/api/admin/workbench-settings/{workbench_id}",
        response_model=AdminWorkbenchStatusResponse,
    )
    def update_admin_workbench_setting(
        workbench_id: str,
        update: ModuleSettingUpdate,
        request: Request,
    ) -> AdminWorkbenchStatusResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = require_system_admin(request)
            if workbench_id not in WORKBENCH_IDS:
                raise HTTPException(status_code=404, detail="Workbench not found")
            previous_review = reusable_activation_review(runtime_settings.data_dir, "workbench-runtime-config.json", workbench_id)
            record = None
            if runtime_settings.environment == "production" and update.mode == "active":
                record = activation_record(update, actor["id"], previous_review)
            typed_workbench_id = cast(WorkbenchId, workbench_id)
            pending_modes = load_persisted_workbench_modes(
                runtime_settings.data_dir,
                runtime_settings.environment,
                runtime_settings.workbench_modes,
            )
            pending_modes[typed_workbench_id] = update.mode
            save_persisted_workbench_modes(
                runtime_settings.data_dir,
                runtime_settings.environment,
                pending_modes,
                approved_workbench=typed_workbench_id if record is not None else None,
                approved_review_record=record,
                changed_workbench=typed_workbench_id,
                changed_mode=update.mode,
                changed_by=actor["id"],
            )
            authorization.audit(
                f"workbench.mode.{update.mode}",
                actor_user_id=actor["id"],
                target_type="workbench",
                target_id=typed_workbench_id,
            )
            return AdminWorkbenchStatusResponse(
                id=typed_workbench_id,
                can_change=True,
                current_mode=runtime_settings.workbench_modes[typed_workbench_id],
                pending_mode=update.mode,
                can_reactivate=previous_review is not None or record is not None,
            )

    @app.get("/api/workbenches", response_model=list[WorkbenchStatusResponse])
    def list_workbenches(request: Request) -> list[WorkbenchStatusResponse]:
        user = current_user(request)
        return [
            WorkbenchStatusResponse(id=workbench_id, mode=runtime_settings.workbench_modes[workbench_id])
            for workbench_id in WORKBENCH_IDS
            if authorization.can_access_workbench(
                user["is_system_admin"], user["scope_levels"], workbench_id, user["disabled_workbenches"]
            )
        ]

    @app.get("/api/modules", response_model=list[ModuleStatusResponse])
    def list_modules(request: Request) -> list[ModuleStatusResponse]:
        user = current_user(request)
        return [
            ModuleStatusResponse(id=module_id, mode=effective_module_mode(runtime_settings.module_modes, module_id))
            for module_id in MODULE_IDS
            if user["is_system_admin"] or authorization.has_module_access(
                user["is_system_admin"], user["scope_levels"], module_id, "GET", ai_enabled=user["ai_enabled"]
            )
        ]

    @app.get("/api/modules/locked", response_model=list[str])
    def list_locked_modules(request: Request) -> list[str]:
        """服务器开着、但当前账号没权限的模块编号，供侧栏置灰列出；/api/modules 只列有权限的。"""
        user = current_user(request)
        if user["is_system_admin"]:
            return []
        return [
            module_id for module_id in MODULE_IDS
            if effective_module_mode(runtime_settings.module_modes, module_id) != "off"
            and not authorization.has_module_access(
                False, user["scope_levels"], module_id, "GET", ai_enabled=user["ai_enabled"]
            )
        ]

    @app.post("/api/knowledge/sources", response_model=KnowledgeSourceResponse, status_code=201)
    def upload_knowledge_source(request: Request, file: UploadFile = File(...)) -> KnowledgeSourceResponse:
        actor = current_user(request)
        try:
            source = knowledge.create_source(
                file.file,
                filename=file.filename or "source.pdf",
                mime_type=file.content_type or "",
                created_by_user_id=actor["id"],
                read_min_level=actor["scope_levels"].get("knowledge", 4),
                read_scope_ids=[] if actor["is_system_admin"] else ["knowledge"],
            )
        except InvalidKnowledgeSourceError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        authorization.audit(
            "knowledge.source.uploaded",
            actor_user_id=actor["id"],
            target_type="knowledge_source",
            target_id=source["id"],
        )
        return KnowledgeSourceResponse(**source)

    @app.get("/api/knowledge/sources/{source_id}", response_model=KnowledgeSourceResponse)
    def get_knowledge_source(source_id: str, request: Request) -> KnowledgeSourceResponse:
        return KnowledgeSourceResponse(**readable_source(source_id, request))

    @app.get("/api/knowledge/sources/{source_id}/file")
    def download_knowledge_source(source_id: str, request: Request) -> FileResponse:
        source = readable_source(source_id, request)
        if source["safety_status"] == "quarantined" and not current_user(request)["is_system_admin"]:
            raise HTTPException(status_code=423, detail="Knowledge source is quarantined")
        return FileResponse(
            knowledge.source_path(source),
            media_type="application/pdf",
            filename=source["filename"],
        )

    @app.post("/api/knowledge/sources/{source_id}/confirm-safe", response_model=KnowledgeSourceResponse)
    def confirm_knowledge_source_safe(source_id: str, request: Request) -> KnowledgeSourceResponse:
        actor = require_system_admin(request)
        source = knowledge.confirm_safe(source_id, actor["id"])
        if source is None:
            raise HTTPException(status_code=404, detail="Knowledge source not found")
        authorization.audit(
            "knowledge.source.confirmed_safe",
            actor_user_id=actor["id"],
            target_type="knowledge_source",
            target_id=source_id,
        )
        return KnowledgeSourceResponse(**source)

    @app.get(
        "/api/knowledge/sources/{source_id}/versions",
        response_model=list[KnowledgeVersionResponse],
    )
    def list_knowledge_versions(source_id: str, request: Request) -> list[KnowledgeVersionResponse]:
        readable_source(source_id, request)
        user = current_user(request)
        readable_versions = []
        for version in knowledge.list_versions(source_id):
            linked_sources = [knowledge.get_source(linked_id) for linked_id in version["source_ids"]]
            if all(linked is not None and can_read_source(linked, user) for linked in linked_sources):
                readable_versions.append(KnowledgeVersionResponse(**version))
        return readable_versions

    @app.post("/api/knowledge/versions", response_model=KnowledgeVersionResponse, status_code=201)
    def create_knowledge_version(
        request_data: KnowledgeVersionCreate,
        request: Request,
    ) -> KnowledgeVersionResponse:
        actor = require_system_admin(request)
        try:
            version = knowledge.create_version_from_sources(request_data.source_ids, actor["id"])
        except InvalidKnowledgeSourceError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        authorization.audit(
            "knowledge.version.created",
            actor_user_id=actor["id"],
            target_type="knowledge_version",
            target_id=version["id"],
        )
        return KnowledgeVersionResponse(**version)

    @app.get("/api/knowledge/sources/{source_id}/versions/{version_id}/markdown")
    def download_knowledge_markdown(source_id: str, version_id: str, request: Request) -> FileResponse:
        source = readable_source(source_id, request)
        version = next(
            (item for item in knowledge.list_versions(source_id) if item["id"] == version_id),
            None,
        )
        if version is None:
            raise HTTPException(status_code=404, detail="Knowledge version not found")
        for linked_source_id in version["source_ids"]:
            readable_source(linked_source_id, request)
        path = knowledge.version_path(source_id, version_id)
        if path is None:
            raise HTTPException(status_code=404, detail="Knowledge version not found")
        return FileResponse(
            path,
            media_type="text/markdown; charset=utf-8",
            filename=f"{Path(source['filename']).stem}.md",
        )

    @app.exception_handler(FileValidationError)
    async def invalid_workspace_file(request: Request,error: FileValidationError):
        return JSONResponse(status_code=422,content={"detail":str(error)})

    @app.exception_handler(WorkspaceAccessError)
    async def workspace_access_error(request: Request, error: WorkspaceAccessError):
        return JSONResponse(status_code=403, content={"detail": str(error)})

    @app.exception_handler(WorkspaceNotFoundError)
    async def workspace_not_found(request: Request, error: WorkspaceNotFoundError):
        return JSONResponse(status_code=404, content={"detail": str(error)})

    @app.exception_handler(WorkspaceConflictError)
    async def workspace_conflict(request: Request, error: WorkspaceConflictError):
        return JSONResponse(status_code=409, content={"detail": str(error)})

    @app.post("/api/projects", response_model=ProjectResponse, status_code=201)
    def create_project(project: ProjectSubmission, request: Request) -> ProjectResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            module_id = module_for_api_path(request.url.path)
            if module_id and not authorization.has_module_access(actor["is_system_admin"], actor["scope_levels"], module_id, request.method, ai_enabled=actor["ai_enabled"]):
                raise HTTPException(status_code=403, detail="Permission denied")
            instructions = project.instructions if project.instructions and project.instructions.strip() else None
            created = request.app.state.database.create_project(
                project.title, actor_id=actor["id"], submission_key=str(project.submission_key) if project.submission_key else None,
                icon=project.icon, color=project.color,
                instructions_digest=sha256(instructions.encode()).hexdigest() if instructions and project.submission_key else None,
            )
            if created['created_now'] and instructions:
                ai_runtime.personalization.save_project(actor["id"], created['id'], 0, instructions)
            return ProjectResponse(**created)

    @app.get("/api/projects", response_model=list[ProjectResponse])
    def list_projects(request: Request) -> list[ProjectResponse]:
        return [ProjectResponse(**project) for project in request.app.state.database.list_projects(actor_id=current_user(request)["id"])]

    @app.post("/api/projects/team/{team_id}", response_model=ProjectResponse)
    def team_project(team_id: str, request: Request) -> ProjectResponse:
        """在团队项目里新建聊天前调用：取本人在这个项目下的归处。"""
        with transaction(runtime_settings.database_url, write=True) as db:
            actor = current_user(request)
            module_id = module_for_api_path(request.url.path)
            if module_id and not authorization.has_module_access(actor["is_system_admin"], actor["scope_levels"], module_id, request.method, ai_enabled=actor["ai_enabled"]):
                raise HTTPException(status_code=403, detail="Permission denied")
            if runtime_settings.workbench_modes["workmanagement"] == "off":
                raise HTTPException(status_code=404, detail="Project not found")
            try:
                team = work_management.seen_project(db, actor, team_id)
            except PermissionError as error:
                raise HTTPException(status_code=403, detail=str(error)) from error
            except ValueError as error:
                raise HTTPException(status_code=404, detail=str(error)) from error
            row = request.app.state.database.team_project(team_id, team["name"], actor_id=actor["id"])
            ai_runtime.personalization.sync_team(db, actor["id"], row)
            return ProjectResponse(**row)

    @app.patch("/api/projects/{project_id}", response_model=ProjectResponse)
    def rename_project(project_id: str, update: ProjectUpdate, request: Request) -> ProjectResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            module_id = module_for_api_path(request.url.path)
            if module_id and not authorization.has_module_access(actor["is_system_admin"], actor["scope_levels"], module_id, request.method, ai_enabled=actor["ai_enabled"]):
                raise HTTPException(status_code=403, detail="Permission denied")
            if update.revision is None:
                raise HTTPException(status_code=428, detail="Revision required; refresh the client")
            project = request.app.state.database.rename_project(project_id, update.title, update.revision, actor_id=actor["id"], icon=update.icon, color=update.color, removed=update.removed)
            if project is None:
                raise HTTPException(status_code=404, detail="Project not found")
            return ProjectResponse(**project)

    @app.post("/api/conversations", response_model=ConversationResponse, status_code=201)
    def create_conversation(conversation: ConversationCreate, request: Request) -> ConversationResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            module_id = module_for_api_path(request.url.path)
            if module_id and not authorization.has_module_access(actor["is_system_admin"], actor["scope_levels"], module_id, request.method, ai_enabled=actor["ai_enabled"]):
                raise HTTPException(status_code=403, detail="Permission denied")
            created = request.app.state.database.create_conversation(conversation.title, conversation.project_id, actor_id=actor["id"])
            if created is None:
                raise HTTPException(status_code=404, detail="Project not found")
            return ConversationResponse(**created)

    @app.get("/api/conversations/activity")
    async def conversation_activity(request: Request, owner: str):
        from api.conversation_activity import activity_stream
        def authorize():
            user = current_user(request, revalidate=True)
            if user['id'] != owner:
                raise HTTPException(status_code=403, detail="Account changed")
            require_feature('chat', user)
        await asyncio.to_thread(authorize)
        return StreamingResponse(activity_stream(runtime_settings.database_url, owner, authorize),
                                 media_type='text/event-stream', headers={'Cache-Control':'no-store','X-Accel-Buffering':'no'})

    @app.get("/api/conversations", response_model=list[ConversationResponse])
    def list_conversations(request: Request, project_id: str | None = None) -> list[ConversationResponse]:
        return [
            ConversationResponse(**conversation)
            for conversation in request.app.state.database.list_conversations(project_id, actor_id=current_user(request)["id"])
        ]

    @app.patch("/api/conversations/{conversation_id}", response_model=ConversationResponse)
    def set_conversation_project(
        conversation_id: str,
        update: ConversationProjectUpdate,
        request: Request,
    ) -> ConversationResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            module_id = module_for_api_path(request.url.path)
            if module_id and not authorization.has_module_access(actor["is_system_admin"], actor["scope_levels"], module_id, request.method, ai_enabled=actor["ai_enabled"]):
                raise HTTPException(status_code=403, detail="Permission denied")
            if update.revision is None:
                raise HTTPException(status_code=428, detail="Revision required; refresh the client")
            changes = update.model_dump(exclude_unset=True, exclude={'revision'})
            if not changes or any(value is None and name != 'project_id' for name,value in changes.items()):
                raise HTTPException(status_code=422, detail="A valid conversation update is required")
            conversation = request.app.state.database.update_conversation(
                conversation_id, changes, update.revision, actor_id=actor["id"],
            )
            if conversation is None:
                raise HTTPException(status_code=404, detail="Conversation or project not found")
            return ConversationResponse(**conversation)

    @app.delete('/api/conversations/{conversation_id}', status_code=204)
    def delete_conversation(conversation_id: str, action: ConversationDelete, request: Request):
        actor = current_user(request)
        if action.revision is None:
            raise HTTPException(status_code=428, detail='Revision required; refresh the client')
        ai_runtime.delete_conversation(request.app.state.database,conversation_id,action.revision,actor['id'])
        return Response(status_code=204)

    @app.get('/api/changelog/authors')
    def changelog_authors(request: Request, ids: str = '', avatars: bool = False) -> dict[str, str | dict[str, str | int | None]]:
        # 更新日志里只存账号编号，姓名和头像在这里按当前账号资料取，不进仓库。不带 avatars 时只返回姓名，给还没刷新的旧页面用。
        current_user(request)
        users = {uid: identities.get_user(uid) for uid in dict.fromkeys(filter(None, ids.split(',')))}
        return {uid: {key: user[key] for key in ('id', 'display_name', 'avatar_id')} if avatars else user['display_name'] for uid, user in users.items() if user}

    @app.get('/api/conversations/runtime-status')
    def execution_runtime_status(request: Request):
        current_user(request)
        return ai_runtime.status()

    @app.get('/api/me/ai-models')
    def ai_model_choices(request: Request):
        return ai_runtime.control.catalog(current_user(request)['id'])

    @app.get('/api/admin/ai-config')
    def ai_configuration(request: Request):
        require_system_admin(request)
        from api.ai_control import MODELS, EFFORTS, MODEL_OUTPUT_WINDOW
        state = ai_runtime.control.config()
        runtime_status, key_file = ai_runtime.inspect_configuration()
        state.update(credential=ai_runtime.control.key_status(key_file),runtime=runtime_status,model_capabilities=[
            {'id':model,'name':'DeepSeek Flash' if model==MODELS[0] else 'DeepSeek Pro',
             'validated':model in state['models']['value']['validated_models'], 'context_window':1048576,
             'provider_max_output_tokens':MODEL_OUTPUT_WINDOW,'output_tokens':MODEL_OUTPUT_WINDOW,
             'auto_compact_tokens':943718,'supports_images':model==MODELS[0],'efforts':list(EFFORTS)} for model in MODELS])
        return state

    @app.put('/api/admin/ai-config/{section}')
    def save_ai_configuration(section: str, action: AIConfigUpdate, request: Request):
        actor = require_system_admin(request)
        saved = ai_runtime.control.save(section,action.revision,action.value,actor['id'])
        authorization.audit('ai.config.saved',actor_user_id=actor['id'],target_type='ai_config',target_id=section)
        ai_runtime.queue_wakeup.set()
        return saved

    @app.post('/api/admin/ai-config/prices/sync')
    def sync_ai_prices(request: Request):
        actor = require_system_admin(request)
        result = ai_runtime.control.sync_prices(actor['id'])
        if result['changed']:
            authorization.audit('ai.config.saved',actor_user_id=actor['id'],target_type='ai_config',target_id='models')
        return result

    @app.post('/api/admin/ai-config/credential')
    def save_ai_credential(action: AICredentialUpdate, request: Request):
        actor = require_system_admin(request)
        ai_runtime.control.replace_key(action.key,actor['id'])
        authorization.audit('ai.credential.changed',actor_user_id=actor['id'],target_type='ai_config',target_id='deepseek')
        return ai_runtime.control.key_status()

    @app.post('/api/admin/ai-config/test')
    def test_ai_connection(action: AIConnectionTest, request: Request):
        actor = require_system_admin(request)
        result = ai_runtime.test_connection(actor['id'], action.model)
        authorization.audit('ai.connection.tested',actor_user_id=actor['id'],target_type='ai_config',target_id=action.model)
        return result

    @app.get('/api/admin/ai-usage')
    def admin_ai_usage(request: Request):
        require_system_admin(request)
        return ai_runtime.control.usage()

    @app.get('/api/admin/ai-queue')
    def admin_ai_queue(request: Request, recent: Annotated[int, Query(ge=1, le=100)] = 5):
        return ai_runtime.queue_status(require_system_admin(request)['id'], recent)

    @app.get('/api/conversations/{conversation_id}/status')
    def conversation_status(conversation_id: str, request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        result = ai_runtime.conversation_status(conversation_id, current_user(request, revalidate=True)['id'])
        checks = getattr(request.app.state, "mcp_checks", {})
        return {**result, 'checks':{scope:checks[scope] for scope in result['scopes'] if scope in checks}}

    @app.get('/api/conversations/{conversation_id}/active-execution')
    def active_execution(conversation_id: str, request: Request):
        return ai_runtime.active(conversation_id, current_user(request)['id'])

    @app.post('/api/conversations/{conversation_id}/messages/{message_id}/execution')
    def start_execution(conversation_id: str, message_id: str, action: ExecutionSelection, request: Request):
        return ai_runtime.start(conversation_id, message_id, current_user(request)['id'], action.model, action.effort)

    @app.get('/api/conversations/{conversation_id}/messages/{message_id}/execution')
    def get_execution(conversation_id: str, message_id: str, request: Request):
        return ai_runtime.get(conversation_id, message_id, current_user(request)['id'])

    @app.post('/api/conversations/{conversation_id}/messages/{message_id}/regenerate')
    def regenerate_reply(conversation_id: str, message_id: str, action: ExecutionSelection, request: Request):
        return ai_runtime.regenerate(conversation_id, message_id, current_user(request)['id'], action.model, action.effort)

    @app.post('/api/conversations/{conversation_id}/messages/{message_id}/edit')
    def edit_message(conversation_id: str, message_id: str, action: MessageEdit, request: Request):
        return ai_runtime.edit(conversation_id, message_id, current_user(request)['id'], action.content, action.model, action.effort)

    @app.post('/api/conversations/{conversation_id}/messages/{message_id}/branch')
    def branch_conversation(conversation_id: str, message_id: str, action: ExecutionAction, request: Request):
        return ai_runtime.branch(conversation_id, message_id, current_user(request)['id'])

    @app.post('/api/conversations/{conversation_id}/executions/{run_id}/stop')
    def stop_execution(conversation_id: str, run_id: str, action: ExecutionAction, request: Request):
        return ai_runtime.stop(conversation_id, run_id, current_user(request)['id'])

    @app.get('/api/conversations/{conversation_id}/executions/{run_id}/plan')
    def download_plan(conversation_id: str, run_id: str, request: Request, actor: UUID | None = None):
        user = current_user(request)['id']
        if actor is not None and str(actor) != str(user):
            raise WorkspaceAccessError('账号已切换，请重新下载')
        return Response(ai_runtime.plan(conversation_id, run_id, user), media_type='text/markdown; charset=utf-8',
                        headers={'Content-Disposition': "attachment; filename=\"plan.md\"; filename*=UTF-8''" + quote('执行计划.md'),
                                 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'})

    @app.get('/api/conversations/{conversation_id}/executions/{run_id}/events')
    def execution_events(conversation_id: str, run_id: str, request: Request, after: Annotated[int, Field(ge=0, le=9223372036854775807)] = 0):
        resumed = request.headers.get('Last-Event-ID')
        if resumed is not None:
            if not resumed.isascii() or not resumed.isdecimal() or len(resumed) > 19 or int(resumed) > 9223372036854775807:
                raise HTTPException(status_code=400, detail='Invalid event position')
            after = max(after, int(resumed))
        ai_runtime.events(conversation_id, run_id, current_user(request)['id'], after)

        async def stream():
            import json
            cursor = after
            while not await request.is_disconnected():
                try:
                    def read():
                        actor = current_user(request,revalidate=True)
                        return ai_runtime.events(conversation_id, run_id, actor['id'], cursor)
                    row, events = await asyncio.to_thread(read)
                except (HTTPException, WorkspaceAccessError, WorkspaceNotFoundError, psycopg.Error):
                    return
                for event in events:
                    cursor = event['seq']
                    payload = {'runId': run_id, 'seq': cursor, **event['payload']}
                    yield f'id: {cursor}\nevent: {event["kind"]}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n'
                if row['status'] not in ('queued', 'running', 'waiting') and cursor >= row['event_seq']:
                    return
                yield ': keepalive\n\n'
                await asyncio.sleep(0.1)

        return StreamingResponse(stream(), media_type='text/event-stream', headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})

    @app.post("/api/conversations/{conversation_id}/executions/{run_id}/steer")
    def steer_execution(conversation_id: str, run_id: str, instruction: ExecutionSteer, request: Request):
        try:
            return ai_runtime.steer(conversation_id, run_id, current_user(request)['id'], str(instruction.request_id), instruction.text)
        except TimeoutError:
            raise HTTPException(status_code=504, detail="补充指令尚未确认，可重试核对") from None

    @app.post("/api/conversations/{conversation_id}/executions/{run_id}/answer")
    def answer_execution(conversation_id: str, run_id: str, answer: ExecutionAnswer, request: Request):
        return ai_runtime.answer(conversation_id, run_id, current_user(request)['id'], str(answer.question_id), answer.answers, answer.remember)

    @app.post(
        "/api/conversation-submissions",
        response_model=InitialSubmissionResponse,
        status_code=201,
    )
    def create_conversation_submission(
        submission: InitialConversationSubmission,
        request: Request,
    ) -> InitialSubmissionResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            module_id = module_for_api_path(request.url.path)
            if module_id and not authorization.has_module_access(actor["is_system_admin"], actor["scope_levels"], module_id, request.method, ai_enabled=actor["ai_enabled"]):
                raise HTTPException(status_code=403, detail="Permission denied")
            ensure_submission_modules_available(submission.mode, actor)
            if submission.file_ids:
                require_feature("library", actor)
            if submission.skill_ids:
                require_feature("skills", actor)
            file_ids=[str(value) for value in submission.file_ids]
            with transaction(runtime_settings.database_url) as db:
                ai_runtime.files.selection(db,actor["id"],file_ids,submission.mode)
            try:
                result = request.app.state.database.create_conversation_submission(
                    submission.title,
                    submission.project_id,
                    submission.mode,
                    submission.content,
                    str(submission.submission_key),
                    source_answer_id=str(submission.source_answer_id) if submission.source_answer_id else None,
                    actor_id=actor["id"],file_ids=file_ids,execution_mode=submission.execution_mode,skill_ids=[str(value) for value in submission.skill_ids],
                )
            except SubmissionConflictError as error:
                raise HTTPException(status_code=409, detail="Submission key already used") from error
            if result is None:
                raise HTTPException(status_code=404, detail="Project not found")
            return InitialSubmissionResponse(**result)

    @app.post(
        "/api/conversations/{conversation_id}/submissions",
        response_model=SubmissionResponse,
        status_code=201,
    )
    def submit_conversation(
        conversation_id: str,
        submission: ConversationSubmission,
        request: Request,
    ) -> SubmissionResponse:
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            module_id = module_for_api_path(request.url.path)
            if module_id and not authorization.has_module_access(actor["is_system_admin"], actor["scope_levels"], module_id, request.method, ai_enabled=actor["ai_enabled"]):
                raise HTTPException(status_code=403, detail="Permission denied")
            ensure_submission_modules_available(submission.mode, actor)
            if submission.file_ids:
                require_feature("library", actor)
            if submission.skill_ids:
                require_feature("skills", actor)
            file_ids=[str(value) for value in submission.file_ids]
            with transaction(runtime_settings.database_url) as db:
                ai_runtime.files.selection(db,actor["id"],file_ids,submission.mode)
            try:
                result = request.app.state.database.submit_conversation(
                    conversation_id,
                    submission.mode,
                    submission.content,
                    str(submission.submission_key),
                    submission.task_id,
                    actor_id=actor["id"],file_ids=file_ids,execution_mode=submission.execution_mode,skill_ids=[str(value) for value in submission.skill_ids],
                )
            except SubmissionConflictError as error:
                raise HTTPException(status_code=409, detail="Submission key already used") from error
            if result is None:
                raise HTTPException(status_code=404, detail="Conversation not found")
            return SubmissionResponse(**result)

    @app.get(
        "/api/conversations/{conversation_id}/messages",
        response_model=list[MessageResponse],
    )
    def list_messages(conversation_id: str, request: Request) -> list[MessageResponse]:
        if request.app.state.database.get_conversation(conversation_id, actor_id=current_user(request)["id"]) is None:
            raise HTTPException(status_code=404, detail="Conversation not found")
        return [
            MessageResponse(**message)
            for message in ai_runtime.personalization.mark_notes(current_user(request)["id"], request.app.state.database.list_messages(conversation_id, actor_id=current_user(request)["id"]))
        ]

    @app.post("/api/conversations/{conversation_id}/messages/{answer}/work-context/prepare")
    def prepare_reply_context(conversation_id: str, answer: str, request: Request):
        from api.reply_handoff import prepare
        user = current_user(request)
        require_feature("tasks", user)
        return prepare(request.app.state.ai_runtime, user["id"], conversation_id, answer)

    @app.get("/api/conversations/{conversation_id}/messages/{answer}/work-context")
    def reply_work_context(conversation_id: str, answer: str, request: Request,
                           end: int | None = None, turn: int | None = None, excerpt: bool = False):
        user = current_user(request)
        require_feature("tasks", user)
        if any(value is not None and not 1 <= value <= 2147483647 for value in (end, turn)):
            raise HTTPException(422, "Invalid turn")
        return request.app.state.database.reply_history(conversation_id, answer, actor_id=user["id"], end=end, turn=turn, excerpt=excerpt)

    @app.get("/api/tasks", response_model=list[TaskResponse])
    def list_tasks(request: Request) -> list[TaskResponse]:
        return [TaskResponse(**task) for task in request.app.state.database.list_tasks(actor_id=current_user(request)["id"])]

    @app.get("/api/tasks/{task_id}", response_model=TaskResponse)
    def get_task(task_id: str, request: Request) -> TaskResponse:
        task = request.app.state.database.get_task(task_id, actor_id=current_user(request)["id"])
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        return TaskResponse(**task)

    @app.get("/api/tasks/{task_id}/runs", response_model=list[TaskRunResponse])
    def list_task_runs(task_id: str, request: Request):
        return request.app.state.database.list_runs(task_id, actor_id=current_user(request)["id"])

    @app.post('/api/tasks/{task_id}/acceptance', response_model=TaskResponse)
    def accept_task(task_id: str, action: TaskAcceptance, request: Request):
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            if runtime_settings.module_modes['tasks'] == 'off' or not authorization.has_module_access(actor['is_system_admin'], actor['scope_levels'], 'tasks', 'POST', ai_enabled=actor['ai_enabled']):
                raise HTTPException(status_code=403, detail='Permission denied')
            return TaskResponse(**request.app.state.database.accept_task(task_id, action.revision, action.run_id, actor_id=actor['id']))

    @app.post('/api/tasks/{task_id}/acceptance/undo', response_model=TaskResponse)
    def undo_acceptance(task_id: str, action: TaskAcceptanceUndo, request: Request):
        with transaction(runtime_settings.database_url, write=True):
            actor = current_user(request)
            if runtime_settings.module_modes['tasks'] == 'off' or not authorization.has_module_access(actor['is_system_admin'], actor['scope_levels'], 'tasks', 'POST', ai_enabled=actor['ai_enabled']):
                raise HTTPException(status_code=403, detail='Permission denied')
            return TaskResponse(**request.app.state.database.undo_acceptance(task_id, action.revision, actor_id=actor['id']))

    app.include_router(create_airesults_router(airesults, runtime_settings, review_desk))
    app.include_router(create_work_management_router(work_management, runtime_settings))
    app.include_router(create_team_project_router(team_projects, runtime_settings))
    app.include_router(create_reports_router(work_reports, runtime_settings))
    app.include_router(chat_work.create_router(ai_runtime, current_user, feature_allowed, require_feature, model_client, work_management))
    def can_use(feature: str, user: dict) -> bool:
        def app_open(name: str) -> bool:
            return runtime_settings.workbench_modes[name] == "active" and authorization.can_access_workbench(user["is_system_admin"], user["scope_levels"], name, user.get("disabled_workbenches") or ())
        if feature == "airesults":
            return app_open("airesults")
        if feature == "todo":
            return app_open("workmanagement") or feature_allowed("tasks", user)
        if feature == "library":
            return feature_allowed("library", user) or feature_allowed("knowledge", user)
        return feature_allowed("skills" if feature == "plugins" else "chat", user)

    app.include_router(create_update_notice_router(UpdateNotice(runtime_settings.database_url, directory.client, model_client, can_use, identities.list_users), require_system_admin, authorization.audit))
    app.include_router(create_notices_router(runtime_settings, runtime_settings.database_url, work_management, airesults, feature_allowed))
    app.include_router(second_brain_chat.create_router(runtime_settings, current_user))
    app.include_router(create_feedback_router(feedback, current_user, model_client))
    app.include_router(create_files_router(ai_runtime.files,current_user))
    app.include_router(create_mcp_router(require_system_admin, current_user))
    app.include_router(create_wecom_router(ai_runtime.wecom, runtime_settings.database_url, current_user))
    app.include_router(wecom_cards.create_router(ai_runtime.wecom, runtime_settings.database_url, current_user, require_feature))
    work_management.passed = wecom_cards.finisher(ai_runtime.wecom, runtime_settings.database_url)
    app.include_router(create_skills_router(ai_runtime.skills,current_user,ai_runtime.files))
    app.include_router(create_personalization_router(ai_runtime.personalization, current_user, ai_runtime.reset_memory))

    if static_root is not None:
        _mount_static_frontend(app, static_root)

    return app


def create_unready_app(static_dir: Path | None = None) -> FastAPI:
    app = FastAPI(title="搭子 API", version=API_VERSION, docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/api/health", response_model=HealthResponse)
    def health() -> HealthResponse:
        return HealthResponse(
            status="ok",
            service=SERVICE_NAME,
            api_version=API_VERSION,
            environment=None,
        )

    @app.get("/api/readiness", response_model=ReadinessResponse)
    def readiness() -> JSONResponse:
        response = ReadinessResponse(
            status="not_ready",
            checks={
                "data_directory": "failed",
                "database": "failed",
                "module_configuration": "failed",
                "schema_versions": "failed",
                "runtime_startup": "failed",
            },
        )
        return JSONResponse(status_code=503, content=response.model_dump())

    @app.api_route("/api/{api_path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def unavailable_api(api_path: str) -> JSONResponse:
        return JSONResponse(status_code=503, content={"detail": "Service not ready"})

    if static_dir is not None:
        _mount_static_frontend(app, static_dir.resolve())
    return app


class _JsonResponder(GZipResponder):
    async def send_with_compression(self, message: Message) -> None:
        await super().send_with_compression(message)
        if message["type"] == "http.response.start":
            self.content_type_is_excluded = not Headers(raw=message["headers"]).get("content-type", "").startswith("application/json")


class JsonCompression(GZipMiddleware):
    """Compress JSON only: live streams must not be held back, and downloads keep their size."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or "gzip" not in Headers(scope=scope).get("accept-encoding", ""):
            await self.app(scope, receive, send)
            return
        await _JsonResponder(self.app, self.minimum_size, compresslevel=self.compresslevel)(scope, receive, send)


# The build puts a content hash in these names, so a phone may keep them until the name changes.
HASHED_ASSET = re.compile(r"assets/[^/]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+")
COMPRESSED_SUFFIXES = {".css", ".html", ".js", ".json", ".svg", ".txt"}


# A page opened before a release asks for scripts that no longer exist. Replace its stored copy and reload once;
# a second miss within a minute fails normally instead of reloading forever.
REFRESH_STALE_PAGE = """const last = Number(sessionStorage.getItem("page-refreshed") || 0);
if (Date.now() - last < 60000) throw new Error("This page is out of date");
sessionStorage.setItem("page-refreshed", String(Date.now()));
await fetch(location.href, { cache: "reload" });
location.reload();
await new Promise(() => {});
"""


@lru_cache(maxsize=512)
def _compressed(path: Path, modified: int, size: int) -> bytes:
    return gzip.compress(path.read_bytes(), 9, mtime=0)


def _static_response(path: Path, request: Request, hashed: bool) -> Response:
    stat = path.stat()
    headers = {"Cache-Control": "public, max-age=31536000, immutable" if hashed else "no-cache"}
    compressible = path.suffix in COMPRESSED_SUFFIXES
    compressed = compressible and "gzip" in request.headers.get("accept-encoding", "")
    headers["ETag"] = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}{"-gz" if compressed else ""}"'
    if compressible:
        headers["Vary"] = "Accept-Encoding"
    known = [tag.strip().removeprefix("W/") for tag in request.headers.get("if-none-match", "").split(",")]
    if headers["ETag"] in known:
        return Response(status_code=304, headers=headers)
    if not compressed:
        return FileResponse(path, headers=headers, stat_result=stat)
    return Response(
        _compressed(path, stat.st_mtime_ns, stat.st_size),
        media_type=mimetypes.guess_type(path.name)[0] or "text/plain",
        headers={**headers, "Content-Encoding": "gzip"},
    )


def _mount_static_frontend(app: FastAPI, static_root: Path) -> None:
    index_path = static_root / "index.html"

    @app.get("/{frontend_path:path}", include_in_schema=False)
    def frontend(frontend_path: str, request: Request) -> Response:
        if frontend_path == "api" or frontend_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = (static_root / frontend_path).resolve()
        if candidate.is_relative_to(static_root) and candidate.is_file():
            return _static_response(candidate, request, HASHED_ASSET.fullmatch(frontend_path) is not None)
        if frontend_path.startswith("assets/"):
            if frontend_path.endswith(".js"):
                return Response(REFRESH_STALE_PAGE, media_type="text/javascript", headers={"Cache-Control": "no-store"})
            raise HTTPException(status_code=404, detail="Not found")
        if not index_path.is_file():
            raise HTTPException(status_code=503, detail="Frontend build not available")
        return _static_response(index_path, request, False)


def create_default_app() -> FastAPI:
    try:
        return create_app(Settings.from_environment())
    except (OSError, RuntimeError, ValueError):
        return create_unready_app()


app = create_default_app()
