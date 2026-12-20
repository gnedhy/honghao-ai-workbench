import asyncio
import json
import time

import pytest

from api import business_tools, directory, mcp_business as mcp, run_notes
from api.postgres import transaction
from tests.test_business_tools import business  # noqa: F401
from tests.test_mcp_business import bind, page, visit_source


TREE = [(1, '合成公司', None), (2, '营销中心', 1), (3, '制造中心', 1), (10, '销售一部', 2), (11, '甲区', 10),
        (12, '销售二部', 2), (13, '外贸二部', 2), (14, '工程部', 2), (20, '仓库', 3)]
PEOPLE = [('员工甲', [10], 10), ('员工乙', [11], 11), ('员工丙', [10, 14], 14), ('员工丁', [12], 12),
          ('员工戊', [12], 12), ('同名者', [10], 10), ('同名者', [20], 20), ('员工己电话13000000000', [10], 10)]
SCENE = {'ask_scene': ('scene', 'date_from', 'date_to', 'limit'), 'query_view': ('view_name', 'filters', 'limit')}
WEEK = {'scene': '拜访', 'date_from': '2026-12-07', 'date_to': '2026-12-13'}


@pytest.fixture
def listed():
    return directory.Directory(TREE, PEOPLE, '2026-12-19T10:00:00+00:00')


def visit(name, day=7, customer='客户A'):
    return {'客户·客户名称': customer, '拜访记录·签到时间': f'2026-12-{day:02d}T02:00:00+00:00', '用户·姓名': name}


VISITS = ([visit('员工甲', d) for d in (7, 8, 9)] + [visit('员工乙', 8, '客户B')] + [visit('员工丙(一部工程师)', 9, '客户C')]
          + [visit('员工丁', d) for d in (7, 10)] + [visit('同名者')] + [visit('离职员工', 11), visit('离职员工', 12)])


def read(listed, resource, **args):
    text, _ = asyncio.run(mcp.read(mcp.McpQuery(scope='crm', resource=resource, arguments=args), listed))
    return json.loads(text)['untrusted_business_data']


def test_department_visits_follow_the_synced_roster(monkeypatch, listed):
    # 上游一次给不完也要先取全，再按名单筛
    calls = bind(monkeypatch, 'crm', SCENE, visit_source(VISITS, cap=5))
    found = read(listed, 'ask_scene', **WEEK, department='销售1部', limit=3)
    team = found['department']
    assert all('department' not in args for _, args in calls)
    assert found['coverage']['status'] == 'complete' and found['statistics']['总条数'] == 5
    assert {p['姓名']: p['条数'] for p in found['statistics']['按人员']} == {'员工甲': 3, '员工乙': 1, '员工丙(一部工程师)': 1}
    assert team['部门'] == '营销中心 / 销售一部' and team['在册人数'] == 5
    assert team['没有记录的人'] == ['员工己'] and team['同名无法区分'] == ['同名者']
    assert team['兼属人员'] == [{'姓名': '员工丙', '主部门': '营销中心 / 工程部'}]
    assert {g['部门']: g['条数'] for g in team['按下级部门']} == {'销售一部': 4, '甲区': 1}
    assert team['未对上部门'] == {'条数': 3, '人数': 2, '人员': [{'姓名': '离职员工', '条数': 2}, {'姓名': '同名者', '条数': 1}]}
    assert found['directory_synced_at'] == '2026-12-19T10:00:00+00:00' and '13000000000' not in json.dumps(found, ensure_ascii=False)
    assert run_notes.after({'scope': 'crm', 'resource': 'ask_scene', 'arguments': WEEK}, json.dumps({'untrusted_business_data': found})) == '查到 5 条拜访记录，涉及 3 家客户、3 人。'


def test_department_without_records_names_everyone(monkeypatch, listed):
    bind(monkeypatch, 'crm', SCENE, visit_source([visit('员工甲')]))
    found = read(listed, 'ask_scene', **WEEK, department='销售二部')
    assert found['coverage']['status'] == 'empty' and found['department']['没有记录的人'] == ['员工丁', '员工戊']


def test_department_ranking_counts_each_record_once(monkeypatch, listed):
    bind(monkeypatch, 'crm', SCENE, visit_source(VISITS))
    stats = read(listed, 'ask_scene', **WEEK)['statistics']
    assert [(g['部门'], g['条数'], g.get('含兼属人员条数')) for g in stats['按部门']] == [
        ('销售一部', 4, 5), ('销售二部', 2, None), ('工程部', 1, None)]
    assert sum(g['条数'] for g in stats['按部门']) + stats['未对上部门']['条数'] == stats['总条数'] == 10


def test_old_department_in_a_view_is_replaced_by_the_roster(monkeypatch, listed):
    rows = [{'sales_owner': name, 'user_department': '旧部门', 'doc_year': 2026, 'performance_amount': money}
            for name, money in (('员工丁', 100.1), ('员工戊', 50.2), ('员工甲', 9))]
    calls = bind(monkeypatch, 'crm', SCENE, lambda *_: page(rows))
    found = read(listed, 'query_view', view_name='v_person_performance', filters='{"doc_year": 2026, "user_department": "销售二部"}')
    assert json.loads(calls[0][1]['filters']) == {'doc_year': 2026}
    assert found['department']['金额合计'] == 150.3 and found['coverage'] == {'status': 'complete', 'row_count': 2, 'read_rows': 3}
    # 通讯录里没有的旧名字照原样查
    read(listed, 'query_view', view_name='v_person_performance', filters='{"user_department": "旧部门"}')
    assert json.loads(calls[-1][1]['filters']) == {'user_department': '旧部门'}


def test_unclear_department_names_are_explained(monkeypatch, listed):
    calls = bind(monkeypatch, 'crm', SCENE, lambda *_: page([{'item': 'x'}]))
    for name, words in (('二部', '销售二部'), ('没有的部', '现有部门')):
        with pytest.raises(mcp.McpReadError, match=words):
            read(listed, 'ask_scene', **WEEK, department=name)
    with pytest.raises(mcp.McpReadError, match='还没有同步'):
        read(None, 'ask_scene', **WEEK, department='销售二部')
    assert not calls
    with pytest.raises(mcp.McpReadError, match='没有人员栏'):
        read(listed, 'ask_scene', **WEEK, department='销售二部')


def test_partial_records_never_claim_who_is_missing(monkeypatch, listed):
    bind(monkeypatch, 'crm', SCENE, lambda *_: page([visit('员工丁')], truncated=True))
    found = read(listed, 'ask_scene', scene='拜访', department='销售二部')
    assert found['coverage']['status'] == 'partial' and '没有记录的人' not in found['department'] and 'statistics' not in found


def test_empty_total_from_upstream_still_counts_as_complete():
    assert mcp._coverage(page([visit('员工甲')], total_count=None, has_more=None))['status'] == 'complete'
    assert mcp._coverage(page([visit('员工甲')], total_count=2))['status'] == 'partial'


def test_chat_reads_the_latest_synced_members(business, monkeypatch):
    from api.codex_runtime import CodexRuntime
    from api.identity import IdentityStore
    from tests.test_business_tools import login, make_run
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    IdentityStore(settings.database_url).update_user(user['id'], scope_levels={'plugins': 2, 'mcp': 2, 'crm': 2, 'tasks': 2, 'library': 2})
    login(client)
    run = make_run(settings, client, user['id'])
    monkeypatch.setattr(mcp, 'enabled', lambda _: True)

    def ask(call):
        return business_tools.execute(CodexRuntime(settings), run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
                                      {'scope': 'crm', 'resource': 'department_members', **call}, time.monotonic() + 30)
    assert ask({'arguments': {'department': '销售一部'}}) == (False, '通讯录还没有同步，暂时查不到部门名单。')
    with transaction(settings.database_url, write=True) as db:
        for key, name, parent in TREE:
            db.execute('INSERT INTO organization_departments(id,name,parent_id,wecom_id) VALUES(%s,%s,%s,%s)', (f'w{key}', name, parent and f'w{parent}', key))
        for index, (name, ids, main) in enumerate(PEOPLE):
            db.execute('INSERT INTO wecom_members(userid,name,department_ids,main_department_id,job_title) VALUES(%s,%s,%s,%s,%s)', (f'u{index}', name, ids, main, '销售经理' if name == '员工丁' else None))
    ok, text = ask({'department': '销售二部'})  # 部门写在外层也认
    found = json.loads(text)['untrusted_business_data']['data']['data']
    assert ok and [(p['姓名'], p.get('职位')) for p in found] == [('员工丁', '销售经理'), ('员工戊', None)]
    with transaction(settings.database_url, write=True) as db:
        db.execute("UPDATE wecom_members SET department_ids='{12}',main_department_id=12 WHERE name='员工甲'")
    assert '员工甲' in ask({'arguments': {'department': '销售二部'}})[1]
