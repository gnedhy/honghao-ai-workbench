"""Persistent admission and independent conversation dispatch on the dedicated test database."""
from concurrent.futures import ThreadPoolExecutor
import threading
import time
from unittest.mock import Mock
from uuid import uuid4

from api.codex_runtime import CodexRuntime, _finish
from api.database import Database
from api.identity import IdentityStore
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended
from tests.test_ai_workspace import login, submit


def wait_for(predicate, seconds=20):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        if predicate():return
        time.sleep(.02)
    raise AssertionError('Queue condition did not settle')


def test_admin_settings_are_private_revisioned_and_credentials_never_return(controlled, monkeypatch):
    settings,client,users,_=controlled
    assert client.get('/api/admin/ai-config').status_code==403
    assert client.get('/api/admin/ai-usage').status_code==403
    assert client.get('/api/admin/ai-queue').status_code==403
    assert client.post('/api/admin/ai-config/prices/sync').status_code==403
    catalog=client.get('/api/me/ai-models').json()
    assert catalog['default_effort']=='high' and catalog['models'][0]['id']=='deepseek-flash'
    login(client,'test-admin')
    runtime = client.app.state.ai_runtime
    with monkeypatch.context() as patch:
        inspect = Mock(wraps=runtime._config)
        patch.setattr(runtime, '_config', inspect)
        initial=client.get('/api/admin/ai-config').json()
        inspect.assert_called_once_with(diagnostic=True)
    assert initial['runtime']['status'] == 'configured' and initial['credential']['configured']
    assert initial['models']['value']['enabled_models']==['deepseek-flash']
    assert all('auto' in model['efforts'] for model in initial['model_capabilities'])
    assert all(model['output_tokens'] == model['provider_max_output_tokens'] > 4096
               for model in initial['model_capabilities'])
    value={**initial['models']['value'],'default_effort':'max'}
    result=client.put('/api/admin/ai-config/models',json={'revision':initial['models']['revision'],'value':value})
    assert result.status_code==200
    assert client.put('/api/admin/ai-config/models',json={'revision':initial['models']['revision'],'value':value}).status_code==409
    secret='sk-'+'SyntheticOnlyDoNotSend'+uuid4().hex
    assert client.post('/api/admin/ai-config/credential',json={'key':secret}).status_code==200
    assert secret not in client.get('/api/admin/ai-config').text
    assert secret not in client.get('/api/admin/audit-events').text
    login(client,'alice')
    assert client.get('/api/me/ai-models').json()['default_effort']=='max'
    receipt=submit(client)
    run=client.post(endpoint(receipt),json={'effort':'high'}).json()
    assert run['effort']=='high' and run['model']=='deepseek-flash'
    assert ended(client,endpoint(receipt))['status']=='completed'


def test_parallel_runs_per_owner_and_across_users(controlled,monkeypatch):
    settings,client,users,_=controlled
    controller=client.app.state.ai_runtime
    database=Database(settings.database_url)
    # The old DB defaults of one global worker and two queued turns must have no effect.
    release=threading.Event()
    def execute(self,run,*args):
        release.wait(20)
        with transaction(settings.database_url,write=True) as db:
            _finish(db,run['id'],'completed')
    monkeypatch.setattr(CodexRuntime,'_execute',execute)
    actors=[users[0]['id']]*5+[users[1]['id']]
    receipts=[database.create_conversation_submission('Parallel',None,'work' if n%2 else 'chat','Test',str(uuid4()),actor_id=actor) for n,actor in enumerate(actors)]
    try:
        with ThreadPoolExecutor(max_workers=len(actors)) as pool:
            runs=list(pool.map(lambda row:controller.start(row[1]['message']['conversation_id'],row[1]['message']['id'],row[0]),zip(actors,receipts)))
        assert len({run['id'] for run in runs})==6
        assert controller.queue_status()['running']==6
        visible=client.get('/api/conversations').json()
        assert {row['id'] for row in visible if row['is_running']}=={run['conversation_id'] for run in runs[:5]}
        assert controller.control.usage()['totals']['requests']==0
    finally:release.set()
    wait_for(lambda:not controller.queue_status()['items'])
    assert not any(row['is_running'] for row in client.get('/api/conversations').json())
    others = controller.queue_status(users[0]['id'])
    assert len(others['recent']) == 5
    assert len(controller.queue_status(recent_limit=100)['recent']) == 6
    assert len(others['hours']) == 24 and sum(hour['total'] for hour in others['hours']) == 6
    assert not any(hour['failed'] for hour in others['hours'])
    assert all(row['ended_at'] and row['status'] == 'completed' for row in others['recent'])
    assert all(row['title'] == ('Parallel' if row['owner_id'] == users[0]['id'] else None) for row in others['recent'])
    login(client,'test-admin')
    monitored = client.get('/api/admin/ai-queue').json()
    assert all(row['owner_name'] and row['title'] is None and 'conversation_id' not in row for row in monitored['recent'])


def test_parallel_chat_and_work_stop_is_local(controlled):
    _,client,_,_=controlled
    first=submit(client,mode='chat',content='LONG')
    second=submit(client,mode='work',content='LONG')
    runs=[client.post(endpoint(receipt),json={}).json() for receipt in (first,second)]
    wait_for(lambda:all(client.get(endpoint(receipt)).json()['output'] for receipt in (first,second)))
    def stop(run):
        assert client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop',json={}).is_success
    stop(runs[0])
    assert ended(client,endpoint(first))['status']=='stopped'
    assert client.get(endpoint(second)).json()['status']=='running'
    stop(runs[1])
    assert ended(client,endpoint(second))['status']=='stopped'


def test_queue_survives_restart_and_expired_or_revoked_input_is_not_sent(controlled,monkeypatch):
    settings,client,users,_=controlled
    controller=client.app.state.ai_runtime
    # Simulate shutdown between accepting a submission and starting its worker.
    monkeypatch.setattr(CodexRuntime,'_execute',lambda *args:None)
    first=submit(client,mode='chat');client.post(endpoint(first),json={})
    monkeypatch.setattr(controller,'_dispatch',lambda:None)
    pending=submit(client,mode='chat');queued=client.post(endpoint(pending),json={}).json()
    assert queued['status']=='queued' and queued['started_at'] is None
    controller.close()
    recovered=CodexRuntime(settings)
    try:
        recovered.recover()
        wait_for(lambda:recovered.get(pending['message']['conversation_id'],pending['message']['id'],users[0]['id'])['status']=='running')
        with transaction(settings.database_url) as db:
            assert db.execute('SELECT status FROM task_runs WHERE id=%s',(queued['id'],)).fetchone()[0]=='running'
            assert db.execute('SELECT status FROM task_runs WHERE input_message_id=%s',(first['message']['id'],)).fetchone()[0]=='stopped'
        next_input=submit(client,mode='chat')
        dispatch=recovered._dispatch
        monkeypatch.setattr(recovered,'_dispatch',lambda:None)
        other=recovered.start(next_input['message']['conversation_id'],next_input['message']['id'],users[0]['id'])
        with transaction(settings.database_url,write=True) as db:
            db.execute("UPDATE task_runs SET queued_at=(now()-interval '31 minutes')::text WHERE id=%s",(other['id'],))
        dispatch()
        with transaction(settings.database_url) as db:
            assert db.execute('SELECT status,stop_reason FROM task_runs WHERE id=%s',(other['id'],)).fetchone()==('blocked','queue_expired')
        assert recovered.control.usage()['totals']['requests']==0
    finally:recovered.close()


def test_regrant_does_not_revive_previously_revoked_queue(controlled,monkeypatch):
    settings,client,users,_=controlled
    controller=client.app.state.ai_runtime
    monkeypatch.setattr(CodexRuntime,'_execute',lambda *args:None)
    first=submit(client,mode='chat');active=client.post(endpoint(first),json={}).json()
    dispatch=controller._dispatch
    monkeypatch.setattr(controller,'_dispatch',lambda:None)
    second=submit(client,mode='chat');queued=client.post(endpoint(second),json={}).json()
    assert queued['status']=='queued'
    identity=IdentityStore(settings.database_url)
    identity.update_user(users[0]['id'],ai_enabled=False)
    identity.update_user(users[0]['id'],ai_enabled=True)
    with transaction(settings.database_url,write=True) as db:_finish(db,active['id'],'blocked','permission_changed')
    dispatch()
    saved=controller.get(queued['conversation_id'],queued['input_message_id'],users[0]['id'])
    assert saved['status']=='blocked' and saved['stop_reason']=='permission_changed' and saved['started_at'] is None
    assert controller.control.usage()['totals']['requests']==0
