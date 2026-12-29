"""Native text delegation uses the same per-run model proxy and budget as its parent."""
from pathlib import Path
from unittest.mock import Mock
import hashlib
import io
import json
import os
import subprocess
import sys
import threading
import time

import pytest

from api import codex_runtime as runtime
from api import native_collaboration as collaboration
from api.identity import IdentityStore
from api.postgres import transaction
from tests.test_ai_runtime import controlled, ended, endpoint, ORIGINAL_PROXY
from tests.test_ai_workspace import login, submit

NATIVE_RPC = runtime._Rpc


def test_child_cannot_call_tools_or_override_model():
    for args in ({"message":"a","task_name":"read","model":"other"}, {"message":"a","task_name":"read","fork_turns":"all"}):
        call={"name":"spawn_agent","type":"function_call","arguments":json.dumps(args)}
        with pytest.raises(ValueError):
            collaboration.restore_calls({"type":"response.output_item.done","item":call},collaboration.NAMES,{})
    call={"name":"spawn_agent","type":"function_call","arguments":'{"task_name":"x","message":"test"}'}
    with pytest.raises(ValueError):
        collaboration.restore_calls({"type":"response.output_item.done","item":call},(),{})
    assert collaboration.restore_calls({"type":"response.output_item.done","item":call},collaboration.NAMES,{})
    assert call["namespace"]=="collaboration"
    assert json.loads(call["arguments"])["fork_turns"]=="none"


def test_collaboration_filter_rejects_unexpected_outputs():
    for item_type in ('custom_tool_call', 'web_search_call', 'namespace'):
        for allowed in ((), collaboration.NAMES):
            item = {'type': item_type, 'name': 'unexpected'}
            for event in (
                {'type': 'response.output_item.added', 'item': item},
                {'type': 'response.completed', 'response': {'output': [item]}},
                {'type': 'response.custom_tool_call_input.delta'},
            ):
                with pytest.raises(ValueError):
                    collaboration.restore_calls(event, allowed, {})
    spawn = {'type': 'function', 'name': 'spawn_agent', 'parameters': {
        'properties': {'task_name': {'type': 'string'}, 'message': {'type': 'string', 'encrypted': True},
                       'model': {'type': 'string'}}, 'required': ['message', 'model'],
    }}
    tools = collaboration.model_tools([{'type': 'namespace', 'name': 'collaboration', 'tools': [spawn]}])
    assert tools[0]['parameters']['required'] == ['message']
    assert tools[0]['parameters']['properties'] == {'task_name': {'type': 'string'}, 'message': {'type': 'string'}}


def test_text_pilot_checks_actual_rights_and_sources(controlled):
    settings,client,users,config=controlled
    actor=users[0]['id']
    controller=client.app.state.ai_runtime
    run={'owner_id':actor,'task_id':None}
    profile={**config,'text_subagents':True,'business_tools':False,'memory_enabled':False}
    def eligible(r=run,c=profile,business=False):
        with transaction(settings.database_url) as db:
            return controller._allow_text_agents(db,r,c,business)
    assert not eligible()
    IdentityStore(settings.database_url).update_user(actor,ai_enabled=True,scope_levels={})
    assert eligible()
    assert not eligible(c={**profile,'text_subagents':False})
    assert not eligible(c={**profile,'memory_enabled':True})
    assert not eligible(business=True)
    assert not eligible(r={**run,'task_id':'work'})
    assert not eligible(r={**run,'file_snapshot':[{}]})
    assert not eligible(r={**run,'personalization_snapshot':{'skills':[{}]}})
    IdentityStore(settings.database_url).update_user(actor,ai_enabled=True,scope_levels={'plugins':2,'mcp':2,'crm':2})
    assert not eligible()


@pytest.fixture(scope='session')
def native_agent_binary():
    configured = os.getenv('HONGHAO_TEST_NATIVE_AGENT_BINARY')
    if configured:
        binary = Path(configured).resolve(strict=True)
    else:
        name = 'codex.exe' if os.name == 'nt' else 'codex'
        packages = Path(__file__).resolve().parents[1] / '.scratch/test-native/node_modules/@openai'
        matches = list(packages.glob(f'codex-*/vendor/*/bin/{name}'))
        if len(matches) != 1:
            pytest.fail('Install the pinned test binary with npm run test:api:prepare-native, or set HONGHAO_TEST_NATIVE_AGENT_BINARY.')
        binary = matches[0]
    version = subprocess.check_output([binary, '--version'], text=True, timeout=10).strip()
    assert version == f'codex-cli {runtime.VERSION}', f'Unexpected test Harness version: {version}'
    return binary


@pytest.fixture
def native_app_server(controlled,monkeypatch,tmp_path,native_agent_binary):
    _,_,_,config=controlled
    binary=native_agent_binary
    config.update(binary=binary,business_tools=False)
    monkeypatch.setattr(runtime,'_Rpc',NATIVE_RPC)
    if os.name=='nt':
        # The deployment uses Linux bwrap. The Windows binary accepts the
        # read-only profile in this synthetic workspace without a Linux ACL.
        native_config=runtime._configuration
        def win_readonly(*args):
            content=native_config(*args)
            start=content.index('default_permissions =')
            end=content.index('[model_providers.',start)
            return content[:start]+'sandbox_mode = "read-only"\n'+content[end:]
        monkeypatch.setattr(runtime,'_configuration',win_readonly)
    monkeypatch.setattr(runtime.CodexRuntime,'_proxy',ORIGINAL_PROXY)
    monkeypatch.setattr(runtime.CodexRuntime,'_native_command',lambda *args:[str(binary),'app-server','--listen','stdio://'])
    process_env = {key: os.environ[key] for key in ('PATH', 'SystemRoot') if key in os.environ}
    if sys.platform == 'linux':
        # Harness picks bwrap from PATH before its bundled fallback.
        helper = binary.parent.parent / 'codex-resources' / 'bwrap'
        assert os.access(helper, os.X_OK) and hashlib.sha256(helper.read_bytes()).hexdigest() == runtime.BWRAP_HASH
        # Harness 0.179 inner bwrap mounts <pkg>/bin read-only but looks up the bare
        # name `codex-linux-sandbox` via PATH. Expose the multicall binary under that
        # alias inside the package bin dir and add that dir to PATH (test tree only).
        sandbox_alias = binary.parent / 'codex-linux-sandbox'
        if not sandbox_alias.exists():
            try:
                sandbox_alias.symlink_to(binary.name)
            except OSError:
                sandbox_alias.write_text(f'#!/bin/sh\nexec -a codex-linux-sandbox "{binary}" "$@"\n')
                sandbox_alias.chmod(0o755)
        process_env['PATH'] = os.pathsep.join([str(helper.parent), str(binary.parent), *os.get_exec_path()])
    def environment(_, home,token):
        return {**process_env,'CODEX_HOME':str(home),'HOME':str(home),
                'APPDATA':str(tmp_path),'LOCALAPPDATA':str(tmp_path),'USERPROFILE':str(home),'TEMP':str(tmp_path),'TMP':str(tmp_path),'NO_PROXY':'127.0.0.1,localhost','HONGHAO_MODEL_TOKEN':token}
    monkeypatch.setattr(runtime.CodexRuntime,'_native_environment',environment)
    return controlled


@pytest.mark.parametrize('outcome',['complete','stop','revoke'])
def test_native_agent_aggregates_via_flat_provider(native_app_server,monkeypatch,outcome):
    settings,client,users,config=native_app_server
    actor=users[0]['id']
    IdentityStore(settings.database_url).update_user(actor,ai_enabled=True,scope_levels={})
    login(client,'alice')
    config['text_subagents']=True
    observations=[]
    child_read=threading.Event()
    child_cancelled=threading.Event()
    lock=threading.Lock()
    class Upstream:
        is_child=False
        def shutdown(self, how):
            if self.is_child:child_cancelled.set()
    class Provider:
        def __init__(self,*a,**kw):self.sock=Upstream()
        def connect(self):pass
        def close(self):pass
        def request(self,method,path,body,headers):
            self.body=json.loads(body)
        def getresponse(self):
            body=self.body
            names=[t['name'] for t in body['tools']]
            history=json.dumps(body['input'])
            with lock:
                n=len(observations)+1
                observations.append((names,history))
            if names and 'CHILD_RECEIPT_473' in history:
                assert any(i.get('type')=='function_call_output' and 'quoted_agent_message' in i.get('output','') and 'CHILD_RECEIPT_473' in i['output'] for i in body['input'])
                item={'type':'message','role':'assistant','content':[{'type':'output_text','text':'PARENT_SAW_473'}]}
            elif not names:
                assert 'child-only-token' in history
                assert 'Review two quotes' not in history
                if outcome!='complete':
                    self.sock.is_child=True
                    class Delayed:
                        status=200
                        def readline(self,size):
                            child_read.set()
                            child_cancelled.wait(10)
                            return b''
                    return Delayed()
                item={'type':'message','role':'assistant','content':[{'type':'output_text','text':'CHILD_RECEIPT_473'}]}
            elif not any(i.get('type')=='function_call' for i in body['input']):
                item={'type':'function_call','name':'spawn_agent','call_id':'localspawn','arguments':'{"task_name":"check","message":"child-only-token"}'}
            else:
                item={'type':'function_call','name':'wait_agent','call_id':'localwait','arguments':'{"timeout_ms":10000}'}
            item.update(id=f'item{n}')
            rid=f'resp{n}'
            evs=[{'type':'response.created','response':{'id':rid,'status':'in_progress'}},
                 {'type':'response.output_item.added','output_index':0,'item':item},
                 {'type':'response.output_item.done','output_index':0,'item':item},
                 {'type':'response.completed','response':{'id':rid,'status':'completed','output':[item],'usage':{'input_tokens':40,'output_tokens':10,'total_tokens':50}}}]
            if item['type']=='message':
                evs.insert(2,{'type':'response.output_text.delta','item_id':item['id'],'output_index':0,'content_index':0,'delta':item['content'][0]['text']})
            class Response(io.BytesIO): status=200
            return Response(''.join('data: '+json.dumps(x)+'\n\n' for x in evs).encode())
    monkeypatch.setattr(runtime.http.client,'HTTPSConnection',Provider)
    receipt=submit(client,mode='chat',content='Review two quotes using a text-only worker.')
    path=endpoint(receipt)
    response=client.post(path,json={})
    assert response.is_success
    if outcome!='complete':
        assert child_read.wait(10)
        rid=response.json()['id']
        cid=response.json()['conversation_id']
        worker=client.app.state.ai_runtime.workers[rid]
        if outcome=='stop':
            assert client.post(f'/api/conversations/{cid}/executions/{rid}/stop',json={}).is_success
        else:
            IdentityStore(settings.database_url).update_user(actor,ai_enabled=False)
        assert child_cancelled.wait(6)
        worker.join(8)
        assert not worker.is_alive()
        with transaction(settings.database_url) as db:
            terminal=db.execute('SELECT status,stop_reason FROM task_runs WHERE id=%s',(rid,)).fetchone()
            assert terminal==(('stopped','user_stop') if outcome=='stop' else ('blocked','permission_changed'))
            assert db.execute("SELECT count(*) FROM ai_request_usage WHERE run_id=%s AND owner_id=%s AND status='pending'",(rid,actor)).fetchone()[0] >= 1
        return
    for _ in range(150):
        run=client.get(path).json()
        if run['status'] not in ('queued','running'):break
        time.sleep(.14)
    assert run['status']=='completed', (len(observations),run.get('stop_reason'),[n for n,_ in observations])
    assert 'PARENT_SAW_473' in run['output'], [n for n,_ in observations]
    assert any(not names for names,_ in observations)
    assert all(set(names)<=set(collaboration.NAMES) for names,_ in observations)
    with transaction(settings.database_url) as db:
        rows=db.execute('SELECT owner_id,status FROM ai_request_usage WHERE run_id=%s',(run['id'],)).fetchall()
    assert rows==[(actor,'completed')]*len(observations)


@pytest.mark.parametrize('finish_partial_item', [True, False])
def test_native_chat_continues_after_provider_output_limit(native_app_server, monkeypatch, finish_partial_item):
    settings, client, _, _ = native_app_server
    first = '采购价格已核对。'
    ending = '库存数量也已核对。'
    bodies = []
    turns = []
    native_send = NATIVE_RPC.send_request

    def observe_send(rpc, method, params):
        if method in ('turn/start', 'turn/interrupt'):
            turns.append((method, params['threadId']))
        return native_send(rpc, method, params)

    def provider(*args, **kwargs):
        connection = Mock(sock=None)
        def response():
            bodies.append(json.loads(connection.request.call_args.args[2]))
            n = len(bodies)
            assert n <= 2
            fragment = first if n == 1 else first + ending
            state = 'incomplete' if n == 1 else 'completed'
            item = {'id':f'msg{n}', 'type':'message', 'role':'assistant', 'phase':'final_answer',
                    'status':state, 'content':[{'type':'output_text','text':fragment}]}
            if not finish_partial_item:
                item.pop('phase')
            receipt = {'id':f'resp{n}', 'status':state, 'output':[item],
                       'usage':{'input_tokens':36,'output_tokens':12,'total_tokens':48}}
            if n == 1:
                receipt['incomplete_details'] = {'reason':'max_output_tokens'}
            events = [
                {'type':'response.created','response':{'id':receipt['id'],'status':'in_progress'}},
                {'type':'response.output_item.added','output_index':0,'item':{**item,'status':'in_progress','content':[]}},
                {'type':'response.output_text.delta','output_index':0,'item_id':item['id'],'content_index':0,'delta':fragment},
            ]
            if n != 1 or finish_partial_item:
                events.append({'type':'response.output_item.done','output_index':0,'item':item})
            events.append({'type':'response.' + state,'response':receipt})
            stream = io.BytesIO(''.join('data: '+json.dumps(event)+'\n\n' for event in events).encode())
            stream.status = 200
            return stream
        connection.getresponse.side_effect = response
        return connection

    monkeypatch.setattr(NATIVE_RPC, 'send_request', observe_send)
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', provider)
    path = endpoint(submit(client, mode='chat', content='分两句说明本次核对的结果。'))
    assert client.post(path, json={}).is_success
    run = ended(client, path)
    assert (run['status'],run['stop_reason'],run['output'],len(bodies)) == ('completed',None,first+ending,2), turns
    assert [method for method,_ in turns] == ['turn/start','turn/interrupt','turn/start']
    assert len({thread for _,thread in turns}) == 1
    assert first in json.dumps(bodies[1]['input'][-1],ensure_ascii=False)
    messages = client.get(f'/api/conversations/{run["conversation_id"]}/messages').json()
    assert [row['content'] for row in messages if row.get('run_id') == run['id']] == [first+ending]
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT content FROM conversation_messages WHERE run_id=%s',(run['id'],)).fetchall() == [(first+ending,)]
        assert db.execute('SELECT count(*) FROM ai_request_usage WHERE run_id=%s AND status=%s',(run['id'],'completed')).fetchone() == (2,)


@pytest.mark.parametrize('case', ['busy', 'lost', 'failed', 'denied'])
def test_native_harness_retries_a_broken_answer(native_app_server, monkeypatch, case):
    """对方繁忙、连接断开或报错时，由 Harness 自己重来；写了一半的文字收回，不重复。钥匙无效时不重试。"""
    settings, client, _, _ = native_app_server
    full = '上周共拜访 34 次，涉及 20 家客户。'
    sent = []

    def provider(*args, **kwargs):
        connection = Mock(sock=None)
        connection.request.side_effect = lambda *values: sent.append(json.loads(values[2]))
        def response():
            n = len(sent)
            if case == 'denied' or case == 'busy' and n == 1:
                refused = io.BytesIO(b'{"error":{"type":"synthetic"}}'); refused.status = 401 if case == 'denied' else 503
                return refused
            broken = n == 1
            text = full[:9] if broken else full
            item = {'id': f'msg{n}', 'type': 'message', 'role': 'assistant', 'content': [{'type': 'output_text', 'text': text}]}
            events = [{'type': 'response.created', 'response': {'id': f'resp{n}', 'status': 'in_progress'}},
                      {'type': 'response.output_item.added', 'output_index': 0, 'item': {**item, 'content': []}},
                      {'type': 'response.output_text.delta', 'output_index': 0, 'item_id': item['id'], 'content_index': 0, 'delta': text}]
            if not broken:
                events += [{'type': 'response.output_item.done', 'output_index': 0, 'item': item},
                           {'type': 'response.completed', 'response': {'id': f'resp{n}', 'status': 'completed', 'output': [item],
                                                                       'usage': {'input_tokens': 36, 'output_tokens': 12, 'total_tokens': 48}}}]
            elif case == 'failed':
                events.append({'type': 'response.failed', 'response': {'id': f'resp{n}', 'status': 'failed', 'error': {'code': 'server_error', 'message': 'synthetic'}}})
            lines = [f'data: {json.dumps(event)}\n\n'.encode() for event in events]
            def read(size=0):
                if lines: return lines.pop(0)
                if broken and case == 'lost': raise ConnectionResetError('synthetic')
                return b''
            return Mock(status=200, readline=read)
        connection.getresponse.side_effect = response
        return connection

    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', provider)
    path = endpoint(submit(client, mode='chat', content='上周的拜访情况如何'))
    assert client.post(path, json={}).is_success
    run = ended(client, path)
    if case == 'denied':
        assert (run['status'], run['stop_reason'], len(sent)) == ('failed', 'model_network', 1)
        return
    assert (run['status'], run['stop_reason'], run['output'], len(sent)) == ('completed', None, full, 2)
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT content FROM conversation_messages WHERE run_id=%s', (run['id'],)).fetchall() == [(full,)]
        shown = ''
        for kind, payload in db.execute('SELECT kind,payload FROM ai_run_events WHERE run_id=%s ORDER BY seq', (run['id'],)):
            shown = shown + payload['delta'] if kind == 'delta' else payload.get('output', shown)
        assert shown == full, '页面上也不能留下重复的半截文字'


@pytest.mark.parametrize('execution', ['default', 'goal', 'plan'])
def test_native_work_question_waits_and_resumes(native_app_server, monkeypatch, execution):
    """The pinned Harness runs request_user_input but no longer lists it; the proxy lists it."""
    _, client, _, _ = native_app_server
    bodies = []
    question = {'id':'range', 'header':'时间范围', 'question':'比较哪段时间？', 'options':[
        {'label':'2026年11月', 'description':'对比10月'}, {'label':'2026年第三季度', 'description':'对比第二季度'}]}

    def provider(*args, **kwargs):
        connection = Mock(sock=None)
        def response():
            bodies.append(json.loads(connection.request.call_args.args[2]))
            n = len(bodies)
            if n == 1:
                item = {'id':'ask', 'type':'function_call', 'name':'request_user_input', 'call_id':'ask-1',
                        'arguments':json.dumps({'questions':[question]}, ensure_ascii=False)}
            else:
                text = '<proposed_plan>\n按所选时间查询\n</proposed_plan>' if execution == 'plan' else '已按所选时间完成'
                item = {'id':f'msg{n}', 'type':'message', 'role':'assistant', 'phase':'final_answer', 'content':[{'type':'output_text','text':text}]}
            receipt = {'id':f'resp{n}', 'status':'completed', 'output':[item], 'usage':{'input_tokens':36,'output_tokens':12,'total_tokens':48}}
            events = [{'type':'response.created','response':{'id':receipt['id'],'status':'in_progress'}},
                      {'type':'response.output_item.added','output_index':0,'item':item},
                      {'type':'response.output_item.done','output_index':0,'item':item},
                      {'type':'response.completed','response':receipt}]
            stream = io.BytesIO(''.join('data: '+json.dumps(event)+'\n\n' for event in events).encode())
            stream.status = 200
            return stream
        connection.getresponse.side_effect = response
        return connection

    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', provider)
    path = endpoint(submit(client, mode='work', content='示例部门的环比', execution_mode=execution))
    assert client.post(path, json={}).is_success
    until = time.monotonic()+30
    while time.monotonic() < until:
        run = client.get(path).json()
        if run['status'] not in ('queued', 'running'): break
        time.sleep(.1)
    assert run['status'] == 'waiting', (run['stop_reason'], len(bodies))
    assert 'request_user_input' in [tool['name'] for tool in bodies[0]['tools']]
    assert run['question']['questions'] == [question]
    answer = {'question_id':run['question']['id'], 'answers':{'range':['2026年第三季度']}}
    assert client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/answer', json=answer).is_success
    until = time.monotonic()+30
    while len(bodies) < 2 and time.monotonic() < until: time.sleep(.1)
    assert '2026年第三季度' in next(item['output'] for item in bodies[1]['input'] if item.get('type') == 'function_call_output')
    if execution == 'goal':
        assert client.get(path).json()['goal']['objective'] == '示例部门的环比\n\n已确认的信息：\n比较哪段时间？ 2026年第三季度（对比第二季度）'
        client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop', json={})
    assert ended(client, path)['status'] == ('stopped' if execution == 'goal' else 'completed')
