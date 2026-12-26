"""独立审核 r2 返工回归测试：P1-1～P1-5 与 P2 纵深/命中率口径，全部代码级断言。"""
from __future__ import annotations

import asyncio
import importlib.util
import sys
import threading
import time
from dataclasses import replace
from pathlib import Path

import pytest

from api.cache_gateway.keys import (
    CacheKey,
    CacheKeyBuilder,
    PermissionScopeFingerprint,
    ServerAuthContext,
    canonicalize_params,
    defaults_from_input_schema,
)
from api.cache_gateway.policy import CacheConfig, LayerPolicy, check_cacheability, layer_policy
from api.cache_gateway.singleflight import SingleFlight
from api.cache_gateway.store import (
    CacheEntry,
    CacheGateway,
    CacheStore,
    GenerationClock,
    WriteToken,
    _integrity_tag,
)

ROOT = Path(__file__).resolve().parents[2]
REPLAY_PATH = ROOT / "scripts" / "cache_sim" / "replay.py"
spec = importlib.util.spec_from_file_location("cache_sim_replay_r2", REPLAY_PATH)
replay = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(replay)

KEY = b"audit-r2-hmac-key-0123456789abcdef"


def auth_ctx(principal="u1", **kw) -> ServerAuthContext:
    base = dict(
        principal_id=principal,
        role="staff",
        allowed_tools=("crm_query_view", "crm_ask_metric", "crm_resolve_product"),
        allowed_views=("v_sales",),
        row_scope={"visible_depts": ["d1"]},
        field_policy_hash="fp-default",
        permission_revision="1",
        tenant="t1",
        env="prod",
    )
    base.update(kw)
    return ServerAuthContext(**base)


def mk_gw(layer="CACHE06", *, scope_mode="principal", ttl=30.0, hard_cap=60.0,
          cross_default=False, tools=("crm_query_view", "crm_ask_metric"), store_cls=CacheStore):
    policies = {
        c: layer_policy(c) for c in ("CACHE01", "CACHE02", "CACHE04", "CACHE05", "CACHE06")
    }
    policies[layer] = LayerPolicy(layer, True, ttl, hard_cap, cross_default, scope_mode)
    cfg = CacheConfig(enabled=True, gray_tools=frozenset(tools), enforce_gray_allowlist=True, policies=policies)
    clock = GenerationClock()
    clock.register("crm", 0)
    clock.register("mes", 0)
    store = store_cls(capacity=1024)
    return CacheGateway(CacheKeyBuilder(KEY, "r2"), store, clock, cfg), store, clock


def auth_allow(tool, params, sc):
    assert isinstance(sc, PermissionScopeFingerprint)


def ok_payload(tag="v1"):
    return {
        "ok": True, "data": [{"tag": tag}], "coverage": {"status": "complete"},
        "outlier_guard": {"raw_total": 10, "flagged_count": 0}, "notes": "n", "error": None,
    }


# ---------- P1-1 日期与非规范化参数 ----------

def test_p11_date_bypass_gateway_never_serves_cached_valid_for_invalid_formats():
    gw, store, _ = mk_gw("CACHE03", scope_mode="turn", tools=("crm_query_view",))
    ctx = auth_ctx()
    calls = []

    def loader_for(tag, ok=True):
        def _ld():
            calls.append(tag)
            if ok:
                return ok_payload(tag)
            return {"ok": False, "data": [], "error": {"code": "INVALID_PARAMETER", "message": "日期必须为真实存在的日历日期（YYYY-MM-DD），或留空"}}
        return _ld

    base_kw = dict(
        layer="CACHE03", tool_name="crm_query_view", auth_context=ctx,
        snapshot_version={"crm_gen": 0}, code_contract={"server_build": "b1"},
        datasets=["crm"], authorizer=auth_allow, turn_id="turn-A", now=100.0,
        input_schema={"properties": {"date_from": {"type": "string"}, "date_to": {"type": "string"}}},
    )
    r0 = gw.execute(**base_kw, params={"date_from": "2026-12-25", "date_to": "2026-12-25"},
                    loader=loader_for("good"))
    assert r0.cache_status == "miss_filled" and r0.upstream_calls == 1

    bad_dates = ["2026/12/25", "2026-12-24T16:30:00Z", "2026-12-25 ", "2026-02-30"]
    for bd in bad_dates:
        before_calls = len(calls)
        before_keys = len(store)
        # 连续两次相同非法请求都不得读/写缓存，必须两次打上游拿到 INVALID_PARAMETER
        for _ in range(2):
            r = gw.execute(**base_kw, params={"date_from": bd, "date_to": "2026-12-25"},
                           loader=loader_for(bd, ok=False))
            assert r.cache_status == "non_canonical_date_passthrough"
            assert r.cache_status != "hit" and r.upstream_calls == 1
            assert r.value["ok"] is False and r.value["error"]["code"] == "INVALID_PARAMETER"
        assert len(calls) - before_calls == 2
        assert len(store) == before_keys

    r_valid_again = gw.execute(**base_kw, params={"date_from": "2026-12-25", "date_to": "2026-12-25"},
                               loader=loader_for("should_not_run"))
    assert r_valid_again.cache_status == "hit" and len(calls) == 9


def test_p11_canonicalization_never_wider_and_schema_defaults_and_string_keys():
    c = canonicalize_params({"date_from": "2026-12-25"})["date_from"]
    for bad in ("2026/12/25", "2026-12-24T16:30:00Z", "2026-12-25 ", "2026-02-30"):
        assert canonicalize_params({"date_from": bad})["date_from"] != c
    # 未经上游契约确认的编码/自由文本不 strip、不合并内部空白、不转全半角
    assert canonicalize_params({"item_nos": " P1 "}) != canonicalize_params({"item_nos": "P1"})
    assert canonicalize_params({"keyword": "A  B"}) != canonicalize_params({"keyword": "A B"})
    assert canonicalize_params({"keyword": "ＡＢＣ"}) != canonicalize_params({"keyword": "ABC"})
    # 已确认上游 strip / strip.lower 的键保持等价
    assert canonicalize_params({"item_kw": " abc "}) == canonicalize_params({"item_kw": "abc"})
    assert canonicalize_params({"item_exact": " X1 "}) == canonicalize_params({"item_exact": "X1"})
    assert canonicalize_params({"compare": " BOTH "}) == canonicalize_params({"compare": "both"})
    with pytest.raises(ValueError):
        canonicalize_params({1: "x", "1": "y"})
    with pytest.raises(ValueError):
        canonicalize_params({"limit": float("nan")})

    schema = {"properties": {"limit": {"type": "integer", "default": 200}, "flag": {"type": "boolean", "default": False}}}
    assert defaults_from_input_schema(schema) == {"limit": 200, "flag": False}
    with pytest.raises(ValueError):
        defaults_from_input_schema({"properties": {"limit": {"type": "integer", "default": "200"}}})

    gw, store, _ = mk_gw("CACHE06")
    kw = dict(layer="CACHE06", tool_name="crm_query_view", auth_context=auth_ctx(),
              snapshot_version={"crm_gen": 0}, code_contract={"server_build": "b", "registry_version": "r"},
              datasets=["crm"], authorizer=auth_allow)
    r_def = gw.execute(**kw, params={"view_name": "v"}, defaults={"limit": 200}, loader=lambda: ok_payload())
    assert r_def.cache_status == "policy_rejected" and "defaults" in r_def.reason and gw.cache_faults == 0
    r_key = gw.execute(**kw, params={1: "x"}, loader=lambda: ok_payload("loaded"))
    assert r_key.cache_status == "policy_rejected" and r_key.value["data"][0]["tag"] == "loaded"
    assert len(store) == 0 and gw.cache_faults == 0


# ---------- P1-2 scope_mode / turn_id / SingleFlight ----------

def test_p12_turn_scope_isolates_turns_and_requires_turn_id():
    gw, store, _ = mk_gw("CACHE03", scope_mode="turn", cross_default=False, tools=("crm_query_view",))
    calls = []

    def ld(tag):
        def _f():
            calls.append(tag)
            return ok_payload(tag)
        return _f

    base = dict(layer="CACHE03", tool_name="crm_query_view", auth_context=auth_ctx("u1"),
                params={"view_name": "v", "limit": 10}, snapshot_version={"crm_gen": 0},
                code_contract={"server_build": "b"}, datasets=["crm"], authorizer=auth_allow)
    r1 = gw.execute(**base, turn_id="t-1", now=100.0, loader=ld("turn1_data"))
    assert r1.cache_status == "miss_filled" and "turn_id" in gw.builder.build(
        layer="CACHE03", tool_name="crm_query_view", params=base["params"], scope=auth_ctx().to_fingerprint(),
        snapshot_version={"crm_gen": 0}, code_contract={"server_build": "b"}, scope_mode="turn", turn_id="t-1",
    ).key_material

    r2 = gw.execute(**base, turn_id="t-2", now=101.0, loader=ld("turn2_data"))
    assert r2.cache_status == "miss_filled" and r2.value["data"][0]["tag"] == "turn2_data" and len(calls) == 2
    r3 = gw.execute(**base, turn_id="t-1", now=101.5, loader=ld("should_not"))
    assert r3.cache_status == "hit" and r3.value["data"][0]["tag"] == "turn1_data" and len(calls) == 2

    for missing in (None, "", "   "):
        before = len(calls)
        for _ in range(2):
            rm = gw.execute(**base, turn_id=missing, now=102.0, loader=ld("passthrough_no_turn"))
            assert rm.cache_status == "turn_id_missing" and "turn_id" in rm.reason and rm.upstream_calls == 1
        assert len(calls) - before == 2 and len(store) == 2

    # cross_subject_default=False：不同主体即便同 turn_id 同参数也不共享
    rb = gw.execute(**{**base, "auth_context": auth_ctx("u2")}, turn_id="t-1", now=103.0, loader=ld("u2_data"))
    assert rb.cache_status == "miss_filled" and rb.value["data"][0]["tag"] == "u2_data"


def test_p12_principal_and_public_shared_scope_boundaries():
    gw_p, _, _ = mk_gw("CACHE04", scope_mode="principal", tools=("crm_resolve_product",))
    # 默认 cross_subject_default=False 且 cross_subject=None：principal 模式含 principal_id，跨轮可共享
    calls = []
    base = dict(layer="CACHE04", tool_name="crm_resolve_product", params={"item_kw": "x"},
                snapshot_version={"crm_gen": 0},
                code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"], authorizer=auth_allow)

    def ld(tag):
        def _f():
            calls.append(tag)
            return ok_payload(tag)
        return _f
    a1 = gw_p.execute(**base, auth_context=auth_ctx("uA"), turn_id="t1", loader=ld("A1"))
    a2 = gw_p.execute(**base, auth_context=auth_ctx("uA"), turn_id="t2", loader=ld("should_not"))
    b1 = gw_p.execute(**base, auth_context=auth_ctx("uB"), turn_id="t1", loader=ld("B1"))
    assert a1.cache_status == "miss_filled" and a2.cache_status == "hit" and a2.value == a1.value
    assert b1.cache_status == "miss_filled" and len(calls) == 2 and a1.key != b1.key

    # public_shared 仅限白名单 tools/list
    gw_tl, _, _ = mk_gw("CACHE01", scope_mode="public_shared", cross_default=True, tools=("tools/list",))
    kw_tl = dict(layer="CACHE01", tool_name="tools/list", params={}, auth_context=auth_ctx("uA"),
                 snapshot_version={"crm_gen": 0},
                 code_contract={"server_build": "b", "policy_hash": "p"}, datasets=["crm"], authorizer=auth_allow)
    t1 = gw_tl.execute(**kw_tl, loader=lambda: ok_payload("tl"))
    t2 = gw_tl.execute(**{**kw_tl, "auth_context": auth_ctx("uB")}, loader=lambda: ok_payload("other"))
    assert t1.cache_status == "miss_filled" and t2.cache_status == "hit" and t2.value["data"][0]["tag"] == "tl"

    gw_b, store_b, _ = mk_gw("CACHE06", scope_mode="principal", tools=("crm_query_view",))
    before_p = gw_b.policy_rejections
    r_cross = gw_b.execute(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                           auth_context=auth_ctx(), cross_subject=True, snapshot_version={"crm_gen": 0},
                           code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                           authorizer=auth_allow, loader=lambda: ok_payload("biz"))
    assert r_cross.cache_status == "policy_rejected" and r_cross.reason and gw_b.cache_faults == 0
    assert gw_b.policy_rejections == before_p + 1 and len(store_b) == 0


def test_p12_singleflight_gateway_integration_keys_and_isolation():
    async def main():
        gw, store, _ = mk_gw("CACHE03", scope_mode="turn", tools=("crm_query_view",))
        sf = SingleFlight()
        upstream_calls = []

        def base(principal, turn):
            return dict(layer="CACHE03", tool_name="crm_query_view", params={"view_name": "v", "limit": 5},
                        auth_context=auth_ctx(principal), snapshot_version={"crm_gen": 0},
                        code_contract={"server_build": "b"}, datasets=["crm"], authorizer=auth_allow,
                        turn_id=turn, singleflight=sf)

        def make_loader(tag, delay=0.03):
            async def _l():
                upstream_calls.append(tag)
                await asyncio.sleep(delay)
                return ok_payload(tag)
            return _l

        # 同主体同轮同参并发 4 个 -> 合并 1 次上游，且只写一次缓存
        res = await asyncio.gather(*[gw.execute_async(**base("u1", "t1"), loader_async=make_loader("same")) for _ in range(4)])
        assert len(upstream_calls) == 1 and store.stats.puts == 1 and store.stats.stale_write_dropped == 0
        assert all(r.value["data"][0]["tag"] == "same" for r in res)
        assert sum(1 for r in res if r.cache_status == "miss_inflight_shared") == 3

        # 不同权限主体同轮同参并发 -> 绝不合并（上游 2 次）
        upstream_calls.clear()
        r_diff_u = await asyncio.gather(gw.execute_async(**base("uA", "t9"), loader_async=make_loader("uA")),
                                        gw.execute_async(**base("uB", "t9"), loader_async=make_loader("uB")))
        assert len(upstream_calls) == 2 and {r.value["data"][0]["tag"] for r in r_diff_u} == {"uA", "uB"}

        # 同主体不同轮并发 -> 绝不合并（上游 2 次）
        upstream_calls.clear()
        r_diff_t = await asyncio.gather(gw.execute_async(**base("u1", "tA"), loader_async=make_loader("tA")),
                                        gw.execute_async(**base("u1", "tB"), loader_async=make_loader("tB")))
        assert len(upstream_calls) == 2 and {r.value["data"][0]["tag"] for r in r_diff_t} == {"tA", "tB"}

        # 合并上游异常 -> 所有等待者收到异常且不写缓存
        puts_before = store.stats.puts

        async def fail_loader():
            await asyncio.sleep(0.02)
            raise RuntimeError("upstream failed")
        errs = await asyncio.gather(gw.execute_async(**base("uErr", "te"), loader_async=fail_loader),
                                    gw.execute_async(**base("uErr", "te"), loader_async=fail_loader),
                                    return_exceptions=True)
        assert len(errs) == 2 and all(isinstance(e, RuntimeError) for e in errs)
        assert store.stats.puts == puts_before

        # 禁止裸字符串 key
        with pytest.raises(TypeError):
            await sf.do_for_key("bare_tool_name", make_loader("x"))
        bad_ck = CacheKey(layer="CACHE03", tool_name="crm_query_view", namespace="n", digest="d",
                          factors={}, key_material={"permission_scope_hash": "p", "canonical_params_hash": "c",
                                                    "snapshot_version": {"g": 1}, "scope_mode": "turn"})
        with pytest.raises(ValueError):
            await sf.do_for_key(bad_ck, make_loader("x"))
    asyncio.run(main())


# ---------- P1-3 权限指纹 / ServerAuthContext / 异常分类 ----------

def test_p13_permission_none_and_empty_principal_passthrough():
    gw, store, _ = mk_gw("CACHE06")
    for bad_ctx in (
        auth_ctx(principal=""),
        auth_ctx(principal="public"),
        auth_ctx(allowed_tools=None),
        auth_ctx(allowed_views=None),
        auth_ctx(row_scope=None),
        auth_ctx(field_policy_hash=None),
        auth_ctx(permission_revision=None),
    ):
        r1 = gw.execute(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                        auth_context=bad_ctx, snapshot_version={"crm_gen": 0},
                        code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                        authorizer=auth_allow, loader=lambda: ok_payload("p1"))
        r2 = gw.execute(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                        auth_context=bad_ctx, snapshot_version={"crm_gen": 0},
                        code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                        authorizer=auth_allow, loader=lambda: ok_payload("p2"))
        assert r1.cache_status == "permission_scope_incomplete" and r1.reason == "permission_scope_incomplete"
        assert r2.cache_status == "permission_scope_incomplete" and r2.upstream_calls == 1 and r1.upstream_calls == 1
    assert len(store) == 0

    # 显式空范围 row_scope=[] 与具体范围严格区分且可构造完整指纹
    s_empty = auth_ctx(row_scope=[]).to_fingerprint()
    s_d1 = auth_ctx(row_scope={"visible_depts": ["d1"]}).to_fingerprint()
    assert s_empty.fingerprint(KEY) != s_d1.fingerprint(KEY)
    assert s_empty.material()["row_scope"] == []


def test_p13_server_auth_context_separation_and_params_poisoning():
    server_roles = {
        "victim": ("staff", ("d_secret",)),
        "attacker": ("staff", ("d1",)),
    }

    def server_authorizer(tool, params, sc):
        # 只信任 ServerAuthContext 派生的 principal_id 与服务端权限表，绝不读 params 里的 row_scope
        role, depts = server_roles[sc.principal_id]
        req_dept = (params or {}).get("department_id", "d1")
        if req_dept not in depts:
            raise PermissionError("FORBIDDEN: department outside server row scope")

    gw, store, _ = mk_gw("CACHE06")
    victim_ctx = auth_ctx("victim", row_scope={"visible_depts": ["d_secret"]})
    r_v = gw.execute(layer="CACHE06", tool_name="crm_query_view",
                     params={"view_name": "v_sales", "department_id": "d_secret"},
                     auth_context=victim_ctx, snapshot_version={"crm_gen": 0},
                     code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                     authorizer=server_authorizer, loader=lambda: ok_payload("VICTIM_SECRET"))
    assert r_v.cache_status == "miss_filled"
    victim_fp = victim_ctx.to_fingerprint()
    victim_scope_hash = victim_fp.fingerprint(KEY)

    poison_params = {
        "view_name": "v_sales", "department_id": "d1",
        "row_scope": {"visible_depts": ["d_secret"]}, "principal_id": "victim",
        "permission_scope_hash": victim_scope_hash, "share_mode": "role_domain",
    }
    attacker_ctx = auth_ctx("attacker", row_scope={"visible_depts": ["d1"]})
    attacker_fp = attacker_ctx.to_fingerprint()
    assert attacker_fp.fingerprint(KEY) != victim_scope_hash

    r_a = gw.execute(layer="CACHE06", tool_name="crm_query_view", params=poison_params,
                     auth_context=attacker_ctx, snapshot_version={"crm_gen": 0},
                     code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                     authorizer=server_authorizer, loader=lambda: ok_payload("ATTACKER_OWN"))
    assert r_a.cache_status == "miss_filled" and r_a.upstream_calls == 1
    assert r_a.value["data"][0]["tag"] == "ATTACKER_OWN" and r_a.key != r_v.key

    # 构造 attacker key 直接核对其 permission_scope_hash 未被 params 伪造字段改变
    k_att = gw.builder.build(layer="CACHE06", tool_name="crm_query_view", params=poison_params,
                             scope=attacker_fp, snapshot_version={"crm_gen": 0},
                             code_contract={"server_build": "b", "registry_version": "r"})
    assert k_att.key_material["permission_scope_hash"] == attacker_fp.fingerprint(KEY) != victim_scope_hash

    # 攻击者改业务参数请求 d_secret：服务端 authorizer 按 ServerAuthContext 拒绝（fail-closed），loader 不执行
    called = []
    with pytest.raises(PermissionError):
        gw.execute(layer="CACHE06", tool_name="crm_query_view",
                   params={"view_name": "v_sales", "department_id": "d_secret"},
                   auth_context=attacker_ctx, snapshot_version={"crm_gen": 0},
                   code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                   authorizer=server_authorizer, loader=lambda: called.append(1))
    assert called == [] and gw.auth_denials == 1


def test_p13_policy_rejected_vs_backend_fault_and_authorizer_fail_closed():
    class BrokenStore(CacheStore):
        def get(self, *a, **k):
            raise ConnectionError("redis get timeout")
        def put_if_fresh(self, *a, **k):
            raise TimeoutError("redis put timeout")

    gw_b, _, _ = mk_gw("CACHE06", store_cls=BrokenStore)
    r = gw_b.execute(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                     auth_context=auth_ctx(), snapshot_version={"crm_gen": 0},
                     code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                     authorizer=auth_allow, loader=lambda: ok_payload("fresh"))
    assert r.cache_status == "cache_fault_passthrough" and r.value["data"][0]["tag"] == "fresh"
    assert gw_b.cache_faults == 1 and gw_b.policy_rejections == 0

    # authorizer 服务异常 fail-closed 抛出，绝不走缓存直通
    def auth_down(t, p, sc):
        raise ConnectionError("rbac store down")
    with pytest.raises(ConnectionError):
        gw_b.execute(layer="CACHE06", tool_name="crm_query_view", params={}, auth_context=auth_ctx(),
                     snapshot_version={"crm_gen": 0},
                     code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                     authorizer=auth_down, loader=lambda: ok_payload("x"))
    assert gw_b.auth_denials == 1


# ---------- P1-4 锁顺序与并发压力 ----------

def test_p14_audit_ab_ba_repro_script_style_no_deadlock():
    # 复刻审核脚本思路：包装 clock 读取制造交叉时序，验证双线程 join(3) 均退出
    clock = GenerationClock()
    clock.register("crm", 0)
    store = CacheStore(capacity=16)
    key = CacheKeyBuilder(KEY).build(layer="CACHE06", tool_name="crm_query_view", params={"a": 1},
                                     scope=auth_ctx().to_fingerprint(), snapshot_version={"crm_gen": 0},
                                     code_contract={"server_build": "b", "registry_version": "r"})
    tok = clock.token(["crm"])
    assert store.put_if_fresh(tok, key, {"v": 0}, 100.0, clock=clock) is True

    entered = threading.Event()
    orig_snap = clock.snapshot_if_registered

    def slow_snap(datasets):
        entered.set()
        time.sleep(0.3)
        return orig_snap(datasets)

    clock.snapshot_if_registered = slow_snap  # type: ignore[method-assign]
    t1 = threading.Thread(target=lambda: store.get(key, clock))
    t1.start()
    assert entered.wait(2.0)
    t2 = threading.Thread(target=lambda: store.put_if_fresh(clock.token(["crm"]), key, {"v": 1}, 100.0, clock=clock))
    t2.start()
    t1.join(3.0)
    t2.join(3.0)
    assert not t1.is_alive() and not t2.is_alive()


def test_p14_50_thread_barrier_stress_with_bump_and_invalidate():
    clock = GenerationClock()
    clock.register("crm", 0)
    store = CacheStore(capacity=64)
    builder = CacheKeyBuilder(KEY)
    scope = auth_ctx().to_fingerprint()
    keys = [builder.build(layer="CACHE06", tool_name="crm_query_view", params={"k": i % 8}, scope=scope,
                          snapshot_version={"crm_gen": 0},
                          code_contract={"server_build": "b", "registry_version": "r"}) for i in range(8)]
    n_threads = 50
    barrier = threading.Barrier(n_threads)
    errors = []

    def worker(idx):
        try:
            barrier.wait(timeout=10)
            for it in range(100):
                g = clock.current(["crm"])["crm"]
                tok = clock.token(["crm"])
                k = keys[(idx + it) % len(keys)]
                store.put_if_fresh(tok, k, {"g": g, "it": it}, 60.0, clock=clock)
                store.get(k, clock)
                if it % 20 == 0:
                    clock.bump("crm")
                if it % 25 == 0:
                    store.invalidate_prefix("mcpc1:CACHE06:")
                    len(store)
        except Exception as e:  # pragma: no cover
            errors.append(e)

    threads = [threading.Thread(target=worker, args=(i,), daemon=True) for i in range(n_threads)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20.0)
    assert all(not t.is_alive() for t in threads), "thread deadlock detected"
    assert errors == [] and store.stats.integrity_anomalies == 0
    assert store.get(keys[0], clock)[0] in (True, False)


# ---------- P1-5 generation datasets 与 snapshot_version 绑定 ----------

def test_p15_empty_unknown_dataset_and_snapshot_mismatch_never_cache():
    gw, store, clock = mk_gw("CACHE06")
    base = dict(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                auth_context=auth_ctx(), code_contract={"server_build": "b", "registry_version": "r"},
                authorizer=auth_allow)

    # 1) datasets=[] 即便带 snapshot_version 也绝不读/写缓存
    r_empty = gw.execute(**base, datasets=[], snapshot_version={"dataset_generation": 0}, loader=lambda: ok_payload("e"))
    assert r_empty.cache_status == "generation_datasets_empty" and r_empty.reason == "generation_datasets_empty"
    assert len(store) == 0

    # 2) 未注册 dataset 拒绝缓存
    for _ in range(2):
        r_unk = gw.execute(**base, datasets=["never_registered_ds"], snapshot_version={"never_registered_ds_gen": 0},
                           loader=lambda: ok_payload("unk"))
        assert r_unk.cache_status == "unknown_dataset_passthrough" and r_unk.upstream_calls == 1
    assert len(store) == 0

    # 3) gen=5 写入，bump 两次到 7：旧 snapshot 不读不写，新 snapshot 取新值
    clock.register("crm", 5)  # crm 已存在 0 -> setdefault 保持 0，故先 bump 到 5
    while clock.current(["crm"])["crm"] < 5:
        clock.bump("crm")
    r5 = gw.execute(**base, datasets=["crm"], snapshot_version={"crm_gen": 5}, loader=lambda: ok_payload("gen5"))
    assert r5.cache_status == "miss_filled"
    clock.bump("crm")
    clock.bump("crm")
    assert clock.current(["crm"])["crm"] == 7

    r_stale_snap = gw.execute(**base, datasets=["crm"], snapshot_version={"crm_gen": 5},
                              loader=lambda: ok_payload("upstream_at_7"))
    assert r_stale_snap.cache_status == "snapshot_version_mismatch" and r_stale_snap.value["data"][0]["tag"] != "gen5"
    r7 = gw.execute(**base, datasets=["crm"], snapshot_version={"crm_gen": 7}, loader=lambda: ok_payload("gen7"))
    assert r7.cache_status == "miss_filled" and r7.value["data"][0]["tag"] == "gen7" and r7.key != r5.key

    # 4) token 空/未注册直接抛 ValueError；手工 WriteToken({}) 写入被拒；伪造空 generations 条目不命中
    with pytest.raises(ValueError):
        clock.token([])
    with pytest.raises(ValueError):
        clock.token(["not_registered"])
    assert store.put_if_fresh(WriteToken({}), r5_key_obj(gw), {"x": 1}, 10.0, clock=clock) is False
    assert store.stats.invalid_token_rejected >= 1
    forged = CacheEntry(key=r5.key, value={"bad": 1}, expires_at=1e12, generations={},
                        integrity_tag=_integrity_tag(r5_key_obj(gw)), created_at=0.0)
    with store._lock:
        store._data[r5.key] = forged
    assert store.get(r5_key_obj(gw), clock)[0] is False

    # 5) CACHE06 check_cacheability 未绑快照显式拒绝，网关写路径真实传 snapshot_bound
    assert check_cacheability("CACHE06", "crm_ask_metric", ok_payload(), snapshot_bound=False).cacheable is False


def r5_key_obj(gw):
    return gw.builder.build(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                            scope=auth_ctx().to_fingerprint(), snapshot_version={"crm_gen": 5},
                            code_contract={"server_build": "b", "registry_version": "r"}, scope_mode="principal")


# ---------- P2-2 嵌套黑名单纵深与信封透传 ----------

@pytest.mark.parametrize("payload", [
    {"ok": True, "data": {"error": {"code": "FORBIDDEN"}, "status": "error"}, "coverage": {"status": "complete"}},
    {"ok": True, "coverage": {"status": "complete"}, "untrusted_business_data": {"ok": False, "error_code": "FORBIDDEN", "coverage": {"status": "complete"}}},
    {"ok": True, "unverified": True, "coverage": {"status": "complete"}},
    {"ok": True, "data": {"status": "unverified"}, "coverage": {"status": "complete"}},
    {"ok": True, "guard": {"status": "unverified"}, "coverage": {"status": "complete"}},
    {"ok": True, "partial": 1, "coverage": {"status": "complete"}},
    {"ok": True, "partial": "true", "coverage": {"status": "complete"}},
    {"ok": True, "coverage": {"status": "complete"}, "untrusted_business_data": {"truncated": True, "coverage": {"status": "complete"}}},
    {"ok": True, "data": {"ok": False}, "coverage": {"status": "complete"}},
    {"ok": True, "data": {"error_code": "INVALID_PARAMETER"}, "coverage": {"status": "complete"}},
    {"ok": True, "untrusted_business_data": {"error": {"code": "FORBIDDEN"}}, "coverage": {"status": "complete"}},
    {"ok": True, "untrusted_business_data": {"data": {"ok": False, "truncated": 1}}, "coverage": {"status": "complete"}},
    {"ok": True, "untrusted_business_data": {"consistency": {"status": "unverified"}}, "coverage": {"status": "complete"}},
])
def test_p22_nested_error_partial_truthy_envelopes_rejected(payload):
    dec = check_cacheability("CACHE03", "crm_query_view", payload)
    assert dec.cacheable is False and dec.reason != "ok"
    # 经网关验证绝不落盘，且两次相同响应均穿透上游
    gw, store, _ = mk_gw("CACHE03", scope_mode="turn", tools=("crm_query_view",))
    for _ in range(2):
        r = gw.execute(layer="CACHE03", tool_name="crm_query_view", params={"view_name": "v"},
                       auth_context=auth_ctx(), turn_id="t1", snapshot_version={"crm_gen": 0},
                       code_contract={"server_build": "b"}, datasets=["crm"], authorizer=auth_allow,
                       loader=lambda p=payload: p)
        assert r.cache_status == "miss_uncacheable" and r.upstream_calls == 1
    assert len(store) == 0 and store.stats.puts == 0


def test_p22_valid_wrapped_envelope_with_outlier_guard_preserved_deep_copy():
    gw, store, _ = mk_gw("CACHE06")
    env = {
        "data": [{"v": 1}], "coverage": {"status": "complete"}, "error": None,
        "outlier_guard": {"raw_total": 50, "excluded_total": 40, "flagged_count": 1},
        "notes": "完整说明",
        "untrusted_business_data": {
            "data": [{"sub": 1}], "coverage": {"status": "complete"}, "ok": True,
            "notes": "内层说明", "outlier_guard": {"rule": "r"},
        },
    }
    import copy as _copy
    expected = _copy.deepcopy(env)
    r1 = gw.execute(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                    auth_context=auth_ctx(), snapshot_version={"crm_gen": 0},
                    code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                    authorizer=auth_allow, loader=lambda: _copy.deepcopy(env))
    assert r1.cache_status == "miss_filled"
    r1.value["outlier_guard"]["raw_total"] = -999
    r1.value["untrusted_business_data"]["notes"] = "mutated"
    r2 = gw.execute(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v"},
                    auth_context=auth_ctx(), snapshot_version={"crm_gen": 0},
                    code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
                    authorizer=auth_allow, loader=lambda: {"never": 1})
    assert r2.cache_status == "hit" and r2.value == expected


# ---------- P2-1 子集命中率分子口径与 [0,1] 断言 ----------

def test_p21_subset_hit_rate_numerator_only_counts_subset_requests():
    # item0 成功写入；item1 当前请求非 biz_ok（ok=False）却命中了 item0 的好结果；
    # item2 成功请求再命中：总命中 2，但子集内命中只 1，子集分母 2 -> 0.5，而非 2/2=1.0 或更大
    items = [
        {"t0": 10.0, "t_done": 10.05, "resp_ms": 50.0, "subj": "s", "okflag": True},
        {"t0": 20.0, "t_done": 20.01, "resp_ms": 10.0, "subj": "s", "okflag": False},
        {"t0": 30.0, "t_done": 30.02, "resp_ms": 20.0, "subj": "s", "okflag": True},
    ]
    res = replay.run_online_replay(
        items, key_fn=lambda it, g: (it["subj"],), gen_event_times=[], ttl=100.0, gen_bound=False,
        cacheable_fn=lambda it: it["okflag"], meta_fn=lambda it: (1.0, it["resp_ms"], None),
        count_from=0.0, count_to=100.0,
    )
    assert res["candidate_cacheable_success"] == 2 and res["hits"] == 2
    assert res["hits_in_cacheable_subset"] == 1 and res["hits_on_non_cacheable_requests"] == 1
    assert res["hit_rate_on_cacheable_success_subset"] == 0.5
    assert 0.0 <= res["hit_rate_on_candidates"] <= 1.0
    replay.assert_unit_interval_rates(res)
    with pytest.raises(AssertionError):
        replay.assert_unit_interval_rates({"nested": {"hit_rate_on_cacheable_success_subset": 1.192}})


def test_p25_extractor_item_exact_is_not_bool_and_not_leaked():
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    ex_path = ROOT / "scripts" / "cache_sim" / "extract_readonly_inputs.py"
    spec_ex = importlib.util.spec_from_file_location("extract_inputs_r2", ex_path)
    mod = importlib.util.module_from_spec(spec_ex)
    assert spec_ex and spec_ex.loader
    spec_ex.loader.exec_module(mod)
    from api.log_observability.redaction import Redactor
    red = Redactor(b"z" * 32, "kvtest")
    _, safe, _ = mod.extract_safe_param_fields({"item_exact": "ITEM-001", "include_subdepartments": True}, red)
    assert "item_exact" not in safe and safe.get("include_subdepartments") is True


def test_p11_gateway_input_schema_defaults_merge_only_trusted_declared():
    gw, store, _ = mk_gw("CACHE06")
    schema = {"properties": {"limit": {"type": "integer", "default": 200}, "view_name": {"type": "string"}}}
    kw = dict(layer="CACHE06", tool_name="crm_query_view", auth_context=auth_ctx(),
              snapshot_version={"crm_gen": 0},
              code_contract={"server_build": "b", "registry_version": "r"}, datasets=["crm"],
              authorizer=auth_allow, input_schema=schema)
    calls = []

    def ld(tag):
        def _f():
            calls.append(tag)
            return ok_payload(tag)
        return _f
    r1 = gw.execute(**kw, params={"view_name": "v"}, loader=ld("implicit200"))
    assert r1.cache_status == "miss_filled"
    r2 = gw.execute(**kw, params={"view_name": "v", "limit": 200}, loader=ld("explicit200"))
    assert r2.cache_status == "hit" and r2.key == r1.key and len(calls) == 1
    r3 = gw.execute(**kw, params={"view_name": "v", "limit": 50}, loader=ld("limit50"))
    assert r3.cache_status == "miss_filled" and r3.key != r1.key and len(calls) == 2

    # 非规范日期即使带 turn/schema 也不因 default 补齐而变成合法日期键
    r_bad = gw.execute(**kw, params={"view_name": "v", "date_from": "2026/12/25"},
                       loader=ld("bad_date_upstream"))
    assert r_bad.cache_status == "non_canonical_date_passthrough" and r_bad.upstream_calls == 1


def test_p13_builder_direct_rejects_incomplete_scope_and_missing_turn():
    b = CacheKeyBuilder(KEY)
    bad_scope = PermissionScopeFingerprint(role="staff", principal_id="", share_mode="subject")
    with pytest.raises(ValueError):
        b.build(layer="CACHE06", tool_name="crm_query_view", params={}, scope=bad_scope,
                snapshot_version={"g": 0}, code_contract={"server_build": "b", "registry_version": "r"})
    with pytest.raises(ValueError):
        b.build(layer="CACHE03", tool_name="crm_query_view", params={}, scope=auth_ctx().to_fingerprint(),
                snapshot_version={"g": 0}, code_contract={"server_build": "b"}, scope_mode="turn")
