"""Existing service readers and real PostgreSQL; no model or sandbox claims."""
import json
import time
from uuid import uuid4

import pytest
from pydantic import ValidationError

from api import business_sources, business_tools
from api.codex_runtime import CodexRuntime, _mode_tools
from api.database import Database, WorkspaceAccessError, _one
from api.identity import IdentityStore
from api.postgres import transaction
from api.workspace_files import WorkspaceFiles
from tests.helpers import TEST_ADMIN_PASSWORD
from tests.test_ai_workspace import submit
from tests.test_procurement_rd5 import data,trial_data
from tests.test_research_workbench import ready,K
from tests.test_ai_runtime import controlled,endpoint,ended
from tests.test_sales import sales,prepared,adopt


@pytest.fixture
def business(ready):
    settings,client,actor,store=ready
    settings.module_modes.update(chat='active',tasks='active',workbench='active')
    settings.workbench_modes.update(procurement='active',research='active',sales='active')
    identity=IdentityStore(settings.database_url)
    user=identity.create_user(username='business-reader',display_name='合成业务查询员工',department='研发五部',
        password=TEST_ADMIN_PASSWORD,ai_enabled=True,scope_levels={'tasks':2,'library':2,'procurement':2,'research':2,'sales':2})
    return settings,client,actor,user


@pytest.mark.parametrize('scope,path,key',[
    ('procurement','/api/workbenches/procurement/overview?read_mode=ledger&page_size=10','materials'),
    ('research','/api/workbenches/research/pages/products?page_size=10','items'),
    ('sales','/api/workbenches/sales/read/catalog?page_size=10','products')])
def test_business_reader_uses_get_values_and_does_not_write(business,scope,path,key):
    settings,client,actor,_=business
    from api.operations import _table_evidence
    with transaction(settings.database_url) as db:before=_table_evidence(db)
    response=client.get(path);assert response.status_code==200,response.text
    encoded,required,version=business_tools.read(settings,actor,business_tools.Query(scope=scope,resource='list'))
    result=json.loads(encoded)['untrusted_business_data'];actual=result['data']
    expected=response.json();assert actual[key],(scope,expected)
    if scope=='procurement':
        lookup={r['id']:r for r in expected[key]}
        for row in actual[key]:assert all(lookup[row['id']][k]==v for k,v in row.items())
        assert all(row['unit']==lookup[row['id']]['unit'] for row in actual[key])
        assert 'current_update' not in actual
        assert 'task_counts' not in actual['read_page']
    else:
        from api.research import comparison_price
        assert actual[key]==expected[key]
        for row in actual[key]:
            for field in ('latest_cost', 'inventory_cost'):
                if row.get(field) is not None:
                    value = str(row[field])
                    assert result['cost_display'][value] == format(comparison_price(value), 'f')
    assert result['queried_at'] and result['source'].startswith('/api/workbenches/') and version
    with transaction(settings.database_url) as db:assert _table_evidence(db)==before


@pytest.mark.parametrize('scope,resource',[(scope,resource) for scope in ('procurement','research','sales') for resource in ('detail','history')])
def test_details_and_frozen_history_reuse_existing_projections(business,scope,resource):
    settings,client,actor,_=business
    from api.operations import _table_evidence
    with transaction(settings.database_url) as db:before=_table_evidence(db)
    listing=json.loads(business_tools.read(settings,actor,business_tools.Query(scope=scope,resource='list'))[0])['untrusted_business_data']['data']
    rows=listing['materials' if scope=='procurement' else 'items' if scope=='research' else 'products'];ident=rows[0]['id']
    result=json.loads(business_tools.read(settings,actor,business_tools.Query(scope=scope,resource=resource,id=ident,page_size=2 if resource=='history' else 10))[0])['untrusted_business_data']
    assert result['reference']==('frozen_history' if resource=='history' else 'current')
    if scope=='procurement' and resource=='detail':
        assert result['data']==rows[0]
        assert result['source']=='/api/workbenches/procurement/overview?read_mode=ledger'
    elif scope=='sales' and resource=='detail':
        response=client.post(result['source'],json={'ids':[ident]});response.raise_for_status();assert result['data']==response.json()
    else:
        params={'page_size':2,'product':ident} if scope=='sales' else {'history':'false'} if resource=='detail' else {'page_size':2}
        response=client.get(result['source'],params=params);response.raise_for_status();expected=response.json()
        if resource=='detail':expected.pop('capabilities',None)
        assert result['data']==expected
    if resource=='history':
        assert result['data_version']==result['data']['version']
    with transaction(settings.database_url) as db:assert _table_evidence(db)==before


@pytest.mark.parametrize('scope', ['procurement','research'])
def test_history_detail_reuses_authorized_frozen_record(business,scope):
    settings,client,actor,reader=business
    listing=json.loads(business_tools.read(settings,actor,business_tools.Query(scope=scope,resource='list'))[0])['untrusted_business_data']['data']
    ident=listing['materials' if scope=='procurement' else 'items'][0]['id']
    history=json.loads(business_tools.read(settings,actor,business_tools.Query(scope=scope,resource='history',id=ident))[0])['untrusted_business_data']['data']
    assert history['items']
    record_id=history['items'][0]['id' if scope=='procurement' else 'event_id']
    query=business_tools.Query(scope=scope,resource='history_detail',id=ident,record_id=record_id)
    result=json.loads(business_tools.read(settings,actor,query)[0])['untrusted_business_data']
    expected=client.get(result['source']);expected.raise_for_status()
    assert result['data']==expected.json()
    assert result['reference']=='frozen_history' and result['version_note']
    with pytest.raises((LookupError,PermissionError)):
        business_tools.read(settings,actor,query.model_copy(update={'record_id':'missing-record'}))
    identity=IdentityStore(settings.database_url)
    identity.update_user(reader['id'],scope_levels={'tasks':2,'library':2})
    with pytest.raises(WorkspaceAccessError):business_tools.read(settings,reader['id'],query)


def test_sales_history_detail_respects_record_owner_and_product(sales):
    settings,client,store,actor=sales
    batch=adopt(sales,prepared(sales));item=batch['items'][0]
    query=business_tools.Query(scope='sales',resource='history_detail',id=item['product_id'],record_id=item['record_id'])
    result=json.loads(business_tools.read(settings,actor['id'],query)[0])['untrusted_business_data']
    expected=client.get(result['source']);expected.raise_for_status()
    assert result['data']==expected.json() and result['data']['item']['result']
    assert result['reference']=='frozen_history'
    reader=IdentityStore(settings.database_url).create_user(username='history-outsider',display_name='Outsider',department=None,
        password=TEST_ADMIN_PASSWORD,ai_enabled=True,scope_levels={'sales':2})
    for owner,override in ((reader['id'],{}),(actor['id'],{'id':'wrong-product'}),(actor['id'],{'record_id':'missing-record'})):
        with pytest.raises(KeyError):business_tools.read(settings,owner,query.model_copy(update=override))


def test_sales_current_version_changes_with_catalog_cost(sales):
    settings,_,_,actor=sales
    query=business_tools.Query(scope='sales',resource='detail',id='research:recipe:Q')
    before=json.loads(business_tools.read(settings,actor['id'],query)[0])['untrusted_business_data']
    with transaction(settings.database_url,write=True) as db:
        db.execute("UPDATE research_cost_records SET payload=jsonb_set(payload::jsonb,'{latest_cost}','\"5\"')::text WHERE product_id='recipe:Q'")
    after=json.loads(business_tools.read(settings,actor['id'],query)[0])['untrusted_business_data']
    assert before['data']!=after['data'] and before['data_version']!=after['data_version']
    with pytest.raises(KeyError):business_tools.read(settings,actor['id'],query.model_copy(update={'id':'missing-product'}))


def test_sales_quote_history_remains_owner_only(sales):
    settings,_,_,actor=sales
    adopt(sales,prepared(sales))
    reader=IdentityStore(settings.database_url).create_user(username='quote-outsider',display_name='Other sales reader',
        department=None,password=TEST_ADMIN_PASSWORD,ai_enabled=True,scope_levels={'sales':2})
    query=business_tools.Query(scope='sales',resource='history')
    original=json.loads(business_tools.read(settings,actor['id'],query)[0])['untrusted_business_data']['data']
    other=json.loads(business_tools.read(settings,reader['id'],query)[0])['untrusted_business_data']['data']
    assert original['total']>0 and original['items']
    assert other['total']==0 and other['items']==[]


def test_research_only_material_reads_match_existing_api_without_procurement_access(business):
    settings,client,_,reader=business
    IdentityStore(settings.database_url).update_user(reader['id'],scope_levels={'research':2})
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    from api.operations import _table_evidence
    from api.procurement_catalog_reads import daily
    with transaction(settings.database_url) as db:before=_table_evidence(db)
    response=client.get('/api/workbenches/research/material-prices');response.raise_for_status()
    expected=[row for row in response.json()['materials'] if daily(row)]
    query=business_tools.Query(scope='research',resource='material_list',page_size=2)
    first=json.loads(business_tools.read(settings,reader['id'],query)[0])['untrusted_business_data']
    assert first['data']['materials']==expected[:2] and first['data']['total']==len(expected)
    second=json.loads(business_tools.read(settings,reader['id'],query.model_copy(update={'page':2}))[0])['untrusted_business_data']
    assert second['data']['materials']==expected[2:4]
    material=next(row for row in expected if row['code']=='A')
    searched=json.loads(business_tools.read(settings,reader['id'],query.model_copy(update={'search':'A'}))[0])['untrusted_business_data']['data']
    assert any(row['id']==material['id'] for row in searched['materials'])
    with pytest.raises(WorkspaceAccessError):business_tools.read(settings,reader['id'],business_tools.Query(scope='procurement',resource='list'))
    settings.workbench_modes['procurement']='off'
    detail=json.loads(business_tools.read(settings,reader['id'],business_tools.Query(scope='research',resource='material_detail',id=material['id']))[0])['untrusted_business_data']
    response=client.get(detail['source']);response.raise_for_status();assert detail['data']==response.json()
    history_query=business_tools.Query(scope='research',resource='material_history',id=material['id'],page_size=2)
    history=json.loads(business_tools.read(settings,reader['id'],history_query)[0])['untrusted_business_data']
    response=client.get(history['source'],params={'page_size':2});response.raise_for_status();assert history['data']==response.json()
    assert history['reference']=='frozen_history' and history['data']['items']
    record=history['data']['items'][0]
    frozen=json.loads(business_tools.read(settings,reader['id'],business_tools.Query(scope='research',resource='material_history_detail',id=material['id'],record_id=record['id']))[0])['untrusted_business_data']
    response=client.get(frozen['source']);response.raise_for_status();assert frozen['data']==response.json()['items'][0]
    assert frozen['reference']=='frozen_history'
    for resource in ('material_detail','material_history'):
        with pytest.raises(LookupError):business_tools.read(settings,reader['id'],business_tools.Query(scope='research',resource=resource,id='missing'))
    with transaction(settings.database_url) as db:assert _table_evidence(db)==before


def test_research_material_sources_follow_research_permission_and_revocation(business):
    settings,client,_,reader=business;identity=IdentityStore(settings.database_url)
    identity.update_user(reader['id'],scope_levels={'tasks':2,'research':2})
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    run=make_run(settings,client,reader['id']);controller=CodexRuntime(settings)
    ok,result=business_tools.execute(controller,run,{'model':'deepseek-flash','requests':3},'business_query',{'scope':'research','resource':'material_list','search':'A'},time.monotonic()+30)
    assert ok,result
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT scope FROM ai_business_queries WHERE run_id=%s',(run['id'],)).fetchone()==('research',)
        business_sources.require_conversation(db,reader['id'],run['conversation_id'])
    identity.update_user(reader['id'],scope_levels={'tasks':2,'library':2,'procurement':2})
    with transaction(settings.database_url) as db:
        with pytest.raises(WorkspaceAccessError):business_sources.require_conversation(db,reader['id'],run['conversation_id'])
        assert db.execute('SELECT 1 FROM ai_business_sources WHERE run_id=%s',(run['id'],)).fetchone()
    identity.update_user(reader['id'],scope_levels={'tasks':2,'research':2})
    with transaction(settings.database_url) as db:business_sources.require_conversation(db,reader['id'],run['conversation_id'])


@pytest.mark.parametrize('arguments',[
    {'scope':'sales','resource':'product_summary'},
    {'scope':'research','resource':'product_summary','search':'研发一部'},
    {'scope':'research','resource':'product_summary','page':2},
    {'scope':'research','resource':'material_list','department':'研发一部'},
    {'scope':'procurement','resource':'list','department':'研发一部'},
    {'scope':'procurement','resource':'list','start':'2026-01-01'},
    {'scope':'research','resource':'list','id':'ignored'},
    {'scope':'sales','resource':'detail','id':'product','search':'ignored'},
    {'scope':'sales','resource':'detail','id':'product','page_size':2},
    {'scope':'procurement','resource':'detail','id':'material','end':'2026-01-01'},
    {'scope':'research','resource':'material_list','end':'2026-01-01'},
    {'scope':'research','resource':'material_history_detail','id':'material','record_id':'record','page_size':2},
    {'scope':'procurement','resource':'material_list'},
    {'scope':'sales','resource':'material_detail','id':'material'},
])
def test_business_query_rejects_ignored_or_wrong_scope_parameters_before_spending(arguments):
    ok,message=business_tools.execute(None,None,None,'business_query',arguments,time.monotonic()+10)
    assert not ok and '参数无效' in message


@pytest.mark.parametrize('extra',[{'actor':'other'},{'department_id':'other'},{'sql':'DELETE FROM research_formulas'},
    {'resource':'write'},{'page_size':21},{'page':True},{'scope':'management'}])
def test_business_query_rejects_identity_write_or_budget_overrides(extra):
    with pytest.raises(ValidationError):business_tools.Query.model_validate({'scope':'research','resource':'list',**extra})


@pytest.mark.parametrize('extra', [
    {'resource':'history_detail'},
    {'resource':'history_detail','record_id':'event','id':''},
    {'resource':'list','record_id':'event'},
    {'resource':'history_detail','record_id':'event','page':2},
    {'resource':'history_detail','record_id':'event','search':'ignored filter'},
])
def test_history_detail_rejects_incomplete_or_ignored_parameters(extra):
    ok,message=business_tools.execute(None,None,None,'business_query',{'scope':'research','id':K,**extra},time.monotonic()+10)
    assert not ok and '参数无效' in message


def make_run(settings,client,actor,conversation=None,*,mode='work'):
    if conversation is None:value=submit(client,mode=mode)
    else:
        response=client.post('/api/conversations/'+conversation+'/submissions',json={'mode':'work','content':'继续只读','submission_key':str(uuid4())})
        assert response.status_code==201;value=response.json()
    # Exercise the production tool against a real accepted run, without starting a model.
    with transaction(settings.database_url,write=True) as db:
        ident=str(uuid4());message=value['message'];context=str(uuid4())
        db.execute('INSERT INTO ai_contexts(id,owner_id,conversation_id,task_id,fingerprint) VALUES(%s,%s,%s,%s,%s)',
            (context,actor,message['conversation_id'],message['task_id'],'synthetic-business'))
        row=_one(db,"""INSERT INTO task_runs(id,task_id,owner_id,input_message_id,conversation_id,context_id,status,phase,started_at,runtime_version)
            VALUES(%s,%s,%s,%s,%s,%s,'running','generating',now(), 'synthetic') RETURNING *""",
            (ident,message['task_id'],actor,message['id'],message['conversation_id'],context))
    return row


def test_research_summary_counts_whole_authorized_department_and_keeps_evidence(business):
    from api.answer_evidence import for_run
    from api.codex_runtime import _event

    settings,client,admin,_=business
    identity=IdentityStore(settings.database_url)
    dept='研发一部'
    member=identity.create_user(username='summary-reader',display_name='部门读者',department=dept,
        password=TEST_ADMIN_PASSWORD,ai_enabled=True,scope_levels={'tasks':2,'research':2})
    summary={'scope':'research','resource':'product_summary','department':dept}
    def query(actor,**args):
        result,_,_=business_tools.read(settings,actor,business_tools.Query(**args))
        return json.loads(result)['untrusted_business_data']['data']

    assert query(member['id'],**summary)['total']==0
    with transaction(settings.database_url,write=True) as db:
        template=json.loads(db.execute('SELECT formula FROM research_formulas WHERE id=%s',(K,)).fetchone()[0])
        for n in range(44):
            row={**template,'name':f'合成产品{n}','id':f'recipe:summary-{n}','department':dept,
                 'department_id':member['primary_department_id'],'status':'missing' if n==42 else 'ready',
                 'yield':'1','lines':[]}
            db.execute('INSERT INTO research_formulas(id,position,formula,revision,lifecycle) VALUES(%s,%s,%s,1,%s)',
                       (row['id'],900+n,json.dumps(row),'inactive' if n==43 else 'active'))
    data=query(admin,**summary)
    assert data==query(member['id'],**summary)
    assert data['department']==dept and data['covered_count']==data['total']==43
    assert data['metrics']==dict(products=43,up=0,down=0,missing=1,warnings=0,failed=0)
    assert query(admin,scope='research',resource='product_summary')['total']>data['total']
    ids=[]
    for page,size in enumerate((20,20,3),start=1):
        detail=query(admin,scope='research',resource='list',department=dept,page_size=20,page=page)
        rows=detail['items']
        assert (detail['page'],detail['page_size'],detail['total'])==(page,20,43)
        assert len(rows)==size and all(r['department']==dept for r in rows)
        assert [r['id'] for r in rows if r['status']=='missing']==(['recipe:summary-42'] if page==3 else [])
        ids.extend(r['id'] for r in rows)
    assert ids==[f'recipe:summary-{n}' for n in range(43)]
    for resource in ('list','product_summary'):
        with pytest.raises(WorkspaceAccessError):query(member['id'],scope='research',resource=resource,department='研发五部')

    client.post('/api/login',json={'username':'summary-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    dashboard=client.get('/api/workbenches/research/dashboard').json()['dashboard']['metrics']
    assert all(dashboard[k]==v for k,v in data['metrics'].items())
    run=make_run(settings,client,member['id'])
    receipts=[]
    for index in range(2):
        ok,result=business_tools.execute(CodexRuntime(settings),run,{'model':'deepseek-flash','requests':8},
                                         'business_query',summary,time.monotonic()+30)
        assert ok,result
        receipts.append(json.loads(result)['untrusted_business_data']['queried_at'])
        with transaction(settings.database_url,write=True) as db:
            _event(db,run['id'],'state',{'progress':{'kind':'tool','text':'已查询业务数据','id':f'query-{index}',
                'business_query_id':run.pop('business_query_id'),'detail':json.dumps(summary)+'\n'+result}})
    with transaction(settings.database_url,write=True) as db:
        db.execute("UPDATE research_formulas SET lifecycle='inactive' WHERE id='recipe:summary-0'")
    assert query(member['id'],**summary)['total']==42
    with transaction(settings.database_url) as db:
        evidence=for_run(db,run['id'])
        assert [s['queried_at'] for s in evidence['sources']]==receipts
        assert evidence['state']=='complete' and evidence['sources'][0]['records']==dept
        assert evidence['sources'][0]['basis']=='在用产品全量统计 · 覆盖 43/43 项'
    with transaction(settings.database_url,write=True) as db:
        db.execute('DELETE FROM organization_memberships WHERE user_id=%s',(member['id'],))
        with pytest.raises(WorkspaceAccessError):business_sources.require_conversation(db,member['id'],run['conversation_id'])


def test_business_budget_audit_revocation_and_inherited_report(business):
    settings,client,_,user=business;identity=IdentityStore(settings.database_url)
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    run=make_run(settings,client,user['id']);controller=CodexRuntime(settings)
    config={'model':'deepseek-flash','requests':3}
    ok,result=business_tools.execute(controller,run,config,'business_query',{'scope':'research','resource':'list'},time.monotonic()+30)
    assert ok,result
    old_limit=business_tools.QUERY_LIMIT;business_tools.QUERY_LIMIT=1
    try:
        ok,limited=business_tools.execute(controller,run,config,'business_query',{'scope':'research','resource':'list','search':'B'},time.monotonic()+30)
    finally:business_tools.QUERY_LIMIT=old_limit
    assert not ok and '1 次上限' in limited
    with transaction(settings.database_url,write=True) as db:
        assert db.execute('SELECT model_requests FROM task_runs WHERE id=%s',(run['id'],)).fetchone()[0]==0
        assert db.execute("SELECT purpose,status,cost_cny FROM ai_request_usage WHERE run_id=%s",(run['id'],)).fetchone()==('business_query','completed',0)
        assert business_sources.has_sources(db,run['id'])
        db.execute("UPDATE task_runs SET status='completed',phase='ended',ended_at=now() WHERE id=%s",(run['id'],))
        db.execute("INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,task_id,run_id) VALUES(%s,%s,%s,'assistant','work','BUSINESS-SECRET',now(),%s,%s)",
            (str(uuid4()),run['conversation_id'],user['id'],run['task_id'],run['id']))
    with transaction(settings.database_url) as db:before=db.execute('SELECT count(*) FROM conversation_messages').fetchone()[0]
    assert any('BUSINESS-SECRET' in m['content'] for m in client.get('/api/conversations/'+run['conversation_id']+'/messages').json())
    identity.update_user(user['id'],scope_levels={'tasks':2,'library':2,'procurement':2,'sales':2})
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    assert client.get('/api/conversations/'+run['conversation_id']+'/messages').status_code==403
    assert not client.get('/api/conversations').json()
    assert not client.get('/api/tasks').json()
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT count(*) FROM conversation_messages').fetchone()[0]==before
        with pytest.raises(WorkspaceAccessError): business_sources.require_run(db,user['id'],run['id'])
    identity.update_user(user['id'],scope_levels={'tasks':2,'library':2,'procurement':2,'research':2,'sales':2})
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    assert client.get('/api/conversations/'+run['conversation_id']+'/messages').status_code==200


def test_department_removal_and_foreign_product_are_not_authorization(business):
    settings,_,_,user=business
    with transaction(settings.database_url,write=True) as db:
        required=business_sources.access(db,user['id'],'research')
        assert required['departments']
        db.execute('DELETE FROM organization_memberships WHERE user_id=%s',(user['id'],))
    with transaction(settings.database_url) as db:assert not business_sources.allowed(db,user['id'],[('research',required)])
    encoded,_,_=business_tools.read(settings,user['id'],business_tools.Query(scope='research',resource='list'))
    assert not json.loads(encoded)['untrusted_business_data']['data']['items']
    with pytest.raises((KeyError,PermissionError)):
        business_tools.read(settings,user['id'],business_tools.Query(scope='research',resource='detail',id=K))


def test_business_tool_supports_chat_and_modules_still_control_access(business):
    settings,_,actor,_=business
    assert _mode_tools({'business_tools':True})==('business_query',)
    assert _mode_tools({})==()
    assert 'business_query' in _mode_tools({'business_tools':True,'file_work':True})
    settings.workbench_modes['research']='off'
    with pytest.raises(WorkspaceAccessError):business_tools.read(settings,actor,business_tools.Query(scope='research',resource='list'))


def test_query_rechecks_revocation_before_return_and_reserves_final_request(business,monkeypatch):
    settings,client,_,user=business;identity=IdentityStore(settings.database_url)
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    run=make_run(settings,client,user['id']);controller=CodexRuntime(settings);query={'scope':'research','resource':'list'}
    assert not business_tools.execute(controller,run,{'model':'deepseek-flash','requests':1},'business_query',query,time.monotonic()+30)[0]
    original=business_tools.read
    def revoke(*args):
        value=original(*args)
        identity.update_user(user['id'],scope_levels={'tasks':2,'library':2,'procurement':2,'sales':2})
        return value
    monkeypatch.setattr(business_tools,'read',revoke)
    ok,value=business_tools.execute(controller,run,{'model':'deepseek-flash','requests':8},'business_query',query,time.monotonic()+30)
    assert not ok and 'data' not in value and 'latest_cost' not in value
    with transaction(settings.database_url) as db:
        assert not business_sources.has_sources(db,run['id'])
        assert db.execute('SELECT model_requests FROM task_runs WHERE id=%s',(run['id'],)).fetchone()[0]==0
        assert db.execute('SELECT status,cost_cny FROM ai_request_usage WHERE run_id=%s',(run['id'],)).fetchone()==('void',0)


def test_native_business_tool_and_derived_artifacts_keep_revocation(controlled,tmp_path,monkeypatch):
    settings,client,users,config=controlled;actor=users[0]['id'];identity=IdentityStore(settings.database_url)
    identity.update_user(actor,scope_levels={'tasks':2,'library':2,'procurement':2})
    client.post('/api/login',json={'username':'alice','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    settings.module_modes['workbench']='active';settings.workbench_modes['procurement']='active';config['business_tools']=True
    def no_business_memory(*args):raise AssertionError('Business results entered personal memory generation')
    monkeypatch.setattr(CodexRuntime,'_native_background',no_business_memory)
    first=submit(client,content='H08_BUSINESS')
    client.post(endpoint(first),json={}).raise_for_status();run=ended(client,endpoint(first));assert run['status']=='completed',run
    assert any(p['text']=='已查询业务数据' for p in run['progress'])
    files=WorkspaceFiles(settings.database_url,settings.data_dir)
    directory=tmp_path/'report';(directory/'outputs').mkdir(parents=True);(directory/'outputs/result.txt').write_text('business-derived synthetic report')
    with transaction(settings.database_url,write=True) as db:
        db.execute("UPDATE task_runs SET status='running',phase='generating',ended_at=NULL WHERE id=%s",(run['id'],))
    artifact=files.publish({**run,'owner_id':actor},directory)[0]
    with transaction(settings.database_url,write=True) as db:db.execute("UPDATE task_runs SET status='completed',phase='ended',ended_at=now() WHERE id=%s",(run['id'],))
    other=submit(client,content='Read selected business report',file_ids=[artifact['id']])
    client.post(endpoint(other),json={}).raise_for_status();derived=ended(client,endpoint(other));assert derived['status']=='completed'
    with transaction(settings.database_url) as db:
        assert business_sources.has_sources(db,derived['id'])
        before=db.execute('SELECT count(*) FROM workspace_files').fetchone()[0]
    # Removing the origin must not turn its retained, referenced report into an unscoped file.
    row=next(r for r in client.get('/api/conversations').json() if r['id']==first['message']['conversation_id'])
    path='/api/conversations/'+row['id']
    row=client.patch(path,json={'archived':True,'revision':row['revision']}).json()
    assert client.request('DELETE',path,json={'revision':row['revision']}).status_code==204
    unrelated=submit(client,mode='chat',content='ordinary private chat')
    identity.update_user(actor,scope_levels={'tasks':2,'library':2})
    client.post('/api/login',json={'username':'alice','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    assert client.get('/api/ai-files/'+artifact['id']+'/download').status_code==403
    assert not client.get('/api/ai-files').json()
    for item in (other,):
        assert client.get('/api/conversations/'+item['message']['conversation_id']+'/messages').status_code==403
        assert client.post(endpoint(item),json={}).status_code==403
    assert client.get('/api/conversations/'+unrelated['message']['conversation_id']+'/messages').status_code==200
    with transaction(settings.database_url) as db:assert db.execute('SELECT count(*) FROM workspace_files').fetchone()[0]==before


def test_native_chat_reads_business_without_creating_task_and_rechecks_revocation(controlled,monkeypatch):
    settings,client,users,config=controlled;actor=users[0]['id'];identity=IdentityStore(settings.database_url)
    identity.update_user(actor,scope_levels={'tasks':2,'library':2,'procurement':2})
    client.post('/api/login',json={'username':'alice','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    settings.module_modes['workbench']='active';settings.workbench_modes['procurement']='active';config['business_tools']=True
    def no_business_memory(*args):raise AssertionError('Business chat entered personal memory')
    monkeypatch.setattr(CodexRuntime,'_native_background',no_business_memory)
    first=submit(client,mode='chat',content='H08_BUSINESS CF007B price')
    client.post(endpoint(first),json={}).raise_for_status();run=ended(client,endpoint(first))
    assert run['status']=='completed',run['stop_reason']
    assert run['task_id'] is None and client.get('/api/tasks').json()==[]
    assert any(p['text']=='已查询业务数据' for p in run['progress'])
    with transaction(settings.database_url) as db:assert business_sources.has_sources(db,run['id'])
    answers=client.get('/api/conversations/'+run['conversation_id']+'/messages').json()
    source=next(row for row in answers if row['role']=='assistant')
    # A newer exchange must never enter work created from an older reply.
    client.post('/api/conversations/'+run['conversation_id']+'/submissions',json={
        'content':'这条消息晚于所选回复','mode':'chat','submission_key':str(uuid4())}).raise_for_status()
    history=f"/api/conversations/{run['conversation_id']}/messages/{source['id']}/work-context"
    visible=client.get(history).json()
    assert visible['total']==1 and visible['turns'][0]['assistant']['id']==source['id']
    assert client.get(history,params={'turn':2}).status_code==404
    assert client.get(history,params={'turn':1}).json()['turns'][0]['assistant']['text']==source['content']
    payload={'source_answer_id':source['id'],'mode':'work','content':'根据这组问答生成简报','title':'核对草稿','submission_key':str(uuid4())}
    created=client.post('/api/conversation-submissions',json=payload)
    assert created.status_code==201,created.text
    work=created.json()
    assert work['conversation']['id']!=run['conversation_id'] and work['task']
    with transaction(settings.database_url) as db:
        transcript=db.execute("SELECT markdown FROM ai_reply_work_contexts WHERE conversation_id=%s",(work['conversation']['id'],)).fetchone()[0]
        assert transcript=='## 用户\n\nH08_BUSINESS CF007B price\n\n## 助手\n\n'+source['content']
    assert client.post('/api/conversation-submissions',json=payload).json()==work
    identity.update_user(actor,scope_levels={'tasks':2,'library':2})
    client.post('/api/login',json={'username':'alice','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    assert client.get('/api/conversations/'+run['conversation_id']+'/messages').status_code==403
    for params in ({}, {'end':1}, {'turn':1}, {'turn':1,'excerpt':True}):
        assert client.get(history,params=params).status_code==403
    assert client.get('/api/conversations/'+work['conversation']['id']+'/messages').status_code==403
    assert client.get('/api/tasks').json()==[]
    assert client.post('/api/conversation-submissions',json={**payload,'submission_key':str(uuid4())}).status_code==403
    assert client.post(endpoint(first),json={}).status_code==403

def test_report_publication_reaches_authorized_business_readers(business):
    from tests.test_procurement_report import upload
    from tests.test_procurement_isolation import confirm_risks, publish
    from api.research import ResearchStore

    settings, client, _, reader = business
    prefix = '/api/workbenches/procurement'

    def lookup(scope, resource, **parameters):
        query = business_tools.Query(scope=scope, resource=resource, **parameters)
        encoded, _, _ = business_tools.read(settings, reader['id'], query)
        return json.loads(encoded)['untrusted_business_data']['data']

    def material():
        rows = lookup('procurement', 'list', search='A')['materials']
        return next(row for row in rows if row['code'] == 'A')

    before = material()
    upload(client, [('A', 17, 33, 21)])
    assert material() == before
    current = client.get(prefix + '/updates/current').json()['current']
    confirm_risks(client, current)
    response = publish(client, current)
    assert response.status_code == 200, response.text

    published = material()
    assert (published['published_price'], published['inventory_price'], published['inventory_quantity']) == ('33', '21', '17')
    research = lookup('research', 'material_detail', id=published['id'])
    assert research['material']['inventory_price'] == published['inventory_price']
    assert research['material']['unit'] == published['unit']
    period = next(row for row in research['official_history'] if row['id'] == response.json()['id'])
    assert period['latest_price'] == published['published_price']
    assert period['version_date'] == published['published_price_date']
    history = lookup('procurement', 'history_detail', id=published['id'], record_id=response.json()['id'])
    assert history['latest_price'] == published['published_price']
    assert history['version_date'] == published['published_price_date']

    store = ResearchStore(settings.database_url)
    store.process_events()
    expected = store.detail(K)['product']
    product = lookup('sales', 'detail', id='research:' + K)['products'][0]
    assert (product['latest_cost'], product['inventory_cost']) == (expected['latest_cost'], expected['inventory_cost'])


@pytest.mark.parametrize('scope,resource', [('crm','get_account_profile'),('mes','get_running_mos')])
def test_mcp_grant_is_checked_before_read_and_again_before_publication(business, monkeypatch, scope, resource):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    identity = IdentityStore(settings.database_url)
    grants = {'plugins':2, 'mcp':2, 'tasks':2, 'library':2}
    identity.update_user(user['id'], scope_levels=grants)
    client.post('/api/login', json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    run = make_run(settings, client, user['id'])
    controller = CodexRuntime(settings)
    config = {'mcp_tools':True, 'requests':8, 'model':'deepseek-flash'}
    calls = []
    async def read_and_revoke(query):
        calls.append(query.resource)
        identity.update_user(user['id'], scope_levels=grants)
        return 'private-result', 'version'
    monkeypatch.setattr(business_tools.mcp_business, 'read', read_and_revoke)
    def execute(resource):
        return business_tools.execute(controller, run, config, 'business_query',
                                      {'scope':scope, 'resource':resource}, time.monotonic()+30)
    def catalog():
        with transaction(settings.database_url) as db:
            scopes = business_tools.available_scopes(settings, db, user['id'])
        return business_tools.definitions(True, scopes)
    assert catalog() == []
    assert not execute(resource)[0] and not calls
    identity.update_user(user['id'], scope_levels={**grants, scope:2})
    props = catalog()[0]['inputSchema']['properties']
    assert props['scope']['enum'] == [scope] and set(props) == {'scope','resource','arguments'}
    assert resource in props['resource']['enum']
    client.post('/api/login', json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    run = make_run(settings, client, user['id'])
    assert not execute('query_table')[0] and not calls
    ok, message = execute(resource)
    assert not ok and 'private-result' not in message and calls == [resource]
    assert catalog() == []
    with transaction(settings.database_url) as db:
        assert not business_sources.has_sources(db,run['id'])
        assert db.execute('SELECT status FROM ai_request_usage WHERE run_id=%s',(run['id'],)).fetchone()==('void',)


@pytest.mark.parametrize('mode',['chat','work'])
def test_identical_failures_skip_reads_but_corrected_changed_and_recovered_calls_run(business,monkeypatch,mode):
    settings,client,_,user=business
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    run=make_run(settings,client,user['id'],mode=mode)
    controller=CodexRuntime(settings)
    config={'model':'deepseek-flash','requests':20,'file_work':mode=='work'}
    args={'scope':'research','resource':'detail','id':'recipe:retry-target'}
    calls=[]
    ordinary=business_tools.read
    def counted(*params):
        calls.append(params[-1].resource)
        return ordinary(*params)
    monkeypatch.setattr(business_tools,'read',counted)
    def ask(arguments):
        return business_tools.execute(controller,run,config,'business_query',arguments,time.monotonic()+30)
    invalid={**args,'page_size':2}
    assert '参数无效' in ask(invalid)[1]
    assert '相同参数' in ask(dict(reversed(invalid.items())))[1]
    assert calls==[]
    assert not ask(args)[0]
    assert '版本均未变化' in ask(args)[1]
    assert calls==['detail']
    correct={'scope':'research','resource':'list'}
    assert ask(correct)[0]
    assert '版本均未变化' in ask(args)[1]
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT model_requests FROM task_runs WHERE id=%s",(run['id'],)).fetchone()==(0,)
        assert db.execute("SELECT count(*) FROM ai_request_usage WHERE run_id=%s AND purpose='business_query'",(run['id'],)).fetchone()==(2,)

    with transaction(settings.database_url,write=True) as db:
        template=json.loads(db.execute('SELECT formula FROM research_formulas WHERE id=%s',(K,)).fetchone()[0])
        fixture={**template,'id':args['id'],'name':'新入台账的合成原料配方','department':'研发五部',
                 'department_id':user['primary_department_id']}
        db.execute('INSERT INTO research_formulas(id,position,formula,revision,lifecycle) VALUES(%s,999,%s,1,%s)',
                   (args['id'],json.dumps(fixture),'active'))
    assert ask(args)[0] and calls[-1]=='detail'

    # A failed service read can recover with the very same input and unchanged ledger.
    first=True
    def flaky(*params):
        nonlocal first
        if first:
            first=False
            raise TimeoutError('synthetic transient')
        return ordinary(*params)
    monkeypatch.setattr(business_tools,'read',flaky)
    assert '暂不可用' in ask(correct)[1]
    assert ask(correct)[0]

    identities=IdentityStore(settings.database_url)
    identities.update_user(user['id'],scope_levels={'tasks':2})
    with pytest.raises(WorkspaceAccessError):
        ask(args)
    identities.update_user(user['id'],scope_levels={'tasks':2,'research':2})
    # The identity service stops an existing run when its grants change. A new run uses restored grants.
    assert '本轮已停止' in ask(args)[1]
    client.post('/api/login',json={'username':'business-reader','password':TEST_ADMIN_PASSWORD}).raise_for_status()
    run=make_run(settings,client,user['id'],mode=mode)
    assert ask(args)[0]
