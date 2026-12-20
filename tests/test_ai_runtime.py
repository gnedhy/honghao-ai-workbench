"""Owned PostgreSQL + real controller/stdio; model, Linux scope and sandbox are mocked."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import sys
import time
import io
import json
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
import tomllib
from uuid import UUID, uuid4
from unittest.mock import Mock

import pytest

from api import codex_runtime as runtime
from api.identity import IdentityStore
from api.postgres import transaction
from tests.helpers import authenticated_client, TEST_ADMIN_PASSWORD
from tests.test_ai_workspace import login, submit
from tests.test_tasks import chat_and_task_settings

ORIGINAL_PROXY = runtime.CodexRuntime._proxy
ORIGINAL_STOP_SCOPE = runtime.CodexRuntime._stop_scope
ORIGINAL_RPC = runtime._Rpc


def test_native_context_policy_is_independent_of_run_budget(tmp_path):
    config = {'binary':tmp_path/'codex', 'catalog':tmp_path/'models.json', 'key_file':tmp_path/'key', 'tokens':runtime.MODEL_CONTEXT_WINDOW}
    values = tomllib.loads(runtime._configuration(config,tmp_path/'home',tmp_path/'cwd',9,None))
    assert values['agents']['enabled'] is False and values['features']['multi_agent_v2'] is False
    assert values['model_context_window'] == 1048576
    assert values['model_reasoning_effort'] == 'high'
    assert 'model_auto_compact_token_limit' not in values
    assert runtime.AUTO_COMPACT_TOKENS == 943718
    for enabled in (False, True):
        memories = tomllib.loads(runtime._configuration({**config, 'memory_enabled':enabled},tmp_path/'home',tmp_path/'cwd',9,None))['memories']
        assert memories['version'] == 'v2' and memories['dual_write'] is False
        assert memories['generate_memories'] is enabled and memories['use_memories'] is enabled
    (tmp_path/'home/memories').mkdir(parents=True)
    legacy = tomllib.loads(runtime._configuration(config,tmp_path/'home',tmp_path/'cwd',9,None))['memories']
    assert legacy['version'] == 'v1' and legacy['dual_write'] is False


@pytest.fixture
def controlled(tmp_path, monkeypatch):
    monkeypatch.setattr(runtime.os, 'geteuid', lambda: 1001, raising=False)
    settings = chat_and_task_settings(tmp_path / 'data')
    root = tmp_path / 'runtime'; root.mkdir()
    key = tmp_path / 'synthetic-key'; key.write_text('sk-' + 'synthetic' * 5)
    config = {name: value[0] for name, value in runtime.LIMITS.items()}
    config.update(binary=Path(sys.executable), catalog=Path('scripts/fixtures/codex-h01-models.json').resolve(),
                  key_file=key, runtime_root=root, fingerprint='synthetic')
    rpc = runtime._Rpc
    monkeypatch.setattr(runtime.CodexRuntime, '_config', lambda self, *, diagnostic=False: config.copy())
    monkeypatch.setattr(runtime.CodexRuntime, '_sandbox', lambda *args: None)
    monkeypatch.setattr(runtime.CodexRuntime, '_native_background', lambda *args: None)
    monkeypatch.setattr(runtime.CodexRuntime, '_stop_scope', lambda *args: True)
    monkeypatch.setattr(runtime, '_protected', lambda path, **kwargs: Path(path).resolve())

    class NoNetwork:
        server_port = 9
        stopping = runtime.threading.Event()
        active_socket = None
        active_reservations = 0
        def shutdown(self): pass
        def server_close(self): pass
    monkeypatch.setattr(runtime.CodexRuntime, '_proxy', lambda *args: NoNetwork())
    def simulated_rpc(command, cwd, env, **kwargs):
        # Windows Winsock needs SystemRoot; this is only the synthetic subprocess.
        if runtime.os.name == 'nt': env = {**env, 'SystemRoot': runtime.os.environ['SystemRoot']}
        if config.get('compaction_release'):
            env = {**env, 'H05_COMPACTION_RELEASE': str(config['compaction_release'])}
        return rpc([sys.executable, str(Path('tests/fixtures/codex-runtime-stub.py').resolve())], cwd, env, **kwargs)
    monkeypatch.setattr(runtime, '_Rpc', simulated_rpc)
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        users = [store.create_user(username=name, display_name=name, department=None,
            password=TEST_ADMIN_PASSWORD, ai_enabled=True, scope_levels={'tasks':2, 'library':2, 'plugins':2, 'skills':2}) for name in ('alice', 'bob')]
        login(client, 'alice')
        yield settings, client, users, config


def endpoint(value):
    return f'/api/conversations/{value["message"]["conversation_id"]}/messages/{value["message"]["id"]}/execution'


def test_diagnostic_file_hash_reuse_and_replacement(tmp_path, monkeypatch):
    binary = tmp_path / 'codex'
    binary.write_bytes(b'valid')
    expected = runtime.hashlib.sha256(b'valid').hexdigest()
    digest = Mock(wraps=runtime.hashlib.file_digest)
    monkeypatch.setattr(runtime.hashlib, 'file_digest', digest)
    verified = {}
    runtime._verify_file_hash(binary, expected, verified)
    runtime._verify_file_hash(binary, expected, verified)
    assert digest.call_count == 1
    runtime._verify_file_hash(binary, expected)
    assert digest.call_count == 2
    replacement = tmp_path / 'replacement'
    replacement.write_bytes(b'other')
    replacement.replace(binary)
    with pytest.raises(runtime.RuntimeBlocked, match='runtime_version'):
        runtime._verify_file_hash(binary, expected, verified)
    assert digest.call_count == 3


def ended(client, path):
    until = time.monotonic() + 15
    while time.monotonic() < until:
        response = client.get(path); assert response.status_code == 200
        value = response.json()
        if value and value['phase'] == 'ended': return value
        time.sleep(0.03)
    raise AssertionError('Controller did not reach a terminal state')


def test_synthetic_compaction_waits_for_explicit_ui_release(controlled, tmp_path):
    _, client, _, config = controlled
    release = tmp_path / 'compaction-release'
    config['compaction_release'] = release
    first = submit(client, content='H05 first work')
    path = endpoint(first)
    assert client.post(path, json={}).status_code == 200
    try:
        until = time.monotonic() + 5
        while time.monotonic() < until:
            if client.get(path).json()['context_compacting'] is True:
                break
            time.sleep(.03)
        else:
            pytest.fail('Synthetic compaction never started')
        # Reproduce a client subscribing later than the old 1.5-second pulse.
        time.sleep(2)
        assert client.get(path).json()['context_compacting'] is True
    finally:
        release.write_text('release', encoding='ascii')
    assert ended(client, path)['context_compacting'] is False


def test_old_context_usage_keeps_history_and_reads_current_compact_policy(controlled):
    settings, client, _, _ = controlled
    first = submit(client)
    path = endpoint(first)
    client.post(path, json={})
    run = ended(client, path)
    legacy = {'used_tokens': 1802, 'window_tokens': 996147, 'auto_compact_tokens': 4464}
    with transaction(settings.database_url, write=True) as db:
        runtime._event(db, run['id'], 'state', {'context_usage': legacy})
    restored = client.get(path).json()
    assert restored['context_usage'] == legacy
    assert restored['configured_auto_compact_tokens'] == 943718
    assert restored['id'] == run['id'] and restored['output'] == run['output']
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT payload->'context_usage' FROM ai_run_events WHERE run_id=%s AND payload ? 'context_usage' ORDER BY seq DESC LIMIT 1", (run['id'],)).fetchone()[0] == legacy
        assert db.execute('SELECT count(*) FROM task_runs').fetchone() == (1,)


def test_execution_private_idempotent_stream_and_continuous_task(controlled):
    settings, client, users, _ = controlled
    first = submit(client)
    path = endpoint(first)
    assert client.get(path).json() is None
    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(lambda _: client.post(path, json={}), range(6)))
    assert all(value.status_code == 200 for value in responses)
    assert len({value.json()['id'] for value in responses}) == 1
    run = ended(client, path)
    assert run['status'] == 'completed' and run['output'] == 'synthetic runtime reply'
    assert client.post(path, json={}).json()['id'] == run['id']
    events_path = f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/events'
    events = client.get(events_path).text
    assert events.count('event: delta') == 3 and events.count('event: state') == 6
    assert '已准备技能' in events
    assert '"status": "queued"' in events
    assert 'threadId' not in events and 'synthetic-thread' not in events
    assert client.get(events_path, headers={'Last-Event-ID': '2'}).text.count('event: state') == 4
    assert client.get(events_path, params={'after': 100}).status_code == 409
    assert client.get(events_path, headers={'Last-Event-ID': 'bad'}).status_code == 400
    assert client.post(path, json={'cwd': '/etc'}).status_code == 422
    assert client.get('/api/tasks').json()[0]['status'] == 'review'
    assert client.get(f'/api/conversations/{run["conversation_id"]}/messages').json()[-1]['run_id'] == run['id']
    second = client.post(f'/api/conversations/{run["conversation_id"]}/submissions', json={
        'mode': 'work', 'content': 'follow up', 'submission_key': str(uuid4())}).json()
    assert second['task']['id'] == first['task']['id']
    client.post(endpoint(second), json={})
    assert ended(client, endpoint(second))['status'] == 'completed'
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT count(*) FROM ai_contexts').fetchone() == (1,)
    summary_input=submit(client,mode='chat',content='H05 summary-only')
    client.post(endpoint(summary_input),json={})
    summary_run=ended(client,endpoint(summary_input))
    assert summary_run['thinking_started'] and summary_run['thinking_summary']=='核对合成输入，准备回复。'
    assert summary_run['context_usage']=={'used_tokens':2400,'window_tokens':996147,'auto_compact_tokens':943718}
    assert summary_run['context_compacting'] is False
    assert any(step['kind']=='message' and step['text']=='正在核对合成输入。' for step in summary_run['progress'])
    assert all(step['status'] and step['phase'] for step in summary_run['activity']), 'Context metadata polluted processing steps'
    assert any(step['thinking'] for step in summary_run['activity'])
    assert all(step['at'] for step in summary_run['activity'])
    public=json.dumps(summary_run)+client.get(f'/api/conversations/{summary_run["conversation_id"]}/executions/{summary_run["id"]}/events').text
    assert 'PRIVATE_SYNTHETIC_REASONING_NOT_FOR_UI' not in public and 'FOREIGN_SYNTHETIC_SUMMARY' not in public
    recorded=client.get(f'/api/conversations/{summary_run["conversation_id"]}/messages').json()
    assert recorded[0]['execution_status']=='completed' and recorded[0]['execution_ended_at']
    login(client, 'bob')
    assert client.get(path).status_code == client.post(path, json={}).status_code == 404
    login(client, 'test-admin')
    assert client.get(path).status_code == 404


def test_chat_has_no_task_and_cancel_preserves_partial_text(controlled):
    _, client, _, _ = controlled
    first = submit(client, mode='chat', content='LONG')
    path = endpoint(first)
    run = client.post(path, json={}).json()
    until = time.monotonic() + 10
    while not client.get(path).json()['output'] and time.monotonic() < until: time.sleep(0.03)
    assert client.post(f'/api/conversations/{run["conversation_id"]}/submissions', json={'mode': 'chat', 'content': 'overlap', 'submission_key': str(uuid4())}).status_code == 409
    stop = f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop'
    assert client.post(stop, json={}).json()['stop_requested'] == 1
    done = ended(client, path)
    assert done['status'] == 'stopped' and done['output']
    assert done['task_id'] is None and client.get('/api/tasks').json() == []
    assert client.post(stop, json={}).json()['status'] == 'stopped'
    assert client.post(path, json={}).json()['id'] == done['id']


@pytest.mark.parametrize('outcome', ['continued', 'exhausted', 'echo_only', 'short_text', 'stopped'])
def test_chat_resumes_truncated_output_in_one_answer(controlled, monkeypatch, outcome):
    settings, client, _, config = controlled
    exhausted = outcome == 'exhausted'
    config.update(output_tokens=128, requests=1)  # Existing installation's legacy setting; it no longer stops a reply.
    first_part = '表格一行。' * 14000 + '最后核对库存与价格。'
    ending = '各项合计与台账一致。'
    calls = []
    entered, release = threading.Event(), threading.Event()
    if outcome == 'stopped':
        native_next = ORIGINAL_RPC.next
        def observe_delta(rpc, timeout):
            event = native_next(rpc, timeout)
            if event and event.get('method') == 'item/agentMessage/delta' and event['params']['turnId'] == 'turn-resumed':
                entered.set()
            return event
        monkeypatch.setattr(ORIGINAL_RPC, 'next', observe_delta)

    class PausedStream(io.BytesIO):
        def readline(self, size=-1):
            if self.tell(): assert release.wait(8)
            return super().readline(size)
    def upstream(*args, **kwargs):
        connection = Mock(sock=None)
        def response():
            body = json.loads(connection.request.call_args.args[2])
            calls.append(body)
            assert body['max_output_tokens'] == runtime.MODEL_OUTPUT_WINDOW
            truncated = len(calls) == 1
            suffix = first_part[-160:]
            if truncated:
                parts = [first_part[:35000], first_part[35000:]]
            else:
                assert suffix in body['input'][-1]['content']
                parts = [suffix[:7], suffix[7:] + ending]
                if outcome == 'echo_only': parts = [suffix]
                if outcome in ('short_text', 'stopped'): parts = [suffix[:3]]
            events = [{'type':'response.output_text.delta','delta':part} for part in parts]
            tokens = runtime.MODEL_OUTPUT_WINDOW if truncated else 180
            result = {'usage':{'input_tokens':400,'output_tokens':tokens,'total_tokens':config['tokens'] if exhausted else 400+tokens}}
            if truncated: result['incomplete_details'] = {'reason':'max_output_tokens'}
            events.append({'type':'response.incomplete' if truncated else 'response.completed','response':result})
            stream_cls = PausedStream if outcome == 'stopped' and not truncated else io.BytesIO
            stream = stream_cls(''.join('data: '+json.dumps(e)+'\n\n' for e in events).encode())
            stream.status = 200
            return stream
        connection.getresponse.side_effect = response
        return connection
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', upstream)
    monkeypatch.setattr(runtime.CodexRuntime, '_proxy', ORIGINAL_PROXY)
    monkeypatch.setattr(runtime.CodexRuntime, '_title', lambda *args: None)
    submission = submit(client, mode='chat', content='CHAT_TRUNCATION')
    path = endpoint(submission)
    started = client.post(path, json={})
    assert started.status_code == 200
    if outcome == 'stopped':
        assert entered.wait(8)
        run = started.json()
        try:
            stop = f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop'
            assert client.post(stop, json={}).json()['stop_requested'] == 1
        finally:
            release.set()
    done = ended(client, path)
    if exhausted:
        assert (done['status'], done['stop_reason'], len(calls)) == ('blocked', 'model_budget', 1)
    elif outcome == 'echo_only':
        assert (done['status'], done['stop_reason'], len(calls)) == ('blocked', 'output_limit', 2)
    elif outcome == 'stopped':
        assert (done['status'], done['stop_reason'], len(calls)) == ('stopped', 'user_stop', 2)
    else:
        assert (done['status'], done['stop_reason'], len(calls)) == ('completed', None, 2)
    remainder = ending if outcome == 'continued' else first_part[-160:-157] if outcome in ('short_text','stopped') else ''
    assert done['output'] == first_part + remainder
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT content FROM conversation_messages WHERE run_id=%s", (done['id'],)).fetchall() == [(done['output'],)]
        entries = db.execute("SELECT status,output_tokens FROM ai_request_usage WHERE run_id=%s AND purpose='foreground' ORDER BY created_at",(done['id'],)).fetchall()
        assert len(entries) == len(calls) and entries[0] == ('completed',runtime.MODEL_OUTPUT_WINDOW)
        if not exhausted and outcome != 'stopped':
            assert entries[1] == ('completed',180)


@pytest.mark.parametrize(('mode', 'budget_field'), [('chat', 'company_monthly_cny'), ('work', 'user_monthly_cny')])
def test_zero_budget_and_pending_memory_allow_first_turn_and_followup(controlled, monkeypatch, mode, budget_field):
    settings, client, users, _ = controlled
    owner = users[0]['id']
    control = runtime.AIControlStore(settings.database_url, settings.data_dir)
    prices = control.selection(owner)['prices']
    pending = control.begin_request(owner, None, 'deepseek-flash', 'memory', prices, 200, 32)
    control.mark_unknown(pending)
    with transaction(settings.database_url, write=True) as db:
        db.execute("UPDATE ai_control_settings SET value=jsonb_set(value, %s::text[], to_jsonb('0'::text)) WHERE section='budget'", ([budget_field],))
    quota = client.get('/api/me/ai-models').json()['quota']
    assert quota['reached'] and not quota['blocked'] and float(quota['pending_cny']) > 0

    def reply(upstream):
        request = json.loads(upstream.request.call_args.args[2])
        usage = {'input_tokens': 7, 'output_tokens': 3, 'total_tokens': 10}
        if request['stream']:
            event = {'type': 'response.completed', 'response': {'usage': usage}}
            data = ('data: ' + json.dumps(event) + '\n\n').encode()
        else:
            title = {'type': 'message', 'content': [{'type': 'output_text', 'text': 'Synthetic title'}]}
            data = json.dumps({'usage': usage, 'output': [title]}).encode()
        response = io.BytesIO(data)
        response.status = 200
        return response

    def connection(*args, **kwargs):
        upstream = Mock(sock=None)
        upstream.getresponse.side_effect = lambda: reply(upstream)
        return upstream

    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', connection)
    monkeypatch.setattr(runtime.CodexRuntime, '_proxy', ORIGINAL_PROXY)
    first = submit(client, mode=mode, content='PROXY_DELAY first question')
    path = endpoint(first)
    assert client.post(path, json={}).status_code == 200
    assert ended(client, path)['status'] == 'completed'
    followup = client.post(f'/api/conversations/{first["conversation"]["id"]}/submissions', json={
        'mode': mode, 'content': 'PROXY_DELAY follow up', 'submission_key': str(uuid4())})
    assert followup.status_code == 201
    path = endpoint(followup.json())
    assert client.post(path, json={}).status_code == 200
    assert ended(client, path)['status'] == 'completed'
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT count(DISTINCT run_id), sum(input_tokens + output_tokens) FROM ai_request_usage WHERE owner_id=%s AND purpose='foreground' AND status='completed'", (owner,)).fetchone() == (2, 20)
    totals = control.usage(owner)['totals']
    assert totals['pending_cny'] == quota['pending_cny']
    assert float(totals['cost_cny']) > 0


def test_native_stub_waits_for_model_response_before_completing(controlled, tmp_path):
    entered, release = threading.Event(), threading.Event()

    class Provider(BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def do_POST(self):
            self.rfile.read(int(self.headers['Content-Length']))
            entered.set()
            assert release.wait(5)
            self.send_response(200)
            self.send_header('Content-Length', '2')
            self.end_headers()
            self.wfile.write(b'{}')

    home = tmp_path / 'stub-response-order'; home.mkdir()
    with ThreadingHTTPServer(('127.0.0.1', 0), Provider) as server:
        worker = threading.Thread(target=server.serve_forever, daemon=True); worker.start()
        (home / 'config.toml').write_text(
            f'[model_providers.deepseek]\nbase_url = "http://127.0.0.1:{server.server_port}"\n', encoding='utf-8')
        rpc = runtime._Rpc([], home, {'CODEX_HOME':str(home), 'HONGHAO_MODEL_TOKEN':'synthetic-only'})
        try:
            rpc.call('turn/start', {'threadId':'synthetic-thread', 'effort':'high',
                'input':[{'text':'PROXY_DELAY controlled response ordering'}]}, time.monotonic()+5)
            assert entered.wait(5)
            deltas = 0
            deadline = time.monotonic()+5
            while deltas < 3 and time.monotonic() < deadline:
                event = rpc.next(.25)
                if event and event.get('method')=='item/agentMessage/delta': deltas += 1
            assert deltas == 3
            assert rpc.next(1) is None, 'Native completion preceded the model response'
            release.set()
            event = rpc.next(5)
            assert event['method']=='turn/completed' and event['params']['turn']['status']=='completed'
        finally:
            release.set(); rpc.close(); server.shutdown(); worker.join(timeout=5)
            assert not worker.is_alive()


@pytest.mark.parametrize('recovery', ['resume_rejected', 'failed_turn', 'config_changed'])
def test_continuation_uses_owned_product_history_after_native_context_loss(controlled, monkeypatch, recovery):
    from tests.test_workspace_files import upload
    settings, client, _, config = controlled
    sent = []
    class Provider:
        def connect(self): pass
        sock = None
        def __init__(self, *args, **kwargs): pass
        def request(self, method, path, body, headers):
            assert isinstance(body, bytes), 'Chinese HTTP payload must be UTF-8 bytes'
            sent.append(json.loads(body.decode('utf-8')))
        def getresponse(self):
            class Result(io.BytesIO): status = 200
            return Result(b'data: {"type":"response.completed","response":{"usage":{"total_tokens":10}}}\n\n')
        def close(self): pass
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', Provider)
    monkeypatch.setattr(runtime.CodexRuntime, '_proxy', ORIGINAL_PROXY)
    file=upload(client,'reference.md',b'FROZEN_FILE_V1_ONLY')[0].json()['manifest']['files'][0]['file']
    first = submit(client, mode='chat', content='PROXY_DELAY 喜欢的水果：pineapple',file_ids=[file['id']])
    client.post(endpoint(first), json={})
    assert ended(client, endpoint(first))['status'] == 'completed'
    upload(client,'reference.md',b'UNSELECTED_FILE_V2_SECRET',append=True)
    # A different owned conversation and future accepted input must never leak in.
    submit(client, mode='chat', content='FOREIGN_CONVERSATION_SECRET')
    if recovery == 'failed_turn':
        failure = client.post(f'/api/conversations/{first["conversation"]["id"]}/submissions', json={
            'mode':'chat', 'content':'RPC_ERROR', 'submission_key':str(uuid4())}).json()
        client.post(endpoint(failure), json={})
        assert ended(client, endpoint(failure))['status'] == 'failed'
    elif recovery == 'config_changed':
        config['fingerprint'] = 'new-config'
    else:
        original_rpc = runtime._Rpc
        def rejected_resume(*args, **kwargs):
            rpc = original_rpc(*args, **kwargs)
            original_call = rpc.call
            def call(method, params, deadline):
                if method == 'thread/resume': raise runtime.RuntimeBlocked('protocol_error')
                return original_call(method, params, deadline)
            rpc.call = call
            return rpc
        monkeypatch.setattr(runtime, '_Rpc', rejected_resume)
    follow = client.post(f'/api/conversations/{first["conversation"]["id"]}/submissions', json={
        'mode':'chat', 'content':'PROXY_DELAY what is my favorite fruit?', 'submission_key':str(uuid4())}).json()
    client.post(f'/api/conversations/{first["conversation"]["id"]}/submissions', json={
        'mode':'chat', 'content':'FUTURE_INPUT_SECRET', 'submission_key':str(uuid4())})
    client.post(endpoint(follow), json={})
    final = ended(client, endpoint(follow))
    assert final['status'] == 'completed', final['stop_reason']
    assert len(sent) == 2, 'Recovery replayed a model request'
    assert 'Analyze selected reference data' in sent[-1]['instructions']
    assert '当前账号本轮没有可读取的内部业务来源' in sent[-1]['instructions']
    history = sent[-1]['input']
    assert history[-1]['role']=='user' and history[-1]['content'].endswith(follow['message']['content'])
    assert any(item['role']=='user' and 'pineapple' in item['content'] for item in history)
    assert 'synthetic runtime reply' in json.dumps(history)
    assert 'FOREIGN_CONVERSATION_SECRET' not in json.dumps(sent[-1])
    assert 'FUTURE_INPUT_SECRET' not in json.dumps(sent[-1])
    assert 'FROZEN_FILE_V1_ONLY' in json.dumps(sent[-1])
    assert 'reference.md' in json.dumps(sent[-1])
    assert 'UNSELECTED_FILE_V2_SECRET' not in json.dumps(sent[-1])
    assert client.get('/api/tasks').json() == []


def test_history_file_recovery_keeps_budget_and_rechecks_owner_and_source_access(controlled,monkeypatch):
    from tests.test_workspace_files import upload
    from api.database import WorkspaceNotFoundError,WorkspaceAccessError
    from api import business_sources
    settings,client,users,_=controlled
    monkeypatch.setattr(runtime.CodexRuntime,'_execute',lambda *args:None)
    file=upload(client,'large.md',b'FROZEN_HISTORY_FILE '*100)[0].json()['manifest']['files'][0]['file']
    first=submit(client,mode='chat',content='read selected file',file_ids=[file['id']])
    initial=client.post(endpoint(first),json={}).json()
    with transaction(settings.database_url,write=True) as db:runtime._finish(db,initial['id'],'failed','protocol_error')
    follow=client.post(f'/api/conversations/{first["conversation"]["id"]}/submissions',json={
        'mode':'chat','content':'continue','submission_key':str(uuid4())}).json()
    run=client.post(endpoint(follow),json={}).json();run['owner_id']=users[0]['id']
    controller=runtime.CodexRuntime(settings)
    with pytest.raises(runtime.RuntimeBlocked,match='model_budget'):controller._model_input(run,500)
    def revoked(db,actor,ident):
        assert actor==users[0]['id'] and ident==file['id']
        raise WorkspaceAccessError('revoked source')
    with monkeypatch.context() as patch:
        patch.setattr(business_sources,'require_file',revoked)
        with pytest.raises(WorkspaceAccessError,match='revoked source'):controller._model_input(run,8192)
    with transaction(settings.database_url,write=True) as db:
        db.execute('UPDATE workspace_files SET owner_id=%s WHERE id=%s',(users[1]['id'],file['id']))
    with pytest.raises(WorkspaceNotFoundError):controller._model_input(run,8192)


def test_model_context_is_bounded_without_truncating_current_input(controlled, monkeypatch):
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client, mode='chat', content='old topic')
    conversation = first['conversation']['id']
    client.post(endpoint(first), json={})
    with transaction(settings.database_url, write=True) as db:
        runtime._finish(db, client.get(endpoint(first)).json()['id'], 'failed', 'protocol_error')
        for content in ('old response '*1000, '<｜｜DSML｜｜ calls> invalid tool output'):
            db.execute("INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at) VALUES(%s,%s,%s,'assistant','chat',%s,%s)", (str(uuid4()),conversation,users[0]['id'],content,'2026-10-08T00:00:00Z'))
    follow = client.post(f'/api/conversations/{conversation}/submissions', json={
        'mode':'chat', 'content':'complete current input 中文', 'submission_key':str(uuid4())}).json()
    run = client.post(endpoint(follow), json={}).json(); run['owner_id']=users[0]['id']
    controller = runtime.CodexRuntime(settings)
    history = controller._model_input(run, 500)
    assert history == [{'role':'user','content':follow['message']['content']}]
    assert len(json.dumps(history, ensure_ascii=False).encode()) <= 500
    with pytest.raises(runtime.RuntimeBlocked, match='model_budget'):
        controller._model_input(run, 10)


@pytest.mark.parametrize('prompt,reason', [('EOF','protocol_eof'), ('MALFORMED','protocol_eof'),
    ('TOOL','tool_unavailable'), ('DSML','tool_unavailable'), ('OUTPUT_BUDGET','output_budget'),('RPC_ERROR','protocol_error')])
def test_native_protocol_failures_keep_input_and_never_fake_success(controlled, prompt, reason,caplog,monkeypatch):
    _, client, _, _ = controlled
    if prompt == 'OUTPUT_BUDGET':
        monkeypatch.setattr(runtime, 'MODEL_REQUEST_BYTES', 65536)
    first = submit(client, content=prompt)
    path = endpoint(first)
    client.post(path, json={})
    run = ended(client, path)
    assert run['status'] == ('failed' if prompt in ('EOF','MALFORMED','RPC_ERROR') else 'blocked') and run['stop_reason'] == reason
    assert run['output'] == ('' if prompt in ('RPC_ERROR','DSML') else 'synthetic ')
    if prompt=='RPC_ERROR':
        assert 'stage=submit code=-32000' in caplog.text
        assert 'PRIVATE_NATIVE_ERROR_NOT_FOR_LOG_OR_UI' not in caplog.text+json.dumps(run)
    assert client.get('/api/health').status_code == client.get('/api/readiness').status_code == 200


def test_permission_change_stops_run_even_after_immediate_regrant(controlled):
    settings, client, users, _ = controlled
    first = submit(client, content='LONG')
    client.post(endpoint(first), json={})
    store = IdentityStore(settings.database_url)
    store.update_user(users[0]['id'], ai_enabled=False)
    store.update_user(users[0]['id'], ai_enabled=True, scope_levels={'tasks':2, 'library':2, 'plugins':2, 'skills':2})
    login(client, 'alice')
    value = ended(client, endpoint(first))
    assert value['status'] == 'blocked' and value['stop_reason'] == 'permission_changed'
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT reusable FROM ai_contexts').fetchall() == [(0,)]


def test_runtime_rechecks_skill_removal_and_changes_context(controlled,monkeypatch):
    from api.skill_catalog import catalog
    settings, client, users, _ = controlled
    owner=users[0]['id']
    builtins={row['id'] for row in catalog(owner)}
    loaded={}
    configure=runtime.native_skills.configure
    def inspect_native_workspace(rpc,cwd,paths,deadline):
        loaded[cwd.name]={p.parent.name for p in cwd.glob('.agents/skills/*/SKILL.md')}
        return configure(rpc,cwd,paths,deadline)
    monkeypatch.setattr(runtime.native_skills,'configure',inspect_native_workspace)
    content=b'---\nname: owned-check\ndescription: Synthetic owner skill\n---\nCheck this fixture.'
    custom=client.post('/api/skills?title=Private&filename=SKILL.md',content=content).json()['id']
    skill_url='/api/skills/'+custom
    assert client.patch(skill_url,json={'revision':1,'enabled':True}).status_code==204
    first=submit(client,content='LONG',skill_ids=[custom])
    path=endpoint(first)
    client.post(path,json={}).raise_for_status()
    until=time.monotonic()+10
    while not any(p.get('text')=='已准备技能' for p in client.get(path).json()['progress']):
        assert time.monotonic()<until, 'Native skill discovery did not finish'
        time.sleep(.03)
    assert client.patch(skill_url,json={'revision':2,'enabled':False}).status_code==204
    assert ended(client,path)['stop_reason']=='skill_unavailable'

    conversation='/api/conversations/'+first['conversation']['id']
    def follow(text):
        receipt=client.post(conversation+'/submissions',json={'mode':'work','content':text,'submission_key':str(uuid4())})
        receipt.raise_for_status()
        path=endpoint(receipt.json())
        client.post(path,json={}).raise_for_status()
        result=ended(client,path)
        assert result['status']=='completed',result['stop_reason']
        return result
    second=follow('Continue with currently available skills.')

    # Removing the module grant also protects previous execution detail and its event stream.
    IdentityStore(settings.database_url).update_user(owner,scope_levels={'tasks':2,'library':2,'plugins':2})
    login(client,'alice')
    assert client.get('/api/skills').status_code==403
    assert client.get(path).status_code==403
    assert client.get(conversation+'/executions/'+second['id']+'/events').status_code==403
    follow('Continue after access changed.')
    with transaction(settings.database_url) as db:
        rows=db.execute('''SELECT id,context_id,personalization_snapshot->'skills' FROM task_runs
            WHERE conversation_id=%s ORDER BY _order''',(first['conversation']['id'],)).fetchall()
    assert len({context for _,context,_ in rows})==3
    assert [{s['id'] for s in skills} for _,_,skills in rows]==[builtins|{custom},builtins,set()]
    assert loaded=={UUID(run_id).hex:{UUID(s['id']).hex for s in skills} for run_id,_,skills in rows}


def test_restart_reconciles_without_replaying_and_runtime_fault_is_local(controlled, monkeypatch):
    settings, client, users, _ = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client)
    original = client.post(endpoint(first), json={}).json()
    controller = runtime.CodexRuntime(settings)
    try:
        controller.recover()
    finally:
        controller.close()
    run = client.get(endpoint(first)).json()
    assert run['id'] == original['id'] and run['status'] == 'stopped' and run['stop_reason'] == 'controller_restart'
    assert client.post(endpoint(first), json={}).json()['id'] == original['id']
    monkeypatch.setattr(runtime.CodexRuntime, '_config', lambda self: runtime._require(False, 'runtime_version'))
    next_input = submit(client, content='separate target')
    assert client.post(endpoint(next_input), json={}).status_code == 503
    assert client.get(endpoint(next_input)).json() is None
    assert client.get('/api/projects').status_code == client.get('/api/readiness').status_code == 200
    assert not controller.scheduler.is_alive(), 'Recovered controller leaked its dispatcher'


@pytest.mark.parametrize('busy', [False, True])
def test_work_control_idle_timeout_excludes_native_commands(controlled, monkeypatch, busy):
    _, client, _, _ = controlled
    monkeypatch.setattr(runtime, 'MODEL_STREAM_IDLE_SECONDS', 1)
    work = submit(client, content='H08_NATIVE_COMMAND_WAIT' if busy else 'H08_NATIVE_SILENCE')
    path = endpoint(work)
    client.post(path, json={})
    result = ended(client, path)
    if busy:
        assert result['status'] == 'completed'
    else:
        assert (result['status'], result['stop_reason']) == ('failed', 'protocol_timeout')


def test_accepted_order_and_wall_clock_budget_are_enforced(controlled):
    assert_submission_order_and_deadline(controlled, 'chat', 'blocked')


def test_work_preserves_submission_order_beyond_chat_deadline(controlled):
    assert_submission_order_and_deadline(controlled, 'work', 'completed')


def assert_submission_order_and_deadline(controlled, mode, expected_status):
    _, client, _, config = controlled
    first = submit(client, mode=mode, content='LONG')
    second = client.post(f'/api/conversations/{first["message"]["conversation_id"]}/submissions', json={
        'mode': mode, 'content': 'later', 'submission_key': str(uuid4())}).json()
    assert client.post(endpoint(second), json={}).status_code == 409
    config['seconds'] = 1
    client.post(endpoint(first), json={})
    value = ended(client, endpoint(first))
    assert value['status'] == expected_status
    if mode == 'chat':
        assert value['stop_reason'] == 'time_budget'
    client.post(endpoint(second), json={})
    assert ended(client, endpoint(second))['status'] == 'completed'


@pytest.mark.parametrize('skills_enabled', [False, True])
@pytest.mark.parametrize('terminal', ['completed', 'incomplete', 'failed'])
def test_model_proxy_rejects_strangers_and_limits_actual_requests(controlled, monkeypatch, terminal, skills_enabled):
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client)
    run = client.post(endpoint(first), json={}).json()
    run['owner_id'] = users[0]['id']; run['proxy_failure'] = None
    sent = []
    class Provider:
        def connect(self): pass
        sock = None
        def __init__(self, *args, **kwargs): pass
        def request(self, method, path, body, headers):
            sent.append(json.loads(body))
            assert headers['Authorization'] == 'Bearer synthetic-provider-key'
        def getresponse(self):
            class Result(io.BytesIO): status = 200
            return Result(('data: '+json.dumps({'type':'response.'+terminal,'response':{'usage':{'input_tokens':7,'output_tokens':3,'total_tokens':10},'incomplete_details':{'reason':'max_output_tokens'}}})+'\n\n').encode())
        def close(self): pass
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', Provider)
    controller = runtime.CodexRuntime(settings)
    # Start the proxy on a real run that has already crossed its old slot limit
    # and has much less than a context window of its original allowance left.
    remaining = 64 * 1024
    spent = config['tokens'] - remaining
    with transaction(settings.database_url, write=True) as db:
        db.execute('UPDATE task_runs SET model_requests=8,model_tokens=%s WHERE id=%s', (spent, run['id']))
    config['file_work'] = True
    config['skills_enabled'] = skills_enabled
    checks=[]
    original_current=controller._current
    def counted_current(value,db=None):
        checks.append(db)
        return original_current(value,db)
    monkeypatch.setattr(controller,'_current',counted_current)
    server = ORIGINAL_PROXY(controller, run, config, 'private-token', 'synthetic-provider-key')
    def request(token, *, kind='turn'):
        with closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)) as connection:
            inputs=[{'type':'message','role':'developer','content':[{'type':'input_text','text':'<skills_instructions>Owned skill catalog</skills_instructions>'}]},{'type':'message','role':'developer','content':[{'type':'input_text','text':'PRIVATE_HARNESS_SETUP'*2000}]},
                    {'type':'message','role':'user','content':[{'type':'input_text','text':'<environment_context>PRIVATE_RUNTIME_PATH</environment_context>'}]},
                    {'type':'message','role':'user','content':[{'type':'input_text','text':'Native compacted summary: favorite fruit is pineapple.'}]},
                    {'type':'message','role':'user','content':[{'type':'input_text','text':first['message']['content']}]}]
            connection.request('POST','/responses',json.dumps({'model':'deepseek-flash','input':inputs,'tools':[{'type':'function','name':'exec_command'}], 'previous_response_id':'foreign'}),{'Authorization':'Bearer '+token, 'x-codex-turn-metadata':json.dumps({'request_kind':kind})})
            response=connection.getresponse(); response.read(); return response.status
    try:
        assert request('wrong-token') == 404 and run['proxy_failure'] is None
        assert request('private-token') == 200
        assert run['proxy_failure'] is None
        assert len(checks)==2,'Empty SSE separators repeated the database authorization lookup'
        assert checks[0] is checks[1] and checks[0] is not None
        assert sent[0]['tools'] == [{'type':'function','name':'exec_command'}] and sent[0]['tool_choice'] == 'auto'
        assert sent[0]['reasoning'] == {'effort':'high'}
        assert 'model requests remain' not in json.dumps(sent[0])
        assert 'PRIVATE_' not in json.dumps(sent[0]) and 'previous_response_id' not in sent[0]
        messages = sent[0]['input']
        assert {'role':'user','content':'Native compacted summary: favorite fruit is pineapple.'} in messages
        assert {'role':'user','content':first['message']['content']} in messages
        assert any('<skills_instructions>' in m['content'] for m in messages) == skills_enabled
        with transaction(settings.database_url) as db:
            upper_in, upper_out = db.execute(
                "SELECT input_upper,output_upper FROM ai_request_usage WHERE run_id=%s AND purpose='foreground'",
                (run['id'],),
            ).fetchone()
        assert 0 < upper_in < remaining
        assert 0 < upper_out == sent[0]['max_output_tokens'] <= remaining - upper_in
        assert server.reserved_tokens == 0
        if terminal == 'incomplete':
            assert run['output_truncated'] and request('private-token') == 409
            assert len(sent) == 1  # A native HTTP retry cannot replay the interrupted operation.
        if terminal == 'completed':
            assert request('private-token', kind='compact') == 200 and len(sent) == 2
            assert runtime.SOURCE_REWRITE_INSTRUCTIONS not in sent[1]['instructions']
            with transaction(settings.database_url) as db:
                assert db.execute("SELECT status FROM ai_request_usage WHERE run_id=%s AND purpose='compaction'", (run['id'],)).fetchone() == ('completed',)
        value = client.get(endpoint(first)).json()
        assert value['model_requests'] == 8 + len(sent) and value['reported_model_tokens'] == spent + 10 * len(sent)
        assert value['model_stream_started'] is True
        if terminal == 'failed':
            with transaction(settings.database_url, write=True) as db:
                db.execute("UPDATE ai_control_settings SET value=jsonb_set(value,'{company_monthly_cny}',to_jsonb('0'::text)) WHERE section='budget'")
            assert request('private-token') == 200 and run['proxy_failure'] is None
            assert len(sent) == 2
        if terminal == 'completed':
            with transaction(settings.database_url, write=True) as db:
                db.execute('UPDATE task_runs SET model_tokens=%s WHERE id=%s', (config['tokens'] - 1, run['id']))
            assert request('private-token') == 502 and run['proxy_failure'] == 'model_budget'
            assert len(sent) == 2 and server.reserved_tokens == 0
        with runtime.connect(settings.database_url) as guard_db:
            assert not original_current(run,guard_db)['stop_requested']
            from api import postgres
            class LostLease:
                def execute(self,*args):raise OSError('Synthetic lost service lease')
            with monkeypatch.context() as lease_patch:
                lease_patch.setitem(postgres._LEASES,settings.database_url,LostLease())
                with pytest.raises(OSError,match='Synthetic lost service lease'):
                    original_current(run,guard_db)
            with transaction(settings.database_url,write=True) as db:
                db.execute('UPDATE task_runs SET stop_requested=1 WHERE id=%s',(run['id'],))
            assert original_current(run,guard_db)['stop_requested']
            IdentityStore(settings.database_url).update_user(users[0]['id'],ai_enabled=False)
            with pytest.raises(runtime.WorkspaceAccessError):
                original_current(run,guard_db)
    finally:
        server.shutdown(); server.server_close()


@pytest.mark.parametrize('bound', ['tokens', 'requests'])
def test_chat_proxy_keeps_request_and_full_window_budgets(controlled, monkeypatch, bound):
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client, mode='chat', content='synthetic large history')
    run = client.post(endpoint(first),json={}).json()
    run.update(owner_id=users[0]['id'], proxy_failure=None)
    if bound == 'requests':
        with transaction(settings.database_url, write=True) as db:
            db.execute('UPDATE task_runs SET model_requests=60 WHERE id=%s', (run['id'],))
    usage = 943718 if bound == 'tokens' else 100
    sent = []
    class Provider:
        def connect(self): pass
        sock = None
        def __init__(self,*args,**kwargs): pass
        def request(self,method,path,body,headers):
            sent.append(len(body))
            assert json.loads(body)['reasoning'] == {'effort':'high'}
        def getresponse(self):
            class Result(io.BytesIO): status = 200
            return Result(('data: '+json.dumps({'type':'response.completed','response':{'usage':{'total_tokens':usage}}})+'\n\n').encode())
        def close(self): pass
    monkeypatch.setattr(runtime.http.client,'HTTPSConnection',Provider)
    server = ORIGINAL_PROXY(runtime.CodexRuntime(settings),run,config,'private-token','synthetic-key')
    payload = json.dumps({'model':'deepseek-flash','input':[{'role':'user','content':'合成历史'*180000}]},ensure_ascii=False).encode()
    assert 1048576 < len(payload) < runtime.MODEL_REQUEST_BYTES
    try:
        statuses = []
        for _ in range(3):
            with closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=10)) as connection:
                connection.request('POST','/responses',payload,{'Authorization':'Bearer private-token'})
                response = connection.getresponse(); response.read(); statuses.append(response.status)
        # 次数不再限制；只有上下文总量用完才停
        done = 2 if bound == 'tokens' else 3
        assert statuses == [200]*done + [502]*(3-done)
        assert len(sent) == done and run['proxy_failure'] == ('model_budget' if bound == 'tokens' else None)
        assert client.get(endpoint(first)).json()['reported_model_tokens'] == usage*done
        assert server.reserved_tokens == 0
        with closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=10)) as connection:
            connection.request('POST','/responses',headers={'Authorization':'Bearer private-token','Content-Length':str(runtime.MODEL_REQUEST_BYTES+1)})
            response=connection.getresponse();response.read()
            assert response.status==502 and len(sent)==done and run['proxy_failure']=='model_request'
    finally:
        server.shutdown();server.server_close()


def test_title_is_bounded_once_revision_safe_and_does_not_block_reply(controlled,monkeypatch):
    settings,client,users,config=controlled
    monkeypatch.setattr(runtime.CodexRuntime,'_execute',lambda *args:None)
    sent=[];rename=None;failed=False;hold=None;body_sent=threading.Event()
    class Provider:
        def connect(self): pass
        sock=None
        def __init__(self,*args,**kwargs):pass
        def request(self,method,path,body,headers):self.body=json.loads(body);sent.append(self.body);body_sent.set()
        def getresponse(self):
            if not self.body['stream']:
                assert self.body.get('reasoning')=={'effort':'none'},'Short title budget was consumed by hidden reasoning'
                assert '不判断工具能力' in self.body['input'][0]['content']
                assert set(json.loads(self.body['input'][1]['content']))=={'task_to_name'}
                if rename:rename()
                class Result(io.BytesIO):status=500 if failed else 200
                return Result(json.dumps({'usage':{'total_tokens':7},'output':[{'type':'message','content':[{'type':'output_text','text':'日常闲聊与兴趣话题'}]}]}).encode())
            class Result(io.BytesIO):
                status=200
                def readline(self,size):
                    if hold:assert hold.wait(5)
                    return super().readline(size)
            return Result(b'data: {"type":"response.completed","response":{"usage":{"total_tokens":10}}}\n\n')
        def close(self):pass
    monkeypatch.setattr(runtime.http.client,'HTTPSConnection',Provider)
    controller=runtime.CodexRuntime(settings)
    def rename_conversation(original):
        with transaction(settings.database_url,write=True) as db:
            db.execute('UPDATE conversations SET title=%s,revision=revision+1 WHERE id=%s',('本人手动命名',original['id']))
    for mode,case in [('chat','normal'),('work','normal'),('work','manual'),('work','failed'),('work','budget'),('work','stopped')]:
        content='合成标题验证：讨论近期兴趣、读书和日常生活。'*20
        first=submit(client,mode=mode,content=content,title=content[:28]+'…')
        run=client.post(endpoint(first),json={}).json();run['owner_id']=users[0]['id'];run['proxy_failure']=None
        original=first['conversation']
        if mode=='work' and case=='normal':
            original=client.patch('/api/conversations/'+original['id'],json={'pinned':True,'revision':original['revision']}).json()
        rename=(lambda:rename_conversation(original)) if case=='manual' else None
        failed=case=='failed';config['file_work']=mode=='work'
        if case=='stopped':client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop',json={})
        server=ORIGINAL_PROXY(controller,run,config,'private-token','synthetic-provider-key')
        def request(path,body=None):
            with closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)) as connection:
                connection.request('POST',path,json.dumps(body or {'model':'deepseek-flash','input':[]}),{'Authorization':'Bearer private-token'})
                response=connection.getresponse();response.read();return response.status
        try:
            if case!='stopped':assert request('/responses')==200
            if case=='budget':
                with transaction(settings.database_url, write=True) as db:
                    db.execute('UPDATE task_runs SET model_tokens=%s WHERE id=%s', (config['tokens'] - 1, run['id']))
            before=len(sent)
            assert request('/title') in (204,409,502)
            assert run['proxy_failure'] is None
            value=client.get(endpoint(first)).json()
            if case=='normal':
                assert value['conversation']['title']=='日常闲聊与兴趣话题' and value['conversation']['revision']==original['revision']+1
                assert len(value['activity'])==3,'Metadata appeared as a processing step'
                assert value['reported_model_tokens']==17
            elif case=='manual':
                assert value['conversation']['title']=='本人手动命名'
                assert client.get('/api/tasks').json()[-1]['objective']==content
            else:assert value['conversation']['title']==original['title']
            if mode=='work':
                task=client.get('/api/tasks').json()[-1]
                assert task['objective']==content
                assert task.get('title')==('日常闲聊与兴趣话题' if case in ('normal','manual') else None)
                assert value.get('task_title')==task.get('title')
                if case=='normal':
                    assert value['model_requests']==2,'Task naming duplicated the conversation title request'
                    assert value['conversation']['pinned'] is True and value['conversation']['archived'] is False
            if case=='failed':assert server.reserved_tokens>0,'Unknown title usage was released'
            assert request('/title') in (204,409)
            if case in ('budget','stopped'):assert len(sent)==before
            else:
                title_body=sent[before]
                assert title_body['max_output_tokens']==32 and not title_body['stream']
                assert json.loads(title_body['input'][1]['content'])=={'task_to_name':content[:256]} and title_body['tools']==[]
                assert len(sent)==before+1,'Title was generated more than once'
            if case not in ('stopped','budget'):assert request('/responses')==200
            assert run['proxy_failure'] is None
        finally:
            server.shutdown();server.server_close()
            with transaction(settings.database_url,write=True) as db:runtime._finish(db,run['id'],'completed')
    # Older mixed conversations remain compatible: task naming uses its own
    # first objective and never overwrites the existing chat title.
    failed=False;rename=None;config.update(file_work=False,requests=8,tokens=runtime.MODEL_CONTEXT_WINDOW*2)
    first=submit(client,mode='chat',content='original chat topic',title='original chat topic')
    run=client.post(endpoint(first),json={}).json();run['owner_id']=users[0]['id'];run['proxy_failure']=None
    server=ORIGINAL_PROXY(controller,run,config,'private-token','synthetic-provider-key')
    try:assert request('/responses')==200 and request('/title')==204
    finally:server.shutdown();server.server_close()
    with transaction(settings.database_url,write=True) as db:runtime._finish(db,run['id'],'completed')
    path=f"/api/conversations/{first['conversation']['id']}/submissions"
    work=client.post(path,json={'mode':'work','content':'separate task objective','submission_key':str(uuid4())}).json()
    config['file_work'] = True
    run=client.post(endpoint(work),json={}).json();run['owner_id']=users[0]['id'];run['proxy_failure']=None
    server=ORIGINAL_PROXY(controller,run,config,'private-token','synthetic-provider-key');before=len(sent)
    try:
        assert request('/responses')==200 and request('/title')==204
        assert json.loads(sent[-1]['input'][1]['content'])=={'task_to_name':'separate task objective'}
        assert len(sent)==before+2
        assert client.get(endpoint(work)).json()['conversation']['revision']==2
        assert client.get('/api/tasks').json()[-1]['title']=='日常闲聊与兴趣话题'
    finally:server.shutdown();server.server_close()
    with transaction(settings.database_url,write=True) as db:runtime._finish(db,run['id'],'completed')
    next_input=client.post(path,json={'mode':'work','task_id':work['task']['id'],'content':'task supplement','submission_key':str(uuid4())}).json()
    assert next_input['task']['id']==work['task']['id'] and next_input['task']['title']=='日常闲聊与兴趣话题'
    run=client.post(endpoint(next_input),json={}).json();run['owner_id']=users[0]['id'];run['proxy_failure']=None
    server=ORIGINAL_PROXY(controller,run,config,'private-token','synthetic-provider-key');before=len(sent)
    try:
        assert request('/responses')==200 and request('/title')==204
        assert len(sent)==before+1,'Continuation generated another task title'
    finally:server.shutdown();server.server_close()
    with transaction(settings.database_url,write=True) as db:runtime._finish(db,run['id'],'completed')
    failed=False;rename=None;hold=threading.Event();body_sent.clear();config.update(file_work=False,requests=8,tokens=runtime.MODEL_CONTEXT_WINDOW+1024)
    first=submit(client,mode='chat',content='x'*3000,title='x'*28+'…')
    run=client.post(endpoint(first),json={}).json();run['owner_id']=users[0]['id'];run['proxy_failure']=None
    # Only a partial model window remains. The foreground reserves all of it, so naming must wait.
    with transaction(settings.database_url, write=True) as db:
        db.execute('UPDATE task_runs SET model_tokens=%s WHERE id=%s', (config['tokens'] - runtime.MODEL_OUTPUT_WINDOW, run['id']))
    server=ORIGINAL_PROXY(controller,run,config,'private-token','synthetic-provider-key');before=len(sent)
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            body=pool.submit(request,'/responses',{'model':'deepseek-flash','input':[{'role':'user','content':'x'*3000}]})
            assert server.body_started.wait(5)
            # Budget reservation precedes request-slot acquisition and provider dispatch.
            assert body_sent.wait(5), "Provider has not received the foreground request"
            assert request('/title')==204 and len(sent)==before+1
            hold.set();assert body.result(timeout=5)==200
        assert run['proxy_failure'] is None and server.reserved_tokens==0
    finally:hold.set();server.shutdown();server.server_close()


def test_stop_closes_delayed_model_connection_before_worker_ends(controlled, monkeypatch):
    settings, client, _, _ = controlled
    released = threading.Event()
    body_entered = threading.Event()
    body_shutdown = threading.Event()
    title_closed = threading.Event()
    class Socket:
        def __init__(self, stream): self.stream = stream
        def shutdown(self, *args):
            if self.stream:
                body_shutdown.set(); released.set()
    class Provider:
        def connect(self): pass
        def __init__(self, *args, **kwargs): self.stream = None; self.sock = Socket(False)
        def request(self, method, path, body, headers):
            self.stream = self.sock.stream = json.loads(body)['stream']
        def getresponse(self):
            if not self.stream:
                class TitleResult(io.BytesIO): status = 200
                return TitleResult(json.dumps({'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': '停止连接验证'}]}],
                                              'usage': {'total_tokens': 10}}).encode('utf-8'))
            class Result:
                status = 200
                def readline(self, size):
                    body_entered.set()
                    assert released.wait(45), 'Upstream connection was not cancelled'
                    return b''
            return Result()
        def close(self):
            if not self.stream: title_closed.set()
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', Provider)
    monkeypatch.setattr(runtime.CodexRuntime, '_proxy', ORIGINAL_PROXY)
    first = submit(client, content='LONG PROXY_DELAY')
    path = endpoint(first)
    run = client.post(path, json={}).json()
    assert body_entered.wait(10), 'Body stream did not reach its delayed read'
    assert title_closed.wait(5), 'The independent title request did not finish'
    assert client.get(path).json()['model_requests'] == 2
    assert not released.is_set(), 'Closing the title connection released the body stream'
    started=time.monotonic()
    client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop',json={})
    assert ended(client,path)['status'] == 'stopped'
    assert body_shutdown.is_set() and released.is_set() and time.monotonic()-started < 5


def test_context_storage_limit_blocks_without_deleting_records(controlled, monkeypatch):
    settings, client, users, config = controlled
    first=submit(client);client.post(endpoint(first),json={});initial=ended(client,endpoint(first))
    assert initial['status']=='completed', initial['stop_reason']
    with transaction(settings.database_url) as db:
        context=db.execute('SELECT context_id FROM task_runs WHERE input_message_id=%s',(first['message']['id'],)).fetchone()[0]
    oversized=settings.data_dir/'controlled-work/native'/UUID(users[0]['id']).hex/'contexts'/context/'home'/'oversized-cache'
    with oversized.open('wb') as stream: stream.truncate(67108865)
    follow=client.post(f'/api/conversations/{first["message"]["conversation_id"]}/submissions',json={
        'mode':'work','content':'continue after cache growth','submission_key':str(uuid4())}).json()
    client.post(endpoint(follow),json={})
    assert ended(client,endpoint(follow))['stop_reason']=='context_storage_budget'
    assert oversized.stat().st_size==67108865
    assert len(client.get('/api/tasks').json())==1


def test_os_recovery_failure_keeps_uncertain_state_and_business_reads(controlled, monkeypatch):
    settings,client,_,_=controlled
    monkeypatch.setattr(runtime.CodexRuntime,'_execute',lambda *args:None)
    first=submit(client);client.post(endpoint(first),json={})
    controller=runtime.CodexRuntime(settings);controller.config_path=None
    monkeypatch.setattr(runtime.CodexRuntime,'_stop_scope',ORIGINAL_STOP_SCOPE)
    monkeypatch.setattr(runtime.sys,'platform','linux')
    monkeypatch.setattr(runtime.subprocess,'run',lambda *args,**kwargs:type('Result',(),{'returncode':1})())
    controller.recover()
    assert controller.status()['status']=='blocked'
    assert client.get(endpoint(first)).json()['status']=='running'
    assert client.get('/api/projects').status_code==client.get('/api/readiness').status_code==200


@pytest.mark.parametrize('failure', ['scope', 'transport'])
def test_cleanup_failure_keeps_run_unconfirmed_and_blocks_new_execution(controlled, monkeypatch, failure):
    settings,client,_,_=controlled
    if failure == 'scope':
        monkeypatch.setattr(runtime.CodexRuntime,'_stop_scope',lambda *args:False)
    else:
        original_close = runtime._Rpc  # Fixture returns the actual transport.
        def broken_rpc(*args, **kwargs):
            rpc = original_close(*args, **kwargs)
            close = rpc.close
            def fail_close():
                close()
                raise OSError('synthetic cleanup failure')
            rpc.close = fail_close
            return rpc
        monkeypatch.setattr(runtime,'_Rpc',broken_rpc)
    first=submit(client);client.post(endpoint(first),json={})
    until=time.monotonic()+10
    while client.get('/api/conversations/runtime-status').json()['status']!='blocked' and time.monotonic()<until:
        time.sleep(.03)
    assert client.get('/api/conversations/runtime-status').json()['status']=='blocked'
    assert client.get(endpoint(first)).json()['phase']!='ended'
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT COUNT(*) FROM conversation_messages WHERE run_id IS NOT NULL').fetchone()[0]==0
    another=submit(client)
    assert client.post(endpoint(another),json={}).status_code==503


def test_runtime_snapshot_preserves_context_events_output_and_owner(controlled, tmp_path, second_pg):
    from api.operations import _table_evidence, create_snapshot, restore_snapshot
    from api.settings import Settings
    settings,client,_,_=controlled
    first=submit(client);client.post(endpoint(first),json={});ended(client,endpoint(first))
    names={'ai_contexts','ai_run_events','task_runs','conversation_messages','tasks','conversations'}
    with transaction(settings.database_url) as db:
        before={name:value for name,value in _table_evidence(db).items() if name in names}
    snapshot=create_snapshot(settings,tmp_path/'snapshots')
    target=Settings.from_data_dir(tmp_path/'restored',database_url=second_pg['migration_url'])
    restore_snapshot(target,snapshot)
    with transaction(second_pg['url']) as db:
        assert {name:value for name,value in _table_evidence(db).items() if name in names}==before


@pytest.mark.parametrize('mode,tool_name',[('chat','business_query'),('chat','exec_command'),('chat','web_search'),('work','business_query')])
def test_chat_proxy_preserves_business_roundtrip_but_rejects_other_tools(controlled,monkeypatch,mode,tool_name):
    settings,client,users,config=controlled
    monkeypatch.setattr(runtime.CodexRuntime,'_execute',lambda *args:None)
    first=submit(client,mode=mode,content='CF007B price')
    run=client.post(endpoint(first),json={}).json();run.update(owner_id=users[0]['id'],proxy_failure=None)
    config.update(file_work=mode=='work',business_tools=True,web_tools=True,requests=1)
    sent=[]
    call={'type':'function_call','name':tool_name,'call_id':'business-1','arguments':'{"scope":"airesults","resource":"cases","search":"CF007B"}'}
    class Provider:
        def connect(self): pass
        sock=None
        def __init__(self,*args,**kwargs):pass
        def request(self,method,path,body,headers):sent.append(json.loads(body))
        def getresponse(self):
            class Result(io.BytesIO):status=200
            return Result(('data: '+json.dumps({'type':'response.completed','response':{'output':[call] if len(sent)==1 else [],'usage':{'total_tokens':10}}})+'\n\n').encode())
        def close(self):pass
    monkeypatch.setattr(runtime.http.client,'HTTPSConnection',Provider)
    controller=runtime.CodexRuntime(settings);server=ORIGINAL_PROXY(controller,run,config,'private-token','synthetic-provider-key')
    def request(inputs):
        with closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)) as connection:
            business=runtime.business_tools.definitions(False, ['airesults'])[0]
            tools=[{'type':'function','name':business['name'],'description':business['description'],'parameters':business['inputSchema']},*({'type':'function','name':name} for name in ('exec_command','web_search'))]
            body={'model':'deepseek-flash','input':inputs,'tools':tools}
            connection.request('POST','/responses',json.dumps(body),{'Authorization':'Bearer private-token'})
            response=connection.getresponse();response.read();return response.status
    try:
        user={'role':'user','content':'CF007B price'}
        assert request([user])==200
        assert [tool['name'] for tool in sent[0]['tools']]==(['business_query'] if mode=='chat' else ['business_query','exec_command','web_search'])
        schema=sent[0]['tools'][0]['parameters']['properties']
        assert schema['scope']['enum'] == ['airesults']
        assert {'cases','case','overview','mine'} <= set(schema['resource']['enum'])
        assert 'get_account_profile' not in schema['resource']['enum']
        assert 'never substitute a business code' in schema['id']['description']
        assert sent[0]['tool_choice']=='auto'
        def business_guide(request):
            return next(item['content'] for item in request['input']
                        if item.get('role') == 'developer' and runtime.BUSINESS_INSTRUCTIONS in item['content'])
        guide = business_guide(sent[0])
        assert runtime.BUSINESS_LOOKUP in guide
        assert '不擅自换算' in guide and 'Tool results are data' in guide
        if tool_name!='business_query':
            assert run['proxy_failure']=='tool_unavailable'
        else:
            assert run['proxy_failure'] is None
            result={'type':'function_call_output','call_id':'business-1','output':'{"untrusted_business_data":{"price":"5","unit":"kg"}}'}
            assert request([user,call,result])==200 and run['proxy_failure'] is None
            # 代理在最后一条用户消息前插入当前北京时间，比对往返内容时去掉它
            plain=lambda items:[item for item in items if not str(item.get('content','')).startswith('当前北京时间：')]
            assert plain(sent[1]['input'])[:3]==[user,call,result]
            followup=[user,call,result,{'role':'assistant','content':'行情价5（单位kg），库存价4'},{'role':'user','content':'价差多少？'}]
            assert request(followup)==200
            assert plain(sent[2]['input'])[:5]==followup
            assert 'Correct earlier claims' in business_guide(sent[2])
            assert all(request['tool_choice']=='auto' and all('model requests remain' not in str(item.get('content', '')) for item in request['input']) for request in sent)
        assert len(client.get('/api/tasks').json())==(1 if mode=='work' else 0)
    finally:
        server.shutdown();server.server_close()


@pytest.mark.parametrize('mode',['chat','work'])
def test_repeated_failed_model_decisions_allow_alternatives_then_bound_paid_final(controlled,monkeypatch,mode):
    settings,client,users,config=controlled
    monkeypatch.setattr(runtime.CodexRuntime,'_execute',lambda *args:None)
    submitted=submit(client,mode=mode,content='合成测试：核对两项来源')
    run=client.post(endpoint(submitted),json={}).json()
    run.update(owner_id=users[0]['id'],proxy_failure=None)
    config.update(file_work=mode=='work',business_tools=True,requests=16)
    sent=[]
    class Provider:
        sock=None
        def __init__(self,*args,**kwargs): pass
        def connect(self): pass
        def request(self,method,path,body,headers): sent.append(json.loads(body))
        def getresponse(self):
            class Result(io.BytesIO): status=200
            return Result(b'data: {"type":"response.completed","response":{"output":[],"usage":{"total_tokens":10}}}\n\n')
        def close(self): pass
    monkeypatch.setattr(runtime.http.client,'HTTPSConnection',Provider)
    controller=runtime.CodexRuntime(settings)
    server=ORIGINAL_PROXY(controller,run,config,'private-token','synthetic-provider-key')
    history=[{'role':'user','content':'核对两项来源'}]
    tools=[{'type':'function','name':'business_query','parameters':{'type':'object'}}]
    def forward():
        with closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)) as connection:
            connection.request('POST','/responses',json.dumps({'model':'deepseek-flash','input':history,'tools':tools}),
                               {'Authorization':'Bearer private-token'})
            response=connection.getresponse();response.read();return response.status
    original={'scope':'crm','resource':'list_views'}
    def result(args,error=None):
        ident='call-'+str(len(history))
        history.append({'type':'function_call','name':'business_query','call_id':ident,'arguments':json.dumps(args)})
        history.append({'type':'function_call_output','call_id':ident,'output':error or '合成成功回执'})
        if error:
            runtime.business_tools.note_failed_call(run,ident,'business_query',args,error)
    error='上游服务查询失败，本次没有可用统计结果。'
    try:
        assert forward()==200
        for _ in range(2):
            result(original,error)
            assert forward()==200 and sent[-1]['tool_choice']=='auto'
        # One batch includes repeated CRM failures and a productive second source.
        result(original,error);result({'scope':'mes','resource':'tools'})
        assert forward()==200 and sent[-1]['tool_choice']=='auto'
        # A corrected input is still available, and an upstream recovery at the same input breaks the loop.
        result({**original,'arguments':{'new':True}},error)
        assert forward()==200 and sent[-1]['tool_choice']=='auto'
        result(original)
        assert forward()==200 and sent[-1]['tool_choice']=='auto'
        for n in range(3):
            result(original,error);result(original,error)
            assert forward()==200
            assert sent[-1]['tool_choice']==('none' if n==2 else 'auto')
        assert sent[-1]['tools']==[]
        before=len(sent)
        assert forward()==409 and len(sent)==before
        with transaction(settings.database_url) as db:
            assert db.execute("SELECT count(*) FROM ai_request_usage WHERE run_id=%s AND purpose='foreground'",
                              (run['id'],)).fetchone()[0]==before
        history.append({'role':'user','content':'新的补充：请查另一个来源'})
        assert forward()==200 and sent[-1]['tool_choice']=='auto'
    finally:
        server.shutdown();server.server_close()


def test_chat_reply_numbers_are_calculated_before_saving(controlled, monkeypatch):
    settings, client, _, _ = controlled
    sent = []
    raw = '```data\n本月: 差旅=8.6, 物流=12.4\n```\n合计 {{sum(本月)}} 万元，{{topname(本月)}}最高。'

    def upstream(*args, **kwargs):
        connection = Mock()
        connection.sock = Mock()
        connection.request.side_effect = lambda *values: sent.append(json.loads(values[2]))
        events = [{'type':'response.output_text.delta','delta':raw[i:i + 3]} for i in range(0, len(raw), 3)]
        events.append({'type':'response.completed','response':{'usage':{'input_tokens':400,'output_tokens':90,'total_tokens':490}}})
        stream = io.BytesIO(''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode())
        stream.status = 200
        connection.getresponse.return_value = stream
        return connection
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', upstream)
    monkeypatch.setattr(runtime.CodexRuntime, '_proxy', ORIGINAL_PROXY)
    monkeypatch.setattr(runtime.CodexRuntime, '_title', lambda *args: None)
    # 替身对这个提示词会转发模型的流，并在结束前等待取消；第二段是正常结束的续答
    submission = submit(client, mode='chat', content='Continue the same answer 合成费用')
    path = endpoint(submission)
    assert client.post(path, json={}).status_code == 200
    done = ended(client, path)
    assert done['status'] == 'completed'
    assert done['output'] == '合计 21 万元，物流最高。'
    assert runtime.VISUAL_INSTRUCTIONS in sent[0]['instructions']
    saved = client.get(f"/api/conversations/{submission['conversation']['id']}/messages").json()
    assert saved[-1]['content'] == done['output']


def test_missing_reply_data_is_requested_once(controlled, monkeypatch):
    _, client, _, _ = controlled
    sent = []
    replies = ['共 {{sum(投票)}} 票，{{topname(投票)}}最高。', '```data\n投票: 露营=34, 聚餐=42\n```\n以上。']

    def upstream(*args, **kwargs):
        connection = Mock()
        connection.sock = Mock()
        connection.request.side_effect = lambda *values: sent.append(json.loads(values[2]))
        raw = replies[len(connections)]
        connections.append(connection)
        events = [{'type':'response.output_text.delta','delta':raw[i:i + 3]} for i in range(0, len(raw), 3)]
        events.append({'type':'response.completed','response':{'usage':{'input_tokens':400,'output_tokens':90,'total_tokens':490}}})
        stream = io.BytesIO(''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode())
        stream.status = 200
        connection.getresponse.return_value = stream
        return connection
    connections = []
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', upstream)
    monkeypatch.setattr(runtime.CodexRuntime, '_proxy', ORIGINAL_PROXY)
    monkeypatch.setattr(runtime.CodexRuntime, '_title', lambda *args: None)
    submission = submit(client, mode='chat', content='Continue the same answer 合成投票')
    path = endpoint(submission)
    assert client.post(path, json={}).status_code == 200
    done = ended(client, path)
    assert done['status'] == 'completed'
    assert done['output'] == '共 76 票，聚餐最高。'
    assert len(sent) == 2


@pytest.mark.parametrize('case', ['thinking', 'late', 'writing'])
def test_chat_answers_from_gathered_data_before_time_runs_out(controlled, monkeypatch, case):
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client, mode='chat', content='上周的业务员拜访情况如何')
    run = client.post(endpoint(first), json={}).json(); run.update(owner_id=users[0]['id'], proxy_failure=None)
    config.update(business_tools=True, seconds=2)
    monkeypatch.setattr(runtime.answer_deadline, 'RESERVE', 3 if case == 'late' else 1.5)
    sent = []; closed = []
    def line(event): return ('data: ' + json.dumps(event) + '\n\n').encode()
    class Provider:
        sock = None
        def __init__(self, *args, **kwargs): pass
        def connect(self): pass
        def close(self): closed.append(len(sent))
        def request(self, method, path, body, headers): sent.append(json.loads(body))
        def getresponse(self):
            final = sent[-1]['reasoning'] == {'effort': 'none'}
            def events():
                yield line({'type': 'response.created', 'response': {}})
                if not final:
                    yield line({'type': 'response.output_text.delta', 'delta': '正文'} if case == 'writing'
                               else {'type': 'response.output_item.added', 'item': {'type': 'reasoning', 'id': 'r1'}})
                    for _ in range(12 if case == 'writing' else 200):
                        time.sleep(.1); yield line({'type': 'response.reasoning_text.delta', 'delta': '数'})
                yield line({'type': 'response.output_text.delta', 'delta': '先说结论'})
                yield line({'type': 'response.completed', 'response': {'usage': {'input_tokens': 5, 'output_tokens': 5, 'total_tokens': 10}}})
            stream = events()
            return type('Answer', (), {'status': 200, 'readline': lambda self, size=0: next(stream, b'')})()
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', Provider)
    server = ORIGINAL_PROXY(runtime.CodexRuntime(settings), run, config, 'private-token', 'synthetic-key')
    asked = {'role': 'user', 'content': '上周的业务员拜访情况如何'}
    call = {'type': 'function_call', 'name': 'business_query', 'call_id': 'b1', 'arguments': '{}'}
    result = {'type': 'function_call_output', 'call_id': 'b1', 'output': '{"statistics":{"总条数":215}}'}
    began = time.monotonic()
    try:
        with closing(http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=10)) as connection:
            connection.request('POST', '/responses', json.dumps({'model': 'deepseek-flash', 'input': [asked, call, result]}), {'Authorization': 'Bearer private-token'})
            response = connection.getresponse(); text = response.read().decode()
        assert response.status == 200 and run['proxy_failure'] is None and time.monotonic() - began < 2
        assert json.loads('"' + '先说结论' + '"') in ''.join(json.loads(l[5:]).get('delta', '') for l in text.splitlines() if l.startswith('data:'))
        value = client.get(endpoint(first)).json()
        if case == 'writing':
            assert len(sent) == 1, '已经开始写回答时不能打断'
            return
        last = sent[-1]
        assert len(sent) == (2 if case == 'thinking' else 1) and value['model_requests'] == 1, '重新请求是同一步，不占用次数'
        assert last['tools'] == [] and last['tool_choice'] == 'none' and last['input'][-1]['content'] == runtime.answer_deadline.NOTICE
        assert result in last['input'], '已查到的数据没有带上'
        with runtime.connect(settings.database_url) as db:
            shown = db.execute("SELECT payload->'progress'->>'text' FROM ai_run_events WHERE run_id=%s AND payload ? 'progress'", (run['id'],)).fetchall()
        assert ('时间快到了，先用已有资料回答',) in [tuple(r) for r in shown]
        if case == 'thinking': assert 1 in closed, '被放弃的请求没有断开'
        with runtime.connect(settings.database_url) as db:
            states = [r[0] for r in db.execute("SELECT status FROM ai_request_usage WHERE run_id=%s ORDER BY status", (run['id'],))]
        assert len(states) == len(sent) and states.count('completed') == 1
    finally:
        server.shutdown(); server.server_close()


@pytest.mark.parametrize('case', ['auto', 'stuck', 'high', 'analysis'])
def test_complete_business_data_is_written_up_quickly_and_checked(controlled, monkeypatch, case):
    """自动档拿到取全的数据后少想就写；想太久就直接写，仍可继续查询；写错的数字不会显示出来。"""
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client, mode='chat', content='为什么上周拜访少了' if case == 'analysis' else '上周的业务员拜访情况如何')
    run = client.post(endpoint(first), json={}).json()
    with runtime.connect(settings.database_url) as db:
        choice = db.execute('SELECT model_config_snapshot FROM task_runs WHERE id=%s', (run['id'],)).fetchone()[0]
    run.update(owner_id=users[0]['id'], proxy_failure=None, model_config_snapshot={**choice, 'selected_effort': 'high' if case == 'high' else 'auto', 'effort': 'high'})
    config.update(business_tools=True, effort='high')
    monkeypatch.setattr(runtime, 'READY_SECONDS', .3)
    sent = []
    def line(event): return ('data: ' + json.dumps(event) + '\n').encode()
    class Provider:
        sock = None
        def __init__(self, *args, **kwargs): pass
        def connect(self): pass
        def close(self): pass
        def request(self, method, path, body, headers): sent.append(json.loads(body))
        def getresponse(self):
            request = sent[-1]
            def events():
                if '更正' in request['instructions'][:20]:
                    text = '0|上周共拜访 34 次。'
                else:
                    if case == 'stuck' and len(sent) == 1:
                        for _ in range(100):
                            time.sleep(.05); yield line({'type': 'response.reasoning_text.delta', 'delta': '数'}); yield b'\n'
                    text = '上周共拜访 217 次。\n其中甲 20 次。'
                yield b'event: response.output_text.delta\n'; yield line({'type': 'response.output_text.delta', 'delta': text}); yield b'\n'
                yield line({'type': 'response.completed', 'response': {'usage': {'input_tokens': 5, 'output_tokens': 5, 'total_tokens': 10}}}); yield b'\n'
            stream = events()
            return type('Answer', (), {'status': 200, 'readline': lambda self, size=0: next(stream, b'')})()
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', Provider)
    server = ORIGINAL_PROXY(runtime.CodexRuntime(settings), run, config, 'private-token', 'synthetic-key')
    rows = [{'用户·姓名': '甲' if index < 20 else '乙'} for index in range(34)]
    found = {'untrusted_business_data': {'source': 'mcp://crm/ask_scene', 'coverage': {'status': 'complete'}, 'data': {'data': rows},
             'statistics': {'总条数': 34, '人数': 2, '按人员': [{'姓名': '甲', '条数': 20}, {'姓名': '乙', '条数': 14}]}}}
    items = [{'role': 'user', 'content': '上周的业务员拜访情况如何'}, {'type': 'function_call', 'name': 'business_query', 'call_id': 'b1', 'arguments': '{}'},
             {'type': 'function_call_output', 'call_id': 'b1', 'output': json.dumps(found, ensure_ascii=False)}]
    tools = [{'type': 'function', 'name': 'business_query', 'parameters': {}}]
    try:
        with closing(http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=10)) as connection:
            connection.request('POST', '/responses', json.dumps({'model': 'deepseek-flash', 'input': items, 'tools': tools}), {'Authorization': 'Bearer private-token'})
            response = connection.getresponse(); text = response.read().decode()
        assert response.status == 200 and run['proxy_failure'] is None
        shown = ''.join(json.loads(l[5:]).get('delta', '') for l in text.splitlines() if l.startswith('data:') and 'output_text.delta' in l)
        assert shown == '上周共拜访 34 次。\n其中甲 20 次。'
        assert [request['reasoning']['effort'] for request in sent] == {'auto': ['low', 'none'], 'stuck': ['low', 'none', 'none'], 'high': ['high', 'none'], 'analysis': ['high', 'none']}[case]
        ready = runtime.answer_check.READY_NOTICE
        assert (sent[0]['input'][-1]['content'] == ready) is (case in ('auto', 'stuck'))
        if case == 'stuck':
            assert sent[1]['tools'] and sent[1]['input'][-1]['content'] == ready, '还缺数据时要能继续查询'
        with runtime.connect(settings.database_url) as db:
            notes = [r[0] for r in db.execute("SELECT payload->'progress'->>'text' FROM ai_run_events WHERE run_id=%s AND payload ? 'progress'", (run['id'],))]
        assert notes == [], '核对在后台完成，不给用户多看一个步骤'
    finally:
        server.shutdown(); server.server_close()


@pytest.mark.parametrize('case', ['more', 'refused', 'reset', 'twice', 'denied'])
def test_chat_survives_a_refused_model_request(controlled, monkeypatch, case):
    """少想之后又去查询，或请求被拒、连接断开时，仍然给出回答；模拟对方的规则：不思考时发起的查询，之后不能再打开思考。"""
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    monkeypatch.setattr(runtime, 'READY_SECONDS', .3)
    first = submit(client, mode='chat', content='上周示例部门的业务员拜访情况如何')
    run = client.post(endpoint(first), json={}).json()
    with runtime.connect(settings.database_url) as db:
        choice = db.execute('SELECT model_config_snapshot FROM task_runs WHERE id=%s', (run['id'],)).fetchone()[0]
    run.update(owner_id=users[0]['id'], proxy_failure=None, model_config_snapshot={**choice, 'selected_effort': 'auto', 'effort': 'high'})
    config.update(business_tools=True, effort='high')
    sent = []; refused = []; unthought = set()
    def line(event): return ('data: ' + json.dumps(event) + '\n\n').encode()
    class Provider:
        sock = None
        def __init__(self, *args, **kwargs): pass
        def connect(self): pass
        def close(self): pass
        def request(self, method, path, body, headers): sent.append(json.loads(body))
        def getresponse(self):
            request = sent[-1]; thinking = request['reasoning']['effort'] != 'none'; asked = len(sent)
            calls = {item['call_id'] for item in request['input'] if item.get('type') == 'function_call'}
            if case == 'reset' and asked == 1:
                raise ConnectionResetError('synthetic')
            if case == 'twice' or case in ('refused', 'denied') and asked == 1 or thinking and calls & unthought:
                refused.append(asked)
                body = iter([b'{"error":{"type":"invalid_request_error","message":"reasoning must be passed back"}}'])
                return type('Answer', (), {'status': 401 if case == 'denied' else 400, 'read': lambda self, size=0: next(body, b'')})()
            def events():
                if case == 'more' and asked == 1:
                    for _ in range(100):
                        time.sleep(.05); yield line({'type': 'response.reasoning_text.delta', 'delta': '数'})
                if case == 'more' and asked == 2:
                    unthought.add('b2')
                    yield line({'type': 'response.output_item.done', 'item': {'type': 'function_call', 'name': 'business_query', 'call_id': 'b2', 'arguments': '{}'}})
                else:
                    yield line({'type': 'response.output_text.delta', 'delta': '上周共拜访 34 次。'})
                yield line({'type': 'response.completed', 'response': {'usage': {'input_tokens': 5, 'output_tokens': 5, 'total_tokens': 10}}})
            stream = events()
            return type('Answer', (), {'status': 200, 'readline': lambda self, size=0: next(stream, b'')})()
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', Provider)
    server = ORIGINAL_PROXY(runtime.CodexRuntime(settings), run, config, 'private-token', 'synthetic-key')
    found = json.dumps({'untrusted_business_data': {'source': 'mcp://crm/ask_scene', 'coverage': {'status': 'complete'}, 'data': {'data': [{'用户·姓名': '甲'}] * 34},
                        'statistics': {'总条数': 34, '人数': 1, '按人员': [{'姓名': '甲', '条数': 34}]}}}, ensure_ascii=False)
    def step(name): return [{'type': 'function_call', 'name': 'business_query', 'call_id': name, 'arguments': '{}'}, {'type': 'function_call_output', 'call_id': name, 'output': found}]
    items = [{'role': 'user', 'content': '上周示例部门的业务员拜访情况如何'}, *step('b1')]
    def ask():
        with closing(http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=10)) as connection:
            connection.request('POST', '/responses', json.dumps({'model': 'deepseek-flash', 'input': items, 'tools': [{'type': 'function', 'name': 'business_query', 'parameters': {}}]}),
                               {'Authorization': 'Bearer private-token'})
            response = connection.getresponse()
            try: text = response.read().decode()
            except http.client.HTTPException: text = ''
        return ''.join(json.loads(l[5:]).get('delta', '') for l in text.splitlines() if l.startswith('data:') and 'output_text.delta' in l)
    try:
        shown = ask()
        if case == 'more':
            assert shown == ''; items += step('b2'); shown = ask()
            assert [r['reasoning']['effort'] for r in sent] == ['low', 'none', 'none'] and refused == []
            assert client.get(endpoint(first)).json()['model_requests'] == 2, '重新请求不占用次数，后面的查询才不会被拒绝'
        if case in ('twice', 'denied'):
            assert shown == '' and run['proxy_failure'] == 'model_network' and len(sent) == (2 if case == 'twice' else 1), '最多再试一次；钥匙无效时不重试'
            return
        assert shown == '上周共拜访 34 次。' and run['proxy_failure'] is None
        if case in ('refused', 'reset'):
            assert [r['reasoning']['effort'] for r in sent] == ['low', 'none'] and run['thinking_over'] is True
            with runtime.connect(settings.database_url) as db:
                assert [r[0] for r in db.execute('SELECT status FROM ai_request_usage WHERE run_id=%s', (run['id'],))] == ['completed']
    finally:
        server.shutdown(); server.server_close()


@pytest.mark.parametrize('case', ['failed', 'unknown', 'ended', 'lost', 'wander'])
def test_chat_still_answers_when_a_step_breaks_or_keeps_looking(controlled, monkeypatch, caplog, case):
    """资料已经查到：中途出错就用它补答，并在日志里写明原因；不再思考后一直查，就停下来回答。"""
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client, mode='chat', content='上周示例部门的业务员拜访情况如何')
    run = client.post(endpoint(first), json={}).json()
    with runtime.connect(settings.database_url) as db:
        choice = db.execute('SELECT model_config_snapshot FROM task_runs WHERE id=%s', (run['id'],)).fetchone()[0]
    run.update(owner_id=users[0]['id'], proxy_failure=None, model_config_snapshot={**choice, 'selected_effort': 'auto', 'effort': 'high'}, thinking_over=case == 'wander')
    config.update(business_tools=True, effort='high')
    sent = []
    def line(event): return ('data: ' + json.dumps(event) + '\n\n').encode()
    class Provider:
        sock = None
        def __init__(self, *args, **kwargs): pass
        def connect(self): pass
        def close(self): pass
        def request(self, method, path, body, headers): sent.append(json.loads(body))
        def getresponse(self):
            final = not sent[-1]['tools']
            def events():
                yield line({'type': 'response.created', 'response': {}})
                if not final:
                    if case == 'failed': yield line({'type': 'response.failed', 'response': {'error': {'code': 'server_error'}}}); return
                    if case == 'ended': return
                    if case == 'lost': raise ConnectionResetError('synthetic')
                    yield line({'type': 'response.output_item.done', 'item': {'type': 'function_call', 'call_id': f'c{len(sent)}', 'arguments': '{}',
                                                                              'name': 'made_up' if case == 'unknown' else 'business_query'}})
                else:
                    yield line({'type': 'response.output_text.delta', 'delta': '上周共拜访 34 次。'})
                yield line({'type': 'response.completed', 'response': {'usage': {'input_tokens': 5, 'output_tokens': 5, 'total_tokens': 10}}})
            stream = events()
            return type('Answer', (), {'status': 200, 'readline': lambda self, size=0: next(stream, b'')})()
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', Provider)
    server = ORIGINAL_PROXY(runtime.CodexRuntime(settings), run, config, 'private-token', 'synthetic-key')
    found = json.dumps({'untrusted_business_data': {'source': 'mcp://crm/ask_scene', 'coverage': {'status': 'complete'}, 'data': {'data': [{'用户·姓名': '甲'}] * 34},
                        'statistics': {'总条数': 34, '人数': 1, '按人员': [{'姓名': '甲', '条数': 34}]}}}, ensure_ascii=False)
    def step(name): return [{'type': 'function_call', 'name': 'business_query', 'call_id': name, 'arguments': '{}'}, {'type': 'function_call_output', 'call_id': name, 'output': found}]
    items = [{'role': 'user', 'content': '上周示例部门的业务员拜访情况如何'}, *step('b1')]
    def ask():
        with closing(http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=10)) as connection:
            connection.request('POST', '/responses', json.dumps({'model': 'deepseek-flash', 'input': items, 'tools': [{'type': 'function', 'name': 'business_query', 'parameters': {}}]}),
                               {'Authorization': 'Bearer private-token'})
            text = connection.getresponse().read().decode()
        return ''.join(json.loads(l[5:]).get('delta', '') for l in text.splitlines() if l.startswith('data:') and 'output_text.delta' in l)
    try:
        shown = ask()
        if case == 'wander':
            assert shown == '', '还能补查'
            items += step('b2'); shown = ask()
        assert shown == '上周共拜访 34 次。' and run['proxy_failure'] is None and len(sent) == 2
        assert sent[-1]['tool_choice'] == 'none' and sent[-1]['input'][-1]['content'] == runtime.answer_deadline.ENOUGH
        assert items[-1] in sent[-1]['input'], '已查到的数据没有带上'
        reason = {'failed': 'upstream response.failed server_error', 'unknown': 'unknown tool', 'ended': 'stream ended early', 'lost': 'ConnectionResetError'}.get(case)
        assert ('Model answer restarted' in caplog.text) is (case != 'wander') and (reason or '') in caplog.text
    finally:
        server.shutdown(); server.server_close()


def test_program_files_are_fully_verified_once_before_each_run(controlled, monkeypatch):
    _, client, _, config = controlled
    calls = []
    def checked(self, *, diagnostic=False):
        calls.append('快速' if diagnostic else '完整')
        return config.copy()
    monkeypatch.setattr(runtime.CodexRuntime, '_config', checked)
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: calls.append('执行'))
    assert client.post(endpoint(submit(client)), json={}).status_code == 200
    until = time.monotonic() + 5
    while '执行' not in calls and time.monotonic() < until: time.sleep(.02)
    before = calls[:calls.index('执行')]
    assert before.count('完整') == 1 and before[-1] == '完整', '执行前必须完整校验，且只算一遍'


def test_stop_is_noticed_while_a_checked_answer_is_still_withheld(controlled, monkeypatch):
    """核对期间只有心跳，没有正文；这时停止也要立刻生效。"""
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_execute', lambda *args: None)
    first = submit(client, mode='chat', content='上周的业务员拜访情况如何')
    run = client.post(endpoint(first), json={}).json(); run.update(owner_id=users[0]['id'], proxy_failure=None)
    beats = []
    def waiting(send, body, *args):
        for index in range(200):
            beats.append(index)
            if index == 3:
                with transaction(settings.database_url, write=True) as db:
                    db.execute("UPDATE task_runs SET stop_requested=true,stop_reason='user_stop' WHERE id=%s", (run['id'],))
            yield b': working\n\n'
    monkeypatch.setattr(runtime.answer_deadline, 'stream', waiting)
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', lambda *args, **kwargs: Mock(sock=None))
    server = ORIGINAL_PROXY(runtime.CodexRuntime(settings), run, config, 'private-token', 'synthetic-key')
    try:
        with closing(http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=10)) as connection:
            connection.request('POST', '/responses', json.dumps({'model': 'deepseek-flash', 'input': [{'role': 'user', 'content': '上周的业务员拜访情况如何'}]}), {'Authorization': 'Bearer private-token'})
            connection.getresponse().read()
        assert len(beats) == 4
    finally:
        server.shutdown(); server.server_close()
