#!/usr/bin/env python3
"""CACHE08 事件驱动离线回放模拟器（纯标准库、纯确定性、无随机数、不连 DB/网络）。

统一在线缓存语义（无事后选择偏差）：
- 所有到达请求先查缓存；命中即返回（不触发上游执行、不刷新固定 TTL），未命中则调用上游；
- 上游完成后，仅当该次响应满足可缓存条件（非异常/非 error_code/非 partial/非 truncated/unverified）
  且写入令牌 generation 与完成时刻当前 generation 一致时才写入缓存（防旧 in-flight 脏写回填）；
- 主命中率 = hits / candidate_requests（candidate_requests = 目标策略处理范围内全部非测试请求，
  含返回 partial/error 而必然 miss 的请求），同时给出历史响应可缓存成功子集 candidate_cacheable_success
  及对应命中率供对照，绝不靠事后剔除失败响应虚增命中率。

审计直连流缺 arguments 与 trace_id：相关层只给候选数 + 明确标注的「忽略参数上界」或「敏感性情景」，
绝不把近似包装成精确参数命中率。工作台流使用 ai_business_queries 的真实规范化参数摘要 params_digest。
"""
from __future__ import annotations

import bisect
import hashlib
import json
import math
from collections import Counter, OrderedDict, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping, Sequence

BJ = timezone(timedelta(hours=8))
W7_START = datetime(2026, 12, 20, 0, 0, 0, tzinfo=BJ).timestamp()
W7_END = datetime(2026, 12, 27, 0, 0, 0, tzinfo=BJ).timestamp()
W2_START = datetime(2026, 12, 25, 0, 0, 0, tzinfo=BJ).timestamp()

TEST_CALLERS = {"ka-controlled-test", "z", "s", ""}
NON_NATIVE_CRM = {'ask_metric', 'query_table', 'aggregate_query', 'resolve_product', 'read_topic',
                  'list_tables', 'describe_table', 'get_sync_status', 'query_sql'}
NON_NATIVE_MES = {'query_table', 'query_sql', 'list_tables', 'describe_table', 'resolve_item', 'get_sync_status'}

CACHE06_PROXY_RESOURCES = {
    'query_view', 'query_performance', 'ask_scene', 'get_account_profile', 'get_customer_orders',
    'get_running_mos', 'get_mo_status', 'get_production_summary', 'get_mo_yield',
    'get_machine_output', 'get_qms_adjustment', 'get_warehouse_efficiency', 'get_check_wait_time',
}
CRM_PRODUCT_ENTITIES = {'product', 'productUnit', 'productDefaultUnit', 'productCategory'}
CRM_ORG_ENTITIES = {'user', 'department', 'teamMember'}
CACHE_LOOKUP_OVERHEAD_S = 0.005  # 命中一次缓存的估算开销 5ms（墙钟模型替代原执行区间）


def _unit_rate(num: float, den: float) -> float | None:
    if not den:
        return None
    ratio = num / den
    assert 0.0 <= ratio <= 1.0, f"hit rate out of [0,1]: {num}/{den}={ratio}"
    return round(ratio, 6)


def assert_unit_interval_rates(obj: Any, path: str = "root") -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            kp = f"{path}.{k}"
            if "hit_rate" in str(k):
                vals = v if isinstance(v, list) else [v]
                for x in vals:
                    if x is not None:
                        assert isinstance(x, (int, float)) and not isinstance(x, bool) and 0.0 <= x <= 1.0, (kp, x)
            assert_unit_interval_rates(v, kp)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            assert_unit_interval_rates(v, f"{path}[{i}]")


def r4(x: float | None, nd: int = 4) -> float | None:
    return None if x is None else round(float(x), nd)


def _iso(t: float) -> str:
    return datetime.fromtimestamp(t, BJ).isoformat()


def union_len(intervals: Iterable[tuple[float, float]]) -> float:
    ivs = sorted((float(a), float(b)) for a, b in intervals if b > a)
    if not ivs:
        return 0.0
    parts: list[float] = []
    cs, ce = ivs[0]
    for s, e in ivs[1:]:
        if s <= ce:
            if e > ce:
                ce = e
        else:
            parts.append(ce - cs)
            cs, ce = s, e
    parts.append(ce - cs)
    return math.fsum(parts)


def nonoverlap_after_subtract(a_intervals: Iterable[tuple[float, float]], b_intervals: Iterable[tuple[float, float]]) -> float:
    """measure(union(A) \\ union(B))。"""
    a = sorted((float(x), float(y)) for x, y in a_intervals if y > x)
    b = sorted((float(x), float(y)) for x, y in b_intervals if y > x)
    ma: list[list[float]] = []
    for s, e in a:
        if ma and s <= ma[-1][1]:
            ma[-1][1] = max(ma[-1][1], e)
        else:
            ma.append([s, e])
    mb: list[list[float]] = []
    for s, e in b:
        if mb and s <= mb[-1][1]:
            mb[-1][1] = max(mb[-1][1], e)
        else:
            mb.append([s, e])
    parts: list[float] = []
    j = 0
    for s, e in ma:
        cur = s
        while j < len(mb) and mb[j][1] <= cur:
            j += 1
        k = j
        while k < len(mb) and mb[k][0] < e:
            bs, be = mb[k]
            if bs > cur:
                parts.append(min(bs, e) - cur)
            cur = max(cur, be)
            if cur >= e:
                break
            k += 1
        if cur < e:
            parts.append(e - cur)
    return math.fsum(parts)


def percentile(sorted_vals: Sequence[float], q: float) -> float | None:
    if not sorted_vals:
        return None
    idx = min(len(sorted_vals) - 1, max(0, int(math.ceil(q * len(sorted_vals))) - 1))
    return r4(sorted_vals[idx], 2)


def stats_block(vals: Sequence[float]) -> dict[str, Any]:
    v = sorted(float(x) for x in vals)
    if not v:
        return {"n": 0, "mean": None, "p50": None, "p95": None, "p99": None, "max": None}
    return {"n": len(v), "mean": r4(math.fsum(v) / len(v), 2), "p50": percentile(v, 0.5),
            "p95": percentile(v, 0.95), "p99": percentile(v, 0.99), "max": r4(v[-1], 2)}


class TTLResultCache:
    def __init__(self, capacity: int = 4096):
        self.capacity = capacity
        self.d: "OrderedDict[Any, tuple[float, Any]]" = OrderedDict()
        self.evictions = 0

    def get(self, key: Any, now: float) -> Any | None:
        ent = self.d.get(key)
        if ent is None:
            return None
        exp, val = ent
        if now >= exp:
            del self.d[key]
            return None
        self.d.move_to_end(key)
        return val

    def put(self, key: Any, now: float, ttl: float, val: Any) -> None:
        self.d[key] = (now + ttl, val)
        self.d.move_to_end(key)
        while len(self.d) > self.capacity:
            self.d.popitem(last=False)
            self.evictions += 1

    def clear(self) -> None:
        self.d.clear()


def parse_iso(s: str | None) -> float | None:
    if not s:
        return None
    import re
    s2 = str(s).replace("Z", "+00:00")
    s2 = re.sub(r"\.(\d{1,6})(?=[+-]\d{2}:\d{2}$|$)", lambda m: "." + m.group(1).ljust(6, "0"), s2)
    dt = datetime.fromisoformat(s2)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=BJ)
    return dt.timestamp()


def biz_ok(a: Mapping[str, Any]) -> bool:
    if "raw" in a and isinstance(a.get("raw"), Mapping):
        a = a["raw"]
    return bool(a.get("ok")) and not a.get("error_code") and not a.get("exc")


def bq_cacheable(b: Mapping[str, Any]) -> bool:
    if "b" in b and isinstance(b.get("b"), Mapping):
        b = b["b"]
    return (b.get("usage_status") == "completed"
            and b.get("coverage_status") in ("complete", "empty")
            and not b.get("has_error_in_result"))


def load_all(input_dir: Path) -> dict:
    manifest = json.loads((input_dir / "input_manifest.json").read_text(encoding="utf-8"))
    for name, meta in manifest["inputs"].items():
        b = (input_dir / name).read_bytes()
        if hashlib.sha256(b).hexdigest() != meta["sha256"]:
            raise RuntimeError(f"input sha mismatch: {name}")
    audit = [json.loads(l) for l in (input_dir / "audit_pre12h_to_w7end.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    audit.sort(key=lambda r: r["_t"])
    for i, a in enumerate(audit):
        a["_seq"] = i
    wb = json.loads((input_dir / "workbench_replay_sanitized.json").read_text(encoding="utf-8"))
    sync = json.loads((input_dir / "sync_logs.json").read_text(encoding="utf-8"))
    ev = json.loads((input_dir / "wiki_build_process_evidence.json").read_text(encoding="utf-8"))
    probe = json.loads((input_dir / "probe_traffic_windows.json").read_text(encoding="utf-8"))
    qreg = json.loads((input_dir / "q_last_regression.json").read_text(encoding="utf-8"))
    return {"manifest": manifest, "audit": audit, "wb": wb, "sync": sync, "ev": ev, "probe": probe, "qreg": qreg}


def classify_traffic(data: dict) -> dict[str, Any]:
    """R4 5 类互斥分类（workbench / laiyang / test_q15 / direct_script / direct_other）。"""
    audit = data["audit"]
    wins = []
    for w in data["probe"].get("windows", []):
        t0, t1 = parse_iso(w.get("start")), parse_iso(w.get("end"))
        if t0 and t1:
            wins.append((t0 - 10, t1 + 10))
    t0, t1 = parse_iso(data["qreg"].get("started_at")), parse_iso(data["qreg"].get("finished_at"))
    if t0 and t1:
        wins.append((t0 - 10, t1 + 10))
    wins.sort()
    wstarts = [w[0] for w in wins]

    def in_win(t: float) -> bool:
        i = bisect.bisect_right(wstarts, t)
        for j in range(max(0, i - 5), min(len(wins), i + 5)):
            if wins[j][0] <= t <= wins[j][1]:
                return True
        return False

    bqs = data["wb"]["business_queries_matched"]
    wb_iv = {
        s: sorted([(b["t0"] - 0.015, b["t1"] + 0.015) for b in bqs if b["scope"] == s and b["usage_status"] == "completed"])
        for s in ("crm", "mes")
    }
    starts_by_srv = {s: [x[0] for x in v] for s, v in wb_iv.items()}

    def in_wb(t: float, srv: str) -> bool:
        arr = wb_iv.get(srv, [])
        if not arr:
            return False
        i = bisect.bisect_right(starts_by_srv[srv], t) - 1
        for j in range(max(0, i - 3), min(len(arr), i + 2)):
            if arr[j][0] <= t <= arr[j][1]:
                return True
        return False

    for a in audit:
        t = a["_t"]
        srv = a.get("server")
        if in_wb(t, srv):
            a["traffic"] = "workbench"
        elif a.get("caller") == "laiyang-feedback-push":
            a["traffic"] = "laiyang"
        elif a.get("caller") in TEST_CALLERS or in_win(t):
            a["traffic"] = "test_q15"
        else:
            a["traffic"] = "direct_raw"

    sessions = []
    cur = {}
    for a in audit:
        if a["traffic"] == "workbench":
            continue
        skey = (a.get("server"), a.get("caller"))
        if a.get("method") == "initialize" or skey not in cur or (a["_t"] - cur[skey]["last_t"] > 120):
            s = {"t0": a["_t"], "last_t": a["_t"], "recs": [], "tools": set(), "traffic_set": set()}
            sessions.append(s)
            cur[skey] = s
        s = cur[skey]
        s["last_t"] = a["_t"]
        s["recs"].append(a)
        s["traffic_set"].add(a["traffic"])
        if a.get("tool"):
            s["tools"].add(a["tool"])
    for s in sessions:
        tcalls = [x for x in s["recs"] if x.get("method") == "tools/call"]
        n_tc = len(tcalls)
        span = max(0.001, s["last_t"] - s["t0"])
        non_nat = any(
            (t[len('crm_'):] in NON_NATIVE_CRM if t.startswith('crm_') else
             t[len('mes_'):] in NON_NATIVE_MES if t.startswith('mes_') else False)
            for t in s["tools"]
        )
        burst = n_tc >= 10 and (n_tc / span) >= 2.0
        script_like = bool(non_nat or burst or ("test_q15" in s["traffic_set"]))
        for a in s["recs"]:
            if a["traffic"] == "direct_raw":
                a["traffic"] = "direct_script" if script_like else "direct_other"

    summary = {}
    for label, lo, hi in (("w7", W7_START, W7_END), ("w2", W2_START, W7_END)):
        sub = [a for a in audit if lo <= a["_t"] < hi]
        tc = [a for a in sub if a.get("method") == "tools/call"]
        summary[label] = {
            "all_rows": len(sub), "tools_call": len(tc),
            "traffic_tools_call": dict(Counter(a["traffic"] for a in tc)),
            "traffic_all_methods": dict(Counter(a["traffic"] for a in sub)),
            "tools_list_by_traffic": dict(Counter(a["traffic"] for a in sub if a.get("method") == "tools/list")),
        }
    return summary


def cluster_completion_events(rows: Sequence[Mapping[str, Any]], gap_s: float = 1800.0) -> list[dict[str, Any]]:
    ts = sorted(float(r["t"]) for r in rows)
    clusters: list[list[float]] = []
    for t in ts:
        if not clusters or t - clusters[-1][-1] > gap_s:
            clusters.append([t])
        else:
            clusters[-1].append(t)
    return [{"start": c[0], "end": c[-1], "n_rows": len(c), "duration_s": c[-1] - c[0]} for c in clusters]


def build_sync_model(sync: dict, w_start: float, w_end: float) -> dict[str, Any]:
    lo = w_start - 12 * 3600
    crm_rows = [r for r in sync["crm_sync_log"]
                if not r["has_err"] and r["mode"] in ("incremental", "full_init", "formula_refresh") and r["t"] is not None]
    crm_clusters = cluster_completion_events(crm_rows, gap_s=1800.0)
    crm_batch_end = sorted({c["end"] for c in crm_clusters if lo <= c["end"] < w_end})
    crm_dual = sorted({t for c in crm_clusters for t in (c["start"], c["end"]) if lo <= t < w_end})
    prod_end = sorted({c["end"] for c in cluster_completion_events([r for r in crm_rows if r["entity"] in CRM_PRODUCT_ENTITIES], 1800.0)
                       if lo <= c["end"] < w_end})
    org_end = sorted({c["end"] for c in cluster_completion_events([r for r in crm_rows if r["entity"] in CRM_ORG_ENTITIES], 1800.0)
                      if lo <= c["end"] < w_end})
    # 实测 mes_sync_log.error 列在 status='ok' 时为空字符串 '' 而非 NULL（导致 error IS NOT NULL 恒为 True），
    # 因此成功判定以 status='ok' 为准，不再叠加 has_err 过滤。
    mes_rows = [r for r in sync["mes_sync_log"]
                if r["status"] == "ok" and r["mode"] in ("refresh", "init") and r["t"] is not None]
    mes_clusters = cluster_completion_events(mes_rows, gap_s=1800.0)
    mes_end = sorted({c["end"] for c in mes_clusters if lo <= c["end"] < w_end})
    mes_end_w = sorted({c["end"] for c in mes_clusters if w_start <= c["end"] < w_end})
    mes_dual = sorted({t for c in mes_clusters for t in (c["start"], c["end"]) if lo <= t < w_end})
    all_data_gen_dual = sorted(set(crm_dual) | set(mes_dual))

    in_w = [c for c in crm_clusters if w_start <= c["end"] < w_end]
    gaps_min = [(in_w[i]["end"] - in_w[i - 1]["end"]) / 60.0 for i in range(1, len(in_w))]
    durs_min = [c["duration_s"] / 60.0 for c in in_w]
    all_data_gen = sorted(set(crm_batch_end) | set(mes_end))
    return {
        "crm_batch_end_all": crm_batch_end,
        "crm_dual_all": crm_dual,
        "crm_product_gen_all": prod_end,
        "crm_org_gen_all": org_end,
        "mes_gen_all": mes_end,
        "all_data_gen_global": all_data_gen,
        "all_data_gen_dual": all_data_gen_dual,
        "rule_note": {
            "crm": "crm_sync_log 中 error IS NULL（has_err=False）且 mode in (incremental, full_init, formula_refresh) 的实体完成时间，按相邻间隔 >1800s 聚为一个同步批次，批次完成 bump=最后实体 finished_at；另提供起止双 bump 敏感性（all_data_gen_dual）。reconcile2_ids/reconcile_softdel（对账）默认不触发批次 bump。",
            "mes": "mes_sync_log 中 status='ok'、mode in (refresh, init)；实测 ok 行 error 列为空字符串非 NULL，故不以 error IS NULL 过滤；selftest 不 bump；gap>1800s 聚类取完成时间。",
            "cross_source_global_gen": "工作台结果缓存为防跨源拼接不一致，generation 采用 CRM/MES 任一数据域同步批次完成即 bump 的全局数据集 generation（all_data_gen_global）；更保守的起止双 bump 见 all_data_gen_dual。",
        },
        "summary": {
            "crm_batch_count_in_window": len(in_w),
            "crm_batch_completion_gaps_min_stats": stats_block(gaps_min),
            "crm_batch_duration_min_stats": stats_block(durs_min),
            "crm_batch_first5_end_bj": [_iso(c["end"]) for c in in_w[:5]],
            "crm_batch_last5_end_bj": [_iso(c["end"]) for c in in_w[-5:]],
            "mes_batch_completions_in_window": len(mes_end_w),
            "mes_batch_completion_times_bj": [_iso(t) for t in mes_end_w],
            "crm_dual_bumps_in_window": sum(1 for t in crm_dual if w_start <= t < w_end),
            "all_data_dual_bumps_in_window": sum(1 for t in all_data_gen_dual if w_start <= t < w_end),
            "crm_product_gen_bumps_in_window": sum(1 for t in prod_end if t >= w_start),
            "crm_org_gen_bumps_in_window": sum(1 for t in org_end if t >= w_start),
        },
    }


def build_ns(data: dict) -> dict[str, Any]:
    ev = data["ev"]
    build_tl = {}
    for key, srv in (("crm_server.py", "crm"), ("mes_server.py", "mes")):
        tl = []
        for r in sorted(ev["build_file_timelines"][key], key=lambda x: (x["mtime"], x["name"])):
            if r["server_build"] and (not tl or tl[-1][1] != r["server_build"]):
                tl.append((r["mtime"], r["server_build"]))
        build_tl[srv] = tl
    wiki_global_change = sorted({v["mtime"] for k, info in ev["wiki_files"].items()
                                 if k != "主Wiki" for v in info["versions"]})

    crm_proc = next(p for p in ev["processes"] if "api.mcp.standalone" in p["cmd"])
    crm_start_ts = datetime.strptime(crm_proc["lstart"], "%a %b %d %H:%M:%S %Y").replace(tzinfo=BJ).timestamp()
    # .bak 文件 mtime 是「覆盖前备份创建时刻」，其内容是被覆盖前的旧正文。
    # 进程启动后第一次覆盖前的最近一个 .bak，最贴近进程启动时磁盘文件内容（优于简单取 mtime<=start）。
    wiki_main_vers = sorted(ev["wiki_files"]["主Wiki"]["versions"], key=lambda v: v["mtime"])
    wiki_post_baks = sorted([v for v in wiki_main_vers if ".bak" in v["name"] and v["mtime"] > crm_start_ts],
                            key=lambda v: v["mtime"])
    wiki_pre = [v for v in wiki_main_vers if v["mtime"] <= crm_start_ts]
    at_start_wiki = wiki_post_baks[0] if wiki_post_baks else (wiki_pre[-1] if wiki_pre else wiki_main_vers[0])
    wiki_method = ("启动后首次落盘前即时备份 " + at_start_wiki["name"] + "（即覆盖前磁盘正文）") if wiki_post_baks else "启动前最近 mtime 版本"
    cur_wiki = wiki_main_vers[-1]
    reg_vers = sorted(ev["registry_versions"], key=lambda v: v["mtime"])
    reg_baks_all = [v for v in reg_vers if not v["name"].endswith(".json")]
    reg_post_baks = sorted([v for v in reg_baks_all if v["mtime"] > crm_start_ts], key=lambda v: v["mtime"])
    reg_pre = [v for v in reg_baks_all if v["mtime"] <= crm_start_ts]
    at_start_reg = reg_post_baks[0] if reg_post_baks else (reg_pre[-1] if reg_pre else reg_baks_all[0])
    reg_method = ("启动后首次落盘前即时备份 " + at_start_reg["name"] + "（即覆盖前磁盘 registry）") if reg_post_baks else "启动前最近 mtime 备份版本"
    cur_reg = [v for v in reg_vers if v["name"].endswith(".json")][-1]

    drift = {
        "crm_process_start_bj": _iso(crm_start_ts),
        "crm_wiki_disk_mtime_now_bj": _iso(cur_wiki["mtime"]),
        "crm_wiki_load_wiki_sha8_at_process_start_estimated": at_start_wiki["load_wiki_version"],
        "crm_wiki_at_start_evidence_method": wiki_method,
        "crm_wiki_load_wiki_sha8_disk_now": cur_wiki["load_wiki_version"],
        "crm_wiki_inmemory_vs_disk_drift": at_start_wiki["load_wiki_version"] != cur_wiki["load_wiki_version"],
        "metric_registry_version_at_process_start_estimated": at_start_reg["version"],
        "metric_registry_at_start_evidence_method": reg_method,
        "metric_registry_version_disk_now": cur_reg["version"],
        "registry_inmemory_vs_disk_drift": at_start_reg["version"] != cur_reg["version"],
        "registry_disk_mtime_now_bj": _iso(cur_reg["mtime"]),
        "note": "load_wiki 在模块 import 时读 crm_wiki.md（sha256(text.strip()) 前8位）；_METRIC_REGISTRY 启动加载。进程 16:49:54 启动后 17:39:38 crm_wiki.md 与 metric_registry.json 落盘更新；read_topic 实时 open 读磁盘。",
    }
    topic_change_times = []
    for k, info in ev["wiki_files"].items():
        if k == "主Wiki":
            continue
        prev_sha = None
        for v in info["versions"]:
            if v["sha256"] != prev_sha:
                topic_change_times.append(v["mtime"])
                prev_sha = v["sha256"]
    return {
        "build_tl": build_tl,
        "wiki_global_change": sorted(set(wiki_global_change)),
        "topic_sha_change_times": sorted(set(topic_change_times)),
        "restarts": ev["service_restarts_epoch"],
        "p1_05_drift_evidence": drift,
    }


def active_build(tl: Sequence[tuple[float, str]], t: float, fallback: str) -> str:
    val = fallback
    for mt, b in tl:
        if mt <= t:
            val = b
        else:
            break
    return val


# ===================== 通用在线事件驱动回放引擎 =====================

def run_online_replay(
    items: Sequence[Mapping[str, Any]],
    *,
    key_fn: Callable[[Mapping[str, Any], int], Any],
    gen_event_times: Sequence[float],
    ttl: float,
    gen_bound: bool,
    cacheable_fn: Callable[[Mapping[str, Any]], bool],
    meta_fn: Callable[[Mapping[str, Any]], tuple[float, float, Any]],
    clear_events: Sequence[tuple[float, Any]] = (),
    count_from: float,
    count_to: float,
    capacity: int = 4096,
) -> dict[str, Any]:
    cache = TTLResultCache(capacity=capacity)
    gen_times = sorted(set(float(t) for t in gen_event_times))
    gen_ptr = 0
    gen_now = 0

    events = []
    for idx, it in enumerate(items):
        events.append((it["t0"], 2, (idx, 0), "start", idx))
        events.append((it["t_done"], 2, (idx, 1), "end", idx))
    for cidx, (ct, scope_filter) in enumerate(clear_events):
        events.append((ct, 0, (cidx, -1), "clear", scope_filter))
    events.sort(key=lambda x: (x[0], x[1], x[2]))

    in_flight: dict[int, tuple[int, Any]] = {}
    reqs = cand_cacheable = hits = hits_in_subset = 0
    avoided_calls_parts: list[float] = []
    avoided_ms_parts: list[float] = []
    avoided_wall_s_parts: list[float] = []
    stale_cross_gen_hits = cross_subject_hits = hits_changed_data_version = 0
    stale_write_dropped = uncacheable_not_written = writes = 0
    hit_intervals: list[tuple[float, float]] = []
    hit_indices_set: set[int] = set()

    for t, prio, _, kind, payload in events:
        target = bisect.bisect_right(gen_times, t)
        gen_now += max(0, target - gen_ptr)
        gen_ptr = target

        if kind == "clear":
            if payload is None:
                cache.clear()
            else:
                for k in list(cache.d.keys()):
                    if isinstance(k, tuple) and k and k[0] == payload:
                        del cache.d[k]
            continue

        oid = payload
        it = items[oid]
        in_win = count_from <= it["t0"] < count_to

        if kind == "start":
            k = key_fn(it, gen_now if gen_bound else 0)
            ent = cache.get(k, t)
            cur_cacheable = cacheable_fn(it)
            if in_win:
                reqs += 1
                if cur_cacheable:
                    cand_cacheable += 1
            if ent is not None:
                if in_win:
                    hits += 1
                    if cur_cacheable:
                        hits_in_subset += 1
                    hit_indices_set.add(oid)
                    # 反事实节省按「本次命中请求自身在 S0 的真实上游执行次数/服务端耗时」计，
                    # 避免把写入者（尤其进程冷启动慢请求）的耗时反复乘到后续所有命中上。
                    m_calls, m_ms, _ = meta_fn(it)
                    avoided_calls_parts.append(m_calls)
                    avoided_ms_parts.append(m_ms)
                    avoided_wall_s_parts.append(max(0.0, (it["t_done"] - it["t0"]) - CACHE_LOOKUP_OVERHEAD_S))
                    if gen_now != ent["gen"]:
                        stale_cross_gen_hits += 1
                    if ent["writer_subj"] is not None and ent["writer_subj"] != it.get("subj"):
                        cross_subject_hits += 1
                    if ent.get("data_version") is not None and it.get("data_version") is not None:
                        if ent["data_version"] != it["data_version"]:
                            hits_changed_data_version += 1
                    dur_s = float(it.get("duration_s_for_union", (it["t_done"] - it["t0"])))
                    hit_intervals.append((t, t + dur_s))
            else:
                in_flight[oid] = (gen_now, k)
        else:
            pend = in_flight.pop(oid, None)
            if pend is None:
                continue
            tok_gen, write_key = pend
            if not cacheable_fn(it):
                if in_win:
                    uncacheable_not_written += 1
                continue
            if gen_now != tok_gen:
                if in_win:
                    stale_write_dropped += 1
                continue
            m_calls, m_ms, _ = meta_fn(it)
            cache.put(write_key, t, ttl, {
                "meta": (m_calls, m_ms), "gen": gen_now,
                "writer_subj": it.get("subj"), "data_version": it.get("data_version"),
            })
            writes += 1

    return {
        "candidate_requests": reqs,
        "candidate_cacheable_success": cand_cacheable,
        "hits": hits,
        "hit_rate_on_candidates": _unit_rate(hits, reqs),
        "hit_rate_on_cacheable_success_subset": _unit_rate(hits_in_subset, cand_cacheable),
        "hits_in_cacheable_subset": hits_in_subset,
        "hits_on_non_cacheable_requests": hits - hits_in_subset,
        "avoided_upstream_tool_executions": r4(math.fsum(avoided_calls_parts), 2),
        "avoided_server_exec_ms_sum": r4(math.fsum(avoided_ms_parts), 2),
        "avoided_server_exec_s_sum": r4(math.fsum(avoided_ms_parts) / 1000.0, 4),
        "avoided_bq_wall_s_serial_sum": r4(math.fsum(avoided_wall_s_parts), 4),
        "stale_hits_crossing_generation_bumps": stale_cross_gen_hits,
        "hits_with_different_data_version": hits_changed_data_version,
        "cross_subject_hits_count": cross_subject_hits,
        "stale_inflight_writes_dropped": stale_write_dropped,
        "uncacheable_responses_not_written": uncacheable_not_written,
        "cache_writes": writes,
        "cache_evictions": cache.evictions,
        "hit_upstream_interval_union_s": r4(union_len(hit_intervals), 4),
        "_hit_indices": sorted(hit_indices_set),
    }


def summarize_standalone(
    res: dict, items: Sequence[Mapping[str, Any]], scope_request_count: int, denom_label: str,
    pool_ms: Sequence[float], all_ms: Sequence[float], note: str, extra: dict | None = None,
) -> dict[str, Any]:
    req = res["candidate_requests"]
    hits = res["hits"]
    d = {
        "requests_in_scope": scope_request_count,
        "candidate_requests": req,
        "candidate_cacheable_success_subset": res["candidate_cacheable_success"],
        "hits": hits,
        "hit_rate_on_candidates": _unit_rate(hits, req),
        "hit_rate_on_cacheable_success_subset": _unit_rate(res["hits_in_cacheable_subset"], res["candidate_cacheable_success"]),
        "hits_in_cacheable_subset": res["hits_in_cacheable_subset"],
        "hits_on_non_cacheable_requests": res["hits_on_non_cacheable_requests"],
        "hits_share_of_scope_requests": _unit_rate(hits, scope_request_count),
        "scope_denom_label": denom_label,
        "avoided_upstream_tool_executions": res["avoided_upstream_tool_executions"],
        "avoided_server_exec_ms_sum_hit_durations": res["avoided_server_exec_ms_sum"],
        "avoided_server_exec_s_sum_hit_durations": res["avoided_server_exec_s_sum"],
        "hit_upstream_interval_union_s": res["hit_upstream_interval_union_s"],
        "stale_hits_crossing_generation_bumps": res["stale_hits_crossing_generation_bumps"],
        "hits_with_different_data_version": res["hits_with_different_data_version"],
        "cross_subject_hits_count": res["cross_subject_hits_count"],
        "stale_inflight_writes_dropped": res["stale_inflight_writes_dropped"],
        "uncacheable_responses_not_written": res["uncacheable_responses_not_written"],
        "mean_all_requests_ms": r4(math.fsum(all_ms) / len(all_ms), 2) if all_ms else None,
        "mean_cacheable_success_ms": r4(math.fsum(pool_ms) / len(pool_ms), 2) if pool_ms else None,
        "naive_all_mean_over_success_mean_ratio": r4((math.fsum(all_ms) / len(all_ms)) / (math.fsum(pool_ms) / len(pool_ms)), 4) if all_ms and pool_ms else None,
        "note": note,
    }
    if extra:
        d.update(extra)
    return d


# ===================== Plane M：MCP 审计流 =====================

def simulate_plane_m(data: dict, sync_model: dict, ns: dict, w_start: float, w_end: float, traffic_scope: str = "excl_test") -> dict:
    pre_lo = w_start - 12 * 3600
    audit = [a for a in data["audit"] if pre_lo <= a["_t"] < w_end]
    in_w = [a for a in data["audit"] if w_start <= a["_t"] < w_end]

    def in_traffic(a: Mapping[str, Any]) -> bool:
        if traffic_scope == "all":
            return True
        if traffic_scope == "excl_test":
            return a["traffic"] != "test_q15"
        if traffic_scope == "excl_test_and_script":
            return a["traffic"] not in ("test_q15", "direct_script")
        if traffic_scope == "workbench":
            return a["traffic"] == "workbench"
        raise ValueError(traffic_scope)

    # 候选与预热统一只纳入目标流量范围：剔除 test_q15/direct_script（在 excl_test 下），
    # 既避免非候选流量污染共享缓存写入，也保证 requests_in_scope == candidate_requests。
    scoped_audit = [a for a in audit if in_traffic(a)]
    scope_desc = {
        "excl_test": "剔除 test_q15 测试流量（保留 workbench / laiyang / direct_script / direct_other）",
        "excl_test_and_script": "严格口径：剔除 test_q15 与 direct_script（仅留 workbench / laiyang / direct_other；非原生工具直连会被启发式归为 direct_script）",
        "all": "全部流量（含测试与脚本）",
        "workbench": "仅 workbench 流量",
    }[traffic_scope]

    build_tl = ns["build_tl"]
    restarts = ns["restarts"]

    def make_a_item(a: Mapping[str, Any]) -> dict:
        dur_s = max(0.001, float(a.get("duration_ms") or 0.0) / 1000.0)
        return {"t0": a["_t"] - dur_s, "t_done": a["_t"], "duration_s_for_union": dur_s,
                "subj": None, "raw": a, "resp_ms": float(a.get("duration_ms") or 0.0)}

    def pools(items: Sequence[dict], cacheable_fn):
        w_items = [it for it in items if w_start <= it["t0"] < w_end]
        all_ms = [it["resp_ms"] for it in w_items]
        ok_ms = [it["resp_ms"] for it in w_items if cacheable_fn(it)]
        scope_n = len(w_items)
        return scope_n, all_ms, ok_ms

    # --- CACHE01 tools/list ---
    tl_items = [make_a_item(a) for a in scoped_audit if a.get("method") == "tools/list"]
    c01 = {}
    for placement, clear_ev in (
        ("process_local", [(t, None) for t in sorted(set(restarts["crm"] + restarts["mes"]))]),
        ("shared_store", []),
    ):
        for ttl in (30, 300, 900):
            res = run_online_replay(
                tl_items,
                key_fn=lambda it, g: (it["raw"].get("server"), it["raw"].get("role"),
                                      active_build(build_tl[str(it["raw"].get("server"))], it["t0"], "unknown"), "policy_v1"),
                gen_event_times=[], ttl=float(ttl), gen_bound=False, cacheable_fn=biz_ok,
                meta_fn=lambda it: (0.0, float(it["raw"].get("duration_ms") or 0.0), None),
                clear_events=clear_ev, count_from=w_start, count_to=w_end,
            )
            scope_n, all_ms, ok_ms = pools(tl_items, biz_ok)
            c01[f"{placement}_ttl{ttl}"] = summarize_standalone(
                res, tl_items, scope_n, f"窗口内 tools/list 请求总数（{scope_desc}）",
                ok_ms, all_ms,
                f"{placement} 部署、TTL={ttl}s；1 次命中少执行 1 次 MCP tools/list handler（减少服务端过滤/序列化 CPU，网络 RPC 是否省掉取决于部署位置）；响应仅审计 biz_ok 写入（process_local 在进程重启清空）",
                extra={"avoided_tools_list_handler_executions": res["hits"],
                       "hits_by_traffic_class": dict(Counter(tl_items[i]["raw"].get("traffic") for i in res["_hit_indices"])),
                       "candidate_requests_by_traffic_class": dict(Counter(
                           it["raw"].get("traffic") for it in tl_items if w_start <= it["t0"] < w_end)),
                       "avoided_upstream_tools_call_executions": 0,
                       "avoided_tools_list_ms_sum": res["avoided_server_exec_ms_sum"],
                       "avoided_tools_list_s_sum": res["avoided_server_exec_s_sum"]},
            )

    # --- CACHE02 crm_read_topic ---
    rt_items = [make_a_item(a) for a in scoped_audit if a.get("method") == "tools/call" and a.get("tool") == "crm_read_topic"]
    c02 = {}
    rt_ok_ms = [it["resp_ms"] for it in rt_items if w_start <= it["t0"] < w_end and biz_ok(it["raw"])]
    rt_all_ms = [it["resp_ms"] for it in rt_items if w_start <= it["t0"] < w_end]
    rt_scope_n = len(rt_all_ms)
    for placement, clear_ev in (("process_local", [(t, None) for t in sorted(set(restarts["crm"]))]), ("shared_store", [])):
        for ttl in (300, 1800, 3600):
            res = run_online_replay(
                rt_items, key_fn=lambda it, g: (it["raw"].get("role"), "ignore_topic_upper"),
                gen_event_times=[], ttl=float(ttl), gen_bound=False, cacheable_fn=biz_ok,
                meta_fn=lambda it: (1.0, float(it["raw"].get("duration_ms") or 0.0), None),
                clear_events=clear_ev, count_from=w_start, count_to=w_end,
            )
            c02[f"upper_bound_ignore_topic_{placement}_ttl{ttl}"] = summarize_standalone(
                res, rt_items, rt_scope_n, "crm_read_topic 非测试 tools/call 请求数（主分母）；括号另给 biz_ok 成功子集",
                rt_ok_ms, rt_all_ms,
                f"审计无 topic 参数：key 忽略 topic（{placement}, TTL={ttl}s）所得绝对数学上界，非实测命中率",
                extra={"is_upper_bound_only": True},
            )
    for k in (3, 11):
        for ttl in (300, 3600):
            ok_idx = 0
            enriched = []
            for it in rt_items:
                it2 = dict(it)
                it2["topic_idx"] = -1
                if biz_ok(it["raw"]):
                    it2["topic_idx"] = ok_idx % k
                    ok_idx += 1
                enriched.append(it2)
            res = run_online_replay(
                enriched, key_fn=lambda it, g: (it["topic_idx"], g),
                gen_event_times=ns["wiki_global_change"], ttl=float(ttl), gen_bound=True, cacheable_fn=biz_ok,
                meta_fn=lambda it: (1.0, float(it["raw"].get("duration_ms") or 0.0), None),
                clear_events=[], count_from=w_start, count_to=w_end,
            )
            c02[f"sensitivity_round_robin_k{k}_wiki_gen_ttl{ttl}"] = summarize_standalone(
                res, enriched, rt_scope_n, "crm_read_topic 非测试请求数",
                rt_ok_ms, rt_all_ms,
                f"合成假设：{k} 个不同专题均匀轮流访问（非实测分布）+ 任一专题文件 mtime 变化 bump 全局 wiki namespace + TTL={ttl}s",
                extra={"is_synthetic_topic_assumption": True},
            )

    # --- CACHE04 产品解析上界 ---
    c04 = {}
    for tool, gt in (("crm_resolve_product", sync_model["crm_product_gen_all"]),
                     ("mes_resolve_item", sync_model["mes_gen_all"])):
        items = [make_a_item(a) for a in scoped_audit if a.get("method") == "tools/call" and a.get("tool") == tool]
        all_ms = [it["resp_ms"] for it in items if w_start <= it["t0"] < w_end]
        ok_ms = [it["resp_ms"] for it in items if w_start <= it["t0"] < w_end and biz_ok(it["raw"])]
        scope_n = len(all_ms)
        for ttl in (60, 600, 1800):
            res = run_online_replay(
                items, key_fn=lambda it, g: (it["raw"].get("role"), g),
                gen_event_times=gt, ttl=float(ttl), gen_bound=True, cacheable_fn=biz_ok,
                meta_fn=lambda it: (1.0, float(it["raw"].get("duration_ms") or 0.0), None),
                clear_events=[], count_from=w_start, count_to=w_end,
            )
            c04[f"{tool}_upper_bound_role_gen_ttl{ttl}"] = summarize_standalone(
                res, items, scope_n, f"{tool} 非测试 tools/call 请求数",
                ok_ms, all_ms,
                f"查询词/客户上下文未入审计，key=(role, 产品映射 generation) 忽略查询词且假设同角色跨主体共享（TTL={ttl}s），是宽松上界而非实测命中率",
                extra={"is_upper_bound_only": True},
            )

    # --- CACHE05 专用工具不存在 ---
    c05_tool_counts = {t: sum(1 for a in in_w if a.get("tool") == t) for t in ("crm_department", "crm_user")}

    # --- CACHE06 直连 crm_ask_metric 上界（gen_bound 对照） ---
    c06 = {}
    am_items = [make_a_item(a) for a in scoped_audit if a.get("method") == "tools/call" and a.get("tool") == "crm_ask_metric"]
    am_all_ms = [it["resp_ms"] for it in am_items if w_start <= it["t0"] < w_end]
    am_ok_ms = [it["resp_ms"] for it in am_items if w_start <= it["t0"] < w_end and biz_ok(it["raw"])]
    am_scope_n = len(am_all_ms)
    for gen_bound in (True, False):
        for ttl in (60, 300):
            res = run_online_replay(
                am_items,
                key_fn=(lambda it, g: (it["raw"].get("role"), g)) if gen_bound else (lambda it, g: (it["raw"].get("role"), "nog")),
                gen_event_times=sync_model["crm_batch_end_all"], ttl=float(ttl), gen_bound=gen_bound, cacheable_fn=biz_ok,
                meta_fn=lambda it: (1.0, float(it["raw"].get("duration_ms") or 0.0), None),
                clear_events=[], count_from=w_start, count_to=w_end,
            )
            c06[f"{'gen_bound' if gen_bound else 'ttl_only'}_upper_bound_ttl{ttl}"] = summarize_standalone(
                res, am_items, am_scope_n, "crm_ask_metric 非测试 tools/call 请求数（含拒绝/错误请求作为必 miss 候选）",
                am_ok_ms, am_all_ms,
                f"直连 crm_ask_metric 忽略参数差异上界（TTL={ttl}s, gen_bound={gen_bound}）；注意 upper_bound 模型把不同指标的请求也合并，命中率与节省都不可当真值引用",
                extra={"is_upper_bound_only": True},
            )

    lat_cond = {}
    for tool in ("crm_ask_metric", "crm_query_view", "crm_query_performance", "crm_ask_scene",
                 "crm_resolve_product", "crm_read_topic", "crm_query_table", "mes_query_table"):
        rows = [a for a in in_w if a.get("method") == "tools/call" and a.get("tool") == tool and in_traffic(a)]
        all_d = [float(a.get("duration_ms") or 0.0) for a in rows]
        ok_d = [float(a.get("duration_ms") or 0.0) for a in rows if biz_ok(a)]
        non_ok_d = [float(a.get("duration_ms") or 0.0) for a in rows if not biz_ok(a)]
        lat_cond[tool] = {
            "all_requests": stats_block(all_d), "biz_ok_success": stats_block(ok_d),
            "non_biz_ok_rejected_or_exc": stats_block(non_ok_d),
            "mean_all_divided_by_mean_biz_ok": r4((math.fsum(all_d) / len(all_d)) / (math.fsum(ok_d) / len(ok_d)), 4) if all_d and ok_d else None,
        }

    denominators = {
        "tools_list_in_scope": sum(1 for a in in_w if a.get("method") == "tools/list" and in_traffic(a)),
        "tools_call_in_scope": sum(1 for a in in_w if a.get("method") == "tools/call" and in_traffic(a)),
        "tools_call_all_traffic": sum(1 for a in in_w if a.get("method") == "tools/call"),
        "biz_ok_tools_call_in_scope": sum(1 for a in in_w if a.get("method") == "tools/call" and in_traffic(a) and biz_ok(a)),
        "traffic_scope_label": scope_desc,
        "partial_visibility_caveat": "Plane M 仅用审计 ok/error_code/exc 判 biz_ok，信封内 partial/unverified 未落审计不可见，故候选中仍含不可写入部分，命中率方向偏保守但上界模型另有参数缺失放大。",
    }
    # 硬一致性校验：standalone 候选分母必须与分母表严格相等（不允许非候选流量混入）
    assert c01["process_local_ttl300"]["candidate_requests"] == denominators["tools_list_in_scope"]
    for k, v in c02.items():
        assert v["candidate_requests"] == rt_scope_n, k
    for k, v in c06.items():
        assert v["candidate_requests"] == am_scope_n, k

    return {
        "window": {"start_iso": _iso(w_start), "end_iso": _iso(w_end), "traffic_scope": traffic_scope},
        "denominators": denominators,
        "CACHE01_tools_list": c01,
        "CACHE02_read_topic": c02,
        "CACHE04_resolve": c04,
        "CACHE05_nonexistent_tools_counts": c05_tool_counts,
        "CACHE06_ask_metric_direct_upper": c06,
        "conditional_latency_by_tool": lat_cond,
    }


# ===================== Plane W：工作台 bq / 轮次层 =====================

def _build_bq_items(data: dict, w_start: float, w_end: float) -> list[dict]:
    wb = data["wb"]
    runs_map = {r["id"]: r for r in wb["task_runs"]}
    pre_lo = w_start - 12 * 3600
    items = []
    for b in wb["business_queries_matched"]:
        if not (pre_lo <= b["t0"] < w_end):
            continue
        r = runs_map.get(b["run_id"]) or {}
        items.append({
            "t0": b["t0"], "t_done": max(b["t0"], b["t1"]), "duration_s_for_union": max(0.0, b["t1"] - b["t0"]),
            "subj": r.get("subject_hmac"), "turn_hmac": r.get("turn_hmac") or b["run_id"],
            "conv_hmac": r.get("conv_hmac"), "data_version": b.get("data_version"),
            "b": b, "b_id": b["id"],
        })
    items.sort(key=lambda x: (x["t0"], x["b_id"]))
    return items


class LayerSpec:
    def __init__(self, code: str, target_fn, key_fn, ttl: float, gen_times: Sequence[float],
                 gen_bound: bool, cross_subject_ok: bool = False):
        self.code = code
        self.target_fn = target_fn
        self.key_fn = key_fn
        self.ttl = ttl
        self.gen_times = sorted(set(float(t) for t in gen_times))
        self.gen_bound = gen_bound
        self.cache = TTLResultCache()


def _run_bq_pipeline(
    items: Sequence[Mapping[str, Any]],
    specs: Sequence[LayerSpec],
    cacheable_fn: Callable[[Mapping[str, Any]], bool],
    count_from: float,
    count_to: float,
) -> dict[str, Any]:
    """按 specs 优先级顺序做多层缓存管线（首个命中即停止，绝不重复计节省）。"""
    gen_ptr = {id(s): 0 for s in specs}
    gen_now = {id(s): 0 for s in specs}
    all_gen_times = sorted(set(t for s in specs for t in s.gen_times))
    g_ptr = 0
    g_now = 0  # 全局合并时钟 + 各层独立 bisect 推进
    events = []
    for idx, it in enumerate(items):
        events.append((it["t0"], 1, (idx, 0), "start", idx))
        events.append((it["t_done"], 1, (idx, 1), "end", idx))
    events.sort(key=lambda x: (x[0], x[1], x[2]))

    in_flight: dict[int, list[tuple[LayerSpec, Any, int]]] = {}
    layer_hits = {s.code: 0 for s in specs}
    layer_writes = {s.code: 0 for s in specs}
    layer_stale_drop = {s.code: 0 for s in specs}
    unique_hit_orders: set[int] = set()
    unique_hit_layer: dict[int, str] = {}
    # 统计跨主体命中（写入者与命中者 subj 不同）与不同 data_version 命中
    cross_subj_hits_by_layer = {s.code: 0 for s in specs}
    changed_dv_hits_by_layer = {s.code: 0 for s in specs}
    requests_total = 0
    candidate_cacheable_total = 0

    for t, _, _, kind, oid in events:
        # 推进各层 generation 到 t
        for s in specs:
            gt = s.gen_times
            target = bisect.bisect_right(gt, t)
            if target > gen_ptr[id(s)]:
                gen_now[id(s)] += target - gen_ptr[id(s)]
                gen_ptr[id(s)] = target

        it = items[oid]
        in_win = count_from <= it["t0"] < count_to

        if kind == "start":
            if in_win:
                requests_total += 1
                if cacheable_fn(it["b"]):
                    candidate_cacheable_total += 1
            pend_list = []
            hit_this = False
            for s in specs:
                if not s.target_fn(it):
                    continue
                g_use = gen_now[id(s)] if s.gen_bound else 0
                k = s.key_fn(it, g_use)
                ent = s.cache.get(k, t)
                if ent is not None and not hit_this:
                    hit_this = True
                    unique_hit_orders.add(oid)
                    unique_hit_layer[oid] = s.code
                    if in_win:
                        layer_hits[s.code] += 1
                        if ent["writer_subj"] is not None and ent["writer_subj"] != it.get("subj"):
                            cross_subj_hits_by_layer[s.code] += 1
                        if ent.get("data_version") is not None and it.get("data_version") != ent["data_version"]:
                            changed_dv_hits_by_layer[s.code] += 1
                elif not hit_this:
                    pend_list.append((s, k, gen_now[id(s)]))
            if not hit_this:
                in_flight[oid] = pend_list
            else:
                # 命中上层后，下层不应在本次请求完成后补写缓存（保持层间填充规则一致：仅 miss 穿过的层在成功时填充）
                # 为保证缓存命中率可解释，采用「只有 miss 的层才在完成后写入」策略：pend_list 仅记录未命中层
                # 若命中了第 1 层，第 2 层未查询过，这里只把 pend_list（实际未命中的层）写回即可
                in_flight[oid] = pend_list
        else:
            pend_list = in_flight.pop(oid, None)
            if pend_list is None:
                continue
            ok_c = cacheable_fn(it["b"])
            for s, wkey, tok_g in pend_list:
                if not ok_c:
                    continue
                if gen_now[id(s)] != tok_g:
                    if in_win:
                        layer_stale_drop[s.code] += 1
                    continue
                s.cache.put(wkey, t, s.ttl, {
                    "writer_subj": it.get("subj"), "data_version": it.get("data_version"), "t_write": t,
                })
                if in_win:
                    layer_writes[s.code] += 1

    # 汇总唯一命中集合的服务端/上游节省（每个被命中 bq 只算一次其 up_tc_total 与 up_tc_ms_total）
    uniq_indices = [i for i in sorted(unique_hit_orders) if count_from <= items[i]["t0"] < count_to]
    uniq_items = [items[i] for i in uniq_indices]
    avoided_tc = sum(it["b"]["up_tc_total"] for it in uniq_items)
    avoided_ms = math.fsum(it["b"]["up_tc_ms_total"] for it in uniq_items)
    avoided_list_rpc = sum(it["b"]["up_tools_list_count"] for it in uniq_items if it["b"]["resource"] == "tools")
    avoided_tc_by_layer = {s.code: 0 for s in specs}
    avoided_ms_layer_parts: dict[str, list[float]] = {s.code: [] for s in specs}
    avoided_list_rpc_by_layer = {s.code: 0 for s in specs}
    for i in uniq_indices:
        lc = unique_hit_layer.get(i)
        if lc is not None:
            avoided_tc_by_layer[lc] += items[i]["b"]["up_tc_total"]
            avoided_ms_layer_parts[lc].append(items[i]["b"]["up_tc_ms_total"])
            if items[i]["b"]["resource"] == "tools":
                avoided_list_rpc_by_layer[lc] += items[i]["b"]["up_tools_list_count"]
    return {
        "requests_total_all_bq": requests_total,
        "candidate_cacheable_bq_subset": candidate_cacheable_total,
        "unique_hits_total": len(uniq_items),
        "hits_by_winning_layer": layer_hits,
        "avoided_tc_by_winning_layer": avoided_tc_by_layer,
        "avoided_ms_by_winning_layer": {k: r4(math.fsum(v), 4) for k, v in avoided_ms_layer_parts.items()},
        "avoided_list_rpc_by_winning_layer": avoided_list_rpc_by_layer,
        "layer_writes_in_window": layer_writes,
        "stale_inflight_writes_dropped_by_layer": layer_stale_drop,
        "cross_subject_hits_by_layer": cross_subj_hits_by_layer,
        "hits_with_different_data_version_by_layer": changed_dv_hits_by_layer,
        "avoided_upstream_tools_call_executions": avoided_tc,
        "avoided_upstream_server_ms_sum": r4(avoided_ms, 2),
        "avoided_upstream_server_s_sum": r4(avoided_ms / 1000.0, 4),
        "avoided_tools_list_rpc_on_tools_resource_hits": avoided_list_rpc,
        "_hit_indices": sorted(i for i in unique_hit_orders if count_from <= items[i]["t0"] < count_to),
        "_hit_layer_map": {str(k): v for k, v in sorted(unique_hit_layer.items())
                           if count_from <= items[int(k)]["t0"] < count_to},
    }


def _wall_clock_metrics(data: dict, items: Sequence[Mapping[str, Any]], hit_indices: Sequence[int],
                        w_start: float, w_end: float) -> dict[str, Any]:
    hit_set = set(hit_indices)
    hit_b_ids = {items[i]["b_id"] for i in hit_set}
    runs_map = {r["id"]: r for r in data["wb"]["task_runs"]}
    fg_map = data["wb"]["fg_model_intervals_by_run"]

    ext_bq_in_win = [it for it in items if it["b"]["scope"] in ("crm", "mes") and w_start <= it["t0"] < w_end]
    run_ids = sorted({it["b"]["run_id"] for it in ext_bq_in_win})

    bq_by_run: dict[str, list[Mapping[str, Any]]] = {rid: [] for rid in run_ids}
    for it in items:
        if it["b"]["scope"] in ("crm", "mes") and it["b"]["run_id"] in bq_by_run:
            bq_by_run[it["b"]["run_id"]].append(it)

    e2e_parts: list[float] = []
    fg_raw_parts: list[float] = []
    fg_clip_parts: list[float] = []
    pure_before_parts: list[float] = []
    pure_after_parts: list[float] = []
    bq_before_parts: list[float] = []
    bq_after_parts: list[float] = []
    serial_saved_parts: list[float] = []

    for rid in run_ids:
        r = runs_map[rid]
        s = r["started_at"] or min(x["t0"] for x in bq_by_run[rid])
        e = r["ended_at"] or max(x["t_done"] for x in bq_by_run[rid])
        if e <= s:
            continue
        e2e_parts.append(e - s)
        fg_raw = [(a, b) for a, b in fg_map.get(rid, []) if b > a]
        fg_clip = [(max(s, a), min(e, b)) for a, b in fg_raw if min(e, b) > max(s, a)]
        fg_raw_parts.append(union_len(fg_raw))
        fg_clip_parts.append(union_len(fg_clip))

        bq_before, bq_after = [], []
        for it in bq_by_run[rid]:
            t0, t1 = it["t0"], it["t_done"]
            bq_before.append((t0, t1))
            if it["b_id"] in hit_b_ids:
                t1_eff = min(t1, t0 + CACHE_LOOKUP_OVERHEAD_S)
                bq_after.append((t0, t1_eff))
                serial_saved_parts.append(max(0.0, (t1 - t0) - (t1_eff - t0)))
            else:
                bq_after.append((t0, t1))
        bq_before_parts.append(union_len(bq_before))
        bq_after_parts.append(union_len(bq_after))
        pure_before_parts.append(nonoverlap_after_subtract(bq_before, fg_clip))
        pure_after_parts.append(nonoverlap_after_subtract(bq_after, fg_clip))

    e2e_sum = math.fsum(e2e_parts)
    fg_union_raw_sum = math.fsum(fg_raw_parts)
    fg_union_clip_sum = math.fsum(fg_clip_parts)
    pure_bq_before_sum = math.fsum(pure_before_parts)
    pure_bq_after_sum = math.fsum(pure_after_parts)
    serial_saved_sum = math.fsum(serial_saved_parts)
    wall_saved_nonoverlap = max(0.0, pure_bq_before_sum - pure_bq_after_sum)
    return {
        "runs_analyzed": len(run_ids),
        "e2e_wall_sum_s": r4(e2e_sum, 2),
        "model_foreground_http_union_raw_s": r4(fg_union_raw_sum, 2),
        "model_foreground_http_share_of_e2e_raw_pct": r4(fg_union_raw_sum / e2e_sum * 100, 2) if e2e_sum else None,
        "model_foreground_http_share_of_e2e_clipped_pct": r4(fg_union_clip_sum / e2e_sum * 100, 2) if e2e_sum else None,
        "pure_nonoverlap_bq_before_s": r4(pure_bq_before_sum, 2),
        "pure_nonoverlap_bq_before_share_of_e2e_pct": r4(pure_bq_before_sum / e2e_sum * 100, 2) if e2e_sum else None,
        "pure_nonoverlap_bq_after_s": r4(pure_bq_after_sum, 2),
        "wall_clock_saving_lower_nonoverlap_model_s": r4(wall_saved_nonoverlap, 3),
        "wall_clock_saving_upper_serial_bq_sum_s": r4(serial_saved_sum, 3),
        "wall_clock_saving_range_pct_of_e2e": [r4(wall_saved_nonoverlap / e2e_sum * 100, 4),
                                             r4(serial_saved_sum / e2e_sum * 100, 4)] if e2e_sum else None,
        "method_note": (
            f"下沿=原地压缩近似：将被命中 bq 区间原地压缩为最多 {int(CACHE_LOOKUP_OVERHEAD_S*1000)}ms 后计算 measure(union(bq)\\union(fg_model)) 前后差值并截断非负，未做完整时间轴前移重排；"
            f"上沿=同 run 内串行 bq 墙钟总和缩减（每次命中 bq 仅保留 {int(CACHE_LOOKUP_OVERHEAD_S*1000)}ms 本地缓存查找开销，未计跨机 Redis RTT）。"
            "假设模型轮数不变、缓存命中不改变 token 量；缓存不节省模型思考与生成大头。"
        ),
    }


def make_wb_specs(
    sync_model: dict, ns: dict,
    enable: dict[str, bool],
    ttl_map: dict[str, float],
    gen_bound_map: dict[str, bool] | None = None,
    c06_resource_scope: str = "query_performance",
    c06_cross_subject: bool = False,
    c03_key_mode: str = "turn",
    session_bucket_of: dict[str, int] | None = None,
) -> list[LayerSpec]:
    gb = gen_bound_map or {}
    specs = []
    # CACHE03 轮内去重（优先级最高）
    if enable.get("CACHE03", False):
        ttl = ttl_map.get("CACHE03", 30.0)
        g_times = sync_model["all_data_gen_global"] if gb.get("CACHE03", True) else []

        def c03_target(it):
            return True

        def c03_key(it, g):
            b = it["b"]
            scope_part = it["turn_hmac"]
            if c03_key_mode == "session120s":
                scope_part = ("sess120", session_bucket_of[b["id"]])
            elif c03_key_mode == "caller_admin_only":
                scope_part = "admin_all"
            if c03_key_mode == "ignore_params":
                return ("C03_np", scope_part, b["scope"], b["resource"], g)
            return ("C03", scope_part, b["scope"], b["resource"], b["params_digest"], g)

        specs.append(LayerSpec("CACHE03", c03_target, c03_key, ttl, g_times, gb.get("CACHE03", True)))

    # CACHE01 工作台 tools 目录资源缓存（只针对 resource='tools' bq）
    if enable.get("CACHE01", False):
        ttl = ttl_map.get("CACHE01", 300.0)
        build_tl = ns["build_tl"]

        def c01_key(it, g):
            b = it["b"]
            srv = "crm" if b["scope"] == "crm" else "mes"
            sb = active_build(build_tl[srv], it["t0"], "unknown")
            return ("C01wb", b["scope"], "role_domain", sb, b["params_digest"])

        specs.append(LayerSpec("CACHE01", lambda it: it["b"]["resource"] == "tools", c01_key, ttl, [], False))

    # CACHE05 组织/通讯录代理（工作台 people 资源；上游为企业微信通讯录本地查询而非 MCP tools/call）
    if enable.get("CACHE05", False):
        ttl = ttl_map.get("CACHE05", 600.0)
        gt = sync_model["crm_org_gen_all"]
        specs.append(LayerSpec(
            "CACHE05", lambda it: it["b"]["resource"] == "people",
            lambda it, g: ("C05", it["subj"], it["b"]["params_digest"], g),
            ttl, gt, True,
        ))

    # CACHE06 结果缓存（默认关）
    if enable.get("CACHE06", False):
        ttl = ttl_map.get("CACHE06", 60.0)
        gt = sync_model["all_data_gen_global"] if gb.get("CACHE06", True) else []
        target_set = {"query_performance"} if c06_resource_scope in ("query_performance", "query_performance_only") else CACHE06_PROXY_RESOURCES

        def c06_key(it, g):
            b = it["b"]
            subj_part = "SHARED_ROLE_DOMAIN" if c06_cross_subject else it["subj"]
            return ("C06", subj_part, b["scope"], b["resource"], b["params_digest"], g)

        specs.append(LayerSpec(
            "CACHE06", lambda it: it["b"]["resource"] in target_set and it["b"]["scope"] in ("crm", "mes"),
            c06_key, ttl, gt, gb.get("CACHE06", True),
        ))
    return specs


def _fmt_wb_pipeline(res: dict, items: Sequence[Mapping[str, Any]], data: dict, w_start: float, w_end: float,
                     note: str, specs: Sequence[LayerSpec] = ()) -> dict[str, Any]:
    hit_idx = res["_hit_indices"]
    all_ext_tc_base = sum(it["b"]["up_tc_total"] for it in items
                          if w_start <= it["t0"] < w_end and it["b"]["scope"] in ("crm", "mes"))
    all_ext_ms_base = math.fsum(it["b"]["up_tc_ms_total"] for it in items
                          if w_start <= it["t0"] < w_end and it["b"]["scope"] in ("crm", "mes"))
    wc = _wall_clock_metrics(data, items, hit_idx, w_start, w_end)
    per_layer = {}
    for s in specs:
        t_cnt = sum(1 for it in items if s.target_fn(it) and w_start <= it["t0"] < w_end)
        h_won = res["hits_by_winning_layer"].get(s.code, 0)
        per_layer[s.code] = {
            "own_target_candidate_requests": t_cnt,
            "hits_won_by_this_layer_in_tier": h_won,
            "hits_won_divided_by_own_target_candidates": r4(h_won / t_cnt, 6) if t_cnt else None,
            "avoided_upstream_tools_calls_attributable": res["avoided_tc_by_winning_layer"].get(s.code, 0),
            "avoided_upstream_server_s_attributable": r4(res["avoided_ms_by_winning_layer"].get(s.code, 0.0) / 1000.0, 4),
            "avoided_tools_list_rpc_attributable": res["avoided_list_rpc_by_winning_layer"].get(s.code, 0),
        }
    return {
        "note": note,
        "requests_total_bq_in_window": res["requests_total_all_bq"],
        "candidate_cacheable_bq_subset": res["candidate_cacheable_bq_subset"],
        "unique_hits_bq": res["unique_hits_total"],
        "hits_by_winning_layer": res["hits_by_winning_layer"],
        "per_layer_in_tier_attributable_no_double_count": per_layer,
        "layer_writes_in_window": res["layer_writes_in_window"],
        "stale_inflight_writes_dropped_by_layer": res["stale_inflight_writes_dropped_by_layer"],
        "cross_subject_hits_by_layer": res["cross_subject_hits_by_layer"],
        "hits_with_different_data_version_by_layer": res["hits_with_different_data_version_by_layer"],
        "avoided_upstream_tools_call_executions": res["avoided_upstream_tools_call_executions"],
        "avoided_upstream_server_ms_sum": res["avoided_upstream_server_ms_sum"],
        "avoided_upstream_server_s_sum": res["avoided_upstream_server_s_sum"],
        "avoided_tools_list_rpc_on_tools_resource_hits": res["avoided_tools_list_rpc_on_tools_resource_hits"],
        "baseline_external_bq_upstream_tools_call_total": all_ext_tc_base,
        "baseline_external_bq_upstream_server_ms_total": r4(all_ext_ms_base, 2),
        "share_of_external_bq_upstream_tools_call_saved": _unit_rate(res["avoided_upstream_tools_call_executions"], all_ext_tc_base),
        "share_of_external_bq_upstream_server_time_saved": _unit_rate(res["avoided_upstream_server_ms_sum"], all_ext_ms_base),
        "wall_clock_model": wc,
        "avoided_upstream_tools_calls_by_day_bj": dict(Counter({
            dstr: sum(items[i]["b"]["up_tc_total"] for i in hit_idx
                      if datetime.fromtimestamp(items[i]["t0"], BJ).strftime("%Y-%m-%d") == dstr)
            for dstr in {datetime.fromtimestamp(items[i]["t0"], BJ).strftime("%Y-%m-%d") for i in hit_idx}
        })),
    }


def simulate_plane_w(data: dict, sync_model: dict, ns: dict, w_start: float, w_end: float) -> dict:
    items = _build_bq_items(data, w_start, w_end)
    w_items = [it for it in items if w_start <= it["t0"] < w_end]
    ext_items = [it for it in w_items if it["b"]["scope"] in ("crm", "mes")]
    runs_map = {r["id"]: r for r in data["wb"]["task_runs"]}

    # 会话桶（近似无 trace_id 对照）：原模型按 scope 全局切桶（不按用户，会跨主体合并）；
    # 另给一个按 (subj, scope) 切桶并带 subj 入键的对照，量化「按用户切桶但缺精确轮次」的剩余偏差。
    sess_bucket_of = {}
    subj_sess_bucket_of = {}
    cur_sess: dict[Any, int] = {}
    last_t: dict[Any, float] = {}
    for it in sorted(items, key=lambda x: (x["t0"], x["b_id"])):
        srv = it["b"]["scope"]
        for prefix, group_key, out_map in (("s", srv, sess_bucket_of), ("u", (it["subj"], srv), subj_sess_bucket_of)):
            gk = (prefix, group_key)
            if gk not in cur_sess or (it["t0"] - last_t[gk]) > 120:
                cur_sess[gk] = cur_sess.get(gk, -1) + 1
            out_map[it["b_id"]] = cur_sess[gk]
            last_t[gk] = max(it["t_done"], last_t.get(gk, 0.0))

    # 独立单层模拟函数（同一 _run_bq_pipeline 引擎只放一层 -> 与管线语义 100% 一致）
    def run_single(spec: LayerSpec) -> dict:
        res = _run_bq_pipeline(items, [spec], lambda b: bq_cacheable(b), w_start, w_end)
        sub_items = [items[i] for i in res["_hit_indices"]]
        target_mask = [it for it in items if spec.target_fn(it)]
        target_w = [it for it in target_mask if w_start <= it["t0"] < w_end]
        # 候选分母 = 目标资源范围内全部请求（含 partial/error 必 miss 请求），由引擎 candidate 逻辑复核：
        # 独立单层引擎中 requests_total_all_bq 是所有 bq，故这里显式以 target_w 数量作为候选分母并另给命中数
        cand_n = len(target_w)
        cand_cacheable = sum(1 for it in target_w if bq_cacheable(it["b"]))
        hits = len(sub_items)
        # 校验 hits <= target_w 且所有命中 b_id 属于 target_w
        tids = {it["b_id"] for it in target_w}
        assert all(it["b_id"] in tids for it in sub_items)
        avoided_tc = sum(it["b"]["up_tc_total"] for it in sub_items)
        avoided_ms = math.fsum(it["b"]["up_tc_ms_total"] for it in sub_items)
        # 条件耗时：命中 bq 的网关 dur_s 分布 vs 目标可缓存成功池 dur_s 分布
        hit_wall_s = math.fsum(max(0.0, it["t_done"] - it["t0"]) for it in sub_items)
        pool_wall_s = math.fsum(max(0.0, it["t_done"] - it["t0"]) for it in target_w if bq_cacheable(it["b"]))
        all_wall_s = math.fsum(max(0.0, it["t_done"] - it["t0"]) for it in target_w)
        hits_in_subset = sum(1 for it in sub_items if bq_cacheable(it["b"]))
        d = {
            "requests_of_target_resource_in_window": cand_n,
            "candidate_requests": cand_n,
            "candidate_cacheable_success_subset": cand_cacheable,
            "hits": hits,
            "hit_rate_on_candidates": _unit_rate(hits, cand_n),
            "hit_rate_on_cacheable_success_subset": _unit_rate(hits_in_subset, cand_cacheable),
            "hits_in_cacheable_subset": hits_in_subset,
            "hits_on_non_cacheable_requests": hits - hits_in_subset,
            "hits_share_of_all_workbench_bq": _unit_rate(hits, len(w_items)),
            "hits_share_of_external_bq": _unit_rate(hits, len(ext_items)),
            "avoided_upstream_tool_executions": avoided_tc,
            "avoided_upstream_server_ms_sum_hit_durations": r4(avoided_ms, 2),
            "avoided_upstream_server_s_sum_hit_durations": r4(avoided_ms / 1000.0, 4),
            "avoided_gateway_bq_wall_s_serial_sum": r4(hit_wall_s, 4),
            "hits_by_scope_resource": dict(Counter(f"{it['b']['scope']}:{it['b']['resource']}" for it in sub_items)),
            "avoided_upstream_tools_calls_by_scope_resource": dict(
                Counter({k: sum(it["b"]["up_tc_total"] for it in sub_items
                                if f"{it['b']['scope']}:{it['b']['resource']}" == k)
                         for k in {f"{it['b']['scope']}:{it['b']['resource']}" for it in sub_items}})
            ),
            "target_pool_all_requests_mean_dur_ms": r4(all_wall_s / cand_n * 1000, 2) if cand_n else None,
            "target_pool_cacheable_success_mean_dur_ms": r4(pool_wall_s / cand_cacheable * 1000, 2) if cand_cacheable else None,
            "target_pool_partial_count": sum(1 for it in target_w if it["b"]["coverage_status"] == "partial"),
            "stale_inflight_writes_dropped": res["stale_inflight_writes_dropped_by_layer"].get(spec.code, 0),
        }
        if spec.code == "CACHE03" and spec.ttl == 30.0 and spec.gen_bound and sub_items:
            hit_days = sorted({datetime.fromtimestamp(it["t0"], BJ).strftime("%Y-%m-%d") for it in sub_items})
            non_as = [it for it in sub_items if it["b"]["resource"] != "ask_scene"]
            d["concentration_evidence"] = {
                "hit_distinct_subjects": len({it["subj"] for it in sub_items}),
                "hit_distinct_runs": len({it["b"]["run_id"] for it in sub_items}),
                "hit_distinct_days_bj": len(hit_days),
                "hit_days_bj": hit_days,
                "hits_excluding_ask_scene": len(non_as),
                "avoided_upstream_tc_excluding_ask_scene": sum(it["b"]["up_tc_total"] for it in non_as),
                "avoided_upstream_server_s_excluding_ask_scene": r4(math.fsum(it["b"]["up_tc_ms_total"] for it in non_as) / 1000.0, 4),
            }
        # 直接从独立引擎补跨 generation 统计与 data_version 变化统计（用 run_online_replay 复核一次完全等价）
        chk = run_online_replay(
            [it for it in items if spec.target_fn(it)],
            key_fn=lambda it, g, s=spec: s.key_fn(it, g),
            gen_event_times=spec.gen_times, ttl=spec.ttl, gen_bound=spec.gen_bound,
            cacheable_fn=lambda b: bq_cacheable(b), meta_fn=lambda it: (it["b"]["up_tc_total"], it["b"]["up_tc_ms_total"], None),
            count_from=w_start, count_to=w_end,
        )
        assert chk["hits"] == hits and chk["candidate_requests"] == cand_n, (chk["hits"], hits, chk["candidate_requests"], cand_n)
        d["stale_hits_crossing_generation_bumps"] = chk["stale_hits_crossing_generation_bumps"]
        d["hits_with_different_data_version"] = chk["hits_with_different_data_version"]
        d["cross_subject_hits_count"] = chk["cross_subject_hits_count"]
        d.pop("stale_hits_crossing_sync_bumps", None)
        return d

    # --- CACHE03 多作用域/多 TTL/近似偏差对照 ---
    c03 = {}
    for ttl in (10, 30, 60, 300):
        c03[f"turn_exact_ttl{ttl}_gen_bound"] = run_single(LayerSpec(
            "CACHE03", lambda it: True,
            lambda it, g: ("C03", it["turn_hmac"], it["b"]["scope"], it["b"]["resource"], it["b"]["params_digest"], g),
            float(ttl), sync_model["all_data_gen_global"], True,
        ))
    # 纯 TTL 不绑 generation（跨同步脏读检查）
    for ttl in (30, 60):
        c03[f"turn_exact_ttl{ttl}_ttl_only_no_gen"] = run_single(LayerSpec(
            "CACHE03", lambda it: True,
            lambda it, g: ("C03", it["turn_hmac"], it["b"]["scope"], it["b"]["resource"], it["b"]["params_digest"]),
            float(ttl), sync_model["all_data_gen_global"], False,
        ))
    # 无 trace_id 近似偏差对照（均带精确 params_digest，隔离「缺 trace_id」单一变量）
    c03["approx_session120s_bucket_with_exact_params_ttl60"] = run_single(LayerSpec(
        "CACHE03", lambda it: True,
        lambda it, g: ("C03", ("sess120", sess_bucket_of[it["b"]["id"]]), it["b"]["scope"], it["b"]["resource"], it["b"]["params_digest"], g),
        60.0, sync_model["all_data_gen_global"], True,
    ))
    c03["approx_session120s_bucket_with_exact_params_ttl60"]["note"] = (
        "120s 桶按 scope（crm/mes）全局切分且键中不含 subj：会把时间相近的不同用户合并进同一桶，"
        "cross_subject_hits_count 字段为实测跨主体命中次数，严禁解释为纯同会话跨轮复用。"
    )
    c03["approx_subj_idle120s_bucket_with_exact_params_ttl60"] = run_single(LayerSpec(
        "CACHE03", lambda it: True,
        lambda it, g: ("C03sub", ("usess120", it["subj"], subj_sess_bucket_of[it["b"]["id"]]), it["b"]["scope"], it["b"]["resource"], it["b"]["params_digest"], g),
        60.0, sync_model["all_data_gen_global"], True,
    ))
    c03["approx_subj_idle120s_bucket_with_exact_params_ttl60"]["note"] = (
        "改进近似：120s 空闲桶改按 (subj, scope) 切分且键含 subj（cross_subject_hits 必为 0），仍非精确 turn_id。"
    )
    # 审计极端近似：同 caller（工作台 admin 全同）且忽略参数
    c03["approx_all_admin_ignoring_params_ttl60_upper"] = run_single(LayerSpec(
        "CACHE03", lambda it: True,
        lambda it, g: ("C03n", it["b"]["scope"], it["b"]["resource"], g),
        60.0, sync_model["all_data_gen_global"], True,
    ))
    # 外部 CRM/MES 子集上的真单轮重复（排除 airesults 本地库查询干扰）
    ext_c03_spec = LayerSpec(
        "CACHE03", lambda it: it["b"]["scope"] in ("crm", "mes"),
        lambda it, g: ("C03", it["turn_hmac"], it["b"]["scope"], it["b"]["resource"], it["b"]["params_digest"], g),
        30.0, sync_model["all_data_gen_global"], True,
    )
    c03["external_crm_mes_only_turn_ttl30_gen_bound"] = run_single(ext_c03_spec)
    # 分页/游标验证：limit 不同或 offset/cursor 不同不会同 params_digest（直接从 safe_params 验证）
    distinct_limit_keys_same_turn = 0
    # single-flight 在途合并：同 turn 同 key 区间重叠数量
    in_flight_overlap_pairs = 0
    by_turn: dict[Any, list[Mapping[str, Any]]] = defaultdict(list)
    for it in w_items:
        by_turn[it["turn_hmac"]].append(it)
    for th, lst in by_turn.items():
        lst = sorted(lst, key=lambda x: (x["t0"], x["b_id"]))
        for i in range(len(lst)):
            for j in range(i + 1, len(lst)):
                if lst[j]["t0"] >= lst[i]["t_done"]:
                    break
                if (lst[i]["b"]["scope"], lst[i]["b"]["resource"], lst[i]["b"]["params_digest"]) == \
                   (lst[j]["b"]["scope"], lst[j]["b"]["resource"], lst[j]["b"]["params_digest"]):
                    in_flight_overlap_pairs += 1

    # --- CACHE01 工作台 tools 目录资源 ---
    c01_wb = {}
    for ttl in (60, 300, 900):
        spec = LayerSpec("CACHE01", lambda it: it["b"]["resource"] == "tools",
                         lambda it, g: ("C01wb", it["b"]["scope"], "role_domain",
                                        active_build(ns["build_tl"]["crm" if it["b"]["scope"] == "crm" else "mes"], it["t0"], "unknown"),
                                        it["b"]["params_digest"]), float(ttl), [], False)
        d = run_single(spec)
        # 计算命中 tools bq 跳过的会话初始化 tools/list RPC 数（索引严格对应传入子列表 t_items）
        t_items = [it for it in items if it["b"]["resource"] == "tools"]
        res1 = run_online_replay(
            t_items,
            key_fn=lambda it, g: ("C01wb", it["b"]["scope"], "role_domain",
                                  active_build(ns["build_tl"]["crm" if it["b"]["scope"] == "crm" else "mes"], it["t0"], "unknown"),
                                  it["b"]["params_digest"]),
            gen_event_times=[], ttl=float(ttl), gen_bound=False, cacheable_fn=lambda b: bq_cacheable(b),
            meta_fn=lambda it: (0, it["b"]["up_tools_list_count"], None),
            count_from=w_start, count_to=w_end,
        )
        assert res1["hits"] == d["hits"]
        d["avoided_session_tools_list_rpc_if_short_circuit_before_session"] = sum(
            t_items[i]["b"]["up_tools_list_count"] for i in res1["_hit_indices"]
        )
        tl_durs_ms = [float(a["duration_ms"]) for a in data["audit"]
                      if w_start <= a["_t"] < w_end and a.get("method") == "tools/list" and biz_ok(a)]
        mean_tl_ms = (math.fsum(tl_durs_ms) / len(tl_durs_ms)) if tl_durs_ms else 0.0
        d["mean_tools_list_duration_ms_all_scope_ref"] = r4(mean_tl_ms, 4)
        d["avoided_tools_list_rpc_server_ms_estimated"] = r4(
            d["avoided_session_tools_list_rpc_if_short_circuit_before_session"] * mean_tl_ms, 4
        )
        d["note"] = "缓存工作台 resource=tools 目录响应（键含角色域 scope+build+params_digest）；MCP 服务端公共层 tools/list 缓存见 Plane M"
        c01_wb[f"role_domain_ttl{ttl}"] = d

    # --- CACHE04 工作台候选 ---
    wb_resolve_count = sum(1 for it in ext_items if it["b"]["resource"] in ("resolve_product", "resolve_item", "crm_resolve_product"))
    # CACHE05 people 代理 + 部门视图 query_view 统计
    c05_wb = {}
    for ttl in (60, 300, 600, 1800):
        d = run_single(LayerSpec("CACHE05", lambda it: it["b"]["resource"] == "people",
                                 lambda it, g: ("C05", it["subj"], it["b"]["params_digest"], g),
                                 float(ttl), sync_model["crm_org_gen_all"], True))
        d["note"] = "工作台 resource=people 查企业微信通讯录（本地 DB 读取，不走 MCP tools/call），故避免上游 tools/call 次数为 0，只省少量网关查询墙钟"
        c05_wb[f"people_roster_proxy_ttl{ttl}_org_gen"] = d
    dept_view_cnt = sum(1 for it in ext_items if it["b"]["resource"] == "query_view"
                        and any(x in str((it["b"]["safe_params"] or {}).get("view_name", "")).lower() for x in ("department", "dept", "user")))

    # --- CACHE06 代理精确参数缓存 ---
    c06_wb = {}
    for scope_name, res_set in (("query_performance_only", {"query_performance"}),
                               ("all_direct_data_resources_proxy", CACHE06_PROXY_RESOURCES)):
        for gen_bound in (True, False):
            for ttl in (30, 60, 300, 600):
                for xsub in ((False, True) if (gen_bound and ttl in (60, 300)) else (False,)):
                    tag = f"{scope_name}_{'gen_bound' if gen_bound else 'ttl_only'}_ttl{ttl}" + ("_UNSAFE_cross_subject" if xsub else "")
                    spec = LayerSpec(
                        "CACHE06",
                        lambda it, rs=res_set: it["b"]["resource"] in rs and it["b"]["scope"] in ("crm", "mes"),
                        lambda it, g, xs=xsub: ("C06", "SHARED_ALL_USERS" if xs else it["subj"],
                                                it["b"]["scope"], it["b"]["resource"], it["b"]["params_digest"], g if gen_bound else 0),
                        float(ttl), sync_model["all_data_gen_global"] if gen_bound else sync_model["all_data_gen_global"],
                        gen_bound,
                    )
                    d = run_single(spec)
                    d["note"] = (f"CACHE06 工作台精确参数代理（resource 集={scope_name}），TTL={ttl}s，gen_bound={gen_bound}；"
                                 + ("UNSAFE 跨主体共享对照（故意去掉 subj，仅量化跨用户共享会多出多少命中）" if xsub else "按 subject_hmac 主体隔离"))
                    c06_wb[tag] = d

    # 工作台 crm_ask_metric 真实调用数（NATIVE 未开放）
    # CACHE06 更保守同步失效敏感性：同步批次开始+结束双 bump（all_data_gen_dual）
    for ttl in (60, 300):
        d = run_single(LayerSpec(
            "CACHE06", lambda it: it["b"]["resource"] == "query_performance" and it["b"]["scope"] in ("crm", "mes"),
            lambda it, g: ("C06dual", it["subj"], it["b"]["scope"], it["b"]["resource"], it["b"]["params_digest"], g),
            float(ttl), sync_model["all_data_gen_dual"], True,
        ))
        d["note"] = f"CACHE06 query_performance 代理，同步批次起止双 bump（比仅批次完成 bump 更保守），TTL={ttl}s，主体隔离"
        c06_wb[f"query_performance_only_gen_bound_dual_bump_ttl{ttl}"] = d

    wb_ask_metric_cnt = sum(1 for it in ext_items if it["b"]["resource"] in ("ask_metric", "crm_ask_metric"))

    # --- S0 / S1 / S2 管线对比 ---
    tiers = {}
    tiers["S0_no_cache"] = _fmt_wb_pipeline(
        _run_bq_pipeline(items, [], lambda b: bq_cacheable(b), w_start, w_end), items, data, w_start, w_end,
        "无缓存基线（所有 bq 与上游 tools/call 原样执行）",
    )
    s1_cfg = dict(enable={"CACHE03": True, "CACHE01": True, "CACHE05": True, "CACHE06": False},
                  ttl_map={"CACHE03": 30.0, "CACHE01": 300.0, "CACHE05": 600.0},
                  gen_bound_map={"CACHE03": True})
    s1_specs = make_wb_specs(sync_model, ns, **s1_cfg)
    tiers["S1_safe_ttl_c03_30_c01_300_c05_600"] = _fmt_wb_pipeline(
        _run_bq_pipeline(items, s1_specs, lambda b: bq_cacheable(b), w_start, w_end),
        items, data, w_start, w_end,
        "安全档：CACHE03 轮内去重(TTL30s, gen 绑定) + CACHE01 tools 目录(TTL300s, 角色域共享) + CACHE05 people 代理(TTL600s, org gen 绑定)；CACHE06 关闭。管线命中按优先级取首个命中层去重，不累加重复节省。",
        specs=s1_specs,
    )

    for c06_ttl in (60, 300):
        for gen_bound in (True, False):
            for scope_name in ("query_performance_only", "all_direct_data_resources_proxy"):
                cfg = dict(enable={"CACHE03": True, "CACHE01": True, "CACHE05": True, "CACHE06": True},
                           ttl_map={"CACHE03": 30.0, "CACHE01": 300.0, "CACHE05": 600.0, "CACHE06": float(c06_ttl)},
                           gen_bound_map={"CACHE03": True, "CACHE06": gen_bound})
                specs = make_wb_specs(sync_model, ns, **cfg, c06_resource_scope=scope_name)
                tiers[f"S2_c06ttl{c06_ttl}_{'gen_bound' if gen_bound else 'TTL_only_stale'}_{scope_name}"] = _fmt_wb_pipeline(
                    _run_bq_pipeline(items, specs, lambda b: bq_cacheable(b), w_start, w_end),
                    items, data, w_start, w_end,
                    f"激进档：S1 + CACHE06（TTL={c06_ttl}s, gen_bound={gen_bound}, 资源范围={scope_name}）",
                    specs=specs,
                )
    # S2 同步起止双 bump 敏感性（验证 S2 结论对失效粒度的稳健性）
    for c06_ttl in (60, 300):
        cfg = dict(enable={"CACHE03": True, "CACHE01": True, "CACHE05": True, "CACHE06": True},
                   ttl_map={"CACHE03": 30.0, "CACHE01": 300.0, "CACHE05": 600.0, "CACHE06": float(c06_ttl)},
                   gen_bound_map={"CACHE03": True, "CACHE06": True})
        specs = make_wb_specs(sync_model, ns, **cfg, c06_resource_scope="query_performance_only")
        for s in specs:
            if s.code == "CACHE06":
                s.gen_times = sorted(set(float(t) for t in sync_model["all_data_gen_dual"]))
        tiers[f"S2_c06ttl{c06_ttl}_gen_bound_dual_sync_bump_query_performance_only"] = _fmt_wb_pipeline(
            _run_bq_pipeline(items, specs, lambda b: bq_cacheable(b), w_start, w_end),
            items, data, w_start, w_end,
            f"S1 + CACHE06（TTL={c06_ttl}s, gen_bound=双 bump 更保守时间线, 资源范围=query_performance_only）",
            specs=specs,
        )

    # 工作台 bq 基线覆盖率与 partial 统计、CACHE03 会话近似偏差汇总
    true_turn_hits = c03["turn_exact_ttl60_gen_bound"]["hits"]
    approx_sess_d = c03["approx_session120s_bucket_with_exact_params_ttl60"]
    if w_start == W7_START:
        assert approx_sess_d["cross_subject_hits_count"] == 2, approx_sess_d["cross_subject_hits_count"]
    subj_sess_d = c03["approx_subj_idle120s_bucket_with_exact_params_ttl60"]
    assert subj_sess_d["cross_subject_hits_count"] == 0
    approx_sess_hits = approx_sess_d["hits"]
    approx_ignore_params_hits = c03["approx_all_admin_ignoring_params_ttl60_upper"]["hits"]
    trace_bias = {
        "exact_turn_hmac_ttl60_hits": true_turn_hits,
        "session120s_bucket_approx_hits_same_params": approx_sess_hits,
        "overestimate_ratio_session120s_vs_true_turn": r4(approx_sess_hits / true_turn_hits, 4) if true_turn_hits else None,
        "extra_false_reuse_from_missing_trace_id": approx_sess_hits - true_turn_hits,
        "session120s_cross_subject_hits": approx_sess_d["cross_subject_hits_count"],
        "session120s_hits_with_different_data_version": approx_sess_d["hits_with_different_data_version"],
        "subj_idle120s_bucket_hits": subj_sess_d["hits"],
        "subj_idle120s_bucket_cross_subject_hits": subj_sess_d["cross_subject_hits_count"],
        "subj_idle120s_bucket_hits_with_different_data_version": subj_sess_d["hits_with_different_data_version"],
        "ignoring_params_caller_level_hits": approx_ignore_params_hits,
        "note": "所有工作台 bq 共享上游 admin token；若审计无 trace_id 而按 120s 空闲会话桶归并，会把不同用户提问轮合并到同一作用域，产生跨轮错误复用（高估命中且破坏隔离）。精确 turn_hmac 来自 task_runs.turn_id（275/275 run 均有且唯一）。",
    }

    return {
        "window": {"start_iso": _iso(w_start), "end_iso": _iso(w_end)},
        "population": {
            "workbench_bq_total_in_window": len(w_items),
            "workbench_external_crm_mes_bq": len(ext_items),
            "workbench_local_airesults_bq": sum(1 for it in w_items if it["b"]["scope"] == "airesults"),
            "workbench_bq_cacheable_success": sum(1 for it in w_items if bq_cacheable(it["b"])),
            "workbench_bq_partial_excluded_from_writes": sum(1 for it in w_items if it["b"]["coverage_status"] == "partial"),
            "workbench_bq_coverage_other_or_unparsed_excluded_from_writes": sum(1 for it in w_items if it["b"]["coverage_status"] not in ("complete", "empty", "partial")),
            "workbench_bq_cacheability_rule": "仅 usage_status=completed 且 coverage_status in (complete, empty) 且无错误落库，才允许写缓存；partial/other/unparsed/unverified 一律不写",
            "distinct_subject_hmac_count": len({it["subj"] for it in w_items}),
            "distinct_turn_hmac_count": len({it["turn_hmac"] for it in w_items}),
            "distinct_run_id_count": len({it["b"]["run_id"] for it in w_items}),
            "all_turn_hmac_equal_run_id": len({(it["b"]["run_id"], it["turn_hmac"]) for it in w_items}) == len({it["b"]["run_id"] for it in w_items}),
            "unmatched_business_query_usage_not_in_candidates": len([u for u in data["wb"]["unmatched_business_query_usage"]
                                                                     if w_start <= u["t0"] < w_end]),
            "unmatched_usage_note": "usage 区间无留存 bq（多数所属 run 已被 DB 清理不在 task_runs 留存，无参数可恢复），单列披露不混入参数缓存分母",
            "cache06_ask_metric_bq_count_because_native_blocked": wb_ask_metric_cnt,
            "cache04_resolve_product_bq_count_because_native_blocked": wb_resolve_count,
            "cache05_department_or_user_query_view_bq_count": dept_view_cnt,
            "same_turn_inflight_overlapping_identical_pairs_singleflight": in_flight_overlap_pairs,
            "warmup_bq_before_window_start_included_for_cache_fill": sum(1 for it in items if it["t0"] < w_start),
        },
        "CACHE03_standalone": c03,
        "CACHE01_workbench_tools_resource": c01_wb,
        "CACHE05_workbench_people_proxy": c05_wb,
        "process_local_restart_clear_note": (
            f"进程内缓存回放按 journal 可见重启记录清空：窗口内 CRM 清空事件 "
            f"{sum(1 for t in ns['restarts']['crm'] if w_start <= t < w_end)} 次、MES "
            f"{sum(1 for t in ns['restarts']['mes'] if w_start <= t < w_end)} 次；journal 自 2026-12-24 上午起可见，"
            f"12-20～12-23 若有未留存的重启则进程内缓存清空次数被低估、process_local 命中率方向偏高估。"
        ),
        "CACHE06_workbench_exact_proxy": c06_wb,
        "cache03_no_trace_id_bias_analysis": trace_bias,
        "tiers_S0_S1_S2_workbench": tiers,
    }


def _strip_private(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: _strip_private(v) for k, v in obj.items() if not str(k).startswith("_")}
    if isinstance(obj, list):
        return [_strip_private(v) for v in obj]
    return obj


def build_headline(data: dict, sm: dict, wm: dict) -> dict[str, Any]:
    """从已计算的子结果提取报告直接引用的核心汇总表（杜绝手工转录偏差）。"""
    pm = sm["CACHE01_tools_list"]
    p2 = sm["CACHE02_read_topic"]
    p4 = sm["CACHE04_resolve"]
    p6 = sm["CACHE06_ask_metric_direct_upper"]
    wc3 = wm["CACHE03_standalone"]
    wc1 = wm["CACHE01_workbench_tools_resource"]
    wc5 = wm["CACHE05_workbench_people_proxy"]
    wc6 = wm["CACHE06_workbench_exact_proxy"]
    tiers = wm["tiers_S0_S1_S2_workbench"]
    pop = wm["population"]

    def pick(d, key):
        return d[key]

    rows = []
    # CACHE01 两种视角并列（分母口径写清）
    c1m = pm["process_local_ttl300"]
    rows.append({
        "cache": "CACHE01 工具目录", "perspective": "MCP 公共层 tools/list (process_local, TTL=300s)",
        "candidate_requests": c1m["candidate_requests"], "hits": c1m["hits"],
        "hit_rate_on_candidates": c1m["hit_rate_on_candidates"],
        "avoided_tools_call_executions": 0, "avoided_tools_list_handler_executions": c1m["avoided_tools_list_handler_executions"],
        "server_s_saved": c1m["avoided_tools_list_s_sum"],
        "hits_share_of_scope_tools_list_requests_pct": r4(100.0 * c1m["hits"] / c1m["candidate_requests"], 4) if c1m["candidate_requests"] else None,
        "note": "少的是 tools/list handler 执行次数，不是 tools/call 次数；分母为同口径 tools/list 请求数",
    })
    c1w = wc1["role_domain_ttl300"]
    rows.append({
        "cache": "CACHE01 工具目录", "perspective": "工作台 resource=tools 目录 (role_domain, TTL=300s)",
        "candidate_requests": c1w["candidate_requests"], "hits": c1w["hits"],
        "hit_rate_on_candidates": c1w["hit_rate_on_candidates"],
        "avoided_tools_call_executions": c1w["avoided_upstream_tool_executions"],
        "avoided_tools_list_rpc_if_short_circuit_before_session": c1w.get("avoided_session_tools_list_rpc_if_short_circuit_before_session"),
        "avoided_tools_list_rpc_server_s_estimated": r4(c1w.get("avoided_tools_list_rpc_server_ms_estimated", 0.0) / 1000.0, 4),
        "server_s_saved_tools_call_ms_basis": r4(c1w["avoided_upstream_server_ms_sum_hit_durations"] / 1000.0, 4),
        "note": "工作台 tools 目录 bq 不产生上游 tools/call（up_tc_total=0），只省网关目录步骤；若网关短路在 MCP 会话建立前，另可省所示次数的 list_tools RPC（服务端耗时按均值估算单列）",
    })
    p2k11 = p2["sensitivity_round_robin_k11_wiki_gen_ttl3600"]
    p2up = p2["upper_bound_ignore_topic_shared_store_ttl3600"]
    rows.append({
        "cache": "CACHE02 Wiki 专题", "perspective": "审计 crm_read_topic（topic 参数未入审计）",
        "candidate_requests": p2k11["candidate_requests"],
        "hit_rate_range_scenario_to_upper": [p2k11["hit_rate_on_candidates"], p2up["hit_rate_on_candidates"]],
        "hits_range": [p2k11["hits"], p2up["hits"]],
        "avoided_tools_call_executions_range": [p2k11["avoided_upstream_tool_executions"], p2up["avoided_upstream_tool_executions"]],
        "server_s_saved_range": [p2k11["avoided_server_exec_s_sum_hit_durations"], p2up["avoided_server_exec_s_sum_hit_durations"]],
        "workbench_candidate_bq": 0,
        "note": "工作台上游未开放 read_topic；k=11 均匀专题假设只是情景非实测，上界忽略 topic 不可当真值",
    })
    c3 = wc3["turn_exact_ttl30_gen_bound"]
    c3_ext = wc3["external_crm_mes_only_turn_ttl30_gen_bound"]
    rows.append({
        "cache": "CACHE03 单轮去重", "perspective": "工作台 turn_hmac 精确轮次（TTL=30s, gen 绑定）",
        "candidate_requests": c3["candidate_requests"], "hits": c3["hits"],
        "hit_rate_on_candidates": c3["hit_rate_on_candidates"],
        "avoided_tools_call_executions": c3["avoided_upstream_tool_executions"],
        "server_s_saved": c3["avoided_upstream_server_s_sum_hit_durations"],
        "external_only_hits": c3_ext["hits"], "external_only_candidates": c3_ext["candidate_requests"],
        "external_only_hit_rate": c3_ext["hit_rate_on_candidates"],
        "external_only_avoided_tools_calls": c3_ext["avoided_upstream_tool_executions"],
        "external_only_server_s_saved": c3_ext["avoided_upstream_server_s_sum_hit_durations"],
        "singleflight_inflight_overlap_pairs": pop["same_turn_inflight_overlapping_identical_pairs_singleflight"],
    })
    p4c = p4["crm_resolve_product_upper_bound_role_gen_ttl600"]
    p4m = p4["mes_resolve_item_upper_bound_role_gen_ttl600"]
    rows.append({
        "cache": "CACHE04 产品身份映射", "perspective": "审计 resolve_product / resolve_item（查询词参数缺失，仅上界）",
        "crm_candidate": p4c["candidate_requests"], "crm_hit_upper": p4c["hits"], "crm_hit_rate_upper": p4c["hit_rate_on_candidates"],
        "mes_candidate": p4m["candidate_requests"], "mes_hit_upper": p4m["hits"], "mes_hit_rate_upper": p4m["hit_rate_on_candidates"],
        "workbench_candidate_bq": pop["cache04_resolve_product_bq_count_because_native_blocked"],
        "note": "上界忽略查询词差异且跨主体共享角色域，实际按主体+查询词隔离后必显著更低；工作台 NATIVE 未开放该工具",
    })
    c5w = wc5["people_roster_proxy_ttl600_org_gen"]
    rows.append({
        "cache": "CACHE05 部门/组织映射", "perspective": "专用 MCP 工具不存在（0 候选）；工作台 people 通讯录代理",
        "mcp_dedicated_tool_candidates": 0,
        "people_proxy_candidate_requests": c5w["candidate_requests"], "people_proxy_hits": c5w["hits"],
        "people_proxy_hit_rate": c5w["hit_rate_on_candidates"],
        "avoided_tools_call_executions": 0,
        "note": "crm_department/crm_user 是数据库表而非 MCP 工具；部门解析在工具 SQL 内部 dept_tree 完成，不产生独立 MCP 调用",
    })
    c6qp60 = wc6["query_performance_only_gen_bound_ttl60"]
    c6qp300 = wc6["query_performance_only_gen_bound_ttl300"]
    c6qp300_ttlonly = wc6["query_performance_only_ttl_only_ttl300"]
    c6all300 = wc6["all_direct_data_resources_proxy_gen_bound_ttl300"]
    rows.append({
        "cache": "CACHE06 高频结果", "perspective": "工作台精确参数代理 query_performance（subject 隔离）",
        "candidate_requests": c6qp60["candidate_requests"],
        "gen_bound_ttl60": {"hits": c6qp60["hits"], "hit_rate": c6qp60["hit_rate_on_candidates"],
                            "avoided_tools_calls": c6qp60["avoided_upstream_tool_executions"],
                            "server_s_saved": c6qp60["avoided_upstream_server_s_sum_hit_durations"]},
        "gen_bound_ttl300": {"hits": c6qp300["hits"], "hit_rate": c6qp300["hit_rate_on_candidates"],
                             "avoided_tools_calls": c6qp300["avoided_upstream_tool_executions"],
                             "server_s_saved": c6qp300["avoided_upstream_server_s_sum_hit_durations"]},
        "ttl_only_ttl300_stale_check": {
            "hits": c6qp300_ttlonly["hits"], "hit_rate": c6qp300_ttlonly["hit_rate_on_candidates"],
            "stale_hits_crossing_generation_bumps": c6qp300_ttlonly["stale_hits_crossing_generation_bumps"],
            "hits_with_different_data_version": c6qp300_ttlonly["hits_with_different_data_version"],
        },
        "all_direct_resources_gen_bound_ttl300": {
            "candidate_requests": c6all300["candidate_requests"], "hits": c6all300["hits"],
            "hit_rate": c6all300["hit_rate_on_candidates"],
            "avoided_tools_calls": c6all300["avoided_upstream_tool_executions"],
            "server_s_saved": c6all300["avoided_upstream_server_s_sum_hit_durations"],
        },
        "query_performance_gen_bound_dual_bump_ttl300": {
            "candidate_requests": wc6["query_performance_only_gen_bound_dual_bump_ttl300"]["candidate_requests"],
            "hits": wc6["query_performance_only_gen_bound_dual_bump_ttl300"]["hits"],
            "hit_rate": wc6["query_performance_only_gen_bound_dual_bump_ttl300"]["hit_rate_on_candidates"],
            "avoided_tools_calls": wc6["query_performance_only_gen_bound_dual_bump_ttl300"]["avoided_upstream_tool_executions"],
            "server_s_saved": wc6["query_performance_only_gen_bound_dual_bump_ttl300"]["avoided_upstream_server_s_sum_hit_durations"],
        },
        "wb_crm_ask_metric_candidates": pop["cache06_ask_metric_bq_count_because_native_blocked"],
        "note": "工作台未开放 crm_ask_metric（候选=0），query_performance 是最接近的工作台统一指标代理；CACHE06 默认建议 enabled=false",
    })

    tier_table = []
    for name in ("S0_no_cache", "S1_safe_ttl_c03_30_c01_300_c05_600",
                 "S2_c06ttl60_gen_bound_query_performance_only",
                 "S2_c06ttl300_gen_bound_query_performance_only",
                 "S2_c06ttl300_TTL_only_stale_query_performance_only",
                 "S2_c06ttl300_gen_bound_all_direct_data_resources_proxy",
                 "S2_c06ttl60_gen_bound_dual_sync_bump_query_performance_only",
                 "S2_c06ttl300_gen_bound_dual_sync_bump_query_performance_only"):
        t = tiers[name]
        tier_table.append({
            "tier": name,
            "unique_hits_bq": t["unique_hits_bq"],
            "avoided_upstream_tools_calls": t["avoided_upstream_tools_call_executions"],
            "avoided_tools_call_pct_of_baseline_ext_bq_upstream": t["share_of_external_bq_upstream_tools_call_saved"],
            "avoided_upstream_server_s": t["avoided_upstream_server_s_sum"],
            "wall_saved_lower_nonoverlap_s": t["wall_clock_model"]["wall_clock_saving_lower_nonoverlap_model_s"],
            "wall_saved_upper_serial_s": t["wall_clock_model"]["wall_clock_saving_upper_serial_bq_sum_s"],
            "wall_saved_pct_of_e2e_range": t["wall_clock_model"]["wall_clock_saving_range_pct_of_e2e"],
        })

    return {
        "per_cache_overview": rows,
        "workbench_tiers_comparison": tier_table,
        "r4_reality_anchor_on_same_runs": {
            "runs_analyzed": tiers["S0_no_cache"]["wall_clock_model"]["runs_analyzed"],
            "e2e_wall_sum_s": tiers["S0_no_cache"]["wall_clock_model"]["e2e_wall_sum_s"],
            "model_http_share_raw_pct": tiers["S0_no_cache"]["wall_clock_model"]["model_foreground_http_share_of_e2e_raw_pct"],
            "model_http_share_clipped_pct": tiers["S0_no_cache"]["wall_clock_model"]["model_foreground_http_share_of_e2e_clipped_pct"],
            "pure_bq_nonoverlap_share_pct": tiers["S0_no_cache"]["wall_clock_model"]["pure_nonoverlap_bq_before_share_of_e2e_pct"],
        },
        "p1_05_wiki_registry_drift": None,  # 由 run_all 填入 ns
        "sync_timeline_summary": None,  # 由 run_all 填入 sm
        "conditional_latency_examples": sm["conditional_latency_by_tool"],
    }


def run_all(input_dir: str | Path) -> dict[str, Any]:
    data = load_all(Path(input_dir))
    tc = classify_traffic(data)
    ns = build_ns(data)
    sm_sync = build_sync_model(data["sync"], W7_START, W7_END)

    pm_excl = simulate_plane_m(data, sm_sync, ns, W7_START, W7_END, traffic_scope="excl_test")
    pm_strict = simulate_plane_m(data, sm_sync, ns, W7_START, W7_END, traffic_scope="excl_test_and_script")
    pm_all = simulate_plane_m(data, sm_sync, ns, W7_START, W7_END, traffic_scope="all")
    pm_wb_only = simulate_plane_m(data, sm_sync, ns, W7_START, W7_END, traffic_scope="workbench")
    wm_w7 = simulate_plane_w(data, sm_sync, ns, W7_START, W7_END)

    # W2（12-25 ~ 12-27 完整两天）对照窗口
    sm_sync_w2 = build_sync_model(data["sync"], W2_START, W7_END)
    pm_w2 = simulate_plane_m(data, sm_sync_w2, ns, W2_START, W7_END, traffic_scope="excl_test")
    wm_w2 = simulate_plane_w(data, sm_sync_w2, ns, W2_START, W7_END)

    headline = build_headline(data, pm_excl, wm_w7)
    headline["p1_05_wiki_registry_drift"] = ns["p1_05_drift_evidence"]
    headline["sync_timeline_summary"] = sm_sync["summary"]

    out = {
        "schema_version": "cache-sim-results.v1",
        "determinism": "纯确定性事件驱动算法，无随机数/无当前时间依赖/无网络与DB访问；相同输入文件 sha256 输出逐字节一致",
        "windows": {
            "w7_bj": {"start": _iso(W7_START), "end": _iso(W7_END), "start_epoch": W7_START, "end_epoch": W7_END},
            "w2_bj": {"start": _iso(W2_START), "end": _iso(W7_END), "start_epoch": W2_START, "end_epoch": W7_END},
        },
        "traffic_classification_r4_rules": tc,
        "sync_invalidation_model": {k: v for k, v in sm_sync.items()
                                    if k not in ("crm_batch_end_all", "crm_dual_all", "crm_product_gen_all",
                                                 "crm_org_gen_all", "mes_gen_all", "all_data_gen_global", "all_data_gen_dual")},
        "p1_05_snapshot_drift_evidence": ns["p1_05_drift_evidence"],
        "plane_m_mcp_audit": {
            "excl_test_primary": pm_excl,
            "excl_test_and_script_strict_sensitivity": {
                "denominators": pm_strict["denominators"],
                "CACHE01_process_local_ttl300": pm_strict["CACHE01_tools_list"]["process_local_ttl300"],
                "CACHE02_upper_shared_ttl3600": pm_strict["CACHE02_read_topic"]["upper_bound_ignore_topic_shared_store_ttl3600"],
                "CACHE04_crm_resolve_ttl600_upper": pm_strict["CACHE04_resolve"]["crm_resolve_product_upper_bound_role_gen_ttl600"],
                "CACHE04_mes_item_ttl600_upper": pm_strict["CACHE04_resolve"]["mes_resolve_item_upper_bound_role_gen_ttl600"],
                "CACHE06_direct_gen_ttl300_upper": pm_strict["CACHE06_ask_metric_direct_upper"]["gen_bound_upper_bound_ttl300"],
            },
            "workbench_only_isolated_replay": {
                "denominators": pm_wb_only["denominators"],
                "CACHE01_process_local_ttl300": pm_wb_only["CACHE01_tools_list"]["process_local_ttl300"],
            },
            "all_traffic_sensitivity_subset": {
                "denominators": pm_all["denominators"],
                "CACHE01_process_local_ttl300": pm_all["CACHE01_tools_list"]["process_local_ttl300"],
                "CACHE02_upper_shared_ttl3600": pm_all["CACHE02_read_topic"]["upper_bound_ignore_topic_shared_store_ttl3600"],
            },
        },
        "plane_w_workbench_bq": wm_w7,
        "w2_window_crosscheck_12_25_to_12_26": {
            "plane_m_cache01_process_local_ttl300": pm_w2["CACHE01_tools_list"]["process_local_ttl300"],
            "plane_w_population": wm_w2["population"],
            "plane_w_tiers": {
                k: {
                    "unique_hits_bq": v["unique_hits_bq"],
                    "avoided_upstream_tools_calls": v["avoided_upstream_tools_call_executions"],
                    "avoided_upstream_server_s": v["avoided_upstream_server_s_sum"],
                    "wall_saved_lower_nonoverlap_s": v["wall_clock_model"]["wall_clock_saving_lower_nonoverlap_model_s"],
                    "wall_saved_upper_serial_s": v["wall_clock_model"]["wall_clock_saving_upper_serial_bq_sum_s"],
                }
                for k, v in wm_w2["tiers_S0_S1_S2_workbench"].items()
            },
            "plane_w_cache03_turn_ttl30": wm_w2["CACHE03_standalone"]["turn_exact_ttl30_gen_bound"],
        },
        "headline": headline,
    }
    stripped = _strip_private(out)
    assert_unit_interval_rates(stripped)
    return stripped


def main(argv: list[str] | None = None) -> int:
    import argparse
    ap = argparse.ArgumentParser(description="CACHE08 deterministic offline replay")
    ap.add_argument("--input-dir", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args(argv)
    out = run_all(args.input_dir)
    text = json.dumps(out, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
    Path(args.out).write_bytes(text.encode("utf-8"))
    print(json.dumps({
        "out": args.out, "bytes": len(text.encode("utf-8")),
        "sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
