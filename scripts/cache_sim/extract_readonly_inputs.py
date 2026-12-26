#!/usr/bin/env python3
"""CACHE08 离线回放输入只读提取（在服务器 ai 用户运行，严禁写库/重启/改配置）。

只读约束：
- 每条 SQL 显式 SET statement_timeout='20s' + BEGIN TRANSACTION READ ONLY，并校验 transaction_read_only=on；
- 参数原文只在内存中经阶段二 sanitize_params 计算摘要与 HMAC 指纹，不落盘任何参数原文/客户名/问题文本；
- 落盘内容：脱敏审计切片、脱敏 bq（params_digest + 白名单安全字段 + HMAC 主体/会话伪名 + 匹配上游计数与耗时）、
  task_runs 区间、crm_sync_log/mes_sync_log 完成时间、Wiki 与注册表 sha/mtime/.bak 版本时间线、进程启动时间。
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

STAGE2 = Path("/home/ai/mcp_log_design_20261227")
sys.path.insert(0, str(STAGE2 / "lib"))
from api.log_observability.redaction import (  # noqa: E402
    DATE_RE, MONTH_RE, SAFE_TOKEN_RE, SAFE_NAME_RE, VIEW_NAME_RE, Redactor, sanitize_params,
)

OUT_DIR = Path("/home/ai/mcp_cache_sim_20261227")
IN_DIR = OUT_DIR / "inputs"
BJ = timezone(timedelta(hours=8))
UTC = timezone.utc
W7_START = datetime(2026, 12, 20, 0, 0, 0, tzinfo=BJ).timestamp()
W7_END = datetime(2026, 12, 27, 0, 0, 0, tzinfo=BJ).timestamp()
W2_START = datetime(2026, 12, 25, 0, 0, 0, tzinfo=BJ).timestamp()


def parse_ts(s: str | None) -> float | None:
    if not s:
        return None
    s2 = str(s).replace("Z", "+00:00")
    s2 = re.sub(r"\.(\d{1,6})(?=[+-]\d{2}:\d{2}$|$)", lambda m: "." + m.group(1).ljust(6, "0"), s2)
    dt = datetime.fromisoformat(s2)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=BJ)
    return dt.timestamp()


def sha256_file(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def read_psql_json(dbname: str, inner_select_sql: str) -> dict:
    sql = (
        f"SET statement_timeout='20s'; BEGIN TRANSACTION READ ONLY; "
        f"SELECT json_build_object('tx_ro', current_setting('transaction_read_only'), 'data', ({inner_select_sql}))::text; "
        f"COMMIT;"
    )
    proc = subprocess.run(
        ["docker", "exec", "honghao-postgres", "psql", "-U", "postgres", "-d", dbname,
         "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True, text=True, check=True, timeout=90,
    )
    for line in proc.stdout.splitlines():
        if line.startswith("{") and '"tx_ro"' in line:
            obj = json.loads(line)
            if obj.get("tx_ro") != "on":
                raise RuntimeError(f"{dbname}: transaction_read_only is not on!")
            return obj
    raise RuntimeError(f"{dbname}: no json output from psql: {proc.stdout[:300]} {proc.stderr[:300]}")


def extract_safe_param_fields(params: dict, redactor: Redactor) -> tuple[str, dict, list[str]]:
    s = sanitize_params(params, redactor)
    f = s["fields"]
    safe: dict = {}
    # 只挑严格格式校验通过的纯枚举/日期/分页/视图名，以及域隔离 HMAC 值，绝不保留自由文本
    for k, v in f.items():
        if k in ("view_name", "view", "resource") and isinstance(v, str) and VIEW_NAME_RE.fullmatch(v):
            safe[k] = v
        elif k in ("metric_id", "compare", "compare_granularity", "granularity", "period_type") and isinstance(v, str) and SAFE_TOKEN_RE.fullmatch(v):
            safe[k] = v
        elif k in ("limit", "offset", "page", "page_size") and type(v) is int:
            safe[k] = v
        elif k in ("date_from", "date_to", "period_from", "period_to", "compare_base_from", "compare_base_to", "start_date", "end_date") and isinstance(v, str) and DATE_RE.fullmatch(v):
            safe[k] = v
        elif k in ("month", "period") and isinstance(v, str) and (MONTH_RE.fullmatch(v) or DATE_RE.fullmatch(v)):
            safe[k] = v
        elif k in ("include_subdepartments", "summary") and type(v) is bool:
            # item_exact 上游签名为 str（mes_server.py:1018），非 bool；且属品项编码不落 safe 明文
            safe[k] = v
        elif k.endswith("_hmac") and isinstance(v, str) and re.fullmatch(r"kv[A-Za-z0-9._-]*:[a-z0-9_]+:[0-9a-f]{8,64}", v):
            safe[k] = v
        elif k in ("department_hmac", "departments_hmac") and isinstance(v, list):
            safe[k] = v
    safe_keys = sorted(k for k in params if isinstance(k, str) and SAFE_NAME_RE.fullmatch(k))
    return s["params_digest"], safe, safe_keys


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    IN_DIR.mkdir(parents=True, exist_ok=True)
    os.chmod(OUT_DIR, 0o700)
    hmac_key = (STAGE2 / ".hmac_key").read_bytes()
    redactor = Redactor(hmac_key, "kv20261227v1")

    # 0) 校验阶段二冻结审计输入 sha 未变
    s2_manifest = json.loads((STAGE2 / "inputs/input_manifest.json").read_text(encoding="utf-8"))
    audit_clean = STAGE2 / "inputs/mcp_audit_sanitized.jsonl"
    audit_clean_sha = sha256_file(audit_clean)
    expected_sha = (s2_manifest.get("files") or {}).get(audit_clean.name, {}).get("sha256")
    # manifest files 可能以路径为键，做一次兜底搜索
    if not expected_sha:
        for k, v in (s2_manifest.get("files") or {}).items():
            if str(k).endswith(audit_clean.name) and isinstance(v, dict):
                expected_sha = v.get("sha256")
    if expected_sha and expected_sha != audit_clean_sha:
        raise RuntimeError(f"stage-2 sanitized audit sha mismatch: {audit_clean_sha} != {expected_sha}")

    audit_rows = []
    for line in audit_clean.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        t = parse_ts(r.get("ts"))
        if t is None:
            continue
        r["_t"] = t
        audit_rows.append(r)
    audit_rows.sort(key=lambda x: x["_t"])
    # 导出窗口前 12 小时预热到窗口结束（7d 回放 + 12h 预热对照）
    lo = W7_START - 12 * 3600
    audit_slice = [
        {k: r.get(k) for k in ("ts", "_t", "server", "role", "caller", "method", "tool", "ok", "error_code", "exc", "duration_ms")}
        for r in audit_rows if lo <= r["_t"] < W7_END
    ]
    (IN_DIR / "audit_pre12h_to_w7end.jsonl").write_text(
        "\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in audit_slice) + "\n",
        encoding="utf-8",
    )
    (IN_DIR / "audit_full_frozen_sha.json").write_text(json.dumps({
        "stage2_sanitized_audit_sha256": audit_clean_sha,
        "stage2_manifest_expected_sha256": expected_sha,
        "rows_total_in_sanitized": len(audit_rows),
        "first_ts": audit_rows[0]["ts"], "last_ts": audit_rows[-1]["ts"],
    }, indent=2), encoding="utf-8")

    # 复制探针窗口与 Q09 回归窗口（只读副本）
    for fn in ("probe_traffic_windows.json", "q_last_regression.json", "registry_for_report.json"):
        (IN_DIR / fn).write_bytes((STAGE2 / "inputs" / fn).read_bytes())

    # 1) 工作台 DB 只读导出（不 SELECT display_name/department/parameters 原文落盘）
    wb = read_psql_json("honghao_production", """json_build_object(
      'task_runs', COALESCE((SELECT json_agg(row_to_json(t)) FROM (
        SELECT id, owner_id, conversation_id, turn_id, started_at, ended_at, status,
               model_requests, model_network_ms, (context_id IS NULL) AS retired
        FROM task_runs) t), '[]'::json),
      'bq', COALESCE((SELECT json_agg(row_to_json(b)) FROM (
        SELECT id, owner_id, run_id, scope, parameters, queried_at, data_version
        FROM ai_business_queries) b), '[]'::json),
      'usage', COALESCE((SELECT json_agg(row_to_json(u)) FROM (
        SELECT run_id, purpose, created_at, settled_at, status
        FROM ai_request_usage WHERE purpose IN ('business_query','foreground')) u), '[]'::json),
      'tool_events', COALESCE((SELECT json_agg(row_to_json(e)) FROM (
        SELECT run_id, payload->>'at' AS at, payload->'progress' AS progress
        FROM ai_run_events WHERE payload->'progress'->>'kind' = 'tool') e), '[]'::json)
    )""")["data"]

    runs_out = []
    for r in wb["task_runs"]:
        runs_out.append({
            "id": r["id"],
            "subject_hmac": redactor.digest("subject", str(r.get("owner_id"))),
            "conv_hmac": redactor.digest("conv", str(r.get("conversation_id"))),
            "turn_hmac": redactor.digest("turn", str(r.get("turn_id"))),
            "started_at": parse_ts(r.get("started_at")),
            "ended_at": parse_ts(r.get("ended_at")),
            "status": r.get("status"),
            "model_requests": r.get("model_requests"),
            "model_network_ms": r.get("model_network_ms"),
            "retired": bool(r.get("retired")),
        })

    fg_by_run = defaultdict(list)
    b_usage_by_run = defaultdict(list)
    for u in wb["usage"]:
        t0, t1 = parse_ts(u.get("created_at")), parse_ts(u.get("settled_at"))
        if t0 is None or t1 is None:
            continue
        if u["purpose"] == "foreground":
            fg_by_run[u["run_id"]].append([t0, t1])
        else:
            b_usage_by_run[u["run_id"]].append((t0, t1, u.get("status")))

    # coverage 状态从 progress.detail 在内存解析，只落枚举值与布尔值
    cov_by_bqid = {}
    fail_events_no_bq = 0
    for e in wb["tool_events"]:
        p = e.get("progress") or {}
        qid = p.get("business_query_id")
        detail = p.get("detail") or ""
        _, _, res_str = detail.partition("\n")
        if not qid:
            if p.get("text") == "业务查询未完成":
                fail_events_no_bq += 1
            continue
        try:
            j = json.loads(res_str)
            ubd = j.get("untrusted_business_data") or {} if isinstance(j, dict) else {}
            st = (ubd.get("coverage") or {}).get("status")
            if st not in ("complete", "partial", "empty", "unverified"):
                st = "other"
            has_err = bool(isinstance(j, dict) and (j.get("error") or ubd.get("error")))
            cov_by_bqid[qid] = {"coverage_status": st, "has_error_in_result": has_err,
                                "has_service_instructions": "service_instructions" in j if isinstance(j, dict) else False}
        except Exception:
            cov_by_bqid[qid] = {"coverage_status": "unparsed", "has_error_in_result": False,
                                "has_service_instructions": False}

    # R4 1:1 匹配 business_query usage 区间与 bq 行（queried_at ≈ settled_at ±0.01s）
    bq_sorted = sorted(wb["bq"], key=lambda b: (parse_ts(b["queried_at"]) or 0, b["id"]))
    bq_by_run = defaultdict(list)
    for b in bq_sorted:
        bq_by_run[b["run_id"]].append(b)
    used_bq = set()
    matched_bq = []
    unmatched_usage = []
    all_u_sorted = sorted(
        [(t0, t1, st, rid) for rid, lst in b_usage_by_run.items() for (t0, t1, st) in lst],
        key=lambda x: x[0],
    )
    for t0, t1, st, rid in all_u_sorted:
        cands = [(abs((parse_ts(b["queried_at"]) or 0) - t1), b) for b in bq_by_run.get(rid, [])
                 if b["id"] not in used_bq and abs((parse_ts(b["queried_at"]) or 0) - t1) < 0.01]
        cands.sort(key=lambda x: (x[0], x[1]["id"]))
        b = cands[0][1] if cands else None
        if b is not None:
            used_bq.add(b["id"])
            matched_bq.append((t0, t1, st, b))
        else:
            unmatched_usage.append({"run_id": rid, "t0": t0, "t1": t1, "status": st})

    # 把审计 tools/call / tools/list / initialize 归属到 bq 区间（先到先得最早开始区间，绝不重复计数）
    matched_bq.sort(key=lambda x: (x[0], x[3]["id"]))
    bq_ext = []
    for t0, t1, st, b in matched_bq:
        params = b.get("parameters") if isinstance(b.get("parameters"), dict) else {}
        if isinstance(params.get("arguments"), dict):
            args = params["arguments"]
        else:
            # airesults 等本地资源把查询参数平铺在 parameters 顶层（无 arguments 子键）；
            # 若误取空字典会把不同 id/page/period 的查询算成同一 params_digest（键碰撞）。
            args = {k: v for k, v in params.items() if k not in ("scope", "resource")}
        digest, safe_fields, arg_keys = extract_safe_param_fields(args, redactor)
        scope_val = str(params.get("scope") or b.get("scope") or "unknown")
        resource = str(params.get("resource") or "unknown")
        meta = cov_by_bqid.get(b["id"], {"coverage_status": "no_progress_event", "has_error_in_result": False,
                                         "has_service_instructions": False})
        bq_ext.append({
            "id": b["id"], "run_id": b["run_id"], "t0": t0, "t1": t1, "dur_s": max(0.0, t1 - t0),
            "queried_at": parse_ts(b.get("queried_at")), "usage_status": st,
            "scope": scope_val, "resource": resource, "params_digest": digest,
            "safe_params": safe_fields, "argument_keys": arg_keys,
            "data_version": b.get("data_version"),
            **meta,
            "up_tc_total": 0, "up_tc_ms_total": 0.0, "up_tc_bizok_count": 0, "up_tc_bizok_ms_sum": 0.0,
            "up_tools_list_count": 0, "up_initialize_count": 0,
            "up_tc_by_tool": {},
        })

    intervals_by_srv = {"crm": [], "mes": []}
    for idx, e in enumerate(bq_ext):
        if e["scope"] in intervals_by_srv and e["usage_status"] == "completed":
            intervals_by_srv[e["scope"]].append((e["t0"] - 0.015, e["t1"] + 0.015, idx))
    for srv in intervals_by_srv:
        intervals_by_srv[srv].sort(key=lambda x: (x[0], x[2]))

    wb_tc_matched = 0
    for a in audit_rows:
        t = a["_t"]
        srv = a.get("server")
        if srv not in intervals_by_srv:
            continue
        m = a.get("method")
        if m == "tools/call":
            arr = intervals_by_srv[srv]
            chosen = None
            for t0, t1, idx in arr:
                if t1 < t - 0.001:
                    continue
                if t0 > t + 0.001:
                    break
                if t0 <= t <= t1:
                    chosen = idx
                    break
            if chosen is not None:
                e = bq_ext[chosen]
                dur = float(a.get("duration_ms") or 0.0)
                biz_ok = bool(a.get("ok")) and not a.get("error_code") and not a.get("exc")
                e["up_tc_total"] += 1
                e["up_tc_ms_total"] += dur
                if biz_ok:
                    e["up_tc_bizok_count"] += 1
                    e["up_tc_bizok_ms_sum"] += dur
                tn = str(a.get("tool"))
                slot = e["up_tc_by_tool"].setdefault(tn, [0, 0.0, 0.0])
                slot[0] += 1
                slot[1] += dur
                if biz_ok:
                    slot[2] += dur
                wb_tc_matched += 1
        elif m == "tools/list":
            for t0, t1, idx in intervals_by_srv[srv]:
                if t0 <= t <= t1:
                    bq_ext[idx]["up_tools_list_count"] += 1
                    break
        elif m == "initialize":
            for t0, t1, idx in intervals_by_srv[srv]:
                if t0 <= t <= t1:
                    bq_ext[idx]["up_initialize_count"] += 1
                    break

    for e in bq_ext:
        # safe_params 无自由文本自检
        for k, v in e["safe_params"].items():
            assert "_hmac" in k or k in ("view_name", "view", "resource", "metric_id", "compare", "compare_granularity",
                                          "granularity", "period_type", "limit", "offset", "page", "page_size",
                                          "date_from", "date_to", "period_from", "period_to", "compare_base_from",
                                          "compare_base_to", "start_date", "end_date", "month", "period",
                                          "include_subdepartments", "item_exact", "summary", "department_hmac",
                                          "departments_hmac"), f"unexpected plain field {k}"

    wb_payload = {
        "key_version": "kv20261227v1",
        "task_runs": runs_out,
        "business_queries_matched": bq_ext,
        "unmatched_business_query_usage": unmatched_usage,
        "fg_model_intervals_by_run": {k: v for k, v in fg_by_run.items()},
        "workbench_interval_matched_tools_call_total": wb_tc_matched,
        "tool_fail_events_without_bq_id_total": fail_events_no_bq,
        "total_bq_rows_in_db": len(wb["bq"]),
        "total_bq_usage_rows": sum(len(v) for v in b_usage_by_run.values()),
    }
    (IN_DIR / "workbench_replay_sanitized.json").write_text(
        json.dumps(wb_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    # 2) CRM / MES 同步日志（真实同步完成时间）
    crm_sync = read_psql_json("honghao_crm", """COALESCE((SELECT json_agg(row_to_json(s)) FROM (
      SELECT entity, mode, upserted_rows, finished_at, (error IS NOT NULL) AS has_err
      FROM crm_sync_log WHERE finished_at >= '2026-12-19T00:00:00+00:00'
      ORDER BY finished_at) s), '[]'::json)""")["data"]
    crm_sync_out = [{
        "entity": r["entity"], "mode": r["mode"], "upserted_rows": r.get("upserted_rows") or 0,
        "t": parse_ts(r.get("finished_at")), "has_err": bool(r.get("has_err")),
    } for r in crm_sync]

    mes_sync = read_psql_json("honghao_mes", """COALESCE((SELECT json_agg(row_to_json(s)) FROM (
      SELECT object_name, mode, status, rows, finished_at, (error IS NOT NULL) AS has_err
      FROM mes_sync_log WHERE finished_at >= '2026-12-19T00:00:00+00:00'
      ORDER BY finished_at) s), '[]'::json)""")["data"]
    mes_sync_out = [{
        "object_name": r["object_name"], "mode": r["mode"], "status": r["status"], "rows": r.get("rows") or 0,
        "t": parse_ts(r.get("finished_at")), "has_err": bool(r.get("has_err")),
    } for r in mes_sync]
    (IN_DIR / "sync_logs.json").write_text(json.dumps({
        "crm_sync_log": crm_sync_out, "mes_sync_log": mes_sync_out,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    crontab = subprocess.run(["crontab", "-l"], capture_output=True, text=True).stdout
    sync_cron_lines = [ln for ln in crontab.splitlines() if "crm_sync" in ln or "mes_sync" in ln]
    (IN_DIR / "sync_cron_lines.txt").write_text("\n".join(sync_cron_lines) + "\n", encoding="utf-8")

    # 3) Wiki / registry / build / 进程版本证据
    mcp_dir = Path("/opt/honghao-ai-workbench/api/mcp")
    topic_map = {
        "销售业绩": "sales_performance.md", "产品分析": "product_analysis.md",
        "客户分析": "customer_analysis.md", "大客户分析": "bigcustomer_analysis.md",
        "订单分析": "order_analysis.md", "收款与销退": "receipt_deduction.md",
        "样品与报价": "sample_quotation.md", "来样": "sample_in.md", "寄样": "sample_out.md",
        "取样": "sample_take.md", "能力边界": "capability_boundary.md",
    }
    wiki_files = {}
    for topic, fn in list(topic_map.items()) + [("主Wiki", "crm_wiki.md")]:
        p = mcp_dir / "wiki" / fn if fn == "crm_wiki.md" else mcp_dir / "wiki" / "crm_wiki_topics" / fn
        raw = p.read_bytes()
        text = raw.decode("utf-8")
        versions = []
        for b in sorted(p.parent.glob(fn + ".bak-*"), key=lambda x: x.stat().st_mtime):
            braw = b.read_bytes()
            versions.append({
                "name": b.name, "mtime": b.stat().st_mtime, "sha256": hashlib.sha256(braw).hexdigest(),
                "size": len(braw),
                "load_wiki_version": hashlib.sha256(braw.decode("utf-8").strip().encode("utf-8")).hexdigest()[:8],
            })
        versions.append({
            "name": fn, "mtime": p.stat().st_mtime, "sha256": hashlib.sha256(raw).hexdigest(),
            "size": len(raw),
            "load_wiki_version": hashlib.sha256(text.strip().encode("utf-8")).hexdigest()[:8],
        })
        wiki_files[topic] = {"file": fn, "versions": versions}

    reg_dir = mcp_dir / "wiki"
    reg_versions = []
    for rp in sorted(reg_dir.glob("metric_registry.json*"), key=lambda x: x.stat().st_mtime):
        try:
            rv = json.loads(rp.read_text(encoding="utf-8")).get("version")
        except Exception:
            rv = None
        reg_versions.append({"name": rp.name, "mtime": rp.stat().st_mtime,
                             "sha256": sha256_file(rp), "version": rv})

    builds = {}
    for name, fn in (("crm", "crm_server.py"), ("mes", "mes_server.py")):
        txt = (mcp_dir / fn).read_text(encoding="utf-8")
        m = re.search(r'^SERVER_BUILD\s*=\s*"([^"]+)"', txt, flags=re.M)
        builds[name] = m.group(1) if m else "unknown"

    ps_out = subprocess.run(["ps", "-eo", "pid,lstart,args"], capture_output=True, text=True).stdout
    proc_ev = []
    for ln in ps_out.splitlines():
        if "api.mcp.standalone" in ln or "api.mcp.mes_standalone" in ln or ("--port 8091" in ln and "api.cli" in ln):
            if "grep" in ln:
                continue
            parts = ln.split(None, 6)
            proc_ev.append({"pid": parts[0], "lstart": " ".join(parts[1:6]), "cmd": parts[6] if len(parts) > 6 else ""})

    # SERVER_BUILD 文件落盘时间线（含 .bak，按 mtime 升序；同名同 sha 去重）
    build_timelines = {}
    for stem in ("crm_server.py", "mes_server.py"):
        rows = []
        for p in mcp_dir.glob(stem + "*"):
            if not (p.name.endswith(".py") or ".bak" in p.name):
                continue
            mt = p.stat().st_mtime
            if mt < W7_START - 14 * 86400:
                continue
            txt = p.read_text(encoding="utf-8", errors="replace")
            m = re.search(r'^SERVER_BUILD\s*=\s*"([^"]+)"', txt, flags=re.M)
            sb = m.group(1) if m else None
            rows.append({"name": p.name, "mtime": mt, "server_build": sb,
                         "sha256": sha256_file(p)})
        rows.sort(key=lambda r: (r["mtime"], r["name"]))
        dedup = []
        for r in rows:
            if dedup and dedup[-1]["server_build"] == r["server_build"] and dedup[-1]["sha256"] == r["sha256"]:
                continue
            dedup.append(r)
        build_timelines[stem] = dedup

    # systemd 重启时间（--utc -o short-iso 精确时区）
    restarts = {}
    for unit, label in (("honghao-mcp-crm.service", "crm"), ("honghao-mcp-mes.service", "mes")):
        j = subprocess.run(
            ["journalctl", "--user", "-u", unit, "--since", "2026-12-20 00:00:00",
             "--no-pager", "--utc", "-o", "short-iso"],
            capture_output=True, text=True,
        ).stdout
        ts_list = []
        for ln in j.splitlines():
            if "Started Honghao" in ln:
                first = ln.split()[0]
                dt = datetime.strptime(first, "%Y-%m-%dT%H:%M:%S%z")
                ts_list.append(dt.timestamp())
        restarts[label] = sorted(set(ts_list))

    (IN_DIR / "wiki_build_process_evidence.json").write_text(json.dumps({
        "wiki_files": wiki_files, "registry_versions": reg_versions, "server_builds": builds,
        "processes": proc_ev, "build_file_timelines": build_timelines,
        "service_restarts_epoch": restarts,
        "notes": {
            "mtime_caveat": "部分批量 cp -p 备份保留源 mtime；build/wiki mtime 作为命名空间切换时刻偏保守（先于或等于进程重启）",
            "restarts": "systemd 重启时刻：进程内缓存清空、load_wiki 与 _METRIC_REGISTRY 内存加载值在该时刻更新",
        },
    }, ensure_ascii=False, indent=2), encoding="utf-8")

    # 4) 输入文件 SHA256 清单（不含密钥本身）
    manifest = {"inputs": {}}
    for p in sorted(IN_DIR.iterdir()):
        if p.name == "input_manifest.json":
            continue
        manifest["inputs"][p.name] = {"bytes": p.stat().st_size, "sha256": sha256_file(p)}
    manifest["windows_bj"] = {
        "w7_start_epoch": W7_START, "w7_end_epoch": W7_END,
        "w2_start_epoch": W2_START,
        "w7_iso": "2026-12-20T00:00:00+08:00 ~ 2026-12-27T00:00:00+08:00",
        "w2_iso": "2026-12-25T00:00:00+08:00 ~ 2026-12-27T00:00:00+08:00",
    }
    (IN_DIR / "input_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "audit_slice_rows": len(audit_slice),
        "bq_matched": len(bq_ext), "unmatched_usage": len(unmatched_usage),
        "crm_sync_rows": len(crm_sync_out), "mes_sync_rows": len(mes_sync_out),
        "wb_tc_matched": wb_tc_matched, "fail_events_no_bq": fail_events_no_bq,
        "files": len(manifest["inputs"]),
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
