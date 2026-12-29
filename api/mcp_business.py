"""Read the employee-facing CRM/MES resources and verify coverage before aggregation."""
import asyncio
import contextvars
import difflib
import hashlib
import json
import logging
import os
import re
import time
from collections import defaultdict
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Literal

import httpx2
from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field

from api import business_summary, directory as wecom_directory, mcp_connections, query_governance
from api.modules import effective_module_mode


# Explicit allowlist. The upstream service credential can also access administrative tools,
# so this allowlist is the first gate; the MCP server enforces its own permission layer beneath it.
# 可配置化：HONGHAO_MCP_NATIVE_TOOLS 指向 JSON 文件（{"crm": ["..."], "mes": ["..."]}）覆盖默认名单。
# 权限收紧原则（fail-closed）：未配置沿用内置默认；一旦显式配置，配置就是唯一事实——
# 文件缺失、损坏或校验不通过时返回空名单（拒绝对应来源的查询）并记 ERROR，
# 绝不回落默认名单，配置异常不能导致权限自动扩大。服务照常启动，其他功能不受影响。
NATIVE_DEFAULT = {
    'crm': ('get_account_profile', 'get_customer_orders', 'list_scenes', 'ask_scene',
            'list_views', 'describe_view', 'query_view', 'query_performance',
            'resolve_product', 'ask_metric', 'read_topic'),
    'mes': ('get_running_mos', 'get_mo_status', 'get_production_summary', 'get_mo_yield',
            'get_machine_output', 'get_qms_adjustment', 'get_mo_time_chain',
            'get_warehouse_efficiency', 'get_check_wait_time', 'get_item_catalog',
            'list_views', 'describe_view', 'query_view'),
}
# 禁止经配置放行的高风险工具：可执行任意 SQL / 自由聚合，超出“固定业务口径只读”的边界，
# 只允许保留在 MCP 服务端自身的权限层后面（带 crm_/mes_ 前缀后同此禁止）。
DENIED_TOOLS = frozenset({'query_table', 'aggregate_query', 'query_sql'})
# 写入/管理类工具名片段：工具名中出现即禁止经配置放行（fail-safe——未来上游新增的
# 写入类、管理类工具不能仅凭管理员配置就开放给员工问答，必须先改代码明确其边界）。
_RISKY_NAME = re.compile(
    r'(?:^|_)(write|insert|update|delete|create|drop|alter|truncate|merge|upsert|exec|execute|'
    r'admin|config|manage|grant|revoke|reset|deploy|publish|import|upload|'
    r'permission|secret|token|credential)(?:_|$)')
_TOOL_NAME = re.compile(r'[a-z][a-z0-9_]*\Z')


def _closed_allowlist() -> dict:
    """fail-closed：全部来源返回空名单，只保留 tools 目录查询本身。"""
    return {scope: () for scope in NATIVE_DEFAULT}


def _load_native_tools() -> dict:
    path = os.environ.get('HONGHAO_MCP_NATIVE_TOOLS', '').strip()
    if not path:
        return dict(NATIVE_DEFAULT)
    try:
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
        if not isinstance(data, dict):
            raise ValueError('顶层应为 JSON 对象 {"crm": [...], "mes": [...]}')
        if unknown := (data.keys() - NATIVE_DEFAULT.keys()):
            raise ValueError(f'未知来源 {sorted(unknown)}，只支持 {sorted(NATIVE_DEFAULT)}')
        merged = {}
        for scope, tools in data.items():
            if not isinstance(tools, list):
                raise ValueError(f'{scope} 应为工具名字符串数组，得到 {type(tools).__name__}')
            for name in tools:
                if not isinstance(name, str) or not _TOOL_NAME.fullmatch(name):
                    raise ValueError(f'{scope} 里的工具名 {name!r} 非法（应为小写字母开头的 [a-z0-9_]）')
                if name in DENIED_TOOLS:
                    raise ValueError(f'工具 {name} 属于自由 SQL 类高风险工具，禁止经配置放行')
                if _RISKY_NAME.search(name):
                    raise ValueError(f'工具 {name} 名字含写入/管理类片段（{_RISKY_NAME.pattern}），'
                                     '禁止经配置放行；如确属只读工具，请先修改代码将其从限制中明确豁免')
            dupes = sorted({n for n in tools if tools.count(n) > 1})
            if dupes:
                raise ValueError(f'{scope} 存在重复工具名 {dupes}')
            merged[scope] = tuple(tools)
        for scope in NATIVE_DEFAULT:
            if scope not in data:
                logging.warning('MCP native allowlist config %s 未声明来源 %r；该来源按 fail-closed 关闭',
                                path, scope)
                merged[scope] = ()
        logging.warning('MCP native allowlist 生效自 %s（crm=%d 个工具，mes=%d 个工具；空数组=该来源已明确关闭）',
                        path, len(merged['crm']), len(merged['mes']))
        return merged
    except (OSError, ValueError) as exc:
        logging.error('HONGHAO_MCP_NATIVE_TOOLS=%s 配置异常（%s）；按权限收紧策略拒绝对应来源的 MCP 查询，'
                      '请修复或删除该环境变量后重启服务', path, exc)
        return _closed_allowlist()


NATIVE = _load_native_tools()
DERIVED = {
    'sample_counts': ('crm', ('get_account_profile', 'list_scenes', 'ask_scene')),
    'machine_output_ranking': ('mes', ('get_machine_output', 'get_mo_time_chain', 'get_item_catalog')),
}
# 部门名单来自企业微信通讯录，不来自 CRM 的历史归属
ROSTER = 'people'
WHO = ('name', 'department', 'job_title')
BY_DEPARTMENT = {'crm': ('ask_scene', 'query_view'),
                 'mes': ('get_production_summary', 'get_qms_adjustment', 'get_warehouse_efficiency', 'query_view')}
# 这些视图一行对应一个人的数据；里面的部门栏是当时的归属，按它筛选时改用通讯录的当前名单
PEOPLE_VIEWS = {'v_bigcustomer_visit': 'visitor_department',
                'v_bigcustomer_list': 'owner_department'}
AMOUNTS = {'v_person_performance': 'performance_amount'}
def _derive_reads(native):
    """由白名单派生各来源可读资源。派生工具（DERIVED）只在它依赖的全部上游原生工具
    都在白名单内时才可读——来源关闭或名单收缩时，派生工具随之拒绝，不得绕过。
    通讯录 people 的授权独立于 crm/mes 上游来源（数据来自企业微信通讯录同步，不经过
    MCP 上游），因此即使来源关闭也保持可用；tools 目录同理，用于展示当前实际可用的资源。"""
    return {scope: (*resources,
                    *(r for r, (s, required) in DERIVED.items()
                      if s == scope and set(required) <= set(resources)),
                    *((ROSTER,) if scope == 'crm' else ()))
            for scope, resources in native.items()}


READS = _derive_reads(NATIVE)
TITLES = {'crm': 'CRM 客户资料', 'mes': 'MES 生产记录'}
# 只说明怎么调用和我们自己加的功能。业务口径、该用哪个视图由 MCP 服务自己的说明负责，不写在这里
GUIDE = ('crm 是 CRM 客户与销售资料，mes 是 MES 生产记录。'
         '已知目标指标或资源且参数明确时直接调用目标资源（如 ask_metric、query_performance、resolve_product），'
         '首次直调会在返回结果外层自动附带 service_instructions（该服务最新使用说明），不必先读 tools 目录；'
         '选哪个资源、视图、场景和口径以工具定义及 service_instructions 为准。'
         '只有不确定可用资源、视图名、参数结构或口径，或直调返回资源/参数类错误时，再用该来源的 tools（arguments 留空）查询目录。'
         '说明里的工具名带来源前缀，如 crm_query_view 在这里填 scope=crm、resource=query_view；data 里没有列出的工具不可用。分页由程序自动取完。'
         '只有明确支持企微通讯录筛选的资源才按当前名单筛选人员：department 含子部门，job_title 可用顿号写几个，部门经理、负责人填“部门负责人”。')
GUIDES = {
    'crm': 'crm/people 查企业微信通讯录里的同事，arguments 填 name、department、job_title 中的一项或几项。'
           'crm/sample_counts 按单号去重统计一个客户期间内的来样单和寄样单，arguments 填 customer、date_from、date_to（北京日期）。',
    'mes': 'mes/machine_output_ranking 按原计量单位分别排出设备期间产出，arguments 填 date_from、date_to（北京日期）。MES 的 department 指产品经理所属部门，不是生产车间。',
}


# 每次向上游取一页的条数；一次问数由网关自动取完全部页
READ_LIMIT = 200
# 模型要的条数少于它，说明只想看几条样例，照给；否则取全部
WHOLE_FROM = 50
# 防止查询失控的保护上限，碰到时在结果里写明没有取全
MAX_ROWS = 20000
READ_SECONDS = 25
# 交给模型的明细体积（返回体积另有 60000 字节硬上限）
SHOW_BYTES = 45000
CATALOGS = ('tools', 'list_scenes', 'list_views', 'describe_view')
# 这些资源自带权威的合计、名次与范围说明：程序不再重算统计，也不按通讯录重新归类部门。
# 三个新 CRM 工具的口径与披露（coverage/consistency/future_dated/customer_filter 等）
# 全部由 MCP 服务端权威给出，工作台原样透传，不得二次加工。
AS_IS = ('query_performance', 'resolve_product', 'ask_metric', 'read_topic')


def _dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)


class McpReadError(ValueError):
    """Only fixed messages safe to return to the caller; optional safe .code for retry policy."""

    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


class Incomplete(Exception):
    """A valid read whose coverage or required business fields cannot be proven."""

    def __init__(self, reason, coverage=None):
        super().__init__(reason)
        self.coverage = coverage


class McpQuery(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    scope: Literal['crm', 'mes']
    resource: str = Field(min_length=1, max_length=64)
    arguments: dict = Field(default_factory=dict)

    def validate_read(self):
        if self.resource not in ('tools', *READS[self.scope]):
            raise McpReadError('此服务未授权所选只读资源。')
        payload_bytes = len(json.dumps(self.arguments, ensure_ascii=False).encode())
        if payload_bytes > 4096:
            raise McpReadError(
                f'查询参数无效：arguments 序列化后为 {payload_bytes} 字节，超过单次 4096 字节上限；'
                '请精简筛选条件（减少字段或缩小时间/部门范围，或改用汇总类资源）后重试。',
                code='INVALID_PARAMETER')
        if self.resource == 'tools' and self.arguments:
            raise McpReadError(
                f'查询参数无效：resource=tools（工具目录）不接受筛选参数，当前多传了 {"、".join(sorted(map(str, self.arguments)))}；'
                '请把 arguments 改为空对象 {} 后重新调用。',
                code='INVALID_PARAMETER')
        if self.resource == ROSTER and (not self.arguments or self.arguments.keys() - set(WHO) or not all(map(_string, self.arguments.values()))):
            raise McpReadError('请填写 name、department、job_title 中的一项或几项。')
        if self.resource in DERIVED:
            fields = {'date_from', 'date_to'} | ({'customer'} if self.scope == 'crm' else set())
            if set(self.arguments) != fields:
                raise McpReadError('请提供完整起止日期，客户统计还需指定单一客户。')
            if 'customer' in fields and not _string(self.arguments['customer']):
                raise McpReadError('请提供用于统计的客户名称或 CRM 编号。')
            try:
                start, end = (date.fromisoformat(self.arguments[k]) for k in ('date_from', 'date_to'))
                if (start.isoformat(), end.isoformat()) != (self.arguments['date_from'], self.arguments['date_to']) or start > end:
                    raise ValueError
            except (ValueError, TypeError):
                raise McpReadError('请提供有效的北京业务日起止日期，格式为 YYYY-MM-DD。') from None


def enabled(settings):
    return effective_module_mode(settings.module_modes, 'mcp') == 'active'


def _string(value):
    return value.strip() if isinstance(value, str) else ''


_CURSOR = ('next_cursor', 'nextCursor')
_COVERAGE = ('row_count', 'total', 'total_count', 'truncated', 'has_more', 'hasMore', *_CURSOR)


def _coverage(page):
    if not isinstance(page, dict):
        return {'status': 'unknown'}
    evidence = {k: page[k] for k in _COVERAGE if k in page}
    rows = page.get('data')
    status = 'unknown'
    if isinstance(rows, list):
        n = len(rows)
        totals = [page[k] for k in ('total', 'total_count') if page.get(k) is not None]
        if (any(page.get(k) for k in (*_CURSOR, 'truncated', 'has_more', 'hasMore'))
                or any(type(t) is int and t > n for t in totals)):
            status = 'partial'
        elif (type(page.get('row_count', n)) is int and page.get('row_count', n) == n
              and all(type(t) is int and t == n for t in totals)
              and (page.get('truncated') is False or page.get('has_more') is False
                   or page.get('hasMore') is False or totals)):
            status = 'complete' if rows else 'empty'
    return {'status': status, **evidence}


def _http_error(status):
    if status == 401:
        return McpReadError('上游服务的身份认证未通过（HTTP 401），本次读取未完成。', code='HTTP_401')
    if status == 403:
        return McpReadError('上游服务拒绝了此项查询的访问权限（HTTP 403）。', code='HTTP_403')
    if isinstance(status, int) and 500 <= status <= 599:
        return McpReadError(f'上游服务暂不可用（HTTP {status}），本次读取未完成。', code=f'HTTP_{status}')
    return None


# 仅放行 8085/8086 明确面向调用方返回的可纠正业务参数/口径/资源定位错误码（C.fail 产生）。
# 内部/运维/权限类错误码（QUERY_FAILED、DB_CONTRACT_MISMATCH、POLICY_NOT_LOADED、
# REGISTRY_UNAVAILABLE、SDK_ERROR、FORBIDDEN、NO_GRANT、ENTRYPOINT_DENIED、TABLE_NOT_ALLOWED 等）
# 即使符合大写下划线命名也绝不透传。
_BUSINESS_ERR_CODES = frozenset({
    'AMBIGUOUS_DEPARTMENT', 'AMBIGUOUS_PRODUCT', 'BAD_REQUEST',
    'COMPARE_GRANULARITY_REQUIRED', 'COMPARE_MODE_INVALID',
    'CUSTOMER_AMBIGUOUS', 'CUSTOMER_NOT_FOUND', 'DEPARTMENT_NOT_FOUND',
    'FILTER_NOT_ALLOWED', 'GRANULARITY_INVALID', 'INVALID_PARAMETER',
    'METRIC_COMPARE_NOT_SUPPORTED', 'METRIC_GROUP_BY_NOT_SUPPORTED',
    'METRIC_NOT_AVAILABLE', 'METRIC_NOT_ENABLED', 'METRIC_PERIOD_NOT_SUPPORTED',
    'METRIC_SCOPE_NOT_SUPPORTED', 'MACHINE_POSTINGS_ONLY', 'OPTION_NOT_ALLOWED',
    'PERIOD_NOT_ALIGNED', 'PERIOD_NOT_DAY', 'PERIOD_NOT_MONTH', 'PERIOD_NOT_MTD',
    'PERIOD_NOT_QTD', 'PERIOD_NOT_QUARTER', 'PERIOD_NOT_YEAR', 'PERIOD_NOT_YTD',
    'PERIOD_REVERSED', 'PRODUCT_NOT_FOUND', 'PRODUCT_NOT_RESOLVED',
    'SCENE_INVALID', 'SCENE_NOT_FOUND', 'TABLE_NOT_FOUND', 'TOPIC_UNAVAILABLE',
    'VIEW_NOT_FOUND',
})
_DENIED_ERR_CODES = frozenset({
    'FORBIDDEN', 'NO_GRANT', 'ENTRYPOINT_DENIED', 'UNAUTHORIZED',
    'PERMISSION_DENIED', 'TABLE_NOT_ALLOWED',
})
_PERMISSION_MARKERS = ('forbidden', 'unauthorized', 'permission denied', 'access denied',
                       '无权限', '权限不足', '未授权', '无权', '拒绝访问')
_UNSAFE_ERR_MARKERS = ('traceback', 'psycopg', 'sqlstate', 'file "/', 'select ', 'insert ', 'update ', 'delete from', 'pg_')


def _permission_failure(layers):
    # 权限与 401/403 判断必须先于内层 error 解包：外层权限拒绝绝不能被内层参数错误覆盖。
    for layer in layers:
        for key in ('status_code', 'status'):
            status = str(layer.get(key))
            if status in ('401', '403'):
                return _http_error(int(status))
        code_val = layer.get('code')
        if str(code_val) in _DENIED_ERR_CODES or str(code_val) in ('401', '403'):
            return McpReadError('上游服务拒绝了此项查询的访问权限。', code='PERMISSION_DENIED')
    return None


def _failure(payload, *, outer=None):
    if isinstance(payload, str):
        text = payload.strip()
        if text.startswith('{') and len(text) <= 20000:
            try:
                decoded = json.loads(text)
            except Exception:
                decoded = None
            if isinstance(decoded, dict):
                payload = decoded
    if not isinstance(payload, dict):
        return McpReadError('上游服务查询失败，本次没有可用统计结果。', code='UPSTREAM_QUERY_FAILED')
    layers = [outer, payload] if outer is not None else [payload]
    nested = payload.get('error')
    if isinstance(nested, str) and len(nested) <= 20000 and nested.lstrip().startswith('{'):
        try:
            nested = json.loads(nested)
        except ValueError:
            pass
    if isinstance(nested, dict):
        layers.append(nested)
    denied = _permission_failure(layers)
    if denied:
        return denied
    detail = str(layers).lower()
    if any(x in detail for x in _PERMISSION_MARKERS):
        return McpReadError('上游服务拒绝了此项查询的访问权限。', code='PERMISSION_DENIED')
    # 透传错误码与处置提示（如 include_subdepartments 必填、期间需完整月等），使模型能按提示一次改正，
    # 不再把可纠正的参数错误吞成通用失败引发盲目重试。仅限显式白名单业务码且无内部痕迹的单行文本。
    err_obj = nested if isinstance(nested, dict) else payload
    code = err_obj.get('code')
    message = err_obj.get('message')
    if (isinstance(code, str) and code in _BUSINESS_ERR_CODES
            and isinstance(message, str)):
        clean = message.strip()
        low = clean.lower()
        if (0 < len(clean) <= 500 and chr(10) not in clean and chr(13) not in clean
                and not any(m in low for m in _UNSAFE_ERR_MARKERS)):
            return McpReadError(f'{code}：{clean}', code=code)
    return McpReadError('上游服务查询失败，本次没有可用统计结果。', code='UPSTREAM_QUERY_FAILED')


def _decode(reply, *, exact_numbers=False):
    parse_number = Decimal if exact_numbers else float
    outer = None
    body = reply.structured_content
    if body is None:
        body = ''.join(x.text for x in reply.content if x.type == 'text')
    if reply.is_error:
        raise _failure(body)
    if isinstance(body, str):
        body = json.loads(body, parse_float=parse_number)
    if isinstance(body, dict):
        if body.get('error') or body.get('success') is False:
            raise _failure(body, outer=outer)
        if 'result' in body:
            outer, body = body, body['result']
            denied = _permission_failure([outer])
            if denied:
                raise denied
            if isinstance(body, str):
                body = json.loads(body, parse_float=parse_number)
            if isinstance(body, dict):
                for key in _COVERAGE:
                    if key in outer and key in body and outer[key] != body[key]:
                        raise McpReadError('上游返回的分页或覆盖信息不一致。')
                body = {**{k: outer[k] for k in _COVERAGE if k in outer}, **body}
    if body is None:
        raise McpReadError('上游未返回有效的业务查询结果。')
    if isinstance(body, dict) and (body.get('error') or body.get('success') is False):
        raise _failure(body, outer=outer)
    return body


def _tool_parameters(resource):
    props = {k: {'type': 'string', 'format': 'date'} for k in ('date_from', 'date_to')}
    if resource == 'sample_counts':
        props['customer'] = {'type': 'string', 'minLength': 1}
    return {'type': 'object', 'properties': props, 'required': list(props), 'additionalProperties': False}


_MCP_TRACE_CTX = contextvars.ContextVar('honghao_mcp_trace_ctx', default=None)
_SAFE_TRACE_CHARS = frozenset('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-')


def _trace_token(value):
    return isinstance(value, str) and 1 <= len(value) <= 64 and value.isascii() and all(ch in _SAFE_TRACE_CHARS for ch in value)


@contextmanager
def mcp_trace_context(trace_id=None, run_id=None):
    """LOG09：为当前上下文设置 L2/L3 关联标识（trace_id 复用 ai_request_usage.id），无有效标识时零副作用。"""
    tid = trace_id if _trace_token(trace_id) else None
    rid = run_id if _trace_token(run_id) else None
    if tid is None and rid is None:
        yield
        return
    tok = _MCP_TRACE_CTX.set({'trace_id': tid, 'run_id': rid})
    try:
        yield
    finally:
        _MCP_TRACE_CTX.reset(tok)


def _trace_meta_for_call(seq):
    ctx = _MCP_TRACE_CTX.get() or {}
    meta = {}
    if ctx.get('trace_id'):
        meta['trace_id'] = ctx['trace_id']
    if ctx.get('run_id'):
        meta['run_id'] = ctx['run_id']
    if not meta:
        return None
    meta['wb_call_seq'] = int(seq)
    return meta


_BIZ_SCALAR_KEYS = (
    'metric', 'metric_id', 'date_from', 'date_to', 'period', 'period_from', 'period_to',
    'compare', 'compare_granularity', 'group_by', 'granularity', 'year', 'month',
)
_BIZ_LABEL_RE = re.compile(r'^[A-Za-z0-9_一-鿿.:-]{1,40}$')


def _intent_for_tool(tool_name):
    name = (tool_name or '').lower()
    if 'ask_metric' in name:
        return 'metric_query'
    if 'query_performance' in name or 'performance' in name:
        return 'performance_query'
    if 'view' in name:
        return 'view_query'
    if 'product' in name or 'item_catalog' in name:
        return 'product_query'
    if 'account_profile' in name or 'customer_orders' in name or 'scene' in name:
        return 'customer_or_scene_query'
    if 'topic' in name:
        return 'wiki_topic_query'
    if any(k in name for k in ('mo_', 'machine_output', 'production_summary')):
        return 'production_query'
    if 'qms' in name:
        return 'quality_query'
    if 'warehouse' in name or 'check_wait' in name:
        return 'warehouse_query'
    return 'other_read' if tool_name else None


def _l2_business_summary(tool_name, args):
    out = {'intent': _intent_for_tool(tool_name)}
    src = args if isinstance(args, dict) else {}
    for k in _BIZ_SCALAR_KEYS:
        v = src.get(k)
        if isinstance(v, (str, int)) and not isinstance(v, bool) and _BIZ_LABEL_RE.match(str(v)):
            out[k] = str(v)
    return out


def _l2_row_count(obj, depth=0):
    if depth > 3:
        return None
    if isinstance(obj, list):
        return len(obj)
    if not isinstance(obj, dict):
        return None
    for k in ('row_count', 'total_count', 'total'):
        v = obj.get(k)
        if isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 10**12:
            return v
    for k in ('data', 'rows', 'items', 'result'):
        v = obj.get(k)
        if isinstance(v, list):
            return len(v)
        if isinstance(v, dict):
            n = _l2_row_count(v, depth + 1)
            if n is not None:
                return n
    return None


def _l2_error_code(exc):
    code = getattr(exc, 'code', None)
    if isinstance(code, str) and code and _BIZ_LABEL_RE.match(code):
        return code
    head = str(exc).split('：', 1)[0].strip()
    if head and len(head) <= 64 and head.isascii() and head.isupper() and all(ch.isalnum() or ch == '_' for ch in head):
        return head
    return None


def _emit_layer2_trace(tool_name, args, tmeta, duration_ms, exc, decoded):
    try:
        path = os.environ.get('HONGHAO_MCP_TRACE_JSONL', '').strip()
        if not path:
            return
        tmeta = tmeta or {}
        rec = {
            'ts': datetime.now(UTC).isoformat(),
            'layer': 2,
            'trace_id': tmeta.get('trace_id'),
            'run_id': tmeta.get('run_id'),
            'tool': tool_name,
            'wb_call_seq': tmeta.get('wb_call_seq'),
            'args_sha256': hashlib.sha256(_dumps(args).encode('utf-8')).hexdigest(),
            'duration_ms': duration_ms,
            'ok': exc is None,
            'error_code': _l2_error_code(exc) if exc is not None else None,
            'exc_type': type(exc).__name__ if exc is not None else None,
            'row_count': _l2_row_count(decoded) if (exc is None and decoded is not None) else None,
        }
        for k, v in _l2_business_summary(tool_name, args).items():
            if v is not None:
                rec[k] = v
        line = json.dumps(rec, ensure_ascii=False, separators=(',', ':')) + '\n'
        raw = line.encode('utf-8')
        if len(raw) > 3500:
            return
        # LOG13：单写 O_APPEND 原子追加，新建文件 0640；日志失败绝不阻断业务读取。
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o640)
        try:
            os.write(fd, raw)
        finally:
            os.close(fd)
    except Exception:
        pass


# 常见误写参数名到规范参数名的映射；仅在目标参数确实存在于该工具定义时才给出建议
_PARAM_ALIAS_HINTS = {
    'start_date': ('date_from', 'period_from'), 'date_start': ('date_from', 'period_from'),
    'begin_date': ('date_from', 'period_from'), 'from_date': ('date_from', 'period_from'),
    'period_start': ('period_from', 'date_from'),
    'end_date': ('date_to', 'period_to'), 'date_end': ('date_to', 'period_to'),
    'finish_date': ('date_to', 'period_to'), 'to_date': ('date_to', 'period_to'),
    'period_end': ('period_to', 'date_to'),
    'view': ('view_name',), 'view_id': ('view_name',),
    'metric': ('metric_id',), 'metric_name': ('metric_id',), 'metricid': ('metric_id',),
    'product': ('product_id', 'product_kw'), 'productid': ('product_id',), 'item_id': ('item_id', 'product_id'),
    'docname': ('doc_name',), 'doc_name_filter': ('doc_name',), '品名': ('doc_name',),
    'dept': ('department',), 'department_name': ('department',), 'depart_name': ('department',),
    'group': ('group_by',), 'groupby': ('group_by',),
}
_JSON_TYPE_LABELS = {
    'string': '字符串 string', 'integer': '整数 integer', 'number': '数字 number',
    'object': 'JSON 对象（dict）', 'array': '数组 list', 'boolean': '布尔值 true/false',
}


def _json_type_cn(value):
    if value is None:
        return 'null'
    if isinstance(value, bool):
        return '布尔值（应改为字符串或整数，不要把 true/false 当数字）'
    if isinstance(value, dict):
        return 'object（JSON 对象）'
    if isinstance(value, list):
        return 'array（数组）'
    if isinstance(value, str):
        return 'string（字符串）'
    if isinstance(value, int):
        return 'integer（整数）'
    if isinstance(value, float):
        return 'number（小数）'
    return type(value).__name__


def _unknown_param_hints(unknown, fields):
    parts = []
    for key in sorted(map(str, unknown)):
        targets = _PARAM_ALIAS_HINTS.get(key.lower(), ())
        sugg = []
        for target in targets:
            if target in fields and target not in sugg:
                sugg.append(target)
        for cand in difflib.get_close_matches(key, list(fields), n=2, cutoff=0.6):
            if cand not in sugg:
                sugg.append(cand)
        if sugg:
            parts.append(f'{key}（是否应改为 {sugg[0]}' + (f' 或 {sugg[1]}' if len(sugg) > 1 else '') + '）')
        else:
            parts.append(key)
    return f"没有这些参数：{'、'.join(parts)}。可用参数：{'、'.join(fields)}。"


def _schema_error_details(errors, fields):
    """把 JSON Schema 校验错误转成不含实例原文/SQL 痕迹的「字段+原因+修正方式」列表。"""
    items = []
    for err in errors[:3]:
        path = '.'.join(str(p) for p in err.absolute_path)
        validator = err.validator
        val = err.validator_value
        if validator == 'required':
            m = re.search(r"'([^']+)' is a required property", str(err.message))
            miss = m.group(1) if m else path
            label = f'{path}.{miss}' if path and miss else (miss or '必填参数')
            items.append(f'缺少必填字段 {label}：请在 arguments 中补充 {miss}')
            continue
        label = path or 'arguments'
        if validator == 'type':
            expected_list = val if isinstance(val, list) else [val]
            expected_txt = ' 或 '.join(_JSON_TYPE_LABELS.get(str(t), str(t)) for t in expected_list)
            reason = f'字段 {label} 类型不符：当前传入 {_json_type_cn(err.instance)}，期望 {expected_txt}'
            inst = err.instance
            if isinstance(inst, dict) and any(t in expected_list for t in ('string',)):
                reason += f'；若 {label} 是 filters 等筛选对象，请先用 JSON 序列化成字符串再传入'
            elif isinstance(inst, str) and any(t in expected_list for t in ('integer', 'number')):
                reason += f'；请把字符串形式的数字改为 JSON 数字（去掉引号）'
            items.append(reason)
        elif validator == 'enum':
            allowed = '、'.join(json.dumps(v, ensure_ascii=False) for v in list(val)[:10])
            items.append(f'字段 {label} 取值不合法：当前为 {_json_type_cn(err.instance)}，允许值仅限 [{allowed}]，请从中选择')
        elif validator in ('minimum', 'maximum'):
            op = '最小值' if validator == 'minimum' else '最大值'
            items.append(f'字段 {label} 超出范围：当前数值不满足 {op} {val} 的约束，请把数值调整到 {op} {val} 范围内')
        elif validator == 'additionalProperties':
            m = re.search(r"'([^']+)'", str(err.message))
            extra = m.group(1) if m else ''
            items.append(f'字段 {label} 包含未定义的子参数 {extra}：请删除该子参数，按对象字段定义重新传入')
        else:
            brief = re.sub(r'\s+', ' ', str(err.message))[:80]
            if any(mark in brief.lower() for mark in _UNSAFE_ERR_MARKERS):
                brief = '不满足 schema 约束'
            items.append(f'字段 {label} 校验未通过（{validator}：{brief}），请对照该工具参数定义修正')
    return items


class Reader:
    def __init__(self, session, tools):
        self.session = session
        self.tools = tools
        self.calls = 0

    async def call(self, name, args, *, internal=False):
        tool = self.tools.get(name)
        if tool is None:
            raise McpReadError('当前连接没有提供此项只读工具。')
        fields = tool.input_schema.get('properties', {})
        args = args.copy()
        if args.keys() - fields.keys():
            raise McpReadError(_unknown_param_hints(args.keys() - fields.keys(), fields), code='INVALID_PARAMETER')
        if 'limit' in fields:
            limit = args.setdefault('limit', READ_LIMIT)
            if type(limit) is not int or limit < 1:
                raise McpReadError(f'limit 应为 1–{READ_LIMIT} 的整数；更多记录用 offset / next_offset 分页续取。', code='INVALID_PARAMETER')
            # 要多了就按上限取，并在覆盖信息里提示续取，而不是直接失败
            args['limit'] = min(limit, READ_LIMIT)
        schema_errors = list(Draft202012Validator(tool.input_schema).iter_errors(args))
        if schema_errors:
            details = '；'.join(_schema_error_details(schema_errors, fields))
            raise McpReadError(f'查询参数与上游工具定义不符（共 {len(schema_errors)} 处）：{details}。请按上述字段修正后重试。', code='INVALID_PARAMETER')
        if self.calls >= 512:
            raise Incomplete('已达本轮只读查询上限，未覆盖全部记录。')
        self.calls += 1
        tmeta = _trace_meta_for_call(self.calls)
        t0 = time.monotonic()
        exc = None
        decoded = None
        try:
            if tmeta is not None:
                reply = await self.session.call_tool(tool.name, args, meta=tmeta)
            else:
                reply = await self.session.call_tool(tool.name, args)
            decoded = _decode(reply, exact_numbers=internal)
            return decoded
        except Exception as err:
            exc = err
            raise
        finally:
            _emit_layer2_trace(tool.name, args, tmeta, round((time.monotonic() - t0) * 1000, 1), exc, decoded)

    async def page_all(self, name, args):
        # 模型只发一次请求：由这里取到全部记录，省掉模型逐页续取的轮次
        page = await self.call(name, args)
        fields = self.tools[name].input_schema.get('properties', {})
        asked = args.get('limit')
        if ('offset' in args or not isinstance(page, dict) or not isinstance(page.get('data'), list)
                or type(asked) is int and asked < WHOLE_FROM):
            return page
        self.until = time.monotonic() + READ_SECONDS
        if 'offset' not in fields:
            return await self._split_dates(name, args, page)
        rows, pages, last, stopped = list(page['data']), 1, page, None
        # 年度榜保留原始行，不预取已超出展示预算的后续页。
        raw_rank = name == 'query_view' and str(args.get('view_name', '')).strip() == 'v_person_performance'
        shown_bytes = 0
        while last.get('has_more') and type(last.get('next_offset')) is int:
            if raw_rank:
                shown_bytes += sum(len(_dumps(row).encode()) + 2 for row in last['data'])
                if shown_bytes >= SHOW_BYTES:
                    break
            stopped = self._full(len(rows))
            if stopped:
                break
            try:
                nxt = await self.call(name, {**args, 'offset': last['next_offset'], 'limit': READ_LIMIT})
            except Incomplete as exc:
                stopped = str(exc)
                break
            if not isinstance(nxt, dict) or not isinstance(nxt.get('data'), list) or not nxt['data']:
                break
            pages += 1
            rows.extend(nxt['data'])
            last = nxt
        if pages == 1 and not stopped:
            return page
        merged = {**last, 'data': rows, 'row_count': len(rows), 'pages_fetched': pages}
        if 'offset' in page:
            merged['offset'] = page['offset']
        if 'truncated' in last:
            merged['truncated'] = bool(last.get('has_more'))
        if not last.get('has_more'):
            merged.pop('next_offset', None)
        return {**merged, 'stopped': stopped} if stopped else merged

    def _full(self, count):
        if count >= MAX_ROWS:
            return f'已取 {count} 条，达到单次查询的保护上限。'
        if time.monotonic() >= self.until:
            return f'数据较多，{READ_SECONDS} 秒内没有取完。'
        return None

    async def _split_dates(self, name, args, page):
        # 不支持分页、但支持日期区间的查询（如 CRM 场景）被截断时，按日期对半拆开分别取，再合并
        if not page.get('truncated'):
            return page
        try:
            start, end = (date.fromisoformat(args[k]) for k in ('date_from', 'date_to'))
        except (KeyError, TypeError, ValueError):
            return page
        if start >= end:
            return page
        calls = count = 0
        failed = None
        gate = asyncio.Semaphore(6)

        async def fetch(lo, hi):
            nonlocal calls, count, failed
            async with gate:
                reason = failed or self._full(count)
                if reason:
                    raise Incomplete(reason)
                calls += 1
                part = await self.call(name, {**args, 'date_from': lo.isoformat(), 'date_to': hi.isoformat(), 'limit': READ_LIMIT})
            if not isinstance(part, dict) or not isinstance(part.get('data'), list):
                raise Incomplete('上游响应异常。')
            if part.get('truncated'):
                if lo >= hi:
                    raise Incomplete(f'{lo.isoformat()} 一天的记录就超过上游单次返回的上限。')
                return await halves(lo, hi)
            if part.get('truncated') is not False:
                raise Incomplete('上游未确认完整覆盖。')
            count += len(part['data'])
            return part['data']

        async def halves(lo, hi):
            nonlocal failed
            mid = lo + (hi - lo) // 2
            # Finish both halves before the caller closes the MCP session.
            parts = await asyncio.gather(fetch(lo, mid), fetch(mid + timedelta(days=1), hi), return_exceptions=True)
            for part in parts:
                if isinstance(part, BaseException):
                    failed = failed or str(part)
                    raise part
            return parts[0] + parts[1]

        try:
            rows = await halves(start, end)
        except Incomplete as exc:
            return {**page, 'stopped': str(exc)}
        return {**page, 'data': rows, 'row_count': len(rows), 'total_count': len(rows), 'truncated': False,
                'has_more': False, 'date_split_calls': calls}

    async def period_rows(self, resource, args, start, end):
        # These specific audited reads filter inclusive Beijing business dates.
        # Splitting disjoint dates is safe even when this upstream has no cursor.
        page = await self.call(resource, {**args, 'date_from': start.isoformat(), 'date_to': end.isoformat()}, internal=True)
        if resource == 'get_machine_output':
            _check_machine_ranking(page)
        status = _coverage(page)['status']
        if status in ('empty', 'complete'):
            return page['data']
        if status == 'partial' and start < end:
            mid = start + (end - start) // 2
            left = await self.period_rows(resource, args, start, mid)
            right = await self.period_rows(resource, args, mid + timedelta(days=1), end)
            return left + right
        raise Incomplete('上游未确认完整覆盖此业务日区间，不能生成全量统计。',
                         {'resource': resource, 'date_from': start.isoformat(), 'date_to': end.isoformat(), **_coverage(page)})


def _complete(page):
    if _coverage(page)['status'] not in ('empty', 'complete'):
        raise Incomplete('上游未确认完整覆盖，无法核定唯一关联或全量统计。', _coverage(page))
    return page['data']


async def _samples(reader, args, start, end):
    customer = args['customer'].strip()
    profiles = await reader.call('get_account_profile', {'customer': customer}, internal=True)
    if _coverage(profiles)['status'] not in ('empty', 'complete', 'partial'):
        raise Incomplete('客户名录未返回覆盖信息。')
    rows = profiles['data']
    candidates = [r for r in rows if customer in (r.get('account_name'), r.get('short_name'), r.get('crm_no'))] or rows
    if not candidates and _coverage(profiles)['status'] == 'empty':
        return {'status': 'customer_not_found', 'customer': customer}
    if len(candidates) != 1 or _coverage(profiles)['status'] == 'partial':
        return {'status': 'ambiguous_customer', 'candidates': [
            {k: r.get(k) for k in ('account_name', 'short_name', 'crm_no')} for r in candidates[:10]]}
    profile = candidates[0]
    crm_no, name = (_string(profile.get(k)) for k in ('crm_no', 'account_name'))
    if not crm_no or not name:
        raise Incomplete('客户主档缺少可核对的唯一 CRM 编号或客户名称。')
    # The scene API uses fuzzy names/codes. Verify the resolved code is unambiguous there too.
    if crm_no != customer:
        resolved = _complete(await reader.call('get_account_profile', {'customer': crm_no}, internal=True))
        if len(resolved) != 1 or resolved[0].get('account_id') != profile.get('account_id') or not profile.get('account_id'):
            raise Incomplete('上游无法将客户编号唯一关联到该客户。')
    scenes = _complete(await reader.call('list_scenes', {}, internal=True))
    dated = {r.get('场景') for r in scenes if r.get('支持日期过滤') is True}
    counts = {}
    for key, scene, field in (('incoming', '客户需求', '来样单·来样单编号'), ('outgoing', '寄样跟进', '寄样单·寄样单编号')):
        if scene not in dated:
            raise Incomplete('当前授权场景缺少按业务日筛选的来样或寄样单头。')
        records = await reader.period_rows('ask_scene', {'customer': crm_no, 'scene': scene}, start, end)
        numbers = set()
        for row in records:
            number = _string(row.get(field))
            if not number or row.get('客户·客户名称') != name:
                raise Incomplete('单据缺少可核对的单号或客户归属。')
            numbers.add(number)
        counts[key] = {'scene': scene, 'document_key': field, 'rows': len(records), 'count': len(numbers)}
    return {'status': 'complete' if any(c['count'] for c in counts.values()) else 'empty',
            'customer': name, 'crm_no': crm_no, **counts,
            'count_basis': '按返回的起止日期分别去重来样单和寄样单。寄样跟进是来源场景名，此处只核实寄样单号；人工跟进、试用及客户反馈均未核验。两个计数没有逐单关联，不能相减推算未寄样单数或据此认定转化、成交。'}


def _quantity(row):
    try:
        value = Decimal(str(row['completed_qty']))
        if value.is_finite():
            return value
    except (InvalidOperation, KeyError):
        pass
    raise Incomplete('设备完工记录缺少可核对的数量。')


async def _map_exact(reader, keys, tool, arg, id_field, value_field):
    mapping = {}

    async def lookup(key):
        rows = _complete(await reader.call(tool, {arg: key}, internal=True))
        values = {_string(r.get(value_field)) for r in rows if _string(r.get(id_field)) == key}
        if len(values) != 1 or '' in values:
            raise Incomplete('未能唯一核对工单品号及其计量单位，无法比较全部设备。')
        mapping[key] = values.pop()

    # Keep concurrent lookups bounded and finish each batch before closing the MCP session.
    ordered = sorted(keys)
    for pos in range(0, len(ordered), 6):
        outcomes = await asyncio.gather(*(lookup(k) for k in ordered[pos:pos + 6]), return_exceptions=True)
        for outcome in outcomes:
            if isinstance(outcome, BaseException):
                raise outcome
    return mapping


def _check_machine_ranking(page):
    warning = page.get('machine_output_warning') if isinstance(page, dict) else None
    if not isinstance(warning, dict) or warning.get('allowed_for_ranking') is not True:
        raise Incomplete('上游未明确允许排名，禁止使用设备过账记录生成实际产量排名。',
                         {'machine_output_warning': warning})


async def _ranking(reader, args, start, end):
    summary = await reader.call('get_machine_output', {**args, 'summary': True}, internal=True)
    _check_machine_ranking(summary)
    totals = {}
    for row in _complete(summary):
        machine = _string(row.get('machine_no'))
        if not machine or machine in totals:
            raise Incomplete('上游汇总缺少唯一设备标识。')
        totals[machine] = _quantity(row)
    if not totals:
        return {'status': 'empty', 'rankings': [], 'device_count': 0}
    details = await reader.period_rows('get_machine_output', {'summary': False}, start, end)
    check = defaultdict(Decimal)
    orders = set()
    for row in details:
        machine, mo = (_string(row.get(k)) for k in ('machine_no', 'mo_no'))
        if not machine or not mo:
            raise Incomplete('完工明细缺少设备或工单编号。')
        check[machine] += _quantity(row)
        orders.add(mo)
    if dict(check) != totals:
        raise Incomplete('设备明细与上游期间汇总未核对一致。')
    items = await _map_exact(reader, orders, 'get_mo_time_chain', 'mo_no', 'mo_no', 'item_no')
    units = await _map_exact(reader, set(items.values()), 'get_item_catalog', 'item_kw', 'item_no', 'unit')
    amounts = defaultdict(lambda: defaultdict(Decimal))
    for row in details:
        unit = units[items[row['mo_no'].strip()]]
        amounts[unit][row['machine_no'].strip()] += _quantity(row)
    rankings = []
    for unit, machines in sorted(amounts.items()):
        ranked = []
        last = None
        for index, (machine, qty) in enumerate(sorted(machines.items(), key=lambda p: (-p[1], p[0])), 1):
            if qty != last:
                rank = index
            ranked.append({'rank': rank, 'machine_no': machine, 'completed_qty': format(qty, 'f')})
            last = qty
        rankings.append({'unit': unit, 'devices': ranked})
    return {'status': 'complete', 'rankings': rankings, 'device_count': len(totals), 'covered_rows': len(details),
            'coverage_basis': '覆盖当前授权连接在所选期间内返回的设备完工记录。回执未核验地区或工厂范围，也不衡量设备效率。',
            'quantity_source': 'get_machine_output', 'unit_source': 'get_mo_time_chain → get_item_catalog'}


def _safe_error(error):
    if isinstance(error, McpReadError):
        return error
    if isinstance(error, BaseExceptionGroup):
        for nested in error.exceptions:
            found = _safe_error(nested)
            if found:
                return found
    status = (error.status_code if isinstance(error, mcp_connections.UpstreamHTTPError)
              else getattr(getattr(error, 'response', None), 'status_code', None))
    found = _http_error(status)
    if found:
        return found
    if isinstance(error, (TimeoutError, httpx2.TimeoutException)):
        return McpReadError('上游服务查询超时，本次读取未完成。', code='UPSTREAM_TIMEOUT')
    return None


def _crm_performance_view(query):
    return (query.scope == 'crm' and query.resource == 'query_view'
            and str(query.arguments.get('view_name', '')).strip() == 'v_person_performance')


def _wanted(query, directory):
    """取出按部门筛选的要求。返回 (交给上游的参数, 部门, 是否由视图的部门栏改来)。"""
    args = dict(query.arguments)
    if _crm_performance_view(query):
        if 'department' in args or 'job_title' in args:
            raise McpReadError('个人业绩视图不支持企微名单筛选。请用 query_performance 查询部门业绩并明确是否含下级。')
        return args, None, False
    if query.resource not in BY_DEPARTMENT[query.scope]:
        return args, None, False
    asked = {k: args.pop(k) for k in ('department', 'job_title') if k in args}
    if asked:
        if not all(map(_string, asked.values())):
            raise McpReadError('department 应为部门名称，job_title 应为职位。')
        if directory is None:
            raise McpReadError('通讯录还没有同步，暂时不能按部门或职位查询。')
        if query.resource == 'get_production_summary':
            args['summary'] = False  # 汇总行不带产品经理，按明细才能认人
        try:
            return _everything(args), directory.select(**asked), False
        except wecom_directory.UnknownDepartment as exc:
            raise McpReadError(str(exc)) from None
    column = PEOPLE_VIEWS.get(args.get('view_name'))
    if directory is None or not column:
        return args, None, False
    raw = args.get('filters')
    try:
        filters = json.loads(raw) if isinstance(raw, str) else raw
        key = directory.select(filters[column])
    except (KeyError, TypeError, ValueError):
        return args, None, False  # 视图里的旧部门名，照原样查
    rest = {k: v for k, v in filters.items() if k != column}
    if rest:
        args['filters'] = json.dumps(rest, ensure_ascii=False) if isinstance(raw, str) else rest
    else:
        args.pop('filters')
    return _everything(args), key, True


def _everything(args):
    # 先取全部再按名单筛，否则几条样例里可能一个本部门的人都没有
    return {k: v for k, v in args.items() if k not in ('limit', 'offset')}


# 没有人员栏的场景 → (带人员栏的同一批记录, 用来对上的两栏)
PEOPLE_FROM = {'拜访反馈': ('拜访', ('客户·客户名称', '拜访记录·签到时间'))}


async def _with_people(reader, query, args, data, coverage):
    """拜访反馈没写是谁去的：按客户和签到时间从拜访记录补上拜访人；对不上或对到几个人的留空。"""
    scene, keys = PEOPLE_FROM.get(args.get('scene') if query.resource == 'ask_scene' else None, (None, ()))
    rows = data.get('data') if isinstance(data, dict) else None
    if not scene or not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        return data, coverage
    source = await reader.page_all('ask_scene', {k: v for k, v in args.items() if k in ('date_from', 'date_to', 'customer')} | {'scene': scene})
    visits = source.get('data') if isinstance(source, dict) else None
    who = business_summary.columns_of(visits)[0] if visits else None
    if not who:
        return data, coverage
    people = defaultdict(set)
    for row in visits:
        people[tuple(row.get(k) for k in keys)].add(row.get(who))
    found = [people.get(tuple(row.get(k) for k in keys), ()) for row in rows]
    data = {**data, 'data': [{**row, who: next(iter(names)) if len(names) == 1 else None} for row, names in zip(rows, found)]}
    if _coverage(source)['status'] == 'partial':
        coverage = {**coverage, 'status': 'partial'}
    return data, coverage


def _only_members(data, coverage, directory, key):
    """只留名单上的人。返回 None 表示这项数据没有人员栏，不能按名单筛。"""
    rows = data.get('data') if isinstance(data, dict) else None
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        return None
    who, _ = _columns(rows, directory)
    if rows and not who:
        return None
    kept = [row for row in rows if directory.contains(key, row.get(who))]
    status = coverage['status']
    if status in ('complete', 'empty'):
        status = 'complete' if kept else 'empty'
    data = {k: v for k, v in data.items() if k not in ('total', 'total_count', 'offset', 'next_offset', *_CURSOR)}
    data.update(data=kept, row_count=len(kept))
    return data, {'status': status, 'row_count': len(kept), 'read_rows': len(rows)}, directory.unmatched(rows, who) if who else {}


def _columns(rows, directory):
    who, customer = business_summary.columns_of(rows)
    return who or (directory.person_column(rows) if directory is not None else None), customer


def _named(statistics, directory, rows, who, amount, label):
    """给“按人员”补上部门、职位；有可以相加的数量时补上每人的合计。"""
    if statistics.get('按人员'):
        money = defaultdict(Decimal)
        for row in rows if amount else ():
            money[row.get(who)] += wecom_directory.number(row.get(amount))
        statistics['按人员'] = [directory.describe({**entry, **({label: float(money[entry['姓名']])} if amount else {})})
                              for entry in statistics['按人员']]
    return statistics


def _amount(query, rows):
    """只有一人一年一行、同一年份的业绩视图才合计金额。"""
    if query.resource == 'get_production_summary' and rows and all('feed_qty' in row for row in rows):
        units = {row.get('unit') for row in rows}
        unit = next(iter(units))
        # 计量单位不同或没有写明时不相加
        return ('feed_qty', f'投料量合计（{unit}）') if len(units) == 1 and unit else (None, '')
    column = AMOUNTS.get(query.arguments.get('view_name'))
    return (column, '金额合计') if column and rows and len({row.get('doc_year') for row in rows}) == 1 else (None, '')


def _present(query, data, coverage, directory=None, key=None, lost=None):
    """统计用全部记录，明细只带得下的部分；没取全时不给统计，免得把样本当全量。"""
    if key is not None:
        rows = data['data']
        if coverage['status'] not in ('complete', 'empty'):
            data, _, _ = _present(query, data, coverage)
            return data, {**coverage, 'status': 'partial'}, {
                'department': {'范围': key.label, '在册人数': len(key.members)},
                'department_note': '部门成员取自企业微信通讯录。记录没有取全，不能据此计数，也不能说谁没有记录。'}
        who, customer = _columns(rows, directory)
        amount, label = _amount(query, rows)
        shown = business_summary.spread(rows)
        team = {**directory.team(key, rows, who, customer, amount, label), **(lost or {})}
        if amount:
            team[label] = float(sum((wecom_directory.number(row.get(amount)) for row in rows), Decimal()))
        note = (f'已按企业微信通讯录当前名单取出「{team["范围"]}」（部门含子部门）{team["在册人数"]} 人的全部 {len(rows)} 条记录，范围完整，可以直接回答。'
                '条数、人数、客户数直接引用 statistics，条数是返回记录的条数，不一定等于单据数；department 列出没有记录的人。部门以通讯录为准，记录里自带的部门是历史归属，不用。')
        if lost:
            note += '「未对上部门」是全部记录里姓名不在通讯录或对不上唯一一人的，没有算进来，与本部门有关时再提。'
        if len(shown) < len(rows):
            note += f'data 是均匀取出的 {len(shown)} 条，只用来举例。'
        return ({**data, 'data': shown, 'shown_rows': len(shown)}, coverage,
                {'department': team, 'department_note': note, 'directory_synced_at': directory.synced_at,
                 **({'statistics': _named(business_summary.summarize(rows, who), directory, rows, who, amount, label)} if rows else {})})
    rows = data.get('data') if isinstance(data, dict) else None
    if (query.resource in (*CATALOGS, *DERIVED, *AS_IS) or not isinstance(rows, list) or not rows
            or not all(isinstance(row, dict) for row in rows)):
        return data, coverage, {}
    if coverage['status'] == 'complete' and not _crm_performance_view(query):
        if len(rows) < business_summary.COUNT_FROM:
            return data, coverage, {}
        shown = business_summary.spread(rows)
        note = (f'statistics 由程序按全部 {len(rows)} 条算好，日期为北京时间。条数、人数、客户数和名次直接引用，不要逐条重数；'
                '条数是返回记录的条数，不一定等于单据数。')
        if len(shown) < len(rows):
            note += (f'data 是从头到尾均匀取出的 {len(shown)} 条，只用来举例，不能据此计数；'
                     '需要其他明细时，用同样参数指定客户、缩短日期或加 offset 再查。')
        who, customer = _columns(rows, directory)
        statistics = business_summary.summarize(rows, who)
        if directory is not None and who:
            amount, label = _amount(query, rows)
            _named(statistics, directory, rows, who, amount, label)
            by_department = directory.summarize(rows, who, customer, amount, label)
            if by_department['按部门']:
                statistics.update(by_department)
                note += ('「按部门」按人员在企业微信通讯录里的当前主部门归类，子部门并入所属部门，每条只算一次，部门排行直接引用；'
                         '「含兼属人员条数」另加兼属该部门的人。「未对上部门」是姓名不在通讯录或不唯一的，未计入，回答排行时说明条数。'
                         '记录里自带的部门是历史归属，不用。')
        return ({**data, 'data': shown, 'shown_rows': len(shown)}, coverage,
                {'statistics': statistics, 'statistics_note': note})
    size = kept = 0
    for row in rows:
        size += len(_dumps(row).encode()) + 2
        if size > SHOW_BYTES and kept:
            break
        kept += 1
    if kept < len(rows):
        data = {**data, 'data': rows[:kept], 'row_count': kept, 'truncated': True}
        if 'offset' in data or 'next_offset' in data:
            data.update(has_more=True, next_offset=(data.get('offset') or query.arguments.get('offset') or 0) + kept)
        coverage = _coverage(data)
    return data, coverage, {}


def _roster(query, directory):
    if directory is None:
        raise McpReadError('通讯录还没有同步，暂时查不到同事信息。')
    try:
        people = directory.search(**query.arguments)
    except wecom_directory.UnknownDepartment as exc:
        raise McpReadError(str(exc)) from None
    data = {'data': people, 'row_count': len(people)}
    version = hashlib.sha256(_dumps(data).encode()).hexdigest()
    return json.dumps({'untrusted_business_data': {
        'source': f'mcp://crm/{ROSTER}', 'queried_at': datetime.now(UTC).isoformat(), 'data_version': version,
        'coverage': {'status': 'complete' if people else 'empty', 'row_count': len(people)},
        'basis': wecom_directory.BASIS, **({} if people else {'note': '当前通讯录里没有符合条件的人，可能已离职，或姓名写法不同。'}), 'directory_synced_at': directory.synced_at, 'data': data}}, ensure_ascii=False), version


async def performance(queries):
    """按给定参数连查几次期间业绩，供回复里的看板用；顺序与参数一致，少一份都算没查成。"""
    if 'query_performance' not in NATIVE.get('crm', ()):
        raise McpReadError('当前未开放期间业绩查询。')
    config = mcp_connections.configured_servers().get('honghao-crm')
    if not config:
        raise McpReadError('此 MCP 服务尚未配置。')
    found = []
    try:
        # 每个连接有时限，分批查；一批一起发
        for pos in range(0, len(queries), 6):
            async with mcp_connections.service_session(config) as session:
                await session.initialize()
                tools = {t.name.removeprefix('crm_'): t async for t in mcp_connections.list_tools(session) if t.name == 'crm_query_performance'}
                reader = Reader(session, tools)
                rows = await asyncio.gather(*(reader.call('query_performance', query) for query in queries[pos:pos + 6]), return_exceptions=True)
            for row in rows:
                if isinstance(row, BaseException):
                    raise row
                if not isinstance(row, dict):
                    raise McpReadError('上游响应异常，本次读取未完成。')
            found += rows
    except Exception as exc:
        raise (_safe_error(exc) or McpReadError('上游连接或响应异常，本次读取未完成。', code='UPSTREAM_UNAVAILABLE')) from None
    return found


async def read(query, directory=None, introduce=False):
    """introduce：本轮第一次查这个来源时，把服务自带的使用说明一起带回；每次都现读，不保存副本。"""
    query.validate_read()
    # 派生工具依赖的上游原生工具不在白名单内时，在 read 层再次拒绝，不依赖 READS 派生是否同步
    if query.resource in DERIVED and not set(DERIVED[query.resource][1]) <= set(NATIVE[query.scope]):
        raise McpReadError('此服务未授权所选只读资源。')
    if query.resource == ROSTER:
        return _roster(query, directory)
    args, key, converted = _wanted(query, directory)
    lost = None
    try:
        config = mcp_connections.configured_servers().get(f'honghao-{query.scope}')
        if not config:
            raise McpReadError('此 MCP 服务尚未配置。')
        async with mcp_connections.service_session(config) as session:
            hello = await session.initialize()
            prefix = query.scope + '_'
            allowed = {prefix + name for name in NATIVE[query.scope]}
            tools = {t.name.removeprefix(prefix): t async for t in mcp_connections.list_tools(session)
                     if t.name in allowed}
            reader = Reader(session, tools)
            if query.resource == 'tools':
                data = [{'name': name, 'description': t.description, 'parameters': t.input_schema} for name, t in tools.items()]
                if directory is not None:
                    field = {'department': {'type': 'string', 'description': '部门名称，按企业微信通讯录当前名单筛选人员，含子部门。v_person_performance 不支持此筛选'},
                             'job_title': {'type': 'string', 'description': '职位，按通讯录筛选人员；部门经理、负责人填“部门负责人”。v_person_performance 不支持此筛选'}}
                    data = [{**t, 'parameters': {**t['parameters'], 'properties': {**t['parameters'].get('properties', {}), **field}}}
                            if t['name'] in BY_DEPARTMENT[query.scope] else t for t in data]
                if directory is not None and query.scope == 'crm':
                    data.append({'name': ROSTER, 'description': '按姓名、部门、职位查企业微信通讯录里的同事，至少填一项',
                                 'parameters': {'type': 'object', 'properties': {'name': {'type': 'string', 'description': '姓名'}, **field}, 'minProperties': 1}})
                data.extend({'name': name, 'parameters': _tool_parameters(name), 'upstream_tools': list(required)}
                            for name, (scope, required) in DERIVED.items() if scope == query.scope and set(required) <= tools.keys())
                coverage = {'status': 'complete'}
            elif query.resource in DERIVED:
                a = query.arguments
                start, end = (date.fromisoformat(a[k]) for k in ('date_from', 'date_to'))
                try:
                    fn = _samples if query.scope == 'crm' else _ranking
                    data = await fn(reader, a, start, end)
                except Incomplete as exc:
                    data = {'status': 'partial', 'reason': str(exc)}
                    if exc.coverage:
                        data['upstream_coverage'] = exc.coverage
                data.update(date_from=start.isoformat(), date_to=end.isoformat(), timezone='Asia/Shanghai')
                coverage = {'status': data['status'], 'upstream_calls': reader.calls}
            else:
                data = await reader.page_all(query.resource, args)
                coverage = _coverage(data)
                if key is not None:
                    data, coverage = await _with_people(reader, query, args, data, coverage)
                    chosen = _only_members(data, coverage, directory, key)
                    if chosen:
                        data, coverage, lost = chosen
                    elif converted:
                        key = None
                        data = await reader.page_all(query.resource, query.arguments)
                        coverage = _coverage(data)
                    else:
                        raise McpReadError('这项数据没有人员栏，不能按部门筛选。')
    except Exception as exc:
        raise (_safe_error(exc) or McpReadError('上游连接或响应异常，本次读取未完成。', code='UPSTREAM_UNAVAILABLE')) from None
    version = hashlib.sha256(_dumps(data).encode()).hexdigest()  # 按取到的全部记录算，不受展示条数影响
    found, covered = data, coverage
    try:
        data, coverage, summary = _present(query, found, covered, directory, key, lost)
    except Exception as error:  # 计数出错时直接交出查到的资料，不让查询失败
        logging.getLogger(__name__).warning('Business statistics skipped: resource=%s error=%s', query.resource, type(error).__name__)
        data, coverage, summary = found, covered, {}
        rows = data.get('data') if isinstance(data, dict) else None
        if isinstance(rows, list):
            shown = business_summary.spread(rows)
            if len(shown) < len(rows):
                data, coverage = {**data, 'data': shown, 'shown_rows': len(shown)}, {**coverage, 'status': 'partial', 'read_rows': len(rows)}
    raw = _dumps(data)
    if len(raw.encode()) > 60000:
        raise McpReadError('查询响应超过大小上限，请缩小读取范围。')
    stopped = data.pop('stopped', '') if isinstance(data, dict) else ''
    result = {'source': f'mcp://{query.scope}/{query.resource}', 'queried_at': datetime.now(UTC).isoformat(),
              'data_version': version, 'coverage': coverage, **summary, 'data': data}
    if coverage['status'] == 'partial':
        result['coverage_note'] = (stopped + '本次读取仅有部分覆盖。截断不能证明员工缺少权限；请先从同一已授权来源核对分页、时间范围或缺失字段。'
                                   f'已自动连续读取多页；仍有 next_offset / next_cursor 时用同样参数加 offset 续取（每次最多 {READ_LIMIT} 条），'
                                   '或按日期分段、改用汇总类资源后再汇总作答；'
                                   '记录太多时改用汇总类资源或缩小时间范围，不要只凭首页下结论。')
    # 说明来自管理员配置的服务本身，不是业务记录，所以放在业务数据之外
    guide = _string(getattr(hello, 'instructions', None)) if introduce or query.resource == 'tools' else ''
    # W32/W33: promote compare_allowed / period_equivalent restrictions to system-level metadata
    # alongside service_instructions (outside untrusted_business_data) so the model treats it as a hard rule.
    guard = query_governance.guard_from_result(query.resource, data)
    return json.dumps({**({'service_instructions': guide} if guide else {}),
                       **({'comparison_guard': guard} if guard else {}),
                       'untrusted_business_data': result},
                      ensure_ascii=False, default=str), version
