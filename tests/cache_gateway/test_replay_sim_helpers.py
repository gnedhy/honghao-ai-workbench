"""CACHE08 回放模拟器纯函数单元测试（不访问生产、不读输入文件）。"""
from __future__ import annotations

import importlib.util
from pathlib import Path

REPLAY_PATH = Path(__file__).resolve().parents[2] / "scripts" / "cache_sim" / "replay.py"
spec = importlib.util.spec_from_file_location("cache_sim_replay", REPLAY_PATH)
replay = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(replay)


def test_nonoverlap_subtract_and_cluster_gap():
    # 并集 (0,10)∪(12,20) 长度 18，扣除 fg (2,5)∪(8,13) 后剩余 (0,2)∪(5,8)∪(13,20) = 2+3+7 = 12
    assert replay.nonoverlap_after_subtract([(0, 10), (12, 20)], [(2, 5), (8, 13)]) == 12.0
    cl = replay.cluster_completion_events([{"t": 100.0}, {"t": 110.0}, {"t": 2000.0}], gap_s=1800)
    assert len(cl) == 2 and cl[0]["start"] == 100.0 and cl[0]["end"] == 110.0 and cl[0]["n_rows"] == 2


def test_mes_sync_model_uses_status_ok_despite_empty_string_error_flag():
    # mes_sync_log ok 行 error=''（提取为 has_err=True）仍须计入同步批次
    sync = {
        "crm_sync_log": [],
        "mes_sync_log": [
            {"status": "ok", "mode": "refresh", "has_err": True, "t": 100.0},
            {"status": "ok", "mode": "refresh", "has_err": True, "t": 120.0},
            {"status": "failed", "mode": "refresh", "has_err": True, "t": 9000.0},
            {"status": "ok", "mode": "selftest", "has_err": False, "t": 9100.0},
        ],
    }
    m = replay.build_sync_model(sync, 0.0, 10000.0)
    assert m["summary"]["mes_batch_completions_in_window"] == 1
    assert m["summary"]["mes_batch_completion_times_bj"] and len(m["mes_gen_all"]) == 1


def test_online_replay_gen_binding_and_counterfactual_uses_hit_item_own_duration():
    # writer 冷启动耗时 500ms，后续命中请求自身 S0 耗时 20ms：节省应按命中项自身 20ms 计，且 gen_bound 下跨 bump 不命中
    items = [
        {"t0": 10.0, "t_done": 10.5, "resp_ms": 500.0, "subj": "s1"},
        {"t0": 20.0, "t_done": 20.02, "resp_ms": 20.0, "subj": "s1"},
        {"t0": 200.0, "t_done": 200.03, "resp_ms": 30.0, "subj": "s1"},
    ]
    res_bound = replay.run_online_replay(
        items, key_fn=lambda it, g: (it["subj"], g), gen_event_times=[100.0], ttl=1000.0,
        gen_bound=True, cacheable_fn=lambda it: True,
        meta_fn=lambda it: (1.0, it["resp_ms"], None), count_from=0.0, count_to=1000.0,
    )
    assert res_bound["candidate_requests"] == 3 and res_bound["hits"] == 1
    assert res_bound["avoided_server_exec_ms_sum"] == 20.0  # 不是 writer 的 500ms
    assert res_bound["stale_hits_crossing_generation_bumps"] == 0

    res_nogen = replay.run_online_replay(
        items, key_fn=lambda it, g: (it["subj"],), gen_event_times=[100.0], ttl=1000.0,
        gen_bound=False, cacheable_fn=lambda it: True,
        meta_fn=lambda it: (1.0, it["resp_ms"], None), count_from=0.0, count_to=1000.0,
    )
    assert res_nogen["hits"] == 2 and res_nogen["stale_hits_crossing_generation_bumps"] == 1


def test_online_replay_uncacheable_never_written_and_warmup_not_counted():
    items = [
        {"t0": 5.0, "t_done": 5.1, "resp_ms": 100.0, "subj": "s", "okflag": False},  # 预热期失败，不得写入
        {"t0": 20.0, "t_done": 20.1, "resp_ms": 50.0, "subj": "s", "okflag": False},
        {"t0": 25.0, "t_done": 25.1, "resp_ms": 60.0, "subj": "s", "okflag": True},
    ]
    res = replay.run_online_replay(
        items, key_fn=lambda it, g: it["subj"], gen_event_times=[], ttl=100.0, gen_bound=False,
        cacheable_fn=lambda it: it["okflag"], meta_fn=lambda it: (1.0, it["resp_ms"], None),
        count_from=15.0, count_to=100.0,
    )
    assert res["candidate_requests"] == 2 and res["hits"] == 0
    assert res["uncacheable_responses_not_written"] == 1


def test_bq_cacheable_strict_coverage_and_biz_ok_semantics():
    assert replay.bq_cacheable({"usage_status": "completed", "coverage_status": "complete", "has_error_in_result": False})
    assert replay.bq_cacheable({"usage_status": "completed", "coverage_status": "empty", "has_error_in_result": False})
    assert not replay.bq_cacheable({"usage_status": "completed", "coverage_status": "partial", "has_error_in_result": False})
    assert not replay.bq_cacheable({"usage_status": "completed", "coverage_status": "other", "has_error_in_result": False})
    assert not replay.biz_ok({"ok": True, "error_code": "FORBIDDEN"})
    assert replay.biz_ok({"ok": True, "error_code": None})
