"""CACHE07 不可缓存黑名单、partial/unverified 拒绝、分层 TTL 硬顶与分页终止测试。"""
from types import SimpleNamespace

import pytest

from api.cache_gateway.policy import (
    CacheConfig,
    LayerPolicy,
    check_cacheability,
    layer_policy,
    should_continue_pagination,
)


def ok_envelope(**extra):
    d = {"data": [{"x": 1}], "row_count": 1, "truncated": False, "has_more": False, "notes": "n", "error": None}
    d.update(extra)
    return d


def test_all_denial_and_error_shapes_not_cacheable():
    bad_cases = [
        ({"data": [], "error": {"code": "FORBIDDEN", "message": "no"}}, {}),  # ok 字段缺失但 error 非空
        ({"ok": True, "error_code": "FORBIDDEN", "data": []}, {}),  # 审计语义陷阱：ok=True 但业务拒绝
        ({"ok": False, "data": []}, {}),
        ({"data": [], "error": {"code": "INVALID_PARAMETER"}}, {}),
        ({"data": []}, {"http_status": 403}),
        ({"data": []}, {"http_status": 500}),
        ({"data": []}, {"is_error": True}),
        ("plain error text", {"is_error": True}),
    ]
    for resp, kw in bad_cases:
        dec = check_cacheability("CACHE06", "crm_ask_metric", resp, **kw)
        assert dec.cacheable is False, (resp, kw)


def test_mcp_sdk_is_error_result_not_cacheable():
    sdk_res = SimpleNamespace(isError=True, content=[SimpleNamespace(type="text", text='{"data":[{"secret":1}]}')])
    assert check_cacheability("CACHE06", "crm_ask_metric", sdk_res).cacheable is False
    sdk_ok = SimpleNamespace(isError=False, content=[SimpleNamespace(type="text", text='{"data":[{"v":1}],"error":null}')])
    assert check_cacheability("CACHE06", "crm_ask_metric", sdk_ok).cacheable is True


def test_partial_truncated_unverified_not_cached():
    partials = [
        ok_envelope(partial=True),
        ok_envelope(coverage={"status": "partial"}),
        {"untrusted_business_data": {"coverage": {"status": "partial"}, "data": {"x": 1}}},
        ok_envelope(data={"status": "partial", "reason": "incomplete"}),
        {"untrusted_business_data": {"coverage": {"status": "complete"}, "data": {"status": "partial"}}},
        ok_envelope(truncated=True),
        ok_envelope(consistency={"status": "unverified"}),
        ok_envelope(coverage={"status": "unverified"}),
    ]
    for p in partials:
        dec = check_cacheability("CACHE06", "crm_ask_metric", p)
        assert dec.cacheable is False, p


def test_truncated_page_can_be_opt_in_only():
    p = LayerPolicy("CACHE03", True, 10, 30, cache_truncated=True)
    assert check_cacheability("CACHE03", "crm_query_view", ok_envelope(truncated=True, has_more=True), policy=p).cacheable


def test_time_sensitive_and_unbound_snapshot_blacklisted():
    assert check_cacheability("CACHE06", "crm_get_sync_status", ok_envelope()).cacheable is False
    assert check_cacheability("CACHE03", "mes_get_sync_status", ok_envelope()).cacheable is False
    assert check_cacheability("CACHE06", "crm_ask_metric", ok_envelope(), snapshot_bound=False).cacheable is False


def test_outlier_guard_envelope_is_cacheable():
    env = {
        "data": [{"qty": 10}],
        "notes": "跨页 guard 只取一次",
        "coverage": {"status": "complete"},
        "outlier_guard": {"raw_total": 100, "excluded_total": 90, "flagged_count": 1, "rule": "r"},
        "error": None,
    }
    assert check_cacheability("CACHE04", "mes_get_production_summary", env).cacheable is True


def test_config_default_all_disabled_and_ttl_hard_cap():
    cfg = CacheConfig()
    assert cfg.enabled is False
    for code in ("CACHE01", "CACHE02", "CACHE03", "CACHE04", "CACHE05", "CACHE06"):
        assert layer_policy(code).enabled is False
        assert cfg.layer_enabled(code, "crm_query_view") is False
    lp = LayerPolicy("CACHE01", True, 99999.0, 900.0)
    assert lp.effective_ttl() == 900.0
    assert lp.effective_ttl() == lp.ttl_hard_cap_seconds
    # 即使开启 master，未进灰度白名单也不启用
    cfg_on = CacheConfig(enabled=True, gray_tools=frozenset({"crm_read_topic"}),
                         policies={"CACHE02": LayerPolicy("CACHE02", True, 60, 300)})
    assert cfg_on.layer_enabled("CACHE02", "crm_read_topic") is True
    assert cfg_on.layer_enabled("CACHE02", "crm_ask_metric") is False


def test_pagination_termination_repeated_cursor_and_empty_new():
    seen = {"0", "50"}
    assert should_continue_pagination(seen, "100", 50) == (True, "continue")
    assert should_continue_pagination(seen, "50", 50) == (False, "repeat_cursor")  # 游标回环必须终止
    assert should_continue_pagination(seen, "150", 0) == (False, "empty_new_rows")
    assert should_continue_pagination(seen, None, 10) == (False, "cursor_exhausted")
