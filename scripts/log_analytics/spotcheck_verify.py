#!/usr/bin/env python3
"""LOG08 日报独立抽样核对脚本（只读，不回写任何业务数据，不落原始参数/原文）。

核对内容：
1. 生产审计日志原始前缀字节 SHA-256 与 manifest 一致（线上文件持续追加时前缀不变）；
2. 冻结脱敏副本与 manifest 一致、所有行均无 sql 字段；
3. 不导入 daily_report 逻辑，直接流式读生产原始前缀独立复算核心指标并与日报 JSON 比对；
4. 通过 docker exec psql（statement_timeout=20s + READ ONLY 事务）直接 SQL 复核工作台外层 bq / run / 反馈数；
5. 抽取 10 条具体原始审计记录（每日最慢 3 条 + 高耗业务失败 2 条）逐字段核对脱敏副本与日报慢榜引用。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import statistics
import subprocess
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

CST = ZoneInfo("Asia/Shanghai")


def parse_ts(s: str, default_tz=timezone.utc) -> datetime:
    """与 daily_report.parse_ts 统一：无时区字符串默认按 UTC（default_tz 可显式指定北京），小数秒归一到 6 位。"""
    s = str(s).strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    if " " in s and "T" not in s:
        s = s.replace(" ", "T", 1)
    head, dot, rest = s.partition(".")
    if dot:
        frac = ""
        tz = ""
        for i, ch in enumerate(rest):
            if ch.isdigit():
                frac += ch
            else:
                tz = rest[i:]
                break
        s = head + "." + frac[:6].ljust(6, "0") + tz
    dt = datetime.fromisoformat(s)
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=default_tz)


def pct(sorted_vals: list[float], q: float) -> float | None:
    if not sorted_vals:
        return None
    pos = (len(sorted_vals) - 1) * q
    lo = math.floor(pos)
    hi = math.ceil(pos)
    if lo == hi:
        return round(sorted_vals[lo], 2)
    return round(sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo), 2)


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def psql_ro_json(container: str, dbname: str, inner_sql: str) -> list:
    sql = f"SET statement_timeout='20s'; BEGIN TRANSACTION READ ONLY; SELECT row_to_json(t)::text FROM ({inner_sql}) t; COMMIT;"
    p = subprocess.run(
        ["docker", "exec", container, "psql", "-U", "postgres", "-d", dbname, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True, text=True, check=True, timeout=60,
    )
    return [json.loads(line) for line in p.stdout.splitlines() if line.startswith("{")]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--evidence-dir", default="/home/ai/mcp_log_design_20261227")
    ap.add_argument("--container", default="honghao-postgres")
    ap.add_argument("--dbname", default="honghao_production")
    ap.add_argument("--report-dir", default=None, help="日报 JSON 所在目录（默认 base/outputs；复核 r2 时传 r2/outputs）")
    ap.add_argument("--out", default=None)
    args = ap.parse_args(argv)
    base = Path(args.evidence_dir)
    report_dir = Path(args.report_dir) if args.report_dir else base / "outputs"
    manifest = json.loads((base / "inputs" / "input_manifest.json").read_text(encoding="utf-8"))

    # 1. 原始前缀哈希
    raw_path = Path(manifest["source_audit"]["path"])
    nbytes = int(manifest["source_audit"]["bytes_read_prefix"])
    h = hashlib.sha256()
    remaining = nbytes
    with raw_path.open("rb") as f:
        while remaining > 0:
            chunk = f.read(min(1024 * 1024, remaining))
            if not chunk:
                break
            h.update(chunk)
            remaining -= len(chunk)
    prefix_sha = h.hexdigest()
    prefix_ok = (prefix_sha == manifest["source_audit"]["sha256_of_exact_prefix_bytes"] and remaining == 0)

    # 2. 冻结副本哈希与无 sql 字段检查
    san_path = base / "inputs" / "mcp_audit_sanitized.jsonl"
    san_sha_ok = sha256_file(san_path) == manifest["files"]["mcp_audit_sanitized.jsonl"]["sha256"]
    san_rows_by_line: dict[int, dict] = {}
    san_has_sql_key = 0
    with san_path.open("r", encoding="utf-8") as f:
        for idx, line in enumerate(f):
            r = json.loads(line)
            if "sql" in r:
                san_has_sql_key += 1
            san_rows_by_line[idx] = r

    # 探针窗口（独立解析，±10 秒）
    pw = json.loads((base / "inputs" / "probe_traffic_windows.json").read_text(encoding="utf-8"))
    win_list = pw.get("windows", pw) if isinstance(pw, dict) else pw
    intervals = []
    for w in win_list:
        a = parse_ts(w["start"], default_tz=CST).timestamp() - 10.0
        b = parse_ts(w["end"], default_tz=CST).timestamp() + 10.0
        intervals.append((a, b))
    q09 = json.loads((base / "inputs" / "q_last_regression.json").read_text(encoding="utf-8"))
    q09_range = None
    if isinstance(q09, dict) and q09.get("started_at") and q09.get("finished_at"):
        # q_last_regression.json 的 started_at/finished_at 无时区，显式按北京时间解释
        q09_range = (parse_ts(q09["started_at"], default_tz=CST).timestamp() - 10.0, parse_ts(q09["finished_at"], default_tz=CST).timestamp() + 10.0)

    days = {"2026-12-25": {"raw_tc": [], "non_tool": 0, "raw_sql": 0, "other": 0, "selected": 0, "raw_line_idx": []},
            "2026-12-26": {"raw_tc": [], "non_tool": 0, "raw_sql": 0, "other": 0, "selected": 0, "raw_line_idx": []}}
    with raw_path.open("r", encoding="utf-8") as f:
        san_seq = 0
        for idx, line in enumerate(f):
            if not line.strip():
                continue
            try:
                r = json.loads(line)
            except json.JSONDecodeError:
                continue
            cur_san_seq = san_seq
            san_seq += 1
            try:
                d = parse_ts(r["ts"]).astimezone(CST).date().isoformat()
            except Exception:
                continue
            if d not in days:
                continue
            dbox = days[d]
            dbox["selected"] += 1
            m = r.get("method")
            if m == "tools/call":
                dbox["raw_tc"].append(r)
                dbox["raw_line_idx"].append(cur_san_seq)
            elif m:
                dbox["non_tool"] += 1
            elif r.get("tool") or "sql" in r:
                dbox["raw_sql"] += 1
            else:
                dbox["other"] += 1

    # 直接从 DB 只读 SQL 取业务查询区间（不依赖快照文件），用于独立核对区间重叠/区间外失败拆分
    usage_rows = psql_ro_json(args.container, args.dbname, "SELECT created_at, settled_at FROM ai_request_usage WHERE purpose='business_query'")
    bq_intervals_indep = []
    for u in usage_rows:
        a = parse_ts(u["created_at"]).timestamp()
        b = parse_ts(u["settled_at"]).timestamp() if u.get("settled_at") else a
        bq_intervals_indep.append((a - 0.05, b + 0.05))

    aggregate_checks = []
    record_checks = []
    for day, dbox in days.items():
        rep = json.loads((report_dir / f"log_daily_{day}_Asia_Shanghai.json").read_text(encoding="utf-8"))
        v = rep["volume_and_traffic"]
        fsec = rep["failures"]
        ssec = rep["slow_queries"]
        tcs = dbox["raw_tc"]
        # 独立判定 test_script，遵循证据优先级：显式头 > caller token 身份 > retry_no > 探针窗口(±10s)
        is_test = []
        probe_overlap_non_test = []
        for r in tcs:
            t = parse_ts(r["ts"]).timestamp()
            in_win = any(a <= t <= b for a, b in intervals) or (q09_range is not None and q09_range[0] <= t <= q09_range[1])
            hdr = r.get("x_traffic_class") or r.get("X-Traffic-Class") or r.get("traffic_class_header")
            caller = str(r.get("caller") or "")
            if hdr == "test_script":
                tflag = True
            elif hdr in ("human", "auto_followup", "retry"):
                tflag = False
            elif caller in ("ka-controlled-test", "mcp_selftest", "qcommon", "r4_bench", "w12_bench"):
                tflag = True
            elif caller == "laiyang-feedback-push":
                tflag = False  # token_identity auto_followup 优先于探针窗口 heuristic
            elif r.get("retry_no"):
                tflag = False
            else:
                tflag = in_win
            if in_win and not tflag:
                probe_overlap_non_test.append({"ts": r.get("ts"), "caller": caller, "reason": "caller_token_priority_over_probe_window"})
            is_test.append(bool(tflag))
        primary = [r for r, tflag in zip(tcs, is_test) if not tflag]
        tests = [r for r, tflag in zip(tcs, is_test) if tflag]
        durs = sorted(float(r["duration_ms"]) for r in primary if r.get("duration_ms") is not None)
        p_fail = sum(1 for r in primary if (not r.get("ok")) or (r.get("error_code") not in (None, "")) or (r.get("exc") not in (None, "")))
        t_fail = sum(1 for r in tests if (not r.get("ok")) or (r.get("error_code") not in (None, "")) or (r.get("exc") not in (None, "")))
        err_empty_str = sum(1 for r in tcs if r.get("error_code") == "")
        rid_present = sum(1 for r in tcs if r.get("request_id"))
        trace_present = sum(1 for r in tcs if r.get("trace_id"))

        # SQL 直接核对工作台外层 bq 与 run（不读脱敏快照文件）
        sql_rows = psql_ro_json(args.container, args.dbname, f"""
SELECT
  (SELECT count(*) FROM ai_business_queries b WHERE (b.queried_at AT TIME ZONE 'Asia/Shanghai')::date = DATE '{day}') AS bq_all,
  (SELECT count(DISTINCT b.run_id) FROM ai_business_queries b WHERE (b.queried_at AT TIME ZONE 'Asia/Shanghai')::date = DATE '{day}') AS bq_runs_all,
  (SELECT count(*) FROM ai_business_queries b WHERE (b.queried_at AT TIME ZONE 'Asia/Shanghai')::date = DATE '{day}' AND b.parameters->>'scope' IN ('crm','mes')) AS bq_crm_mes,
  (SELECT count(DISTINCT b.run_id) FROM ai_business_queries b WHERE (b.queried_at AT TIME ZONE 'Asia/Shanghai')::date = DATE '{day}' AND b.parameters->>'scope' IN ('crm','mes')) AS bq_runs_crm_mes,
  (SELECT count(*) FROM task_runs r WHERE (r.started_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date = DATE '{day}') AS runs_total,
  (SELECT COALESCE(sum(r.model_requests),0) FROM task_runs r WHERE (r.started_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date = DATE '{day}') AS model_requests_sum
""")
        sq = sql_rows[0]
        # 排除 dummy 字段，仅比对真实字段
        wb_rep = rep["redundancy_and_turns"]["workbench_outer_business_query_subset"]["outer_business_queries"]
        mr_rep = rep["redundancy_and_turns"]["model_rounds"]

        items = [
            ("tool_calls_total", len(tcs), v["tool_calls_total"]),
            ("non_tool_protocol_records", dbox["non_tool"], v["non_tool_protocol_records"]),
            ("raw_sql_sidecar_records", dbox["raw_sql"], v["raw_sql_sidecar_records_excluded_from_tool_calls"]),
            ("selected_all_kinds", dbox["selected"], v["selected_audit_records_all_kinds"]),
            ("primary_calls", len(primary), v["primary_population"]["calls"]),
            ("test_script_calls", len(tests), next(x["count"] for x in v["traffic_class_split"] if x["traffic_class"] == "test_script")),
            ("primary_duration_p50_ms", pct(durs, 0.50), ssec["overall_primary"]["p50"]),
            ("primary_duration_p95_ms", pct(durs, 0.95), ssec["overall_primary"]["p95"]),
            ("primary_duration_p99_ms", pct(durs, 0.99), ssec["overall_primary"]["p99"]),
            ("primary_duration_max_ms", round(max(durs), 2), ssec["overall_primary"]["max"]),
            ("primary_envelope_non_success_n", p_fail, fsec["envelope_non_success_numerator"]),
            ("test_envelope_non_success_n", t_fail, fsec["test_script_reference"]["envelope_non_success_numerator"]),
            ("trace_id_present_in_tools_call", trace_present, rep["redundancy_and_turns"]["mcp_trace_based"]["trace_linked_tool_calls"]),
            ("sql_bq_all_scopes", int(sq["bq_all"]), wb_rep["outer_business_queries_total"]),
            ("sql_bq_distinct_runs_all_scopes", int(sq["bq_runs_all"]), wb_rep["distinct_run_ids_with_bq"]),
            ("sql_bq_crm_mes_only", int(sq["bq_crm_mes"]), wb_rep["mcp_crm_mes_scopes_only"]["outer_business_queries_total"]),
            ("sql_bq_runs_crm_mes_only", int(sq["bq_runs_crm_mes"]), wb_rep["mcp_crm_mes_scopes_only"]["distinct_run_ids_with_bq"]),
            ("sql_task_runs_total", int(sq["runs_total"]), mr_rep["runs_denominator"]),
            ("sql_model_requests_sum", int(sq["model_requests_sum"]), mr_rep["model_requests_sum"]),
            # 不再写死 12/0 常数：改为日报新增的 token 优先级重叠计数字段 vs 原始审计直算 laiyang 落窗次数
            ("probe_window_overlap_auto_followup_token_priority", sum(
                1 for r in tcs if str(r.get("caller") or "") == "laiyang-feedback-push"
                and (any(a <= parse_ts(r["ts"]).timestamp() <= b for a, b in intervals) or (q09_range is not None and q09_range[0] <= parse_ts(r["ts"]).timestamp() <= q09_range[1]))
            ), v["probe_window_overlap_auto_followup_token_priority_count"]),
        ]
        overlap_prim = [r for r in primary if any(a <= parse_ts(r["ts"]).timestamp() <= b for a, b in bq_intervals_indep)]
        outside_prim = [r for r in primary if not any(a <= parse_ts(r["ts"]).timestamp() <= b for a, b in bq_intervals_indep)]
        ov_rep = fsec["workbench_interval_overlap_split"]["interval_overlap_primary"]
        out_rep = fsec["workbench_interval_overlap_split"]["outside_workbench_interval_primary"]
        items.extend([
            ("overlap_primary_calls", len(overlap_prim), ov_rep["denominator_primary_tool_calls"]),
            ("overlap_primary_envelope_non_success", sum(1 for r in overlap_prim if (not r.get("ok")) or (r.get("error_code") not in (None, "")) or (r.get("exc") not in (None, ""))), ov_rep["envelope_non_success_numerator"]),
            ("outside_primary_calls", len(outside_prim), out_rep["denominator_primary_tool_calls"]),
            ("outside_primary_envelope_non_success", sum(1 for r in outside_prim if (not r.get("ok")) or (r.get("error_code") not in (None, "")) or (r.get("exc") not in (None, ""))), out_rep["envelope_non_success_numerator"]),
            ("primary_business_envelope_rejection", sum(1 for r in primary if bool(r.get("ok")) and (r.get("error_code") not in (None, "")) and r.get("exc") in (None, "")), fsec["business_envelope_rejection"]["numerator"]),
            ("primary_exception_failure", sum(1 for r in primary if (not r.get("ok")) or (r.get("exc") not in (None, ""))), fsec["exception_failure"]["numerator"]),
        ])
        # 指定单工具 P95 独立核对
        for tool_name in ("crm_query_view", "crm_ask_metric", "crm_resolve_product"):
            tvals = sorted(float(r["duration_ms"]) for r in primary if r.get("tool") == tool_name and r.get("duration_ms") is not None)
            trow = next((x for x in ssec["by_tool"] if x.get("group") == tool_name), None)
            if trow is not None and tvals:
                items.append((f"{tool_name}_count", len(tvals), trow["count"]))
                items.append((f"{tool_name}_p95_ms", pct(tvals, 0.95), trow["p95"]))

        for name, independent, reported in items:
            ok = (abs(independent - reported) < 1e-6) if isinstance(reported, (int, float)) and isinstance(independent, (int, float)) else independent == reported
            aggregate_checks.append({"day": day, "metric": name, "independent_value": independent, "daily_report_value": reported, "match": bool(ok)})

        # 10 条具体记录核对：每日最慢 3 条 + 高耗业务失败 2 条
        indexed = list(zip(dbox["raw_line_idx"], tcs))
        by_dur = sorted(indexed, key=lambda pair: (-(float(pair[1].get("duration_ms") or 0)), str(pair[1].get("ts"))))
        failed_by_dur = sorted(
            [pair for pair in indexed if (not pair[1].get("ok")) or pair[1].get("error_code") not in (None, "")],
            key=lambda pair: (-(float(pair[1].get("duration_ms") or 0)), str(pair[1].get("ts"))),
        )
        chosen = by_dur[:3] + failed_by_dur[:2]
        top10_refs = {x.get("legacy_request_id"): x for x in ssec["slowest_top10"]}
        for line_idx, raw_r in chosen:
            san_r = san_rows_by_line.get(line_idx)
            raw_no_sql = {k: v for k, v in raw_r.items() if k != "sql"}
            fields_equal = (san_r is not None and san_r == raw_no_sql)
            dur_match = float(raw_r.get("duration_ms")) == float(san_r.get("duration_ms")) if san_r else False
            t10 = top10_refs.get(raw_r.get("request_id")) if raw_r.get("request_id") else None
            record_checks.append({
                "day": day,
                "raw_file_line_index_0based": line_idx,
                "ts": raw_r.get("ts"),
                "server": raw_r.get("server"),
                "tool": raw_r.get("tool"),
                "duration_ms": raw_r.get("duration_ms"),
                "ok": raw_r.get("ok"),
                "error_code": raw_r.get("error_code"),
                "caller": raw_r.get("caller"),
                "legacy_request_id": raw_r.get("request_id"),
                "trace_id": raw_r.get("trace_id"),
                "raw_vs_sanitized_equal_except_sql": fields_equal,
                "duration_matches_sanitized": dur_match,
                "in_report_slowest_top10": t10 is not None,
                "report_top10_duration_match": (float(t10["duration_ms"]) == float(raw_r["duration_ms"])) if t10 else None,
            })

    extra_sql = psql_ro_json(args.container, args.dbname, """
SELECT
 (SELECT count(*) FROM answer_feedback) AS feedback_current_rows,
 (SELECT count(*) FROM conversation_messages WHERE role='user' AND submission_receipt IS NOT NULL) AS accepted_user_messages_all,
 (SELECT count(*) FROM task_runs WHERE context_id IS NULL) AS retired_runs_all,
 (SELECT count(*) FROM authorization_audit_events) AS authorization_audit_rows
""")
    out = {
        "schema_version": "log08-spotcheck.v1",
        "raw_prefix_bytes": nbytes,
        "raw_prefix_sha256": prefix_sha,
        "raw_prefix_sha256_matches_manifest": prefix_ok,
        "sanitized_file_sha256_matches_manifest": san_sha_ok,
        "sanitized_rows_missing_sql_key_count": len(san_rows_by_line),
        "sanitized_rows_containing_sql_key": san_has_sql_key,
        "aggregate_checks_total": len(aggregate_checks),
        "aggregate_checks_matched": sum(1 for c in aggregate_checks if c["match"]),
        "aggregate_checks": aggregate_checks,
        "record_spotchecks_total": len(record_checks),
        "record_spotchecks_all_fields_matched": sum(1 for c in record_checks if c["raw_vs_sanitized_equal_except_sql"] and c["duration_matches_sanitized"]),
        "record_spotchecks": record_checks,
        "additional_db_counts": extra_sql[0] if extra_sql else {},
        "notes": [
            "原始审计逐行字段比对在内存完成；本输出只写标量审计字段与计数，不写 sql 原文、参数值、手机号或 token。",
            "SQL 查询均在 SET statement_timeout='20s' 与 BEGIN TRANSACTION READ ONLY 内执行。",
            "日报 selected_all 按 ts/request_id/tool 排序后计算相邻重复；本脚本独立核对总量、分位数、失败与 SQL 计数。",
        ],
    }
    out["all_passed"] = (
        prefix_ok and san_sha_ok and san_has_sql_key == 0
        and out["aggregate_checks_matched"] == out["aggregate_checks_total"]
        and out["record_spotchecks_all_fields_matched"] == out["record_spotchecks_total"]
    )
    out_path = Path(args.out) if args.out else base / "outputs" / "spotcheck_verification.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    summary = {k: v for k, v in out.items() if k not in ("aggregate_checks", "record_spotchecks")}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if out["all_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
