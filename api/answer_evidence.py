from urllib.parse import urlsplit
"""Project stored business reads through the existing source authorization boundary."""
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
            if not key or scope not in ('procurement', 'research', 'sales', *TITLES):
                raise ValueError('invalid identity')
            if scope in TITLES:
                if result['source'] != f"mcp://{scope}/{arguments['resource']}":
                    raise ValueError('MCP source mismatch')
            elif not result['source'].startswith('/api/workbenches/' + scope + '/'):
                raise ValueError('source mismatch')
            if not result.get('queried_at') or not result.get('data_version') or 'data' not in result:
                raise ValueError('missing provenance')
            sources[key] = {**result, 'call_id': key, 'scope': scope, 'resource': arguments['resource'],
                            'arguments': arguments, 'business_query_id':event.get('business_query_id')}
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


def for_run(connection, run):
    """Read original query events, including inherited sources, never current prices."""
    with connection.cursor() as db:
        queries = db.execute('''SELECT q.id,q.parameters,q.data_version,q.queried_at,q.run_id,
            COALESCE((SELECT jsonb_agg(e.payload->'progress' ORDER BY e.seq) FROM ai_run_events e
                WHERE e.run_id=q.run_id AND e.payload->'progress'->>'text'='已查询业务数据'),'[]'::jsonb)
            FROM ai_business_sources s JOIN ai_business_queries q ON q.id=s.query_id
            WHERE s.run_id=%s ORDER BY q._order''', (run,)).fetchall()
    sources = []
    names = {'procurement':'采购价格台账','research':'研发工作台','sales':'销售工作台'}
    for ident, parameters, version, queried, original_run, events in queries:
        parsed, _ = business_evidence({'progress':events})
        # Defaults are stored by Query, while native tool arguments may omit them.
        matches = [s for s in parsed if s['data_version']==version and
                   s['business_query_id'] in (None,ident) and
                   s['arguments'].get('department','')==parameters.get('department','') and
                   all(parameters.get(k)==v for k,v in s['arguments'].items()) and
                   s['scope']==parameters['scope'] and s['resource']==parameters['resource']]
        source = matches[0] if len(matches)==1 else None
        scope,resource = parameters['scope'],parameters['resource']
        if scope in TITLES:
            sources.append({'scope':scope, 'title':TITLES[scope], 'records':parameters.get('arguments',{}).get('customer',''),
                'queried_at':source['queried_at'] if source else queried.isoformat(), 'price_dates':[], 'units':[],
                'basis':f'{scope.upper()} MCP · {scope}_{resource}' if resource!='tools' else f'{scope.upper()} MCP 工具目录',
                'complete':bool(matches), 'inherited':original_run!=run})
            continue
        data = source['data'] if source else {}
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
        sources.append({'scope':parameters['scope'],'title':names[parameters['scope']],
            'records':'、'.join(labels[:3])+('等' if len(labels)>3 else ''),
            'queried_at':source['queried_at'] if source else queried.isoformat(),
            'price_dates':dates,'units':units,'complete':bool(source),'inherited':original_run!=run,
            'basis':'历史记录原值' if parameters['resource'].endswith('history') or parameters['resource'].endswith('history_detail') else
                '行情价与库存价分别引用' if parameters['scope']=='procurement' or parameters['resource'].startswith('material_') else '行情优先与库存优先成本分别引用'})
    native=connection.execute('SELECT native_sources,owner_id FROM task_runs WHERE id=%s',(run,)).fetchone()
    references={}
    if native:
        data,actor=native
        for ref in data.get('web',[]):
            references.setdefault(ref['url'],{'url':ref['url'],'title':ref['title'],'site':urlsplit(ref['url']).hostname})
        if data.get('files'):
            for fid,name,version in connection.execute('SELECT id,path,version FROM workspace_files WHERE owner_id=%s AND id=ANY(%s)',(actor,data['files'])):
                href=f'/api/ai-files/{fid}/preview?actor={actor}'
                references[href]={'url':href,'title':f'{name} · v{version}'}
    return {'references':list(references.values()),'sources':sources,'state':'none' if not sources else 'complete' if all(s['complete'] for s in sources) else 'incomplete'}

