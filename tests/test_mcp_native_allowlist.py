"""MCP native allowlist contracts: built-in defaults, file override, safe fallback.

配套 api/mcp_business.py 白名单配置化改造（feat/mcp-native-allowlist-config）：
- 默认名单含新增三项 CRM 工具（resolve_product / ask_metric / read_topic）；
- HONGHAO_MCP_NATIVE_TOOLS 指向 JSON 文件可覆盖，未给出的来源沿用默认；
- 文件缺失/格式错误回落默认并告警，服务不启动失败；
- 新工具参数原样透传、非分页响应原样返回。
"""
import asyncio
import json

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


def test_allowlist_override_via_config_file(tmp_path, monkeypatch):
    cfg = tmp_path / 'native_tools.json'
    cfg.write_text(json.dumps({'crm': ['get_account_profile', 'resolve_product']},
                              ensure_ascii=False), encoding='utf-8')
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(cfg))
    loaded = mcp._load_native_tools()
    assert loaded['crm'] == ('get_account_profile', 'resolve_product')
    # 未给出的来源沿用默认
    assert loaded['mes'] == mcp.NATIVE_DEFAULT['mes']


def test_allowlist_bad_config_falls_back_to_default(tmp_path, monkeypatch, caplog):
    cfg = tmp_path / 'broken.json'
    cfg.write_text('{"crm": "not-a-list"}', encoding='utf-8')
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(cfg))
    with caplog.at_level('WARNING'):
        loaded = mcp._load_native_tools()
    assert loaded == mcp.NATIVE_DEFAULT
    assert any('falling back' in r.message for r in caplog.records)


def test_allowlist_missing_file_falls_back_to_default(tmp_path, monkeypatch):
    monkeypatch.setenv('HONGHAO_MCP_NATIVE_TOOLS', str(tmp_path / 'nope.json'))
    assert mcp._load_native_tools() == mcp.NATIVE_DEFAULT


def test_allowlist_env_unset_uses_default(monkeypatch):
    monkeypatch.delenv('HONGHAO_MCP_NATIVE_TOOLS', raising=False)
    assert mcp._load_native_tools() == mcp.NATIVE_DEFAULT


def test_new_crm_tools_pass_through_arguments_untouched(monkeypatch):
    """新工具的参数应原样透传上游、响应原样返回（非分页响应不做合并改写）。"""
    schemas = {'resolve_product': ('identifier', 'customer'),
               'read_topic': ('topic',),
               'ask_metric': ('metric_id', 'period_from', 'period_to')}
    seen = {}

    def handle(resource, args):
        seen[resource] = args.copy()
        if resource == 'resolve_product':
            return {'resolution': 'unique', 'matches': [{'product_id': '3984003695956773'}],
                    'customer_filter': {'applied': True}}
        if resource == 'read_topic':
            return {'topics': ['销售业绩', '产品分析'], 'content': '口径说明'}
        return {'result': {'amount': 49468168.90}, 'future_dated': None}

    from contextlib import asynccontextmanager
    from types import SimpleNamespace

    class Session:
        async def initialize(self):
            return SimpleNamespace(instructions='server instructions')

        async def call_tool(self, name, args):
            resource = name.removeprefix('crm_')
            payload = handle(resource, args)
            return SimpleNamespace(is_error=False, structured_content={'result': json.dumps(payload)}, content=[])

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

    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(
        scope='crm', resource='resolve_product', arguments={'identifier': 'T16-HY', 'customer': '深圳锐鲨'}))) [0])['untrusted_business_data']
    assert seen['resolve_product'] == {'identifier': 'T16-HY', 'customer': '深圳锐鲨'}
    assert body['resolution'] == 'unique'
    assert body['customer_filter'] == {'applied': True}

    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(
        scope='crm', resource='read_topic', arguments={'topic': '产品分析'}))) [0])['untrusted_business_data']
    assert seen['read_topic'] == {'topic': '产品分析'}
    assert body['topics'] == ['销售业绩', '产品分析']

    body = json.loads(asyncio.run(mcp.read(mcp.McpQuery(
        scope='crm', resource='ask_metric',
        arguments={'metric_id': 'sales_net', 'period_from': '2026-11-01', 'period_to': '2026-11-30'}))) [0])['untrusted_business_data']
    assert seen['ask_metric']['metric_id'] == 'sales_net'
    assert body['result']['amount'] == 49468168.90
