"""用户明确要求记住的习惯：写入、带进下次会话、撤销和清除。"""
import json
import os
import time

import pytest

from api import codex_runtime as runtime
from tests.test_ai_runtime import controlled, endpoint, ended
from tests.test_ai_workspace import login, submit

HABIT = '同比默认用今年至今对比去年同期'


def say(client, content, **options):
    value = submit(client, content=content, **options)
    assert client.post(endpoint(value), json={}).status_code == 200
    return value, ended(client, endpoint(value))


def remember(client, **arguments):
    return say(client, 'H07_REMEMBER ' + json.dumps(arguments, ensure_ascii=False), mode='chat')


def reply(client, run):
    rows = client.get(f'/api/conversations/{run["conversation_id"]}/messages').json()
    return next(row for row in rows if row['role'] == 'assistant')


def test_note_is_saved_carried_and_undone(controlled):
    settings, client, users, _ = controlled
    _, run = remember(client, note=HABIT)
    assert run['status'] == 'completed', run['stop_reason']
    [memory] = run['memories']
    assert memory['text'] == HABIT
    assert reply(client, run)['memories'] == [{**memory, 'active': True}]
    store = runtime.CodexRuntime(settings).personalization
    actor = users[0]['id']
    assert (store._notes_directory(actor) / (memory['id'] + '.md')).read_text(encoding='utf-8') == HABIT + '\n'
    assert HABIT in runtime.memory_note_instructions(store.note_lines(actor))
    assert client.get('/api/personalization').json()['memory_count'] == 1
    path = '/api/personalization/memories/' + memory['id']
    login(client, 'bob')
    assert client.get('/api/personalization/memories').json()['items'] == []
    assert client.delete(path).status_code == 404
    login(client, 'alice')
    assert client.delete(path).status_code == 204
    assert client.delete(path).status_code == 404
    assert reply(client, run)['memories'][0]['active'] is False
    assert store.note_lines(actor) == []


def test_new_wording_replaces_the_old_note_and_forgetting_needs_a_real_one(controlled):
    _, client, _, _ = controlled
    old = remember(client, note=HABIT)[1]['memories'][0]['id']
    new = remember(client, note='同比默认用上月对比去年同月', replaces=[old])[1]['memories'][0]
    assert [row['id'] for row in client.get('/api/personalization/memories').json()['items']] == [new['id']]
    assert remember(client, replaces=['../../x'])[1]['memories'] is None
    assert remember(client, note='  ')[1]['memories'] is None
    assert remember(client, replaces=[new['id']])[1]['memories'] == [{**new, 'removed': True}]
    assert client.get('/api/personalization/memories').json()['items'] == []


def test_consolidated_note_leaves_a_withdrawal_until_the_next_summary(controlled):
    settings, client, users, _ = controlled
    note = remember(client, note=HABIT)[1]['memories'][0]['id']
    store, actor = runtime.CodexRuntime(settings).personalization, users[0]['id']
    summary = runtime.native_memory_directory(store.native_directory(actor)) / 'memory_summary.md'
    summary.write_text('# 记忆\n' + HABIT, encoding='utf-8')
    os.utime(summary, (time.time() + 1,) * 2)
    assert HABIT in runtime.memory_note_instructions(store.note_lines(actor))
    assert store.remove_note(actor, note) == HABIT
    os.utime(summary, (time.time() - 60,) * 2)
    text = runtime.memory_note_instructions(store.note_lines(actor))
    assert '已撤销' in text and HABIT in text and '要求记住' not in text
    os.utime(summary, (time.time() + 60,) * 2)
    assert store.note_lines(actor) == []


def test_closed_memory_writes_nothing(controlled):
    settings, client, users, _ = controlled
    store, actor = runtime.CodexRuntime(settings).personalization, users[0]['id']
    epoch = store.snapshot(actor_id=actor, mode='chat')['memory_epoch']
    row = client.get('/api/personalization').json()
    client.patch('/api/personalization', json={'revision': row['revision'], 'memory_enabled': False})
    assert store.add_note(actor, HABIT, epoch) is None
    assert store.notes(actor) == []
    _, run = remember(client, note=HABIT)
    assert run['status'] != 'completed' and run['memories'] is None  # 记忆关闭时没有这个工具


@pytest.mark.parametrize('ticked', [True, False])
def test_form_choice_only_asks_to_remember_when_ticked(controlled, monkeypatch, ticked):
    _, client, _, _ = controlled
    sent, connect = [], runtime._Rpc
    def recorded(*args, **kwargs):
        rpc = connect(*args, **kwargs); send = rpc.send
        rpc.send = lambda value: (sent.append(value), send(value))[1]
        return rpc
    monkeypatch.setattr(runtime, '_Rpc', recorded)
    value = submit(client, content='H06_ASK')
    path = endpoint(value)
    client.post(path, json={})
    until = time.monotonic() + 10
    while time.monotonic() < until and not client.get(path).json().get('question'): time.sleep(.03)
    run = client.get(path).json()
    assert run['question']['can_remember'] is True
    answer = {'question_id': run['question']['id'], 'answers': {'format': ['表格'], 'detail': []}, 'remember': ticked}
    assert client.post(f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/answer', json=answer).is_success
    done = ended(client, path)
    answers = next(row['result']['answers'] for row in sent if row.get('id') == 998)
    assert answers['format']['answers'][0] == '表格' and len(answers['format']['answers']) == 1 + ticked
    assert answers['detail']['answers'] == [runtime.SKIPPED_ANSWER]
    if ticked: assert '1 项' in answers['format']['answers'][1]
    shown = next(row for row in done['progress'] if row['text'] == '已补充信息')['answers']
    assert (shown[-1]['label'] == '记忆') is ticked


def test_lookup_is_shown_only_for_a_real_read(controlled):
    _, client, _, _ = controlled
    _, run = say(client, 'H07_LOOKUP')
    assert [row['text'] for row in run['progress'] if (row.get('id') or '').startswith('memory-')] == ['正在查阅记忆', '已查阅记忆']
    assert not any((row.get('id') or '').startswith('memory-') for row in say(client, 'plain')[1]['progress'])


def test_plan_mode_and_child_tools_cannot_remember():
    assert 'remember' in runtime._mode_tools({'remember': True})
    assert 'remember' not in runtime._mode_tools({'file_work': True, 'execution_mode': 'plan', 'remember': False})
