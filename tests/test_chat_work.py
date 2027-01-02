"""聊天里交给 AI 的事：一段聊天能有几件，互不影响；边做边聊；结果带回聊天；别人看不到。"""
from uuid import uuid4

from api import chat_work
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401
from tests.test_ai_workspace import login, submit


def hand(client, chat, content='synthetic work', **extra):
    body = {'title': content[:20], 'content': content, 'submission_key': str(uuid4()), **extra}
    return client.post(f'/api/conversations/{chat}/work' if chat else '/api/conversation-work', json=body), body


def run_of(piece):
    return f"/api/conversations/{piece['conversation_id']}/messages/{piece['message_id']}/execution"


def works(client, chat):
    return client.get(f'/api/conversations/{chat}/work').json()


def talked(client, content='hello'):
    first = submit(client, mode='chat', content=content)
    client.post(endpoint(first), json={}); ended(client, endpoint(first))
    return first['conversation']['id']


def test_two_pieces_stay_separate_and_chat_goes_on(controlled):
    _, client, users, _ = controlled
    chat = talked(client)
    response, body = hand(client, chat, 'LONG first piece')
    assert response.status_code == 201, response.json()
    first = response.json()['work']
    assert first['task']['status'] == 'created' and first['task']['origin_conversation_id'] == chat
    again = client.post(f'/api/conversations/{chat}/work', json=body)
    assert again.status_code == 201 and again.json()['work']['conversation_id'] == first['conversation_id'] and len(works(client, chat)) == 1
    assert client.post('/api/conversation-work', json={**body, 'content': 'changed'}).status_code == 409
    client.post(run_of(first), json={})
    # 第一件还在做：照样能接着聊，也能再交一件，各自验收
    follow = client.post(f'/api/conversations/{chat}/submissions', json={'mode': 'chat', 'content': 'still talking', 'submission_key': str(uuid4())}).json()
    client.post(endpoint(follow), json={}); assert ended(client, endpoint(follow))['status'] == 'completed'
    second = hand(client, chat, 'second piece')[0].json()['work']
    client.post(run_of(second), json={}); ended(client, run_of(second))
    rows = {row['conversation_id']: row for row in works(client, chat)}
    assert rows[first['conversation_id']]['task']['status'] == 'running' and rows[second['conversation_id']]['task']['status'] == 'review'
    done = rows[second['conversation_id']]; assert done['answer'] and done['run']['id'] == done['task']['latest_run']
    assert client.post(f"/api/tasks/{done['task']['id']}/acceptance", json={'revision': done['task']['revision'], 'run_id': done['run']['id']}).status_code == 200
    client.post(f"/api/conversations/{first['conversation_id']}/executions/{rows[first['conversation_id']]['run']['id']}/stop", json={})
    ended(client, run_of(first))
    assert [row['task']['status'] for row in works(client, chat)] == ['stopped', 'completed']
    listed = {row['id']: row for row in client.get('/api/conversations').json()}
    assert listed[chat]['mode'] == 'chat' and listed[chat]['origin_conversation_id'] is None
    assert listed[first['conversation_id']]['origin_conversation_id'] == chat
    assert {row['origin_conversation_id'] for row in client.get('/api/tasks').json()} == {chat}
    # 后台那段不能再往里交事；别人什么都看不到
    assert hand(client, first['conversation_id'])[0].status_code == 409
    login(client, 'bob')
    assert client.get(f'/api/conversations/{chat}/work').status_code == 404 and hand(client, chat)[0].status_code == 404


def test_context_goes_along_and_result_comes_back_once(controlled):
    settings, client, users, _ = controlled
    chat = talked(client, 'the agreed outline')
    piece = hand(client, chat, 'write it up')[0].json()['work']
    with transaction(settings.database_url) as db:
        assert 'the agreed outline' in db.execute('SELECT markdown FROM ai_reply_work_contexts WHERE conversation_id=%s', (piece['conversation_id'],)).fetchone()[0]
    bare = hand(client, chat, 'without the talk', with_context=False)[0].json()['work']
    with transaction(settings.database_url) as db:
        assert not db.execute('SELECT 1 FROM ai_reply_work_contexts WHERE conversation_id=%s', (bare['conversation_id'],)).fetchone()
    client.post(run_of(piece), json={}); ended(client, run_of(piece))
    answer = next(row for row in works(client, chat) if row['conversation_id'] == piece['conversation_id'])['answer']
    run = {'id': str(uuid4()), 'owner_id': users[0]['id'], 'conversation_id': chat}
    text, internal = chat_work.note(settings.database_url, run, True, True)
    assert answer in text and '等用户验收' in text and '还没开始' in text and not internal
    follow = client.post(f'/api/conversations/{chat}/submissions', json={'mode': 'chat', 'content': 'how is it', 'submission_key': str(uuid4())}).json()
    client.post(endpoint(follow), json={}); assert ended(client, endpoint(follow))['status'] == 'completed'
    # 说过的结果不重复；原生会话没接上时重新带一遍
    assert answer not in chat_work.note(settings.database_url, run, True, True)[0]
    assert answer in chat_work.note(settings.database_url, run, True, False)[0]


def test_starting_from_home_opens_a_chat_and_deleting_it_keeps_the_work(controlled):
    _, client, _, _ = controlled
    created = hand(client, None, 'from home')[0].json()
    chat, piece = created['conversation'], created['work']
    assert chat['id'] != piece['conversation_id'] and works(client, chat['id'])[0]['conversation_id'] == piece['conversation_id']
    archived = client.patch(f"/api/conversations/{chat['id']}", json={'revision': chat['revision'], 'archived': True}).json()
    assert hand(client, chat['id'])[0].status_code == 409
    assert [row['id'] for row in client.get('/api/tasks').json()] == [piece['task']['id']]
    assert client.request('DELETE', f"/api/conversations/{chat['id']}", json={'revision': archived['revision']}).status_code == 204
    kept = client.get('/api/tasks').json()
    assert [row['id'] for row in kept] == [piece['task']['id']] and kept[0]['origin_conversation_id'] is None


def test_work_needs_the_task_permission(controlled):
    settings, client, _, _ = controlled
    chat = talked(client)
    settings.module_modes['tasks'] = 'off'
    assert hand(client, chat)[0].status_code == 404 and client.get(f'/api/conversations/{chat}/work').status_code == 404


def test_a_sentence_is_sorted_and_failures_fall_back_to_asking(controlled, monkeypatch):
    from api.airesults_review import ModelClient, ReviewFailed
    _, client, _, _ = controlled
    said = {}
    def answer(self, actor, instructions, content, name, schema, **limits):
        said.update(text=content[0]['text'], prompt=instructions, **limits)
        if isinstance(said['reply'], Exception): raise said['reply']
        return said['reply']
    monkeypatch.setattr(ModelClient, 'ask', answer)
    send = lambda text: client.post('/api/conversation-work/sort', json={'text': text})
    said['reply'] = {'kind': 'work', 'title': ' 新人培训方案 ', 'questions': [{'question': '给谁看？', 'options': ['新同事', '主管'], 'suggest': 9}, {'question': '坏的', 'options': ['一个']}, 'x']}
    assert send('写一份新人培训方案').json() == {'kind': 'work', 'title': '新人培训方案', 'project': '', 'questions': [{'question': '给谁看？', 'options': ['新同事', '主管'], 'suggest': 0}], 'items': []}
    assert said['text'] == '写一份新人培训方案' and said['effort'] == 'low' and 'arrange' not in said['prompt']  # 没有团队工作权限的不认安排
    for reply in ({'kind': 'ask', 'title': 'x', 'questions': []}, {}, ReviewFailed('忙')):
        said['reply'] = reply
        assert send('这份方案怎么写').json() == {'kind': 'ask', 'title': '', 'project': '', 'questions': [], 'items': []}
    assert send(' ').status_code == 422


def test_an_earlier_reply_can_be_the_starting_point(controlled):
    settings, client, _, _ = controlled
    chat = talked(client, 'first topic')
    early = [row for row in client.get(f'/api/conversations/{chat}/messages').json() if row['role'] == 'assistant'][0]['id']
    follow = client.post(f'/api/conversations/{chat}/submissions', json={'mode': 'chat', 'content': 'second topic', 'submission_key': str(uuid4())}).json()
    client.post(endpoint(follow), json={}); ended(client, endpoint(follow))
    piece = hand(client, chat, 'write it', answer_id=early)[0].json()['work']
    with transaction(settings.database_url) as db:
        text = db.execute('SELECT markdown FROM ai_reply_work_contexts WHERE conversation_id=%s', (piece['conversation_id'],)).fetchone()[0]
    assert 'first topic' in text and 'second topic' not in text


def test_stray_tool_closings_are_removed_from_answers():
    from api.codex_runtime import without_memory_citation as clean
    answer = '```visual\nask = Form()\n```'
    assert clean(answer + '\n</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>') == answer
    assert clean(answer + '\n</｜｜DSML｜｜ par') == answer and clean('a < b </div>') == 'a < b </div>'


def test_card_signals_follow_the_memory_switch_and_are_cleared_with_it(controlled):
    settings, client, _, _ = controlled
    body = {'card': 'work', 'outcome': 'start', 'title': '会议纪要', 'changes': [{'what': '包含什么', 'was': '完整摘要', 'now': '要点和待办'}]}
    url = '/api/conversation-work/signals'

    def kept():
        with transaction(settings.database_url) as db:
            return db.execute('SELECT outcome,title,changes FROM card_signals ORDER BY _order').fetchall()
    assert client.post(url, json=body).status_code == 204
    assert kept() == [('start', '会议纪要', body['changes'])]
    assert client.post(url, json={**body, 'text': '原话'}).status_code == 422
    now = client.get('/api/personalization').json()
    assert client.patch('/api/personalization', json={'revision': now['revision'], 'memory_enabled': False}).status_code == 200
    assert client.post(url, json=body).status_code == 204 and len(kept()) == 1
    login(client, 'bob'); client.post(url, json=body); assert len(kept()) == 2
    assert client.get('/api/personalization').json()['card_signal_count'] == 1
    assert client.delete('/api/personalization/memories').status_code in (200, 204) and len(kept()) == 1
