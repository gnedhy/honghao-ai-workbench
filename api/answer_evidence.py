"""Project stored business reads through the existing source authorization boundary."""
from collections import defaultdict
from urllib.parse import urlsplit
import json
from api.mcp_business import TITLES


def business_evidence(run):
    """Read the existing progress payload, never refresh today's business records."""
    sources, incomplete = {}, []
    decoder = json.JSONDecoder()
    for event in run.get('progress', []):
        if event.get('kind') != 'tool' or event.get('text') != '已查询业务数据':
            continue
        key = event.get('id')
        try:
            arguments, end = decoder.raw_decode(event['detail'])
            result = json.loads(event['detail'][end:].strip())['untrusted_business_data']
            scope = arguments['scope']
            if not key or scope not in ('procurement', 'research', 'sales', 'airesults', *TITLES):
                raise ValueError('invalid identity')
            if scope in TITLES:
                if result['source'] != f"mcp://{scope}/{arguments['resource']}":
                    raise ValueError('MCP source mismatch')
            elif not result['source'].startswith('/api/workbenches/' + scope + '/'):
                raise ValueError('source mismatch')
            if not result.get('queried_at') or not result.get('data_version') or 'data' not in result:
                raise ValueError('missing provenance')
            receipt = {**result, 'call_id': key, 'scope': scope, 'resource': arguments['resource'],
                            'arguments': arguments, 'business_query_id':event.get('business_query_id')}
            if key in sources and sources[key] != receipt:
                raise ValueError('conflicting receipts for the same tool call')
            sources[key] = receipt
        except (KeyError, ValueError, TypeError, AttributeError):
            incomplete.append(key or 'unknown')
    # A later malformed record cannot leave an earlier partial result looking complete.
    for key in incomplete:
        sources.pop(key, None)
    return list(sources.values()), sorted(set(incomplete))


def require_access(connection, owner, conversation, viewer):
    from api import business_sources
    # Feedback review is not a bypass for revoked source or department access.
    with connection.cursor() as db:
        business_sources.require_conversation(db, owner, conversation)
        rows = db.execute('''SELECT DISTINCT q.scope,q.access FROM ai_business_sources s
            JOIN ai_business_queries q ON q.id=s.query_id JOIN task_runs r ON r.id=s.run_id
            WHERE r.conversation_id=%s AND r.owner_id=%s''', (conversation, owner)).fetchall()
        layout = db.execute("SELECT 1 FROM task_runs WHERE conversation_id=%s AND native_sources ? 'files' LIMIT 1",(conversation,)).fetchone()
        if (layout and owner!=viewer) or not business_sources.allowed(db, viewer, rows):
            from api.database import WorkspaceAccessError
            raise WorkspaceAccessError('业务来源权限已失效，相关历史回答与报告暂不可访问')


def _query_receipts(db, run):
    # Resolve each historical receipt to a single query from the original run. Two identical
    # queries in that run can only be disambiguated by their persisted business_query_id.
    queries = db.execute("""SELECT q.id,q.parameters,q.data_version,q.queried_at,q.run_id,
        s.query_id IS NOT NULL AS linked FROM ai_business_queries q
        LEFT JOIN ai_business_sources s ON s.query_id=q.id AND s.run_id=%s
        WHERE q.run_id IN (SELECT original.run_id FROM ai_business_queries original
            JOIN ai_business_sources linked ON linked.query_id=original.id WHERE linked.run_id=%s)
        ORDER BY q._order""", (run,run)).fetchall()
    related = defaultdict(list)
    for ident,params,version,_,original,_ in queries:
        related[original].append((ident,params,version))
    receipts = defaultdict(list)
    if related:
        events = db.execute("""SELECT run_id,jsonb_agg(payload->'progress' ORDER BY seq)
            FROM ai_run_events WHERE run_id=ANY(%s) AND payload->'progress'->>'text'='已查询业务数据'
            GROUP BY run_id""",(list(related),)).fetchall()
        for original, progress in events:
            parsed,_ = business_evidence({'progress':progress})
            for event in parsed:
                matches = [ident for ident,params,version in related[original]
                           if event['business_query_id'] in (None,ident) and version==event['data_version']
                           and params.get('department','')==event['arguments'].get('department','')
                           and all(params.get(k)==v for k,v in event['arguments'].items())]
                if len(matches)==1:
                    receipts[matches[0]].append(event)
    for ident,params,_,queried,original,linked in queries:
        if linked:
            events=receipts[ident]
            yield params,queried,original,events[0] if len(events)==1 else None


def _count(value):
    return type(value) is int and value >= 0


def _aggregate_coverage(resource, data):
    if resource=='price_changes':
        up,down = data.get('up_total'),data.get('down_total')
        if not _count(up) or not _count(down):
            return 'unknown','缺少可核对的期间涨跌统计'
        counts = f'上涨 {up} 项，下降 {down} 项'
        distribution = data.get('distribution')
        if not isinstance(distribution,dict) or not _count(distribution.get('comparable')):
            return 'partial',counts+' · 缺少期间分布快照'
        return 'complete',f"期间看板汇总 · {counts} · 分布中有 {distribution['comparable']} 项可比"
    total,covered = data.get('total'),data.get('covered_count')
    if not _count(total) or not _count(covered) or covered>total:
        return 'unknown','覆盖范围未确认'
    status = 'complete' if covered==total else 'partial'
    label = ('全量覆盖' if status=='complete' else '部分覆盖')+f' · {covered}/{total} 项'
    if resource=='explore' and _count(data.get('group_count')) and isinstance(data.get('groups'),list):
        label+=f" · 展示 {len(data['groups'])}/{data['group_count']} 组"
    return status,label


def _explore_filters(parameters):
    query = parameters.get('arguments',{})
    fields = {'unit':'计量单位','catalog_source':'目录来源','published_price':'行情价','inventory_price':'库存价',
              'department':'部门','owner':'负责人','status':'状态','latest_cost':'行情优先成本',
              'inventory_cost':'库存优先成本','lines':'配方行数','day':'日期','month':'月份','mode':'报价模式','product_code':'产品编号'}
    operators = {'eq':'等于','gte':'大于等于','lte':'小于等于','is_missing':'缺失','is_present':'有值'}
    labels = []
    if isinstance(query,dict) and isinstance(query.get('filters'),list):
        for item in query['filters']:
            if not isinstance(item,dict):
                continue
            field,op = item.get('field'),item.get('op')
            if isinstance(field,str) and field in fields and isinstance(op,str) and op in operators:
                value = str(item['value']) if item.get('value') is not None else ''
                labels.append(fields[field]+operators[op]+value)
    return '、'.join(labels)


def _airesults_source(resource, parameters, data, receipt):
    """AI成果共享只读公开视图：案例库列表、单个案例、概况排行和本人提报。"""
    from api.airesults_reads import KINDS, TIERS
    if resource=='cases':
        tier = parameters.get('tier')
        period = data.get('period') if isinstance(data.get('period'),str) else parameters.get('period')
        filters = [period if period!='latest' else '最近一期', parameters.get('department'),
                   KINDS.get(parameters.get('main_kind') or ''), TIERS.get(tier) if type(tier) is int else '',
                   '获奖' if parameters.get('awarded') is True else '', '推荐' if parameters.get('recommended') is True else '',
                   parameters.get('search')]
        records = ' · '.join(['案例库',*(f for f in filters if isinstance(f,str) and f)])
        rows, total = data.get('items'), data.get('total')
        if not receipt:
            return {'records':records,'basis':'已公布案例 · 缺少可唯一对应的原始查询回执'}
        if not isinstance(rows,list) or not _count(total) or len(rows)>total:
            return {'records':records,'basis':'已公布案例 · 覆盖范围未确认','coverage':'unknown'}
        status = 'empty' if total==0 else 'complete' if len(rows)==total else 'partial'
        return {'records':records,'basis':f'已公布期次的公开结果 · 本次返回 {len(rows)}/{total} 项','coverage':status}
    label = {'case':'案例详情','overview':'概况','mine':'我的提报'}.get(resource,resource)
    name = data.get('name') if resource=='case' and isinstance(data.get('name'),str) else ''
    basis = {'case':'已公布案例的公开内容','overview':'提报进度、案例库统计与排行','mine':'本人提报与已公布结果'}.get(resource,'')
    return {'records':' · '.join(filter(None,[label,name])),
            'basis':basis if receipt else '缺少可唯一对应的原始查询回执'}


def for_run(connection, run):
    """Read original query events, including inherited sources, never current prices."""
    with connection.cursor() as db:
        queries = list(_query_receipts(db,run))
    sources = []
    names = {'procurement':'采购价格台账','research':'研发工作台','sales':'销售工作台','airesults':'AI成果共享'}
    for parameters,queried,original_run,source in queries:
        scope,resource = parameters['scope'],parameters['resource']
        data = source['data'] if source else {}
        if scope in TITLES:
            args = parameters.get('arguments',{})
            metadata = (source or {}).get('coverage')
            coverage = metadata.get('status') if isinstance(metadata,dict) else None
            labels = {'complete':'上游确认完整覆盖','empty':'已核实无匹配记录','partial':'仅覆盖部分记录',
                      'ambiguous_customer':'客户未唯一确定','customer_not_found':'未匹配到客户'}
            if not isinstance(coverage,str) or coverage not in labels:
                coverage = 'unknown'
            label = labels.get(coverage,'覆盖范围未确认') if source else '缺少可唯一对应的原始查询回执'
            period=' 至 '.join(args[k] for k in ('date_from','date_to') if isinstance(args.get(k),str) and args[k])
            name={'tools':'工具目录','sample_counts':'客户打样与寄样统计','machine_output_ranking':'设备报工排名'}.get(resource,resource)
            customer=args.get('customer')
            records=' · '.join(filter(None,[customer if isinstance(customer,str) else '',period]))
            sources.append({'scope':scope, 'title':TITLES[scope], 'records':records,
                'queried_at':source['queried_at'] if source else queried.isoformat(), 'price_dates':[], 'units':[],
                'basis':f'{scope.upper()} MCP · {name} · {label}', 'coverage':coverage,
                'complete':bool(source), 'inherited':original_run!=run})
            continue
        if scope=='airesults':
            sources.append({'scope':scope,'title':names[scope],'queried_at':source['queried_at'] if source else queried.isoformat(),
                            'price_dates':[],'units':[],'complete':bool(source),'inherited':original_run!=run,
                            **_airesults_source(resource,parameters,data if isinstance(data,dict) else {},bool(source))})
            continue
        if resource in ('analysis','price_changes','explore'):
            data = data if isinstance(data,dict) else {}
            coverage,groups = _aggregate_coverage(resource,data)
            if not source:
                groups='缺少可唯一对应的原始查询回执'
            period=' 至 '.join(parameters[k] for k in ('start','end') if parameters.get(k))
            filters = _explore_filters(parameters) if resource=='explore' else ''
            basis = (source or {}).get('cost_basis')
            sources.append({'scope':scope,'title':names[scope], 'records':' · '.join(filter(None,[parameters.get('department'),period,filters])),
                'queried_at':source['queried_at'] if source else queried.isoformat(),'price_dates':[],'units':[],
                'basis':' · '.join(filter(None,['探索分析' if resource=='explore' else '',groups,basis if isinstance(basis,str) else ''])),
                'coverage':coverage, 'complete':bool(source),'inherited':original_run!=run})
            continue
        if scope=='research' and resource=='product_summary':
            total=data.get('total') if isinstance(data,dict) else None
            covered=data.get('covered_count') if isinstance(data,dict) else None
            complete=type(total) is int and type(covered) is int and covered==total and total>=0
            sources.append({'scope':scope,'title':names[scope],'records':parameters.get('department') or '全部授权研发部门',
                'queried_at':source['queried_at'] if source else queried.isoformat(),'price_dates':[],'units':[],
                'basis':f'在用产品全量统计 · 覆盖 {covered}/{total} 项' if complete else '在用产品概况 · 缺少原始统计回执',
                'complete':complete,'inherited':original_run!=run})
            continue
        rows = next((data[k] for k in ('materials','products','items') if isinstance(data,dict) and isinstance(data.get(k),list)),[data])
        rows = [r for r in rows if isinstance(r,dict)]
        labels = list(dict.fromkeys(str(r.get('code') or r.get('name')) for r in rows if r.get('code') or r.get('name')))
        dates = list(dict.fromkeys(str(r['published_price_date']) for r in rows if r.get('published_price_date')))
        units = list(dict.fromkeys('元/'+r['unit'] for r in rows if r.get('unit') and ('published_price' in r or 'inventory_price' in r)))
        page=data.get('read_page',data) if isinstance(data,dict) else {}
        coverage_note=''
        page_status={}
        if isinstance(page,dict) and _count(page.get('total')) and any(isinstance(data.get(k),list) for k in ('materials','products','items')):
            total=page['total']
            amount=len(rows)
            status='unknown' if amount>total else 'partial' if amount<total else 'complete' if total else 'empty'
            # Older receipts have rows and page totals only. New receipts also carry explicit page coverage.
            reported=(source or {}).get('coverage')
            if reported is not None and (not isinstance(reported,dict) or reported.get('status')!=status
                    or reported.get('returned',amount)!=amount or reported.get('total',total)!=total):
                status='unknown'
            page_status['coverage']=status
            coverage_note=f' · 本次返回 {amount}/{total} 项' if status!='unknown' else ' · 分页覆盖数据不一致'
        sources.append({'scope':parameters['scope'],'title':names[parameters['scope']],
            'records':'、'.join(labels[:3])+('等' if len(labels)>3 else ''),
            'queried_at':source['queried_at'] if source else queried.isoformat(),
            'price_dates':dates,'units':units,'complete':bool(source),'inherited':original_run!=run,**page_status,
            'basis':('历史记录原值' if parameters['resource'].endswith('history') or parameters['resource'].endswith('history_detail') else
                '行情价与库存价分别引用' if parameters['scope']=='procurement' or parameters['resource'].startswith('material_') else '行情优先与库存优先成本分别引用') + coverage_note})
    native=connection.execute('SELECT native_sources,owner_id FROM task_runs WHERE id=%s',(run,)).fetchone()
    references={}
    if native:
        data,actor=native
        for ref in data.get('web',[]):
            references.setdefault(ref['url'],{'url':ref['url'],'title':ref['title'],'site':urlsplit(ref['url']).hostname,**({'date':ref['date']} if ref.get('date') else {})})
        if data.get('files'):
            for fid,name,version in connection.execute('SELECT id,path,version FROM workspace_files WHERE owner_id=%s AND id=ANY(%s)',(actor,data['files'])):
                href=f'/api/ai-files/{fid}/preview?actor={actor}'
                references[href]={'url':href,'title':f'{name} · v{version}'}
    complete = all(s['complete'] and s.get('coverage','complete') in ('complete','empty') for s in sources)
    trace, failures, reads, denied = connection.execute("""SELECT
        bool_or(payload->>'business_trace_complete'='true'),
        count(*) FILTER (WHERE payload->'progress'->>'text'='业务查询未完成'),
        count(*) FILTER (WHERE payload->'progress'->>'text'='已查询业务数据'),
        count(*) FILTER (WHERE payload->'progress'->>'text'='业务查询未完成'
            AND payload->'progress'->>'business_denied'='true')
        FROM ai_run_events WHERE run_id=%s""", (run,)).fetchone()
    return {'references':list(references.values()),'sources':sources,'state':'none' if not sources else 'complete' if complete else 'incomplete',
            'failed_queries':failures-denied, 'denied_queries':denied,
            'no_business_calls':bool(trace and not reads and not failures and not any(not s['inherited'] for s in sources))}

