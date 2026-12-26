"""CACHE07 缓存键结构与规范化参数测试（无敏感原文入键）。"""
import json
import pytest

from api.cache_gateway.keys import (
    CacheKeyBuilder,
    PermissionScopeFingerprint,
    canonicalize_params,
)

KEY = b"0" * 32


def make_scope(**kw):
    base = dict(
        role="staff",
        principal_id="user-A",
        allowed_tools=("crm_query_view", "crm_query_performance"),
        allowed_views=("v_sales",),
        row_scope={"depts": ["d1"]},
        field_policy_hash="fp1",
        permission_revision="7",
        tenant="t1",
        env="prod",
    )
    base.update(kw)
    return PermissionScopeFingerprint(**base)


def make_builder():
    return CacheKeyBuilder(KEY, "kvtest")


def base_kwargs(**over):
    kw = dict(
        layer="CACHE06",
        tool_name="crm_ask_metric",
        params={"metric_id": "sales_net", "date_from": "2026-12-01", "date_to": "2026-12-25", "limit": 50},
        scope=make_scope(),
        snapshot_version={"crm_dataset_generation": 5},
        code_contract={"server_build": "261226-5", "registry_version": "0.7.0-semantic"},
    )
    kw.update(over)
    return kw


def test_key_sort_order_invariant():
    b = make_builder()
    k1 = b.build(**base_kwargs(params={"limit": 50, "date_from": "2026-12-01", "date_to": "2026-12-25", "metric_id": "sales_net"}))
    k2 = b.build(**base_kwargs(params={"metric_id": "sales_net", "date_to": "2026-12-25", "date_from": "2026-12-01", "limit": 50}))
    assert k1.key == k2.key
    assert k1.factors["canonical_params_hash"] == k2.factors["canonical_params_hash"]


def test_limit_offset_cursor_never_mixed():
    b = make_builder()
    k20 = b.build(**base_kwargs(params={"view_name": "v_sales", "limit": 20}))
    k50 = b.build(**base_kwargs(params={"view_name": "v_sales", "limit": 50}))
    off0 = b.build(**base_kwargs(params={"view_name": "v_sales", "limit": 50, "offset": 0}))
    off50 = b.build(**base_kwargs(params={"view_name": "v_sales", "limit": 50, "offset": 50}))
    cur1 = b.build(**base_kwargs(params={"view_name": "v_sales", "cursor": "c1"}))
    cur2 = b.build(**base_kwargs(params={"view_name": "v_sales", "cursor": "c2"}))
    assert len({k20.key, k50.key, off0.key, off50.key, cur1.key, cur2.key}) == 6


def test_bool_limit_not_equal_int_limit():
    from api.cache_gateway.keys import canonical_json
    b = make_builder()
    a = canonicalize_params({"limit": True})
    c = canonicalize_params({"limit": 1})
    assert canonical_json(a) != canonical_json(c)
    assert b.build(**base_kwargs(params={"limit": True})).key != b.build(**base_kwargs(params={"limit": 1})).key


def test_date_and_datetime_beijing_normalization():
    # P1-1 整改：上游 is_iso_date 只接受严格 YYYY-MM-DD，斜杠/ISO 时间戳/尾空格绝不与合法日期合并
    canonical = canonicalize_params({"date_from": "2026-12-25"})
    assert canonical["date_from"] == "2026-12-25"
    assert canonicalize_params({"date_from": "2026/12/25"}) != canonical
    assert canonicalize_params({"date_from": "2026-12-24T16:30:00Z"}) != canonical
    assert canonicalize_params({"date_from": "2026-12-25 "}) != canonical
    assert canonicalize_params({"date_from": "2026-02-30"}) != canonicalize_params({"date_from": "2026-02-28"})


def test_enum_normalized_but_free_text_case_preserved():
    assert canonicalize_params({"compare": " BOTH "}) == canonicalize_params({"compare": "both"})
    assert canonicalize_params({"keyword": "AbC"}) != canonicalize_params({"keyword": "abc"})
    assert canonicalize_params({"departments": ["d2", "d1"]}) == canonicalize_params({"departments": ["d1", "d2"]})


def test_explicit_defaults_only_when_declared():
    a = canonicalize_params({"view_name": "v_sales"}, defaults={"limit": 200})
    b = canonicalize_params({"view_name": "v_sales", "limit": 200})
    assert a == b
    c = canonicalize_params({"view_name": "v_sales"})
    assert c != b


def test_five_factor_dimensions_change_key():
    b = make_builder()
    base = b.build(**base_kwargs())
    variants = [
        b.build(**base_kwargs(scope=make_scope(tenant="t2"))),
        b.build(**base_kwargs(tool_name="crm_query_view")),
        b.build(**base_kwargs(params={"metric_id": "sales_net", "limit": 20})),
        b.build(**base_kwargs(scope=make_scope(principal_id="user-B"))),
        b.build(**base_kwargs(snapshot_version={"crm_dataset_generation": 6})),
        b.build(**base_kwargs(code_contract={"server_build": "261226-6", "registry_version": "0.7.0-semantic"})),
        b.build(**base_kwargs(code_contract={"server_build": "261226-5", "registry_version": "0.8.0"})),
    ]
    assert all(v.key != base.key for v in variants)
    assert len({v.key for v in variants} | {base.key}) == 8


def test_env_isolation_and_required_contract_fields():
    b = make_builder()
    assert b.build(**base_kwargs(scope=make_scope(env="staging"))).key != b.build(**base_kwargs()).key
    with pytest.raises(ValueError):
        b.build(**base_kwargs(code_contract={"server_build": "x"}))  # 缺 registry_version
    with pytest.raises(ValueError):
        b.build(layer="CACHE02", tool_name="crm_read_topic", params={"topic": "x"},
                scope=make_scope(), snapshot_version={"g": 1}, code_contract={"server_build": "x"})
    with pytest.raises(ValueError):
        b.build(**base_kwargs(snapshot_version={}))


def test_permission_scope_all_components_matter():
    base = make_scope()
    others = [
        make_scope(role="manager"),
        make_scope(allowed_tools=("crm_query_view",)),
        make_scope(allowed_views=("v_other",)),
        make_scope(row_scope={"depts": ["d1", "d2"]}),
        make_scope(field_policy_hash="fp2"),
        make_scope(permission_revision="8"),
    ]
    h = base.fingerprint(KEY)
    assert all(o.fingerprint(KEY) != h for o in others)


def test_cross_subject_sharing_only_for_whitelist_role_domain():
    b = make_builder()
    # 业务结果 / 产品解析 / 组织查询跨主体共享一律拒绝（即便显式 cross_subject=True）
    for tool in ("crm_ask_metric", "crm_query_view", "crm_resolve_product", "mes_resolve_item"):
        with pytest.raises(PermissionError):
            b.build(layer="CACHE06", tool_name=tool, params={}, scope=make_scope(),
                    snapshot_version={"g": 1}, code_contract={"server_build": "s", "registry_version": "r"},
                    cross_subject=True)
    # tools/list 按角色域共享：同角色同可见工具不同主体同 digest，不同角色不同 digest
    shared_kw = dict(layer="CACHE01", tool_name="tools/list", params={},
                     snapshot_version={"g": 1}, code_contract={"server_build": "s1", "policy_hash": "p1"},
                     cross_subject=True)
    s_a = b.build(**shared_kw, scope=make_scope(role="staff", principal_id="u1"))
    s_b = b.build(**shared_kw, scope=make_scope(role="staff", principal_id="u2"))
    s_exec = b.build(**shared_kw, scope=make_scope(role="executive", principal_id="u3",
                                                   allowed_tools=("crm_query_view", "crm_query_performance", "crm_ask_metric")))
    assert s_a.key == s_b.key  # 跨主体共享命中，但 permission_scope_hash 不含 principal_id
    assert s_a.key != s_exec.key  # 高权限角色工具目录绝不发给低权限角色
    # 即使高权限角色伪造 allowed_tools 参数，若 role 不同 scope_hash 也不同
    assert s_a.factors["permission_scope_hash"] != s_exec.factors["permission_scope_hash"]


def test_read_topic_shared_across_subjects_with_same_role():
    b = make_builder()
    kw = dict(layer="CACHE02", tool_name="crm_read_topic", params={"topic": "产品分析"},
              snapshot_version={"wiki_ns": "sha1"}, code_contract={"topic_file_sha": "abc123"},
              cross_subject=True)
    k1 = b.build(**kw, scope=make_scope(principal_id="u1"))
    k2 = b.build(**kw, scope=make_scope(principal_id="u2"))
    k_other_role = b.build(**kw, scope=make_scope(principal_id="u3", role="executive",
                                                  row_scope={"depts": ["d_all"]}))
    assert k1.key == k2.key
    assert k1.key != k_other_role.key


def test_no_raw_sensitive_params_in_key_or_factors():
    b = make_builder()
    secret_customer = "某敏感客户全称XYZ"
    k = b.build(**base_kwargs(params={"keyword": secret_customer, "limit": 50}))
    assert secret_customer not in k.key
    assert secret_customer not in json.dumps(k.factors, ensure_ascii=False)
    assert secret_customer not in json.dumps(k.key_material, ensure_ascii=False)


def test_canonical_params_hash_domain_separated_by_layer():
    b = make_builder()
    common = dict(tool_name="crm_read_topic", params={"topic": "销售业绩"}, scope=make_scope(principal_id="u1"),
                  snapshot_version={"g": 1}, code_contract={"server_build": "s", "registry_version": "r",
                                                           "topic_file_sha": "sha", "policy_hash": "p"})
    k1 = b.build(layer="CACHE03", turn_id="turn-1", **common)
    k2 = b.build(layer="CACHE02", **common)
    assert k1.factors["canonical_params_hash"] != k2.factors["canonical_params_hash"]
