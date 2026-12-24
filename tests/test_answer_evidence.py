import json
from uuid import uuid4
from psycopg.types.json import Jsonb
import pytest
from api.codex_runtime import _event
from api.identity import IdentityStore
from api.postgres import transaction
from tests.test_ai_workspace import workspace, login, submit


@pytest.fixture
def evidence_answer(workspace):
    settings,client,users=workspace
    owner=users[0]['id']
    IdentityStore(settings.database_url).update_user(owner,scope_levels={'tasks':2,'airesults':2})
    login(client,'alice');receipt=submit(client,'查询合成原料价格')
    conversation=receipt['conversation']['id'];run=str(uuid4());message=str(uuid4());query=str(uuid4())
    arguments={'scope':'airesults','resource':'cases','search':'A'}
    result={'source':'/api/workbenches/airesults/cases','queried_at':'2026-11-12T08:40:00+00:00',
        'data_version':'original','data':{'items':[{'code':'2026-11-001','name':'合成成果 A','score':90}],'total':1}}
    with transaction(settings.database_url,write=True) as db:
        db.execute('''INSERT INTO task_runs(id,owner_id,conversation_id,input_message_id,status,started_at,ended_at,runtime_version,phase,output)
            VALUES(%s,%s,%s,%s,'completed','2026-11-12','2026-11-12','test','ended','行情5元/kg，库存4元/kg')''',(run,owner,conversation,receipt['message']['id']))
        db.execute('''INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,run_id)
            VALUES(%s,%s,%s,'assistant','work','行情5元/kg，库存4元/kg','2026-11-12',%s)''',(message,conversation,owner,run))
        db.execute('''INSERT INTO ai_business_queries(id,owner_id,run_id,scope,access,parameters,data_version)
            VALUES(%s,%s,%s,'airesults',%s,%s,'original')''',(query,owner,run,Jsonb({'admin':False,'departments':[]}),Jsonb(arguments)))
        db.execute('INSERT INTO ai_business_sources(run_id,query_id) VALUES(%s,%s)',(run,query))
        _event(db,run,'state',{'progress':{'id':'query1','kind':'tool','text':'已查询业务数据','detail':json.dumps(arguments)+'\n'+json.dumps({'untrusted_business_data':result})}})
    return settings,client,owner,conversation,run,message


def test_evidence_history_inheritance_and_owner_boundary(evidence_answer):
    settings,client,owner,conversation,run,message=evidence_answer
    path='/api/feedback/answers/'+message
    response=client.get(path+'/evidence');assert response.status_code==200,response.text
    value=response.json();assert value['state']=='complete'
    source=value['sources'][0]
    assert source['coverage']=='complete' and '1/1 项' in source['basis'] and not source['inherited']
    assert source['queried_at']=='2026-11-12T08:40:00+00:00'
    assert 'data_version' not in response.text and 'original' not in response.text
    messages=client.get('/api/conversations/'+conversation+'/messages').json()
    assert next(m for m in messages if m['id']==message)['business_evidence']
    follow=str(uuid4())
    with transaction(settings.database_url,write=True) as db:
        db.execute('''INSERT INTO task_runs(id,owner_id,conversation_id,input_message_id,status,started_at,ended_at,runtime_version,phase)
            SELECT %s,owner_id,conversation_id,input_message_id,'completed','2026-11-13','2026-11-13','test','ended' FROM task_runs WHERE id=%s''',(follow,run))
        from api.business_sources import inherit
        inherit(db,owner,follow,conversation,[])
        from api.answer_evidence import for_run
        assert for_run(db,follow)['sources'][0]['inherited']
        # Missing historical event is not repaired by a fresh read or made-up prices.
        db.execute('DELETE FROM ai_run_events WHERE run_id=%s',(run,))
    old=client.get(path+'/evidence').json()
    assert old['state']=='incomplete' and not old['sources'][0]['complete']
    for name in ('bob','test-admin'):
        login(client,name);assert client.get(path+'/evidence').status_code==404


def test_feedback_evaluation_and_revocation_have_no_privacy_bypass(evidence_answer):
    settings,client,owner,conversation,run,message=evidence_answer
    path='/api/feedback/answers/'+message
    assert client.put(path,json={'vote':'down','note':'库存4元/kg'}).status_code==200
    assert client.put(path+'/evaluation',json={'expected':'5元/kg'}).status_code==403
    login(client,'test-admin')
    detail=client.get(path+'/detail').json();assert detail['evidence']['state']=='complete'
    assert client.put(path+'/evaluation',json={'expected':' '}).status_code==422
    assert client.put(path+'/evaluation',json={'expected':'库存4元/kg，价差1元/kg','owner_id':owner}).status_code==422
    assert client.put(path+'/evaluation',json={'expected':'库存4元/kg，价差1元/kg'},headers={'origin':'https://foreign.invalid'}).status_code==403
    assert client.put(path+'/evaluation',json={'expected':'库存4元/kg，价差1元/kg'}).status_code==200
    assert client.get(path+'/detail').json()['evaluation']['expected']=='库存4元/kg，价差1元/kg'
    IdentityStore(settings.database_url).update_user(owner,scope_levels={'tasks':2})
    assert client.get(path+'/detail').status_code==403
    assert client.put(path+'/evaluation',json={'expected':'changed'}).status_code==403
    listing=client.get('/api/feedback/answers').json()
    assert listing[0]['answer_excerpt']=='' and listing[0]['evaluation'] is None and '库存' not in json.dumps(listing,ensure_ascii=False)
    login(client,'alice')
    for suffix in ('','/evidence'):
        assert client.get(path+suffix).status_code==403
    assert client.put(path,json={'vote':'up'}).status_code==403
    assert client.get('/api/conversations/'+conversation+'/messages').status_code==403
    assert client.get('/api/conversations/'+conversation+'/status').status_code==403
    IdentityStore(settings.database_url).update_user(owner,scope_levels={'tasks':2,'airesults':2})
    login(client,'alice')
    assert client.get(path+'/evidence').json()['state']=='complete'
    login(client,'test-admin');assert client.get(path+'/detail').json()['evaluation']['expected']=='库存4元/kg，价差1元/kg'


def test_status_and_calls_distinguish_missing_records_from_unused_tools(evidence_answer):
    settings,client,owner,conversation,run,message=evidence_answer
    status_path=f'/api/conversations/{conversation}/status'
    status=client.get(status_path)
    assert status.status_code==200 and status.headers['cache-control']=='no-store'
    assert status.json()['last_run'] is None  # Historical runs lack a native context.
    assert status.json()['scopes']==[]  # The workspace fixture has no active business workbenches.
    assert status.json()['referenced_scopes']==[]
    from api.answer_evidence import for_run
    with transaction(settings.database_url,write=True) as db:
        db.execute('DELETE FROM ai_business_sources WHERE run_id=%s',(run,))
        db.execute('DELETE FROM ai_run_events WHERE run_id=%s',(run,))
        assert not for_run(db,run)['no_business_calls']
        _event(db,run,'state',{'business_trace_complete':True})
        assert for_run(db,run)['no_business_calls']
        _event(db,run,'state',{'progress':{'text':'业务查询未完成'}})
        evidence=for_run(db,run)
        assert evidence['failed_queries']==1 and not evidence['no_business_calls']
        _event(db,run,'state',{'progress':{'text':'业务查询未完成','business_denied':True}})
        assert for_run(db,run)['denied_queries']==1
    login(client,'bob')
    assert client.get(status_path).status_code==404


def test_status_lists_sources_linked_to_answers_in_this_conversation(evidence_answer, monkeypatch):
    settings,client,owner,conversation,run,message=evidence_answer
    from api import business_tools
    monkeypatch.setattr(business_tools,'available_scopes',lambda *_:['airesults','crm'])
    path=f'/api/conversations/{conversation}/status'
    assert client.get(path).json()['referenced_scopes']==['airesults']
    other=submit(client,'案例库')['conversation']['id']
    assert other!=conversation
    assert client.get(f'/api/conversations/{other}/status').json()['referenced_scopes']==[]
    with transaction(settings.database_url,write=True) as db:
        db.execute('DELETE FROM conversation_messages WHERE id=%s',(message,))
    assert client.get(path).json()['referenced_scopes']==[]


@pytest.fixture
def evidence_projection(evidence_answer):
    from api.answer_evidence import for_run
    settings,_,owner,_,run,_=evidence_answer
    with transaction(settings.database_url,write=True) as db:
        def register(params,version):
            ident=str(uuid4())
            db.execute("""INSERT INTO ai_business_queries(id,owner_id,run_id,scope,access,parameters,data_version)
                VALUES(%s,%s,%s,%s,%s,%s,%s)""",
                (ident,owner,run,params['scope'],Jsonb({'admin':False,'departments':[]}),Jsonb(params),version))
            db.execute('INSERT INTO ai_business_sources(run_id,query_id) VALUES(%s,%s)',(run,ident))
            return ident

        def record(params,version,data,*,ident=None,call=None,coverage=None):
            scope,resource=params['scope'],params['resource']
            url=f'mcp://{scope}/{resource}' if scope in ('crm','mes') else f'/api/workbenches/{scope}/overview'
            result={'source':url,'data_version':version,'data':data,'queried_at':'2026-11-12T08:00:00Z'}
            if coverage is not None:
                result['coverage']=coverage
            event={'id':call or str(uuid4()),'kind':'tool','text':'已查询业务数据',
                'detail':json.dumps(params)+'\n'+json.dumps({'untrusted_business_data':result})}
            if ident is not None:
                event['business_query_id']=ident
            _event(db,run,'state',{'progress':event})

        def clear_links():
            db.execute('DELETE FROM ai_business_sources WHERE run_id=%s',(run,))

        clear_links()
        yield register,record,clear_links,lambda:for_run(db,run)


def test_aggregate_and_mcp_evidence_separates_receipts_from_coverage(evidence_projection):
    register,record,clear_links,read=evidence_projection
    def inspect(scope,resource,data,metadata=None,params=None):
        clear_links()
        args={'scope':scope,'resource':resource,**(params or {})}
        version=str(uuid4())
        record(args,version,data,ident=register(args,version),coverage=metadata)
        result=read()
        source,=result['sources']
        assert source['complete']  # The receipt exists and maps uniquely even for partial data.
        return result['state'],source

    # 案例库列表按本次返回条数与总数判断覆盖，返回不全或总数异常都不能算完整。
    for rows,total,coverage in ((0,0,'empty'),(4,4,'complete'),(2,4,'partial'),(1,True,'unknown'),(5,4,'unknown')):
        state,source=inspect('airesults','cases',{'items':[{}]*rows,'total':total})
        assert source['coverage']==coverage
        assert (state=='complete')==(coverage in ('complete','empty'))
    state,source=inspect('airesults','cases',{'items':[{}],'total':1},params={'department':'合成部门1','awarded':True})
    assert '合成部门1' in source['records'] and '获奖' in source['records'] and '1/1 项' in source['basis']
    state,source=inspect('airesults','overview',{'period':{'id':'2026-11'}})
    assert state=='complete' and source['basis']=='提报进度、案例库统计与排行'
    # 已退役工作台的旧回执只保留来源名称，不再按当时的业务规则展开。
    clear_links()
    legacy={'scope':'procurement','resource':'list'}
    record(legacy,'legacy',{'materials':[{'code':'T'}]},ident=register(legacy,'legacy'))
    result=read();source,=result['sources']
    assert result['state']=='incomplete' and source['title']=='采购价格台账' and source['basis']=='已退役的工作台来源'
    args={'arguments':{'customer':'样例公司','date_from':'2026-11-01','date_to':'2026-11-12'}}
    for status in ('complete','empty','partial','unknown','ambiguous_customer','customer_not_found'):
        state,source=inspect('crm','sample_counts',{'status':status},{'status':status},args)
        assert source['coverage']==status and (state=='complete')==(status in ('complete','empty'))
        assert '样例公司' in source['records'] and '2026-11-01 至 2026-11-12' in source['records'] and source['subject']=='来样和寄样记录'
    for metadata in ({'status':'partial'},None,'legacy malformed coverage'):
        state,source=inspect('mes','get_machine_output',{},metadata)
        assert state=='incomplete' and source['coverage'] in ('partial','unknown')


def test_query_receipt_binding_rejects_missing_ambiguous_and_conflicting_events(evidence_projection):
    register,record,clear_links,read=evidence_projection
    for scope,resource in (('crm','sample_counts'),('mes','machine_output_ranking'),('airesults','cases'),
                           ('airesults','overview')):
        clear_links()
        register({'scope':scope,'resource':resource},str(uuid4()))
        value=read()
        assert value['state']=='incomplete' and not value['sources'][0]['complete']
        assert '原始查询回执' in value['sources'][0]['basis']
    clear_links()
    params={'scope':'airesults','resource':'cases'}
    data={'items':[{}],'total':1}
    first=register(params,'same-version')
    second=register(params,'same-version')
    record(params,'same-version',data)  # Legacy event has no query ID; it cannot attest to both reads.
    assert all(not s['complete'] for s in read()['sources'])
    record(params,'same-version',data,ident=first,call='first')
    record(params,'same-version',data,ident=first,call='first')  # Harmless event redelivery.
    assert [s['complete'] for s in read()['sources']]==[True,False]
    record(params,'same-version',data,ident=second)
    assert read()['state']=='complete'
    record(params,'same-version',{**data,'total':2},ident=first,call='first')
    assert [s['complete'] for s in read()['sources']]==[False,True]
    record(params,'same-version',data,ident=second)
    assert all(not s['complete'] for s in read()['sources'])
