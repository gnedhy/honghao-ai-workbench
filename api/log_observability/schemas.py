"""LOG03/LOG04/LOG05 三层结构化日志 schema 与构建器（纯标准库、无原文自由文本）。"""
from __future__ import annotations

import calendar
import json
import re
from dataclasses import dataclass, field, asdict
from datetime import date
from typing import Any, Mapping

from .redaction import Redactor, sanitize_params
from .trace import TraceContext

BUSINESS_INTENTS = (
    "business_actual_sales",       # 经营实销
    "performance_achievement",     # 业绩达成
    "product_production_sales",    # 产品产销
    "quality_inspection",          # 质检
    "production_progress",         # 生产进度
    "complaint_sample",            # 客诉来样
    "cross_production_sales",      # 交叉产销
    "other",                       # 已识别的目录/主数据/非七类业务动作
    "unknown",
)
INTENT_SOURCES = ("registry_overlay", "rule", "unknown")
METRIC_ID_SOURCES = ("explicit", "inferred", "unknown")
PERIOD_TYPES = ("natural_month", "rolling_window", "custom_range", "none")
ORG_SCOPE_TYPES = ("department", "person", "all", "mixed", "unknown")
PRODUCT_IDENTITY_TYPES = ("standard_product", "item_code", "product_name", "none", "unknown")
ERROR_CATEGORIES = (
    "none", "timeout", "permission_denied", "parameter_rejected",
    "rate_limited", "upstream_business", "internal", "unknown",
)

_ERROR_CODE_MAP = {
    "INVALID_PARAMETER": "parameter_rejected",
    "BAD_REQUEST": "parameter_rejected",
    "PERIOD_NOT_ALIGNED": "parameter_rejected",
    "FILTER_NOT_ALLOWED": "parameter_rejected",
    "METRIC_GROUP_BY_NOT_SUPPORTED": "parameter_rejected",
    "METRIC_SCOPE_NOT_SUPPORTED": "parameter_rejected",
    "METRIC_COMPARE_NOT_SUPPORTED": "parameter_rejected",
    "METRIC_PERIOD_NOT_SUPPORTED": "parameter_rejected",
    "COMPARE_GRANULARITY_REQUIRED": "parameter_rejected",
    "FORBIDDEN": "permission_denied",
    "UNAUTHORIZED": "permission_denied",
    "PERMISSION_DENIED": "permission_denied",
    "TIMEOUT": "timeout",
    "QUERY_TIMEOUT": "timeout",
    "RATE_LIMIT": "rate_limited",
    "RATE_LIMITED": "rate_limited",
    "TOO_MANY_REQUESTS": "rate_limited",
    "METRIC_NOT_AVAILABLE": "upstream_business",
    "METRIC_NOT_ENABLED": "upstream_business",
    "METRIC_NOT_FOUND": "upstream_business",
    "PRODUCT_NOT_RESOLVED": "upstream_business",
    "PRODUCT_NOT_FOUND": "upstream_business",
    "AMBIGUOUS_PRODUCT": "upstream_business",
    "CUSTOMER_NOT_FOUND": "upstream_business",
    "DEPARTMENT_NOT_FOUND": "upstream_business",
    "VIEW_NOT_FOUND": "upstream_business",
    "TABLE_NOT_FOUND": "upstream_business",
    "QUERY_FAILED": "upstream_business",
    "SDK_ERROR": "internal",
}

# 注册表当前（0.7.0-semantic）没有 intent 字段；intent_source=registry_overlay 表示
# metric_id 命中已加载注册表键、但意图来自代码内版本化覆盖映射 METRIC_INTENT_OVERLAY，并非注册表原生 intent 字段。
METRIC_INTENT_OVERLAY = {
    "sales_net": "business_actual_sales",
    "person_performance": "performance_achievement",
    "product_sales": "product_production_sales",
    "order_amount": "other",
    "receipt_amount": "other",
    "activity_visit_stats": "other",
    "sample_in_stats": "complaint_sample",
    "sample_out_stats": "complaint_sample",
    "quote_stats": "other",
    "complaint_stats": "complaint_sample",
}

_TOOL_INTENT_RULES = {
    "query_performance": "business_actual_sales",
    "get_production_summary": "production_progress",
    "get_running_mos": "production_progress",
    "get_mo_status": "production_progress",
    "get_mo_yield": "production_progress",
    "get_machine_output": "production_progress",
    "get_mo_time_chain": "production_progress",
    "get_warehouse_efficiency": "production_progress",
    "get_check_wait_time": "production_progress",
    "get_qms_adjustment": "quality_inspection",
}
_DISCOVERY_TOOLS = frozenset({
    "list_tables", "describe_table", "list_views", "describe_view", "list_scenes",
    "read_topic", "get_sync_status", "get_item_catalog", "resolve_product", "tools", "list_resources",
})

INTENT_RULES_TEXT = [
    ("complaint_sample", re.compile(r"(complaint|sample_in|sample_out|sample_take|客诉|来样|寄样|取样)")),
    ("cross_production_sales", re.compile(r"(cross_production|cross_sales|交叉产销|产销联查)")),
    ("quality_inspection", re.compile(r"(qms|quality|inspect|质检|品质)")),
    ("product_production_sales", re.compile(r"(product_sales|product_monthly|产品产销)")),
    ("performance_achievement", re.compile(r"(person_performance|业绩达成|绩效达成)")),
    ("business_actual_sales", re.compile(r"(sales_net|actual_sales|outbound_sales|经营实销|销售业绩)")),
    ("production_progress", re.compile(r"(production_summary|mo_yield|mo_status|running_mo|生产进度|工单进度)")),
]


def compute_business_ok(ok: Any, error_code: Any = None, exc: Any = None) -> bool:
    """统一 business_ok 判定：调用链未抛异常（ok=True）、非空 error_code 为空、非空 exc 为空。

    TechnicalLog.build、TechnicalLog.from_legacy_audit 与日报脚本三处共用此函数，
    避免空字符串 error_code 或 exc 字段口径不一致。
    """
    has_error_code = error_code is not None and str(error_code) != ""
    has_exc = exc is not None and str(exc) != ""
    return bool(ok) and not has_error_code and not has_exc


def classify_error(error_code: Any = None, exc: Any = None, ok: bool = True) -> str:
    if error_code:
        code = str(error_code)
        if code in _ERROR_CODE_MAP:
            return _ERROR_CODE_MAP[code]
        if re.search(r"TIMEOUT", code, re.I):
            return "timeout"
        if re.search(r"RATE_LIMIT|TOO_MANY", code, re.I):
            return "rate_limited"
        if re.search(r"FORBIDDEN|UNAUTHOR", code, re.I):
            return "permission_denied"
        return "unknown"
    if exc is not None:
        name = str(exc)
        return "timeout" if "Timeout" in name else "internal"
    return "none" if ok else "internal"


@dataclass(frozen=True)
class TechnicalLog:
    schema_version: str = "tech.v1"
    ts: str = ""
    server: str = ""
    tool: str | None = None
    method: str | None = "tools/call"
    trace_id: str | None = None
    span_id: str | None = None
    parent_span_id: str | None = None
    session_id: str | None = None
    turn_id: str | None = None
    run_id: str | None = None
    model_call_id: str | None = None
    tool_call_id: str | None = None
    request_id: str | None = None  # 保留 A04 12 位 request_id，不改名不混用
    caller: str | None = None
    role: str | None = None
    ok: bool = True  # 调用链未抛异常（兼容线上旧语义）
    business_ok: bool = True
    duration_ms: float | None = None  # 总耗时
    queue_ms: float | None = None  # 排队耗时：现网未采集
    server_ms: float | None = None  # 服务端处理耗时：现网无独立字段（duration_ms 为中间件内墙钟）
    upstream_ms: float | None = None  # 上游耗时：现网未采集
    sql_ms: float | None = None  # SQL 执行耗时：现网未采集
    row_count: int | None = None
    response_bytes: int | None = None
    page_size: int | None = None
    offset: int | None = None
    page_no: int | None = None
    has_more: bool | None = None
    truncated: bool | None = None  # 传输/分页截断：旧审计未记，保持 None
    partial: bool | None = None  # 业务覆盖不完整：与截断分开，旧审计未记保持 None
    cache_hit: bool | None = None
    cache_key_hash: str | None = None
    error_code: str | None = None
    error_category: str = "none"
    exc: str | None = None
    retry_no: int = 0
    is_auto_retry: bool = False
    retry_of_span_id: str | None = None
    traffic_class: str = "unknown"
    traffic_class_source: str = "unknown"
    key_version: str | None = None
    param_summary: dict[str, Any] | None = None
    record_origin: str = "instrumented"

    def __post_init__(self) -> None:
        if self.error_category not in ERROR_CATEGORIES:
            raise ValueError("invalid error_category")
        if self.retry_no < 0:
            raise ValueError("retry_no must be >= 0")
        if self.record_origin == "instrumented" and not self.trace_id:
            raise ValueError("instrumented tech log requires trace_id")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def build(
        cls,
        *,
        trace: TraceContext | None,
        ts: str,
        server: str,
        tool: str | None,
        duration_ms: float | None,
        ok: bool = True,
        error_code: str | None = None,
        exc: str | None = None,
        hasher: Redactor | None = None,
        params: Mapping[str, Any] | None = None,
        traffic_class: str = "unknown",
        traffic_class_source: str = "unknown",
        **extra: Any,
    ) -> "TechnicalLog":
        if trace is None:
            raise ValueError("instrumented log requires TraceContext")
        biz_ok = compute_business_ok(ok, error_code, exc)
        summary = sanitize_params(params, hasher) if (hasher and params is not None) else None
        values = dict(
            ts=ts, server=server, tool=tool, trace_id=trace.trace_id, span_id=trace.span_id,
            parent_span_id=trace.parent_span_id, session_id=trace.session_id, turn_id=trace.turn_id,
            run_id=trace.run_id, model_call_id=trace.model_call_id, tool_call_id=trace.tool_call_id,
            request_id=extra.pop("request_id", None), caller=extra.pop("caller", None),
            role=extra.pop("role", None), ok=bool(ok), business_ok=biz_ok, duration_ms=duration_ms,
            error_code=str(error_code) if error_code else None,
            error_category=classify_error(error_code, exc, ok), exc=str(exc) if exc else None,
            traffic_class=traffic_class, traffic_class_source=traffic_class_source,
            key_version=hasher.key_version if hasher else None, param_summary=summary,
        )
        values.update(extra)
        return cls(**values)

    @classmethod
    def from_legacy_audit(cls, record: Mapping[str, Any], traffic_class: str = "unknown", traffic_class_source: str = "unknown") -> "TechnicalLog":
        tc = record.get("method") == "tools/call"
        ok = bool(record.get("ok"))
        err = record.get("error_code")
        tool = record.get("tool") if tc else None
        return cls(
            ts=str(record.get("ts") or ""), server=str(record.get("server") or ""),
            tool=tool, method=record.get("method"), trace_id=record.get("trace_id"),
            span_id=record.get("span_id"), parent_span_id=record.get("parent_span_id"),
            request_id=record.get("request_id"), caller=record.get("caller"), role=record.get("role"),
            ok=ok, business_ok=compute_business_ok(ok, err, record.get("exc")), duration_ms=record.get("duration_ms"),
            error_code=err, error_category=classify_error(err, record.get("exc"), ok),
            exc=record.get("exc"), traffic_class=traffic_class,
            traffic_class_source=traffic_class_source, record_origin="legacy_mcp_audit" if "request_id" in record or "duration_ms" in record else "raw_sql_sidecar",
        )


def _safe_json_obj(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.strip().startswith("{"):
        try:
            obj = json.loads(value)
            return obj if isinstance(obj, dict) else {}
        except (ValueError, TypeError):
            return {}
    return {}


def _month_bounds(y: int, m: int) -> tuple[str, str]:
    last = calendar.monthrange(y, m)[1]
    return f"{y:04d}-{m:02d}-01", f"{y:04d}-{m:02d}-{last:02d}"


def _extract_period(p: Mapping[str, Any]) -> tuple[str | None, str | None, str]:
    for a, b in (("period_from", "period_to"), ("date_from", "date_to"), ("start_date", "end_date")):
        s, e = p.get(a), p.get(b)
        if isinstance(s, str) and isinstance(e, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", s) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", e):
            try:
                ds, de = date.fromisoformat(s), date.fromisoformat(e)
                y, m = ds.year, ds.month
                mb0, mb1 = _month_bounds(y, m)
                if (s, e) == (mb0, mb1):
                    return s, e, "natural_month"
                # 同月非自然月区间与跨月区间均归为 custom_range（ds/de 已校验为合法日历日期）
                return s, e, "custom_range"
            except ValueError:
                pass
    per = p.get("period") or p.get("month")
    if isinstance(per, str):
        if re.fullmatch(r"\d{4}-\d{2}", per):
            y, m = int(per[:4]), int(per[5:7])
            s, e = _month_bounds(y, m)
            return s, e, "natural_month"
        if "rolling" in per.lower() or per in ("last_7d", "last_30d", "近7天", "近30天"):
            return None, None, "rolling_window"
    if p.get("days") or p.get("window_days"):
        return None, None, "rolling_window"
    return None, None, "none"


def _match_text_intent(text: str) -> str | None:
    for intent, rx in INTENT_RULES_TEXT:
        if rx.search(text):
            return intent
    return None


def build_business_log(
    *,
    server: str,
    tool: str,
    params: Mapping[str, Any] | None,
    trace: TraceContext | None,
    hasher: Redactor,
    registry_metrics: Mapping[str, Any] | set[str] | None = None,
    metric_inference_map: Mapping[str, str] | None = None,
    ts: str = "",
) -> dict[str, Any]:
    p = dict(params or {})
    # 合并 filters 内可识别组织/产品字段（仅取值用于 HMAC，不输出 filters 原文）。
    filt = _safe_json_obj(p.get("filters"))
    base_tool = tool.removeprefix("crm_").removeprefix("mes_") if tool else ""
    registry_ids = set(registry_metrics.keys()) if isinstance(registry_metrics, Mapping) else (set(registry_metrics) if registry_metrics else set())

    metric_id = p.get("metric_id") if base_tool == "ask_metric" else None
    if isinstance(metric_id, str) and metric_id and re.fullmatch(r"[A-Za-z0-9_]{1,64}", metric_id):
        metric_id_source = "explicit"
    else:
        metric_id = None
        inferred = (metric_inference_map or {}).get(base_tool)
        if inferred:
            metric_id = inferred
            metric_id_source = "inferred"
        else:
            metric_id_source = "unknown"

    intent = None
    intent_source = "unknown"
    if metric_id and metric_id in registry_ids:
        overlay = METRIC_INTENT_OVERLAY.get(metric_id, "other")
        intent = overlay
        intent_source = "registry_overlay"
    elif metric_id:
        intent = METRIC_INTENT_OVERLAY.get(metric_id)
        if intent:
            intent_source = "rule"
    if intent is None and base_tool in _TOOL_INTENT_RULES:
        intent = _TOOL_INTENT_RULES[base_tool]
        intent_source = "rule"
    if intent is None and base_tool in _DISCOVERY_TOOLS:
        intent = "other"
        intent_source = "rule"
    if intent is None and base_tool in ("ask_scene", "query_view", "describe_view"):
        target = str(p.get("scene") or p.get("view_name") or p.get("view") or "")
        hit = _match_text_intent(target)
        if hit:
            intent, intent_source = hit, "rule"
    if intent is None:
        intent, intent_source = "unknown", "unknown"
    if intent not in BUSINESS_INTENTS or intent_source not in INTENT_SOURCES:
        intent, intent_source = "unknown", "unknown"

    # 组织范围：未观察到参数时标 unknown，不假装全公司。
    dept = p.get("department") or p.get("departments") or filt.get("department") or filt.get("department_id")
    person = p.get("user_id") or p.get("person") or filt.get("user_id") or filt.get("owner_id")
    if dept and person:
        org_type = "mixed"
    elif dept:
        org_type = "department"
    elif person:
        org_type = "person"
    elif p.get("scope") == "all":
        org_type = "all"
    elif not p:
        org_type = "unknown"
    else:
        org_type = "unknown"
    org_material = {"department": dept or None, "person": person or None, "explicit_scope": p.get("scope") if p.get("scope") == "all" else None}
    org_hash = hasher.digest("org_scope", org_material) if any(org_material.values()) else None

    pid = p.get("product_id") or filt.get("product_id")
    icode = p.get("item_code") or p.get("product_code") or p.get("item_no")
    pname = p.get("product_name") or p.get("product")
    fuzzy_item = p.get("item_kw")
    item_exact = p.get("item_exact")
    if isinstance(item_exact, str):
        item_exact = True if item_exact.lower() in ("1", "true", "yes") else False if item_exact.lower() in ("0", "false", "no") else None
    elif item_exact is not None:
        item_exact = bool(item_exact)
    if pid:
        prod_type, prod_val = "standard_product", pid
    elif icode:
        prod_type, prod_val = "item_code", icode
    elif pname:
        prod_type, prod_val = "product_name", pname
    elif fuzzy_item:
        prod_type, prod_val = "unknown", fuzzy_item
    else:
        prod_type, prod_val = "none", None
    prod_hash = hasher.digest("product", prod_val) if prod_val is not None else None

    p_start, p_end, p_type = _extract_period(p)
    summary = sanitize_params(p, hasher)
    return {
        "schema_version": "biz.v1",
        "ts": ts,
        "server": server,
        "tool": tool,
        "trace_id": trace.trace_id if trace else None,
        "span_id": trace.span_id if trace else None,
        "metric_id": metric_id,
        "metric_id_source": metric_id_source,
        "period_start": p_start,
        "period_end": p_end,
        "period_type": p_type,
        "org_scope_type": org_type,
        "org_filter_hmac": org_hash,
        "product_identity_type": prod_type,
        "product_hmac": prod_hash,
        "item_exact": item_exact,
        "business_intent": intent,
        "intent_source": intent_source,
        "key_version": hasher.key_version,
        "param_summary": summary,
    }


@dataclass(frozen=True)
class UsageEvent:
    schema_version: str = "usage.v1"
    event_type: str = ""
    ts: str = ""
    session_id: str = ""
    turn_id: str | None = None
    message_id: str | None = None
    actor_hmac: str | None = None
    subtype: str = ""
    rule_version: str = "usage-rules-20261227-v1"
    heuristic: bool = True
    interval_ms: int | None = None
    evidence: dict[str, Any] = field(default_factory=dict)
    target_message_id: str | None = None
    target_run_id: str | None = None
    target_trace_id: str | None = None
    new_trace_id: str | None = None
    vote: str | None = None

    def __post_init__(self) -> None:
        if self.event_type not in ("followup", "correction", "regenerate", "explicit_feedback"):
            raise ValueError("invalid usage event_type")
        if self.vote is not None and self.vote not in ("up", "down"):
            raise ValueError("invalid feedback vote")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


EXECUTE_PLAN_TEXT = "确认并执行上一条已完成的计划。请按已确认的范围执行。"
CORRECTION_NEGATIVE_RE = re.compile(
    r"(?:(?<!是)不是|(?<![对是])不对|错了|算错|有误|搞错|弄错|理解错|口径.{0,4}(?:不对|有误|错)|应该是|应为)"
)
TASK_MODIFICATION_RE = re.compile(r"(状态改成|提报人换成|第二步改成)")
FOLLOWUP_REFERENCE_RE = re.compile(
    r"(刚才|上面|上述|前面|继续|再查|再算|换成|对比|和.{1,20}比|比一比|按部门看|按客户看|按产品看|同比|环比|那.*呢|同样)"
)


def detect_correction(text: str, *, has_previous_turn: bool) -> tuple[bool, str]:
    """规则启发式：返回是否命中与规则分支；排除“是不是”、任务状态修改与首轮独立指令。"""
    if not has_previous_turn:
        return False, "no_previous_turn"
    if TASK_MODIFICATION_RE.search(text):
        return False, "excluded_task_modification"
    if CORRECTION_NEGATIVE_RE.search(text):
        return True, "explicit_negation_or_correction_rule"
    return False, "no_pattern"


def make_regenerate_event(
    *, session_id: str, old_message_id: str | None, old_run_id: str | None,
    old_trace_id: str | None, new_trace_id: str, ts: str, actor_hmac: str | None = None,
) -> UsageEvent:
    return UsageEvent(
        event_type="regenerate", ts=ts, session_id=session_id, message_id=old_message_id,
        target_message_id=old_message_id, target_run_id=old_run_id, target_trace_id=old_trace_id,
        new_trace_id=new_trace_id, subtype="regenerate_api", heuristic=False, actor_hmac=actor_hmac,
    )


def make_feedback_event(
    *, enabled: bool, session_id: str, message_id: str, vote: str, ts: str,
    trace_id: str | None = None, actor_hmac: str | None = None,
) -> UsageEvent | None:
    """显式点赞/点踩事件开关：默认关闭时不伪造已上线事件；开启时仅写结构化 vote，不写 note 原文。"""
    if not enabled:
        return None
    return UsageEvent(
        event_type="explicit_feedback", ts=ts, session_id=session_id, message_id=message_id,
        target_message_id=message_id, target_trace_id=trace_id, vote=vote,
        subtype="answer_rating", heuristic=False, actor_hmac=actor_hmac,
    )
