import asyncio
from concurrent.futures import ThreadPoolExecutor
import threading
import time

import pytest

from api.log_observability.trace import (
    TraceContext, TraceASGIMiddleware, current_trace, use_trace,
    extract_trace, inject_trace_headers, run_with_context, traced,
)
from api.log_observability.schemas import TechnicalLog


def test_two_model_three_logical_tools_concurrent_and_retry_trace_integrity():
    asyncio.run(_run_concurrent_trace_scenario())


async def _run_concurrent_trace_scenario():
    records = []
    model_spans = []
    lock = threading.Lock()
    root = TraceContext.new_root(session_id="sess-A", turn_id="turn-1", message_id="msg-1", run_id="run-1")

    async def simulate_turn(root_ctx, tag):
        with use_trace(root_ctx):
            m1 = root_ctx.model_call(f"{tag}-mc-1", 1)
            with use_trace(m1):
                model_spans.append({"trace_id": m1.trace_id, "span_id": m1.span_id, "parent_span_id": m1.parent_span_id, "model_call_id": m1.model_call_id, "model_round": m1.model_round})

                async def tool_a():
                    base = m1.tool_call(f"{tag}-tc-A")
                    try:
                        with use_trace(base):
                            await asyncio.sleep(0.01)
                            raise TimeoutError("simulated upstream timeout")
                    except TimeoutError as exc:
                        rec = TechnicalLog.build(trace=base, ts="2026-12-27T00:00:01+00:00", server="crm", tool="crm_query_view", duration_ms=10.0, ok=False, exc="TimeoutError", request_id="legacy-a04-001")
                        with lock:
                            records.append(rec)
                    retry_ctx = m1.tool_call(f"{tag}-tc-A")
                    with use_trace(retry_ctx):
                        await asyncio.sleep(0.002)
                        rec = TechnicalLog.build(
                            trace=retry_ctx, ts="2026-12-27T00:00:01.012+00:00", server="crm",
                            tool="crm_query_view", duration_ms=2.0, ok=True, request_id="legacy-a04-002",
                            retry_no=1, is_auto_retry=True, retry_of_span_id=base.span_id,
                        )
                        with lock:
                            records.append(rec)
                        assert current_trace() == retry_ctx

                async def tool_b():
                    bctx = m1.tool_call(f"{tag}-tc-B")
                    with use_trace(bctx):
                        await asyncio.sleep(0.003)
                        rec = TechnicalLog.build(trace=bctx, ts="2026-12-27T00:00:01.003+00:00", server="mes", tool="mes_get_mo_yield", duration_ms=3.0)
                        with lock:
                            records.append(rec)

                # 三个不同 tool_call_id 并发，其中 tc-A 失败自动重试一次 -> 4 次物理尝试
                await asyncio.gather(tool_a(), tool_b(), _tool_c(m1, tag, records, lock))

            m2 = root_ctx.model_call(f"{tag}-mc-2", 2)
            with use_trace(m2):
                model_spans.append({"trace_id": m2.trace_id, "span_id": m2.span_id, "parent_span_id": m2.parent_span_id, "model_call_id": m2.model_call_id, "model_round": m2.model_round})

            # 测试所有模型轮次与工具 span 都属于本 root，再验证日志字段
            for r in records:
                if r.trace_id == root_ctx.trace_id:
                    assert r.session_id == root_ctx.session_id
                    assert r.run_id == root_ctx.run_id
                    assert r.turn_id == root_ctx.turn_id

    async def _tool_c(m1, tag, recs, lk):
        cctx = m1.tool_call(f"{tag}-tc-C")
        with use_trace(cctx):
            await asyncio.sleep(0.005)
            r = TechnicalLog.build(trace=cctx, ts="2026-12-27T00:00:01.005+00:00", server="crm", tool="crm_ask_metric", duration_ms=5.0, error_code=None)
            with lk:
                recs.append(r)

    # 两个会话交错并发运行，确认互不串会话
    root_b = TraceContext.new_root(session_id="sess-B", turn_id="turn-9", run_id="run-B")
    await asyncio.gather(simulate_turn(root, "A"), simulate_turn(root_b, "B"))
    assert current_trace() is None

    a_recs = [r for r in records if r.trace_id == root.trace_id]
    assert len(a_recs) == 4  # 3 个逻辑工具 + 1 次重试物理尝试
    assert {r.tool_call_id for r in a_recs} == {"A-tc-A", "A-tc-B", "A-tc-C"}
    a_models = [m for m in model_spans if m["trace_id"] == root.trace_id]
    assert len(a_models) == 2
    # 精确父子关系：全部工具的 parent_span_id 是 model_call_1 的 span_id
    assert all(r.parent_span_id == a_models[0]["span_id"] for r in a_recs)
    assert all(m["parent_span_id"] == root.span_id for m in a_models)
    retry = [r for r in a_recs if r.retry_no == 1]
    first_a = [r for r in a_recs if r.tool_call_id == "A-tc-A" and r.retry_no == 0][0]
    assert len(retry) == 1 and retry[0].is_auto_retry and retry[0].retry_of_span_id == first_a.span_id
    assert first_a.error_category == "timeout" and not first_a.business_ok
    assert first_a.request_id == "legacy-a04-001" and first_a.request_id != first_a.trace_id
    b_recs = [r for r in records if r.trace_id == root_b.trace_id]
    assert len(b_recs) == 4 and {r.session_id for r in b_recs} == {"sess-B"}


def test_thread_context_isolation_and_decorator():
    @traced(span_kind="non_mcp_python")
    def compute():
        ctx = current_trace()
        time.sleep(0.01)
        return ctx

    roots = [TraceContext.new_root(session_id=f"s-{i}", turn_id=f"t-{i}") for i in range(8)]
    with ThreadPoolExecutor(max_workers=4) as ex:
        # 未显式复制 context 的线程不会继承提交者 context，run_with_context 显式传递则正确
        raw = list(ex.map(lambda _: current_trace(), range(8)))
        assert all(x is None for x in raw)
        unpropagated = list(ex.map(lambda _: compute(), range(8)))
        assert all(x is not None and x.parent_span_id is None for x in unpropagated)
        vals = list(ex.map(lambda r: run_with_context(r, compute), roots))
    assert [v.session_id for v in vals] == [r.session_id for r in roots]
    assert [v.parent_span_id for v in vals] == [r.span_id for r in roots]
    assert len({v.trace_id for v in vals}) == 8


def test_trace_header_roundtrip_validation_and_asgi_middleware():
    root = TraceContext.new_root(session_id="s-1", turn_id="t-1", run_id="r-1", traffic_class="test_script", traffic_class_source="explicit_header")
    h = inject_trace_headers({"Authorization": "Bearer must-preserve", "TraceParent": "bad-old"}, root)
    assert h["Authorization"] == "Bearer must-preserve"
    assert sum(1 for k in h if k.lower() == "traceparent") == 1
    parsed = extract_trace(h)
    assert parsed.trace_id == root.trace_id and parsed.parent_span_id == root.span_id
    assert parsed.span_id != root.span_id and parsed.session_id == "s-1" and parsed.traffic_class == "test_script"

    for bad in ("00-00000000000000000000000000000000-0123456789abcdef-01", "00-abc-0123456789abcdef-01", "ff-" + root.trace_id + "-" + root.span_id + "-01"):
        p = extract_trace({"traceparent": bad})
        assert p.trace_source == "generated" and p.trace_id != "0" * 32

    seen = {}

    async def app(scope, receive, send):
        seen["ctx"] = current_trace()
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"{}"})

    sent = []

    async def send(msg):
        sent.append(msg)

    mw = TraceASGIMiddleware(app)
    scope = {"type": "http", "headers": [(b"traceparent", root.traceparent.encode())]}
    asyncio.run(mw(scope, None, send))
    assert sent[0]["headers"]
    hdrs = dict(sent[0]["headers"])
    assert hdrs[b"traceparent"].decode().startswith("00-" + root.trace_id + "-")
    assert seen["ctx"].trace_id == root.trace_id
    assert current_trace() is None
