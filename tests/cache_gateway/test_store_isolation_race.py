"""CACHE07 跨用户隔离、权限降级、防脏写回填、fail-open/fail-closed 对抗测试。"""
import copy
import pytest

from api.cache_gateway.keys import CacheKeyBuilder, PermissionScopeFingerprint
from api.cache_gateway.policy import CacheConfig, LayerPolicy
from api.cache_gateway.store import CacheGateway, CacheStore, GenerationClock

KEY = b"r" * 32


def scope(role="sales", principal="userA", depts=("d1",), rev="1", fph="f1"):
    return PermissionScopeFingerprint(
        role=role, principal_id=principal,
        allowed_tools=("crm_query_view", "crm_ask_metric"),
        allowed_views=("v_sales",), row_scope={"visible_depts": sorted(depts)},
        field_policy_hash=fph, permission_revision=rev,
    )


def enabled_config():
    policies = {c: LayerPolicy(c, True, 60.0, 300.0) for c in
                ("CACHE01", "CACHE02", "CACHE03", "CACHE04", "CACHE05", "CACHE06")}
    return CacheConfig(enabled=True, enforce_gray_allowlist=False, capacity=256, policies=policies)


def make_gw(capacity=256, store_cls=CacheStore):
    builder = CacheKeyBuilder(KEY, "kv1")
    clock = GenerationClock()
    clock.register("crm", 0)
    store = store_cls(capacity=capacity)
    gw = CacheGateway(builder, store, clock, enabled_config())
    return gw, store, clock


def allow_all(tool, params, sc):
    # 模拟真实行级权限：sales 角色不得查编外部门 d_secret（即使用户直接传同参数）
    row_scope = sc.row_scope or {}
    allowed = set(row_scope.get("visible_depts", []))
    req = (params or {}).get("department_id")
    if req and req not in allowed:
        raise PermissionError("FORBIDDEN: department not visible")


def run_q(gw, sc, params=None, loader=None, **kw):
    args = dict(
        layer="CACHE06", tool_name="crm_query_view",
        params=params or {"view_name": "v_sales", "department_id": "d1"},
        scope=sc, snapshot_version=kw.pop("snapshot_version", {"crm_gen": gw.clock.current(["crm"])["crm"]}),
        code_contract={"server_build": "b1", "registry_version": "r1"},
        datasets=kw.pop("datasets", ["crm"]), loader=loader, authorizer=allow_all,
    )
    args.update(kw)
    return gw.execute(**args)


def test_adv1_userA_authorized_B_forbidden_no_cross_leak():
    gw, store, _ = make_gw()
    sa = scope(principal="userA", depts=("d1", "d_secret"))
    sb = scope(principal="userB", depts=("d1",))
    calls = []
    def loader():
        calls.append(1)
        return {"data": [{"customer": "C-secret", "amount": 100}], "coverage": {"status": "complete"}, "error": None}
    r1 = run_q(gw, sa, params={"view_name": "v_sales", "department_id": "d_secret"}, loader=loader)
    assert r1.cache_status == "miss_filled" and len(calls) == 1
    # B 无权限用同参数查询：authorizer 直接拒绝（fail-closed），绝不能命中 A 的缓存
    with pytest.raises(PermissionError):
        run_q(gw, sb, params={"view_name": "v_sales", "department_id": "d_secret"}, loader=loader)
    assert len(calls) == 1
    # B 改查自己有权部门 d1：与 A 的 key 不同，不命中 A 的结果，重新查上游
    ra = run_q(gw, sa, params={"view_name": "v_sales", "department_id": "d1"}, loader=loader)
    rb = run_q(gw, sb, params={"view_name": "v_sales", "department_id": "d1"}, loader=loader)
    assert ra.key != rb.key
    assert rb.cache_status == "miss_filled" and len(calls) == 3


def test_adv2_role_downgrade_and_revocation_no_stale_hit():
    gw, store, _ = make_gw()
    high = scope(role="manager", principal="u", rev="10", depts=("d1",))
    r1 = run_q(gw, high, loader=lambda: {"data": [1], "error": None})
    assert r1.cache_status == "miss_filled"
    # 角色降级 + permission_revision 递增 -> permission_scope_hash 改变 -> 旧 key 不命中
    low = scope(role="staff", principal="u", rev="11", depts=("d1",))
    r2 = run_q(gw, low, loader=lambda: {"data": ["staff_view"], "error": None})
    assert r2.cache_status == "miss_filled" and r2.value["data"] == ["staff_view"]
    assert r1.key != r2.key
    # 即便攻击者复用旧 key（例如同 revision 编号被误复用），每次请求的 authorizer 仍然拦截降级后无权参数
    def strict_auth(tool, params, sc):
        if sc.role == "staff":
            raise PermissionError("downgraded role forbidden")
    with pytest.raises(PermissionError):
        gw.execute(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v_sales"},
                   scope=low, snapshot_version={"crm_gen": 0},
                   code_contract={"server_build": "b1", "registry_version": "r1"}, datasets=["crm"],
                   loader=lambda: {"data": [99]}, authorizer=strict_auth)
    assert gw.auth_denials == 1


def test_adv3_field_projection_and_field_policy_isolation():
    gw, store, _ = make_gw()
    full = {"data": [{"view": "v", "cost_price": 88.5}], "notes": "full", "error": None}
    s_priv = scope(principal="u1", fph="fp_priv")
    s_pub = scope(principal="u2", fph="fp_pub")

    def project(v, sc):
        out = copy.deepcopy(v)
        if sc.field_policy_hash == "fp_pub":
            for row in out["data"]:
                row.pop("cost_price", None)
        return out

    r1 = run_q(gw, s_priv, loader=lambda: copy.deepcopy(full), field_policy_fn=project)
    assert r1.value["data"][0]["cost_price"] == 88.5
    r2 = run_q(gw, s_pub, loader=lambda: copy.deepcopy(full), field_policy_fn=project)
    assert r2.value["data"][0].get("cost_price") is None  # 无权字段不出现
    assert "cost_price" not in str(r2.value)
    assert r1.key != r2.key  # field_policy_hash 不同导致缓存键本身也隔离
    r3 = run_q(gw, s_priv, loader=lambda: {"boom": 1}, field_policy_fn=project)
    assert r3.cache_status == "hit" and r3.value["data"][0]["cost_price"] == 88.5  # 原缓存未被投影污染


def test_adv4_error_partial_exception_never_written():
    gw, store, _ = make_gw()
    responses = [
        {"data": [], "error": {"code": "FORBIDDEN", "message": "denied"}},
        {"ok": True, "error_code": "INVALID_PARAMETER", "data": []},
        {"data": [1], "partial": True, "error": None},
        {"data": [1], "coverage": {"status": "partial"}, "error": None},
        {"untrusted_business_data": {"coverage": {"status": "partial"}, "data": []}},
        {"data": [1], "consistency": {"status": "unverified"}, "error": None},
    ]
    for resp in responses:
        before = len(store)
        for _ in range(2):
            cnt = []
            r = run_q(gw, scope(), loader=lambda resp=resp: cnt.append(1) or resp)
            assert r.cache_status == "miss_uncacheable"
            assert len(cnt) == 1
        assert len(store) == before  # 什么都没写入
    def boom():
        raise RuntimeError("upstream timeout")
    for _ in range(2):
        with pytest.raises(RuntimeError):
            run_q(gw, scope(), loader=boom)
    assert store.stats.puts == 0 and len(store) == 0


def test_adv5_generation_bump_rejects_stale_inflight_write_and_serves_new_gen():
    gw, store, clock = make_gw()
    gen_holder = {"g": 0}
    # 请求 1 在 generation=5 启动
    clock.bump("crm")  # 1
    for _ in range(4):
        clock.bump("crm")  # 到 5
    tok5 = clock.token(["crm"])
    assert tok5.generations["crm"] == 5
    key = gw.builder.build(
        layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v_sales"},
        scope=scope(), snapshot_version={"crm_gen": 5},
        code_contract={"server_build": "b1", "registry_version": "r1"},
    )
    # 上游执行期间同步提交 bump 到 6
    clock.bump("crm")
    assert clock.current(["crm"])["crm"] == 6
    ok = store.put_if_fresh(tok5, key, {"data": ["gen5_stale"], "error": None}, 60.0, clock=clock)
    assert ok is False
    assert store.stats.stale_write_dropped == 1 and len(store) == 0
    # 旧 generation 绕过 put 校验直接落盘的条目，在 get 时也会被 generation 复核拦截
    from api.cache_gateway.store import CacheEntry, _integrity_tag
    store._data[key.key] = CacheEntry(
        key=key.key, value={"data": ["forged_gen5"], "error": None}, expires_at=1e12,
        generations={"crm": 5}, integrity_tag=_integrity_tag(key), created_at=0.0,
    )
    hit, _ = store.get(key, clock)
    assert hit is False and store.stats.generation_misses >= 1
    # 新 generation 正常写入与命中
    tok6 = clock.token(["crm"])
    assert store.put_if_fresh(tok6, key, {"data": ["gen6_fresh"], "error": None}, 60.0, clock=clock) is True
    hit, val = store.get(key, clock)
    assert hit is True and val["data"] == ["gen6_fresh"]


def WriteTokenHack(clock, fake_g):
    from api.cache_gateway.store import WriteToken
    return WriteToken({"crm": fake_g})


def test_adv5_gateway_inflight_bump_via_execute():
    gw, store, clock = make_gw()
    for _ in range(5):
        clock.bump("crm")
    def loader_and_sync():
        clock.bump("crm")
        return {"data": ["computed_at_5"], "error": None}
    r1 = run_q(gw, scope(), loader=loader_and_sync, snapshot_version={"crm_gen": 5})
    assert r1.cache_status == "miss_stale_dropped"
    assert store.stats.stale_write_dropped == 1
    r2 = run_q(gw, scope(), loader=lambda: {"data": ["new"], "error": None})
    assert r2.cache_status == "miss_filled"
    r3 = run_q(gw, scope(), loader=lambda: {"data": ["should_not_run"], "error": None})
    assert r3.cache_status == "hit" and r3.value["data"] == ["new"]


def test_adv6_wiki_sha_change_invalidates_old_version():
    gw, store, _ = make_gw()
    # CACHE02 键含 topic_file_sha；wiki 内容改变 -> sha 改变 -> 旧版本不命中
    calls = []
    def read_topic_v(sha):
        def _ld():
            calls.append(sha)
            return {"topic": "产品分析", "content": f"content-{sha}", "error": None}
        return _ld
    kw = dict(layer="CACHE02", tool_name="crm_read_topic", params={"topic": "产品分析"},
              cross_subject=True)
    from api.cache_gateway.keys import PermissionScopeFingerprint
    from dataclasses import replace
    s1 = replace(scope(principal="u1"), share_mode="role_domain")
    s2 = replace(scope(principal="u2"), share_mode="role_domain")
    def run_w(sha, sc):
        return gw.execute(**kw, scope=sc,
                          snapshot_version={"crm_gen": gw.clock.current(["crm"])["crm"], "wiki_ns": sha[:8]},
                          code_contract={"topic_file_sha": sha}, datasets=["crm"],
                          loader=read_topic_v(sha), authorizer=allow_all)
    assert run_w("sha_v1", s1).value["content"] == "content-sha_v1"
    assert run_w("sha_v1", s2).cache_status == "hit"  # 同角色跨主体命中同一公开文本
    r_new = run_w("sha_v2", s2)
    assert r_new.cache_status == "miss_filled" and r_new.value["content"] == "content-sha_v2"
    assert calls == ["sha_v1", "sha_v2"]
    # 手动按前缀清理整个 CACHE02 命名空间
    n = store.invalidate_prefix("mcpc1:CACHE02:")
    assert n == 2 and store.stats.keys_invalidated == 2


def test_adv7_outlier_guard_notes_coverage_preserved_verbatim():
    gw, store, _ = make_gw()
    payload = {
        "data": [{"item": "A", "qty": 5}],
        "outlier_guard": {"raw_total": 100.5, "excluded_total": 95.5, "flagged_count": 1, "rule": "超中位数3倍"},
        "notes": "guard 为全范围汇总，每页重复，严禁跨页累加",
        "coverage": {"status": "complete", "total_count": 1},
        "error": None,
    }
    r1 = run_q(gw, scope(), params={"view_name": "v_item"}, loader=lambda: copy.deepcopy(payload))
    assert r1.value == payload
    # 调用方篡改返回对象中的 guard，不影响缓存原件
    r1.value["outlier_guard"]["raw_total"] = -1
    r1.value["notes"] = "mutated"
    r2 = run_q(gw, scope(), params={"view_name": "v_item"}, loader=lambda: {"bad": 1})
    assert r2.cache_status == "hit"
    assert r2.value == payload
    assert r2.value["outlier_guard"]["excluded_total"] == 95.5


def test_cache_fault_fail_open_and_authorizer_fail_closed():
    class BrokenStore(CacheStore):
        def get(self, *a, **k):
            raise ConnectionError("redis down")
        def put_if_fresh(self, *a, **k):
            raise ConnectionError("redis down")
    gw, store, _ = make_gw(store_cls=BrokenStore)
    r1 = run_q(gw, scope(), loader=lambda: {"data": [42], "error": None})
    assert r1.cache_status == "cache_fault_passthrough" and r1.value["data"] == [42]
    assert gw.cache_faults >= 1

    # 权限服务故障：必须 fail-closed 抛错，绝不因缓存可用/缓存故障而放行查询
    def auth_down(tool, params, sc):
        raise ConnectionError("permission service timeout")
    loader_called = []
    with pytest.raises(ConnectionError):
        run_q(gw, scope(), loader=lambda: loader_called.append(1) or {"data": [1]}, authorizer=auth_down)
    assert loader_called == []


def test_lru_eviction_and_ttl_expiry_with_event_time():
    store = CacheStore(capacity=2)
    clock = GenerationClock()
    clock.register("crm", 0)
    builder = CacheKeyBuilder(KEY, "kv1")
    keys = []
    for i in range(3):
        keys.append(builder.build(layer="CACHE03", tool_name="crm_query_view", params={"page": i},
                                  scope=scope(), snapshot_version={"g": 0}, code_contract={"server_build": "b"},
                                  turn_id=f"turn-{i}"))
    for k in keys[:2]:
        store.put_if_fresh(clock.token(["crm"]), k, {"v": k.key}, 10.0, clock=clock, now=100.0)
    # 触碰 key0 使其成为最新，然后插入 key2 挤掉 key1
    store.get(keys[0], clock, now=101.0)
    store.put_if_fresh(clock.token(["crm"]), keys[2], {"v": 2}, 10.0, clock=clock, now=102.0)
    assert len(store) == 2 and store.stats.evictions == 1
    assert store.get(keys[1], clock, now=103.0)[0] is False  # 被淘汰
    # TTL 到期
    assert store.get(keys[0], clock, now=111.0)[0] is False
    assert store.stats.expired_misses == 1


def test_integrity_tag_mismatch_refuses_serve():
    gw, store, clock = make_gw()
    r1 = run_q(gw, scope(), params={"view_name": "v_sales"}, loader=lambda: {"data": ["A"], "error": None})
    # 构造同 namespace 但不同主体/参数的 key，伪造 store 内部字典键碰撞（模拟 Redis key 配置错误）
    other = builder_key_for_other(gw)
    with store._lock:
        store._data[other.key] = next(iter(store._data.values()))
    hit, val = store.get(other, clock)
    assert hit is False and store.stats.integrity_anomalies == 1


def builder_key_for_other(gw):
    return gw.builder.build(layer="CACHE06", tool_name="crm_query_view", params={"view_name": "v_sales"},
                            scope=scope(principal="attacker"), snapshot_version={"crm_gen": 0},
                            code_contract={"server_build": "b1", "registry_version": "r1"})
