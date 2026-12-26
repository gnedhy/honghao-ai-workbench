"""AI 翻看用户以前的对话：只看得到本人的、没归档的、权限仍有效的。"""
import json
from uuid import uuid4

from psycopg.types.json import Jsonb

from api import past_chats
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended
from tests.test_ai_workspace import login, submit


def chat(client, content, run=False):
    value = submit(client, content=content, mode='chat')
    if run:
        assert client.post(endpoint(value), json={}).status_code == 200
        return value['conversation']['id'], ended(client, endpoint(value))
    return value['conversation']['id'], None


def test_search_reads_only_own_visible_chats(controlled):
    settings, client, users, _ = controlled
    login(client, 'bob'); foreign, _ = chat(client, '华东区回款的秘密口径')
    login(client, 'alice')
    old, _ = chat(client, '华东区回款按账期分组，完成率 100%')
    hidden, _ = chat(client, '归档里的回款')
    with transaction(settings.database_url, write=True) as db:
        db.execute('UPDATE conversations SET archived=true WHERE id=%s', (hidden,))
    current, run = chat(client, 'H07_PAST ' + json.dumps({'words': ['回款', '账期']}, ensure_ascii=False), run=True)
    assert run['status'] == 'completed', run['stop_reason']
    assert [row['id'] for row in run['chats']] == [old]
    reply = next(row for row in client.get(f'/api/conversations/{current}/messages').json() if row['role'] == 'assistant')
    assert reply['chats'] == run['chats']

    fake = {'id': run['id'], 'owner_id': users[0]['id'], 'conversation_id': current}
    look = lambda **arguments: past_chats.execute(settings.database_url, fake, arguments)
    ok, text, _, internal = look(words=['账期'])
    assert ok and '账期分组' in text and old in text and not internal
    assert '账期分组' in look(chat_id=old)[1]
    assert look(chat_id=foreign)[:1] + look(chat_id=hidden)[:1] + look(chat_id=current)[:1] == (False, False, False)
    assert look(words=['秘密口径'])[2] == [] and look(words=['100_'])[2] == []
    assert [row['id'] for row in look(words=['100%'])[2]] == [old]
    assert look(words=['  '])[0] is False


def test_switch_off_removes_the_tool(controlled):
    settings, client, users, _ = controlled
    row = client.get('/api/personalization').json()
    assert row['memory_use'] and row['history_search']
    row = client.patch('/api/personalization', json={'revision': row['revision'], 'history_search': False}).json()
    assert row['memory_enabled'] and row['memory_use'] and not row['history_search']
    _, run = chat(client, 'H07_PAST {"words":["回款"]}', run=True)
    assert run['status'] != 'completed' and run['chats'] is None
    fake = {'id': run['id'], 'owner_id': users[0]['id'], 'conversation_id': run['conversation_id']}
    assert past_chats.execute(settings.database_url, fake, {'words': ['回款']})[0] is False


def test_used_business_chat_carries_its_permission(controlled):
    settings, client, users, _ = controlled
    actor = users[0]['id']
    old, source = chat(client, '工作台获奖案例口径', run=True)
    current, run = chat(client, '接着上次的说', run=True)
    fake = {'id': run['id'], 'owner_id': actor, 'conversation_id': current}
    query = str(uuid4())
    with transaction(settings.database_url, write=True) as db:
        db.execute("INSERT INTO ai_business_queries(id,owner_id,run_id,scope,access,parameters,data_version) VALUES(%s,%s,%s,'airesults',%s,'{}','v1')",
                   (query, actor, source['id'], Jsonb({'admin': False, 'departments': []})))
        db.execute('INSERT INTO ai_business_sources(run_id,query_id) VALUES(%s,%s)', (source['id'], query))
    # 没有工作台权限：搜不到，也不带来源
    assert past_chats.execute(settings.database_url, fake, {'words': ['获奖案例']})[2] == []
    with transaction(settings.database_url, write=True) as db:
        db.execute("INSERT INTO identity_user_scopes(user_id,scope_id,access_level) VALUES(%s,'airesults',2) ON CONFLICT DO NOTHING", (actor,))
    ok, _, chats, internal = past_chats.execute(settings.database_url, fake, {'words': ['获奖案例']})
    assert ok and internal and [row['id'] for row in chats] == [old]
    assert client.get(f'/api/conversations/{current}/messages').status_code == 200
    with transaction(settings.database_url, write=True) as db:
        assert db.execute('SELECT 1 FROM ai_business_sources WHERE run_id=%s AND query_id=%s', (run['id'], query)).fetchone()
        db.execute("DELETE FROM identity_user_scopes WHERE user_id=%s AND scope_id='airesults'", (actor,))
    assert client.get(f'/api/conversations/{current}/messages').status_code in (403, 404)


def test_using_memory_is_separate_from_saving_it(controlled):
    settings, client, users, _ = controlled
    from api.codex_runtime import CodexRuntime
    store, actor = CodexRuntime(settings).personalization, users[0]['id']
    before = store.snapshot(actor_id=actor, mode='chat')
    assert store.add_note(actor, '先给结论', before['memory_epoch'])
    row = store.get(actor); store.update(actor, row['revision'], {'memory_use': False})
    after = store.snapshot(actor_id=actor, mode='chat')
    # 停用时不清空、不换代次，仍然可以继续记
    assert after['memory_epoch'] == before['memory_epoch'] and after['memory_refs'] == [] and after['memory_enabled']
    assert store.add_note(actor, '用表格', after['memory_epoch']) and len(store.notes(actor)) == 2
