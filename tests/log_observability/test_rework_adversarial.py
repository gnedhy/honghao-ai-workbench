"""独立审核返工 P1-1/P1-4/P1-5/P2 对抗测试（纯内存，不连库、不触生产端口）。"""
import asyncio
import json
from pathlib import Path

import pytest

from api.log_observability.redaction import Redactor, redact_inline_text
from api.log_observability.schemas import TechnicalLog, build_business_log, compute_business_ok
from api.log_observability.trace import (
    TraceContext, TraceASGIMiddleware, current_trace, extract_trace, inject_trace_headers,
)
from api.log_observability.traffic import classify_traffic
from scripts.log_analytics.daily_report import build_report, render_markdown, main as daily_main


# --- P1-4 与 P2-3：trace 解析与中间件对抗 ---

@pytest.mark.parametrize("bad_mr", ["²", "9" * 5000, "0", "-1", "1000000", "\r\n1", "１２", "1.0"])
def test_model_round_rejects_unicode_huge_and_non_ascii_digits(bad_mr):
    ctx = extract_trace({"x-model-round": bad_mr})
    assert ctx.model_round is None
    assert current_trace() is None


def test_model_round_accepts_bounded_ascii_digits():
    assert extract_trace({"x-model-round": "1"}).model_round == 1
    assert extract_trace({"x-model-round": "999999"}).model_round == 999999


@pytest.mark.parametrize("field", ["session_id", "turn_id", "message_id", "run_id", "model_call_id", "tool_call_id"])
@pytest.mark.parametrize("bad_val", ["bad\r\nX-Evil: 1", "bad\nvalue", "has space", "中文id", "a" * 65, "ctrl\x00char"])
def test_trace_context_rejects_crlf_and_control_chars_in_business_ids(field, bad_val):
    with pytest.raises(ValueError):
        TraceContext.new_root(**{field: bad_val})
    # extract_trace 对头中非法业务 ID 静默丢弃而非崩溃
    hdr = {"session_id": "x-session-id", "turn_id": "x-turn-id", "message_id": "x-message-id",
           "run_id": "x-run-id", "model_call_id": "x-model-call-id", "tool_call_id": "x-tool-call-id"}[field]
    assert getattr(extract_trace({hdr: bad_val}), field) is None


def test_traffic_class_source_header_never_accepted_as_token_identity():
    ctx = extract_trace({"x-traffic-class": "human", "x-traffic-class-source": "token_identity"})
    assert ctx.traffic_class == "human" and ctx.traffic_class_source == "explicit_header"
    ctx2 = extract_trace({"x-traffic-class": "test_script", "X-Traffic-Class-Source": "token_identity"})
    assert ctx2.traffic_class_source == "explicit_header"


def test_middleware_duplicate_traceparent_rejected_new_root_and_anomaly_flag():
    r1, r2 = TraceContext.new_root(), TraceContext.new_root()
    seen = {}

    async def app(scope, receive, send):
        seen["ctx"] = current_trace()
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    sent = []

    async def send(m):
        sent.append(m)

    scope = {"type": "http", "headers": [
        (b"traceparent", r1.traceparent.encode()),
        (b"traceparent", r2.traceparent.encode()),
    ]}
    asyncio.run(TraceASGIMiddleware(app)(scope, None, send))
    assert seen["ctx"].trace_id not in (r1.trace_id, r2.trace_id)
    assert seen["ctx"].trace_header_anomaly == "duplicate_traceparent_rejected"
    assert current_trace() is None


@pytest.mark.parametrize("raw_headers", [
    [(b"x-model-round", "²".encode("utf-8"))],
    [(b"x-model-round", b"7" * 5000)],
    [(b"traceparent", b"00-" + b"a" * 5000)],
    [(b"x-session-id", b"good\r\nx-evil: 1")],
    [(b"traceparent", b"\xff\x00broken")],
    ["not-a-tuple"],
])
def test_middleware_malformed_headers_never_bypass_on_error_or_leak_context(raw_headers):
    errors = []
    seen = {}

    async def app(scope, receive, send):
        seen["ctx"] = current_trace()
        raise RuntimeError("app boom")

    async def send(m):
        raise AssertionError("app raised before response")

    mw = TraceASGIMiddleware(app, on_error=lambda ctx, exc: errors.append((ctx, exc)))
    with pytest.raises(RuntimeError, match="app boom"):
        asyncio.run(mw({"type": "http", "headers": raw_headers}, None, send))
    assert current_trace() is None
    assert len(errors) == 1 and isinstance(errors[0][1], RuntimeError)
    assert errors[0][0] is seen["ctx"] and len(errors[0][0].trace_id) == 32


def test_middleware_extract_trace_internal_exception_falls_back(monkeypatch):
    import api.log_observability.trace as tmod

    def boom(*a, **kw):
        raise ValueError("forced extractor crash")

    monkeypatch.setattr(tmod, "extract_trace", boom)
    seen = {}

    async def app(scope, receive, send):
        seen["ctx"] = current_trace()
        await send({"type": "http.response.start", "status": 200, "headers": []})

    asyncio.run(TraceASGIMiddleware(app)({"type": "http", "headers": [(b"x", b"y")]}, None, lambda m: asyncio.sleep(0)))
    assert seen["ctx"].trace_header_anomaly == "header_parse_fallback_root"
    assert current_trace() is None


# --- P1-5 与 LOG06：防伪造优先级反例 ---

def test_traffic_spoofing_adversarial_matrix():
    base = {"ts": "2026-12-26T07:06:40+00:00", "caller": "ka-controlled-test"}
    # human 头不能把测试 caller 洗白
    d = classify_traffic({**base, "x_traffic_class": "human"}, workbench_linked=True)
    assert (d.traffic_class, d.traffic_class_source, d.rule) == ("test_script", "token_identity", "explicit_test_caller")
    # 测试 caller 自报 auto_followup 也不覆盖测试身份
    assert classify_traffic({**base, "x_traffic_class": "auto_followup"}).traffic_class == "test_script"
    # 自动化 caller 不被 human 或 test_script 头覆盖
    for h in ("human", "test_script", "unknown"):
        d2 = classify_traffic({"ts": base["ts"], "caller": "laiyang-feedback-push", "x_traffic_class": h})
        assert (d2.traffic_class, d2.traffic_class_source) == ("auto_followup", "token_identity")
    # 显式测试强制 caller 列表同样优先
    assert classify_traffic({"caller": "custom-suite", "x_traffic_class": "human"}, explicit_test_callers=["custom-suite"]).traffic_class == "test_script"
    # 已认证真人身份默认 human 高于自报 test_script；verified_human_identity 默认关闭不误伤共享 admin
    vh = classify_traffic({"caller": "admin", "x_traffic_class": "test_script"}, verified_human_identity=True)
    assert (vh.traffic_class, vh.traffic_class_source) == ("human", "token_identity")
    assert classify_traffic({"caller": "admin", "x_traffic_class": "test_script"}).traffic_class == "test_script"
    # 普通直连自报 test_script 仍保留 explicit_header，绝不标 token_identity
    plain = classify_traffic({"caller": "external-user", "x_traffic_class": "test_script"})
    assert (plain.traffic_class, plain.traffic_class_source) == ("test_script", "explicit_header")
    # extract_trace 输出传给 classify_traffic 时 token_identity 也不被自报头伪造
    tc = extract_trace({"x-traffic-class": "human", "x-traffic-class-source": "token_identity"})
    rec = {"caller": "ka-controlled-test", "traffic_class": tc.traffic_class, "traffic_class_source": tc.traffic_class_source}
    assert classify_traffic(rec).traffic_class == "test_script"


# --- P2-3 / P2-4：business_ok 统一、period 清理、短 Bearer、intent_source ---

def test_business_ok_unified_across_all_three_paths_and_period_cleanup():
    ctx = TraceContext.new_root()
    r = Redactor(b"k" * 32, "kv")
    cases = [
        (True, None, None, True),
        (True, "INVALID_PARAMETER", None, False),
        (False, None, "RuntimeError", False),
        (True, "", "ValueError", False),   # exc 非空必须判失败（旧 from_legacy 漏判）
        (True, "ERR", "SomeExc", False),
    ]
    for ok, err, exc, expected in cases:
        t1 = TechnicalLog.build(trace=ctx, ts="2026-12-27T00:00:00Z", server="crm", tool="t", duration_ms=1, ok=ok, error_code=err, exc=exc)
        t2 = TechnicalLog.from_legacy_audit({"method": "tools/call", "server": "crm", "tool": "t", "ok": ok, "error_code": err, "exc": exc, "duration_ms": 1})
        assert t1.business_ok is expected and t2.business_ok is expected
        assert compute_business_ok(ok, err, exc) is expected

    p_same = build_business_log(server="crm", tool="crm_query_view", params={"period_from": "2026-12-01", "period_to": "2026-12-10"}, trace=ctx, hasher=r)
    p_cross = build_business_log(server="crm", tool="crm_query_view", params={"period_from": "2026-11-15", "period_to": "2026-12-15"}, trace=ctx, hasher=r)
    p_nat = build_business_log(server="crm", tool="crm_query_view", params={"period_from": "2026-12-01", "period_to": "2026-12-31"}, trace=ctx, hasher=r)
    assert p_same["period_type"] == "custom_range"
    assert p_cross["period_type"] == "custom_range"
    assert p_nat["period_type"] == "natural_month"


def test_short_bearer_redacted_inline():
    for s in ("Bearer abc", "bearer XYZ", "token Bearer a1b!"):
        out = redact_inline_text(s)
        assert "abc" not in out and "XYZ" not in out and "a1b" not in out
        assert "Bearer <REDACTED>" in out


# --- P1-1：日报信封拒绝 vs 异常拆分与区间重叠拆分、守卫占比 ---

def test_daily_report_envelope_vs_exception_and_interval_overlap_split(tmp_path):
    # 北京 2026-12-26 10:00 ~ 10:00:06
    t0 = "2026-12-26T02:00:0{}+00:00"
    rows = [
        # 区间内：1 正常、1 守卫拒绝(ok=true) -> 1/2
        {"ts": t0.format(0), "method": "tools/call", "server": "crm", "tool": "crm_ask_metric", "ok": True, "error_code": "INVALID_PARAMETER", "duration_ms": 10, "caller": "admin"},
        {"ts": t0.format(1), "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "duration_ms": 20, "caller": "admin"},
        # 区间外：1 ok=false 异常、1 exc 非空异常、1 FORBIDDEN 信封拒绝 -> 3/4
        {"ts": t0.format(3), "method": "tools/call", "server": "crm", "tool": "crm_ask_metric", "ok": False, "duration_ms": 30, "caller": "admin"},
        {"ts": t0.format(4), "method": "tools/call", "server": "crm", "tool": "crm_ask_metric", "ok": True, "exc": "TimeoutError", "duration_ms": 40, "caller": "admin"},
        {"ts": t0.format(5), "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "error_code": "FORBIDDEN", "duration_ms": 50, "caller": "admin"},
        {"ts": t0.format(6), "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "duration_ms": 60, "caller": "admin"},
    ]
    snap = {"business_query_usage": [{"created_at": "2026-12-26T10:00:00+08:00", "settled_at": "2026-12-26T10:00:02+08:00"}], "task_runs": [], "business_queries": []}
    (tmp_path / "in.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    rep = build_report(
        records_by_file=[(tmp_path / "in.jsonl", rows, 0)], report_date="2026-12-26", tz_name="Asia/Shanghai",
        redactor=Redactor(b"k" * 32, "kv"), workbench_snapshot=snap,
    )
    f = rep["failures"]
    assert "business_failure_rate" not in f and "business_failed_numerator" not in f
    assert (f["envelope_non_success_numerator"], f["denominator_primary_tool_calls"]) == (4, 6)
    assert (f["business_envelope_rejection"]["numerator"], f["exception_failure"]["numerator"]) == (2, 2)
    ov = f["workbench_interval_overlap_split"]["interval_overlap_primary"]
    out = f["workbench_interval_overlap_split"]["outside_workbench_interval_primary"]
    assert (ov["envelope_non_success_numerator"], ov["denominator_primary_tool_calls"]) == (1, 2)
    assert (out["envelope_non_success_numerator"], out["denominator_primary_tool_calls"]) == (3, 4)
    assert (ov["business_envelope_rejection_numerator"], ov["exception_failure_numerator"]) == (1, 0)
    assert (out["business_envelope_rejection_numerator"], out["exception_failure_numerator"]) == (1, 2)
    gr = f["guard_rejection_summary"]
    # INVALID_PARAMETER + FORBIDDEN = 2 守卫拒绝，timeout/异常 2 非守卫拒绝
    assert gr["parameter_plus_permission_rejected_count"] == 2 and gr["parameter_plus_permission_share_of_envelope_non_success"] == 0.5
    ip_row = next(x for x in f["by_error_code"] if x["error_code"] == "INVALID_PARAMETER")
    assert ip_row["is_guard_rejection"] is True and ip_row["error_category"] == "parameter_rejected"
    md = render_markdown(rep)
    assert "工具返回信封非成功码分布（含参数守卫主动拒绝）" in md
    assert "业务失败率" not in md.replace("非真人业务失败率", "").replace("不等于真人业务失败率", "").replace("不是真人业务失败率", "")

    # 写盘换行固定 LF（跨 OS 可移植性）
    p = tmp_path / "audit.jsonl"
    p.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    key = tmp_path / "key"
    key.write_bytes(b"k" * 32)
    sp = tmp_path / "snap.json"
    sp.write_text(json.dumps(snap), encoding="utf-8")
    outdir = tmp_path / "out"
    assert daily_main(["--audit", str(p), "--date", "2026-12-26", "--out-dir", str(outdir), "--hmac-key-file", str(key), "--workbench-snapshot", str(sp)]) == 0
    raw_md = (outdir / "log_daily_2026-12-26_Asia_Shanghai.md").read_bytes()
    assert b"\r\n" not in raw_md
