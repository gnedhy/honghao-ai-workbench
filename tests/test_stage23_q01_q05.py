# -*- coding: utf-8 -*-
"""Stage23 offline unit tests for Q01-Q05 + Q07 workbench companion.

Uses fake transaction/controller and mocked mcp_business.read; does not request
Postgres fixtures, network, or model calls.
"""
import asyncio
import contextlib
import json
import time
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from api import business_tools as bt, mcp_business, query_governance as qg
from api import codex_runtime as cr
from api.database import WorkspaceAccessError


class _Res:
    def __init__(self, rows=()):
        self._rows = list(rows)

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class _FakeDB:
    def __init__(self, state):
        self.state = state

    def execute(self, sql, params=()):
        s = sql if isinstance(sql, str) else str(sql)
        st = self.state
        if 'INSERT INTO ai_request_usage' in s:
            st['usage_inserts'] += 1
            return _Res()
        if 'UPDATE ai_request_usage' in s:
            if "status='void'" in s:
                st['usage_voids'] += 1
            return _Res()
        if 'INSERT INTO ai_business_queries' in s:
            st['audit_inserts'] += 1
            return _Res()
        if 'INSERT INTO ai_business_sources' in s:
            return _Res()
        if 'SELECT native_sources' in s and 'business_query_failures' in s:
            return _Res()
        if 'SELECT m.content FROM task_runs' in s:
            return _Res([('查询销售净额',)])
        if 'SELECT content FROM conversation_messages' in s:
            return _Res([('查询销售净额',)])
        if 'UPDATE task_runs SET native_sources=' in s and 'business_query_failures' in s:
            eff_key, code, head, _k, retryable, ts = params[0], params[1], params[2], params[3], params[4], params[5]
            prev = st['ext_failures'].get(eff_key, 0) + 1
            st['ext_failures'][eff_key] = prev
            return _Res([( {'code': code, 'head': head, 'attempts': prev, 'retryable': retryable, 'ts': ts}, )])
        return _Res()


@contextlib.contextmanager
def _fake_transaction(url, write=False, state=None):
    yield _FakeDB(state)


class _Controller:
    def __init__(self):
        self.url = 'postgresql://unused-offline/never_connect'
        self.settings = SimpleNamespace(module_modes={'mcp': 'active'}, workbench_modes={})
        self._wb_result_cache = {}
        self.control = SimpleNamespace(mark_unknown=lambda u: None)

    def _current(self, run, db):
        return {'stop_requested': False}


@pytest.fixture
def env(monkeypatch):
    state = {'usage_inserts': 0, 'usage_voids': 0, 'audit_inserts': 0, 'ext_failures': {}}
    monkeypatch.setattr(bt, 'transaction',
                        lambda url, write=False: _fake_transaction(url, write=write, state=state))
    monkeypatch.setattr(bt, '_actor', lambda db, uid: None)
    monkeypatch.setattr(bt.business_sources, 'access', lambda db, uid, scope: {'scope': scope})
    monkeypatch.setattr(bt.business_sources, 'allowed', lambda db, uid, items: True)
    monkeypatch.setattr(bt.wecom_directory, 'load', lambda db: None)
    monkeypatch.setattr(mcp_business, 'enabled', lambda settings: True)
    controller = _Controller()
    return controller, state


def _run():
    return {'id': 'run-offline-1', 'owner_id': 'user-offline-1', 'conversation_id': 'conv-offline-1'}


def _exec(controller, run, resource='ask_metric', inner_args=None, scope='crm'):
    args = {'scope': scope, 'resource': resource, 'arguments': dict(inner_args or {})}
    return bt.execute(controller, run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
                      args, time.monotonic() + 30)


def _ok_payload(amount=100.0, cov_status='complete', extra_cov=None):
    cov = {'status': cov_status}
    if extra_cov:
        cov.update(extra_cov)
    data = {'amount': amount, 'assessment_permission': {'compare_allowed': True}}
    if extra_cov and 'has_more' in extra_cov:
        data['has_more'] = extra_cov['has_more']
    body = {'untrusted_business_data': {
        'source': 'mcp://crm/ask_metric', 'data_version': 'v1', 'queried_at': '2026-12-29T12:00:00',
        'coverage': cov, 'data': data,
    }}
    return json.dumps(body, ensure_ascii=False), 'v1'


# ---------------- Q01 ----------------

def test_q01_guide_direct_routing_no_tools_mandate():
    assert '先用该来源的 tools 读一次' not in mcp_business.GUIDE
    assert '直接调用目标资源' in mcp_business.GUIDE and '不必先读 tools 目录' in mcp_business.GUIDE
    assert '不必先读 tools 目录' in qg.FUTURE_LOOKUP_RULE
    assert 'directly without reading resource=tools first' in bt.TOOLS[0]['description']
    defs = bt.definitions(True, ['crm'])
    assert '高频指标直达' in defs[0]['description']
    assert 'resource=tools' in defs[0]['inputSchema']['properties']['arguments']['description']
    assert qg.PERMISSION_DENIED_RULE in cr.BUSINESS_INSTRUCTIONS


def test_q01_first_direct_ask_metric_attaches_service_instructions_without_tools_call(monkeypatch):
    calls = []

    class Session:
        async def initialize(self):
            return SimpleNamespace(instructions='服务说明：净额用 ask_metric sales_net')

        async def call_tool(self, name, args):
            calls.append(name)
            payload = {'metric': 'sales_net', 'result': {'amount': 100}, 'data': [], 'row_count': 0, 'truncated': False}
            return SimpleNamespace(is_error=False, structured_content=payload, content=[])

    @contextlib.asynccontextmanager
    async def connection(_):
        yield Session()

    async def tools(_):
        yield SimpleNamespace(name='crm_ask_metric', description='d',
                              input_schema={'type': 'object',
                                            'properties': {k: {} for k in ('metric_id', 'period_from', 'period_to', 'limit')}})

    monkeypatch.setattr(mcp_business.mcp_connections, 'service_session', connection)
    monkeypatch.setattr(mcp_business.mcp_connections, 'configured_servers', lambda: {'honghao-crm': {'configured': True}})
    monkeypatch.setattr(mcp_business.mcp_connections, 'list_tools', tools)

    q = mcp_business.McpQuery(scope='crm', resource='ask_metric',
                              arguments={'metric_id': 'sales_net', 'period_from': '2026-12-01', 'period_to': '2026-12-29'})
    encoded, _ = asyncio.run(mcp_business.read(q, None, introduce=True))
    body = json.loads(encoded)
    assert body['service_instructions'] == '服务说明：净额用 ask_metric sales_net'
    assert calls == ['crm_ask_metric'], calls  # 没有发生任何 tools 目录调用


# ---------------- Q02 ----------------

def test_q02_same_core_param_failure_blocks_pagination_change(env, monkeypatch):
    controller, state = env
    upstream_calls = []

    async def fake_read(query, directory, introduce):
        upstream_calls.append(dict(query.arguments))
        raise mcp_business.McpReadError('PERIOD_NOT_MONTH：product_sales 视图仅收完整自然月', code='PERIOD_NOT_MONTH')

    monkeypatch.setattr(mcp_business, 'read', fake_read)
    run = _run()
    base = {'metric_id': 'product_sales', 'date_from': '2026-12-01', 'date_to': '2026-12-15', 'limit': 200}
    ok1, msg1 = _exec(controller, run, inner_args=base)
    assert not ok1 and 'PERIOD_NOT_MONTH' in msg1 and len(upstream_calls) == 1

    # 只改 limit / offset 重试：本地拦截，不触达上游，也不产生新的 usage 行
    ok2, msg2 = _exec(controller, run, inner_args={**base, 'limit': 50})
    assert not ok2 and '相同参数核心条件' in msg2 and len(upstream_calls) == 1
    ok3, msg3 = _exec(controller, run, inner_args={**base, 'limit': 20, 'offset': 50})
    assert not ok3 and '相同参数核心条件' in msg3 and len(upstream_calls) == 1
    assert state['usage_inserts'] == 1

    # 修正核心参数（完整自然月）允许继续触达上游
    async def fake_read_ok(query, directory, introduce):
        upstream_calls.append(dict(query.arguments))
        return _ok_payload(200.0)

    monkeypatch.setattr(mcp_business, 'read', fake_read_ok)
    ok4, _ = _exec(controller, run, inner_args={**base, 'date_to': '2026-12-31'})
    assert ok4 and len(upstream_calls) == 2


def test_q02_transient_failure_not_core_blocked(env, monkeypatch):
    controller, state = env
    upstream_calls = []

    async def fake_read(query, directory, introduce):
        upstream_calls.append(1)
        raise mcp_business.McpReadError('上游服务暂不可用（HTTP 503），本次读取未完成。', code='HTTP_503')

    monkeypatch.setattr(mcp_business, 'read', fake_read)
    run = _run()
    base = {'date_from': '2026-11-01', 'date_to': '2026-11-30', 'limit': 200}
    ok1, _ = _exec(controller, run, inner_args=base)
    assert not ok1 and 'core_param_failures' not in run
    # 瞬时错误不进入核心参数确定性失败表，不被 Q02 本地规则拦截（跨 run 精确 eff_key 规则原有逻辑保持）
    ok2, msg2 = _exec(controller, run, inner_args={**base, 'limit': 100})
    assert len(upstream_calls) == 2


# ---------------- Q03 ----------------

def test_q03_upstream_permission_denial_stops_tool_switching_in_run(env, monkeypatch):
    controller, state = env
    upstream_calls = []

    async def fake_read(query, directory, introduce):
        upstream_calls.append((query.scope, query.resource))
        if query.scope == 'crm':
            raise mcp_business.McpReadError('上游服务拒绝了此项查询的访问权限。', code='PERMISSION_DENIED')
        return _ok_payload(555.0)

    monkeypatch.setattr(mcp_business, 'read', fake_read)
    run = _run()
    ok1, msg1 = _exec(controller, run, 'ask_metric', {'metric_id': 'sales_net'})
    assert not ok1 and '禁止' in msg1 and '绕过' in msg1 and len(upstream_calls) == 1

    for res, inner in [('query_view', {'view_name': 'v_person_performance'}),
                       ('list_views', {}), ('tools', {}), ('query_performance', {})]:
        ok, msg = _exec(controller, run, res, inner)
        assert not ok and '权限拒绝终止' in msg and '绕过' in msg
    # 被拒后来源未再发起任何上游调用，也未新增 usage
    assert len(upstream_calls) == 1
    assert state['usage_inserts'] == 1

    # 未授权的仅是被拒 scope，其他已授权来源可正常查询
    ok_mes, msg_mes = _exec(controller, run, 'query_view', {'view_name': 'v1'}, scope='mes')
    assert ok_mes, msg_mes
    assert len(upstream_calls) == 2

    # 新一轮 run（例如授权已恢复）可以重新到达上游
    async def fake_read_ok(query, directory, introduce):
        upstream_calls.append((query.scope, query.resource))
        return _ok_payload(999.0)

    monkeypatch.setattr(mcp_business, 'read', fake_read_ok)
    ok_new, _ = _exec(controller, _run(), 'ask_metric', {'metric_id': 'sales_net'})
    assert ok_new and len(upstream_calls) == 3


def test_q03_local_access_denied_and_http401_blocked(env, monkeypatch):
    controller, state = env
    upstream_calls = []

    def deny_access(db, uid, scope):
        raise WorkspaceAccessError('denied')

    monkeypatch.setattr(bt.business_sources, 'access', deny_access)
    monkeypatch.setattr(mcp_business, 'read', lambda *a, **k: upstream_calls.append(1))
    run = _run()
    ok1, msg1 = _exec(controller, run, 'ask_metric', {'metric_id': 'sales_net'})
    assert not ok1 and '禁止' in msg1
    ok2, msg2 = _exec(controller, run, 'list_views', {})
    assert not ok2 and '权限拒绝终止' in msg2 and not upstream_calls

    # HTTP 401（身份认证失败）同样触发本轮权限终止
    monkeypatch.setattr(bt.business_sources, 'access', lambda db, uid, scope: {'s': scope})

    async def raise401(query, directory, introduce):
        upstream_calls.append(1)
        raise mcp_business.McpReadError('上游服务的身份认证未通过（HTTP 401），本次读取未完成。', code='HTTP_401')

    monkeypatch.setattr(mcp_business, 'read', raise401)
    run2 = _run()
    ok3, _ = _exec(controller, run2, 'ask_metric', {})
    assert not ok3
    ok4, msg4 = _exec(controller, run2, 'query_view', {'view_name': 'v1'})
    assert not ok4 and '权限拒绝终止' in msg4 and len(upstream_calls) == 1


def test_q03_post_query_permission_change_also_terminates(env, monkeypatch):
    controller, state = env
    upstream_calls = []

    async def fake_read(query, directory, introduce):
        upstream_calls.append(1)
        return _ok_payload(10.0)

    monkeypatch.setattr(mcp_business, 'read', fake_read)
    monkeypatch.setattr(bt.business_sources, 'allowed', lambda db, uid, items: False)
    run = _run()
    ok1, msg1 = _exec(controller, run, 'query_view', {'view_name': 'v_a'})
    assert not ok1 and '禁止' in msg1
    ok2, msg2 = _exec(controller, run, 'list_views', {})
    assert not ok2 and '权限拒绝终止' in msg2 and len(upstream_calls) == 1


# ---------------- Q04 ----------------

def _make_reader():
    schema = {
        'type': 'object',
        'properties': {
            'metric_id': {'type': 'string', 'enum': ['sales_net', 'product_sales']},
            'period_from': {'type': 'string'},
            'period_to': {'type': 'string'},
            'filters': {'type': 'string'},
            'view_name': {'type': 'string'},
        },
        'required': ['metric_id', 'period_from', 'period_to'],
        'additionalProperties': False,
    }
    tool = SimpleNamespace(name='crm_ask_metric', input_schema=schema)
    return mcp_business.Reader(session=None, tools={'crm_ask_metric': tool})


def test_q04_unknown_param_alias_and_typo_feedback():
    reader = _make_reader()
    with pytest.raises(mcp_business.McpReadError) as ei:
        asyncio.run(reader.call('crm_ask_metric', {'start_date': '2026-01-01'}))
    msg = str(ei.value)
    assert ei.value.code == 'INVALID_PARAMETER'
    assert 'start_date' in msg and 'date_from' not in '' and 'period_from' in msg and '可用参数' in msg

    with pytest.raises(mcp_business.McpReadError) as ei2:
        asyncio.run(reader.call('crm_ask_metric', {'view': 'v_person_performance'}))
    assert 'view' in str(ei2.value) and 'view_name' in str(ei2.value)


def test_q04_type_enum_and_required_errors_have_field_reason_fix():
    reader = _make_reader()
    # filters 传 dict 而非 string（真实 L02-R4-Q3 故障形态）
    with pytest.raises(mcp_business.McpReadError) as ei:
        asyncio.run(reader.call('crm_ask_metric', {
            'metric_id': 'sales_net', 'period_from': '2026-01-01', 'period_to': '2026-01-31',
            'filters': {'a': 'SELECT pg_sleep(10)'}}))
    msg = str(ei.value)
    assert 'filters' in msg and '类型不符' in msg and '序列化' in msg
    assert 'pg_sleep' not in msg and 'SELECT' not in msg

    # 缺必填字段
    with pytest.raises(mcp_business.McpReadError) as ei2:
        asyncio.run(reader.call('crm_ask_metric', {'period_from': '2026-01-01'}))
    m2 = str(ei2.value)
    assert 'period_to' in m2 and 'metric_id' in m2 and '缺少必填字段' in m2

    # enum 非法值
    with pytest.raises(mcp_business.McpReadError) as ei3:
        asyncio.run(reader.call('crm_ask_metric', {
            'metric_id': 'bad_metric', 'period_from': '2026-01-01', 'period_to': '2026-01-31'}))
    m3 = str(ei3.value)
    assert 'metric_id' in m3 and '允许值' in m3 and 'sales_net' in m3 and len(m3) < 1500


def test_q04_validate_read_specific_errors():
    with pytest.raises(mcp_business.McpReadError) as e1:
        mcp_business.McpQuery(scope='crm', resource='tools', arguments={'x': 1}).validate_read()
    assert e1.value.code == 'INVALID_PARAMETER' and '空对象 {}' in str(e1.value)

    with pytest.raises(mcp_business.McpReadError) as e2:
        mcp_business.McpQuery(scope='crm', resource='ask_metric',
                              arguments={'k': 'x' * 4200}).validate_read()
    assert '4096' in str(e2.value) and '超过' in str(e2.value)


# ---------------- Q05 ----------------

def test_q05_partial_and_unknown_results_never_cached_or_reused(env, monkeypatch):
    controller, state = env
    calls = []

    async def fake_partial(query, directory, introduce):
        calls.append(1)
        return _ok_payload(100.0, cov_status='partial', extra_cov={'has_more': True})

    monkeypatch.setattr(mcp_business, 'read', fake_partial)
    run = _run()
    args = {'metric_id': 'sales_net', 'date_from': '2026-01-01', 'date_to': '2026-12-31'}
    ok1, body1 = _exec(controller, run, inner_args=args)
    p1 = json.loads(body1)
    assert ok1 and p1['result_cache_skipped'] is True and '复用缓存' in p1['result_cache_note']

    ok2, body2 = _exec(controller, run, inner_args=args)
    assert ok2 and len(calls) == 2 and 'result_reused' not in json.loads(body2)
    assert controller._wb_result_cache == {}

    # unknown 覆盖状态也不缓存
    async def fake_unknown(query, directory, introduce):
        calls.append(1)
        return _ok_payload(100.0, cov_status='unknown')

    monkeypatch.setattr(mcp_business, 'read', fake_unknown)
    _exec(controller, run, inner_args={**args, 'date_from': '2025-01-01'})
    _exec(controller, run, inner_args={**args, 'date_from': '2025-01-01'})
    assert len(calls) == 4 and controller._wb_result_cache == {}


def test_q05_complete_cached_and_poisoned_legacy_cache_evicted(env, monkeypatch):
    controller, state = env
    calls = []

    async def fake_complete(query, directory, introduce):
        calls.append(1)
        return _ok_payload(777.0, cov_status='complete')

    monkeypatch.setattr(mcp_business, 'read', fake_complete)
    run = _run()
    args = {'metric_id': 'sales_net', 'date_from': '2026-01-01', 'date_to': '2026-12-31'}
    ok1, b1 = _exec(controller, run, inner_args=args)
    ok2, b2 = _exec(controller, run, inner_args=args)
    assert ok1 and ok2 and len(calls) == 1
    assert json.loads(b2)['result_reused'] is True

    # 预置一条不完整的毒缓存（partial + stopped），验证读缓存时复核淘汰并回源
    existing_key = next(iter(controller._wb_result_cache.keys()))
    poison = _ok_payload(1.0, cov_status='partial', extra_cov={'stopped': '已取 100 条，达到保护上限'})[0]
    controller._wb_result_cache[existing_key] = {
        'encoded': poison, 'version': 'poison', 'ts': time.monotonic(), 'ttl': 3600}

    ok3, b3 = _exec(controller, run, inner_args=args)
    assert ok3 and len(calls) == 2
    parsed3 = json.loads(b3)
    assert 'result_reused' not in parsed3
    assert 'stopped' not in b3
    assert parsed3['untrusted_business_data']['data']['amount'] == 777.0


def test_q05_missing_coverage_never_cached():
    ok, why = bt._cache_entry_complete(json.dumps({'untrusted_business_data': {'data': {'x': 1}}}))
    assert not ok and 'coverage' in why
    ok2, _ = bt._cache_entry_complete(json.dumps({'untrusted_business_data': {
        'coverage': {'status': 'complete', 'truncated': True}, 'data': {}}}))
    assert not ok2
    ok3, _ = bt._cache_entry_complete(json.dumps({'untrusted_business_data': {
        'coverage': {'status': 'complete'}, 'data': {'next_cursor': 'abc'}}}))
    assert not ok3


# ---------------- Q07 workbench companion ----------------

def test_q07_read_topic_bypasses_ttl_cache_and_reaches_versioned_server(env, monkeypatch):
    controller, state = env
    calls = []

    async def fake_read_topic(query, directory, introduce):
        calls.append(dict(query.arguments))
        if query.arguments.get('known_version') == 'v123':
            return json.dumps({'topic': '产品分析', 'version': 'v123', 'unchanged': True, 'content': ''}), 'v1'
        return json.dumps({'topic': '产品分析', 'version': 'v123', 'unchanged': False, 'content': '正文'}), 'v1'

    monkeypatch.setattr(mcp_business, 'read', fake_read_topic)
    run = _run()
    ok1, _ = _exec(controller, run, 'read_topic', {'topic': '产品分析'})
    assert ok1 and controller._wb_result_cache == {}
    # 第二次调用不被工作台不透明 TTL 缓存拦截，直达支持版本判断的上游
    ok2, _ = _exec(controller, run, 'read_topic', {'topic': '产品分析'})
    assert ok2 and len(calls) == 2 and controller._wb_result_cache == {}

def test_cache_concurrent_eviction_and_isolation():
    from concurrent.futures import ThreadPoolExecutor
    from types import SimpleNamespace
    controller = SimpleNamespace()
    key = ('a', 'conversation')
    bt._cache_store(controller, key, 'old', '1', 30)
    stale = bt._cache_lookup(controller, key)
    bt._cache_store(controller, key, 'new', '2', 30)
    bt._evict_if_current(controller, key, stale)
    assert bt._cache_lookup(controller, key)['encoded'] == 'new'
    def worker(owner):
        for i in range(120):
            k = (owner, i % 20)
            bt._cache_store(controller, k, owner, 'v', 60)
            item = bt._cache_lookup(controller, k)
            if item:
                assert item['encoded'] == owner
                if i % 3 == 0:
                    bt._evict_if_current(controller, k, item)
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(worker, range(16)))


def test_cache_contradictory_coverage():
    for data in [{'data':[1], 'total_count':2}, {'coverage':{'status':'partial'}}, {'error':{'code':'DENIED'}}]:
        assert not bt._cache_entry_complete(json.dumps({'coverage':{'status':'complete'},'data':data}))[0]


def test_cache_owner_and_conversation_boundary(env, monkeypatch):
    controller, state = env
    calls = []
    async def upstream(query, directory, introduce):
        calls.append(1)
        return _ok_payload(777.0, cov_status='complete')
    monkeypatch.setattr(mcp_business, 'read', upstream)
    for key, value in [('owner_id','a'),('owner_id','b'),('conversation_id','c'),('conversation_id','d')]:
        run = _run()
        run[key] = value
        assert _exec(controller, run, inner_args={'metric_id':'sales_net'})[0]
    assert len(calls) == 4
