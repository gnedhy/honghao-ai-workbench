"""Mode integration with deterministic stdio, not native Linux verification."""
import time
import tomllib
import pytest
from uuid import uuid4

from api import codex_runtime as runtime
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended
from tests.test_ai_workspace import login, submit


@pytest.mark.parametrize("selected", [["表格"], []])
def test_plan_question_restores_and_answers_once(controlled, selected):
    _, client, _, config = controlled
    value=submit(client,content='H06_PLAN',execution_mode='plan')
    assert value['message']['execution_mode']=='plan'
    path=endpoint(value)
    assert client.post(path,json={}).status_code==200
    until=time.monotonic()+10
    while time.monotonic()<until:
        run=client.get(path).json()
        if run.get('question'):break
        time.sleep(.03)
    assert run['status']=='waiting' and run['execution_mode']=='plan'
    assert client.get(path).json()['question']==run['question']
    assert next(c for c in client.get('/api/conversations').json() if c['id']==run['conversation_id'])['needs_input']
    answer_path=f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/answer'
    answer={'question_id':run['question']['id'],'answers':{'format':selected}}
    login(client,'bob')
    assert client.post(answer_path,json=answer).status_code==404
    login(client,'alice')
    assert client.post(answer_path,json={**answer,'answers':{'wrong':['表格']}}).status_code==409
    assert client.post(answer_path,json={**answer,'answers':{'format':['a','b']}}).status_code==422
    assert client.post(answer_path,json=answer).status_code==200
    assert client.post(answer_path,json=answer).status_code==200
    assert client.post(answer_path,json={**answer,'answers':{'format':['文字']}}).status_code==409
    result=ended(client,path)
    assert result['status']=='completed' and result['question'] is None
    assert not next(c for c in client.get('/api/conversations').json() if c['id']==run['conversation_id'])['needs_input']
    assert result['plan']=='合成计划：先核对数据，再生成成果。'
    assert result['output'].endswith(result['plan'])
    assert '我先确认报告格式' not in result['output']
    assert [e['text'] for e in result['progress'] if e.get('replace')]==['我先确认报告格式，再整理计划。','先计算，再确认。','需要先了解你的偏好。']
    assert '先计算，再确认。' not in result['output']
    rows=[e for e in result['progress'] if e.get('replace') or e['kind']=='tool']
    preparation, *plan_rows = rows
    assert (preparation['kind'], preparation['text']) == ('tool', '已准备技能')
    assert [e['kind'] for e in plan_rows]==['message','message','tool','message']
    assert plan_rows[2]['detail']=='python3 -c "print(71*29)"\n\n2059'
    assert '需要先了解你的偏好' not in result['output']
    assert [e['text'] for e in result['progress'] if e['kind']=='status']==['等待你补充信息','已补充信息']
    assert client.get(path).json()['progress']==result['progress']
    # 计划写好但没执行：任务不是「待验收」，也不能验收
    task=client.get('/api/tasks/'+value['task']['id']).json()
    assert task['status']=='review' and task['plan_ready'] is True
    assert next(t for t in client.get('/api/tasks').json() if t['id']==task['id'])['plan_ready'] is True
    accept={'revision':task['revision'],'run_id':run['id']}
    assert client.post(f'/api/tasks/{task["id"]}/acceptance',json=accept).status_code==409
    home=next(config['runtime_root'].parent.rglob('config.toml'))
    permissions=tomllib.loads(home.read_text())['permissions']['honghao']['filesystem']
    assert all(access!='write' for access in permissions.values())
    messages=client.get(f'/api/conversations/{run["conversation_id"]}/messages').json()
    assert messages[0]['execution_mode']=='plan' and messages[0]['plan'] is None
    reply=next(m for m in messages if m['role']=='assistant')
    assert reply['plan']==result['plan'] and reply['content'].endswith(reply['plan'])
    plan_path=f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/plan'
    saved=client.get(plan_path)
    assert saved.text==result['plan'] and saved.headers['content-type'].startswith('text/markdown') and 'attachment' in saved.headers['content-disposition']
    assert client.get(plan_path+'?actor=00000000-0000-0000-0000-000000000000').status_code==403
    login(client,'bob')
    assert client.get(plan_path).status_code==404
    login(client,'alice')


@pytest.mark.parametrize('execution', ['default', 'goal'])
def test_work_waits_for_missing_information_in_every_mode(controlled, execution):
    _, client, _, config = controlled
    value = submit(client, content='H06_ASK', execution_mode=execution)
    path = endpoint(value)
    assert client.post(path, json={}).status_code == 200
    until = time.monotonic()+10
    while time.monotonic() < until:
        run = client.get(path).json()
        if run.get('question') or run['status'] not in ('queued', 'running'): break
        time.sleep(.03)
    assert run['status'] == 'waiting', (run['stop_reason'], [e['text'] for e in run['progress']])
    features = tomllib.loads(next(config['runtime_root'].parent.rglob('config.toml')).read_text())['features']
    assert features['default_mode_request_user_input'] is True
    answer = {'question_id': run['question']['id'], 'answers': {'format': ['表格'], 'detail': []}}
    assert client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/answer', json=answer).is_success
    run = ended(client, path)
    assert run['status'] == 'completed' and run['question'] is None
    answered = next(e for e in run['progress'] if e['text'] == '已补充信息')
    assert answered['detail'] == '使用哪种格式？ 表格（便于核对）\n需要多详细？ 由 AI 判断'
    assert [(a['value'], a['note'], a['skipped']) for a in answered['answers']] == [('表格', '便于核对', False), ('由 AI 判断', '', True)]
    if execution == 'goal':
        assert run['goal'] == {'objective': 'H06_ASK\n\n已确认的信息：\n' + answered['detail'], 'status': 'complete'}


def test_modes_are_frozen_and_work_only(controlled):
    _,client,_,_=controlled
    payload={'mode':'chat','content':'not work','title':'test','execution_mode':'plan','submission_key':str(uuid4())}
    assert client.post('/api/conversation-submissions',json=payload).status_code==409
    payload.update(mode='work')
    assert client.post('/api/conversation-submissions',json=payload).status_code==201
    assert client.post('/api/conversation-submissions',json=payload).status_code==201
    payload.update(execution_mode='goal')
    assert client.post('/api/conversation-submissions',json=payload).status_code==409


def test_goal_complete_and_stop(controlled):
    _,client,_,_=controlled
    value=submit(client,content='H06_GOAL',execution_mode='goal')
    path=endpoint(value)
    client.post(path,json={})
    result=ended(client,path)
    assert result['status']=='completed', result
    assert result['goal']=={'objective':'H06_GOAL','status':'complete'}
    value=submit(client,content='H06_GOAL LONG',execution_mode='goal')
    path=endpoint(value)
    client.post(path,json={})
    until=time.monotonic()+10
    while time.monotonic()<until:
        run=client.get(path).json()
        if (run.get('goal') or {}).get('status')=='active':break
        time.sleep(.03)
    assert run['goal']['status']=='active'
    assert client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop',json={}).status_code==200
    result=ended(client,path)
    assert result['status']=='stopped' and result['goal']['status']=='paused'


def test_mode_tool_boundaries():
    assert 'apply_patch' not in runtime._mode_tools({'file_work':True,'execution_mode':'plan'})
    assert 'request_user_input' in runtime._mode_tools({'file_work':True,'execution_mode':'plan'})
    assert 'update_goal' in runtime._mode_tools({'file_work':True,'execution_mode':'goal'})
    assert runtime._mode_tools({'file_work':True})==(*runtime.FILE_TOOLS,'request_user_input')
    assert runtime._mode_tools({})==()


def test_goal_budget_and_recovery_do_not_report_active(controlled):
    settings,client,_,_=controlled
    value=submit(client,content='H06_GOAL_BUDGET',execution_mode='goal')
    path=endpoint(value)
    client.post(path,json={})
    result=ended(client,path)
    assert result['status']=='blocked' and result['stop_reason']=='goal_budgetLimited'
    assert result['goal']['status']=='budgetLimited'
    with transaction(settings.database_url,write=True) as db:
        db.execute("UPDATE task_runs SET status='running',phase='generating',output='',ended_at=NULL,stop_reason=NULL WHERE id=%s",(result['id'],))
        runtime._event(db,result['id'],'state',{'goal':{'objective':'synthetic','status':'active'},'question':{'id':'stale','questions':[]}})
        runtime._finish(db,result['id'],'stopped','controller_restart')
    restored=client.get(path).json()
    assert restored['goal']['status']=='paused' and restored['question'] is None


def test_plan_progress_replaces_previous_steps_and_excludes_other_threads(controlled):
    _,client,_,_=controlled
    receipt = submit(client, content='H06_STEPS', execution_mode='plan')
    assert client.post(endpoint(receipt),json={}).is_success
    run = ended(client,endpoint(receipt))
    assert run['status'] == 'completed'
    steps = [entry for entry in run['progress'] if entry['id'] == 'work-plan']
    assert [entry['text'] for entry in steps] == ['- 进行中 · 核对台账', '- 已完成 · 核对台账']
    assert all(entry['replace'] for entry in steps)
    assert '核对台账' not in run['output']
