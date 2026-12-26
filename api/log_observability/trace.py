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

    def __post_init__(self) -> None:
        if not _valid_trace_id(self.trace_id):
            raise ValueError("invalid trace_id")
        if not _valid_span_id(self.span_id):
            raise ValueError("invalid span_id")
        if self.parent_span_id is not None and not _valid_span_id(self.parent_span_id):
            raise ValueError("invalid parent_span_id")
        if not FLAGS_RE.fullmatch(self.trace_flags):
            raise ValueError("invalid trace_flags")
        if self.model_round is not None and self.model_round < 1:
            raise ValueError("model_round must be >= 1")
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
    """从 HTTP headers 提取 W3C traceparent；服务端生成自己的 span_id，父指针指向客户端 span_id。"""
    normalized = {str(k).lower(): str(v).strip() for k, v in (headers or {}).items()}
    tp = normalized.get("traceparent", "")
    trace_id = None
    parent_span = None
    flags = "01"
    source = "generated"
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
    tcs = normalized.get("x-traffic-class-source")
    if tc in TRAFFIC_CLASSES:
        inherited["traffic_class"] = tc
        inherited["traffic_class_source"] = tcs if tcs in TRAFFIC_SOURCES else "explicit_header"
    mr = normalized.get("x-model-round")
    if mr and mr.isdigit() and int(mr) >= 1:
        inherited["model_round"] = int(mr)
    return TraceContext(
        trace_id=trace_id, span_id=_new_span_id(), parent_span_id=parent_span,
        trace_flags=flags, trace_source=source, **inherited,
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
        headers = {
            k.decode("latin-1").lower(): v.decode("latin-1")
            for k, v in scope.get("headers", [])
        }
        ctx = extract_trace(headers)
        token = CURRENT_TRACE.set(ctx)

        async def send_wrapper(message: dict[str, Any]) -> None:
            if message.get("type") == "http.response.start":
                raw = list(message.get("headers", []))
                raw = [(k, v) for k, v in raw if k.lower() not in (b"traceparent", b"x-trace-id")]
                raw.append((b"traceparent", ctx.traceparent.encode("ascii")))
                raw.append((b"x-trace-id", ctx.trace_id.encode("ascii")))
                message = {**message, "headers": raw}
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except BaseException as exc:
            if self.on_error is not None:
                self.on_error(ctx, exc)
            raise
        finally:
            CURRENT_TRACE.reset(token)
