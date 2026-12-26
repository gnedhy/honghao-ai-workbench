import json

from api.log_observability.redaction import Redactor, sanitize_params, text_meta, redact_inline_text
from api.log_observability.schemas import (
    TechnicalLog, build_business_log, classify_error, detect_correction,
    make_regenerate_event, make_feedback_event,
)
from api.log_observability.trace import TraceContext
from api.log_observability.traffic import classify_traffic


def test_hmac_redaction_phone_id_token_never_in_plaintext():
    r1 = Redactor(b"test-only-key-0123456789abcdef-32bytes!", "kv-test1")
    r2 = Redactor(b"test-only-key-0123456789abcdef-32bytes!", "kv-test2")
    phone = "13812345678"
    idc = "11010519491231002X"
    tok = "abcdef1234567890SECRETTOKEN"
    jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123456"
    params = {
        "metric_id": "sales_net", "date_from": "2026-12-01", "date_to": "2026-12-31",
        "department": f"销售一部-{phone}", "customer": f"客户电话{phone}", "sql": f"select * from t where phone='{phone}' and note='{tok}'",
        "filters": json.dumps({"mobile": phone}), "keyword": f"Bearer {tok}", "note": f"身份证{idc}",
        "unknown_field": jwt, "limit": 50,
    }
    s1 = sanitize_params(params, r1)
    s2 = sanitize_params(params, r2)
    ctx = TraceContext.new_root(session_id="s", turn_id="t")
    tlog = TechnicalLog.build(trace=ctx, ts="2026-12-27T00:00:00+00:00", server="crm", tool="crm_ask_metric", duration_ms=10, params=params, hasher=r1, cache_hit=None, cache_key_hash=None)
    blog = build_business_log(server="crm", tool="crm_ask_metric", params=params, trace=ctx, hasher=r1)
    blob = json.dumps([s1, tlog.to_dict(), blog, text_meta(phone, r1), redact_inline_text(f"{phone} {idc} Bearer {tok} token={tok} {jwt}")], ensure_ascii=False)
    for secret in (phone, idc, tok, jwt, "select * from"):
        assert secret not in blob
    assert s1["fields"]["limit"] == 50 and s1["fields"]["metric_id"] == "sales_net"
    assert s1["fields"]["department_hmac"] != s2["fields"]["department_hmac"] or r1.key_version != r2.key_version
    assert s1["fields"]["department_hmac"].startswith("kv-test1:")
    assert r1.digest("org", "x") != r1.digest("product", "x")

    # 白名单字段混入恶意长串降级 HMAC；被省略参数仍参与去重哈希，不同 SQL 不会被误判为同参
    bad = sanitize_params({"metric_id": phone, "limit": "50"}, r1)
    assert phone not in json.dumps(bad) and "metric_id_hmac" in bad["fields"]
    a = sanitize_params({"sql": "select 1"}, r1)["params_digest"]
    b = sanitize_params({"sql": "select 2"}, r1)["params_digest"]
    assert a != b


def test_tech_and_biz_schema_sources_and_error_categories():
    assert classify_error("TIMEOUT") == "timeout"
    assert classify_error("FORBIDDEN") == "permission_denied"
    assert classify_error("INVALID_PARAMETER") == "parameter_rejected"
    assert classify_error("METRIC_GROUP_BY_NOT_SUPPORTED") == "parameter_rejected"
    assert classify_error("RATE_LIMIT") == "rate_limited"
    assert classify_error("METRIC_NOT_AVAILABLE") == "upstream_business"
    assert classify_error("PRODUCT_NOT_RESOLVED") == "upstream_business"
    assert classify_error("SDK_ERROR") == "internal"
    assert classify_error(None, "TimeoutError") == "timeout"

    r = Redactor(b"0" * 32, "kvu")
    ctx = TraceContext.new_root(session_id="s")
    t = TechnicalLog.build(trace=ctx, ts="2026-12-27T00:00:00+00:00", server="crm", tool="crm_ask_metric", duration_ms=12.3, ok=True, error_code="INVALID_PARAMETER")
    assert t.ok and not t.business_ok and t.queue_ms is None and t.sql_ms is None and t.cache_hit is None
    leg = TechnicalLog.from_legacy_audit({"ts": "2026-12-25T00:00:00+00:00", "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "error_code": "INVALID_PARAMETER", "duration_ms": 8})
    assert leg.trace_id is None and leg.truncated is None and leg.partial is None and not leg.business_ok

    reg = {"sales_net": {"metric_id": "sales_net"}}
    b1 = build_business_log(server="crm", tool="crm_ask_metric", params={"metric_id": "sales_net", "period_from": "2026-12-01", "period_to": "2026-12-31", "product_id": "123", "item_exact": True}, trace=ctx, hasher=r, registry_metrics=reg)
    assert (b1["metric_id"], b1["metric_id_source"], b1["intent_source"], b1["period_type"]) == ("sales_net", "explicit", "registry_overlay", "natural_month")
    assert b1["item_exact"] is True and b1["product_identity_type"] == "standard_product" and b1["org_scope_type"] == "unknown"
    b2 = build_business_log(server="crm", tool="crm_ask_metric", params={"metric_id": "other_m", "period": "last_30d", "department": "一部"}, trace=ctx, hasher=r, registry_metrics=reg)
    assert b2["intent_source"] in ("rule", "unknown") and b2["period_type"] == "rolling_window" and b2["org_scope_type"] == "department"
    b3 = build_business_log(server="crm", tool="crm_query_performance", params={"date_from": "2026-01-01", "date_to": "2026-01-10"}, trace=ctx, hasher=r, metric_inference_map={"query_performance": "sales_net"})
    assert b3["metric_id_source"] == "inferred" and b3["period_type"] == "custom_range" and b3["intent_source"] == "rule"
    b4 = build_business_log(server="crm", tool="crm_query_view", params=None, trace=ctx, hasher=r)
    assert b4["business_intent"] == "unknown" and b4["intent_source"] == "unknown" and b4["metric_id_source"] == "unknown"


def test_usage_events_and_traffic_rules():
    ev = make_regenerate_event(session_id="s", old_message_id="old-msg", old_run_id="old-run", old_trace_id="a" * 32, new_trace_id="b" * 32, ts="2026-12-27T00:00:00+00:00")
    assert ev.target_trace_id == "a" * 32 and ev.new_trace_id == "b" * 32 and not ev.heuristic
    assert make_feedback_event(enabled=False, session_id="s", message_id="m", vote="up", ts="2026-12-27T00:00:00+00:00") is None
    assert make_feedback_event(enabled=True, session_id="s", message_id="m", vote="up", ts="2026-12-27T00:00:00+00:00").vote == "up"
    assert detect_correction("是不是我们部门？", has_previous_turn=True)[0] is False
    assert detect_correction("状态改成已通过", has_previous_turn=True)[0] is False
    assert detect_correction("不对，应该按净额算", has_previous_turn=True) == (True, "explicit_negation_or_correction_rule")
    assert detect_correction("不对", has_previous_turn=False)[0] is False

    base = {"ts": "2026-12-26T07:06:40+00:00", "caller": "admin"}  # 北京 15:06:40
    assert classify_traffic(base).traffic_class == "unknown"
    assert classify_traffic(base, workbench_linked=True).traffic_class == "human"
    assert classify_traffic(base, workbench_linked=True).traffic_class_source == "heuristic"
    assert classify_traffic({**base, "x_traffic_class": "test_script"}).traffic_class == "test_script"
    assert classify_traffic({**base, "x_traffic_class": "test_script"}).traffic_class_source == "explicit_header"
    # 普通 caller 的自报头可标记 test_script；测试内重试保留 test_script 主类并带 is_retry 标志
    d = classify_traffic({**base, "x_traffic_class": "test_script", "retry_no": 1}, probe_windows=[("2026-12-26T07:06:40+00:00", "2026-12-26T07:06:40+00:00")])
    assert d.traffic_class == "test_script" and d.is_retry
    assert classify_traffic({**base, "caller": "laiyang-feedback-push"}).traffic_class == "auto_followup"
    # 已知测试/自动化身份优先于自报 human；自报 human 不能洗白测试身份
    assert classify_traffic({**base, "caller": "ka-controlled-test", "x_traffic_class": "human"}).traffic_class == "test_script"
    assert classify_traffic({**base, "caller": "laiyang-feedback-push", "x_traffic_class": "human"}).traffic_class == "auto_followup"
    assert classify_traffic(base, probe_windows=[("2026-12-26T15:06:40+08:00", "2026-12-26T15:06:40+08:00")]).traffic_class == "test_script"
