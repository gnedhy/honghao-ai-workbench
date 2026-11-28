from uuid import uuid4
from api.identity import IdentityStore
from api.postgres import transaction
from tests.test_ai_workspace import workspace, login, submit


def test_ai_revocation_preserves_general_feedback_only(workspace):
    settings, client, users = workspace
    login(client, 'alice')
    actor = users[0]['id']
    assert client.get('/api/admin/mcp-connections').status_code == 403
    IdentityStore(settings.database_url).update_user(actor, ai_enabled=False)
    path = '/api/feedback/answers/' + str(uuid4())
    assert client.get(path).status_code == 401
    login(client, 'alice')
    assert client.get('/api/feedback').status_code == 200
    assert client.get(path + '/evidence').status_code == 403
    assert client.put(path, json={'vote':'up'}).status_code == 403


def test_answer_feedback_owner_admin_and_reversible_vote(workspace):
    settings,client,users=workspace
    login(client,'alice');receipt=submit(client,'核算 12 × 8.5')
    conversation=receipt['conversation']['id'];message=str(uuid4());run=str(uuid4())
    with transaction(settings.database_url,write=True) as db:
        source=db.execute("SELECT id FROM conversation_messages WHERE conversation_id=%s AND role='user'",(conversation,)).fetchone()[0]
        db.execute("""INSERT INTO task_runs(id,owner_id,conversation_id,input_message_id,status,started_at,ended_at,runtime_version,phase,output)
            VALUES(%s,%s,%s,%s,'completed','2026-10-23','2026-10-23','test','ended','102 元')""",(run,users[0]['id'],conversation,source))
        db.execute("""INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,run_id)
            VALUES(%s,%s,%s,'assistant','work','102 元','2026-10-23',%s)""",(message,conversation,users[0]['id'],run))
    path='/api/feedback/answers/'+message
    assert client.get(path).json()['vote'] is None
    assert client.put('/api/feedback/answers/'+source,json={'vote':'up'}).status_code==404
    assert client.put(path,json={'vote':'up'},headers={'origin':'https://foreign.invalid'}).status_code==403
    assert client.put(path,json={'vote':'up','owner_id':users[1]['id']}).status_code==422
    assert client.put(path,json={'vote':'down','note':'a'*1001}).status_code==422
    assert client.put(path,json={'vote':'up'}).json()['vote']=='up'
    assert client.put(path,json={'vote':'up'}).status_code==200
    assert client.put(path,json={'vote':'down','reason':'文件或排版问题','note':'排版需调整'}).status_code==200
    assert client.get(path).json()['note']=='排版需调整'
    messages=client.get('/api/conversations/'+conversation+'/messages').json()
    assert next(m for m in messages if m['id']==message)['answer_rating']['vote']=='down'
    assert client.get('/api/feedback').json()==[]
    assert client.get('/api/feedback/answers').status_code==403
    assert client.get(path+'/detail').status_code==403
    login(client,'bob')
    assert client.get(path).status_code==404
    assert client.put(path,json={'vote':None}).status_code==404
    login(client,'test-admin')
    assert client.put(path,json={'vote':'up'}).status_code==404
    rows=client.get('/api/feedback/answers?vote=down').json();assert len(rows)==1
    assert client.get('/api/feedback/answers?vote=up').json()==[]
    assert client.get('/api/feedback/answers?offset=1').json()==[]
    detail=client.get(path+'/detail').json();assert detail['answer']=='102 元' and detail['question']=='核算 12 × 8.5'
    assert detail['run_id']==run and detail['files']==[]
    login(client,'alice')
    assert client.put(path,json={'vote':'up','note':'discard'}).json()['note']==''
    assert client.put(path,json={'vote':None}).status_code==200
    login(client,'test-admin')
    assert client.get('/api/feedback/answers').json()==[]
    assert client.get(path+'/detail').status_code==404
