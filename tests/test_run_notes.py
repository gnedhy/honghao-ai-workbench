import json

from api import run_notes


def query(resource, **arguments):
    return {'scope': 'crm', 'resource': resource, 'arguments': arguments}


def result(rows, status='complete', **statistics):
    return json.dumps({'untrusted_business_data': {'coverage': {'status': status}, 'data': {'data': rows}, **({'statistics': statistics} if statistics else {})}}, ensure_ascii=False)


VISITS = query('ask_scene', scene='拜访', date_from='2026-12-07', date_to='2026-12-13')


def test_says_what_is_being_looked_up():
    assert run_notes.before(VISITS) == '我先查一下12月7日至13日的拜访记录。'
    assert run_notes.before(query('ask_scene', scene='拜访反馈'), True) == '我再查一下拜访反馈。'
    assert run_notes.before(query('query_view', view_name='v_person_performance', keyword='合成姓名')) == '我先查一下合成姓名的业绩数据。'
    assert run_notes.before(query('ask_scene', scene='拜访', date_from='2025-12-29', date_to='2026-01-04')) == '我先查一下2025年12月29日至2026年1月4日的拜访记录。'
    assert run_notes.step(VISITS) == '拜访记录'
    assert run_notes.step(query('query_view', view_name='v_bigcustomer_visit')) == '大客户数据'


def test_source_rows_name_the_system_the_subject_and_who():
    assert run_notes.source(query('query_performance', department='示例部门')) == ('CRM', '业绩数据', '示例部门')
    assert run_notes.source(query('ask_scene', scene='拜访', customer='样例包装材料科技（示例）股份有限公司示例分公司')) == ('CRM', '拜访记录', '样例包装材料科技（示例）股份有限公司示例分公司')
    assert run_notes.source(query('list_views')) == ('CRM', '可查内容目录', '')
    assert run_notes.source(query('query_view', view_name='v_new')) == ('CRM', '业务数据', '')


def test_catalogue_reads_and_odd_arguments_stay_quiet():
    for arguments in (query('list_scenes'), query('list_views'), query('describe_view', view_name='v'), None, '文字'):
        assert run_notes.step(arguments) == run_notes.before(arguments) == run_notes.after(arguments, result([{}])) == ''


def test_reports_only_what_was_really_found():
    rows = [{'a': 1}] * 34
    assert run_notes.after(VISITS, result(rows, 总条数=34, 客户数=12, 人数=5)) == '查到 34 条拜访记录，涉及 12 家客户、5 人。'
    assert run_notes.after(VISITS, result(rows[:3])) == '拜访记录已经查到。'
    assert run_notes.after(VISITS, result([])) == '这个范围里没有查到拜访记录。'
    assert run_notes.after(VISITS, result(rows, 'partial')) == '先查到了一部分拜访记录，还没有取全。'
    assert run_notes.after(VISITS, '查询参数无效') == ''
