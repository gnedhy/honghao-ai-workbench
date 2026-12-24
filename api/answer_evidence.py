"""Project stored business reads through the existing source authorization boundary."""
from collections import defaultdict
from urllib.parse import urlsplit
import json
from api import run_notes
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
            if not key or scope not in ('airesults', *TITLES):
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
    names = {'airesults':'AI成果共享'}
    # 采购/研发/销售工作台已退役；旧回执只保留来源名称与查询时间
    retired = {'procurement':'采购价格台账','research':'研发工作台','sales':'销售工作台'}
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
                'subject':'可查内容目录' if resource in run_notes.CATALOGS else run_notes.step({**parameters,'arguments':args}).replace(f' {scope.upper()} 数据',''),
                'queried_at':source['queried_at'] if source else queried.isoformat(), 'price_dates':[], 'units':[],
                'basis':f'{scope.upper()} MCP · {name} · {label}', 'coverage':coverage,
                'complete':bool(source), 'inherited':original_run!=run})
            continue
        if scope=='airesults':
            sources.append({'scope':scope,'title':names[scope],'subject':{'cases':'案例库','case':'案例详情','overview':'概况','mine':'我的提报'}.get(resource,''),'queried_at':source['queried_at'] if source else queried.isoformat(),
                            'price_dates':[],'units':[],'complete':bool(source),'inherited':original_run!=run,
                            **_airesults_source(resource,parameters,data if isinstance(data,dict) else {},bool(source))})
            continue
        sources.append({'scope':scope,'title':retired.get(scope,scope),'records':'',
            'queried_at':source['queried_at'] if source else queried.isoformat(),'price_dates':[],'units':[],
            'complete':bool(source),'inherited':original_run!=run,'basis':'已退役的工作台来源'})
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

