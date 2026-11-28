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
    IdentityStore(settings.database_url).update_user(owner,scope_levels={'tasks':2,'procurement':2})
    login(client,'alice');receipt=submit(client,'查询合成原料价格')
    conversation=receipt['conversation']['id'];run=str(uuid4());message=str(uuid4());query=str(uuid4())
    arguments={'scope':'procurement','resource':'list','search':'A'}
    result={'source':'/api/workbenches/procurement/overview','queried_at':'2026-11-12T08:40:00+00:00',
        'data_version':'original','data':{'materials':[{'code':'A','published_price':'5','inventory_price':'4','unit':'kg','published_price_date':'2026-09-11'}]}}
    with transaction(settings.database_url,write=True) as db:
        db.execute('''INSERT INTO task_runs(id,owner_id,conversation_id,input_message_id,status,started_at,ended_at,runtime_version,phase,output)
            VALUES(%s,%s,%s,%s,'completed','2026-11-12','2026-11-12','test','ended','行情5元/kg，库存4元/kg')''',(run,owner,conversation,receipt['message']['id']))
        db.execute('''INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,run_id)
            VALUES(%s,%s,%s,'assistant','work','行情5元/kg，库存4元/kg','2026-11-12',%s)''',(message,conversation,owner,run))
        db.execute('''INSERT INTO ai_business_queries(id,owner_id,run_id,scope,access,parameters,data_version)
            VALUES(%s,%s,%s,'procurement',%s,%s,'original')''',(query,owner,run,Jsonb({'admin':False,'departments':[]}),Jsonb(arguments)))
        db.execute('INSERT INTO ai_business_sources(run_id,query_id) VALUES(%s,%s)',(run,query))
        _event(db,run,'state',{'progress':{'id':'query1','kind':'tool','text':'已查询业务数据','detail':json.dumps(arguments)+'\n'+json.dumps({'untrusted_business_data':result})}})
    return settings,client,owner,conversation,run,message


def test_evidence_history_inheritance_and_owner_boundary(evidence_answer):
    settings,client,owner,conversation,run,message=evidence_answer
    path='/api/feedback/answers/'+message
    response=client.get(path+'/evidence');assert response.status_code==200,response.text
    value=response.json();assert value['state']=='complete'
    source=value['sources'][0]
    assert source['units']==['元/kg'] and source['price_dates']==['2026-09-11'] and not source['inherited']
    assert source['queried_at']=='2026-11-12T08:40:00+00:00'
    assert 'published_price' not in response.text and 'original' not in response.text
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
    assert old['state']=='incomplete' and old['sources'][0]['price_dates']==[]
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
    IdentityStore(settings.database_url).update_user(owner,scope_levels={'tasks':2,'procurement':2})
    login(client,'alice')
    assert client.get(path+'/evidence').json()['state']=='complete'
    login(client,'test-admin');assert client.get(path+'/detail').json()['evaluation']['expected']=='库存4元/kg，价差1元/kg'
