"""Read approved business tools from the existing CRM/MES connections."""
import hashlib
import json
from datetime import UTC, datetime
from typing import Literal

from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field

from api import mcp_connections
from api.modules import effective_module_mode

# The upstream token can also run administrative raw-table queries. Only publish
# business reads whose scope can be granted to an ordinary CRM or MES user.
READS = {
    'crm': ('get_account_profile', 'get_customer_orders', 'list_scenes', 'ask_scene',
            'list_views', 'describe_view', 'query_view'),
    'mes': ('get_running_mos', 'get_mo_status', 'get_production_summary', 'get_mo_yield',
            'get_machine_output', 'get_qms_adjustment', 'get_mo_time_chain',
            'get_warehouse_efficiency', 'get_check_wait_time', 'get_item_catalog',
            'list_views', 'describe_view', 'query_view'),
}
TITLES = {'crm': 'CRM 客户资料', 'mes': 'MES 生产记录'}
GUIDE = ('使用 MCP 查询客户、订单、来样或寄样时查 crm；工单、生产或设备查 mes。'
         '客户概况直接用 scope=crm, resource=get_account_profile, arguments={"customer":"用户给出的名称"}。'
         '在产工单可直接用 scope=mes, resource=get_running_mos。其余资源用 resource=tools 查询参数。'
         '没有对应授权、连接不可用或未返回记录时，说明具体情况，不用工作台目录或网页代替。')


class McpQuery(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    scope: Literal['crm', 'mes']
    resource: str = Field(min_length=1, max_length=64)
    arguments: dict = Field(default_factory=dict)

    def validate_read(self):
        if self.resource not in ('tools', *READS[self.scope]):
            raise ValueError('未知只读工具')
        if len(json.dumps(self.arguments, ensure_ascii=False).encode()) > 4096 or (
                self.resource == 'tools' and self.arguments):
            raise ValueError('查询参数无效')


def enabled(settings):
    return effective_module_mode(settings.module_modes, 'mcp') == 'active'


async def read(query):
    key = next(key for key, label, _ in mcp_connections.SERVERS if label.lower() == query.scope)
    config = mcp_connections.configured_servers().get(key)
    if not config:
        raise ValueError('MCP 服务未配置')
    try:
        async with mcp_connections.service_session(config) as session:
            await session.initialize()
            allowed = {f'{query.scope}_{name}' for name in READS[query.scope]}
            tools = {t.name: t async for t in mcp_connections.list_tools(session) if t.name in allowed}
            if query.resource == 'tools':
                data = [{'name': name.removeprefix(query.scope+'_'), 'description': t.description,
                         'parameters': t.input_schema} for name, t in tools.items()]
            else:
                tool = tools.get(f'{query.scope}_{query.resource}')
                if not tool:
                    raise ValueError('服务当前未提供所选工具')
                args = query.arguments.copy()
                fields = tool.input_schema.get('properties', {})
                if args.keys() - fields.keys():
                    raise ValueError('未知查询参数')
                if 'limit' in fields:
                    limit = args.setdefault('limit', 10)
                    if type(limit) is not int or not 1 <= limit <= 20:
                        raise ValueError('每次查询最多 20 条')
                if not Draft202012Validator(tool.input_schema).is_valid(args):
                    raise ValueError('查询参数与工具定义不符')
                reply = await session.call_tool(tool.name, args)
                if reply.is_error:
                    raise ValueError('MCP 服务未完成查询')
                data = reply.structured_content
                if data is None:
                    data = ''.join(x.text for x in reply.content if x.type == 'text')
                if isinstance(data, dict) and isinstance(data.get('result'), str):
                    data = data['result']
                if isinstance(data, str):
                    data = json.loads(data)
                if data is None or isinstance(data, dict) and (data.get('error') or data.get('success') is False):
                    raise ValueError('服务未返回有效查询结果')
    except Exception as exc:
        raise ValueError('MCP 只读查询未完成') from exc
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True)
    if len(raw.encode()) > 60000:
        raise ValueError('MCP 查询结果过大')
    version = hashlib.sha256(raw.encode()).hexdigest()
    result = {'source': f'mcp://{query.scope}/{query.resource}', 'queried_at': datetime.now(UTC).isoformat(),
              'data_version': version, 'data': data}
    return json.dumps({'untrusted_business_data': result}, ensure_ascii=False), version
