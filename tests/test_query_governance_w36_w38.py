"""W36 error-code passthrough, W37 duplicate-failure guard and W38 snapshot reuse."""
import asyncio
import json
import time
from types import SimpleNamespace
from uuid import uuid4

from api import answer_evidence, business_sources, business_tools, mcp_business, query_governance as qg
from api.codex_runtime import CodexRuntime
from api.database import WorkspaceAccessError
from api.identity import IdentityStore
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401  (pytest fixtures)
from tests.test_business_tools import login, make_run  # noqa: F401
from tests.test_business_tools import business as business  # noqa: F401

CRANT_LEVELS = {'plugins': 2, 'mcp': 2, 'tasks': 2, 'library': 2, 'crm': 2}
SEVEN_BUSINESS_CODES = (
    ('INVALID_PARAMETER', 'compare 自定义基期须使用 compare_granularity 参数'),
    ('COMPARE_GRANULARITY_REQUIRED', '跨期比较必须显式指定 compare_granularity'),
    ('PERIOD_NOT_ALIGNED', '比较基期与本期天数不一致且未指定对齐方式'),
    ('CUSTOMER_AMBIGUOUS', '客户名称匹配到多个主体，请提供客户编码'),
    ('DEPARTMENT_NOT_FOUND', '未找到指定部门，请核对部门全称'),
    ('METRIC_PERIOD_NOT_SUPPORTED', '该指标仅支持完整自然年查询'),
    ('PERIOD_REVERSED', '起始日期不能晚于截止日期'),
)


def _mcp_reply(payload):
    return SimpleNamespace(structured_content=payload, content=[], is_error=False)


def _mcp_setup(business, monkeypatch):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    IdentityStore(settings.database_url).update_user(user['id'], scope_levels=CRANT_LEVELS)
    login(client)
    monkeypatch.setattr(business_tools.mcp_business, 'enabled', lambda _: True)
    return settings, CodexRuntime(settings), user


def _call(controller, run, resource='query_view', arguments=None):
    args = {'scope': 'crm', 'resource': resource}
    if arguments is not None:
        args['arguments'] = arguments
    return business_tools.execute(
        controller, run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
        args, time.monotonic() + 30)


def test_w36_seven_business_codes_pass_through_with_code_attribute():
    for code, msg in SEVEN_BUSINESS_CODES:
        inner = json.dumps({'data': [], 'error': {'code': code, 'message': msg}}, ensure_ascii=False)
        # 场景一：structuredContent 外层 result 信封内嵌 JSON 字符串
        reply = _mcp_reply({'result': inner})
        try:
            mcp_business._decode(reply)
            raise AssertionError('expected McpReadError')
        except mcp_business.McpReadError as error:
            assert getattr(error, 'code', None) == code
            assert str(error) == f'{code}：{msg}'
        # 场景二：is_error=True 文本 content 直出错误 JSON
        reply_err = SimpleNamespace(
            structured_content=None,
            content=[SimpleNamespace(type='text', text=json.dumps({'error': {'code': code, 'message': msg}}, ensure_ascii=False))],
            is_error=True)
        try:
            mcp_business._decode(reply_err)
            raise AssertionError('expected McpReadError')
        except mcp_business.McpReadError as error:
            assert error.code == code and code in str(error)


def test_w36_error_code_prefix_compatible_and_business_retry_rule_present():
    # 兼容历史只传字符串的 McpReadError 构造（无 code 关键字）
    legacy = mcp_business.McpReadError('PERIOD_NOT_MONTH：请使用自然月')
    assert legacy.code is None and business_tools._error_code_of(legacy) == 'PERIOD_NOT_MONTH'
    import api.codex_runtime as cr
    assert qg.RETRY_AND_REUSE_RULE in cr.BUSINESS_INSTRUCTIONS


def test_w36_execute_passes_business_code_to_model_without_swallowing(business, monkeypatch):
    _, controller, _ = _mcp_setup(business, monkeypatch)
    _, client, _, user = business
    run = make_run(business[0], client, user['id'])
    calls = []

    async def failing(query, directory, introduce):
        calls.append(query.arguments)
        raise mcp_business.McpReadError('INVALID_PARAMETER：必须显式传 include_subdepartments=yes 或 no', code='INVALID_PARAMETER')

    monkeypatch.setattr(mcp_business, 'read', failing)
    args = {'view': 'v_person_performance', 'department': '华东一部'}
    ok, message = _call(controller, run, arguments=args)
    assert not ok and 'INVALID_PARAMETER' in message and 'include_subdepartments' in message
    assert len(calls) == 1


def test_w37_deterministic_failure_blocks_identical_retry_across_runs(business, monkeypatch):
    settings, controller, user = _mcp_setup(business, monkeypatch)
    run = make_run(settings, business[1], user['id'])
    calls = []

    async def failing(query, directory, introduce):
        calls.append(dict(query.arguments))
        raise mcp_business.McpReadError('PERIOD_NOT_ALIGNED：比较期间未对齐', code='PERIOD_NOT_ALIGNED')

    monkeypatch.setattr(mcp_business, 'read', failing)
    args = {'view': 'v_person_performance', 'date_from': '2026-11-01', 'date_to': '2026-11-30', 'compare': 'month'}
    ok1, msg1 = _call(controller, run, arguments=args)
    assert not ok1 and 'PERIOD_NOT_ALIGNED' in msg1 and len(calls) == 1
    # 同一轮模型再次原样调用：直接本地拦截，不打上游、不写 ai_request_usage
    ok2, msg2 = _call(controller, run, arguments=args)
    assert not ok2 and '禁止无意义重复查询' in msg2 and len(calls) == 1
    with transaction(settings.database_url) as db:
        usage_count = db.execute("SELECT count(*) FROM ai_request_usage WHERE run_id=%s", (run['id'],)).fetchone()[0]
        assert usage_count == 1
    # 同会话新轮次（内存无 external_failure_records）仍从 task_runs.native_sources 读到失败指纹并拦截
    run2 = dict(run)
    run2.pop('external_failure_records', None)
    ok3, msg3 = _call(controller, run2, arguments=dict(reversed(list(args.items()))))
    assert not ok3 and '禁止无意义重复查询' in msg3 and len(calls) == 1
    # 参数修正后允许重新查询
    fixed = dict(args, date_to='2026-12-01')
    _call(controller, run2, arguments=fixed)
    assert len(calls) == 2 and calls[-1]['date_to'] == '2026-12-01'


def test_w37_transient_failure_allows_bounded_retry_then_circuit_breaker(business, monkeypatch):
    settings, controller, user = _mcp_setup(business, monkeypatch)
    run = make_run(settings, business[1], user['id'])
    calls = []

    async def timeout(query, directory, introduce):
        calls.append(query.resource)
        raise mcp_business.McpReadError('上游连接超时，请稍后重试', code='UPSTREAM_TIMEOUT')

    monkeypatch.setattr(mcp_business, 'read', timeout)
    args = {'view': 'v_person_performance', 'date_from': '2026-11-01', 'date_to': '2026-11-30'}
    for attempt in range(3):
        ok, _ = _call(controller, run, arguments=args)
        assert not ok and len(calls) == attempt + 1
    ok4, msg4 = _call(controller, run, arguments=args)
    assert not ok4 and '达到上限' in msg4 and len(calls) == 3
    # 熔断只针对完全相同的参数指纹，不波及其他查询
    _call(controller, run, arguments=dict(args, date_to='2026-12-05'))
    assert len(calls) == 4


def test_w37_permission_failures_never_poison_retry_after_grant_restored(business, monkeypatch):
    settings, controller, user = _mcp_setup(business, monkeypatch)
    run = make_run(settings, business[1], user['id'])
    state = {'denied': True, 'calls': 0}

    async def guarded(query, directory, introduce):
        state['calls'] += 1
        if state['denied']:
            raise mcp_business.McpReadError('上游服务拒绝了此项查询的访问权限。', code='PERMISSION_DENIED')
        return json.dumps({'untrusted_business_data': {'data': {'ok': 1}, 'source': 'mcp://crm/query_view',
                                                    'data_version': 'v1', 'queried_at': '2026-12-29T01:00:00'}}), 'v1'

    monkeypatch.setattr(mcp_business, 'read', guarded)
    args = {'view': 'v_person_performance'}
    assert not _call(controller, run, arguments=args)[0]
    assert not _call(controller, run, arguments=args)[0]
    # 权限拒绝不被 W37 跨 run 失败表污染；但 Q03 要求本轮内拒绝后来源终止查询，授权恢复后的立即可重试在新一轮 run 验证
    state['denied'] = False
    calls_before = state['calls']
    ok_same_run, msg_same_run = _call(controller, run, arguments=args)
    assert not ok_same_run and '权限拒绝终止' in msg_same_run and state['calls'] == calls_before
    run_after = make_run(settings, business[1], user['id'])
    ok, _ = _call(controller, run_after, arguments=args)
    assert ok and state['calls'] == calls_before + 1


def test_w37_workspace_access_error_not_recorded_and_blocks_unchanged(business, monkeypatch):
    settings, controller, user = _mcp_setup(business, monkeypatch)
    run = make_run(settings, business[1], user['id'])

    async def revoke(query, directory, introduce):
        IdentityStore(settings.database_url).update_user(
            user['id'], scope_levels={k: v for k, v in CRANT_LEVELS.items() if k != 'crm'})
        raise WorkspaceAccessError('业务权限已变化')

    monkeypatch.setattr(mcp_business, 'read', revoke)
    args = {'view': 'v_person_performance'}
    ok, message = _call(controller, run, arguments=args)
    assert not ok and ('权限' in message or '访问' in message)
    with transaction(settings.database_url) as db:
        row = db.execute('SELECT native_sources FROM task_runs WHERE id=%s', (run['id'],)).fetchone()[0]
        assert 'business_query_failures' not in (row or {})


def test_w38_identical_query_reuses_snapshot_and_scope_change_requeries(business, monkeypatch):
    settings, controller, user = _mcp_setup(business, monkeypatch)
    run = make_run(settings, business[1], user['id'])
    calls = []

    def make_body(arguments):
        return json.dumps({'untrusted_business_data': {
            'data': {'amount': 100 if arguments.get('date_from') == '2026-11-01' else 200,
                     'assessment_permission': {'compare_allowed': True}},
            'source': 'mcp://crm/query_view', 'data_version': 'ver-123',
            'queried_at': '2026-12-29T01:05:00', 'snapshot_id': 'snap-1',
            'coverage': {'status': 'complete'},
        }}, ensure_ascii=False)

    async def fake_read(query, directory, introduce):
        calls.append(json.loads(json.dumps(query.arguments, sort_keys=True)))
        return make_body(query.arguments), 'ver-123'

    monkeypatch.setattr(mcp_business, 'read', fake_read)
    base_args = {'view': 'v_person_performance', 'date_from': '2026-11-01', 'date_to': '2026-11-30'}
    ok1, body1 = _call(controller, run, arguments=base_args)
    assert ok1 and len(calls) == 1 and 'result_reused' not in json.loads(body1)
    ok2, body2 = _call(controller, run, arguments=dict(reversed(list(base_args.items()))))
    parsed2 = json.loads(body2)
    assert ok2 and len(calls) == 1 and parsed2['result_reused'] is True
    assert parsed2['untrusted_business_data'] == json.loads(body1)['untrusted_business_data']
    assert '复用' in parsed2['query_reused_note']
    # 范围变化必须重新查询上游
    changed_args = dict(base_args, date_from='2026-10-01')
    ok3, body3 = _call(controller, run, arguments=changed_args)
    assert ok3 and len(calls) == 2 and json.loads(body3)['untrusted_business_data']['data']['amount'] == 200
    # 证据落库与 evidence receipts 解析保持完整（复用不跳过来源落库）
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT count(*) FROM ai_business_queries WHERE run_id=%s', (run['id'],)).fetchone()[0] == 3
        assert business_sources.has_sources(db, run['id'])
    progress = [
        {'kind': 'tool', 'text': '已查询业务数据', 'id': f'call-{i}',
         'detail': json.dumps({'scope': 'crm', 'resource': 'query_view', 'arguments': base_args}) + '\n' + body}
        for i, body in enumerate((body1, body2, body3))
    ]
    receipts, incomplete = answer_evidence.business_evidence({'progress': progress})
    assert not incomplete and len(receipts) == 3
    assert receipts[0]['data_version'] == 'ver-123'
