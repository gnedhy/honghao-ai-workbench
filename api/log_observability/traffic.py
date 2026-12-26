"""LOG06 流量分类：明确证据优先，unknown 绝不强算真人。"""
from __future__ import annotations

from dataclasses import dataclass, asdict
from datetime import datetime, timezone
from typing import Any, Iterable

from .trace import TRAFFIC_CLASSES, TRAFFIC_SOURCES

KNOWN_TEST_CALLERS = frozenset({"ka-controlled-test", "mcp_selftest", "qcommon", "r4_bench", "w12_bench"})
KNOWN_AUTOMATION_CALLERS = frozenset({"laiyang-feedback-push"})


@dataclass(frozen=True)
class TrafficDecision:
    traffic_class: str
    traffic_class_source: str
    rule: str
    is_retry: bool = False

    def __post_init__(self) -> None:
        if self.traffic_class not in TRAFFIC_CLASSES:
            raise ValueError("invalid traffic_class")
        if self.traffic_class_source not in TRAFFIC_SOURCES:
            raise ValueError("invalid traffic_class_source")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _epoch(value: Any) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, datetime):
        dt = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()


def classify_traffic(
    record: dict[str, Any],
    *,
    probe_windows: Iterable[tuple[Any, Any]] = (),
    explicit_test_callers: Iterable[str] = (),
    probe_buffer_seconds: float = 10.0,
    workbench_linked: bool = False,
    verified_human_identity: bool = False,
) -> TrafficDecision:
    """流量分类优先级（从高到低）：

    1. 显式测试强制标记 / 已知测试 caller 身份（source=token_identity，自报 human 不可洗白）；
    2. 已知自动化/工作流 caller 身份（source=token_identity，自报 human/test 不可覆盖）；
    3. 服务端已验证的真人身份（verified_human_identity，只能由服务端验证 token 后传入，默认 False；
       注意共享 admin token 默认 False，绝不直接当已认证真人）；
    4. 自报 traffic class / 重试头（仅采纳 explicit_header；来自请求头的 source 恒为 explicit_header）；
    5. 启发式：retry_no 字段 > 探针窗口 ±buffer > 工作台区间重叠 human 上界（source=heuristic）；
    6. unknown（绝不强算真人）。
    """
    is_retry = bool(record.get("is_retry") or record.get("retry_no", 0)) or bool(record.get("x_retry_header"))
    caller = str(record.get("caller") or "")
    test_callers = set(KNOWN_TEST_CALLERS) | set(explicit_test_callers)
    if caller in test_callers:
        return TrafficDecision("test_script", "token_identity", "explicit_test_caller", is_retry)
    if caller in KNOWN_AUTOMATION_CALLERS:
        return TrafficDecision("auto_followup", "token_identity", "workflow_automation_token", is_retry)
    if verified_human_identity is True:
        return TrafficDecision("human", "token_identity", "verified_human_identity", is_retry)

    header_tc = (
        record.get("x_traffic_class")
        or record.get("X-Traffic-Class")
        or record.get("traffic_class_header")
        or (record.get("traffic_class") if record.get("traffic_class_source") == "explicit_header" else None)
    )
    if record.get("x_retry_header") and header_tc not in TRAFFIC_CLASSES - {"unknown"}:
        return TrafficDecision("retry", "explicit_header", "explicit_retry_header", True)
    if header_tc in TRAFFIC_CLASSES:
        return TrafficDecision(str(header_tc), "explicit_header", "x_traffic_class", is_retry)

    if record.get("retry_no", 0):
        return TrafficDecision("retry", "heuristic", "retry_attempt_field", True)

    try:
        ts = _epoch(record["ts"])
    except (KeyError, TypeError, ValueError):
        ts = None
    if ts is not None:
        for start, end in probe_windows:
            if _epoch(start) - probe_buffer_seconds <= ts <= _epoch(end) + probe_buffer_seconds:
                return TrafficDecision("test_script", "heuristic", "probe_sidecar_window_pm_buffer", is_retry)

    if workbench_linked:
        return TrafficDecision("human", "heuristic", "workbench_bq_interval_upper_bound", is_retry)
    return TrafficDecision("unknown", "unknown", "insufficient_evidence", is_retry)
