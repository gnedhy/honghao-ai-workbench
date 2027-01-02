"""企业微信 CLI：各连各的；查的直接查，要改的先等本人确认，并且只做一次。"""
import json
import sys
import time
from pathlib import Path

import pytest

from api import wecom_cli
from api.postgres import transaction
from tests.test_ai_runtime import controlled, ended, endpoint  # noqa: F401
from tests.test_ai_workspace import login, submit

FAKE = [sys.executable, str(Path(__file__).with_name('fixtures') / 'fake_wecom_cli.py')]


def scan(cli, actor):
    found = cli.connect(actor)
    assert found['state'] == 'waiting' and found['qr'].startswith('data:image/png') and found['link'].startswith('https://work.weixin.qq.com/')
    (cli.home(actor) / 'scanned').write_text('1')
    until = time.monotonic() + 10
    while cli.status(actor)['state'] == 'waiting' and time.monotonic() < until:
        time.sleep(.1)
    return cli.status(actor)


@pytest.mark.parametrize('command,read', [('calendar schedules list', True), ('doc contents get', True), ('identity whoami', True), ('todo create', False), ('mail send', False),
                                          ('doc rules update', False), ('sheet version rollback', False), ('todo something-new', False)])
def test_only_known_reads_run_without_asking(command, read):
    assert wecom_cli.check(command) and wecom_cli.is_read(command) is read


@pytest.mark.parametrize('command', ['auth show', 'config set', 'doctor', 'media upload', 'disk files download', 'doc import', 'todo list --json', 'todo; ls', '', '../x'])
def test_other_commands_are_refused(command):
    with pytest.raises(wecom_cli.CliError):
        wecom_cli.check(command)


def test_missing_tool_is_said_plainly(tmp_path, monkeypatch):
    monkeypatch.delenv('HONGHAO_WECOM_CLI', raising=False)
    cli = wecom_cli.WecomCli(tmp_path)
    assert cli.status('3f0a3c9e-6a0e-4b54-9a3b-1f0f6f1f0a01') == {'state': 'missing'}


def test_connect_ask_confirm_once(controlled, monkeypatch):  # noqa: F811
    settings, client, users, _ = controlled
    monkeypatch.setenv('HONGHAO_TEST_SECRET', 'never-passed-on')
    runtime = client.app.state.ai_runtime
    runtime.wecom.command = FAKE
    settings.module_modes['mcp'] = 'active'
    me, other = (next(user['id'] for user in users if user['username'] == name) for name in ('alice', 'bob'))
    with transaction(settings.database_url, write=True) as db:
        for user in (me, other):
            for scope in ('plugins', 'mcp', 'crm'):
                db.execute('INSERT INTO identity_user_scopes(user_id,scope_id,access_level) VALUES(%s,%s,2) ON CONFLICT(user_id,scope_id) DO UPDATE SET access_level=2', (user, scope))
    login(client, 'alice')
    assert client.get('/api/wecom').json() == {'state': 'off'}
    assert scan(runtime.wecom, me) == {'state': 'connected', 'name': '周小禾'}
    assert client.get('/api/wecom').json()['state'] == 'connected' and runtime.wecom.status(other) == {'state': 'off'}

    def ask(**arguments):
        value = submit(client, content='H07_WECOM ' + json.dumps(arguments, ensure_ascii=False), mode='chat')
        assert client.post(endpoint(value), json={}).status_code == 200
        run = ended(client, endpoint(value))
        assert run['status'] == 'completed', run['stop_reason']
        return value['conversation']['id'], run

    calls = lambda: [json.loads(line) for line in (runtime.wecom.home(me) / 'calls.jsonl').read_text(encoding='utf-8').splitlines() if 'whoami' not in line]
    ask(action='call', command='calendar schedules list', params={'begin_time': '2027-01-02 00:00:00'})
    assert [row[0] for row in calls()] == ['calendar schedules list']

    # 要改的：只留下一张等确认的卡，没有碰企业微信
    chat, run = ask(action='call', command='todo create', params={'items': [{'title': '交报价', 'deadline': {'type': 'date', 'value': '2027-01-08'}, 'follower_ids': ['wo1']}]}, summary='建待办「交报价」')
    card, = client.get('/api/wecom/actions', params={'conversation_id': chat}).json()
    assert (card['state'], card['title'], card['run_id']) == ('pending', '建一个待办', run['id']) and len(calls()) == 1
    assert card['fields'] == [{'name': '标题', 'value': '交报价'}, {'name': '截止', 'value': '2027-01-08'}, {'name': '分给谁', 'value': '1 个'}]
    # 别人看不到，也替不了
    login(client, 'bob')
    assert client.get('/api/wecom/actions', params={'conversation_id': chat}).status_code == 404
    assert client.post('/api/wecom/actions/' + card['id'], json={'confirm': True}).status_code == 409
    login(client, 'alice')
    assert client.post('/api/wecom/actions/' + card['id'], json={'confirm': True}).json()['state'] == 'done'
    assert client.post('/api/wecom/actions/' + card['id'], json={'confirm': True}).status_code == 409
    assert [row[0] for row in calls()] == ['calendar schedules list', 'todo create']

    # 企业微信单条拒绝时照实说没办成；不做了就不碰
    for title, confirm, state in (('不让建', True, 'failed'), ('不要了', False, 'cancelled')):
        chat, _ = ask(action='call', command='todo create', params={'items': [{'title': title}]}, summary=title)
        card, = client.get('/api/wecom/actions', params={'conversation_id': chat}).json()
        done = client.post('/api/wecom/actions/' + card['id'], json={'confirm': confirm}).json()
        assert (done['state'], done['message']) == (state, '没有权限' if confirm else '')
    assert len(calls()) == 3

    # 断开：凭证一起删掉，AI 就没有这个工具了
    assert client.delete('/api/wecom').json() == {'state': 'off'}
    assert not runtime.wecom.home(me).exists() and not runtime._wecom_ready({'owner_id': me})
