#!/usr/bin/env python3
"""LOG08 问数分析日报：MCP 审计 JSONL + 可选工作台脱敏快照 -> 脱敏 JSON + Markdown。

仅标准库。默认自然日时区 Asia/Shanghai。主指标默认剔除 traffic_class == test_script，
test_script、auto_followup、human、retry、unknown 均单列并给出各自分母。
"""
from __future__ import annotations

import argparse
import bisect
import hashlib
import json
import math
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable
from zoneinfo import ZoneInfo

_HERE = Path(__file__).resolve()
for _cand in (HERE := _HERE.parent, *_HERE.parents):
    if (_cand / "api" / "log_observability" / "__init__.py").is_file():
        sys.path.insert(0, str(_cand))
        break
    if (_cand / "lib" / "api" / "log_observability" / "__init__.py").is_file():
        sys.path.insert(0, str(_cand / "lib"))
        break

from api.log_observability.redaction import Redactor, sanitize_params  # noqa: E402
from api.log_observability.schemas import build_business_log, classify_error, compute_business_ok  # noqa: E402
from api.log_observability.traffic import classify_traffic  # noqa: E402


def parse_ts(value: str) -> datetime:
    s = str(value).strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    if " " in s and "T" not in s:
        s = s.replace(" ", "T", 1)
    # Python 3.10 fromisoformat 仅接受 3 或 6 位小数秒，统一补齐/截断到 6 位。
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
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def percentile(sorted_vals: list[float], q: float) -> float | None:
    """线性插值分位数（等价 numpy 默认 method='linear'）：index=(n-1)*q。"""
    if not sorted_vals:
        return None
    if len(sorted_vals) == 1:
        return round(float(sorted_vals[0]), 2)
    pos = (len(sorted_vals) - 1) * q
    lo, hi = math.floor(pos), math.ceil(pos)
    val = sorted_vals[lo] if lo == hi else sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)
    return round(val, 2)


def dist_stats(values: Iterable[float]) -> dict[str, Any]:
    vals = sorted(float(v) for v in values if v is not None)
    n = len(vals)
    return {
        "count": n,
        "mean": round(math.fsum(vals) / n, 2) if n else None,
        "p50": percentile(vals, 0.50),
        "p95": percentile(vals, 0.95),
        "p99": percentile(vals, 0.99),
        "max": round(max(vals), 2) if vals else None,
    }


def _ratio(n: int | float, d: int | float) -> float | None:
    return round(n / d, 6) if d else None


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _load_windows(path: Path | None) -> list[dict[str, Any]]:
    if not path:
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    return data.get("windows", []) if isinstance(data, dict) else data


def _load_registry_ids(path: Path | None) -> tuple[set[str], str | None]:
    if not path:
        return set(), None
    data = json.loads(path.read_text(encoding="utf-8"))
    ms = data.get("metrics", data)
    if isinstance(ms, dict):
        ids = set(ms.keys())
    else:
        ids = {str(x.get("metric_id") or x.get("id")) for x in ms}
    return ids, data.get("version")


def _params_of(r: dict[str, Any]) -> dict[str, Any] | None:
    for key in ("params", "arguments"):
        if isinstance(r.get(key), dict):
            return r[key]
    ps = r.get("param_summary")
    # 已脱敏 param_summary 不反向用于业务字段原文提取；仅记录存在性
    return None


def _norm_outer_bq(p: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    scope = str(p.get("scope") or "unknown")
    resource = str(p.get("resource") or "unknown")
    if p.get("args_params_digest"):
        return f"{scope}_{resource}", {"args_params_digest": p["args_params_digest"]}
    args = p.get("arguments") if isinstance(p.get("arguments"), dict) else {}
    return f"{scope}_{resource}", {"resource": resource, "arguments": args, "outer_scope": scope}


def _repeat_stats(groups: dict[str, list[tuple[str, str]]]) -> dict[str, Any]:
    """groups 中每组已按时间排序；仅对签名非空且已知的项计算重复。相邻未知项打断相邻判断。"""
    total = extra_repeat = adjacent_extra = traces_with_repeat = adjacent_traces = 0
    for items in groups.values():
        counts: Counter[tuple[str, str]] = Counter()
        prev_sig = object()
        prev_was_known = False
        local_extra = local_adj = 0
        for tool, sig in items:
            total += 1
            if not sig:
                prev_was_known = False
                prev_sig = object()
                continue
            pair = (tool, sig)
            counts[pair] += 1
            if counts[pair] > 1:
                extra_repeat += 1
                local_extra += 1
            if prev_was_known and pair == prev_sig:
                adjacent_extra += 1
                local_adj += 1
            prev_sig, prev_was_known = pair, True
        if local_extra:
            traces_with_repeat += 1
        if local_adj:
            adjacent_traces += 1
    return {
        "units_total": total,
        "extra_repeat_calls": extra_repeat,
        "extra_repeat_ratio": _ratio(extra_repeat, total),
        "adjacent_extra_repeat_calls": adjacent_extra,
        "adjacent_extra_repeat_ratio": _ratio(adjacent_extra, total),
        "units_with_repeat": traces_with_repeat,
        "units_with_adjacent_repeat": adjacent_traces,
    }


def build_report(
    *,
    records_by_file: list[tuple[Path, list[dict[str, Any]], int]],
    report_date: str,
    tz_name: str,
    redactor: Redactor,
    probe_windows: list[dict[str, Any]] | None = None,
    q09_window: tuple[str, str] | None = None,
    registry_ids: set[str] | None = None,
    registry_version: str | None = None,
    workbench_snapshot: dict[str, Any] | None = None,
    snapshot_input_files: list[Path] | None = None,
    link_workbench_intervals: bool = True,
) -> dict[str, Any]:
    tz = ZoneInfo(tz_name)
    d0 = datetime.fromisoformat(report_date).replace(tzinfo=tz)
    d1 = d0 + timedelta(days=1)
    t0, t1 = d0.timestamp(), d1.timestamp()

    wins: list[tuple[Any, Any]] = []
    for w in (probe_windows or []):
        try:
            a, b = parse_ts(w["start"]), parse_ts(w["end"])
            if a.tzinfo is None:
                a = a.replace(tzinfo=tz)
            if b.tzinfo is None:
                b = b.replace(tzinfo=tz)
            wins.append((a.astimezone(timezone.utc), b.astimezone(timezone.utc)))
        except (KeyError, ValueError, TypeError):
            continue
    if q09_window:
        try:
            a, b = datetime.fromisoformat(q09_window[0]), datetime.fromisoformat(q09_window[1])
            if a.tzinfo is None:
                a = a.replace(tzinfo=tz)
            if b.tzinfo is None:
                b = b.replace(tzinfo=tz)
            wins.append((a.astimezone(timezone.utc), b.astimezone(timezone.utc)))
        except ValueError:
            pass

    # 工作台 business_query 区间（用于量化 MCP 调用落入工作台读取窗口的比例/上界）
    bq_intervals: list[tuple[float, float]] = []
    snap = workbench_snapshot or {}
    for u in snap.get("business_query_usage", []):
        try:
            a = parse_ts(u["created_at"]).timestamp()
            b = parse_ts(u["settled_at"]).timestamp() if u.get("settled_at") else a
            bq_intervals.append((a, b))
        except (KeyError, ValueError, TypeError):
            continue

    selected_all: list[dict[str, Any]] = []
    for _, rows, _bad in records_by_file:
        for r in rows:
            try:
                ts = parse_ts(r["ts"]).timestamp()
            except (KeyError, ValueError, TypeError):
                continue
            if t0 <= ts < t1:
                selected_all.append(r)
    selected_all.sort(key=lambda r: (parse_ts(r["ts"]).timestamp(), str(r.get("request_id") or ""), str(r.get("tool") or "")))

    tool_calls = [r for r in selected_all if r.get("method") == "tools/call"]
    non_tool = [r for r in selected_all if r.get("method") and r.get("method") != "tools/call"]
    raw_sidecar = [r for r in selected_all if not r.get("method") and (r.get("tool") or "sql" in r)]
    other_recs = len(selected_all) - len(tool_calls) - len(non_tool) - len(raw_sidecar)

    work: list[dict[str, Any]] = []
    tc_counts: Counter[str] = Counter()
    tc_source_counts: Counter[str] = Counter()
    rule_counts: Counter[str] = Counter()
    interval_cover = Counter()
    probe_overlap_auto_n = 0
    for r in tool_calls:
        ts_epoch = parse_ts(r["ts"]).timestamp()
        linked = False
        if link_workbench_intervals and bq_intervals:
            cover = sum(1 for a, b in bq_intervals if a - 0.05 <= ts_epoch <= b + 0.05)
            interval_cover[str(cover) if cover <= 2 else "3+"] += 1
            linked = cover >= 1
        decision = classify_traffic(r, probe_windows=wins, workbench_linked=linked)
        tc_counts[decision.traffic_class] += 1
        tc_source_counts[decision.traffic_class_source] += 1
        rule_counts[decision.rule] += 1
        p = _params_of(r)
        biz = build_business_log(
            server=str(r.get("server") or ""), tool=str(r.get("tool") or ""), params=p,
            trace=None, hasher=redactor, registry_metrics=registry_ids or set(), ts=str(r.get("ts") or ""),
        )
        summary = None
        sig = None
        if isinstance(p, dict):
            summary = biz["param_summary"]
            sig = summary["params_digest"]
        dur = r.get("duration_ms")
        try:
            dur = float(dur) if dur is not None else None
        except (TypeError, ValueError):
            dur = None
        in_probe_win = any(a.timestamp() - 10.0 <= ts_epoch <= b.timestamp() + 10.0 for a, b in wins)
        if in_probe_win and decision.rule == "workflow_automation_token":
            probe_overlap_auto_n += 1
        has_error_code = r.get("error_code") is not None and str(r.get("error_code")) != ""
        has_exc = r.get("exc") is not None and str(r.get("exc")) != ""
        exception_failure = (not bool(r.get("ok"))) or has_exc
        envelope_rejection = (not exception_failure) and has_error_code
        work.append({
            "r": r, "ts_epoch": ts_epoch, "traffic": decision.to_dict(), "biz": biz,
            "duration_ms": dur, "params_summary": summary, "sig": sig,
            "interval_overlap": linked, "in_probe_window": in_probe_win,
            "envelope_non_success": not compute_business_ok(r.get("ok"), r.get("error_code"), r.get("exc")),
            "business_envelope_rejection": envelope_rejection,
            "exception_failure": exception_failure,
            "transport_failed": not bool(r.get("ok")),
        })

    primary = [w for w in work if w["traffic"]["traffic_class"] != "test_script"]
    tests = [w for w in work if w["traffic"]["traffic_class"] == "test_script"]
    n_tool = len(tool_calls)
    n_primary = len(primary)

    # ① 调用量与流量
    method_counts = Counter(str(r.get("method")) for r in non_tool)
    volume = {
        "denominator": "当天时区内 method == 'tools/call' 的审计记录数（不含非工具协议帧与 mes_query_sql 裸 SQL 侧车记录）",
        "selected_audit_records_all_kinds": len(selected_all),
        "tool_calls_total": n_tool,
        "non_tool_protocol_records": len(non_tool),
        "non_tool_method_top": [{"method": k, "count": v} for k, v in method_counts.most_common(15)],
        "non_tool_to_tool_ratio": _ratio(len(non_tool), n_tool),
        "raw_sql_sidecar_records_excluded_from_tool_calls": len(raw_sidecar),
        "other_unclassified_records": other_recs,
        "traffic_class_split": [
            {"traffic_class": c, "count": tc_counts[c], "share_of_tool_calls": _ratio(tc_counts[c], n_tool)}
            for c in ("human", "auto_followup", "test_script", "retry", "unknown")
        ],
        "traffic_source_split": [
            {"traffic_class_source": s, "count": tc_source_counts[s], "share_of_tool_calls": _ratio(tc_source_counts[s], n_tool)}
            for s in ("explicit_header", "token_identity", "client_ua", "heuristic", "unknown")
        ],
        "traffic_rule_split": [{"rule": k, "count": v} for k, v in rule_counts.most_common()],
        "workbench_bq_interval_overlap_of_tool_calls": {
            "covered_by_any_interval": sum(v for k, v in interval_cover.items() if k != "0"),
            "multi_interval_overlap": interval_cover.get("2", 0) + interval_cover.get("3+", 0),
            "note": "仅为时间区间重叠上界；无 trace_id/session_id 不能证明该 MCP 调用属于某个 run。",
        },
        "primary_population": {
            "definition": "traffic_class != 'test_script'（human/auto_followup/retry/unknown 均保留，unknown 不冒充真人）",
            "calls": n_primary,
            "share_of_tool_calls": _ratio(n_primary, n_tool),
            "strict_non_human_only_check": "human 主类中 source=heuristic（工作台区间重叠上界）数量=" + str(sum(1 for w in primary if w["traffic"]["traffic_class"] == "human" and w["traffic"]["traffic_class_source"] == "heuristic")),
        },
        "probe_windows_loaded": len(wins),
        "probe_window_overlap_auto_followup_token_priority_count": probe_overlap_auto_n,
    }

    # ② Top-N：只写实际列出项数与明确分母
    intent_c = Counter(w["biz"]["business_intent"] for w in primary)
    metric_c = Counter(w["biz"]["metric_id"] for w in primary if w["biz"]["metric_id"])
    known_metric_n = sum(metric_c.values())
    top_intent_n = min(10, len(intent_c))
    top_metric_n = min(10, len(metric_c))
    top_n = {
        "top_business_intents": {
            "requested_top_n": 10, "listed_item_count": top_intent_n,
            "denominator_primary_tool_calls": n_primary, "known_intent_denominator": n_primary - intent_c.get("unknown", 0),
            "items": [{"business_intent": k, "count": v, "share_of_primary_calls": _ratio(v, n_primary)} for k, v in sorted(intent_c.items(), key=lambda kv: (-kv[1], kv[0]))[:10]],
            "note": "Top 列表仅表示实际列出的标签项数，不代表覆盖了多少独立业务；unknown 单列在分母内。",
        },
        "top_metric_ids": {
            "requested_top_n": 10, "listed_item_count": top_metric_n,
            "denominator_primary_tool_calls": n_primary, "denominator_known_metric_primary_calls": known_metric_n,
            "items": [{"metric_id": k, "count": v, "share_of_primary_calls": _ratio(v, n_primary)} for k, v in sorted(metric_c.items(), key=lambda kv: (-kv[1], kv[0]))[:10]],
            "unavailable_reason": "现网 MCP 审计不记录工具参数 metric_id，且工作台外层 resource 不展开 ask_metric 参数时，MCP 单侧无法列出真实指标 ID。" if not known_metric_n else None,
        },
        "unknown_intent_count_primary": intent_c.get("unknown", 0),
        "unknown_intent_share_primary": _ratio(intent_c.get("unknown", 0), n_primary),
        "registry_version_loaded": registry_version,
        "registry_metric_count_loaded": len(registry_ids or set()),
    }

    # ③ 慢查询
    def _group_latency(key_fn) -> list[dict[str, Any]]:
        groups: dict[str, list[float]] = defaultdict(list)
        for w in primary:
            if w["duration_ms"] is not None:
                groups[str(key_fn(w))].append(w["duration_ms"])
        out = [{"group": k, **dist_stats(v), "missing_duration_count": sum(1 for w in primary if str(key_fn(w)) == k and w["duration_ms"] is None)} for k, v in groups.items()]
        return sorted(out, key=lambda x: (-x["count"], x["group"]))

    slow_sorted = sorted(primary, key=lambda w: (-(w["duration_ms"] if w["duration_ms"] is not None else -1), w["ts_epoch"]))
    top10 = []
    for w in slow_sorted[:10]:
        r = w["r"]
        ref = hashlib.sha256(f"{r.get('ts')}|{r.get('request_id')}|{r.get('tool')}".encode()).hexdigest()[:16]
        top10.append({
            "trace_id": w["biz"]["trace_id"],  # 旧审计恒为 None，绝不拿 request_id 冒充
            "trace_id_available": bool(w["biz"]["trace_id"]),
            "legacy_request_id": r.get("request_id"),
            "record_ref_hash_prefix": ref,
            "server": r.get("server"), "tool": r.get("tool"), "duration_ms": w["duration_ms"],
            "business_intent": w["biz"]["business_intent"], "error_code": r.get("error_code"),
            "traffic_class": w["traffic"]["traffic_class"],
            "param_summary": w["params_summary"] if w["params_summary"] is not None else {"status": "params_not_logged_in_legacy_mcp_audit"},
        })
    slow = {
        "population": "primary（非 test_script 的 tools/call）",
        "duration_denominator_note": "各统计项 count 为有 duration_ms 的调用数；分位数采用线性插值 (n-1)*q。",
        "overall_primary": dist_stats([w["duration_ms"] for w in primary]),
        "test_script_separate_reference": dist_stats([w["duration_ms"] for w in tests]),
        "by_tool": _group_latency(lambda w: w["r"].get("tool") or "<none>"),
        "by_business_intent": _group_latency(lambda w: w["biz"]["business_intent"]),
        "slowest_top10": top10,
        "slowest_top10_actual_count": len(top10),
    }

    # ④ 信封非成功与异常拆分：不将参数守卫拒绝统称系统故障或真人业务失败
    GUARD_CATEGORIES = {"parameter_rejected", "permission_denied", "rate_limited"}

    def _failure_box(items: list[dict[str, Any]]) -> dict[str, Any]:
        n = len(items)
        env_n = sum(1 for w in items if w["business_envelope_rejection"])
        exc_n = sum(1 for w in items if w["exception_failure"])
        non_n = sum(1 for w in items if w["envelope_non_success"])
        assert env_n + exc_n == non_n  # 两类互斥且完备
        return {
            "denominator_primary_tool_calls": n,
            "envelope_non_success_numerator": non_n,
            "envelope_non_success_rate": _ratio(non_n, n),
            "business_envelope_rejection_numerator": env_n,
            "business_envelope_rejection_rate": _ratio(env_n, n),
            "exception_failure_numerator": exc_n,
            "exception_failure_rate": _ratio(exc_n, n),
        }

    pbox = _failure_box(primary)
    env_fail = pbox["business_envelope_rejection_numerator"]
    non_fail = pbox["envelope_non_success_numerator"]
    tr_fail = sum(1 for w in primary if w["transport_failed"])
    err_c: Counter[str] = Counter()
    cat_c: Counter[str] = Counter()
    for w in primary:
        if w["envelope_non_success"]:
            r = w["r"]
            code = str(r.get("error_code") or ("EXC:" + str(r.get("exc")) if r.get("exc") else "UNKNOWN_FAILURE_NO_CODE"))
            err_c[code] += 1
            cat_c[classify_error(r.get("error_code"), r.get("exc"), bool(r.get("ok")))] += 1
    err_cat_for_code = {code: classify_error(code if not code.startswith("EXC:") else None, code[4:] if code.startswith("EXC:") else None, False) for code in err_c}
    pcat = cat_c.get("parameter_rejected", 0)
    pperm = pcat + cat_c.get("permission_denied", 0)
    t_ref = _failure_box(tests)
    overlap_primary = [w for w in primary if w["interval_overlap"]]
    outside_primary = [w for w in primary if not w["interval_overlap"]]
    failures = {
        "metric_label": "工具返回信封非成功码分布（含参数守卫主动拒绝）",
        "population": "primary（非 test_script 的 tools/call；含大量未识别直连与脚本流量，不等于真人业务失败率）",
        **pbox,
        "business_envelope_rejection": {
            "definition": "ok=true 且 error_code 非空（工具正常返回信封但带守卫拒绝/业务拒绝码）",
            "numerator": env_fail,
            "rate_of_primary": _ratio(env_fail, n_primary),
            "share_of_envelope_non_success": _ratio(env_fail, non_fail),
        },
        "exception_failure": {
            "definition": "ok=false 或 exc 非空（调用链抛异常或取消中断）",
            "numerator": pbox["exception_failure_numerator"],
            "rate_of_primary": _ratio(pbox["exception_failure_numerator"], n_primary),
            "share_of_envelope_non_success": _ratio(pbox["exception_failure_numerator"], non_fail),
        },
        "transport_or_exception_failed_numerator": tr_fail,
        "transport_or_exception_failure_rate": _ratio(tr_fail, n_primary),
        "note": "现网 ok 只代表未抛异常，参数/口径守卫主动拒绝也返回 ok=true 且 error_code 非空；该指标不是真人业务失败率，也不是系统故障率。",
        "workbench_interval_overlap_split": {
            "estimation_method_and_error_boundary": (
                "区间取自 ai_request_usage(purpose=business_query) 的 [created_at-0.05s, COALESCE(settled_at,created_at)+0.05s]，"
                "±0.05s 为时钟/落库精度容差。边界误差来源：settled_at 是工作台完成落库时间，run 尾部异步或区间外紧接着发起的 MCP 调用可能落在区间外；"
                "反之外部直连脚本恰在工作台查询进行期间执行会被计入重叠。故重叠子集不等于已证实真人、非重叠子集也不等于纯非真人，"
                "且时间重叠无 trace_id/session_id 绑定，不能当精确真人标签。"
            ),
            "interval_overlap_primary": _failure_box(overlap_primary),
            "outside_workbench_interval_primary": _failure_box(outside_primary),
        },
        "guard_rejection_summary": {
            "guard_categories": sorted(GUARD_CATEGORIES),
            "parameter_rejected_count": pcat,
            "parameter_rejected_share_of_envelope_non_success": _ratio(pcat, non_fail),
            "parameter_plus_permission_rejected_count": pperm,
            "parameter_plus_permission_share_of_envelope_non_success": _ratio(pperm, non_fail),
            "note": "parameter_rejected（参数/日期/维度口径守卫主动拒绝）与 permission_denied 属预期守卫拒绝，不能统称系统故障。",
        },
        "by_error_code": [
            {
                "error_code": k, "error_category": err_cat_for_code[k],
                "is_guard_rejection": err_cat_for_code[k] in GUARD_CATEGORIES,
                "count": v, "rate_of_primary_denominator": _ratio(v, n_primary),
                "share_of_envelope_non_success": _ratio(v, non_fail),
            }
            for k, v in sorted(err_c.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        "by_error_category": [
            {
                "error_category": k, "is_guard_rejection": k in GUARD_CATEGORIES,
                "count": v, "rate_of_primary_denominator": _ratio(v, n_primary),
                "share_of_envelope_non_success": _ratio(v, non_fail),
            }
            for k, v in sorted(cat_c.items(), key=lambda kv: (-kv[1], kv[0]))
        ],
        "test_script_reference": t_ref,
        "comparability_warning": (
            "两日 primary 分母测试剔除口径不同（12-25 探针 sidecar 尚未上线 test_script=0，12-26 剔除 508 次测试），"
            "且 unknown 占 primary 分母 12-25 为 87.63%（4,096/4,674）、12-26 为 92.22%（4,989/5,410），"
            "故两日信封非成功率不可直接对比趋势、不能得出服务质量劣化结论。"
        ),
    }
    # ⑤ 重复与模型轮次：MCP 单侧（trace）与工作台 run 子集严格分开
    by_trace: dict[str, list[tuple[str, str]]] = defaultdict(list)
    legacy_tool_seq: dict[str, list[tuple[str, str]]] = defaultdict(list)
    trace_param_known_calls = 0
    missing_sig_calls = 0
    for w in work:  # MCP trace 指标报告全量工具调用（另给分母），不用 trace 的记录单列缺口
        tid = w["r"].get("trace_id")
        if tid:
            by_trace[str(tid)].append((str(w["r"].get("tool") or ""), w["sig"] or ""))
            if w["sig"]:
                trace_param_known_calls += 1
            else:
                missing_sig_calls += 1
        # 旧日志相邻同工具代理（只按 caller+server 时间流近似，不是参数重复）
        legacy_tool_seq[f"{w['r'].get('server')}|{w['r'].get('caller')}"].append((str(w["r"].get("tool") or ""), "same_tool_only"))

    trace_repeat = _repeat_stats(by_trace)
    trace_repeat.update({
        "trace_linked_tool_calls": sum(len(v) for v in by_trace.values()),
        "distinct_trace_ids": len(by_trace),
        "calls_with_trace_id_but_missing_params_digest": missing_sig_calls,
        "calls_missing_trace_id": n_tool - sum(len(v) for v in by_trace.values()),
        "extra_repeat_ratio_of_trace_linked_calls": _ratio(trace_repeat["extra_repeat_calls"], sum(len(v) for v in by_trace.values())),
        "same_tool_only_adjacent_proxy_not_param_repeat": _repeat_stats(legacy_tool_seq),
        "legacy_limitation": "旧审计 request_id 是每次请求随机生成，不能当 trace_id 聚合同一提问；无参数摘要时不能计算真参数重复率。",
    })

    wb_section: dict[str, Any] = {"available": False, "reason": "未提供工作台脱敏快照"}
    model_section: dict[str, Any] = {
        "mcp_single_side_status": "MCP 单侧可见指标中不包含模型轮次：mcp_audit.log 没有模型调用或 turn 关联字段。",
        "workbench_model_rounds_available": False,
    }
    if workbench_snapshot:
        bqs = []
        for b in snap.get("business_queries", []):
            try:
                if t0 <= parse_ts(b["queried_at"]).timestamp() < t1:
                    bqs.append(b)
            except (KeyError, ValueError, TypeError):
                pass
        bqs.sort(key=lambda b: (parse_ts(b["queried_at"]).timestamp(), int(b.get("_order") or 0)))
        runs = [r for r in snap.get("task_runs", []) if r.get("started_at") and t0 <= parse_ts(r["started_at"]).timestamp() < t1]

        def _outer_stats(subset: list[dict[str, Any]]) -> dict[str, Any]:
            groups: dict[str, list[tuple[str, str]]] = defaultdict(list)
            run_outer: Counter[str] = Counter()
            res_c: Counter[str] = Counter()
            for b in subset:
                rid = str(b.get("run_id") or "<none>")
                tool, p2 = _norm_outer_bq(b.get("parameters") or {})
                sig = (p2.get("args_params_digest") if isinstance(p2, dict) and p2.get("args_params_digest") else None) or sanitize_params(p2, redactor)["params_digest"]
                groups[rid].append((tool, sig))
                run_outer[rid] += 1
                res_c[f"{(b.get('parameters') or {}).get('scope')}/{(b.get('parameters') or {}).get('resource')}"] += 1
            outer_dist_all_runs = [sum(1 for b in subset if str(b.get("run_id")) == str(r["id"])) for r in runs]
            runs_with_bq = [r for r in runs if run_outer.get(str(r["id"]), 0) > 0]
            outer_dist_bq_runs = [run_outer[str(r["id"])] for r in runs_with_bq]
            st = _repeat_stats(groups)
            st.update({
                "outer_business_queries_total": len(subset),
                "distinct_run_ids_with_bq": len(run_outer),
                "runs_on_day_total_for_distribution": len(runs),
                "calls_per_run_all_runs_including_zero": dist_stats(outer_dist_all_runs),
                "calls_per_run_only_runs_with_bq": dist_stats(outer_dist_bq_runs),
                "top_outer_resources": [{"resource": k, "count": v} for k, v in res_c.most_common(12)],
            })
            return st

        rep = _outer_stats(bqs)
        rep.update({
            "scope": "工作台外层 ai_business_queries（一次 business_query 可扇出多次 MCP 调用，不等同 MCP tools/call 数）",
            "mcp_fanout_ratio_note": "MCP tools/call 总数与工作台外层 bq 总数之比见下方比值；跨调用者混合流量下该比值不是单问扇出精确值。",
            "mcp_tool_calls_divided_by_workbench_outer_bq": _ratio(n_tool, len(bqs)),
            "scope_caveat": "上方汇总含 airesults 等非 MCP scope（见 top_outer_resources）；仅 crm/mes 两个 MCP scope 的子集见 mcp_crm_mes_scopes_only。",
            "mcp_crm_mes_scopes_only": _outer_stats([b for b in bqs if (b.get("parameters") or {}).get("scope") in ("crm", "mes")]),
        })
        wb_section = {"available": True, "outer_business_queries": rep}

        mr_vals = [float(r.get("model_requests") or 0) for r in runs]
        mnet_vals = [float(r.get("model_network_ms") or 0) for r in runs]
        e2e_vals = []
        for r in runs:
            if r.get("ended_at"):
                e2e_vals.append((parse_ts(r["ended_at"]) - parse_ts(r["started_at"])).total_seconds() * 1000.0)
        sum_mnet = math.fsum(mnet_vals)
        sum_e2e = math.fsum(e2e_vals)
        model_section.update({
            "workbench_model_rounds_available": True,
            "source": "task_runs.model_requests / model_network_ms / started_at / ended_at（run 起点当天本地时间，含 0 调用 run）",
            "runs_denominator": len(runs),
            "model_requests_sum": int(sum(mr_vals)),
            "model_requests_per_run": dist_stats(mr_vals),
            "model_network_ms_per_run": dist_stats(mnet_vals),
            "run_e2e_ms_per_run": dist_stats(e2e_vals),
            "aggregate_model_network_ms_sum": round(sum_mnet, 2),
            "aggregate_run_e2e_ms_sum_over_ended_runs": round(sum_e2e, 2),
            "model_network_to_e2e_time_ratio_note": "分子为 model_network_ms 累加、分母为有 ended_at run 的墙钟累加；排队/非模型间隔在剩余项中。",
            "aggregate_model_network_over_e2e": _ratio(sum_mnet, sum_e2e),
        })

    input_files = []
    for p, rows, bad in records_by_file:
        ts_list = []
        for r in rows:
            try:
                ts_list.append(r["ts"])
            except KeyError:
                pass
        input_files.append({
            "name": p.name, "sha256": _sha256_file(p), "records_loaded": len(rows), "malformed_lines": bad,
            "min_ts_utc": min(ts_list) if ts_list else None, "max_ts_utc": max(ts_list) if ts_list else None,
        })
    for p in (snapshot_input_files or []):
        if p and p.exists():
            input_files.append({"name": p.name, "sha256": _sha256_file(p), "kind": "metadata_snapshot_or_window_sidecar"})

    return {
        "schema_version": "log-daily-report.v1",
        "meta": {
            "date_local": report_date, "timezone": tz_name,
            "window_start": d0.isoformat(), "window_end_exclusive": d1.isoformat(),
            "primary_excludes": ["test_script"],
            "pseudonym_key_version": redactor.key_version,
            "input_files": input_files,
        },
        "volume_and_traffic": volume,
        "top_n": top_n,
        "slow_queries": slow,
        "failures": failures,
        "redundancy_and_turns": {
            "mcp_trace_based": trace_repeat,
            "workbench_outer_business_query_subset": wb_section,
            "model_rounds": model_section,
        },
    }


def render_markdown(rep: dict[str, Any]) -> str:
    m = rep["meta"]
    v = rep["volume_and_traffic"]
    t = rep["top_n"]
    s = rep["slow_queries"]
    f = rep["failures"]
    red = rep["redundancy_and_turns"]
    lines = [
        f"# MCP 问数分析日报（{m['date_local']}，{m['timezone']}）",
        "",
        f"- 窗口：`{m['window_start']}` 至 `{m['window_end_exclusive']}`（左闭右开）。",
        "- 分母约定：工具调用主分母为 `method='tools/call'`；不含 `initialize`、`tools/list`、`ping` 等协议帧，也不含 `mes_query_sql` 额外直写的裸 SQL 审计行（避免双计）。",
        f"- 主指标人群：{v['primary_population']['definition']}，共 **{v['primary_population']['calls']}** 次（占全部工具调用 {v['primary_population']['share_of_tool_calls']}）。测试流量默认剔除主指标并单列。",
        f"- 脱敏键版本：`{m['pseudonym_key_version']}`（仅 HMAC 带版本摘要，无手机号、token、SQL 原文或问数原文）。",
        "",
        "## 1. 调用量与流量分类",
        "",
        f"- 当日审计记录总数（全部类型）：{v['selected_audit_records_all_kinds']}；工具调用：**{v['tool_calls_total']}**；非工具协议帧：{v['non_tool_protocol_records']}（与工具调用之比 {v['non_tool_to_tool_ratio']}）；裸 SQL 侧车记录（未计入工具调用）：{v['raw_sql_sidecar_records_excluded_from_tool_calls']}。",
        "- 非工具协议帧明细：" + "、".join(f"{x['method']}={x['count']}" for x in v["non_tool_method_top"][:8]) + "。",
        "",
        "| traffic_class | 调用数（分母=当日 tools/call 总数） | 占比 |",
        "|---|---:|---:|",
    ]
    for x in v["traffic_class_split"]:
        lines.append(f"| {x['traffic_class']} | {x['count']} | {x['share_of_tool_calls']} |")
    lines += [
        "",
        "分类来源（source）分布：" + "、".join(f"{x['traffic_class_source']}={x['count']}" for x in v["traffic_source_split"]) + "。",
        "",
        f"- 判据规则命中：" + "；".join(f"{x['rule']}={x['count']}" for x in v["traffic_rule_split"]) + "。",
        f"- 工作台 `business_query` 时间区间重叠覆盖的 MCP 调用（仅区间上界，非 trace 关联）：{v['workbench_bq_interval_overlap_of_tool_calls']['covered_by_any_interval']} 次，其中同时落入多个区间 {v['workbench_bq_interval_overlap_of_tool_calls']['multi_interval_overlap']} 次。",
        f"- 注意：{v['primary_population']['strict_non_human_only_check']}，不得把 unknown 或启发式上界当作已证实真人。",
        "",
        "## 2. 高频业务意图与指标 Top-N",
        "",
        f"- 业务意图 Top 列表实际列出 **{t['top_business_intents']['listed_item_count']}** 项（requested_top_n=10）；分母为 primary 工具调用 **{t['top_business_intents']['denominator_primary_tool_calls']}** 次。仅列标签项数，不表述为覆盖多少个独立业务。",
        "",
        "| business_intent | 次数 | 占 primary 分母比例 |",
        "|---|---:|---:|",
    ]
    for x in t["top_business_intents"]["items"]:
        lines.append(f"| {x['business_intent']} | {x['count']} | {x['share_of_primary_calls']} |")
    lines += [
        "",
        f"- `unknown` 意图：{t['unknown_intent_count_primary']} / {t['top_business_intents']['denominator_primary_tool_calls']} = **{t['unknown_intent_share_primary']}**。",
        f"- 指标 ID Top 列表实际列出 **{t['top_metric_ids']['listed_item_count']}** 项；primary 总调用分母 {t['top_metric_ids']['denominator_primary_tool_calls']}，已知 metric_id 分母 **{t['top_metric_ids']['denominator_known_metric_primary_calls']}**。",
    ]
    if t["top_metric_ids"]["unavailable_reason"]:
        lines.append(f"- 指标 Top-N 缺口：{t['top_metric_ids']['unavailable_reason']}")
    else:
        lines.append("- 指标 Top-N：" + "、".join(f"{x['metric_id']}={x['count']}" for x in t["top_metric_ids"]["items"]) + "。")

    ov = s["overall_primary"]
    lines += [
        "",
        "## 3. 慢查询与耗时分布",
        "",
        f"- 分位数口径：{s['duration_denominator_note']} primary 有耗时样本 {ov['count']} 次：P50={ov['p50']} ms、P95={ov['p95']} ms、P99={ov['p99']} ms、最大={ov['max']} ms、均值={ov['mean']} ms。",
        f"- 单列测试流量耗时参考（分母 {s['test_script_separate_reference']['count']} 次）：P50={s['test_script_separate_reference']['p50']} ms、P95={s['test_script_separate_reference']['p95']} ms、最大={s['test_script_separate_reference']['max']} ms。",
        "",
        "| 工具 | 有耗时调用数 | P50(ms) | P95(ms) | P99(ms) | 最大值(ms) |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for x in s["by_tool"][:15]:
        lines.append(f"| {x['group']} | {x['count']} | {x['p50']} | {x['p95']} | {x['p99']} | {x['max']} |")
    lines += [
        "",
        "| 业务意图 | 有耗时调用数 | P50(ms) | P95(ms) | P99(ms) | 最大值(ms) |",
        "|---|---:|---:|---:|---:|---:|",
    ]
    for x in s["by_business_intent"]:
        lines.append(f"| {x['group']} | {x['count']} | {x['p50']} | {x['p95']} | {x['p99']} | {x['max']} |")
    lines += [
        "",
        f"最慢 Top {s['slowest_top10_actual_count']}（trace_id 缺失时如实写 null，同时给旧 request_id 供 A04 对账）：",
        "",
        "| # | trace_id | 旧 request_id | 工具 | 耗时(ms) | 错误码 | 参数摘要状态 |",
        "|---:|---|---|---|---:|---|---|",
    ]
    for i, x in enumerate(s["slowest_top10"], 1):
        ps = "已脱敏参数摘要" if "fields" in x["param_summary"] else "旧审计未记录参数"
        lines.append(f"| {i} | {x['trace_id'] or 'null'} | {x['legacy_request_id'] or 'null'} | {x['tool']} | {x['duration_ms']} | {x['error_code'] or '-'} | {ps} |")

    ov_fail = f["workbench_interval_overlap_split"]["interval_overlap_primary"]
    out_fail = f["workbench_interval_overlap_split"]["outside_workbench_interval_primary"]
    gr = f["guard_rejection_summary"]
    lines += [
        "",
        "## 4. 信封非成功与异常拆分（非真人业务失败率）",
        "",
        f"- **口径警示**：本节主指标是 **primary `tools/call` 信封错误码拒绝率（含大量未识别直连与脚本流量）**，{f['note']}",
        f"- 信封非成功合计：**{f['envelope_non_success_numerator']}** / primary 分母 **{f['denominator_primary_tool_calls']}** = **{f['envelope_non_success_rate']}**。",
        f"- 其中 `business_envelope_rejection`（ok=true 且 error_code 非空）：**{f['business_envelope_rejection']['numerator']}**（占信封非成功 {f['business_envelope_rejection']['share_of_envelope_non_success']}）；`exception_failure`（ok=false 或 exc 非空）：**{f['exception_failure']['numerator']}**（异常失败率 {f['exception_failure']['rate_of_primary']}）。",
        f"- `ok=false` 计数参考：{f['transport_or_exception_failed_numerator']} / {f['denominator_primary_tool_calls']} = {f['transport_or_exception_failure_rate']}。",
        f"- 守卫拒绝类合计占信封非成功：`parameter_rejected`={gr['parameter_rejected_count']}（{gr['parameter_rejected_share_of_envelope_non_success']}），`parameter_rejected + permission_denied`={gr['parameter_plus_permission_rejected_count']}（{gr['parameter_plus_permission_share_of_envelope_non_success']}）。",
        f"- 工作台查询区间重叠子集：{ov_fail['envelope_non_success_numerator']} / {ov_fail['denominator_primary_tool_calls']} = {ov_fail['envelope_non_success_rate']}（其中守卫/业务信封拒绝 {ov_fail['business_envelope_rejection_numerator']}，异常 {ov_fail['exception_failure_numerator']}）。",
        f"- 工作台查询区间外子集：{out_fail['envelope_non_success_numerator']} / {out_fail['denominator_primary_tool_calls']} = {out_fail['envelope_non_success_rate']}（其中守卫/业务信封拒绝 {out_fail['business_envelope_rejection_numerator']}，异常 {out_fail['exception_failure_numerator']}）。",
        f"- 区间估算方法与误差边界：{f['workbench_interval_overlap_split']['estimation_method_and_error_boundary']}",
        f"- 两日可比性警示：{f['comparability_warning']}",
        f"- 测试流量信封非成功单列：{f['test_script_reference']['envelope_non_success_numerator']} / {f['test_script_reference']['denominator_primary_tool_calls']} = {f['test_script_reference']['envelope_non_success_rate']}。",
        "",
        "### 工具返回信封非成功码分布（含参数守卫主动拒绝）",
        "",
        "| error_code | 次数 | 错误大类 | 是否守卫拒绝类 | 占 primary 分母比例 | 占信封非成功比例 |",
        "|---|---:|---|---|---:|---:|",
    ]
    for x in f["by_error_code"][:15]:
        lines.append(f"| {x['error_code']} | {x['count']} | {x['error_category']} | {'是' if x['is_guard_rejection'] else '否'} | {x['rate_of_primary_denominator']} | {x['share_of_envelope_non_success']} |")
    lines += [
        "",
        "错误大类分布：" + "、".join(f"{x['error_category']}={x['count']}（{'守卫拒绝类' if x['is_guard_rejection'] else '非守卫拒绝类'}，占信封非成功 {x['share_of_envelope_non_success']}）" for x in f["by_error_category"]) + "。",
        "",
        "## 5. 重复/冗余调用与模型轮次",
        "",
    ]
    mt = red["mcp_trace_based"]
    lines += [
        "- **MCP 单侧 trace 口径**：",
        f"  - 有 trace_id 的调用 {mt['trace_linked_tool_calls']} 次（分母；另有无 trace_id 调用 {mt['calls_missing_trace_id']} 次）；其中有参数摘要哈希的调用 {mt['trace_linked_tool_calls'] - mt['calls_with_trace_id_but_missing_params_digest']} 次。",
        f"  - 同 trace 内同工具+规范化参数额外重复（不含首次）：{mt['extra_repeat_calls']} / 有 trace 调用 {mt['trace_linked_tool_calls']} = {mt['extra_repeat_ratio_of_trace_linked_calls']}（跨 trace 内无参数摘要时只计已知签名部分，见缺口字段）。",
        f"  - {mt['legacy_limitation']}",
        f"  - 旧日志仅按相同工具名计算相邻代理（caller+server 流内相邻同工具，非参数重复，不能用于 CACHE03 精确命中率）：额外相邻次数 {mt['same_tool_only_adjacent_proxy_not_param_repeat']['adjacent_extra_repeat_calls']} / {mt['same_tool_only_adjacent_proxy_not_param_repeat']['units_total']}。",
    ]
    wb = red["workbench_outer_business_query_subset"]
    if wb["available"]:
        o = wb["outer_business_queries"]
        c_all = o["calls_per_run_all_runs_including_zero"]
        c_bq = o["calls_per_run_only_runs_with_bq"]
        lines += [
            "",
            f"- **工作台外层 business_query 子集（可回溯）**：当日本地窗口外层记录 {o['outer_business_queries_total']} 条、涉及 {o['distinct_run_ids_with_bq']} 个 run。",
            f"  - 同 run 相同外层工具+规范化参数额外重复：{o['extra_repeat_calls']} / {o['units_total']} = **{o['extra_repeat_ratio']}**；相邻连续重复额外次数：{o['adjacent_extra_repeat_calls']} / {o['units_total']} = **{o['adjacent_extra_repeat_ratio']}**。",
            f"  - 单问外层工具调用次数（全 run 分母含 0 次，n={o['runs_on_day_total_for_distribution']}）：均值={c_all['mean']}、中位数={c_all['p50']}、P95={c_all['p95']}；仅有 bq 的 run 子集（n={c_bq['count']}）均值={c_bq['mean']}、中位数={c_bq['p50']}、P95={c_bq['p95']}。",
            f"  - 参考比值：MCP 当日全部工具调用 / 工作台外层 bq = {o['mcp_tool_calls_divided_by_workbench_outer_bq']}（混合了外部直连与测试流量，不是单问扇出率）。",
        ]
        cm = o.get("mcp_crm_mes_scopes_only")
        if cm is not None:
            cm_all = cm["calls_per_run_all_runs_including_zero"]
            lines.append(
                f"  - 仅 crm/mes MCP scope 子集（剔除 airesults 等）：外层记录 {cm['outer_business_queries_total']} 条、涉及 {cm['distinct_run_ids_with_bq']} 个 run；"
                f"同 run 额外重复 {cm['extra_repeat_calls']}（占比 {cm['extra_repeat_ratio']}）、相邻重复 {cm['adjacent_extra_repeat_calls']}；"
                f"单问外层次数全 run 分母（n={cm['runs_on_day_total_for_distribution']}）均值={cm_all['mean']}、中位={cm_all['p50']}、P95={cm_all['p95']}。"
            )
    mr = red["model_rounds"]
    lines += ["", "- **模型轮次**：" + mr["mcp_single_side_status"]]
    if mr["workbench_model_rounds_available"]:
        mp = mr["model_requests_per_run"]
        ratio_mn = mr["aggregate_model_network_over_e2e"]
        extra_warn = "；注意该比值 >1，说明 model_network_ms 存在重叠/非互斥累计，不可当互斥时间占比" if (ratio_mn is not None and ratio_mn > 1) else ""
        lines.append(
            f"  - 工作台侧 task_runs 可回溯（分母 run 数={mr['runs_denominator']}）：model_requests 总和={mr['model_requests_sum']}，单 run 均值={mp['mean']}、中位数={mp['p50']}、P95={mp['p95']}；"
            f"model_network_ms 均值={mr['model_network_ms_per_run']['mean']}，run 端到端均值={mr['run_e2e_ms_per_run']['mean']}，聚合模型网络耗时/端到端墙钟之比={ratio_mn}{extra_warn}。"
        )
    return "\n".join(lines) + "\n"


def _read_jsonl(path: Path) -> tuple[list[dict[str, Any]], int]:
    rows = []
    bad = 0
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            try:
                obj = json.loads(line)
                if isinstance(obj, dict):
                    rows.append(obj)
                else:
                    bad += 1
            except json.JSONDecodeError:
                bad += 1
    return rows, bad


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--audit", action="append", required=True, help="MCP 审计 JSONL 路径，可重复")
    ap.add_argument("--date", required=True, help="自然日 YYYY-MM-DD（按 --timezone 解释）")
    ap.add_argument("--timezone", default="Asia/Shanghai")
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--hmac-key-file", required=True, help="HMAC 密钥文件（>=32 字节；权限 600，不入库）")
    ap.add_argument("--hmac-key-version", default="kv1")
    ap.add_argument("--workbench-snapshot", help="只读导出并已脱敏的工作台 JSON 快照")
    ap.add_argument("--probe-windows", help=".probe_traffic_windows.json 冻结副本")
    ap.add_argument("--q09-regression", help="q_last_regression.json 冻结副本（取 started_at/finished_at）")
    ap.add_argument("--registry", help="metric_registry.json 只读副本（仅取 metric_id 集合与版本）")
    ap.add_argument("--no-workbench-link", action="store_true", help="不把落入工作台查询区间的调用做启发式 workbench_linked 标注")
    args = ap.parse_args(argv)

    key = Path(args.hmac_key_file).read_bytes().strip()
    redactor = Redactor(key, args.hmac_key_version)
    recs = []
    for a in args.audit:
        p = Path(a)
        rows, bad = _read_jsonl(p)
        recs.append((p, rows, bad))
    snap = json.loads(Path(args.workbench_snapshot).read_text(encoding="utf-8")) if args.workbench_snapshot else None
    q09 = None
    q09_path = Path(args.q09_regression) if args.q09_regression else None
    if q09_path:
        qd = json.loads(q09_path.read_text(encoding="utf-8"))
        if qd.get("started_at") and qd.get("finished_at"):
            q09 = (qd["started_at"], qd["finished_at"])
    reg_ids, reg_ver = _load_registry_ids(Path(args.registry) if args.registry else None)
    snapshot_files = [p for p in (Path(args.workbench_snapshot) if args.workbench_snapshot else None, q09_path, Path(args.probe_windows) if args.probe_windows else None, Path(args.registry) if args.registry else None) if p is not None]
    rep = build_report(
        records_by_file=recs, report_date=args.date, tz_name=args.timezone, redactor=redactor,
        probe_windows=_load_windows(Path(args.probe_windows) if args.probe_windows else None),
        q09_window=q09, registry_ids=reg_ids, registry_version=reg_ver,
        workbench_snapshot=snap, snapshot_input_files=snapshot_files,
        link_workbench_intervals=not args.no_workbench_link,
    )
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    stem = f"log_daily_{args.date}_{args.timezone.replace('/', '_')}"
    (out / f"{stem}.json").write_text(json.dumps(rep, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    (out / f"{stem}.md").write_text(render_markdown(rep), encoding="utf-8", newline="\n")
    print(json.dumps({"json": str(out / f"{stem}.json"), "md": str(out / f"{stem}.md"), "primary_calls": rep["volume_and_traffic"]["primary_population"]["calls"], "tool_calls": rep["volume_and_traffic"]["tool_calls_total"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
