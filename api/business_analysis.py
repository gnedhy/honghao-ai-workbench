"""Read-only aggregate views of the official, permission-scoped workbench ledgers."""
from collections import defaultdict
from decimal import Decimal
from urllib.parse import urlencode

from api import business_sources
from api.database import WorkspaceAccessError
from api.postgres import transaction
from api.procurement import ProcurementStore
from api.procurement_catalog_reads import code_key, current, daily, distribution, movers
from api.research import digest
from api.research_reads import ledger_source
from api.sales_reads import SCOPE, bounds


def procurement_projection(ledger, limit):
    groups = defaultdict(list)
    for row in ledger['materials']:
        if daily(row):
            groups[(row.get('unit') or '').strip()].append(row)

    result = []
    for unit, rows in sorted(groups.items()):
        counts = dict(comparable=0, missing_market_only=0, missing_inventory_only=0,
                      missing_both=0, missing_unit_with_both_prices=0,
                      market_higher=0, inventory_higher=0, equal=0)
        gaps = []
        missing = []
        for row in rows:
            market, inventory = row.get('published_price'), row.get('inventory_price')
            if market is None or inventory is None:
                missing.append({'code':row['code'], 'market_missing':market is None, 'inventory_missing':inventory is None})
            if market is None and inventory is None:
                counts['missing_both'] += 1
            elif market is None:
                counts['missing_market_only'] += 1
            elif inventory is None:
                counts['missing_inventory_only'] += 1
            elif not unit:
                counts['missing_unit_with_both_prices'] += 1
            else:
                gap = Decimal(market) - Decimal(inventory)
                counts['comparable'] += 1
                counts['market_higher' if gap > 0 else 'inventory_higher' if gap < 0 else 'equal'] += 1
                if gap:
                    gaps.append((gap, row))
        gaps.sort(key=lambda pair: (-abs(pair[0]), code_key(pair[1]['code']), pair[1]['id']))
        top = [dict(id=row['id'], code=row['code'], name=row['name'],
                    published_price=row['published_price'], inventory_price=row['inventory_price'],
                    gap=format(gap, 'f'), published_price_date=row.get('published_price_date'))
               for gap, row in gaps[:limit]]
        both_prices = counts['comparable'] + counts['missing_unit_with_both_prices']
        price_coverage = (
            f"两价齐全 {both_prices} 种，仅缺行情价 {counts['missing_market_only']} 种，"
            f"仅缺库存价 {counts['missing_inventory_only']} 种，两价均缺 {counts['missing_both']} 种"
        )
        result.append(dict(unit=unit or None, price_unit='元/' + unit if unit else None,
                           total=len(rows), **counts, price_coverage=price_coverage, gap_count=len(gaps), top=top,
                           missing_examples=sorted(missing,key=lambda m:code_key(m['code']))[:limit]))
    total = sum(group['total'] for group in result)
    batch = next(iter(ledger['batches']), None)
    period = {key: batch[key] for key in ('version', 'price_date', 'published_at')} if batch else None
    return dict(total=total, covered_count=total, formal_period=period,
                groups=result, limit_per_unit=limit)


def sales_projection(db, actor, admin, start, end, limit):
    bounds(start, end)
    where = [SCOPE]
    params = [actor, admin]
    if start:
        where.append('r.created_at >= %s')
        params.append(start)
    if end:
        where.append('r.created_at < %s')
        params.append(end + 'T99')
    filters = ' AND '.join(where)
    # Use event dates for both streams. A saved calculation can include multiple products,
    # and an adopted item can be revised or voided after its creation.
    source = f"""
        WITH trials AS MATERIALIZED (
          SELECT r.id, r.batch_id, r.payload::jsonb AS payload
          FROM sales_trials r JOIN sales_batches b ON b.id=r.batch_id WHERE {filters}
        ), records AS MATERIALIZED (
          SELECT r.id, r.batch_id, r.product_id, r.status, r.summary_payload::jsonb AS payload
          FROM sales_records r JOIN sales_batches b ON b.id=r.batch_id WHERE {filters}
        ), events AS (
          SELECT i->>'product_id' AS product_id, i#>>'{{product,code}}' AS code, t.batch_id,
                 t.id AS trial_id, NULL::text AS record_id, NULL::text AS status
          FROM trials t CROSS JOIN LATERAL jsonb_array_elements(t.payload->'items') i
          UNION ALL
          SELECT product_id, payload#>>'{{item,product,code}}', batch_id, NULL, id, status FROM records
        ), products AS (
          SELECT product_id, max(code) AS code, count(trial_id) AS trial_items,
                 count(DISTINCT batch_id) FILTER (WHERE trial_id IS NOT NULL) AS trial_batches,
                 count(record_id) AS adoption_records,
                 count(*) FILTER (WHERE status='active') AS active_records,
                 count(*) FILTER (WHERE status='superseded') AS superseded_records,
                 count(*) FILTER (WHERE status='void') AS void_records
          FROM events GROUP BY product_id
        )
        SELECT (SELECT count(*) FROM trials), (SELECT count(*) FROM records), count(*),
               COALESCE(sum(trial_items),0)::bigint, COALESCE(sum(active_records),0)::bigint,
               COALESCE(sum(superseded_records),0)::bigint, COALESCE(sum(void_records),0)::bigint,
               (SELECT count(DISTINCT batch_id) FROM trials),
               (SELECT count(DISTINCT batch_id) FROM records),
               (SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY trial_batches DESC, adoption_records DESC, product_id),'[]')
                FROM (SELECT * FROM products ORDER BY trial_batches DESC, adoption_records DESC, product_id LIMIT %s) p)
        FROM products
    """
    keys = ('trials', 'adoption_records', 'products', 'trial_items', 'active_records',
            'superseded_records', 'void_records', 'trial_batches', 'adoption_batches', 'top')
    values = dict(zip(keys, db.execute(source, [*params, *params, limit]).fetchone(), strict=True))
    return dict(start=start or None, end=end or None, scope='all_visible' if admin else 'own_batches',
                total=values['products'], covered_count=values['products'], limit=limit, **values)


def research_projection(db, actor, department, group_by, limit):
    source, params, access, pending = ledger_source(db, actor, 'products')
    where = ''
    if department:
        match = db.execute("""SELECT id FROM organization_departments WHERE parent_id IS NULL
            AND (name LIKE '研发%%' OR name='浙江实验室') AND name=%s""", (department,)).fetchone()
        if not match or (not access.admin and match[0] not in access.departments):
            raise WorkspaceAccessError('指定研发部门不可查询')
        where = " WHERE COALESCE(row->>'department','研发五部')=%s"
        params.append(department)
    dimension = {'': 'NULL::text', 'none': 'NULL::text',
                 'owner': "NULLIF(row->>'owner','')",
                 'department': "COALESCE(row->>'department','研发五部')"}[group_by]
    priced = source + f""", priced AS MATERIALIZED (
        SELECT row->>'id' AS id, row->>'name' AS name, {dimension} AS label,
               row->>'latest_cost' AS latest_cost, row->>'inventory_cost' AS inventory_cost,
               round((row->>'latest_cost')::numeric,2) AS latest,
               round((row->>'inventory_cost')::numeric,2) AS inventory FROM rows {where}
    ) """
    tally = """count(*) AS total,
        count(*) FILTER (WHERE latest>inventory) AS market_higher,
        count(*) FILTER (WHERE latest<inventory) AS inventory_higher,
        count(*) FILTER (WHERE latest=inventory) AS equal,
        count(*) FILTER (WHERE latest IS NULL AND inventory IS NOT NULL) AS missing_market_only,
        count(*) FILTER (WHERE inventory IS NULL AND latest IS NOT NULL) AS missing_inventory_only,
        count(*) FILTER (WHERE latest IS NULL AND inventory IS NULL) AS missing_both"""
    # Bucket using numeric costs before display rounding. The last element records missing costs.
    for column in ('latest_cost', 'inventory_cost'):
        bucket = f"width_bucket({column}::numeric, ARRAY[5,10,20,50,100]::numeric[])"
        bins = [f"count(*) FILTER (WHERE {bucket}={i})" for i in range(6)]
        bins.append(f"count(*) FILTER (WHERE {column} IS NULL)")
        tally += f", ARRAY[{','.join(bins)}] AS {column}_bands"
    grouped = group_by in ('owner', 'department')
    group_clause = ' GROUP BY GROUPING SETS ((),(label))' if grouped else ''
    group_fields = 'grouping(label) AS overall, label' if grouped else '1 AS overall, NULL::text AS label'
    sql = priced + f""", counts AS (
         SELECT {group_fields}, {tally} FROM priced {group_clause}
       ), largest AS (
         SELECT id,name,latest_cost,inventory_cost,latest::text AS latest_display,inventory::text AS inventory_display,
                (latest-inventory)::text AS gap FROM priced WHERE latest<>inventory
         ORDER BY abs(latest-inventory) DESC,research_natural(name),id LIMIT %s
       )
       SELECT (SELECT to_jsonb(c)-'overall'-'label' FROM counts c WHERE overall=1),
              (SELECT count(*) FROM counts WHERE overall=0),
              (SELECT COALESCE(jsonb_agg(to_jsonb(g)-'overall' ORDER BY total DESC,label NULLS LAST),'[]')
               FROM (SELECT * FROM counts WHERE overall=0 ORDER BY total DESC,label NULLS LAST LIMIT %s) g),
              (SELECT COALESCE(jsonb_agg(to_jsonb(p) ORDER BY abs(gap::numeric) DESC,research_natural(name),id),'[]')
               FROM largest p)"""
    counts, group_count, groups, top = db.execute(sql, [*params, limit, limit]).fetchone()
    return dict(department=department or None, group_by=group_by if grouped else None,
                total=counts['total'], covered_count=counts['total'], pending=bool(pending),
                bands=['<5','[5,10)','[10,20)','[20,50)','[50,100)','≥100','缺值'],
                counts=counts, group_count=group_count, groups=groups, top=top,
                gap_count=counts['market_higher'] + counts['inventory_higher'],
                price_unit='元/kg', limit=limit)


def read(settings, actor, query):
    scope = query.scope
    if settings.module_modes['workbench'] != 'active' or settings.workbench_modes[scope] != 'active':
        raise WorkspaceAccessError('业务工作台尚未启用')
    with transaction(settings.database_url) as db:
        access = business_sources.access(db, actor, scope)
        if scope == 'procurement':
            store = ProcurementStore(settings.database_url)
            if getattr(query, 'resource', '') == 'price_changes':
                changes = movers(store, query.start, query.end)
                counts = distribution(store, query.start, query.end)
                top_rows = changes['up'][:query.limit] + changes['down'][:query.limit]
                # The dashboard returns code and price only. Labels must come from the same frozen batch.
                labels = {(batch, mid): (name, unit) for batch, mid, name, unit in db.execute(
                    """SELECT p.batch_id,p.material_id,p.name,p.unit FROM procurement_price_batch_items p
                       JOIN unnest(%s::text[], %s::text[]) k(batch_id,material_id) USING(batch_id,material_id)""",
                    ([r['batchId'] for r in top_rows], [r['materialId'] for r in top_rows]))}
                def leaders(direction):
                    return [dict(code=r['item']['code'], name=labels[r['batchId'],r['materialId']][0],
                                 unit=labels[r['batchId'],r['materialId']][1],
                                 date=r['date'], prior_date=r['previousDate'], price=r['item']['latest_price'],
                                 prior_price=r['previous'], change_percent=r['changePercent'])
                            for r in changes[direction][:query.limit]]
                data = dict(start=query.start, end=query.end, up=leaders('up'), down=leaders('down'),
                            up_total=changes['up_total'], down_total=changes['down_total'], distribution=counts)
                source = '/api/workbenches/procurement/dashboard-summary?' + urlencode({'start':query.start,'end':query.end,'kind':'movers'})
                basis = '沿用采购看板期间正式行情涨跌口径。按可比记录统计；分布为空表示缺少期间快照。'
            else:
                data = procurement_projection(current(store), query.limit)
                source = '/api/workbenches/procurement/overview?read_mode=ledger'
                basis = ('当前在用原料的正式行情价减库存价，按相同计量单位分别比较，组内按非零价差绝对值降序。'
                         '每个单位的四类价格计数互斥，合计等于该组原料数，按各组价格完整性小计原值引用；零价有效，缺少单位的原料单列。'
                         '单价差只用于筛选复核对象。影响金额还需相应数量和敞口，结算须核实合同条款。两种价格用途不同，不能据其价差判断记账错误、覆盖库存价或决定结算价。')
            sources = [source]
        elif scope == 'research':
            data = research_projection(db, actor, query.department, query.group_by or '', query.limit)
            source = '/api/workbenches/research/pages/products'
            if query.department:
                source += '?' + urlencode({'department': query.department})
            basis = '当前范围内全部在用产品。两种成本分别按原值分为六档，左闭右开，缺值单列、零归首档，单位元/kg。价格差按台账两位小数展示值比较。pending 表示核算更新中。'
            sources = [source]
        elif scope == 'sales':
            data = sales_projection(db, actor, access['admin'], query.start, query.end, query.limit)
            args = urlencode({k: v for k, v in [('start', query.start), ('end', query.end)] if v})
            path = '/api/workbenches/sales/read/pages/'
            sources = [path + kind + ('?' + args if args else '') for kind in ('trials', 'records')]
            source = sources[0]
            basis = '按可见批次和各事件的记录日期（UTC，含首尾日）。trials 为试算次数，trial_items 为所含产品累计项次；adoption_records 按曾采用的产品版本计，另列当前有效、被替代和作废数。产品按去重试算批次数、采用记录数降序。采用仅代表保存报价。期间为零只说明该期间未见采用，不能推断历史上从未采用。'
            if not data['products'] and (query.start or query.end):
                basis += '所选期间、可见范围的全量统计已完成，试算和采用均为零，没有可供排名的产品。'
        else:
            raise ValueError('不支持该工作台分析')
    return dict(data=data, source=source, sources=sources, data_version=digest([scope, data]),
                reference='current', cost_basis=basis)
