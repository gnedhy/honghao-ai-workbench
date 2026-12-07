"""Bounded, read-only exploration of named workbench projections on isolated instances."""
from datetime import date
from decimal import Decimal, InvalidOperation
import os
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from psycopg.types.json import Jsonb

from api import business_sources
from api.database import WorkspaceAccessError
from api.postgres import transaction
from api.procurement import ProcurementStore
from api.procurement_catalog_reads import current, daily
from api.research import digest
from api.research_reads import ledger_source
from api.sales_reads import SCOPE


# These names are columns in our server-owned projections. Every identifier that
# reaches a generated statement is picked from these mappings after validation.
FIELDS = {
    'procurement': {'unit': 'text', 'catalog_source': 'text',
                    'published_price': 'number', 'inventory_price': 'number'},
    'research': {'department': 'text', 'owner': 'text', 'status': 'text',
                 'latest_cost': 'number', 'inventory_cost': 'number', 'lines': 'number'},
    'sales': {'day': 'date', 'month': 'text', 'mode': 'text', 'status': 'text', 'product_code': 'text'},
}
SCOPES = tuple(FIELDS)
PATHS = {
    'procurement': '/api/workbenches/procurement/overview?read_mode=ledger',
    'research': '/api/workbenches/research/pages/products',
    'sales': '/api/workbenches/sales/read/pages/records',
}
BASIS = {
    'procurement': '当前在用原料；行情取正式发布价，库存取台账库存价，按指定计量单位比较，均价按原料等权计算。'
                   '单价差用于安排复核。预算或结算影响金额另需数量和合同口径；库存价须核对库存计价依据。',
    'research': '当前账号可见在用产品；行情优先与库存优先成本按台账两位小数计，单位元/kg。lines 为配方行数。',
    'sales': '当前账号可见批次的已保存产品报价版本，每条版本记录计一次，时间按 UTC 创建日，状态取当前值。采用不代表成交。',
}
_GUIDE = (
    '已有正式指标无法回答时，使用同一工作台的 resource="explore"。外层恰有 scope、resource、arguments 三项。'
    '部门条件也放在 arguments.filters 中；arguments.group_by 为数组，单个维度也使用数组。'
    '在 arguments 内按需组合 group_by（最多两个维度）、filters（最多四个 AND 条件）、aggregate（count/avg/min/max）、'
    'measure（数值字段，仅 avg/min/max 使用）、order（asc/desc 按聚合值排序）及 limit（1–20）。'
    '每条筛选为 {field,op,value}；eq 可用于全部字段，gte/lte 用于数值或日期，is_missing/is_present 省略 value。'
    'count 为匹配记录数。数值聚合排除空值，各组 matched_count 和 contributing_count 分别为匹配数和参与计算数。'
    '结果标记 exploratory，按返回的口径和覆盖答复；用户只要汇总时，聚合成功即可用返回的各组结果作答。'
)
_VIEW_GUIDES = {
    'procurement': '采购维度 unit/catalog_source，数值 published_price/inventory_price；金额比较与聚合须用 unit 等值筛选。',
    'research': '研发视图已限定全部可见在用产品。在用产品直接查此视图；status 仅表示核算状态 '
                'ready/missing/updating/failed。其他维度 department/owner，数值 latest_cost/inventory_cost/lines（配方行数）。',
    'sales': '销售维度 day（YYYY-MM-DD）/month（YYYY-MM）/mode/status/product_code；status 取 active、'
             'superseded、void，仅统计已保存报价版本数。',
}


def guide_for(scopes):
    scopes = [scope for scope in scopes if scope in _VIEW_GUIDES]
    if not scopes:
        return ''
    examples = {'procurement': 'unit', 'research': 'department', 'sales': 'month'}
    first = scopes[0]
    example = (' 调用示例 {"scope":"' + first + '","resource":"explore","arguments":{"group_by":["'
               + examples[first] + '"],"aggregate":"count","limit":5}}。')
    return _GUIDE + ''.join(_VIEW_GUIDES[scope] for scope in scopes) + example


def enabled(settings):
    return (os.environ.get('HONGHAO_BUSINESS_EXPLORE') == '1'
            and settings.environment == 'test' and settings.database_environment in ('test', 'acceptance'))


class Filter(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    field: str = Field(min_length=1, max_length=32)
    op: Literal['eq', 'gte', 'lte', 'is_missing', 'is_present']
    value: str | int | float | None = None

    def parameter(self, kind):
        if self.op in ('is_missing', 'is_present'):
            if self.value is not None:
                raise ValueError('空值筛选不接受比较值')
            return None
        if self.value is None or len(str(self.value)) > 200:
            raise ValueError('请指定有效的筛选值')
        if kind == 'number':
            try:
                number = Decimal(str(self.value))
            except InvalidOperation:
                raise ValueError('数值筛选需要有限的十进制数') from None
            if not number.is_finite() or abs(number.as_tuple().exponent) > 50 or number.adjusted() > 50:
                raise ValueError('数值超出查询范围')
            return number
        if not isinstance(self.value, str) or not self.value.strip() or '\x00' in self.value:
            raise ValueError('文本和日期筛选需要非空字符串')
        if kind == 'date':
            day = date.fromisoformat(self.value)
            if day.isoformat() != self.value:
                raise ValueError('日期需采用 YYYY-MM-DD')
            return day
        if self.op != 'eq':
            raise ValueError('文本字段仅支持等值或空值筛选')
        return self.value


class Query(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    scope: Literal['procurement', 'research', 'sales']
    group_by: list[str] = Field(default_factory=list, max_length=2)
    aggregate: Literal['count', 'avg', 'min', 'max'] = 'count'
    measure: str = Field(default='', max_length=32)
    filters: list[Filter] = Field(default_factory=list, max_length=4)
    order: Literal['asc', 'desc'] = 'desc'
    limit: int = Field(default=10, ge=1, le=20)

    @property
    def resource(self):
        return 'explore'

    @model_validator(mode='after')
    def validate_view(self):
        fields = FIELDS[self.scope]
        if len(set(self.group_by)) != len(self.group_by) or any(
                name not in fields or fields[name] == 'number' for name in self.group_by):
            raise ValueError('分组仅可使用当前视图的不同维度')
        if self.aggregate == 'count':
            if self.measure:
                raise ValueError('记录计数不接受数值字段')
        elif fields.get(self.measure) != 'number':
            raise ValueError('数值聚合需要当前视图的数值字段')
        compare_numbers = bool(self.measure)
        for condition in self.filters:
            if condition.field not in fields:
                raise ValueError('筛选字段不属于当前视图')
            value = condition.parameter(fields[condition.field])
            if condition.field == 'status' and value is not None:
                states = {'research': ('ready', 'missing', 'updating', 'failed'),
                          'sales': ('active', 'superseded', 'void')}[self.scope]
                if value not in states:
                    raise ValueError(_VIEW_GUIDES[self.scope])
            if fields[condition.field] == 'number' and value is not None:
                compare_numbers = True
        if self.scope == 'procurement' and compare_numbers and not any(
                f.field == 'unit' and f.op == 'eq' for f in self.filters):
            raise ValueError('采购价格比较和聚合需要指定相同计量单位')
        return self


# An inline schema embeds cleanly inside the existing business_query tool.
ARGUMENTS_SCHEMA = Query.model_json_schema()
ARGUMENTS_SCHEMA['properties'].pop('scope')
ARGUMENTS_SCHEMA.pop('required')
ARGUMENTS_SCHEMA['properties']['filters']['items'] = ARGUMENTS_SCHEMA.pop('$defs')['Filter']


def _projection(db, settings, actor, access, query):
    if query.scope == 'research':
        source, params, research_access, pending = ledger_source(db, actor, 'products')
        for f in query.filters:
            if f.field == 'department' and f.op == 'eq' and not research_access.admin:
                if f.value not in {d['name'] for d in research_access.departments.values()}:
                    raise WorkspaceAccessError('指定研发部门不可查询')
        return (source + """, explore_data AS (
            SELECT COALESCE(row->>'department','研发五部') AS department,
                   NULLIF(row->>'owner','') AS owner, NULLIF(row->>'status','') AS status,
                   round((row->>'latest_cost')::numeric,2) AS latest_cost,
                   round((row->>'inventory_cost')::numeric,2) AS inventory_cost,
                   (row->>'lines')::int AS lines FROM rows) """, params, {'pending': bool(pending)})
    if query.scope == 'sales':
        return ("""WITH explore_data AS (
            SELECT left(r.created_at,10)::date AS day, left(r.created_at,7) AS month,
                   r.summary_payload::jsonb->>'mode' AS mode, r.status,
                   r.summary_payload::jsonb#>>'{item,product,code}' AS product_code
            FROM sales_records r JOIN sales_batches b ON b.id=r.batch_id WHERE """ + SCOPE + ') ',
                [actor, access['admin']], {'visibility': 'all_visible' if access['admin'] else 'own_batches'})
    ledger = current(ProcurementStore(settings.database_url))
    materials = [
        {'unit': (row.get('unit') or '').strip() or None,
         'catalog_source': (row.get('inventory_source') or {}).get('catalog_source', '采购维护'),
         'published_price': row.get('published_price'), 'inventory_price': row.get('inventory_price')}
        for row in ledger['materials'] if daily(row)
    ]
    batch = next(iter(ledger['batches']), None)
    period = {key: batch[key] for key in ('version', 'price_date', 'published_at')} if batch else None
    return ("""WITH explore_data AS (
        SELECT * FROM jsonb_to_recordset(%s::jsonb) AS m(
            unit text, catalog_source text, published_price numeric, inventory_price numeric)) """,
            [Jsonb(materials)], {'formal_period': period})


def _aggregate(db, source, params, query):
    fields = {name: name for name in FIELDS[query.scope]}
    operators = {'eq': '=', 'gte': '>=', 'lte': '<=', 'is_missing': 'IS NULL', 'is_present': 'IS NOT NULL'}
    clauses = []
    for f in query.filters:
        comparison = fields[f.field] + ' ' + operators[f.op]
        parameter = f.parameter(FIELDS[query.scope][f.field])
        if parameter is not None:
            comparison += ' %s'
            params.append(parameter)
        clauses.append(comparison)
    where = ' WHERE ' + ' AND '.join(clauses) if clauses else ''
    dimensions = [fields[name] for name in query.group_by]
    names = ', '.join(dimensions)
    grouping = ' GROUP BY ' + names if dimensions else ''
    prefix = names + ', ' if dimensions else ''
    suffix = ', ' + names if dimensions else ''
    operand = fields[query.measure] if query.measure else '*'
    aggregate = {'count': 'count', 'avg': 'avg', 'min': 'min', 'max': 'max'}[query.aggregate]
    direction = {'asc': 'ASC', 'desc': 'DESC'}[query.order]
    statement = source + f""", grouped AS (
        SELECT {prefix}count(*) AS matched_count, count({operand}) AS contributing_count,
               {aggregate}({operand}) AS value FROM explore_data{where}{grouping})
        SELECT {prefix}matched_count, contributing_count, value,
               sum(matched_count) OVER (), count(*) OVER ()
        FROM grouped ORDER BY value {direction} NULLS LAST{suffix} LIMIT %s"""
    records = db.execute(statement, [*params, query.limit]).fetchall()
    groups = []
    for record in records:
        matched, contributing, value = record[-5:-2]
        groups.append(dict(dimensions=dict(zip(dimensions, record[:-5], strict=True)), matched_count=matched,
                           contributing_count=contributing, value=format(value, 'f') if isinstance(value, Decimal) else value))
    return dict(covered_count=int(records[0][-2]) if records else 0, group_count=records[0][-1] if records else 0,
                groups=groups)


def read(settings, actor, query):
    if not enabled(settings):
        raise WorkspaceAccessError('当前实例未启用隔离探索')
    if settings.module_modes['workbench'] != 'active' or settings.workbench_modes[query.scope] != 'active':
        raise WorkspaceAccessError('业务工作台尚未启用')
    with transaction(settings.database_url) as db:
        # Enforce the actual database identity even if an instance is misconfigured.
        if db.execute('SELECT environment FROM honghao_meta.database_identity').fetchall() != [(settings.database_environment,)]:
            raise WorkspaceAccessError('数据库环境与隔离探索设置不一致')
        access = business_sources.access(db, actor, query.scope)
        source, params, metadata = _projection(db, settings, actor, access, query)
        summary = _aggregate(db, source, params, query)
    # Native date dimensions and exact NUMERIC aggregates must remain JSON-safe.
    for group in summary['groups']:
        for key, value in group['dimensions'].items():
            if isinstance(value, date):
                group['dimensions'][key] = value.isoformat()
    data = dict(classification='exploratory', query=query.model_dump(), total=summary['covered_count'],
                **metadata, **summary)
    path = PATHS[query.scope]
    return dict(data=data, source=path, sources=[path], reference='current', data_version=digest(data),
                cost_basis=BASIS[query.scope])
