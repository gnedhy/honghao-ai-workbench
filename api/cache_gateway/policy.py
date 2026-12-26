"""CACHE01～CACHE06 分层 TTL/黑名单/响应可缓存性判定策略。

默认全部 enabled=False（上线需显式灰度开关）。响应不可缓存对象一律不写入缓存：
- 异常、isError=true、HTTP 非 200、ok=False、error 非空、error_code 非空（含 FORBIDDEN/INVALID_PARAMETER）；
- partial=true、coverage.status=partial、unverified（覆盖保护未核实）或默认截断 truncated=true；
- 时间敏感且未绑定快照的「当前最新」状态工具、会话状态依赖工具。
缓存值保存完整权威响应信封（含 outlier_guard / notes / coverage / guard 等顶层字段），绝不只存 data。
"""
from __future__ import annotations

import copy
import json
from dataclasses import dataclass, field
from typing import Any, Mapping

from .keys import normalize_scope_mode


@dataclass(frozen=True)
class LayerPolicy:
    code: str
    enabled: bool = False
    ttl_seconds: float = 0.0
    ttl_hard_cap_seconds: float = 0.0
    cross_subject_default: bool = False
    scope_mode: str = "principal"  # turn | principal | public_shared（兼容别名 subject | role_domain）
    cache_truncated: bool = False
    require_snapshot_bound: bool = True

    def effective_ttl(self) -> float:
        return max(0.0, min(float(self.ttl_seconds), float(self.ttl_hard_cap_seconds)))

    def normalized_scope_mode(self) -> str:
        return normalize_scope_mode(self.scope_mode)


_DEFAULT_POLICIES: dict[str, LayerPolicy] = {
    # CACHE01 tools/list：public_shared 仅限白名单目录类；键保留角色+allowed_tools+row_scope+field_policy_hash 等。
    "CACHE01": LayerPolicy("CACHE01", False, 300.0, 900.0, True, "public_shared"),
    # CACHE02 read_topic：键含 topic_file_sha，public_shared 白名单内按角色域隔离。
    "CACHE02": LayerPolicy("CACHE02", False, 3600.0, 86400.0, True, "public_shared"),
    # CACHE03 单轮相同请求去重：turn_id 必填并进 key_material，跨轮绝不共享。
    "CACHE03": LayerPolicy("CACHE03", False, 30.0, 60.0, False, "turn"),
    # CACHE04 产品身份映射：principal 含 principal_id，允许同主体跨轮短 TTL 复用。
    "CACHE04": LayerPolicy("CACHE04", False, 600.0, 1800.0, False, "principal"),
    # CACHE05 部门/组织映射：principal 主体隔离 + 组织同步 generation。
    "CACHE05": LayerPolicy("CACHE05", False, 600.0, 1800.0, False, "principal"),
    # CACHE06 高频指标结果：默认关闭 enabled=False；硬顶 300s 且强制非空 dataset generation 绑定。
    "CACHE06": LayerPolicy("CACHE06", False, 60.0, 300.0, False, "principal"),
}


def layer_policy(code: str) -> LayerPolicy:
    return _DEFAULT_POLICIES[code]


@dataclass(frozen=True)
class CacheConfig:
    enabled: bool = False
    gray_tools: frozenset[str] = frozenset()
    enforce_gray_allowlist: bool = True
    capacity: int = 4096
    policies: dict[str, LayerPolicy] = field(default_factory=lambda: dict(_DEFAULT_POLICIES))

    def layer_enabled(self, layer: str, tool_name: str) -> bool:
        if not self.enabled:
            return False
        lp = self.policies[layer]
        if not lp.enabled or lp.effective_ttl() <= 0:
            return False
        if self.enforce_gray_allowlist and tool_name not in self.gray_tools:
            return False
        return True


# 时间敏感「当前最新」未绑快照、会话交互上下文强依赖的工具：结果缓存黑名单（CACHE03 当轮内去重也默认排除）。
NO_CACHE_TOOLS = frozenset({
    "crm_get_sync_status",
    "mes_get_sync_status",
    # 原始会话/运行时状态类（如后续开放）一律不进结果缓存
})

# 明确拒绝/错误的错误码（即使上游 ok 字段为 True，error 非空也不缓存）
DENY_ERROR_CODES = frozenset({
    "FORBIDDEN", "INVALID_PARAMETER", "UNAUTHORIZED", "AUTH_REQUIRED",
    "FILTER_NOT_ALLOWED", "METRIC_NOT_ENABLED", "METRIC_NOT_AVAILABLE",
    "PERMISSION_DENIED", "ACCESS_DENIED", "TOOL_FORBIDDEN",
})


@dataclass(frozen=True)
class ResponseFacts:
    parsed_ok: bool
    is_error: bool
    http_status: int
    exc: str | None
    envelope_ok: bool | None
    error_code: str | None
    partial: bool
    coverage_status: str | None
    unverified: bool
    truncated: bool
    payload: Any  # 解析后的完整 JSON 对象（若为 JSON），保留全部权威字段


@dataclass(frozen=True)
class CacheabilityDecision:
    cacheable: bool
    reason: str


def _extract_json_text(response: Any) -> tuple[Any, bool | None, str | None]:
    """兼容 MCP CallToolResult（isError/content[].text）、JSON 字符串或 dict。"""
    is_error_flag: bool | None = None
    exc_name: str | None = None
    obj = response
    if obj is not None and hasattr(obj, "isError"):
        is_error_flag = bool(getattr(obj, "isError"))
        content = getattr(obj, "content", None) or []
        texts = [getattr(c, "text", "") for c in content if getattr(c, "type", "text") == "text"]
        obj = "\n".join(t for t in texts if t)
    if isinstance(obj, (str, bytes)):
        s = obj.decode("utf-8", "replace") if isinstance(obj, bytes) else obj
        try:
            return json.loads(s), is_error_flag, exc_name
        except json.JSONDecodeError:
            return s, is_error_flag, exc_name
    return obj, is_error_flag, exc_name


def inspect_response(
    response: Any,
    *,
    http_status: int = 200,
    is_error: bool = False,
    exc: BaseException | str | None = None,
) -> ResponseFacts:
    payload, mcp_is_err, _ = _extract_json_text(response)
    is_err = bool(is_error or mcp_is_err)
    exc_s = None if exc is None else (str(exc) or type(exc).__name__)
    env_ok: bool | None = None
    err_code: str | None = None
    partial = False
    cov_status: str | None = None
    unverified = False
    truncated = False

    if isinstance(payload, Mapping):
        # 有限层级递归检查顶层、data、untrusted_business_data、untrusted_business_data.data（不无限递归防 DoS）
        queue: list[tuple[Any, int]] = [(payload, 0)]
        seen_ids: set[int] = set()
        while queue:
            node, depth = queue.pop(0)
            if not isinstance(node, Mapping) or id(node) in seen_ids:
                continue
            seen_ids.add(id(node))

            if node.get("ok") is False:
                env_ok = False
            if "ok" in node and isinstance(node.get("ok"), bool) and depth == 0:
                env_ok = bool(node["ok"])
            err = node.get("error")
            if isinstance(err, Mapping):
                if err.get("code"):
                    err_code = str(err["code"])
                elif err:
                    err_code = "ENVELOPE_ERROR"
            elif err:
                err_code = "ENVELOPE_ERROR"
            if node.get("error_code"):
                err_code = str(node["error_code"])
            if depth == 0 or (isinstance(payload.get("untrusted_business_data"), Mapping) and node is payload["untrusted_business_data"]):
                if err_code is None and node.get("code") in DENY_ERROR_CODES:
                    err_code = str(node.get("code"))

            cov = node.get("coverage")
            if isinstance(cov, Mapping) and cov.get("status") is not None:
                st = str(cov["status"]).lower()
                cov_status = st
                if st == "partial":
                    partial = True
                if st == "unverified":
                    unverified = True

            # partial / truncated / unverified 采用真值判断，拦截 partial=1、partial="true" 等非布尔形态
            if node.get("partial") or node.get("is_partial"):
                partial = True
            if node.get("truncated"):
                truncated = True
            if node.get("unverified"):
                unverified = True
            st_node = node.get("status")
            if isinstance(st_node, str):
                st_low = st_node.lower()
                if st_low == "partial":
                    partial = True
                if st_low == "unverified":
                    unverified = True
            for cons_key in ("consistency", "guard"):
                cons = node.get(cons_key)
                if isinstance(cons, Mapping) and str(cons.get("status", "")).lower() in ("unverified", "conflict"):
                    unverified = True

            if depth < 2:
                for child_key in ("data", "untrusted_business_data"):
                    child = node.get(child_key)
                    if isinstance(child, Mapping):
                        queue.append((child, depth + 1))

    return ResponseFacts(
        parsed_ok=True,
        is_error=is_err,
        http_status=http_status,
        exc=exc_s,
        envelope_ok=env_ok,
        error_code=err_code,
        partial=partial,
        coverage_status=cov_status,
        unverified=unverified,
        truncated=truncated,
        payload=payload,
    )


def check_cacheability(
    layer: str,
    tool_name: str,
    response: Any = None,
    *,
    http_status: int = 200,
    is_error: bool = False,
    exc: BaseException | str | None = None,
    policy: LayerPolicy | None = None,
    snapshot_bound: bool = True,
) -> CacheabilityDecision:
    lp = policy or layer_policy(layer)
    facts = inspect_response(response, http_status=http_status, is_error=is_error, exc=exc)
    if facts.exc is not None:
        return CacheabilityDecision(False, "exception")
    if facts.http_status != 200:
        return CacheabilityDecision(False, "http_non_200")
    if facts.is_error:
        return CacheabilityDecision(False, "mcp_isError")
    if facts.envelope_ok is False:
        return CacheabilityDecision(False, "envelope_ok_false")
    if facts.error_code:
        return CacheabilityDecision(False, f"error_code:{facts.error_code}")
    if not isinstance(facts.payload, (dict, list)):
        return CacheabilityDecision(False, "non_json_response")
    if facts.partial:
        return CacheabilityDecision(False, "partial")
    if facts.unverified:
        return CacheabilityDecision(False, "unverified")
    if facts.truncated and not lp.cache_truncated:
        return CacheabilityDecision(False, "truncated")
    if tool_name in NO_CACHE_TOOLS:
        return CacheabilityDecision(False, "time_sensitive_or_session_tool_blacklist")
    if not snapshot_bound and (layer == "CACHE06" or lp.require_snapshot_bound):
        return CacheabilityDecision(
            False, "cache06_requires_snapshot_binding" if layer == "CACHE06" else "snapshot_binding_required"
        )
    return CacheabilityDecision(True, "ok")


def clone_cached_value(value: Any) -> Any:
    """返回深拷贝，保证调用方对 outlier_guard/notes/data 的本地修改不污染缓存对象。"""
    return copy.deepcopy(value)


def should_continue_pagination(
    seen_cursors: set[Any],
    next_cursor: Any,
    new_rows_count: int,
) -> tuple[bool, str]:
    """自动分页终止判定：游标为 None/空新增/重复游标（上游游标回环）时终止，防死循环。

    不同 cursor/page 参数本身对应不同缓存键，绝不互相判重；只有自动翻页链里出现重复游标
    或零新增行时才终止翻页。
    """
    if next_cursor is None or next_cursor == "":
        return False, "cursor_exhausted"
    if next_cursor in seen_cursors:
        return False, "repeat_cursor"
    if new_rows_count <= 0:
        return False, "empty_new_rows"
    return True, "continue"
