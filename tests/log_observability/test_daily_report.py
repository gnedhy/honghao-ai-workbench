import json
from pathlib import Path

from api.log_observability.redaction import Redactor
from scripts.log_analytics.daily_report import build_report, render_markdown, main as daily_main, dist_stats
from scripts.log_analytics.usage_audit import evaluate as usage_evaluate, classify_submission_origin
from scripts.log_analytics.export_readonly_snapshot import sanitize_business_queries, DB_SQL


def _write_inputs(tmp_path):
    tr = "1" * 32
    dept = "销售一部-13812345678"
    p_view = {"date_from": "2026-12-01", "department": dept}
    rows = [
        {"ts": "2026-12-25T15:59:59+00:00", "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "duration_ms": 999, "caller": "admin"},  # 前一日北京 23:59:59 排除
        {"ts": "2026-12-25T16:10:00+00:00", "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "duration_ms": 10, "caller": "admin", "trace_id": tr, "request_id": "r1", "params": p_view},
        {"ts": "2026-12-25T16:11:00+00:00", "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "duration_ms": 20, "caller": "admin", "trace_id": tr, "request_id": "r2", "params": p_view},
        {"ts": "2026-12-25T16:12:00+00:00", "method": "tools/call", "server": "crm", "tool": "crm_ask_metric", "ok": True, "error_code": "INVALID_PARAMETER", "duration_ms": 30, "caller": "admin", "trace_id": tr, "request_id": "r3", "params": {"metric_id": "sales_net", "period_from": "2026-12-01", "period_to": "2026-12-31"}},
        {"ts": "2026-12-25T16:13:00+00:00", "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "duration_ms": 40, "caller": "admin", "trace_id": tr, "request_id": "r4", "params": p_view},
        {"ts": "2026-12-25T16:14:00+00:00", "method": "tools/call", "server": "crm", "tool": "crm_query_view", "ok": True, "duration_ms": 50, "caller": "laiyang-feedback-push", "request_id": "r5"},
        {"ts": "2026-12-25T16:15:00+00:00", "method": "tools/call", "server": "mes", "tool": "mes_query_table", "ok": True, "error_code": "TIMEOUT", "duration_ms": 1000, "caller": "admin", "request_id": "r6", "x_traffic_class": "test_script"},
        {"ts": "2026-12-25T16:16:00+00:00", "method": "tools/call", "server": "crm", "tool": "crm_list_views", "ok": True, "duration_ms": 5, "caller": "admin", "request_id": "r7"},
        {"ts": "2026-12-25T16:17:00+00:00", "method": "initialize", "server": "crm", "tool": None, "ok": True, "duration_ms": 1, "caller": "admin"},
        {"ts": "2026-12-25T16:17:01+00:00", "method": "tools/list", "server": "crm", "tool": None, "ok": True, "duration_ms": 1, "caller": "admin"},
        {"ts": "2026-12-25T16:18:00+00:00", "server": "mes", "tool": "mes_query_sql", "ok": True, "rows": 2, "sql": "select * from t where mobile='13812345678'"},
    ]
    audit = tmp_path / "audit.jsonl"
    audit.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n{bad json\n", encoding="utf-8")
    snap = {
        "business_query_usage": [
            {"created_at": "2026-12-26T00:09:59+08:00", "settled_at": "2026-12-26T00:10:05+08:00"}
        ],
        "task_runs": [
            {"id": "run-1", "started_at": "2026-12-26T00:00:00+08:00", "ended_at": "2026-12-26T00:01:00+08:00", "model_requests": 4, "model_network_ms": 30000},
            {"id": "run-2", "started_at": "2026-12-26T01:00:00+08:00", "ended_at": "2026-12-26T01:00:30+08:00", "model_requests": 2, "model_network_ms": 20000},
            {"id": "run-3", "started_at": "2026-12-26T02:00:00+08:00", "ended_at": "2026-12-26T02:00:10+08:00", "model_requests": 0, "model_network_ms": 0},
        ],
        "business_queries": [
            {"run_id": "run-1", "queried_at": "2026-12-26T00:05:01+08:00", "_order": 1, "parameters": {"scope": "crm", "resource": "query_view", "arguments": {"date_from": "2026-12-01"}}},
            {"run_id": "run-1", "queried_at": "2026-12-26T00:05:02+08:00", "_order": 2, "parameters": {"scope": "crm", "resource": "query_view", "arguments": {"date_from": "2026-12-01"}}},
            {"run_id": "run-1", "queried_at": "2026-12-26T00:05:03+08:00", "_order": 3, "parameters": {"scope": "crm", "resource": "list_views", "arguments": {}}},
            {"run_id": "run-2", "queried_at": "2026-12-26T01:05:01+08:00", "_order": 4, "parameters": {"scope": "crm", "resource": "query_view", "arguments": {"date_from": "2026-12-01"}}},
            {"run_id": "run-2", "queried_at": "2026-12-26T01:05:02+08:00", "_order": 5, "parameters": {"scope": "crm", "resource": "query_view", "arguments": {"date_from": "2026-12-02"}}},
        ],
    }
    sp = tmp_path / "wb.json"
    sp.write_text(json.dumps(snap, ensure_ascii=False), encoding="utf-8")
    return audit, sp, rows


def test_daily_report_denominators_repeats_redaction_and_determinism(tmp_path):
    audit, sp, _rows = _write_inputs(tmp_path)
    probe = tmp_path / "probe.json"
    probe.write_text(json.dumps({"windows": [{"start": "2026-12-26T00:16:00+08:00", "end": "2026-12-26T00:16:00+08:00"}]}), encoding="utf-8")
    key = tmp_path / "key"
    key.write_bytes(b"k" * 32)
    args = ["--audit", str(audit), "--date", "2026-12-26", "--out-dir", str(tmp_path / "out"), "--hmac-key-file", str(key), "--workbench-snapshot", str(sp), "--probe-windows", str(probe)]
    assert daily_main(args) == 0
    out1 = (tmp_path / "out" / "log_daily_2026-12-26_Asia_Shanghai.json").read_text(encoding="utf-8")
    md1 = (tmp_path / "out" / "log_daily_2026-12-26_Asia_Shanghai.md").read_text(encoding="utf-8")
    assert "13812345678" not in out1 and "13812345678" not in md1
    assert daily_main(args) == 0
    out2 = (tmp_path / "out" / "log_daily_2026-12-26_Asia_Shanghai.json").read_text(encoding="utf-8")
    assert out1 == out2

    rep = json.loads(out1)
    v = rep["volume_and_traffic"]
    assert v["tool_calls_total"] == 7  # 跨 UTC 边界但北京 12-26 的 7 条；前一日 23:59 排除
    assert v["non_tool_protocol_records"] == 2
    assert v["raw_sql_sidecar_records_excluded_from_tool_calls"] == 1
    split = {x["traffic_class"]: x["count"] for x in v["traffic_class_split"]}
    assert split == {"human": 1, "auto_followup": 1, "test_script": 2, "retry": 0, "unknown": 3}
    assert v["primary_population"]["calls"] == 5

    s = rep["slow_queries"]
    assert s["overall_primary"]["count"] == 5 and s["overall_primary"]["p50"] == 30 and s["overall_primary"]["p95"] == 48.0 and s["overall_primary"]["p99"] == 49.6 and s["overall_primary"]["max"] == 50.0
    assert s["test_script_separate_reference"]["count"] == 2
    assert s["slowest_top10_actual_count"] == 5 and s["slowest_top10"][0]["duration_ms"] == 50
    assert all(x["trace_id"] is not None or x["trace_id"] is None for x in s["slowest_top10"])
    legacy_only = [x for x in s["slowest_top10"] if x["legacy_request_id"] == "r5"][0]
    assert legacy_only["trace_id"] is None  # request_id 不冒充 trace_id

    f = rep["failures"]
    assert f["envelope_non_success_numerator"] == 1 and f["denominator_primary_tool_calls"] == 5 and f["envelope_non_success_rate"] == 0.2
    assert f["business_envelope_rejection"]["numerator"] == 1 and f["exception_failure"]["numerator"] == 0
    assert f["test_script_reference"]["envelope_non_success_numerator"] == 1 and f["test_script_reference"]["denominator_primary_tool_calls"] == 2

    mt = rep["redundancy_and_turns"]["mcp_trace_based"]
    assert mt["trace_linked_tool_calls"] == 4 and mt["extra_repeat_calls"] == 2 and mt["adjacent_extra_repeat_calls"] == 1 and mt["extra_repeat_ratio_of_trace_linked_calls"] == 0.5
    assert mt["calls_missing_trace_id"] == 3

    o = rep["redundancy_and_turns"]["workbench_outer_business_query_subset"]["outer_business_queries"]
    assert o["outer_business_queries_total"] == 5 and o["extra_repeat_calls"] == 1 and o["extra_repeat_ratio"] == 0.2 and o["adjacent_extra_repeat_calls"] == 1
    assert o["calls_per_run_all_runs_including_zero"]["mean"] == 1.67 and o["calls_per_run_all_runs_including_zero"]["p50"] == 2
    assert o["mcp_crm_mes_scopes_only"]["outer_business_queries_total"] == 5  # 本夹具全部 scope=crm
    assert "airesults" in o["scope_caveat"]

    mr = rep["redundancy_and_turns"]["model_rounds"]
    assert mr["runs_denominator"] == 3 and mr["model_requests_sum"] == 6 and mr["model_requests_per_run"]["mean"] == 2.0 and mr["model_requests_per_run"]["p95"] == 3.8
    # 输入 manifest 中原始文件 sha256 与行数可复核
    assert rep["meta"]["input_files"][0]["malformed_lines"] == 1


def test_usage_retrospective_rules_and_manual_precision_labels():
    base_t = "2026-12-22T02:00:00+00:00"  # 北京 10:00
    msgs = [
        {"id": "m1", "conversation_id": "c1", "_order": 1, "created_at": "2026-12-22T01:59:00+00:00", "content": "查一部业绩", "accepted": True},
        {"id": "m2", "conversation_id": "c1", "_order": 2, "created_at": "2026-12-22T02:10:00+00:00", "content": "同比环比", "accepted": True},
        {"id": "m3", "conversation_id": "c1", "_order": 3, "created_at": "2026-12-22T02:15:00+00:00", "content": "不对，应该按净额", "accepted": True},
        {"id": "m4", "conversation_id": "c1", "_order": 4, "created_at": "2026-12-22T02:20:00+00:00", "content": "确认并执行上一条已完成的计划。请按已确认的范围执行。", "accepted": True},
        {"id": "m5", "conversation_id": "c1", "_order": 5, "created_at": "2026-12-22T02:30:00+00:00", "content": "继续看客户", "accepted": True},
        {"id": "copy1", "conversation_id": "c2", "_order": 6, "created_at": "2026-12-22T02:35:00+00:00", "content": "分支复制历史提问", "accepted": False},
    ]
    runs = [
        {"id": "r1", "input_message_id": "m1", "started_at": base_t, "ended_at": "2026-12-22T02:00:00+00:00", "has_revert_turn": False, "context_id": "x"},
        {"id": "r2", "input_message_id": "m2", "started_at": "2026-12-22T02:10:01+00:00", "ended_at": "2026-12-22T02:12:00+00:00", "has_revert_turn": False, "context_id": "x"},
        {"id": "r3old", "input_message_id": "m3", "started_at": "2026-12-22T02:15:01+00:00", "ended_at": "2026-12-22T02:16:00+00:00", "has_revert_turn": False, "context_id": None},
        {"id": "r3mid", "input_message_id": "m3", "started_at": "2026-12-22T02:16:10+00:00", "ended_at": "2026-12-22T02:16:20+00:00", "has_revert_turn": True, "context_id": None},
        {"id": "r3new", "input_message_id": "m3", "started_at": "2026-12-22T02:16:30+00:00", "ended_at": "2026-12-22T02:17:00+00:00", "has_revert_turn": True, "context_id": "y"},
        {"id": "r_null_started", "input_message_id": "m_unrelated", "started_at": None, "queued_at": "2026-12-22T02:30:02+00:00", "ended_at": None, "has_revert_turn": False, "context_id": None},
        {"id": "r4", "input_message_id": "m4", "started_at": "2026-12-22T02:20:01+00:00", "ended_at": "2026-12-22T02:21:00+00:00", "has_revert_turn": False, "context_id": "z"},
        {"id": "r5", "input_message_id": "m5", "started_at": "2026-12-22T02:30:01+00:00", "ended_at": "2026-12-22T02:31:00+00:00", "has_revert_turn": False, "context_id": "z2"},
    ]
    data = {"messages": msgs, "runs": runs, "feedback_current": [{"message_id": "m1", "vote": "down", "reason": "内容不准确", "note_chars": 0, "updated_at": "2026-12-22T03:00:00+00:00"}]}
    labels = {"followup_window_30m": {"m2": 1, "m3": 1, "m5": 1}, "correction_strict_rule": {"m3": 1}}
    out = usage_evaluate(data, start_date="2026-12-20", end_date_exclusive="2026-12-27", tz_name="Asia/Shanghai", labels=labels)
    assert out["denominators"]["accepted_user_messages_in_window"] == 5
    assert out["denominators"]["unaccepted_or_branch_copy_user_messages_in_window"] == 1
    f = out["followup"]
    assert f["excluded_plan_confirm_button_turns"] == 1
    # m2,m3,m5 均为窗口内主动追问（m4 按钮文案本身排除）
    assert f["window_30m_count"] == 3 and f["precision_audit"]["followup_window_30m"]["labeled_sample_n"] == 3
    assert f["precision_audit"]["followup_window_30m"]["precision_point_estimate"] == 1.0
    assert out["correction"]["strict_rule_count"] == 1
    assert out["regenerate_and_edit_retrospective"]["multi_run_same_input_events_in_window"] == 2
    assert out["regenerate_and_edit_retrospective"]["original_run_id_recoverable_count"] == 2
    # 第 2 次重生成绑定 r3mid（紧邻前一个 rr[j-1]），第 3 次绑定 r3mid；原 r3old 不是两次的共同前序
    assert out["regenerate_and_edit_retrospective"]["prior_run_id_for_each_multi_run_event"] == ["r3old", "r3mid"]
    assert out["denominators"]["accepted_non_first_non_plan_candidate_messages_in_window"] == 3
    assert out["denominators"]["accepted_first_turn_messages_in_window"] + out["denominators"]["accepted_plan_button_messages_in_window"] + out["denominators"]["accepted_non_first_non_plan_candidate_messages_in_window"] == 5
    assert "召回率未测" in out["followup"]["recall_and_labeling_limitations_prominent"]
    assert out["regenerate_and_edit_retrospective"]["original_trace_id_recoverable_count"] == 0
    assert out["explicit_feedback"]["current_surviving_rows_updated_in_window"] == 1

    # UI 动作统一走 draft.submit：仅靠前一条助手 visual 标签保守匹配来源，no_ui_action_evidence 不反证手输
    assert classify_submission_origin("同比环比", 'FollowUpBlock([FollowUpItem("同比环比")])')[0] == "ui_followup_suggestion_match"
    assert classify_submission_origin("查询业绩\n- 期间：本月", 'Form("业绩表", Buttons([Button("查询业绩")]), [])')[0] == "ui_form_submit_match"
    assert classify_submission_origin("看明细", 'Buttons([Button("看明细")])')[0] == "ui_button_click_match"
    assert classify_submission_origin("随机手输的新问题", None)[0] == "no_ui_action_evidence"
    assert classify_submission_origin("确认并执行上一条已完成的计划。请按已确认的范围执行。", None)[0] == "ui_plan_confirm_button"


def test_snapshot_exporter_strips_sensitive_parameter_values():
    assert "statement_timeout='20s'" in DB_SQL and "BEGIN TRANSACTION READ ONLY" in DB_SQL
    r = Redactor(b"z" * 32, "kvt")
    rows = [{"id": "q1", "run_id": "run1", "scope": "crm", "queried_at": "2026-12-26T00:00:00+00:00", "_order": 1,
             "parameters": {"scope": "crm", "resource": "query_view", "arguments": {"customer": "某客户机密名称", "date_from": "2026-12-01"}}}]
    clean = sanitize_business_queries(rows, r)
    blob = json.dumps(clean, ensure_ascii=False)
    assert "某客户机密名称" not in blob
    assert clean[0]["parameters"]["args_params_digest"] and "customer" in clean[0]["parameters"]["argument_keys"]
