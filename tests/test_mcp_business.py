"""Coverage and scope contracts for the read-only CRM/MES adapter."""
import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
import httpx2

from api import mcp_business as mcp


def page(rows, **meta):
    return {'data': rows, 'row_count': len(rows), 'truncated': False, 'error': None, **meta}


def bind(monkeypatch, scope, schemas, handle, instructions=None):
    calls = []

    class Session:
        async def initialize(self):
            return SimpleNamespace(instructions=instructions)

        async def call_tool(self, name, args):
            resource = name.removeprefix(scope + '_')
            calls.append((resource, args.copy()))
            payload = handle(resource, args)
            return SimpleNamespace(is_error=False, structured_content={'result': json.dumps(payload)}, content=[])

    @asynccontextmanager
    async def connection(_):
        yield Session()

    async def tools(_):
        for name, fields in schemas.items():
            yield SimpleNamespace(name=f'{scope}_{name}', description='fixture', input_schema={
                'type': 'object', 'properties': {field: {} for field in fields}})

    monkeypatch.setattr(mcp.mcp_connections, 'service_session', connection)
    monkeypatch.setattr(mcp.mcp_connections, 'configured_servers', lambda: {'honghao-' + scope: {'configured': True}})
    monkeypatch.setattr(mcp.mcp_connections, 'list_tools', tools)
    return calls


def read(scope, resource, **args):
    result, version = asyncio.run(mcp.read(mcp.McpQuery(scope=scope, resource=resource, arguments=args)))
    body = json.loads(result)['untrusted_business_data']
    assert version == body['data_version']
    return body


PERIOD = {'date_from': '2026-10-31', 'date_to': '2026-11-01'}
CRM = {'get_account_profile': ('customer', 'limit'), 'list_scenes': (),
       'ask_scene': ('customer', 'scene', 'date_from', 'date_to', 'limit')}
MES = {'get_machine_output': ('summary', 'limit', 'date_from', 'date_to'),
       'get_mo_time_chain': ('mo_no', 'limit'), 'get_item_catalog': ('item_kw', 'limit')}


def test_employee_resource_discovery_and_upstream_cursor(monkeypatch):
    calls = bind(monkeypatch, 'crm', {**CRM, 'query_table': (), 'query_view': ('view_name', 'limit')},
                 lambda *_: page([{'qty': 0.25}], truncated=True, next_cursor='next-page', total_count=30))
    names = {r['name'] for r in read('crm', 'tools')['data']}
    assert {'sample_counts', 'ask_scene', 'query_view'} <= names
    assert 'query_table' not in names
    result = read('crm', 'query_view', view_name='published')
    assert '截断不能证明员工缺少权限' in result['coverage_note']
    assert result['coverage'] == {'status': 'partial', 'row_count': 1, 'truncated': True,
                                  'next_cursor': 'next-page', 'total_count': 30}
    assert result['data']['data'][0]['qty'] == 0.25
    assert calls == [('query_view', {'view_name': 'published', 'limit': mcp.READ_LIMIT})]
    assert '续取' in result['coverage_note']
    with pytest.raises(mcp.McpReadError, match='当前连接没有提供此项只读工具'):
        read('crm', 'list_views')
    assert len(calls) == 1
    wrapped = SimpleNamespace(structured_content={'nextCursor': 'more', 'result': json.dumps(page([]))}, is_error=False)
    assert mcp._coverage(mcp._decode(wrapped))['nextCursor'] == 'more'
    wrapped.structured_content['truncated'] = True
    with pytest.raises(mcp.McpReadError, match='覆盖信息不一致'):
        mcp._decode(wrapped)
    with pytest.raises(mcp.McpReadError):
        read('crm', 'query_table')


def test_upstream_response_codes_and_timeouts_keep_private_transport_details_out_of_errors(monkeypatch):
    request = httpx2.Request('POST', 'https://private.invalid/upstream')
    endpoint = {'type':'http', 'url':str(request.url), 'headers':{'Authorization':'private token'}}
    monkeypatch.setattr(mcp.mcp_connections, 'configured_servers', lambda: {'honghao-crm':endpoint})
    # Exercise the real SDK conversion of a non-JSON-RPC 503 into a generic protocol error.
    client = httpx2.AsyncClient
    transport = httpx2.MockTransport(lambda _: httpx2.Response(503, text='private body'))
    with monkeypatch.context() as patch:
        patch.setattr(httpx2, 'AsyncClient', lambda **kwargs: client(transport=transport, **kwargs))
        with pytest.raises(mcp.McpReadError) as exc:
            read('crm', 'tools')
        assert str(exc.value) == '上游服务暂不可用（HTTP 503），本次读取未完成。'
    failures = [
        (httpx2.HTTPStatusError('private token', request=request, response=httpx2.Response(502)), '暂不可用（HTTP 502）'),
        (mcp.mcp_connections.UpstreamHTTPError(401), '身份认证未通过（HTTP 401）'),
        (mcp.mcp_connections.UpstreamHTTPError(403), '访问权限（HTTP 403）'),
        (ExceptionGroup('private', [httpx2.ReadTimeout('private body')]), '查询超时'),
        (OSError('private details'), '连接或响应异常'),
    ]
    for failure, expected in failures:
        @asynccontextmanager
        async def unavailable(config):
            raise failure
            yield
        monkeypatch.setattr(mcp.mcp_connections, 'service_session', unavailable)
        with pytest.raises(mcp.McpReadError) as exc:
            read('crm', 'tools')
        message = str(exc.value)
        assert expected in message and 'private' not in message
        if '超时' not in expected:
            assert '超时' not in message


def test_mixed_http_responses_preserve_only_each_failed_posts_own_status():
    async def mixed():
        responses = [('POST',503),('POST',200),('GET',503),('POST',401),('DELETE',503),('POST',200)]
        return await asyncio.gather(*(mcp.mcp_connections._check_post_response(
            httpx2.Response(code, request=httpx2.Request(method,'https://private.invalid/mcp')))
            for method,code in responses), return_exceptions=True)
    outcomes = asyncio.run(mixed())
    assert [error.status_code if error else None for error in outcomes] == [503,None,None,401,None,None]


def test_sample_counts_resolve_customer_split_inclusive_dates_and_deduplicate_headers(monkeypatch):
    def handle(resource, args):
        if resource == 'get_account_profile':
            return page([{'account_id': 'id', 'account_name': '客户甲', 'short_name': '甲', 'crm_no': 'C1'}])
        if resource == 'list_scenes':
            return page([{'场景': s, '支持日期过滤': True} for s in ('客户需求', '寄样跟进')])
        assert args['customer'] == 'C1'
        if args['scene'] == '寄样跟进':
            return page([{'客户·客户名称': '客户甲', '寄样单·寄样单编号': 'S1'}] * 2)
        if args['date_from'] != args['date_to']:
            return page([], truncated=True)
        return page([{'客户·客户名称': '客户甲', '来样单·来样单编号': args['date_from']}])

    calls = bind(monkeypatch, 'crm', CRM, handle)
    d = read('crm', 'sample_counts', customer='甲', **PERIOD)['data']
    assert d['status'] == 'complete'
    assert d['incoming']['count'] == 2 and d['outgoing']['count'] == 1 and d['outgoing']['rows'] == 2
    assert [a['date_from'] for n, a in calls if n == 'ask_scene' and a['date_from'] == a['date_to']] == list(PERIOD.values())


@pytest.mark.parametrize('profiles,status', [
    ([], 'customer_not_found'),
    ([{'account_name': '客户甲东'}, {'account_name': '客户甲西'}], 'ambiguous_customer'),
])
def test_unresolved_customer_and_no_records_are_distinct(monkeypatch, profiles, status):
    calls = bind(monkeypatch, 'crm', CRM, lambda *_: page(profiles))
    d = read('crm', 'sample_counts', customer='客户甲', **PERIOD)['data']
    assert d['status'] == status and 'incoming' not in d and len(calls) == 1


def allowed_machine_page(rows, **kwargs):
    return page(rows, machine_output_warning={'allowed_for_ranking': True}, **kwargs)


def test_missing_unit_truncation_and_upstream_failure_do_not_return_ranking(monkeypatch):
    def output(resource, args):
        if resource == 'get_machine_output':
            return allowed_machine_page([{'machine_no': 'M1', 'mo_no': 'O1', 'completed_qty': '1.20'}])
        if resource == 'get_mo_time_chain':
            return page([{'mo_no': 'O1', 'item_no': 'I1'}])
        return page([{'item_no': 'I1', 'unit': ''}])

    bind(monkeypatch, 'mes', MES, output)
    result = read('mes', 'machine_output_ranking', **PERIOD)
    assert result['coverage']['status'] == 'partial' and 'rankings' not in result['data']
    for problem in (page([], truncated=True), {'data': []}, {'data': [], 'row_count': 1, 'truncated': False}):
        bind(monkeypatch, 'mes', MES, lambda *_: {**problem, 'machine_output_warning': {'allowed_for_ranking': True}})
        result = read('mes', 'machine_output_ranking', **PERIOD)
        assert result['data']['status'] == 'partial' and 'rankings' not in result['data']
    bind(monkeypatch, 'mes', MES, lambda *_: allowed_machine_page([]))
    assert read('mes', 'machine_output_ranking', **PERIOD)['data']['status'] == 'empty'
    for err, reason in (({'code': 403}, '权限'), ('internal private detail', '查询失败')):
        bind(monkeypatch, 'mes', MES, lambda *_: {'error': err})
        with pytest.raises(mcp.McpReadError, match=reason) as exc:
            read('mes', 'machine_output_ranking', **PERIOD)
        assert 'private' not in str(exc.value)


@pytest.mark.parametrize('blocked_summary', [True, False])
def test_device_ranking_honors_upstream_warning(monkeypatch, blocked_summary):
    warning = {'allowed_for_ranking': False, 'message': '仅限过账记录'}

    def handle(resource, args):
        assert resource == 'get_machine_output'
        if args['summary'] == blocked_summary:
            return page([], machine_output_warning=warning)
        return allowed_machine_page([{'machine_no': 'M1', 'completed_qty': 1}])

    calls = bind(monkeypatch, 'mes', MES, handle)
    result = read('mes', 'machine_output_ranking', **PERIOD)['data']
    assert result['status'] == 'partial' and 'rankings' not in result
    assert '禁止' in result['reason']
    assert result['upstream_coverage']['machine_output_warning'] == warning
    assert len(calls) == (1 if blocked_summary else 2)


def test_device_ranking_requires_explicit_permission(monkeypatch):
    for warning in (None, {}, "true", {"allowed_for_ranking": 1}, {"allowed_for_ranking": "true"}):
        meta = {} if warning is None else {"machine_output_warning": warning}
        calls = bind(monkeypatch, "mes", MES, lambda *_: page([], **meta))
        data = read("mes", "machine_output_ranking", **PERIOD)["data"]
        assert data["status"] == "partial" and "rankings" not in data
        assert len(calls) == 1


def test_non_machine_resource_warning_does_not_block_ranking(monkeypatch):
    # 非机台资源即使回执里带同名字段（含 allowed_for_ranking=False），也不属于设备过账口径警示，不拦截机台排名。
    noise = {'allowed_for_ranking': False, 'message': '非机台资源携带的同名字段不应触发拦截'}

    def handle(resource, args):
        if resource == 'get_machine_output':
            return allowed_machine_page([{'machine_no': 'M1', 'completed_qty': '5'}] if args['summary'] else [
                {'machine_no': 'M1', 'mo_no': 'W1', 'completed_qty': '5'}])
        if resource == 'get_mo_time_chain':
            return page([{'mo_no': args['mo_no'], 'item_no': 'I1'}], machine_output_warning=noise)
        return page([{'item_no': 'I1', 'unit': 'kg'}], machine_output_warning=noise)

    bind(monkeypatch, 'mes', MES, handle)
    d = read('mes', 'machine_output_ranking', **PERIOD)['data']
    assert d['status'] == 'complete' and d['rankings'][0]['devices'][0]['machine_no'] == 'M1'
    assert 'machine_output_warning' not in d.get('upstream_coverage', {})


def test_device_ranking_preserves_units_ties_and_checks_upstream_aggregates(monkeypatch):
    rows = [
        {'machine_no': 'A', 'mo_no': 'W1', 'completed_qty': '2.1'},
        {'machine_no': 'A', 'mo_no': 'W2', 'completed_qty': '7.0'},
        {'machine_no': 'B', 'mo_no': 'W3', 'completed_qty': '2.1'},
    ]
    summary = [{'machine_no': 'A', 'completed_qty': '9.1'}, {'machine_no': 'B', 'completed_qty': '2.1'}]
    units = {'W1': 'kg ', 'W2': '件', 'W3': 'kg'}

    def output(resource, args):
        if resource == 'get_machine_output':
            return allowed_machine_page(summary if args['summary'] else rows)
        if resource == 'get_mo_time_chain':
            return page([{'mo_no': args['mo_no'], 'item_no': args['mo_no']}])
        return page([{'item_no': args['item_kw'], 'unit': units[args['item_kw']]}])

    bind(monkeypatch, 'mes', MES, output)
    d = read('mes', 'machine_output_ranking', **PERIOD)['data']
    assert d['status'] == 'complete' and d['covered_rows'] == 3 and d['device_count'] == 2
    assert d['rankings'] == [
        {'unit': 'kg', 'devices': [{'rank': 1, 'machine_no': 'A', 'completed_qty': '2.1'},
                                  {'rank': 1, 'machine_no': 'B', 'completed_qty': '2.1'}]},
        {'unit': '件', 'devices': [{'rank': 1, 'machine_no': 'A', 'completed_qty': '7.0'}]},
    ]
    summary[0]['completed_qty'] = '10'
    incomplete = read('mes', 'machine_output_ranking', **PERIOD)['data']
    assert incomplete['status'] == 'partial' and 'rankings' not in incomplete


def test_employee_read_over_ceiling_is_clamped_not_rejected(monkeypatch):
    calls = bind(monkeypatch, 'crm', {**CRM, 'query_view': ('view_name', 'limit')}, lambda *_: page([]))
    read('crm', 'query_view', view_name='published', limit=500)
    assert calls == [('query_view', {'view_name': 'published', 'limit': mcp.READ_LIMIT})]
    with pytest.raises(mcp.McpReadError, match='offset'):
        read('crm', 'query_view', view_name='published', limit=0)


def test_employee_read_follows_upstream_pages_in_one_request(monkeypatch):
    rows = [{'mo_no': f'MO{i:03d}'} for i in range(450)]

    def handle(_, args):
        start, size = args.get('offset', 0), args['limit']
        chunk = rows[start:start + size]
        more = start + size < len(rows)
        return page(chunk, total_count=len(rows), offset=start, has_more=more, next_offset=start + size if more else None)

    calls = bind(monkeypatch, 'mes', {'get_mo_status': ('date_from', 'limit', 'offset')}, handle)
    result = read('mes', 'get_mo_status', date_from='2026-12-16')
    assert [(c[1].get('offset'), c[1]['limit']) for c in calls] == [(None, 200), (200, 200), (400, 200)]
    assert result['coverage']['status'] == 'complete'
    assert result['statistics']['总条数'] == result['coverage']['row_count'] == 450
    assert result['data']['pages_fetched'] == len(calls) == 3
    calls.clear()
    explicit = read('mes', 'get_mo_status', date_from='2026-12-16', limit=20)
    assert len(calls) == 1 and explicit['coverage']['status'] == 'partial'
    calls.clear()
    read('mes', 'get_mo_status', date_from='2026-12-16', offset=100)
    assert len(calls) == 1


def test_truncated_scene_without_paging_is_split_by_date(monkeypatch):
    from datetime import date as day
    rows = [{'d': f'2026-01-{i % 28 + 1:02d}', 'n': i} for i in range(340)]

    def handle(_, args):
        lo, hi = day.fromisoformat(args['date_from']), day.fromisoformat(args['date_to'])
        hit = [r for r in rows if lo <= day.fromisoformat(r['d']) <= hi]
        return page(hit[:args['limit']], truncated=len(hit) > args['limit'], total_count=None, has_more=None)

    calls = bind(monkeypatch, 'crm', {'ask_scene': ('scene', 'date_from', 'date_to', 'limit')}, handle)
    result = read('crm', 'ask_scene', scene='订单金额', date_from='2026-01-01', date_to='2026-01-28')
    assert result['coverage']['status'] == 'complete'
    assert result['statistics']['总条数'] == result['coverage']['row_count'] == 340
    assert len({r['n'] for r in result['data']['data']}) == result['data']['shown_rows'], '拆分日期时重复取了记录'
    assert len(calls) > 1 and all(c[1]['limit'] <= mcp.READ_LIMIT for c in calls)
    calls.clear()
    single = read('crm', 'ask_scene', scene='订单金额', date_from='2026-01-01', date_to='2026-01-01')
    assert len(single['data']['data']) == 13 and len(calls) == 1


VISIT = {'ask_scene': ('scene', 'customer', 'date_from', 'date_to', 'limit')}


def visits(count):
    # 签到时间是 UTC；16:30 之后已是北京时间第二天
    return [{'客户·客户名称': f'合成客户{i % 90}', '拜访记录·签到时间': f'2026-12-{7 + i % 6:02d}T16:30:00+00:00',
             '用户·姓名': f'业务员{i % 7}', '拜访记录·反馈与结果': '反馈内容' * 12} for i in range(count)]


def visit_source(rows, cap=200):
    def handle(_, args):
        hit = [r for r in rows if args['date_from'] <= mcp.business_summary._day(r['拜访记录·签到时间']) <= args['date_to']]
        return page(hit[:min(cap, args['limit'])], truncated=len(hit) > min(cap, args['limit']))
    return handle


def test_visits_are_counted_by_program_over_every_record(monkeypatch):
    rows = visits(2100)
    bind(monkeypatch, 'crm', VISIT, visit_source(rows, cap=400))
    # 模型自己只要 100 条时也取全部
    result = read('crm', 'ask_scene', scene='拜访', date_from='2026-12-07', date_to='2026-12-13', limit=100)
    assert result['coverage']['status'] == 'partial', '单日超过上游上限时不能冒充全量'
    assert 'statistics' not in result and '一天的记录就超过上游单次返回的上限' in result['coverage_note']

    rows = visits(1100)
    bind(monkeypatch, 'crm', VISIT, visit_source(rows))
    result = read('crm', 'ask_scene', scene='拜访', date_from='2026-12-07', date_to='2026-12-13', limit=100)
    stats = result['statistics']
    assert result['coverage'] == {'status': 'complete', 'row_count': 1100, 'total_count': 1100, 'truncated': False, 'has_more': False}
    assert stats['总条数'] == 1100 and stats['客户数'] == 90 and stats['人数'] == 7
    assert sum(p['条数'] for p in stats['按人员']) == sum(stats['按日期']['拜访记录·签到时间'].values()) == 1100
    assert stats['按人员'][0] == {'姓名': '业务员0', '条数': 158, '客户数': 90, '天数': 6}
    assert list(stats['按日期']['拜访记录·签到时间']) == [f'2026-12-{d:02d}' for d in range(8, 14)]
    shown = result['data']['data']
    assert result['data']['shown_rows'] == len(shown) < 100 and f'均匀取出的 {len(shown)} 条' in result['statistics_note']
    assert len(json.dumps(result, ensure_ascii=False).encode()) < 45000


def test_protective_limits_are_reported_instead_of_hidden(monkeypatch):
    rows = [{'n': i} for i in range(900)]

    def handle(_, args):
        start = args.get('offset', 0)
        more = start + args['limit'] < len(rows)
        return page(rows[start:start + args['limit']], total_count=900, offset=start, truncated=more, has_more=more,
                    next_offset=start + args['limit'] if more else None)

    bind(monkeypatch, 'crm', {'query_view': ('view_name', 'limit', 'offset')}, handle)
    monkeypatch.setattr(mcp, 'MAX_ROWS', 400)
    result = read('crm', 'query_view', view_name='v_order_detail')
    assert result['coverage']['status'] == 'partial' and result['coverage']['row_count'] == 400
    assert 'statistics' not in result and result['coverage_note'].startswith('已取 400 条，达到单次查询的保护上限')
    monkeypatch.setattr(mcp, 'READ_SECONDS', 0)
    assert '0 秒内没有取完' in read('crm', 'query_view', view_name='v_order_detail')['coverage_note']


def test_partial_rows_trimmed_to_size_keep_a_usable_next_offset(monkeypatch):
    rows = [{'n': i, 'text': '长' * 200} for i in range(500)]

    def handle(_, args):
        start = args.get('offset', 0)
        return page(rows[start:start + args['limit']], total_count=500, offset=start, truncated=True, has_more=True,
                    next_offset=start + args['limit'])

    bind(monkeypatch, 'crm', {'query_view': ('view_name', 'limit', 'offset')}, handle)
    result = read('crm', 'query_view', view_name='v', offset=100, limit=200)
    kept = result['data']['data']
    assert result['data']['next_offset'] == kept[-1]['n'] + 1 and kept[0]['n'] == 100 and len(kept) < 200
    assert result['coverage']['has_more'] and result['coverage']['row_count'] == len(kept)


def test_service_instructions_are_read_live_and_kept_apart_from_records(monkeypatch):
    def raw(resource, introduce=False, **args):
        return json.loads(asyncio.run(mcp.read(mcp.McpQuery(scope='crm', resource=resource, arguments=args), None, introduce))[0])
    schemas = {'list_views': (), 'query_view': ('view_name', 'limit')}
    bind(monkeypatch, 'crm', schemas, lambda *_: page([{'x': 1}]), '第一版说明')
    assert raw('tools')['service_instructions'] == '第一版说明' == raw('list_views', True)['service_instructions']
    assert 'service_instructions' not in raw('list_views') and '第一版说明' not in json.dumps(raw('tools')['untrusted_business_data'], ensure_ascii=False)
    bind(monkeypatch, 'crm', schemas, lambda *_: page([{'x': 1}]), '更新后的说明')
    assert raw('tools')['service_instructions'] == '更新后的说明'
    bind(monkeypatch, 'crm', schemas, lambda *_: page([{'x': 1}]))
    assert set(raw('tools')) == {'untrusted_business_data'}, '服务没有写说明时照常查询'


def test_our_own_guides_do_not_choose_views_scenes_or_metrics(monkeypatch):
    text = mcp.GUIDE + ''.join(mcp.GUIDES.values())
    assert not [word for word in ('v_', '业绩', '订单', '拜访', '大客户', '出库') if word in text]
    bind(monkeypatch, 'crm', {'list_scenes': (), 'list_views': (), 'query_view': ('view_name', 'limit')},
         lambda *_: page([{'month_start': '2026-12-01', 'order_count': 2, 'sales_owner': '合成业务员'}] * 12))
    for resource, args in (('list_scenes', {}), ('list_views', {}), ('query_view', {'view_name': 'v_bigcustomer_visit'}),
                           ('query_view', {'view_name': 'v_order_monthly_summary'})):
        found = read('crm', resource, **args)
        assert not {'next_step', 'scope_note'} & found.keys() and '每月订单数' not in found.get('statistics', {})


def test_query_performance_is_whitelisted_and_returned_as_is(monkeypatch):
    rows = [{'姓名': f'员工{i}', '出库金额': float(i + 1)} for i in range(30)]
    calls = bind(monkeypatch, 'crm', {'query_performance': ('date_from', 'date_to', 'limit', 'offset')},
                 lambda *_: page(rows, total_count=30))
    monkeypatch.setattr(mcp.business_summary, 'COUNT_FROM', 20)
    result = read('crm', 'query_performance', date_from='2026-12-01', date_to='2026-12-22')
    assert [name for name, _ in calls] == ['query_performance']
    assert 'query_performance' in mcp.NATIVE['crm']
    assert set(mcp.AS_IS) == {'query_performance', 'resolve_product', 'ask_metric', 'read_topic'}, \
        '自带权威口径的工具全部原样返回，不重算统计'
    assert 'statistics' not in result and 'department' not in result, '自带权威统计的工具原样返回，不按通讯录重算'
    assert result['data']['data'] == rows




def test_dashboard_checks_performance_allowlist_before_connecting(monkeypatch):
    calls = bind(monkeypatch, 'crm', {'query_performance': ()}, lambda *_: page([]))
    with monkeypatch.context() as disabled:
        disabled.setattr(mcp, 'NATIVE', {'crm': ()})
        disabled.setattr(mcp.mcp_connections, 'service_session', lambda _: pytest.fail('unexpected session'))
        with pytest.raises(mcp.McpReadError, match='未开放'):
            asyncio.run(mcp.performance([{}]))
    assert not calls
    assert asyncio.run(mcp.performance([{}])) == [page([])]
    assert calls == [('query_performance', {})]


def test_structured_business_errors_pass_through_actionable_code_and_message():
    cases = [
        ('INVALID_PARAMETER', '指定部门时必须显式传 include_subdepartments=yes（含下级）或 no（仅本级）'),
        ('PERIOD_NOT_ALIGNED', '同比/环比比较需使用完整自然月或季度期间，请对齐 compare_granularity'),
        ('METRIC_PERIOD_NOT_SUPPORTED', 'person_performance 要求完整自然年，月度排名请用 crm_query_performance'),
    ]
    for code, msg in cases:
        body = json.dumps({'data': [], 'error': {'code': code, 'message': msg}}, ensure_ascii=False)
        reply = SimpleNamespace(structured_content=None, content=[SimpleNamespace(type='text', text=body)], is_error=False)
        with pytest.raises(mcp.McpReadError) as exc:
            mcp._decode(reply)
        assert code in str(exc.value) and msg in str(exc.value)
    # is_error=True 且 content 为 JSON 字符串时同样透传
    reply_err = SimpleNamespace(structured_content=None, content=[SimpleNamespace(type='text', text=json.dumps({'code': 'INVALID_PARAMETER', 'message': '非法日期 2026-02-30'}, ensure_ascii=False))], is_error=True)
    with pytest.raises(mcp.McpReadError, match='INVALID_PARAMETER'):
        mcp._decode(reply_err)
    # is_error=True 且带外层 error 信封 / 纯文本非 JSON 时也正确处理
    reply_nested = SimpleNamespace(structured_content=None, content=[SimpleNamespace(type='text', text=json.dumps({'error': {'code': 'INVALID_PARAMETER', 'message': '缺少必填参数 date_from'}}, ensure_ascii=False))], is_error=True)
    with pytest.raises(mcp.McpReadError, match='缺少必填参数 date_from'):
        mcp._decode(reply_nested)
    reply_plain = SimpleNamespace(structured_content=None, content=[SimpleNamespace(type='text', text='connection reset by peer 10.0.0.1')], is_error=True)
    with pytest.raises(mcp.McpReadError, match='上游服务查询失败'):
        mcp._decode(reply_plain)


def test_unstructured_or_internal_error_details_remain_generic():
    unsafe_payloads = [
        {'code': '42P01', 'message': 'relation private_table_xyz does not exist'},   # SQLSTATE 非大写码，不透传表名
        {'code': 'INVALID_PARAMETER', 'message': 'Traceback (most recent call last): ...'},  # 含堆栈标记
        {'code': 'INVALID_PARAMETER', 'message': 'SELECT secret_col FROM private_table'},    # 含 SQL 片段
        {'code': 'INVALID_PARAMETER', 'message': '第一行\n第二行含内部路径 /etc/private'},  # 多行文本
        {'code': 'INVALID_PARAMETER', 'message': 'x' * 501},                                 # 超长
        {'error': 'private internal stack dump'},                                             # 非 code+message 结构
        {'code': 'FORBIDDEN_SCOPE', 'message': '无权限查看 secret_field_xyz'},                # 权限类走统一脱敏提示
    ]
    for p in unsafe_payloads:
        err = mcp._failure(p)
        s = str(err)
        assert s in ('上游服务查询失败，本次没有可用统计结果。', '上游服务拒绝了此项查询的访问权限。')
        if isinstance(p.get('message'), str):
            for token in ('private_table_xyz', 'secret_col', 'etc/private', 'secret_field_xyz'):
                assert token not in s



def test_internal_uppercase_error_codes_are_never_passed_through():
    internal_cases = [
        {'code': 'QUERY_FAILED', 'message': 'query execution failed internally'},
        {'code': 'DB_CONTRACT_MISMATCH', 'message': 'contract annual_attribution mismatch'},
        {'code': 'POLICY_NOT_LOADED', 'message': 'policy file missing on host'},
        {'code': 'REGISTRY_UNAVAILABLE', 'message': 'registry backend unavailable'},
        {'code': 'SDK_ERROR', 'message': 'downstream sdk transport error'},
        {'code': 'INTERNAL_ERROR', 'message': 'unexpected internal failure'},
        {'code': 'DB_CONNECTION_TIMEOUT', 'message': 'connection pool exhausted'},
    ]
    for p in internal_cases:
        assert str(mcp._failure(p)) == '上游服务查询失败，本次没有可用统计结果。'
        nested = json.dumps({'error': p, 'status': 'ok'}, ensure_ascii=False)
        assert str(mcp._failure(nested)) == '上游服务查询失败，本次没有可用统计结果。'
    # 白名单内新增业务码正常透传
    for code in ('COMPARE_GRANULARITY_REQUIRED', 'VIEW_NOT_FOUND', 'MACHINE_POSTINGS_ONLY'):
        err = mcp._failure({'code': code, 'message': '可纠正的业务提示'})
        assert str(err) == f'{code}：可纠正的业务提示'


def test_outer_permission_denial_wins_over_inner_business_error():
    outer_403 = {
        'status_code': 403,
        'message': 'Forbidden by upstream gateway',
        'error': {'code': 'INVALID_PARAMETER', 'message': '参数 date_from 格式非法'},
    }
    s1 = str(mcp._failure(outer_403))
    assert '403' in s1 and '权限' in s1
    assert 'INVALID_PARAMETER' not in s1 and 'date_from' not in s1

    outer_perm_text = {
        'message': 'permission denied for caller role',
        'error': {'code': 'INVALID_PARAMETER', 'message': '缺少必填参数 limit'},
    }
    s2 = str(mcp._failure(outer_perm_text))
    assert s2 == '上游服务拒绝了此项查询的访问权限。'
    assert 'limit' not in s2

    outer_denied_code = {
        'code': 'NO_GRANT',
        'message': 'no grant for resource',
        'error': {'code': 'PERIOD_NOT_ALIGNED', 'message': '期间未对齐'},
    }
    s3 = str(mcp._failure(json.dumps(outer_denied_code, ensure_ascii=False)))
    assert s3 == '上游服务拒绝了此项查询的访问权限。'

    outer_401 = {'status': '401', 'error': {'code': 'INVALID_PARAMETER', 'message': 'bad arg'}}
    s4 = str(mcp._failure(outer_401))
    assert '401' in s4 and 'bad arg' not in s4


@pytest.mark.parametrize('field,value', [('code', 403), ('status', 401), ('status_code', 403)])
@pytest.mark.parametrize('nested', [False, True])
def test_decode_preserves_permission_priority(field, value, nested):
    inner = {'error': {'code': 'INVALID_PARAMETER', 'message': 'fix dates'}}
    payload = {field: value, **({'result': inner} if nested else inner)}
    reply = SimpleNamespace(structured_content=payload, is_error=False)
    with pytest.raises(mcp.McpReadError) as caught:
        mcp._decode(reply)
    assert 'fix dates' not in str(caught.value)
    assert '权限' in str(caught.value) or '认证' in str(caught.value)


def test_decode_malformed_code_and_encoded_business_error():
    reply = SimpleNamespace(structured_content={'error': {'code': [], 'message': 'internal'}}, is_error=False)
    with pytest.raises(mcp.McpReadError, match='上游服务查询失败'):
        mcp._decode(reply)
    reply.structured_content = {'error': json.dumps({'code': 'INVALID_PARAMETER', 'message': 'fix dates'})}
    with pytest.raises(mcp.McpReadError, match='INVALID_PARAMETER'):
        mcp._decode(reply)
