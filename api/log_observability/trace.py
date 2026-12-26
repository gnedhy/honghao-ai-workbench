"""LOG02 W3C traceparent + 会话/轮次/工具上下文透传，contextvars 隔离。"""
from __future__ import annotations

import contextlib
import contextvars
import functools
import inspect
import re
import uuid
from dataclasses import dataclass, replace
from typing import Any, Callable, Iterator, Mapping

TRACEPARENT_VERSION = "00"
TRACE_ID_RE = re.compile(r"^[0-9a-f]{32}$")
SPAN_ID_RE = re.compile(r"^[0-9a-f]{16}$")
FLAGS_RE = re.compile(r"^[0-9a-f]{2}$")
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
MODEL_ROUND_RE = re.compile(r"^[1-9][0-9]{0,5}$")  # 仅 ASCII 数字 1~6 位（1..999999）
MAX_MODEL_ROUND = 999999
TRAFFIC_CLASSES = frozenset({"human", "auto_followup", "test_script", "retry", "unknown"})
TRAFFIC_SOURCES = frozenset({"explicit_header", "token_identity", "client_ua", "heuristic", "unknown"})

CUSTOM_HEADER_FIELDS = {
    "x-session-id": "session_id",
    "x-turn-id": "turn_id",
    "x-run-id": "run_id",
    "x-message-id": "message_id",
    "x-model-call-id": "model_call_id",
    "x-tool-call-id": "tool_call_id",
}

CURRENT_TRACE: contextvars.ContextVar["TraceContext | None"] = contextvars.ContextVar(
    "log_observability_current_trace", default=None
)


def _valid_trace_id(value: str | None) -> bool:
    return bool(value and TRACE_ID_RE.fullmatch(value) and value != "0" * 32)


def _valid_span_id(value: str | None) -> bool:
    return bool(value and SPAN_ID_RE.fullmatch(value) and value != "0" * 16)


def _new_span_id() -> str:
    return uuid.uuid4().hex[:16]


@dataclass(frozen=True)
class TraceContext:
    trace_id: str
    span_id: str
    parent_span_id: str | None = None
    trace_flags: str = "01"
    session_id: str | None = None
    turn_id: str | None = None
    message_id: str | None = None
    run_id: str | None = None
    model_call_id: str | None = None
    model_round: int | None = None
    tool_call_id: str | None = None
    span_kind: str | None = None
    traffic_class: str | None = None
    traffic_class_source: str | None = None
    trace_source: str = "generated"  # header | generated（不入 header）
    trace_header_anomaly: str | None = None  # 如 duplicate_traceparent_rejected；不透传外发头

    def __post_init__(self) -> None:
        if not _valid_trace_id(self.trace_id):
            raise ValueError("invalid trace_id")
        if not _valid_span_id(self.span_id):
            raise ValueError("invalid span_id")
        if self.parent_span_id is not None and not _valid_span_id(self.parent_span_id):
            raise ValueError("invalid parent_span_id")
        if not FLAGS_RE.fullmatch(self.trace_flags):
            raise ValueError("invalid trace_flags")
        for fname in ("session_id", "turn_id", "message_id", "run_id", "model_call_id", "tool_call_id"):
            fval = getattr(self, fname)
            if fval is not None and (not isinstance(fval, str) or not SAFE_ID_RE.fullmatch(fval)):
                raise ValueError(f"invalid {fname}: must match SAFE_ID_RE (no CR/LF/control chars)")
        if self.trace_header_anomaly is not None and not SAFE_ID_RE.fullmatch(self.trace_header_anomaly):
            raise ValueError("invalid trace_header_anomaly")
        if self.model_round is not None and (
            isinstance(self.model_round, bool) or not isinstance(self.model_round, int)
            or self.model_round < 1 or self.model_round > MAX_MODEL_ROUND
        ):
            raise ValueError("model_round must be an integer between 1 and 999999")
        if self.traffic_class is not None and self.traffic_class not in TRAFFIC_CLASSES:
            raise ValueError("invalid traffic_class")
        if self.traffic_class_source is not None and self.traffic_class_source not in TRAFFIC_SOURCES:
            raise ValueError("invalid traffic_class_source")

    @classmethod
    def new_root(cls, **kwargs: Any) -> "TraceContext":
        return cls(trace_id=uuid.uuid4().hex, span_id=_new_span_id(), **kwargs)

    def child(self, **changes: Any) -> "TraceContext":
        base: dict[str, Any] = {
            "trace_id": self.trace_id,
            "span_id": _new_span_id(),
            "parent_span_id": self.span_id,
            "trace_flags": self.trace_flags,
            "session_id": self.session_id,
            "turn_id": self.turn_id,
            "message_id": self.message_id,
            "run_id": self.run_id,
            "model_call_id": self.model_call_id,
            "model_round": self.model_round,
            "tool_call_id": self.tool_call_id,
            "span_kind": self.span_kind,
            "traffic_class": self.traffic_class,
            "traffic_class_source": self.traffic_class_source,
            "trace_source": self.trace_source,
            "trace_header_anomaly": self.trace_header_anomaly,
        }
        base.update(changes)
        return TraceContext(**base)

    def model_call(self, model_call_id: str, model_round: int) -> "TraceContext":
        return self.child(model_call_id=model_call_id, model_round=model_round, tool_call_id=None)

    def tool_call(self, tool_call_id: str) -> "TraceContext":
        return self.child(tool_call_id=tool_call_id)

    @property
    def traceparent(self) -> str:
        return f"{TRACEPARENT_VERSION}-{self.trace_id}-{self.span_id}-{self.trace_flags}"


@contextlib.contextmanager
def use_trace(ctx: TraceContext | None) -> Iterator[TraceContext | None]:
    token = CURRENT_TRACE.set(ctx)
    try:
        yield ctx
    finally:
        CURRENT_TRACE.reset(token)


def current_trace() -> TraceContext | None:
    return CURRENT_TRACE.get()


def _clean_id(value: Any) -> str | None:
    if isinstance(value, str) and SAFE_ID_RE.fullmatch(value):
        return value
    return None


def extract_trace(
    headers: Mapping[str, Any] | None,
    *,
    base: TraceContext | None = None,
) -> TraceContext:
    """从 HTTP headers 提取 W3C traceparent；服务端生成自己的 span_id，父指针指向客户端 span_id。

    自带异常兜底：任何畸形头值（CRLF、Unicode 数字、超长数字串等）均回退安全字段或新建 root，
    绝不向调用方抛未捕获 ValueError。
    """
    try:
        normalized = {}
        for k, v in (headers or {}).items():
            vs = str(v)
            if any(ch in vs for ch in ("\r", "\n", "\x00")):
                continue  # 含换行/NUL 的畸形头值直接丢弃，不做 strip 后洗白
            normalized[str(k).lower()] = vs.strip()
    except Exception:
        normalized = {}
    anomaly = None
    # 重复 traceparent 处理策略：拒绝采用客户端任一 traceparent，新建 root trace 并标记异常（不静默取首/末值）。
    if isinstance(headers, Mapping) and "traceparent_duplicate_rejected" in headers:
        anomaly = "duplicate_traceparent_rejected"
    tp = normalized.get("traceparent", "")
    trace_id = None
    parent_span = None
    flags = "01"
    source = "generated"
    if len(tp) <= 128:  # 合法 traceparent 仅 55 字符，超长直接丢弃防滥用
        parts = tp.split("-")
        if len(parts) == 4:
            ver, tid, sid, flg = parts
            if ver != "ff" and re.fullmatch(r"[0-9a-f]{2}", ver) and _valid_trace_id(tid) and _valid_span_id(sid) and FLAGS_RE.fullmatch(flg):
                trace_id, parent_span, flags, source = tid, sid, flg, "header"
    trace_id = trace_id or (base.trace_id if base is not None else uuid.uuid4().hex)

    inherited: dict[str, Any] = {
        "session_id": base.session_id if base else None,
        "turn_id": base.turn_id if base else None,
        "message_id": base.message_id if base else None,
        "run_id": base.run_id if base else None,
        "model_call_id": base.model_call_id if base else None,
        "model_round": base.model_round if base else None,
        "tool_call_id": base.tool_call_id if base else None,
        "traffic_class": base.traffic_class if base else None,
        "traffic_class_source": base.traffic_class_source if base else None,
    }
    for h, field in CUSTOM_HEADER_FIELDS.items():
        val = _clean_id(normalized.get(h))
        if val is not None:
            inherited[field] = val
    tc = normalized.get("x-traffic-class")
    if tc in TRAFFIC_CLASSES:
        # 请求头自报来源强制 explicit_header；绝不接受客户端 X-Traffic-Class-Source 伪造 token_identity
        inherited["traffic_class"] = tc
        inherited["traffic_class_source"] = "explicit_header"
    mr = normalized.get("x-model-round", "")
    if len(mr) <= 6 and MODEL_ROUND_RE.fullmatch(mr):
        val = int(mr)
        if 1 <= val <= MAX_MODEL_ROUND:
            inherited["model_round"] = val
    return TraceContext(
        trace_id=trace_id, span_id=_new_span_id(), parent_span_id=parent_span,
        trace_flags=flags, trace_source=source, trace_header_anomaly=anomaly, **inherited,
    )


def inject_trace_headers(
    headers: Mapping[str, str] | None = None,
    ctx: TraceContext | None = None,
) -> dict[str, str]:
    """在保留 Authorization 等原有头的前提下注入 traceparent 与受控关联头（不重复大小写键）。"""
    ctx = ctx or current_trace()
    out = {str(k): str(v) for k, v in (headers or {}).items()}
    if ctx is None:
        return out
    managed = {"traceparent", "x-trace-id", "x-traffic-class", "x-traffic-class-source", "x-model-round", *CUSTOM_HEADER_FIELDS}
    out = {k: v for k, v in out.items() if k.lower() not in managed}
    out["traceparent"] = ctx.traceparent
    out["x-trace-id"] = ctx.trace_id
    for h, field in CUSTOM_HEADER_FIELDS.items():
        val = getattr(ctx, field)
        if val is not None:
            out[h] = str(val)
    if ctx.model_round is not None:
        out["x-model-round"] = str(ctx.model_round)
    if ctx.traffic_class is not None:
        out["x-traffic-class"] = ctx.traffic_class
    if ctx.traffic_class_source is not None:
        out["x-traffic-class-source"] = ctx.traffic_class_source
    return out


def run_with_context(ctx: TraceContext | None, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    """跨线程显式传递上下文（ThreadPoolExecutor/新建 Thread 默认不继承 contextvars）。"""
    with use_trace(ctx):
        return fn(*args, **kwargs)


def traced(**fields: Any) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """装饰器：同步/异步函数均在子 span 中执行，退出后恢复原上下文。"""
    def decorate(fn: Callable[..., Any]) -> Callable[..., Any]:
        if inspect.iscoroutinefunction(fn):
            @functools.wraps(fn)
            async def async_wrap(*args: Any, **kwargs: Any) -> Any:
                parent = current_trace()
                ctx = parent.child(**fields) if parent else TraceContext.new_root(**fields)
                with use_trace(ctx):
                    return await fn(*args, **kwargs)
            return async_wrap

        @functools.wraps(fn)
        def sync_wrap(*args: Any, **kwargs: Any) -> Any:
            parent = current_trace()
            ctx = parent.child(**fields) if parent else TraceContext.new_root(**fields)
            with use_trace(ctx):
                return fn(*args, **kwargs)
        return sync_wrap
    return decorate


class TraceASGIMiddleware:
    """ASGI HTTP 中间件：提取或生成 trace_id，响应回写 traceparent 与 x-trace-id。"""

    def __init__(self, app: Any, on_error: Callable[[TraceContext, BaseException], None] | None = None) -> None:
        self.app = app
        self.on_error = on_error

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        token = None
        ctx = TraceContext.new_root()
        try:
            # 请求头解析与 extract_trace 全部置于 try 保护内；畸形 scope/头不得绕过错误回调与上下文复位
            headers: dict[str, str] = {}
            tp_count = 0
            raw_headers = scope.get("headers", []) or []
            for pair in raw_headers:
                if not isinstance(pair, (tuple, list)) or len(pair) != 2:
                    continue
                k, v = pair
                ks = k.decode("latin-1").lower() if isinstance(k, (bytes, bytearray)) else str(k).lower()
                vs = v.decode("latin-1") if isinstance(v, (bytes, bytearray)) else str(v)
                if ks == "traceparent":
                    tp_count += 1
                if ks not in headers:
                    headers[ks] = vs  # 非 traceparent 重复头保守取首值；重复 traceparent 单独整体拒绝
            if tp_count > 1:
                headers.pop("traceparent", None)
                headers["traceparent_duplicate_rejected"] = "1"
            try:
                ctx = extract_trace(headers)
            except Exception:
                ctx = TraceContext.new_root(trace_header_anomaly="header_parse_fallback_root")
            token = CURRENT_TRACE.set(ctx)

            async def send_wrapper(message: dict[str, Any]) -> None:
                if message.get("type") == "http.response.start":
                    raw = list(message.get("headers", []))
                    raw = [(k, v) for k, v in raw if k.lower() not in (b"traceparent", b"x-trace-id")]
                    raw.append((b"traceparent", ctx.traceparent.encode("ascii")))
                    raw.append((b"x-trace-id", ctx.trace_id.encode("ascii")))
                    message = {**message, "headers": raw}
                await send(message)

            await self.app(scope, receive, send_wrapper)
        except BaseException as exc:
            if self.on_error is not None:
                try:
                    self.on_error(ctx, exc)
                except Exception:
                    pass  # 回调自身异常不替换正在传播的业务/取消异常
            raise
        finally:
            if token is not None:
                CURRENT_TRACE.reset(token)
