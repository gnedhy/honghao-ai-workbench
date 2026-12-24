"""business_query: AI成果共享 reads and MCP services share one budget, audit and revocation path."""
import json
import time
from uuid import uuid4

import pytest
from pydantic import ValidationError

from api import business_sources, business_tools
from api.codex_runtime import CodexRuntime, _event, _mode_tools
from api.database import WorkspaceAccessError, _one
from api.identity import IdentityStore
from api.postgres import transaction
from api.workspace_files import WorkspaceFiles
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client
from tests.test_ai_workspace import submit
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401  (pytest fixtures)
from tests.test_tasks import chat_and_task_settings

READER = {'tasks': 2, 'library': 2, 'airesults': 2}


@pytest.fixture
def business(tmp_path):
    settings = chat_and_task_settings(tmp_path / 'data')
    settings.module_modes.update(workbench='active')
    settings.workbench_modes.update(airesults='active')
    with authenticated_client(settings) as client:
        actor = client.get('/api/me').json()['id']
        user = IdentityStore(settings.database_url).create_user(
            username='business-reader', display_name='合成业务查询员工', department=None,
            password=TEST_ADMIN_PASSWORD, ai_enabled=True, scope_levels=READER)
        yield settings, client, actor, user


def login(client, username='business-reader'):
    client.post('/api/login', json={'username': username, 'password': TEST_ADMIN_PASSWORD}).raise_for_status()


def make_run(settings, client, actor, *, mode='work'):
    value = submit(client, mode=mode)
    # Exercise the production tool against a real accepted run, without starting a model.
    with transaction(settings.database_url, write=True) as db:
        ident = str(uuid4()); message = value['message']; context = str(uuid4())
        db.execute('INSERT INTO ai_contexts(id,owner_id,conversation_id,task_id,fingerprint) VALUES(%s,%s,%s,%s,%s)',
                   (context, actor, message['conversation_id'], message['task_id'], 'synthetic-business'))
        return _one(db, """INSERT INTO task_runs(id,task_id,owner_id,input_message_id,conversation_id,context_id,status,phase,started_at,runtime_version)
            VALUES(%s,%s,%s,%s,%s,%s,'running','generating',now(), 'synthetic') RETURNING *""",
            (ident, message['task_id'], actor, message['id'], message['conversation_id'], context))


@pytest.mark.parametrize('arguments', [
    {'scope': 'research', 'resource': 'list'},
    {'scope': 'procurement', 'resource': 'list'},
    {'scope': 'airesults', 'resource': 'case'},
    {'scope': 'airesults', 'resource': 'cases', 'page_size': 5},
    {'scope': 'airesults', 'resource': 'overview', 'search': 'x'},
])
def test_business_query_rejects_retired_scopes_and_wrong_parameters_before_spending(arguments):
    ok, message = business_tools.execute(None, None, None, 'business_query', arguments, time.monotonic() + 10)
    assert not ok and '参数无效' in message



@pytest.mark.parametrize('extra', [{'actor': 'other'}, {'department_id': 'other'}, {'sql': 'DELETE FROM airesults_cases'},
    {'resource': 'write'}, {'page_size': 21}, {'page': True}, {'scope': 'management'}])
def test_business_query_rejects_identity_write_or_budget_overrides(extra):
    with pytest.raises(ValidationError):
        business_tools.airesults_reads.Query.model_validate({'scope': 'airesults', 'resource': 'cases', **extra})


def test_definitions_offer_only_available_sources():
    assert business_tools.definitions(False, []) == []
    assert business_tools.definitions(False, ['airesults'])[0]['inputSchema']['properties']['scope']['enum'] == ['airesults']
    assert _mode_tools({'business_tools': True}) == ('business_query',)
    assert _mode_tools({}) == ()
    assert 'business_query' in _mode_tools({'business_tools': True, 'file_work': True})


def test_business_budget_audit_revocation_and_inherited_report(business):
    settings, client, _, user = business; identity = IdentityStore(settings.database_url)
    login(client)
    run = make_run(settings, client, user['id']); controller = CodexRuntime(settings)
    config = {'model': 'deepseek-flash', 'requests': 1}
    ok, result = business_tools.execute(controller, run, config, 'business_query', {'scope': 'airesults', 'resource': 'overview'}, time.monotonic() + 30)
    assert ok, result
    with transaction(settings.database_url, write=True) as db:
        assert db.execute('SELECT model_requests FROM task_runs WHERE id=%s', (run['id'],)).fetchone()[0] == 0
        assert db.execute("SELECT purpose,status,cost_cny FROM ai_request_usage WHERE run_id=%s", (run['id'],)).fetchone() == ('business_query', 'completed', 0)
        assert business_sources.has_sources(db, run['id'])
        db.execute("UPDATE task_runs SET status='completed',phase='ended',ended_at=now() WHERE id=%s", (run['id'],))
        db.execute("INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,task_id,run_id) VALUES(%s,%s,%s,'assistant','work','BUSINESS-SECRET',now(),%s,%s)",
                   (str(uuid4()), run['conversation_id'], user['id'], run['task_id'], run['id']))
    assert any('BUSINESS-SECRET' in m['content'] for m in client.get('/api/conversations/' + run['conversation_id'] + '/messages').json())
    identity.update_user(user['id'], scope_levels={'tasks': 2, 'library': 2})
    login(client)
    assert client.get('/api/conversations/' + run['conversation_id'] + '/messages').status_code == 403
    assert not client.get('/api/conversations').json()
    with transaction(settings.database_url) as db:
        with pytest.raises(WorkspaceAccessError):
            business_sources.require_run(db, user['id'], run['id'])
    identity.update_user(user['id'], scope_levels=READER)
    login(client)
    assert client.get('/api/conversations/' + run['conversation_id'] + '/messages').status_code == 200


def test_asking_for_too_many_cases_returns_a_full_page():
    query = business_tools.airesults_reads.Query
    assert query(scope='airesults', resource='cases', limit=200).limit == 20
    with pytest.raises(ValueError):
        query(scope='airesults', resource='cases', limit=0)


def test_business_tool_supports_chat_and_modules_still_control_access(business):
    settings, _, actor, _ = business
    assert _mode_tools({'business_tools': True}) == ('business_query',)
    settings.workbench_modes['airesults'] = 'off'
    with pytest.raises(WorkspaceAccessError):
        business_tools.read(settings, actor, business_tools.airesults_reads.Query(scope='airesults', resource='overview'))
    with transaction(settings.database_url) as db:
        assert 'airesults' not in business_tools.available_scopes(settings, db, actor)


def test_query_rechecks_revocation_before_return_and_reserves_final_request(business, monkeypatch):
    settings, client, _, user = business; identity = IdentityStore(settings.database_url)
    login(client)
    run = make_run(settings, client, user['id']); controller = CodexRuntime(settings); query = {'scope': 'airesults', 'resource': 'overview'}
    assert not business_tools.execute(controller, run, {'model': 'deepseek-flash', 'requests': 8}, 'business_query', query, time.monotonic() - 1)[0]
    original = business_tools.read

    def revoke(*args):
        value = original(*args)
        identity.update_user(user['id'], scope_levels={'tasks': 2, 'library': 2})
        return value
    monkeypatch.setattr(business_tools, 'read', revoke)
    ok, value = business_tools.execute(controller, run, {'model': 'deepseek-flash', 'requests': 8}, 'business_query', query, time.monotonic() + 30)
    assert not ok and 'untrusted_business_data' not in value
    with transaction(settings.database_url) as db:
        assert not business_sources.has_sources(db, run['id'])
        assert db.execute('SELECT model_requests FROM task_runs WHERE id=%s', (run['id'],)).fetchone()[0] == 0
        assert db.execute('SELECT status,cost_cny FROM ai_request_usage WHERE run_id=%s', (run['id'],)).fetchone() == ('void', 0)


def test_native_business_tool_and_derived_artifacts_keep_revocation(controlled, tmp_path, monkeypatch):
    settings, client, users, config = controlled; actor = users[0]['id']; identity = IdentityStore(settings.database_url)
    identity.update_user(actor, scope_levels={'tasks': 2, 'library': 2, 'airesults': 2})
    client.post('/api/login', json={'username': 'alice', 'password': TEST_ADMIN_PASSWORD}).raise_for_status()
    settings.module_modes['workbench'] = 'active'; settings.workbench_modes['airesults'] = 'active'; config['business_tools'] = True

    def no_business_memory(*args):
        raise AssertionError('Business results entered personal memory generation')
    monkeypatch.setattr(CodexRuntime, '_native_background', no_business_memory)
    first = submit(client, content='H08_BUSINESS')
    client.post(endpoint(first), json={}).raise_for_status(); run = ended(client, endpoint(first)); assert run['status'] == 'completed', run
    assert any(p['text'] == '已查询业务数据' for p in run['progress'])
    files = WorkspaceFiles(settings.database_url, settings.data_dir)
    directory = tmp_path / 'report'; (directory / 'outputs').mkdir(parents=True); (directory / 'outputs/result.txt').write_text('business-derived synthetic report')
    with transaction(settings.database_url, write=True) as db:
        db.execute("UPDATE task_runs SET status='running',phase='generating',ended_at=NULL WHERE id=%s", (run['id'],))
    artifact = files.publish({**run, 'owner_id': actor}, directory)[0]
    with transaction(settings.database_url, write=True) as db:
        db.execute("UPDATE task_runs SET status='completed',phase='ended',ended_at=now() WHERE id=%s", (run['id'],))
    other = submit(client, content='Read selected business report', file_ids=[artifact['id']])
    client.post(endpoint(other), json={}).raise_for_status(); derived = ended(client, endpoint(other)); assert derived['status'] == 'completed'
    with transaction(settings.database_url) as db:
        assert business_sources.has_sources(db, derived['id'])
        before = db.execute('SELECT count(*) FROM workspace_files').fetchone()[0]
    # Removing the origin must not turn its retained, referenced report into an unscoped file.
    row = next(r for r in client.get('/api/conversations').json() if r['id'] == first['message']['conversation_id'])
    path = '/api/conversations/' + row['id']
    row = client.patch(path, json={'archived': True, 'revision': row['revision']}).json()
    assert client.request('DELETE', path, json={'revision': row['revision']}).status_code == 204
    unrelated = submit(client, mode='chat', content='ordinary private chat')
    identity.update_user(actor, scope_levels={'tasks': 2, 'library': 2})
    client.post('/api/login', json={'username': 'alice', 'password': TEST_ADMIN_PASSWORD}).raise_for_status()
    assert client.get('/api/ai-files/' + artifact['id'] + '/download').status_code == 403
    assert not client.get('/api/ai-files').json()
    assert client.get('/api/conversations/' + other['message']['conversation_id'] + '/messages').status_code == 403
    assert client.post(endpoint(other), json={}).status_code == 403
    assert client.get('/api/conversations/' + unrelated['message']['conversation_id'] + '/messages').status_code == 200
    with transaction(settings.database_url) as db:
        assert db.execute('SELECT count(*) FROM workspace_files').fetchone()[0] == before


def test_native_chat_reads_business_without_creating_task_and_rechecks_revocation(controlled, monkeypatch):
    settings, client, users, config = controlled; actor = users[0]['id']; identity = IdentityStore(settings.database_url)
    identity.update_user(actor, scope_levels={'tasks': 2, 'library': 2, 'airesults': 2})
    client.post('/api/login', json={'username': 'alice', 'password': TEST_ADMIN_PASSWORD}).raise_for_status()
    settings.module_modes['workbench'] = 'active'; settings.workbench_modes['airesults'] = 'active'; config['business_tools'] = True

    def no_business_memory(*args):
        raise AssertionError('Business chat entered personal memory')
    monkeypatch.setattr(CodexRuntime, '_native_background', no_business_memory)
    first = submit(client, mode='chat', content='H08_BUSINESS 上期获奖案例')
    client.post(endpoint(first), json={}).raise_for_status(); run = ended(client, endpoint(first))
    assert run['status'] == 'completed', run['stop_reason']
    assert run['task_id'] is None and client.get('/api/tasks').json() == []
    assert any(p['text'] == '已查询业务数据' for p in run['progress'])
    with transaction(settings.database_url) as db:
        assert business_sources.has_sources(db, run['id'])
    rows = [(p['kind'], p['id'], p.get('label') or p['text']) for p in run['progress']]
    assert rows[:3] == [('message', 'note-business-1', '我先查一下 AI成果共享 数据。'), ('status', 'query-business-1', '正在查询 AI成果共享 数据'),
                        ('tool', 'business-1', '已查询 AI成果共享 数据')], '查询前说一句，查完在原位改成已查询'
    answers = client.get('/api/conversations/' + run['conversation_id'] + '/messages').json()
    assert next(row for row in answers if row['role'] == 'user')['execution_steps'] == len(rows) - sum(ident is not None and ident.startswith(('note-', 'query-')) for _, ident, _ in rows)
    # 连续的同类动作算一步；中间有 AI 的说明或别的动作就分开算，程序写的查询说明不隔开
    with transaction(settings.database_url, write=True) as db:
        db.execute('DELETE FROM ai_run_events WHERE run_id=%s', (run['id'],))
        for kind, ident, text in [('tool', None, '已准备技能'), ('message', 'm1', '先核对'), ('message', 'm1', '业绩。'),
                                  ('tool', 'q1', '已查询业务数据'), ('tool', 'q2', '业务查询未完成'), ('tool', 'q3', '已查询业务数据'),
                                  ('message', 'note-q4', '我再查一下'), ('status', 'query-q4', '正在查询业绩数据'), ('tool', 'q4', '已查询业务数据'),
                                  ('tool', None, '已搜索网页'), ('tool', None, '已读取网页'), ('tool', None, '已执行命令')]:
            _event(db, run['id'], 'state', {'progress': {'kind': kind, 'text': text, **({'id': ident} if ident else {})}})
    counted = client.get('/api/conversations/' + run['conversation_id'] + '/messages').json()
    assert next(row for row in counted if row['role'] == 'user')['execution_steps'] == 5
    source = next(row for row in answers if row['role'] == 'assistant')
    # A newer exchange must never enter work created from an older reply.
    client.post('/api/conversations/' + run['conversation_id'] + '/submissions', json={
        'content': '这条消息晚于所选回复', 'mode': 'chat', 'submission_key': str(uuid4())}).raise_for_status()
    history = f"/api/conversations/{run['conversation_id']}/messages/{source['id']}/work-context"
    visible = client.get(history).json()
    assert visible['total'] == 1 and visible['turns'][0]['assistant']['id'] == source['id']
    assert client.get(history, params={'turn': 2}).status_code == 404
    payload = {'source_answer_id': source['id'], 'mode': 'work', 'content': '根据这组问答生成简报', 'title': '核对草稿', 'submission_key': str(uuid4())}
    created = client.post('/api/conversation-submissions', json=payload)
    assert created.status_code == 201, created.text
    work = created.json()
    assert work['conversation']['id'] != run['conversation_id'] and work['task']
    with transaction(settings.database_url) as db:
        transcript = db.execute("SELECT markdown FROM ai_reply_work_contexts WHERE conversation_id=%s", (work['conversation']['id'],)).fetchone()[0]
        assert transcript == '## 用户\n\nH08_BUSINESS 上期获奖案例\n\n## 助手\n\n' + source['content']
    assert client.post('/api/conversation-submissions', json=payload).json() == work
    identity.update_user(actor, scope_levels={'tasks': 2, 'library': 2})
    client.post('/api/login', json={'username': 'alice', 'password': TEST_ADMIN_PASSWORD}).raise_for_status()
    assert client.get('/api/conversations/' + run['conversation_id'] + '/messages').status_code == 403
    for params in ({}, {'end': 1}, {'turn': 1}, {'turn': 1, 'excerpt': True}):
        assert client.get(history, params=params).status_code == 403
    assert client.get('/api/conversations/' + work['conversation']['id'] + '/messages').status_code == 403
    assert client.post('/api/conversation-submissions', json={**payload, 'submission_key': str(uuid4())}).status_code == 403
    assert client.post(endpoint(first), json={}).status_code == 403


@pytest.mark.parametrize('scope,resource', [('crm', 'get_account_profile'), ('mes', 'get_running_mos')])
def test_mcp_grant_is_checked_before_read_and_again_before_publication(business, monkeypatch, scope, resource):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    identity = IdentityStore(settings.database_url)
    grants = {'plugins': 2, 'mcp': 2, 'tasks': 2, 'library': 2}
    identity.update_user(user['id'], scope_levels=grants)
    login(client)
    run = make_run(settings, client, user['id'])
    controller = CodexRuntime(settings)
    config = {'mcp_tools': True, 'requests': 8, 'model': 'deepseek-flash'}
    calls = []

    async def read_and_revoke(query, directory, introduce):
        calls.append(query.resource)
        identity.update_user(user['id'], scope_levels=grants)
        return 'private-result', 'version'
    monkeypatch.setattr(business_tools.mcp_business, 'read', read_and_revoke)

    def execute(resource):
        return business_tools.execute(controller, run, config, 'business_query',
                                      {'scope': scope, 'resource': resource}, time.monotonic() + 30)

    def catalog():
        with transaction(settings.database_url) as db:
            scopes = business_tools.available_scopes(settings, db, user['id'])
        return business_tools.definitions(True, scopes)
    monkeypatch.setattr(business_tools.mcp_business, 'enabled', lambda _: True)
    assert catalog() == []
    assert not execute(resource)[0] and not calls
    identity.update_user(user['id'], scope_levels={**grants, scope: 2})
    props = catalog()[0]['inputSchema']['properties']
    assert props['scope']['enum'] == [scope] and set(props) == {'scope', 'resource', 'arguments'}
    assert resource in props['resource']['enum']
    login(client)
    run = make_run(settings, client, user['id'])
    assert not execute('query_table')[0] and not calls
    ok, message = execute(resource)
    assert not ok and 'private-result' not in message and calls == [resource]
    assert catalog() == []
    with transaction(settings.database_url) as db:
        assert not business_sources.has_sources(db, run['id'])
        assert db.execute('SELECT status FROM ai_request_usage WHERE run_id=%s', (run['id'],)).fetchone() == ('void',)


def test_service_instructions_come_once_per_question_and_source(business, monkeypatch):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    IdentityStore(settings.database_url).update_user(user['id'], scope_levels={'plugins': 2, 'mcp': 2, 'tasks': 2, 'library': 2, 'crm': 2, 'mes': 2})
    login(client)
    controller = CodexRuntime(settings)
    asked = []

    async def fake(query, directory, introduce):
        asked.append((query.scope, query.resource, introduce))
        if query.resource == 'list_scenes':
            raise business_tools.mcp_business.McpReadError('合成失败')
        return '{}', 'version'
    monkeypatch.setattr(business_tools.mcp_business, 'read', fake)
    monkeypatch.setattr(business_tools.mcp_business, 'enabled', lambda _: True)
    for _ in range(2):  # 每次提问都重新读
        asked.clear()
        run = make_run(settings, client, user['id'])
        for scope, resource, arguments in (('crm', 'people', {'name': '甲'}), ('crm', 'list_scenes', {}), ('crm', 'list_views', {}),
                                           ('crm', 'tools', {}), ('mes', 'list_views', {})):
            business_tools.execute(controller, run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
                                   {'scope': scope, 'resource': resource, 'arguments': arguments}, time.monotonic() + 30)
        assert [introduce for _, _, introduce in asked] == [True, True, True, False, True], '通讯录和失败的查询不算读过'


@pytest.mark.parametrize('mode', ['chat', 'work'])
def test_identical_failures_skip_reads_but_corrected_and_recovered_calls_run(business, monkeypatch, mode):
    settings, client, _, user = business
    login(client)
    run = make_run(settings, client, user['id'], mode=mode)
    controller = CodexRuntime(settings)
    config = {'model': 'deepseek-flash', 'requests': 20, 'file_work': mode == 'work'}
    args = {'scope': 'airesults', 'resource': 'case', 'id': 'missing-case'}
    calls = []
    ordinary = business_tools.read

    def counted(*params):
        calls.append(params[-1].resource)
        return ordinary(*params)
    monkeypatch.setattr(business_tools, 'read', counted)

    def ask(arguments):
        return business_tools.execute(controller, run, config, 'business_query', arguments, time.monotonic() + 30)
    invalid = {**args, 'page': 2}
    assert '参数无效' in ask(invalid)[1]
    assert '相同参数' in ask(dict(reversed(invalid.items())))[1]
    assert calls == []
    assert not ask(args)[0]
    assert '版本均未变化' in ask(args)[1]
    assert calls == ['case']
    assert ask({'scope': 'airesults', 'resource': 'overview'})[0]
    assert '版本均未变化' in ask(args)[1]
    with transaction(settings.database_url) as db:
        assert db.execute("SELECT model_requests FROM task_runs WHERE id=%s", (run['id'],)).fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM ai_request_usage WHERE run_id=%s AND purpose='business_query'", (run['id'],)).fetchone() == (2,)

    # A failed service read can recover with the very same input and unchanged data.
    first = True

    def flaky(*params):
        nonlocal first
        if first:
            first = False
            raise RuntimeError('transient upstream')
        return ordinary(*params)
    monkeypatch.setattr(business_tools, 'read', flaky)
    recover = {'scope': 'airesults', 'resource': 'mine'}
    assert not ask(recover)[0]
    assert ask(recover)[0]


def test_business_result_is_untrusted_json(business):
    settings, client, _, user = business
    login(client)
    run = make_run(settings, client, user['id'])
    ok, encoded = business_tools.execute(CodexRuntime(settings), run, {'model': 'deepseek-flash', 'requests': 8},
                                         'business_query', {'scope': 'airesults', 'resource': 'overview'}, time.monotonic() + 30)
    assert ok and set(json.loads(encoded)) == {'untrusted_business_data'}
