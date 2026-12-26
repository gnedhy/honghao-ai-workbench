"""MCP native allowlist contracts: built-in defaults, file override, fail-closed on bad config.

配套 api/mcp_business.py 白名单配置化改造（feat/mcp-native-allowlist-config）：
- 默认名单含新增三项 CRM 工具（resolve_product / ask_metric / read_topic）；
- HONGHAO_MCP_NATIVE_TOOLS 指向 JSON 文件可覆盖，配置即唯一事实；
- 权限收紧（fail-closed）：文件缺失、损坏、校验不通过→全部来源空名单（拒绝查询）并记
  ERROR，绝不回落默认名单——配置异常不能导致权限自动扩大；
- 空数组=明确关闭该来源；未声明的来源=关闭并记 WARNING；
- 新工具加入 AS_IS：参数原样透传、响应原样返回，权威字段不被二次加工。
"""
import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

from api import mcp_business as mcp


def test_default_allowlist_contains_new_crm_tools():
    for tool in ('resolve_product', 'ask_metric', 'read_topic'):
        assert tool in mcp.NATIVE['crm'], tool
    # 现有工具不得因新增而丢失
    for tool in ('get_account_profile', 'get_customer_orders', 'list_scenes', 'ask_scene',
                 'list_views', 'describe_view', 'query_view', 'query_performance'):
        assert tool in mcp.NATIVE['crm'], tool
    # MES 名单不受影响
    assert len(mcp.NATIVE['mes']) == 13
    assert 'get_mo_yield' in mcp.NATIVE['mes']
    # READS 由 NATIVE 派生，自动跟随
    for tool in mcp.NATIVE['crm']:
        assert tool in mcp.READS['crm']


def test_allowlist_env_unset_uses_default(monkeypatch):
    monkeypatch.delenv('HONGHAO_MCP_NATIVE_TOOLS', raising=False)
    assert mcp._load_native_tools() == mcp.NATIVE_DEFAULT


def test_allowlist_override_via_config_file(tmp_path, monkeypatch):
    """配置有效时按配置生效：声明的来源用配置值，未声明的来源 fail-closed 关闭。"""
    cfg = tmp_path / 'native_tools.json'
    cfg.write_text(json.dumps({'crm': ['get_account_profile', 'resolve_product']},
                              ensure_ascii=False), encoding='utf-8')
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(cfg))
    loaded = mcp._load_native_tools()
    assert loaded['crm'] == ('get_account_profile', 'resolve_product')
    # 未声明 mes：按权限收紧关闭，不得沿用默认的 13 个工具
    assert loaded['mes'] == ()


def test_allowlist_empty_list_explicitly_closes_source(tmp_path, monkeypatch):
    cfg = tmp_path / 'native_tools.json'
    cfg.write_text(json.dumps({'crm': [], 'mes': mcp.NATIVE_DEFAULT['mes']},
                              ensure_ascii=False), encoding='utf-8')
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(cfg))
    loaded = mcp._load_native_tools()
    assert loaded['crm'] == (), '空数组=明确关闭该来源'
    assert loaded['mes'] == mcp.NATIVE_DEFAULT['mes']


@pytest.mark.parametrize('bad_json', [
    '{"crm": "not-a-list"}',           # 值不是数组
    '["crm", "mes"]',                  # 顶层不是对象
    '{"crm": ["ok", 123]}',            # 工具名不是字符串
    '{"crm": ["Ok-Tool"]}',            # 工具名格式非法
    '{"crm": ["query_view", "query_view"]}',  # 重复工具名
    '{"crm": ["query_table"]}',        # 自由 SQL 类高风险工具禁放行
    '{"crm": ["create_view"]}',        # 写入类工具名禁放行
    '{"crm": ["update_score"]}',       # 写入类工具名禁放行
    '{"crm": ["admin_settings"]}',     # 管理类工具名禁放行
    '{"mes": ["exec_query"]}',         # 执行类工具名禁放行
    '{"crm": [], "erp": ["x"]}',       # 未知来源
    'not json at all',                 # 损坏的 JSON
])
def test_allowlist_bad_config_fails_closed(tmp_path, monkeypatch, caplog, bad_json):
    """配置异常一律 fail-closed：全部来源空名单 + ERROR 日志，绝不回落默认名单。"""
    cfg = tmp_path / 'broken.json'
    cfg.write_text(bad_json, encoding='utf-8')
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(cfg))
    with caplog.at_level('ERROR'):
        loaded = mcp._load_native_tools()
    assert loaded == {scope: () for scope in mcp.NATIVE_DEFAULT}, bad_json
    assert any(r.levelname == 'ERROR' and '权限收紧' in r.message for r in caplog.records)


def test_allowlist_missing_file_fails_closed(tmp_path, monkeypatch, caplog):
    """显式配置但文件丢失：拒绝（fail-closed），不自动恢复默认权限。"""
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(tmp_path / 'nope.json'))
    with caplog.at_level('ERROR'):
        loaded = mcp._load_native_tools()
    assert loaded == {scope: () for scope in mcp.NATIVE_DEFAULT}
    assert any(r.levelname == 'ERROR' for r in caplog.records)


def test_all_default_tools_pass_config_validation(tmp_path, monkeypatch):
    """内置默认名单全部工具名都能通过配置校验——防止写入/管理类片段规则误伤现有工具。"""
    cfg = tmp_path / 'all.json'
    cfg.write_text(json.dumps({'crm': list(mcp.NATIVE_DEFAULT['crm']),
                               'mes': list(mcp.NATIVE_DEFAULT['mes'])},
                              ensure_ascii=False), encoding='utf-8')
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(cfg))
    assert mcp._load_native_tools() == mcp.NATIVE_DEFAULT


def _close_all(monkeypatch):
    """把运行态切到“来源已关闭”：NATIVE 空名单 + READS 按同一派生规则重算。"""
    closed = {scope: () for scope in mcp.NATIVE_DEFAULT}
    monkeypatch.setattr(mcp, 'NATIVE', closed)
    monkeypatch.setattr(mcp, 'READS', mcp._derive_reads(closed))


def test_closed_source_rejects_native_reads_at_read_layer(monkeypatch):
    _close_all(monkeypatch)
    for scope, resource in (('crm', 'query_view'), ('mes', 'query_view'),
                            ('crm', 'resolve_product'), ('mes', 'get_mo_yield')):
        with pytest.raises(mcp.McpReadError, match='未授权'):
            asyncio.run(mcp.read(mcp.McpQuery(scope=scope, resource=resource)))


def test_closed_source_rejects_derived_even_if_reads_stale(monkeypatch):
    """派生工具不得绕过来源关闭：即使 READS 派生失同步（仍含 sample_counts），
    read 层也按 NATIVE 实际状态拒绝。"""
    _close_all(monkeypatch)
    monkeypatch.setattr(mcp, 'READS', {'crm': ('sample_counts', 'people'), 'mes': ()})
    with pytest.raises(mcp.McpReadError, match='未授权'):
        asyncio.run(mcp.read(mcp.McpQuery(
            scope='crm', resource='sample_counts',
            arguments={'customer': '深圳锐鲨', 'date_from': '2026-11-01', 'date_to': '2026-11-30'})))


def test_closed_source_tools_catalog_lists_nothing(monkeypatch):
    """来源关闭后 tools 目录不再是错误，但只返回空列表：不泄露已关闭的工具，也不列派生工具。"""
    _close_all(monkeypatch)
    _bind_pass_through(monkeypatch)
    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(scope='crm', resource='tools')))[0])['untrusted_business_data']
    assert body['data'] == []


class _FakeDirectory:
    synced_at = '2026-12-26T08:00:00'

    def search(self, **kwargs):
        return [{'姓名': kwargs['name'], '部门': '销售部', '职位': '经理'}]


def test_roster_independent_of_source_closure(monkeypatch):
    """通讯录 people 的授权独立于 crm/mes 上游（数据来自企业微信通讯录同步，
    不经过 MCP 上游）：来源关闭后仍可用——这是明确设计，不是遗漏。"""
    _close_all(monkeypatch)
    # validate 层放行 people
    mcp.McpQuery(scope='crm', resource='people', arguments={'name': '张三'}).validate_read()
    monkeypatch.setattr(mcp.wecom_directory, 'BASIS', {'basis': '通讯录同步'})
    result, version = asyncio.run(mcp.read(
        mcp.McpQuery(scope='crm', resource='people', arguments={'name': '张三'}),
        directory=_FakeDirectory()))
    body = json.loads(result)['untrusted_business_data']
    assert body['data']['row_count'] == 1
    assert body['data']['data'][0]['姓名'] == '张三'


def _bind_pass_through(monkeypatch):
    """新工具经工作台读取：参数原样透传上游、响应原样返回（非分页响应不做合并改写）。"""
    schemas = {'resolve_product': ('identifier', 'customer'),
               'read_topic': ('topic',),
               'ask_metric': ('metric_id', 'period_from', 'period_to')}

    def respond(resource):
        if resource == 'resolve_product':
            return {'resolution': 'unique', 'matches': [{'product_id': '3984003695956773'}],
                    'customer_filter': {'applied': True}}
        if resource == 'read_topic':
            return {'topics': ['销售业绩', '产品分析'], 'content': '口径说明'}
        return {'metric_id': 'sales_net', 'result': {'amount': 49468168.90}, 'future_dated': None}

    class Session:
        async def initialize(self):
            return SimpleNamespace(instructions='server instructions')

        async def call_tool(self, name, args):
            resource = name.removeprefix('crm_')
            return SimpleNamespace(is_error=False,
                                   structured_content={'result': json.dumps(respond(resource))},
                                   content=[])

    @asynccontextmanager
    async def connection(_):
        yield Session()

    async def tools(_):
        for name, fields in schemas.items():
            yield SimpleNamespace(name=f'crm_{name}', description='fixture', input_schema={
                'type': 'object', 'properties': {field: {} for field in fields}})

    monkeypatch.setattr(mcp.mcp_connections, 'service_session', connection)
    monkeypatch.setattr(mcp.mcp_connections, 'configured_servers',
                        lambda: {'honghao-crm': {'configured': True}})
    monkeypatch.setattr(mcp.mcp_connections, 'list_tools', tools)


def test_new_crm_tools_pass_through_arguments_untouched(monkeypatch):
    _bind_pass_through(monkeypatch)

    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(
        scope='crm', resource='resolve_product', arguments={'identifier': 'T16-HY', 'customer': '深圳锐鲨'})))[0])['untrusted_business_data']['data']
    assert body['resolution'] == 'unique'
    assert body['customer_filter'] == {'applied': True}

    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(
        scope='crm', resource='read_topic', arguments={'topic': '产品分析'})))[0])['untrusted_business_data']['data']
    assert body['topics'] == ['销售业绩', '产品分析']

    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(
        scope='crm', resource='ask_metric',
        arguments={'metric_id': 'sales_net', 'period_from': '2026-11-01', 'period_to': '2026-11-30'})))[0])['untrusted_business_data']['data']
    assert body['result']['amount'] == 49468168.90
    assert 'future_dated' in body


def test_as_is_tools_keep_authoritative_fields_on_large_responses(monkeypatch):
    """P1-02：三个新工具在 AS_IS 中——大数组响应不触发二次统计，
    权威字段（coverage / consistency / future_dated / customer_filter）不丢失、不改写。"""
    assert {'resolve_product', 'ask_metric', 'read_topic'} <= set(mcp.AS_IS)

    rows = [{'product_id': f'P{i:04d}', 'amount': float(i + 1)} for i in range(300)]
    payload = {'metric_id': 'sales_net',
               'result': {'amount': 49468168.90, 'currency': 'CNY', 'base_period': '2025-11'},
               'coverage': {'status': 'complete', 'row_count': 300},
               'consistency': {'mode': 'same_snapshot'},
               'future_dated': {'date_to': '2026-12-31', 'after_today_amount': 18995.0, 'after_today_orders': 1},
               'customer_filter': {'applied': True, 'customer_name': '深圳锐鲨', 'total_candidates': 3},
               'data': rows}

    class BigSession:
        async def initialize(self):
            return SimpleNamespace(instructions='server instructions')

        async def call_tool(self, name, args):
            return SimpleNamespace(is_error=False,
                                   structured_content={'result': json.dumps(payload, ensure_ascii=False)},
                                   content=[])

    @asynccontextmanager
    async def connection(_):
        yield BigSession()

    async def tools(_):
        yield SimpleNamespace(name='crm_ask_metric', description='fixture', input_schema={
            'type': 'object', 'properties': {'metric_id': {}, 'period_from': {}, 'period_to': {}}})

    from api import mcp_connections as conn
    monkeypatch.setattr(conn, 'service_session', connection)
    monkeypatch.setattr(conn, 'configured_servers', lambda: {'honghao-crm': {'configured': True}})
    monkeypatch.setattr(conn, 'list_tools', tools)

    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(
        scope='crm', resource='ask_metric',
        arguments={'metric_id': 'sales_net', 'period_from': '2026-11-01', 'period_to': '2026-11-30'})))[0])['untrusted_business_data']
    data = body['data']
    # 权威字段一个不丢
    assert data['result']['amount'] == 49468168.90
    assert data['coverage'] == {'status': 'complete', 'row_count': 300}
    assert data['consistency'] == {'mode': 'same_snapshot'}
    assert data['future_dated']['after_today_amount'] == 18995.0
    assert data['customer_filter'] == {'applied': True, 'customer_name': '深圳锐鲨', 'total_candidates': 3}
    # 大数组原样：不裁剪、不均匀抽样、不重算统计、不按通讯录重归类部门
    assert data['data'] == rows
    for banned in ('statistics', 'statistics_note', 'department', 'department_note',
                   'shown_rows', 'truncated', 'row_count'):
        assert banned not in data, banned
    wrapper = {k: v for k, v in body.items() if k != 'data'}
    assert 'statistics' not in wrapper and 'department' not in wrapper
