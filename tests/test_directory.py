import asyncio
import json
import time

import pytest

from api import airesults_reads, business_tools, directory, mcp_business as mcp, run_notes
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
    assert team['范围'] == '营销中心 / 销售一部' and team['在册人数'] == 5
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


def yearly(owner, name, department, money, year=2026):
    return {'owner_id': owner, 'sales_owner': name, 'user_department': department, 'doc_year': year, 'performance_amount': money}


def test_yearly_performance_is_totalled_by_person_and_never_by_department(monkeypatch, listed):
    # 两个同名的人不合并；转过部门的人每年一行，金额已含前后两个部门
    rows = [yearly('1', '员工丁', '销售二部', 100.1), yearly('2', '同名者', '销售一部', 50.2), yearly('3', '同名者', '销售二部', 9)]
    calls = bind(monkeypatch, 'crm', SCENE, lambda *_: page(rows))
    filters = '{"doc_year": 2026, "user_department": "销售二部"}'
    found = read(listed, 'query_view', view_name='v_person_performance', filters=filters)
    assert calls[0][1]['filters'] == filters and found['data']['data'] == rows, '不按通讯录改写筛选或记录'
    assert found['statistics'] == {'总条数': 3, '人数': 3, '按年度': [{'年度': 2026, '人数': 3, '金额合计': 159.3}]}
    assert '不能当作部门业绩' in found['statistics_note'] and 'department' not in found
    rows += [yearly('1', '员工丁', '销售二部', 60, 2025)]
    stats = read(listed, 'query_view', view_name='v_person_performance')['statistics']
    assert [(p['人员编号'], p['金额合计']) for p in stats['按人员']] == [('1', 160.1), ('2', 50.2), ('3', 9.0)]
    assert [(y['年度'], y['金额合计']) for y in stats['按年度']] == [(2025, 60.0), (2026, 159.3)]
    for field in ('department', 'job_title'):
        with pytest.raises(mcp.McpReadError, match='query_performance'):
            read(listed, 'query_view', view_name='v_person_performance', **{field: '销售二部'})


def test_yearly_performance_totals_need_every_record(monkeypatch, listed):
    rows = [yearly(str(i), f'合成人员{i}', '销售二部', 100) for i in range(700)]

    def fetch(_, args):
        start = args.get('offset', 0)
        end = min(start + args['limit'], len(rows))
        return page(rows[start:end], total_count=None, offset=start, has_more=end < len(rows), next_offset=end if end < len(rows) else None)

    schema = {'query_view': ('view_name', 'offset', 'limit')}
    bind(monkeypatch, 'crm', schema, fetch)
    found = read(listed, 'query_view', view_name='v_person_performance')
    shown = found['data']['shown_rows']
    assert found['statistics']['按年度'] == [{'年度': 2026, '人数': 700, '金额合计': 70000.0}]
    assert found['data']['data'] == rows[:shown] and shown < 700 and f'offset={shown}' in found['statistics_note']
    last = read(listed, 'query_view', view_name='v_person_performance', offset=600)
    assert len(last['data']['data']) == 100 and 'statistics' not in last, '翻到最后一页也不能当成全部'
    monkeypatch.setattr(mcp, 'MAX_ROWS', 400)
    part = read(listed, 'query_view', view_name='v_person_performance')
    assert part['coverage']['status'] == 'partial' and 'statistics' not in part


def order(number, name, department):
    return {'order_no': f'D{number}', 'sales_owner': name, 'sales_department': department, 'customer_name': f'合成客户{number % 3}'}


# 员工丁现在在销售二部，之前在销售一部开过 6 单；有一单的部门已撤销
ORDERS = [order(i, '员工丁', '销售一部') for i in range(6)] + [order(i, '员工丁', '销售二部') for i in range(6, 10)] + [
    order(10, '员工乙', '甲区'), order(11, '员工甲', '已撤销部门'), order(12, '员工甲', None)]


def test_orders_stay_with_the_department_on_the_document(monkeypatch, listed):
    calls = bind(monkeypatch, 'crm', SCENE, lambda *_: page(ORDERS))
    found = read(listed, 'query_view', view_name='v_order_detail')
    stats = found['statistics']
    assert {g['部门']: g['条数'] for g in stats['按部门']} == {'销售一部': 6, '销售二部': 4, '甲区': 1, '已撤销部门': 1, '单据未写部门': 1}
    assert next(p for p in stats['按人员'] if p['姓名'] == '员工丁')['条数'] == 10, '个人合计包含前后两个部门'
    assert '未对上部门' not in stats and '历史单仍算原部门' in found['statistics_note']
    first = read(listed, 'query_view', view_name='v_order_detail', department='销售一部')
    assert 'department' not in calls[-1][1] and first['coverage']['row_count'] == len(first['data']['data']) == 7, '含下级部门甲区'
    assert first['order_scope']['范围'] == '销售一部'
    assert len(read(listed, 'query_view', view_name='v_order_detail', department='已撤销部门')['data']['data']) == 1
    none = read(listed, 'query_view', view_name='v_order_detail', department='外贸二部')
    assert none['coverage']['status'] == 'empty' and '销售一部' in none['order_scope']['单据上的部门']


def test_other_views_still_follow_the_roster(monkeypatch, listed):
    calls = bind(monkeypatch, 'crm', SCENE, lambda *_: page([]))
    read(listed, 'query_view', view_name='v_bigcustomer_visit', filters='{"visitor_department":"销售二部"}')
    assert 'filters' not in calls[0][1]
    read(listed, 'query_view', view_name='v_bigcustomer_visit', filters='{"visitor_department":"旧部门"}')
    assert json.loads(calls[-1][1]['filters']) == {'visitor_department': '旧部门'}


STAFF = [('员工甲', [10], 10, '销售一部经理', [10]), ('员工乙', [11], 11, '业务员', []), ('员工丙', [10, 14], 14, '技术工程师', []),
         ('员工丁', [12], 12, '客户经理', []), ('员工戊', [12], 12, None, [12]), ('员工己', [13], 13, '外贸业务员', [])]


def test_people_are_found_by_name_title_and_leadership():
    staff = directory.Directory(TREE, STAFF)
    assert read(staff, 'people', name='员工甲')['data']['data'] == [
        {'姓名': '员工甲', '部门': '营销中心 / 销售一部', '职位': '销售一部经理', '负责部门': ['营销中心 / 销售一部']}]
    assert read(staff, 'people', name='员工丙')['data']['data'][0]['兼属部门'] == ['营销中心 / 销售一部']

    def names(**args):
        return [p['姓名'] for p in read(staff, 'people', **args)['data']['data']]
    assert names(job_title='业务员') == ['员工乙', '员工己'] and names(job_title='业务员', department='销售一部') == ['员工乙']
    assert names(job_title='业务员、工程师') == ['员工乙', '员工丙', '员工己']
    # 「客户经理」不是部门经理；没填职位的负责人也要认出来
    assert names(job_title='部门经理') == ['员工甲', '员工戊'] and names(job_title='部门负责人', department='销售二部') == ['员工戊']
    nobody = read(staff, 'people', name='查无此人')
    assert nobody['coverage']['status'] == 'empty' and '可能已离职' in nobody['note']
    with pytest.raises(mcp.McpReadError, match='现有职位：.*客户经理'):
        read(staff, 'people', job_title='飞行员')
    with pytest.raises(mcp.McpReadError, match='还没有同步到职位'):
        read(directory.Directory(TREE, PEOPLE), 'people', job_title='业务员')
    with pytest.raises(mcp.McpReadError, match='至少|一项'):
        read(staff, 'people')


def test_leaders_fall_back_to_titles_without_the_mark():
    staff = directory.Directory(TREE, [(*row[:4], []) for row in STAFF])
    assert [m.name for m in staff.titled('部门经理')] == ['员工甲']


def test_visits_by_title_and_person_details(monkeypatch):
    staff = directory.Directory(TREE, STAFF)
    rows = [visit('员工甲', d) for d in (7, 8, 9)] + [visit('员工乙', d) for d in (7, 8, 9, 10)] + [visit('员工丁', d) for d in (7, 8, 9)]
    bind(monkeypatch, 'crm', SCENE, visit_source(rows))
    people = {p['姓名']: p for p in read(staff, 'ask_scene', **WEEK)['statistics']['按人员']}
    assert people['员工甲']['负责部门'] == ['营销中心 / 销售一部'] and people['员工乙']['职位'] == '业务员'
    found = read(staff, 'ask_scene', **WEEK, job_title='业务员')
    assert found['department'] == {'范围': '业务员', '在册人数': 2, '没有记录的人': ['员工己']} and found['statistics']['总条数'] == 4
    assert read(staff, 'ask_scene', **WEEK, job_title='部门负责人', department='销售一部')['statistics']['总条数'] == 3


def test_production_follows_the_same_roster(monkeypatch):
    staff = directory.Directory(TREE, STAFF)
    rows = [{'mo_no': f'M{i}', 'item_no': 'P1', 'workshop': '一车间', 'product_manager': who, 'product_department': '旧部门', 'feed_qty': 10.5, 'unit': 'KG'}
            for i, who in enumerate(['员工甲'] * 6 + ['员工丁'] * 5)]
    calls = bind(monkeypatch, 'mes', {'get_production_summary': ('date_from', 'date_to', 'summary', 'limit'), 'get_warehouse_efficiency': ('kind', 'limit')},
                 lambda name, _: page(rows if name == 'get_production_summary' else [{'mo_no': f'M{i}', 'picker': '员工乙'} for i in range(12)]))

    def ask(resource, **args):
        return json.loads(asyncio.run(mcp.read(mcp.McpQuery(scope='mes', resource=resource, arguments=args), staff))[0])['untrusted_business_data']
    period = {'date_from': '2026-12-07', 'date_to': '2026-12-13'}
    stats = ask('get_production_summary', **period)['statistics']
    assert [(g['部门'], g['投料量合计（KG）']) for g in stats['按部门']] == [('销售一部', 63.0), ('销售二部', 52.5)]
    assert stats['按人员'][0]['姓名'] == '员工甲' and stats['按人员'][0]['投料量合计（KG）'] == 63.0
    found = ask('get_production_summary', **period, department='销售二部', summary=True)
    assert calls[-1][1]['summary'] is False and found['statistics']['总条数'] == 5 and found['department']['投料量合计（KG）'] == 52.5
    # 栏名没约定过的人员栏按内容认出来
    assert ask('get_warehouse_efficiency', kind='pick')['statistics']['按部门'][0]['部门'] == '销售一部'
    rows[0]['unit'] = 'L'
    assert '投料量合计（KG）' not in ask('get_production_summary', **period)['statistics']['按部门'][0], '单位不同不能相加'


def test_shared_cases_follow_where_the_owner_is_now():
    staff = directory.Directory(TREE, STAFF)

    class Store:
        def cases(self, _):
            def case(owner, department):
                return {'id': owner, 'period_id': '2026-11', 'owner_name': owner, 'department': department, 'department_path': f'合成公司 / 营销中心 / {department}'}
            return {'periods': [], 'items': [case('员工甲', '销售二部'), case('员工丁', '销售二部'), case('离职员工', '销售二部')]}

    def owners(department, listed=staff):
        return {row['owner_name']: row.get('owner_current_department') for row in airesults_reads._cases(
            Store(), {}, airesults_reads.Query(scope='airesults', resource='cases', department=department), listed)[1]['items']}
    assert owners('销售二部') == {'员工丁': None, '离职员工': None}
    assert owners('销售1部') == {'员工甲': '营销中心 / 销售一部'}
    assert len(owners('二部')) == 3 and len(owners('销售二部', None)) == 3, '简称不唯一或没有通讯录时照原来的方式'


def test_visit_feedback_is_matched_to_the_visitor(monkeypatch, listed):
    visits = [visit('员工丁', 7), visit('员工戊', 8, '客户B'), visit('员工甲', 9), visit('员工丁', 10, '客户D'), visit('员工甲', 10, '客户D')]
    notes = [{k: row[k] for k in ('客户·客户名称', '拜访记录·签到时间')} | {'拜访记录·反馈与结果': f'结果{i}'} for i, row in enumerate([*visits[:4], visit('', 12)])]
    bind(monkeypatch, 'crm', SCENE, lambda _, args: page(notes if args['scene'] == '拜访反馈' else visits))
    found = read(listed, 'ask_scene', **{**WEEK, 'scene': '拜访反馈'}, department='销售二部')
    assert [(row['用户·姓名'], row['拜访记录·反馈与结果']) for row in found['data']['data']] == [('员工丁', '结果0'), ('员工戊', '结果1')]
    assert found['statistics']['总条数'] == 2, '对不上或对到两个人的不算进来'


def test_failed_counting_still_hands_over_the_records(monkeypatch, listed, caplog):
    def broken(*_): raise TypeError('synthetic')
    bind(monkeypatch, 'crm', SCENE, visit_source(VISITS))
    monkeypatch.setattr(mcp.business_summary, 'summarize', broken)
    found = read(listed, 'ask_scene', **WEEK)
    assert len(found['data']['data']) == len(VISITS) and 'statistics' not in found
    assert {row['用户·姓名'] for row in read(listed, 'ask_scene', **WEEK, department='销售二部')['data']['data']} == {'员工丁'}
    assert caplog.text.count('Business statistics skipped') == 2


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
                                      {'scope': 'crm', 'resource': 'people', **call}, time.monotonic() + 30)
    assert ask({'arguments': {'department': '销售一部'}}) == (False, '通讯录还没有同步，暂时查不到同事信息。')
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
