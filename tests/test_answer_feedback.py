from uuid import uuid4
from api.airesults_review import ModelClient
from api.answer_feedback import CHECK_STEP_CHARS, check_material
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


def test_answer_feedback_owner_admin_and_reversible_vote(workspace, monkeypatch):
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
    assert client.post(path+'/check').status_code==403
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
    seen=[]
    def ask(actor,instructions,content,name,schema):
        seen.append(''.join(part['text'] for part in content));return {'problem':'排版错位','cause':'材料里看不出原因','suggestion':'先看表格'}
    monkeypatch.setattr(ModelClient,'ask',lambda self,*args:ask(*args))
    assert client.post(path+'/check',headers={'origin':'https://foreign.invalid'}).status_code==403
    assert client.post(path+'/check').json()['problem']=='排版错位'
    assert all(text in seen[0] for text in ('文件或排版问题；排版需调整','核算 12 × 8.5','102 元','【前面的对话】\n没有'))
    login(client,'alice')
    assert client.put(path,json={'vote':'up','note':'discard'}).json()['note']==''
    assert client.put(path,json={'vote':None}).status_code==200
    login(client,'test-admin')
    assert client.get('/api/feedback/answers').json()==[]
    assert client.get(path+'/detail').status_code==404

def test_check_material_keeps_results_and_earlier_choices():
    row={'reason':'内容不准确','note':'','question':'查询示例部门','answer':'截至 23 日','answered_at':'2026-12-24'}
    history=[{'role':'assistant','content':'本月至今：1–23 日（截至最近完整业务日）'}]
    def text(details,earlier=()): return ''.join(part['text'] for part in check_material(row,[{'text':'查询','detail':d} for d in details],earlier))
    full=text(['x'*3000+'示例子部门 75 单'],history)
    assert '示例子部门 75 单' in full and '截至最近完整业务日' in full and '没有放进来' not in full
    assert '这里还有 7 个字没有放进来' in text(['y'*(CHECK_STEP_CHARS+7)])
    many=text(['z'*CHECK_STEP_CHARS]*8);assert len(many)<130000 and many.count('没有放进来')==2


def test_attach_authorized_retest_to_current_feedback_standard(workspace):
    settings,client,users=workspace
    login(client,'alice')
    owner=users[0]['id']
    question='查询合成原料价格'
    original_input=submit(client,question)
    def run_for(receipt,actor,output,when):
        run_id=str(uuid4())
        with transaction(settings.database_url,write=True) as db:
            db.execute("""INSERT INTO task_runs(id,owner_id,conversation_id,input_message_id,status,started_at,ended_at,runtime_version,phase,output)
                VALUES(%s,%s,%s,%s,'completed',%s,%s,'test','ended',%s)""",
                (run_id,actor,receipt['conversation']['id'],receipt['message']['id'],when,when,output))
        return run_id
    original=run_for(original_input,owner,'原回答','2026-11-01')
    message=str(uuid4())
    with transaction(settings.database_url,write=True) as db:
        db.execute("""INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,run_id)
            VALUES(%s,%s,%s,'assistant','work','原回答','2026-11-01',%s)""",
            (message,original_input['conversation']['id'],owner,original))
    path='/api/feedback/answers/'+message
    assert client.put(path,json={'vote':'down'}).status_code==200
    receipt=submit(client,question)
    rerun=run_for(receipt,owner,'复测读取到的回答','2026-11-02')
    previous=run_for(receipt,owner,'较早运行','2026-10-20')
    wrong_question=run_for(submit(client,'另一个问题'),owner,'无关回答','2026-11-03')
    login(client,'bob')
    other=run_for(submit(client,question),users[1]['id'],'他人回答','2026-11-03')
    link=path+'/evaluation/run'
    assert client.put(link,json={'run_id':rerun,'included_at':'old'}).status_code==403
    login(client,'test-admin')
    assert client.put(link,json={'run_id':rerun,'included_at':'old'}).status_code==409
    standard={'expected':'原料价格及具体单位必须与真实记录相符'}
    stamp=client.put(path+'/evaluation',json=standard).json()['included_at']
    payload={'run_id':rerun,'included_at':stamp}
    for invalid in (original,previous,wrong_question,other):
        assert client.put(link,json={**payload,'run_id':invalid}).status_code==404
    assert client.put(link,json={**payload,'status':'pass','checks':[]}).status_code==422
    assert client.put(link,json=payload,headers={'origin':'https://invalid.test'}).status_code==403
    report=client.put(link,json=payload)
    assert report.status_code==200,report.text
    assert report.json()['status']=='incomplete'
    assert report.json()['answer']=='复测读取到的回答' and report.json()['run_id']==rerun
    assert client.put(path+'/evaluation',json=standard).json()['included_at']==stamp
    assert client.get(path+'/detail').json()['retest']==report.json()
    listing=client.get('/api/feedback/answers').text
    assert rerun not in listing and '复测读取' not in listing

    # A source specific to the replay must be re-authorized even when the original remains readable.
    from psycopg.types.json import Jsonb
    from api.codex_runtime import _event
    import json
    grant=IdentityStore(settings.database_url)
    grant.update_user(owner,scope_levels={'tasks':2,'airesults':2})
    args={'scope':'airesults','resource':'overview'}
    result={'source':'/api/workbenches/airesults/overview','queried_at':'2026-11-02T00:00:00Z',
            'data_version':'version-1','data':{'period':{'id':'2026-11'}}}
    query=str(uuid4())
    with transaction(settings.database_url,write=True) as db:
        db.execute("""INSERT INTO ai_business_queries(id,owner_id,run_id,scope,access,parameters,data_version)
            VALUES(%s,%s,%s,'airesults',%s,%s,'version-1')""",
            (query,owner,rerun,Jsonb({'admin':False,'departments':[]}),Jsonb(args)))
        db.execute("INSERT INTO ai_business_sources(run_id,query_id) VALUES(%s,%s)",(rerun,query))
        _event(db,rerun,'state',{'progress':{'id':'q1','kind':'tool','text':'已查询业务数据',
            'detail':json.dumps(args)+'\n'+json.dumps({'untrusted_business_data':result})}})
    checked=client.get(path+'/detail').json()['retest']
    assert checked['status']=='review' and checked['evidence']['state']=='complete'
    assert checked['checks'][-1]['status']=='review'
    grant.update_user(owner,scope_levels={'tasks':2})
    assert client.get(path+'/detail').status_code==403 and client.put(link,json=payload).status_code==403
    assert rerun not in client.get('/api/feedback/answers').text
    grant.update_user(owner,scope_levels={'tasks':2,'airesults':2})
    assert client.get(path+'/detail').json()['retest']==checked
    bad=run_for(receipt,owner,'published_price','2026-11-04')
    assert client.put(link,json={**payload,'run_id':bad}).json()['status']=='fail'
    client.put(path+'/evaluation',json={'expected':'新标准'})
    assert client.get(path+'/detail').json()['retest'] is None
    assert client.put(link,json=payload).status_code==409
    login(client,'alice')
    assert client.put(path,json={'vote':None}).status_code==200
    login(client,'test-admin')
    assert client.get(path+'/detail').status_code==404
