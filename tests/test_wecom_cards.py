"""主页上的企业微信卡片：认出是哪一种，查得对，约会议和建待办只做一次，任务通过后那边也完成。"""
import json
import time
from datetime import date, datetime, timedelta
from uuid import uuid4

import pytest

from api import chat_work, wecom_cards
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint  # noqa: F401
from tests.test_ai_workspace import login
from tests.test_wecom_cli import FAKE, scan

TODAY = datetime.now(wecom_cards.HERE).date()
WEEKDAY = next(TODAY + timedelta(step) for step in range(1, 5) if (TODAY + timedelta(step)).weekday() < 5)


@pytest.mark.parametrize('found,want', [
    ({'what': 'agenda', 'begin': '2027-01-04', 'end': '2027-01-04'}, ('2027-01-04', '2027-01-04')),
    ({'what': 'agenda', 'begin': '', 'end': ''}, (TODAY.isoformat(), TODAY.isoformat())),
    ({'what': 'notes'}, ((TODAY - timedelta(6)).isoformat(), TODAY.isoformat())),
    ({'what': 'notes', 'begin': '2027-01-09', 'end': '2027-01-04'}, ('2027-01-04', '2027-01-09')),
    ({'what': 'agenda', 'begin': '2026-01-01', 'end': '2027-01-01'}, ('2026-01-01', (date(2026, 1, 1) + timedelta(wecom_cards.DAYS - 1)).isoformat())),
    ({'what': 'meet'}, ('', '')),
])
def test_dates_are_filled_and_bounded(found, want):
    tidy = wecom_cards.tidy(found)
    assert (tidy['begin'], tidy['end']) == want


def test_odd_answers_are_cleaned_or_dropped():
    assert wecom_cards.tidy({'what': ''}) is None and wecom_cards.tidy('x') is None
    found = wecom_cards.tidy({'what': 'meet', 'people': ['小周', '小周', 3, ' '], 'time': '25:00', 'minutes': 9999, 'place': '二楼'})
    assert found['people'] == ['小周'] and found['time'] == '' and found['minutes'] == 60 and found['place'] == '二楼'


def test_sentence_goes_to_a_card_only_when_offered():
    class Model:
        def ask(self, actor, prompt, content, name, schema, **_):
            self.kinds = schema['properties']['kind']['enum']
            return {'kind': 'wecom', 'wecom': {'what': 'agenda', 'begin': '2027-01-04', 'end': '2027-01-04'}}
    model = Model()
    found = chat_work.sort(model, 'x', '我周一有哪些会', wecom=True)
    assert found['kind'] == 'wecom' and found['wecom']['begin'] == '2027-01-04' and 'wecom' in model.kinds
    assert chat_work.sort(model, 'x', '我周一有哪些会')['kind'] == 'ask' and 'wecom' not in model.kinds


@pytest.fixture
def desk(controlled):  # noqa: F811
    settings, client, users, _ = controlled
    runtime = client.app.state.ai_runtime
    runtime.wecom.command = FAKE
    settings.module_modes['mcp'] = 'active'
    me = next(user['id'] for user in users if user['username'] == 'alice')
    with transaction(settings.database_url, write=True) as db:
        for scope in ('plugins', 'mcp', 'crm'):
            db.execute('INSERT INTO identity_user_scopes(user_id,scope_id,access_level) VALUES(%s,%s,2) ON CONFLICT(user_id,scope_id) DO UPDATE SET access_level=2', (me, scope))
    login(client, 'alice')
    assert client.post('/api/wecom/look', json={'what': 'agenda', 'begin': '2027-01-04', 'end': '2027-01-04'}).status_code == 409
    scan(runtime.wecom, me)
    calls = lambda: [json.loads(line) for line in (runtime.wecom.home(me) / 'calls.jsonl').read_text(encoding='utf-8').splitlines()]
    return settings, client, runtime, me, calls


def test_asked_half_of_the_day_is_kept():
    assert wecom_cards.tidy({'what': 'agenda', 'begin': '2027-01-04', 'part': '下午'})['part'] == '下午'
    assert wecom_cards.tidy({'what': 'agenda', 'begin': '2027-01-04', 'part': '半夜'})['part'] == ''
    assert wecom_cards.tidy({'what': 'notes', 'begin': '2027-01-04', 'part': '下午'})['part'] == ''


def test_agenda_and_notes(desk):
    _, client, runtime, me, _ = desk
    found = client.post('/api/wecom/look', json={'what': 'agenda', 'begin': '2027-01-04', 'end': '2027-01-04'}).json()
    assert [(item['begin'][11:16], item['title'], item['place']) for item in found['items']] == [('09:30', '展厅灯光碰头', '二楼小会议室'), ('14:00', '新品手册过稿', '')] and not found['partly']
    found = client.post('/api/wecom/look', json={'what': 'notes', 'begin': '2026-12-21', 'end': '2026-12-27'}).json()['items']
    assert [(item['title'], bool(item['url']), item['why']) for item in found] == [('新品手册过稿', True, ''), ('展厅灯光碰头', True, ''), ('包装打样讨论', False, '没有纪要')]
    named = client.post('/api/wecom/look', json={'what': 'notes', 'begin': '2026-12-21', 'end': '2026-12-27', 'title': '灯光'}).json()['items']
    assert [item['title'] for item in named] == ['展厅灯光碰头']
    assert client.post('/api/wecom/look', json={'what': 'agenda', 'begin': '2027-01-04', 'end': '2027-09-04'}).status_code == 422


def test_people_and_free_times(desk):
    _, client, _, _, _ = desk
    found = client.post('/api/wecom/people', json={'people': ['小周', '陈明', '没这个人']}).json()['people']
    assert [[person['name'] for person in item['picks']] for item in found] == [['周小禾'], ['陈明', '陈明'], []]
    day = WEEKDAY.isoformat()
    free = client.post('/api/wecom/free', json={'people': ['u2', 'u3'], 'begin': day, 'end': day, 'minutes': 60}).json()
    assert free == {'slots': [day + ' 10:00', day + ' 15:00'], 'wanted': None}
    busy = client.post('/api/wecom/free', json={'people': ['u2', 'u3'], 'begin': day, 'end': day, 'minutes': 60, 'time': '14:00'}).json()
    assert busy['wanted'] == {'begin': day + ' 14:00', 'free': False, 'busy': ['周小禾']} and day + ' 14:00' not in busy['slots']
    good = client.post('/api/wecom/free', json={'people': ['u2', 'u3'], 'begin': day, 'end': day, 'minutes': 60, 'time': '16:00'}).json()
    assert good['wanted']['free'] and day + ' 16:00' in good['slots']


def test_meeting_is_booked_once(desk):
    _, client, _, _, calls = desk
    made = lambda: [params for command, params in calls() if command == 'meeting create']
    body = {'key': str(uuid4()), 'title': '灯光碰头', 'begin': WEEKDAY.isoformat() + ' 10:00', 'minutes': 60, 'people': ['u2', 'u3'], 'place': '二楼小会议室'}
    assert [client.post('/api/wecom/meetings', json=body).json()['state'] for _ in range(2)] == ['done', 'done'] and len(made()) == 1
    assert made()[0]['end_time'] == WEEKDAY.isoformat() + ' 11:00:00' and made()[0]['attendees'] == [{'userid': 'u2'}, {'userid': 'u3'}]
    refused = {**body, 'key': str(uuid4()), 'title': '不让约'}
    assert client.post('/api/wecom/meetings', json=refused).json() == {'state': 'failed', 'message': '没有权限'}
    assert client.post('/api/wecom/meetings', json={**refused, 'title': '改了名'}).json()['state'] == 'done'
    assert client.post('/api/wecom/meetings', json={**body, 'key': str(uuid4()), 'begin': '2026-01-05 10:00'}).status_code == 422


def test_todo_follows_the_task(desk):
    settings, client, runtime, me, calls = desk
    with transaction(settings.database_url, write=True) as db:
        db.execute("""INSERT INTO work_management_tasks(id,title,stage,due_date,priority,tags,note,owner_user_id,owner_name,board_order,unscheduled_order,updated_by,updated_at,created_by,created_at)
            VALUES('t1','交报价','待执行','2027-01-08','重要不紧急','{}','',%s,'爱丽丝',0,0,%s,'2027-01-02T00:00:00+00:00',%s,'2027-01-02T00:00:00+00:00')""", (me, me, me))
    assert [client.post('/api/wecom/todos', json={'task_id': 't1'}).json()['state'] for _ in range(2)] == ['done', 'done']
    assert [params for command, params in calls() if command == 'todo create'] == [{'items': [{'title': '交报价', 'deadline': {'type': 'date', 'value': '2027-01-08'}}]}]
    assert client.post('/api/wecom/todos', json={'task_id': 'other'}).status_code == 404
    wecom_cards.finish(runtime.wecom, settings.database_url, {me})
    assert not [1 for command, _ in calls() if command == 'todo finish']
    with transaction(settings.database_url, write=True) as db:
        db.execute("UPDATE work_management_tasks SET stage='已完成' WHERE id='t1'")
    wecom_cards.finisher(runtime.wecom, settings.database_url)({me})
    until = time.monotonic() + 15
    while not [1 for command, _ in calls() if command == 'todo finish'] and time.monotonic() < until:
        time.sleep(.1)
    time.sleep(.5)
    wecom_cards.finish(runtime.wecom, settings.database_url, {me})
    assert [params for command, params in calls() if command == 'todo finish'] == [{'items': [{'todo_id': 'td1', 'finished_all': True}]}]
