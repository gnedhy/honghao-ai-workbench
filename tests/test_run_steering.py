"""Bind supplemental input to the active native turn and its original owner."""
from uuid import uuid4

from api.postgres import transaction
from tests.test_ai_queue import wait_for
from tests.test_ai_runtime import controlled, endpoint, ended
from tests.test_ai_workspace import login, submit


def test_steer_native_receipt_and_sidebar_state(controlled):
    settings, client, users, _ = controlled
    receipt = submit(client, mode='chat', content='LONG')
    run = client.post(endpoint(receipt), json={}).json()
    base = f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}'
    wait_for(lambda: client.get(endpoint(receipt)).json()['output'])
    body = {'text':'请补充库存口径', 'request_id':str(uuid4())}
    login(client, 'bob')
    assert client.post(base+'/steer', json=body).status_code == 404
    assert client.get('/api/conversations/activity', params={'owner':users[0]['id']}).status_code == 403
    login(client, 'alice')
    assert client.post(base+'/steer', json={**body,'text':'  '}).status_code == 422
    assert client.post(base+'/steer', json={'text':'STUB_REJECT','request_id':str(uuid4())}).status_code == 409
    assert client.post(base+'/steer', json=body).json() == {'accepted':True}
    assert client.post(base+'/steer', json=body).json() == {'accepted':True}
    assert client.post(base+'/steer', json={**body,'text':'变更'}).status_code == 409
    assert client.get(endpoint(receipt)).json()['status'] == 'running'
    assert client.post(base+'/stop', json={}).is_success
    assert ended(client, endpoint(receipt))['status'] == 'stopped'
    assert client.post(base+'/steer', json={'text':'迟到的要求','request_id':str(uuid4())}).status_code == 409
    assert client.post(base+'/steer', json=body).is_success
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT content FROM conversation_messages WHERE role='user' AND run_id=%s",(run['id'],)).fetchall() == [(body['text'],)]
        assert db.execute("SELECT count(*) FROM ai_run_events WHERE run_id=%s AND payload->>'native_status'='active'",(run['id'],)).fetchone()[0] == 1


def test_sidebar_receives_only_its_owners_committed_transition(controlled):
    import asyncio
    from contextlib import aclosing
    from api.conversation_activity import activity_stream

    settings, client, users, _ = controlled
    receipt = submit(client, mode='chat', content='LONG')
    run = client.post(endpoint(receipt), json={}).json()
    wait_for(lambda: client.get(endpoint(receipt)).json()['output'])

    async def observe():
        async with aclosing(activity_stream(settings.database_url, users[0]['id'], lambda: None)) as events:
            assert await anext(events) == 'data: refresh\n\n'
            change = asyncio.create_task(anext(events))
            with transaction(settings.database_url, write=True) as db:
                db.execute("SELECT pg_notify('ai_activity',%s)",(users[1]['id'],))
            await asyncio.sleep(.1)
            assert not change.done()
            path = f'/api/conversations/{run["conversation_id"]}/executions/{run["id"]}/stop'
            assert (await asyncio.to_thread(client.post, path, json={})).is_success
            assert await asyncio.wait_for(change, timeout=6) == 'data: refresh\n\n'

    asyncio.run(observe())


def test_open_pages_share_one_listening_connection(controlled):
    import asyncio
    from api.conversation_activity import _LISTENERS, activity_stream

    settings, _, users, _ = controlled

    def listening():
        with transaction(settings.database_url) as db:
            return [row[0] for row in db.execute("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND query='LISTEN ai_activity'").fetchall()]

    def open_page(owner):
        return activity_stream(settings.database_url, owner, lambda: None)

    async def observe():
        pages = [open_page(users[index % 2]['id']) for index in range(12)]
        assert await asyncio.gather(*(anext(page) for page in pages)) == ['data: refresh\n\n'] * 12
        assert len(await asyncio.to_thread(listening)) == 1
        changes = [asyncio.create_task(anext(page)) for page in pages]
        await asyncio.sleep(0)
        with transaction(settings.database_url, write=True) as db:
            db.execute("SELECT pg_notify('ai_activity',%s)", (users[0]['id'],))
        assert await asyncio.wait_for(asyncio.gather(*changes[::2]), 6) == ['data: refresh\n\n'] * 6
        assert not any(change.done() for change in changes[1::2])

        # 数据库断开这条连接：所有页面都收尾，重新打开就恢复。
        pid, = await asyncio.to_thread(listening)
        with transaction(settings.database_url) as db:
            db.execute('SELECT pg_terminate_backend(%s)', (pid,))
        ended_pages = await asyncio.wait_for(asyncio.gather(*changes[1::2], return_exceptions=True), 6)
        assert all(isinstance(error, StopAsyncIteration) for error in ended_pages)
        for page in pages:
            await page.aclose()
        again = open_page(users[0]['id'])
        assert await asyncio.wait_for(anext(again), 6) == 'data: refresh\n\n'
        await again.aclose()
        await asyncio.sleep(.3)
        assert not _LISTENERS and not await asyncio.to_thread(listening)

    asyncio.run(observe())


def test_thinking_progress_does_not_refresh_the_sidebar(controlled):
    import psycopg
    from api.codex_runtime import _event

    settings, client, users, _ = controlled
    receipt = submit(client, mode='chat', content='LONG')
    run = client.post(endpoint(receipt), json={}).json()
    wait_for(lambda: client.get(endpoint(receipt)).json()['output'])
    state = {'status':'running', 'phase':'generating', 'reason':None}
    with psycopg.connect(settings.database_url, autocommit=True) as listener:
        listener.execute('LISTEN ai_activity')
        with transaction(settings.database_url, write=True) as db:
            _event(db, run['id'], 'state', {**state, 'thinking_started':True, 'thinking_delta':'合成思考'})
            _event(db, run['id'], 'state', {**state, 'model_stream_started':True})
        assert not list(listener.notifies(timeout=.3))
        with transaction(settings.database_url, write=True) as db:
            _event(db, run['id'], 'state', {'status':'running', 'question':None})
        assert len(list(listener.notifies(timeout=3, stop_after=1))) == 1


def test_shutdown_ends_running_reply_as_restart(controlled):
    _, client, _, _ = controlled
    receipt = submit(client, mode='chat', content='LONG')
    client.post(endpoint(receipt), json={})
    wait_for(lambda: client.get(endpoint(receipt)).json()['output'])
    client.app.state.ai_runtime.close()
    run = client.get(endpoint(receipt)).json()
    assert (run['status'], run['stop_reason']) == ('stopped', 'controller_restart') and run['output']
