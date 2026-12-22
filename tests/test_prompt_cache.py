"""用真实 Harness 核对：同一会话前后两次请求的开头保持一致，模型端缓存才能命中。"""
import io
import json
from unittest.mock import Mock
from uuid import uuid4

import api.codex_runtime as runtime
from api import web_tools
from tests.test_ai_runtime import controlled, ended, endpoint
from tests.test_ai_workspace import submit, workspace
from tests.test_native_collaboration import native_agent_binary, native_app_server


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
