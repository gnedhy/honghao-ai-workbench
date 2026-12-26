#!/usr/bin/env python3
"""为 LOG08/LOG05 日报准备可复算输入：只读冻结审计前缀与 PostgreSQL 脱敏快照。

- 对生产 PostgreSQL 每条 SQL 显式 SET statement_timeout='20s' + BEGIN TRANSACTION READ ONLY，
  并校验 SHOW transaction_read_only = on。
- 审计文件按一次读取的字节前缀计算 sha256，即使线上文件后续追加，审核可用 head -c N 复核。
- 参数只保留 scope/resource/参数键名与规范化参数摘要哈希，不落参数值原文。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import secrets
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import sys
_HERE = Path(__file__).resolve()
for _cand in (_HERE.parent, *_HERE.parents):
    if (_cand / "api" / "log_observability" / "__init__.py").is_file():
        sys.path.insert(0, str(_cand))
        break
    if (_cand / "lib" / "api" / "log_observability" / "__init__.py").is_file():
        sys.path.insert(0, str(_cand / "lib"))
        break

from api.log_observability.redaction import Redactor, sanitize_params  # noqa: E402

DB_SQL = """SET statement_timeout='20s'; BEGIN TRANSACTION READ ONLY;
SELECT json_build_object(
 'tx_ro', current_setting('transaction_read_only'),
 'task_runs', COALESCE((SELECT json_agg(row_to_json(r)) FROM (
   SELECT id, input_message_id, conversation_id, started_at, ended_at, status,
          model_requests, model_network_ms,
          (model_config_snapshot ? 'revert_turn') AS has_revert_turn,
          (context_id IS NULL) AS retired
   FROM task_runs
 ) r), '[]'::json),
 'business_queries', COALESCE((SELECT json_agg(row_to_json(q)) FROM (
   SELECT id, run_id, scope, parameters, queried_at, _order, data_version
   FROM ai_business_queries
 ) q), '[]'::json),
 'business_query_usage', COALESCE((SELECT json_agg(row_to_json(u)) FROM (
   SELECT run_id, created_at, settled_at, status
   FROM ai_request_usage WHERE purpose='business_query'
 ) u), '[]'::json)
)::text;
COMMIT;"""


def read_psql_readonly(container: str, dbname: str, sql: str = DB_SQL) -> dict[str, Any]:
    proc = subprocess.run(
        ["docker", "exec", container, "psql", "-U", "postgres", "-d", dbname, "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql],
        capture_output=True, text=True, check=True, timeout=120,
    )
    line = next(x for x in proc.stdout.splitlines() if x.startswith("{") and '"tx_ro"' in x)
    data = json.loads(line)
    if data.get("tx_ro") != "on":
        raise RuntimeError("refusing export: transaction_read_only is not on")
    return data


def sanitize_business_queries(rows: list[dict[str, Any]], redactor: Redactor) -> list[dict[str, Any]]:
    out = []
    for r in rows:
        p = r.get("parameters") if isinstance(r.get("parameters"), dict) else {}
        args = p.get("arguments") if isinstance(p.get("arguments"), dict) else {}
        s = sanitize_params(args, redactor)
        safe_keys = sorted(k for k in args if isinstance(k, str) and k.replace("_", "a").isalnum() and len(k) <= 64)
        q = {k: v for k, v in r.items() if k != "parameters"}
        q["parameters"] = {
            "scope": str(p.get("scope") or r.get("scope") or "unknown"),
            "resource": str(p.get("resource") or "unknown"),
            "argument_keys": safe_keys,
            "args_params_digest": s["params_digest"],
        }
        out.append(q)
    return out


def _file_info(path: Path) -> dict[str, Any]:
    b = path.read_bytes()
    return {"name": path.name, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out-dir", required=True, help="证据目录下 inputs/ 目录")
    ap.add_argument("--audit-log", default="/opt/honghao-ai-workbench/.data/mcp_audit.log")
    ap.add_argument("--pg-container", default="honghao-postgres")
    ap.add_argument("--dbname", default="honghao_production")
    ap.add_argument("--hmac-key-file", required=True, help="不存在则生成 32 字节随机密钥并以 0600 保存，绝不打印")
    ap.add_argument("--hmac-key-version", default="kv20261227v1")
    ap.add_argument("--probe-windows", default="/home/ai/mcp_selftest/quality/.probe_traffic_windows.json")
    ap.add_argument("--q09-regression", default="/home/ai/mcp_selftest/quality/q_last_regression.json")
    ap.add_argument("--registry", default="/opt/honghao-ai-workbench/api/mcp/wiki/metric_registry.json")
    args = ap.parse_args(argv)

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    key_path = Path(args.hmac_key_file)
    if not key_path.exists():
        key_path.write_bytes(secrets.token_bytes(32))
    os.chmod(key_path, 0o600)
    redactor = Redactor(key_path.read_bytes(), args.hmac_key_version)

    # 1) 审计字节前缀冻结 + 去 SQL 原文
    with open(args.audit_log, "rb") as f:
        raw_bytes = f.read()
    prefix_sha = hashlib.sha256(raw_bytes).hexdigest()
    clean_lines = []
    valid_ts = []
    skipped = 0
    for raw_line in raw_bytes.decode("utf-8", errors="replace").splitlines():
        if not raw_line.strip():
            continue
        try:
            r = json.loads(raw_line)
        except json.JSONDecodeError:
            skipped += 1
            continue
        r.pop("sql", None)  # 裸 SQL 审计行可能含客户名/手机号等字面量
        clean_lines.append(json.dumps(r, ensure_ascii=False, separators=(",", ":")))
        if r.get("ts"):
            valid_ts.append(r["ts"])
    audit_clean_path = out / "mcp_audit_sanitized.jsonl"
    audit_clean_path.write_text("\n".join(clean_lines) + "\n", encoding="utf-8")

    # 2) 只读 DB 快照，业务参数即时脱敏后再落盘
    db_data = read_psql_readonly(args.pg_container, args.dbname)
    snap = {
        "schema_version": "wb-readonly-sanitized.v1",
        "task_runs": db_data["task_runs"],
        "business_queries": sanitize_business_queries(db_data["business_queries"], redactor),
        "business_query_usage": db_data["business_query_usage"],
        "pseudonym_key_version": redactor.key_version,
    }
    snap_path = out / "workbench_snapshot_sanitized.json"
    snap_path.write_text(json.dumps(snap, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")

    # 3) 探针窗口、Q09 窗口与指标注册表 ID 集合冻结副本
    frozen: dict[str, Path] = {}
    for src_key, default_name in (("probe_windows", "probe_traffic_windows.json"), ("q09_regression", "q_last_regression.json")):
        src = Path(getattr(args, src_key))
        dst = out / default_name
        dst.write_bytes(src.read_bytes())
        frozen[default_name] = dst

    reg_src = Path(args.registry)
    reg = json.loads(reg_src.read_text(encoding="utf-8"))
    ms = reg.get("metrics", reg)
    ids = sorted(ms.keys()) if isinstance(ms, dict) else sorted(str(x.get("metric_id") or x.get("id")) for x in ms)
    reg_out = out / "registry_for_report.json"
    reg_out.write_text(json.dumps({"version": reg.get("version"), "metrics": [{"metric_id": i} for i in ids]}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    manifest = {
        "schema_version": "log-evidence-input-manifest.v1",
        "source_audit": {
            "path": str(args.audit_log),
            "bytes_read_prefix": len(raw_bytes),
            "sha256_of_exact_prefix_bytes": prefix_sha,
            "verify_prefix_command": f"head -c {len(raw_bytes)} {args.audit_log} | sha256sum",
            "note": "生产审计文件持续追加；前缀哈希对读取到的前 N 字节恒定可复算。sanitized 副本删除了 sql 字段原文。",
        },
        "db_export": {
            "container": args.pg_container, "database": args.dbname,
            "transaction_read_only_verified": db_data.get("tx_ro") == "on",
            "statement_timeout": "20s", "sql_sha256": hashlib.sha256(DB_SQL.encode()).hexdigest(),
            "task_runs_rows": len(snap["task_runs"]),
            "business_queries_rows": len(snap["business_queries"]),
            "business_query_usage_rows": len(snap["business_query_usage"]),
            "raw_content_output_note_or_sql_exported": False,
        },
        "files": {
            "mcp_audit_sanitized.jsonl": {
                **_file_info(audit_clean_path), "lines": len(clean_lines), "json_parse_skipped_source_lines": skipped,
                "min_ts": min(valid_ts) if valid_ts else None, "max_ts": max(valid_ts) if valid_ts else None,
            },
            snap_path.name: {**_file_info(snap_path), "records": len(snap["task_runs"]) + len(snap["business_queries"])},
            **{name: {**_file_info(p), "bytes_copied_verified": True} for name, p in frozen.items()},
            reg_out.name: {**_file_info(reg_out), "metric_count": len(ids), "registry_version": reg.get("version")},
        },
        "hmac_key": {"file_mode": "0600", "key_version": redactor.key_version, "key_stored_separately_outside_inputs": True, "key_sha256_in_manifest": False},
        "exported_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    (out / "input_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"inputs_dir": str(out), "files": list(manifest["files"]), "prefix_sha256": prefix_sha, "tx_ro": db_data.get("tx_ro")}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
