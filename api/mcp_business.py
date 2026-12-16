"""Read the employee-facing CRM/MES resources and verify coverage before aggregation."""
import asyncio
import hashlib
import json
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Literal

import httpx2
from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field

from api import mcp_connections
from api.modules import effective_module_mode


# Explicit allowlist. The upstream service credential can also access administrative tables.
NATIVE = {
    'crm': ('get_account_profile', 'get_customer_orders', 'list_scenes', 'ask_scene',
            'list_views', 'describe_view', 'query_view'),
    'mes': ('get_running_mos', 'get_mo_status', 'get_production_summary', 'get_mo_yield',
            'get_machine_output', 'get_qms_adjustment', 'get_mo_time_chain',
            'get_warehouse_efficiency', 'get_check_wait_time', 'get_item_catalog',
            'list_views', 'describe_view', 'query_view'),
}
DERIVED = {
    'sample_counts': ('crm', ('get_account_profile', 'list_scenes', 'ask_scene')),
    'machine_output_ranking': ('mes', ('get_machine_output', 'get_mo_time_chain', 'get_item_catalog')),
}
READS = {scope: (*resources, *(r for r, (s, _) in DERIVED.items() if s == scope))
         for scope, resources in NATIVE.items()}
TITLES = {'crm': 'CRM 客户资料', 'mes': 'MES 生产记录'}
GUIDES = {
    'crm': 'CRM 核对客户资料和客户业务单据。跟进情况用 crm/ask_scene 的「拜访」「拜访反馈」「活动」场景；订单按币种汇总用「订单金额」场景；其他问题先 list_scenes 看标准问题再选场景。客户概况用 crm/get_account_profile。期间来样与寄样用 crm/sample_counts，arguments 填 customer、date_from、date_to（北京日期），按单号去重。客户未唯一定位时核对候选。设备完工数量及计量单位需从生产记录核对。',
    'mes': 'MES 核对生产工单和设备记录。设备期间产出用 machine_output_ranking，arguments 填 date_from、date_to（北京日期），按原计量单位分别排名。客户来样和寄样单数需从客户业务单据核对。',
}


# 员工问数每次最多取 READ_LIMIT 条；has_more 时用 next_offset 续取
READ_DEFAULT = 50
READ_LIMIT = 100
# 一次问数里网关自动续取的上限：行数、页数和返回体积（返回体积另有 60000 字节硬上限）
AUTO_ROWS = 500
AUTO_PAGES = 10
AUTO_BYTES = 45000


def _dumps(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)


class McpReadError(ValueError):
    """Only fixed messages safe to return to the caller."""


class Incomplete(Exception):
    """A valid read whose coverage or required business fields cannot be proven."""

    def __init__(self, reason, coverage=None):
        super().__init__(reason)
        self.coverage = coverage


class McpQuery(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    scope: Literal['crm', 'mes']
    resource: str = Field(min_length=1, max_length=64)
    arguments: dict = Field(default_factory=dict)

    def validate_read(self):
        if self.resource not in ('tools', *READS[self.scope]):
            raise McpReadError('此服务未授权所选只读资源。')
        if len(json.dumps(self.arguments, ensure_ascii=False).encode()) > 4096 or (
                self.resource == 'tools' and self.arguments):
            raise McpReadError('查询参数无效。')
        if self.resource in DERIVED:
            fields = {'date_from', 'date_to'} | ({'customer'} if self.scope == 'crm' else set())
            if set(self.arguments) != fields:
                raise McpReadError('请提供完整起止日期，客户统计还需指定单一客户。')
            if 'customer' in fields and not _string(self.arguments['customer']):
                raise McpReadError('请提供用于统计的客户名称或 CRM 编号。')
            try:
                start, end = (date.fromisoformat(self.arguments[k]) for k in ('date_from', 'date_to'))
                if (start.isoformat(), end.isoformat()) != (self.arguments['date_from'], self.arguments['date_to']) or start > end:
                    raise ValueError
            except (ValueError, TypeError):
                raise McpReadError('请提供有效的北京业务日起止日期，格式为 YYYY-MM-DD。') from None


def enabled(settings):
    return effective_module_mode(settings.module_modes, 'mcp') == 'active'


def _string(value):
    return value.strip() if isinstance(value, str) else ''


_CURSOR = ('next_cursor', 'nextCursor')
_COVERAGE = ('row_count', 'total', 'total_count', 'truncated', 'has_more', 'hasMore', *_CURSOR)


def _coverage(page):
    if not isinstance(page, dict):
        return {'status': 'unknown'}
    evidence = {k: page[k] for k in _COVERAGE if k in page}
    rows = page.get('data')
    status = 'unknown'
    if isinstance(rows, list):
        n = len(rows)
        totals = [page[k] for k in ('total', 'total_count') if k in page]
        if (any(page.get(k) for k in (*_CURSOR, 'truncated', 'has_more', 'hasMore'))
                or any(type(t) is int and t > n for t in totals)):
            status = 'partial'
        elif (type(page.get('row_count', n)) is int and page.get('row_count', n) == n
              and all(type(t) is int and t == n for t in totals)
              and (page.get('truncated') is False or page.get('has_more') is False
                   or page.get('hasMore') is False or totals)):
            status = 'complete' if rows else 'empty'
    return {'status': status, **evidence}


def _http_error(status):
    if status == 401:
        return McpReadError('上游服务的身份认证未通过（HTTP 401），本次读取未完成。')
    if status == 403:
        return McpReadError('上游服务拒绝了此项查询的访问权限（HTTP 403）。')
    if isinstance(status, int) and 500 <= status <= 599:
        return McpReadError(f'上游服务暂不可用（HTTP {status}），本次读取未完成。')
    return None


def _failure(payload):
    if isinstance(payload, dict):
        for key in ('status_code', 'status', 'code'):
            status = str(payload.get(key))
            if status in ('401', '403'):
                return _http_error(int(status))
    detail = str(payload).lower()
    if any(x in detail for x in ('forbidden', 'unauthorized', 'permission denied', 'access denied',
                                  '无权限', '权限不足', '未授权', '无权', '拒绝访问')):
        return McpReadError('上游服务拒绝了此项查询的访问权限。')
    return McpReadError('上游服务查询失败，本次没有可用统计结果。')


def _decode(reply, *, exact_numbers=False):
    parse_number = Decimal if exact_numbers else float
    body = reply.structured_content
    if body is None:
        body = ''.join(x.text for x in reply.content if x.type == 'text')
    if reply.is_error:
        raise _failure(body)
    if isinstance(body, str):
        body = json.loads(body, parse_float=parse_number)
    if isinstance(body, dict):
        if body.get('error') or body.get('success') is False:
            raise _failure(body.get('error') or body)
        if 'result' in body:
            outer, body = body, body['result']
            if isinstance(body, str):
                body = json.loads(body, parse_float=parse_number)
            if isinstance(body, dict):
                for key in _COVERAGE:
                    if key in outer and key in body and outer[key] != body[key]:
                        raise McpReadError('上游返回的分页或覆盖信息不一致。')
                body = {**{k: outer[k] for k in _COVERAGE if k in outer}, **body}
    if body is None:
        raise McpReadError('上游未返回有效的业务查询结果。')
    if isinstance(body, dict) and (body.get('error') or body.get('success') is False):
        raise _failure(body.get('error') or body)
    return body


def _tool_parameters(resource):
    props = {k: {'type': 'string', 'format': 'date'} for k in ('date_from', 'date_to')}
    if resource == 'sample_counts':
        props['customer'] = {'type': 'string', 'minLength': 1}
    return {'type': 'object', 'properties': props, 'required': list(props), 'additionalProperties': False}


class Reader:
    def __init__(self, session, tools):
        self.session = session
        self.tools = tools
        self.calls = 0

    async def call(self, name, args, *, internal=False):
        tool = self.tools.get(name)
        if tool is None:
            raise McpReadError('当前连接没有提供此项只读工具。')
        fields = tool.input_schema.get('properties', {})
        args = args.copy()
        if args.keys() - fields.keys():
            raise McpReadError('当前工具未声明所给的查询参数。')
        if 'limit' in fields:
            ceiling = 200 if internal else READ_LIMIT
            limit = args.setdefault('limit', 200 if internal else READ_DEFAULT)
            if type(limit) is not int or limit < 1:
                raise McpReadError(f'limit 应为 1–{ceiling} 的整数；更多记录用 offset / next_offset 分页续取。')
            # 要多了就按上限取，并在覆盖信息里提示续取，而不是直接失败
            args['limit'] = min(limit, ceiling)
        if not Draft202012Validator(tool.input_schema).is_valid(args):
            raise McpReadError('查询参数与上游只读工具的定义不符。')
        if self.calls >= 512:
            raise Incomplete('已达本轮只读查询上限，未覆盖全部记录。')
        self.calls += 1
        return _decode(await self.session.call_tool(tool.name, args), exact_numbers=internal)

    async def page_all(self, name, args):
        # 模型只发一次请求：上游还有下一页时由这里接着取，省掉模型逐页续取的轮次
        page = await self.call(name, args)
        fields = self.tools[name].input_schema.get('properties', {})
        if 'offset' in args or not isinstance(page, dict) or not isinstance(page.get('data'), list):
            return page
        want = min(args['limit'], AUTO_ROWS) if type(args.get('limit')) is int else AUTO_ROWS
        if 'offset' not in fields:
            return await self._split_dates(name, args, page, want)
        rows, size, pages, last = list(page['data']), len(_dumps(page['data'])), 1, page
        while (last.get('has_more') and type(last.get('next_offset')) is int and len(rows) < want
               and pages < AUTO_PAGES):
            offset = last['next_offset']
            nxt = await self.call(name, {**args, 'offset': offset, 'limit': min(READ_LIMIT, want - len(rows))})
            if not isinstance(nxt, dict) or not isinstance(nxt.get('data'), list) or not nxt['data']:
                break
            pages += 1
            kept = 0
            for row in nxt['data']:
                cost = len(_dumps(row)) + 1
                if size + cost > AUTO_BYTES:
                    break
                rows.append(row)
                size += cost
                kept += 1
            if kept < len(nxt['data']):
                last = {**nxt, 'has_more': True, 'next_offset': offset + kept}
                break
            last = nxt
        if pages == 1:
            return page
        merged = {**last, 'data': rows, 'row_count': len(rows), 'pages_fetched': pages}
        if 'offset' in page:
            merged['offset'] = page['offset']
        if 'truncated' in last:
            merged['truncated'] = bool(last.get('has_more'))
        if not last.get('has_more'):
            merged.pop('next_offset', None)
        return merged

    async def _split_dates(self, name, args, page, want):
        # 不支持分页、但支持日期区间的查询（如 CRM 场景）被截断时，按日期对半拆开分别取，再合并
        if not page.get('truncated') or len(page['data']) >= want:
            return page
        try:
            start, end = (date.fromisoformat(args[k]) for k in ('date_from', 'date_to'))
        except (KeyError, TypeError, ValueError):
            return page
        if start >= end:
            return page
        rows, size, calls = [], 0, 0

        async def fetch(lo, hi):
            nonlocal size, calls
            if calls >= AUTO_PAGES * 3:
                raise Incomplete('拆分次数已达上限。')
            calls += 1
            part = await self.call(name, {**args, 'date_from': lo.isoformat(), 'date_to': hi.isoformat(), 'limit': READ_LIMIT})
            if not isinstance(part, dict) or not isinstance(part.get('data'), list):
                raise Incomplete('上游响应异常。')
            if part.get('truncated'):
                if lo >= hi:
                    raise Incomplete('单日记录超过单次读取上限。')
                mid = lo + (hi - lo) // 2
                await fetch(lo, mid)
                await fetch(mid + timedelta(days=1), hi)
                return
            if part.get('truncated') is not False:
                raise Incomplete('上游未确认完整覆盖。')
            for row in part['data']:
                size += len(_dumps(row)) + 1
                if len(rows) >= want or size > AUTO_BYTES:
                    raise Incomplete('记录超过本次读取上限。')
                rows.append(row)

        try:
            await fetch(start, end)
        except Incomplete:
            return page
        return {**page, 'data': rows, 'row_count': len(rows), 'total_count': len(rows), 'truncated': False,
                'has_more': False, 'date_split_calls': calls}

    async def period_rows(self, resource, args, start, end):
        # These specific audited reads filter inclusive Beijing business dates.
        # Splitting disjoint dates is safe even when this upstream has no cursor.
        page = await self.call(resource, {**args, 'date_from': start.isoformat(), 'date_to': end.isoformat()}, internal=True)
        status = _coverage(page)['status']
        if status in ('empty', 'complete'):
            return page['data']
        if status == 'partial' and start < end:
            mid = start + (end - start) // 2
            left = await self.period_rows(resource, args, start, mid)
            right = await self.period_rows(resource, args, mid + timedelta(days=1), end)
            return left + right
        raise Incomplete('上游未确认完整覆盖此业务日区间，不能生成全量统计。',
                         {'resource': resource, 'date_from': start.isoformat(), 'date_to': end.isoformat(), **_coverage(page)})


def _complete(page):
    if _coverage(page)['status'] not in ('empty', 'complete'):
        raise Incomplete('上游未确认完整覆盖，无法核定唯一关联或全量统计。', _coverage(page))
    return page['data']


async def _samples(reader, args, start, end):
    customer = args['customer'].strip()
    profiles = await reader.call('get_account_profile', {'customer': customer}, internal=True)
    if _coverage(profiles)['status'] not in ('empty', 'complete', 'partial'):
        raise Incomplete('客户名录未返回覆盖信息。')
    rows = profiles['data']
    candidates = [r for r in rows if customer in (r.get('account_name'), r.get('short_name'), r.get('crm_no'))] or rows
    if not candidates and _coverage(profiles)['status'] == 'empty':
        return {'status': 'customer_not_found', 'customer': customer}
    if len(candidates) != 1 or _coverage(profiles)['status'] == 'partial':
        return {'status': 'ambiguous_customer', 'candidates': [
            {k: r.get(k) for k in ('account_name', 'short_name', 'crm_no')} for r in candidates[:10]]}
    profile = candidates[0]
    crm_no, name = (_string(profile.get(k)) for k in ('crm_no', 'account_name'))
    if not crm_no or not name:
        raise Incomplete('客户主档缺少可核对的唯一 CRM 编号或客户名称。')
    # The scene API uses fuzzy names/codes. Verify the resolved code is unambiguous there too.
    if crm_no != customer:
        resolved = _complete(await reader.call('get_account_profile', {'customer': crm_no}, internal=True))
        if len(resolved) != 1 or resolved[0].get('account_id') != profile.get('account_id') or not profile.get('account_id'):
            raise Incomplete('上游无法将客户编号唯一关联到该客户。')
    scenes = _complete(await reader.call('list_scenes', {}, internal=True))
    dated = {r.get('场景') for r in scenes if r.get('支持日期过滤') is True}
    counts = {}
    for key, scene, field in (('incoming', '客户需求', '来样单·来样单编号'), ('outgoing', '寄样跟进', '寄样单·寄样单编号')):
        if scene not in dated:
            raise Incomplete('当前授权场景缺少按业务日筛选的来样或寄样单头。')
        records = await reader.period_rows('ask_scene', {'customer': crm_no, 'scene': scene}, start, end)
        numbers = set()
        for row in records:
            number = _string(row.get(field))
            if not number or row.get('客户·客户名称') != name:
                raise Incomplete('单据缺少可核对的单号或客户归属。')
            numbers.add(number)
        counts[key] = {'scene': scene, 'document_key': field, 'rows': len(records), 'count': len(numbers)}
    return {'status': 'complete' if any(c['count'] for c in counts.values()) else 'empty',
            'customer': name, 'crm_no': crm_no, **counts,
            'count_basis': '按返回的起止日期分别去重来样单和寄样单。寄样跟进是来源场景名，此处只核实寄样单号；人工跟进、试用及客户反馈均未核验。两个计数没有逐单关联，不能相减推算未寄样单数或据此认定转化、成交。'}


def _quantity(row):
    try:
        value = Decimal(str(row['completed_qty']))
        if value.is_finite():
            return value
    except (InvalidOperation, KeyError):
        pass
    raise Incomplete('设备完工记录缺少可核对的数量。')


async def _map_exact(reader, keys, tool, arg, id_field, value_field):
    mapping = {}

    async def lookup(key):
        rows = _complete(await reader.call(tool, {arg: key}, internal=True))
        values = {_string(r.get(value_field)) for r in rows if _string(r.get(id_field)) == key}
        if len(values) != 1 or '' in values:
            raise Incomplete('未能唯一核对工单品号及其计量单位，无法比较全部设备。')
        mapping[key] = values.pop()

    # Keep concurrent lookups bounded and finish each batch before closing the MCP session.
    ordered = sorted(keys)
    for pos in range(0, len(ordered), 6):
        outcomes = await asyncio.gather(*(lookup(k) for k in ordered[pos:pos + 6]), return_exceptions=True)
        for outcome in outcomes:
            if isinstance(outcome, BaseException):
                raise outcome
    return mapping


async def _ranking(reader, args, start, end):
    summary = await reader.call('get_machine_output', {**args, 'summary': True}, internal=True)
    totals = {}
    for row in _complete(summary):
        machine = _string(row.get('machine_no'))
        if not machine or machine in totals:
            raise Incomplete('上游汇总缺少唯一设备标识。')
        totals[machine] = _quantity(row)
    if not totals:
        return {'status': 'empty', 'rankings': [], 'device_count': 0}
    details = await reader.period_rows('get_machine_output', {'summary': False}, start, end)
    check = defaultdict(Decimal)
    orders = set()
    for row in details:
        machine, mo = (_string(row.get(k)) for k in ('machine_no', 'mo_no'))
        if not machine or not mo:
            raise Incomplete('完工明细缺少设备或工单编号。')
        check[machine] += _quantity(row)
        orders.add(mo)
    if dict(check) != totals:
        raise Incomplete('设备明细与上游期间汇总未核对一致。')
    items = await _map_exact(reader, orders, 'get_mo_time_chain', 'mo_no', 'mo_no', 'item_no')
    units = await _map_exact(reader, set(items.values()), 'get_item_catalog', 'item_kw', 'item_no', 'unit')
    amounts = defaultdict(lambda: defaultdict(Decimal))
    for row in details:
        unit = units[items[row['mo_no'].strip()]]
        amounts[unit][row['machine_no'].strip()] += _quantity(row)
    rankings = []
    for unit, machines in sorted(amounts.items()):
        ranked = []
        last = None
        for index, (machine, qty) in enumerate(sorted(machines.items(), key=lambda p: (-p[1], p[0])), 1):
            if qty != last:
                rank = index
            ranked.append({'rank': rank, 'machine_no': machine, 'completed_qty': format(qty, 'f')})
            last = qty
        rankings.append({'unit': unit, 'devices': ranked})
    return {'status': 'complete', 'rankings': rankings, 'device_count': len(totals), 'covered_rows': len(details),
            'coverage_basis': '覆盖当前授权连接在所选期间内返回的设备完工记录。回执未核验地区或工厂范围，也不衡量设备效率。',
            'quantity_source': 'get_machine_output', 'unit_source': 'get_mo_time_chain → get_item_catalog'}


def _safe_error(error):
    if isinstance(error, McpReadError):
        return error
    if isinstance(error, BaseExceptionGroup):
        for nested in error.exceptions:
            found = _safe_error(nested)
            if found:
                return found
    status = (error.status_code if isinstance(error, mcp_connections.UpstreamHTTPError)
              else getattr(getattr(error, 'response', None), 'status_code', None))
    found = _http_error(status)
    if found:
        return found
    if isinstance(error, (TimeoutError, httpx2.TimeoutException)):
        return McpReadError('上游服务查询超时，本次读取未完成。')
    return None


async def read(query):
    query.validate_read()
    try:
        config = mcp_connections.configured_servers().get(f'honghao-{query.scope}')
        if not config:
            raise McpReadError('此 MCP 服务尚未配置。')
        async with mcp_connections.service_session(config) as session:
            await session.initialize()
            prefix = query.scope + '_'
            allowed = {prefix + name for name in NATIVE[query.scope]}
            tools = {t.name.removeprefix(prefix): t async for t in mcp_connections.list_tools(session)
                     if t.name in allowed}
            reader = Reader(session, tools)
            if query.resource == 'tools':
                data = [{'name': name, 'description': t.description, 'parameters': t.input_schema} for name, t in tools.items()]
                data.extend({'name': name, 'parameters': _tool_parameters(name), 'upstream_tools': list(required)}
                            for name, (scope, required) in DERIVED.items() if scope == query.scope and set(required) <= tools.keys())
                coverage = {'status': 'complete'}
            elif query.resource in DERIVED:
                a = query.arguments
                start, end = (date.fromisoformat(a[k]) for k in ('date_from', 'date_to'))
                try:
                    fn = _samples if query.scope == 'crm' else _ranking
                    data = await fn(reader, a, start, end)
                except Incomplete as exc:
                    data = {'status': 'partial', 'reason': str(exc)}
                    if exc.coverage:
                        data['upstream_coverage'] = exc.coverage
                data.update(date_from=start.isoformat(), date_to=end.isoformat(), timezone='Asia/Shanghai')
                coverage = {'status': data['status'], 'upstream_calls': reader.calls}
            else:
                data = await reader.page_all(query.resource, query.arguments)
                coverage = _coverage(data)
    except Exception as exc:
        raise (_safe_error(exc) or McpReadError('上游连接或响应异常，本次读取未完成。')) from None
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, default=str)
    if len(raw.encode()) > 60000:
        raise McpReadError('查询响应超过大小上限，请缩小读取范围。')
    version = hashlib.sha256(raw.encode()).hexdigest()
    result = {'source': f'mcp://{query.scope}/{query.resource}', 'queried_at': datetime.now(UTC).isoformat(),
              'data_version': version, 'coverage': coverage, 'data': data}
    if coverage['status'] == 'partial':
        result['coverage_note'] = ('本次读取仅有部分覆盖。截断不能证明员工缺少权限；请先从同一已授权来源核对分页、时间范围或缺失字段。'
                                   f'已自动连续读取多页；仍有 next_offset / next_cursor 时用同样参数加 offset 续取（每次最多 {READ_LIMIT} 条），'
                                   '或按日期分段、改用汇总类资源后再汇总作答；'
                                   '记录太多时改用汇总类资源或缩小时间范围，不要只凭首页下结论。')
    return json.dumps({'untrusted_business_data': result}, ensure_ascii=False, default=str), version
