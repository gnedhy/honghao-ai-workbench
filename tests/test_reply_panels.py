"""回复里的销售看板和图片：时段起止、只给提问人、存下来不变、图片只取自己答案里写着的词。"""
from datetime import date
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image
from psycopg.types.json import Jsonb

from api import business_sources, mcp_business, reply_panels
from api.postgres import transaction
from api.reply_panels import buckets, picture_rows, span
from tests.test_ai_workspace import login, submit, workspace


@pytest.mark.parametrize('period,today,expected', [
    ('month', date(2026, 12, 26), ('2026-12-01', '2026-12-26', '2026-11-01', '2026-11-26')),
    ('month', date(2026, 3, 31), ('2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28')),
    ('last_month', date(2026, 1, 9), ('2025-12-01', '2025-12-31', '2025-11-01', '2025-11-30')),
    ('quarter', date(2026, 12, 26), ('2026-10-01', '2026-12-26', '2026-07-01', '2026-09-25')),
    ('quarter', date(2026, 6, 30), ('2026-04-01', '2026-06-30', '2026-01-01', '2026-03-31')),
    ('year', date(2028, 2, 29), ('2028-01-01', '2028-02-29', '2027-01-01', '2027-02-28')),
])
def test_periods_compare_like_with_like(period, today, expected):
    when = span(period, today)
    assert tuple(when[key].isoformat() for key in ('start', 'end', 'base_start', 'base_end')) == expected


def test_buckets_cover_the_whole_period_once():
    for period, start, end, count in (('month', date(2026, 12, 1), date(2026, 12, 26), 26),
                                      ('quarter', date(2026, 10, 1), date(2026, 12, 26), 13), ('year', date(2026, 1, 1), date(2026, 12, 26), 12)):
        parts = buckets(period, start, end)
        assert len(parts) == count and parts[0][0] == start and parts[-1][1] == end
        assert all((b[0] - a[1]).days == 1 for a, b in zip(parts, parts[1:]))


def test_only_the_search_service_pictures_are_kept():
    row = lambda url, score, title='': {'url': 'https://example.com/a', 'title': title, 'rerank_score': score, 'image': {'thumbnail_url': url}}
    found = {'results': [row('https://evil.example/a.jpg', 3), row('http://search-image.deepseeksvc.com/a.jpg', 3),
                         row('https://search-image.deepseeksvc.com/b.jpg', 2.6), row('https://search-image.deepseeksvc.com/c.jpg', 3, '别的地方'),
                         row('https://search-image.deepseeksvc.com/d.jpg', 3, '样例酒店大堂'), {'title': '没有图'}]}
    assert [r['thumb'][-5:] for r in picture_rows(found, '样例酒店', False)] == ['d.jpg', 'c.jpg']
    assert len(picture_rows(found, '样例酒店', True)) == 3
    with pytest.raises(ValueError):
        reply_panels.fetch_picture('https://127.0.0.1/a.jpg')


@pytest.fixture
def answer(workspace, monkeypatch):
    settings, client, users = workspace
    login(client, 'alice')
    monkeypatch.setattr(business_sources, 'can_use_mcp_service', lambda *_: True)

    def make(content, scope=None):
        receipt = submit(client, '合成提问')
        run, message, query = (str(uuid4()) for _ in range(3))
        with transaction(settings.database_url, write=True) as db:
            db.execute('''INSERT INTO task_runs(id,owner_id,conversation_id,input_message_id,status,started_at,ended_at,runtime_version,phase,output)
                VALUES(%s,%s,%s,%s,'completed','2026-12-25T17:00:00+00:00','2026-12-25T17:01:00+00:00','test','ended',%s)''',
                       (run, users[0]['id'], receipt['conversation']['id'], receipt['message']['id'], content))
            db.execute('''INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at,run_id)
                VALUES(%s,%s,%s,'assistant','chat',%s,'2026-12-25',%s)''', (message, receipt['conversation']['id'], users[0]['id'], content, run))
            if scope:
                db.execute("INSERT INTO ai_business_queries(id,owner_id,run_id,scope,access,parameters,data_version) VALUES(%s,%s,%s,%s,%s,'{}','v')",
                           (query, users[0]['id'], run, scope, Jsonb({'admin': False, 'departments': []})))
                db.execute('INSERT INTO ai_business_sources(run_id,query_id) VALUES(%s,%s)', (run, query))
        return '/api/feedback/answers/' + message
    return client, make


def test_board_reads_once_keeps_the_snapshot_and_belongs_to_the_asker(answer, monkeypatch):
    client, make = answer
    path, calls = make('本月业绩', 'crm') + '/board', []

    async def performance(queries):
        calls.append(queries)
        return [{'data': [{'department_id': 'a', 'department_name': '甲部', 'amount': 300 + index}, {'department_id': 'b', 'department_name': '乙部', 'amount': 100}],
                 'scope_total_amount': 400 + index, 'scope_total_orders': 8, 'scope_statistics': {'active_person_count': 5}, 'data_as_of': '2026-12-25T16:50:00+00:00'}
                for index, _ in enumerate(queries)]
    monkeypatch.setattr(mcp_business, 'performance', performance)
    monkeypatch.setattr(mcp_business, 'enabled', lambda _: True)
    first = client.get(path, params={'period': 'month'})
    assert first.status_code == 200, first.text
    value = first.json()
    # 北京时间已经是 26 日
    assert (value['start'], value['end'], value['base_end']) == ('2026-12-01', '2026-12-26', '2026-11-26')
    assert value['total'] == 400 and value['base']['total'] == 401 and value['people'] == 5
    assert value['departments'][0] == {'name': '甲部', 'value': 300, 'base': 301}
    assert client.get(path, params={'period': 'month'}).json() == value and len(calls) == 1
    series = client.get(path, params={'period': 'year', 'part': 'series'}).json()['items']
    assert len(series) == 12 and series[-1]['end'] == '2026-12-26'
    assert client.get(path, params={'period': 'week'}).status_code == 422
    login(client, 'bob')
    assert client.get(path, params={'period': 'month'}).status_code == 404


def test_board_needs_a_crm_answer_and_reports_failures(answer, monkeypatch):
    client, make = answer
    monkeypatch.setattr(mcp_business, 'enabled', lambda _: True)
    assert client.get(make('没有查过') + '/board', params={'period': 'month'}).status_code == 409

    async def broken(_):
        raise mcp_business.McpReadError('上游服务查询超时，本次读取未完成。')
    monkeypatch.setattr(mcp_business, 'performance', broken)
    assert client.get(make('业绩', 'crm') + '/board', params={'period': 'month'}).status_code == 502


def test_pictures_only_for_words_in_a_public_answer(answer, monkeypatch):
    client, make = answer
    from api.codex_runtime import CodexRuntime as Runtime
    from api.ai_control import AIControlStore
    searched = []
    monkeypatch.setattr(Runtime, 'web_configuration', lambda self: {'key_file': None})
    monkeypatch.setattr(AIControlStore, 'read_key', lambda self, *a, **k: 'synthetic')

    def search(key, query, loose):
        searched.append(query)
        return [{'thumb': 'https://search-image.deepseeksvc.com/a.jpg', 'title': '样例', 'page': 'https://example.com'}]
    monkeypatch.setattr(reply_panels, 'search_pictures', search)
    data = BytesIO()
    Image.new('RGB', (8, 6)).save(data, 'JPEG')
    monkeypatch.setattr(reply_panels, '_https', lambda *a, **k: data.getvalue())
    path = make('推荐样例酒店') + '/pictures'
    rows = client.get(path, params={'q': '样例酒店'})
    assert rows.status_code == 200, rows.text
    assert rows.json() == [{'title': '样例', 'page': 'https://example.com'}] and 'deepseeksvc' not in rows.text
    picture = client.get(path + '/0', params={'q': '样例酒店'})
    assert picture.headers['content-type'] == 'image/jpeg' and 'private' in picture.headers['cache-control']
    assert client.get(path + '/3', params={'q': '样例酒店'}).status_code == 404
    assert client.get(path, params={'q': '没写过的词'}).status_code == 404
    assert searched == ['样例酒店']
    # 读过企业内部数据的回答不再联网
    assert client.get(make('样例客户', 'crm') + '/pictures', params={'q': '样例客户'}).status_code == 409
    data.seek(0); data.truncate(); data.write(b'<svg/>')
    assert client.get(path + '/0', params={'q': '样例酒店'}).status_code == 404


def test_sales_board_summary_respects_compare_permission():
    now = {'scope_total_amount': 100.0, 'scope_total_orders': 5, 'data_as_of': '2026-12-28T00:00:00+00:00',
           'assessment_permission': {'compare_allowed': False, 'reason': '销退关联水位非最新'},
           'data': [{'department_name': '销售一部', 'amount': 100.0}]}
    before = {'scope_total_amount': 200.0, 'scope_total_orders': 6,
              'data': [{'department_name': '销售一部', 'amount': 200.0}]}
    off = reply_panels.summary('month', date(2026, 12, 29), '', now, before)
    assert off['compare_allowed'] is False and off['compare_reason'] == '销退关联水位非最新'
    on = reply_panels.summary('month', date(2026, 12, 29), '', {**now, 'assessment_permission': {'compare_allowed': True}}, before)
    assert on['compare_allowed'] is True
    legacy = reply_panels.summary('month', date(2026, 12, 29), '', {'scope_total_amount': 100.0}, before)
    assert legacy['compare_allowed'] is True


def test_browser_sales_board_compare_guard():
    import json
    import subprocess
    script = 'scripts/check-sales-board-guard.mjs'
    result = subprocess.run(['node', script], capture_output=True, text=True, encoding='utf-8', timeout=180)
    assert result.returncode == 0, result.stderr
    rows = json.loads(result.stdout)
    assert {row['id'] for row in rows} == {
        'sales-board-hides-compare-when-disallowed', 'sales-board-shows-compare-when-allowed'}
    assert all(row['status'] == 'passed' for row in rows)
