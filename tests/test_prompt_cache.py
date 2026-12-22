"""用真实 Harness 核对：同一会话前后两次请求的开头保持一致，模型端缓存才能命中。"""
import io
import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import Mock
from uuid import uuid4

import api.codex_runtime as runtime
from api import web_tools
from tests.test_ai_runtime import controlled, ended, endpoint
from tests.test_ai_workspace import submit, workspace
from tests.test_native_collaboration import native_agent_binary, native_app_server


NATIVE_VIEW = runtime.CodexRuntime._native_view


def _provider(monkeypatch, replies):
    """按顺序返回合成回复，并记下实际发给模型的请求。"""
    sent = []

    def connect(*args, **kwargs):
        connection = Mock(sock=None)

        def response():
            body = json.loads(connection.request.call_args.args[2])
            if body.get('stream') is False:
                stream = io.BytesIO(b'{}'); stream.status = 500
                return stream
            sent.append(body)
            n = len(sent)
            events = [{'type': 'response.created', 'response': {'id': f'r{n}', 'status': 'in_progress'}}]
            items = [{'id': f'i{n}-{k}', **item} for k, item in enumerate(replies[n - 1])]
            for k, item in enumerate(items):
                events += [{'type': 'response.output_item.added', 'output_index': k, 'item': item}]
                if item['type'] == 'reasoning':
                    events += [{'type': 'response.reasoning_text.delta', 'item_id': item['id'], 'output_index': k, 'content_index': 0, 'delta': item['content'][0]['text']}]
                if item['type'] == 'message':
                    events += [{'type': 'response.output_text.delta', 'item_id': item['id'], 'output_index': k, 'content_index': 0, 'delta': item['content'][0]['text']}]
                events += [{'type': 'response.output_item.done', 'output_index': k, 'item': item}]
            events += [{'type': 'response.completed', 'response': {'id': f'r{n}', 'status': 'completed', 'output': items,
                                                                   'usage': {'input_tokens': 40, 'output_tokens': 10, 'total_tokens': 50}}}]
            stream = io.BytesIO(''.join('data: ' + json.dumps(event) + '\n\n' for event in events).encode())
            stream.status = 200
            return stream
        connection.getresponse.side_effect = response
        return connection
    monkeypatch.setattr(runtime.http.client, 'HTTPSConnection', connect)
    return sent


def _think(text): return {'type': 'reasoning', 'summary': [], 'content': [{'type': 'reasoning_text', 'text': text}]}
def _say(text): return {'type': 'message', 'role': 'assistant', 'status': 'completed', 'content': [{'type': 'output_text', 'text': text}]}
def _search(n): return {'type': 'function_call', 'name': 'web_search', 'call_id': f'call{n}', 'arguments': '{"query":"合成主题"}'}


def test_follow_up_extends_the_previous_request(native_app_server, monkeypatch):
    _, client, _, config = native_app_server
    config['web_tools'] = True
    monkeypatch.setattr(web_tools, 'execute', lambda *args, **kwargs: (True, '{"合成":"资料"}'))
    sent = _provider(monkeypatch, [[_think('先查资料。'), _search(1)], [_think('资料够了。'), _say('第一次回答。')], [_think('直接回答。'), _say('第二次回答。')]])
    first = submit(client, mode='chat', content='解释一下合成主题')
    client.post(endpoint(first), json={}).raise_for_status()
    assert ended(client, endpoint(first))['status'] == 'completed'
    second = client.post(f"/api/conversations/{first['message']['conversation_id']}/submissions", json={
        'mode': 'chat', 'content': '再说短一点', 'submission_key': str(uuid4())}).json()
    client.post(endpoint(second), json={}).raise_for_status()
    assert ended(client, endpoint(second))['status'] == 'completed'
    thoughts = [[part['text'] for item in body['input'] if item.get('type') == 'reasoning' for part in item['content']] for body in sent]
    assert thoughts == [[], ['先查资料。'], ['先查资料。', '资料够了。']]
    assert len(sent) == 3
    for before, after in zip(sent, sent[1:]):
        assert (after['instructions'], after['tools']) == (before['instructions'], before['tools'])
        assert after['input'][:len(before['input'])] == before['input']


def _contexts(controller, actor, *names):
    return [controller._native_layout(actor, name) for name in names]


def test_new_conversations_share_one_path_and_earlier_ones_keep_theirs(controlled):
    _, client, users, _ = controlled
    controller = client.app.state.ai_runtime
    actor = users[0]['id']
    old = str(uuid4())
    owner = _contexts(controller, actor, str(uuid4()))[0][0]
    (owner/'contexts'/old/'cwd').mkdir(parents=True, mode=0o700)
    (_, legacy_home, legacy_cwd), first, second = _contexts(controller, actor, old, str(uuid4()), str(uuid4()))
    assert NATIVE_VIEW(owner, legacy_home, legacy_cwd) == (legacy_home, legacy_cwd)
    assert first[1:] != second[1:]
    assert NATIVE_VIEW(*first) == NATIVE_VIEW(*second) == (owner/'home', owner/'cwd')
    # 工作任务仍用各次运行自己的目录
    assert NATIVE_VIEW(owner, first[1], owner/'runs'/'one') == (owner/'home', owner/'runs'/'one')


def test_shared_path_keeps_conversations_and_accounts_apart(controlled, monkeypatch, native_agent_binary):
    settings, client, users, config = controlled
    monkeypatch.setattr(runtime.CodexRuntime, '_native_view', staticmethod(NATIVE_VIEW))
    controller = client.app.state.ai_runtime
    first, second = _contexts(controller, users[0]['id'], str(uuid4()), str(uuid4()))
    other = controller._native_layout(users[1]['id'], str(uuid4()))
    for n, (owner, home, cwd) in enumerate((first, second, other)):
        (home/'config.toml').write_text(f'home-{n}')
        (cwd/'note.txt').write_text(f'cwd-{n}')
        (home/'model-catalog.json').write_text('{}')
    key = settings.data_dir.parent/'synthetic-key'
    key.write_text('synthetic')
    script = """import sys
from pathlib import Path
home, cwd, other = map(Path, sys.argv[1:4])
(home/'sessions'/(sys.argv[4]+'.jsonl')).write_text(sys.argv[4])
print((home/'config.toml').read_text(), (Path.cwd()/'note.txt').read_text(), Path.cwd() == cwd, other.exists(),
      sorted(path.name for path in (home/'sessions').iterdir()))"""

    def inside(layout, name):
        owner, home, cwd = layout
        mounts = controller._native_mounts({**config, 'binary': native_agent_binary, 'native_owner': owner, 'catalog': home/'model-catalog.json', 'key_file': key}, home, cwd)
        view = NATIVE_VIEW(*layout)
        binds = [tuple(mounts[k + 1:k + 3]) for k, arg in enumerate(mounts) if arg == '--bind']
        assert binds[:5] == [(str(owner), str(owner)), (str(home), str(view[0])), (str(cwd), str(view[1])),
                             *((str(owner/'home'/part),) * 2 for part in ('sessions', 'archived_sessions'))]
        assert all(Path(source).is_relative_to(owner) for source, _ in binds)
        if sys.platform != 'linux':
            return None  # bwrap 只有 Linux 能运行；其他系统只核对挂载参数
        result = subprocess.run([*mounts, '/usr/bin/python3', '-c', script, *map(str, view), str(other[0] if owner != other[0] else first[0]), name], capture_output=True, text=True, timeout=20)
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()
    seen = [inside(first, 'a'), inside(second, 'b'), inside(other, 'c')]
    if sys.platform == 'linux':
        # 同一员工的会话记录放在一起，供原生记忆整理读取；配置和工作目录仍各用各的
        assert seen == ["home-0 cwd-0 True False ['a.jsonl']", "home-1 cwd-1 True False ['a.jsonl', 'b.jsonl']",
                        "home-2 cwd-2 True False ['c.jsonl']"]
        assert sorted(path.name for path in (first[0]/'home/sessions').iterdir()) == ['a.jsonl', 'b.jsonl']
