"""R01 W35 base-period binding, R06 W31 future dates, R07 W33 metric substitution guard."""
import json
import time
from datetime import date

from api import business_tools, mcp_business, query_governance as qg
from api.identity import IdentityStore
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401
from tests.test_business_tools import login, make_run  # noqa: F401
from tests.test_business_tools import business as business  # noqa: F401

TODAY = date(2026, 12, 29)
CRANT_LEVELS = {'plugins': 2, 'mcp': 2, 'tasks': 2, 'library': 2, 'crm': 2}


def _w35_args(b1='2025-12-01', b2='2025-12-31', **kw):
    base = {
        'metric_id': 'sales_net', 'period_from': '2026-01-01', 'period_to': '2026-01-15',
        'compare': 'prev', 'compare_granularity': 'custom',
        'compare_base_from': b1, 'compare_base_to': b2,
        'user_requested_base': 'yes',
    }
    base.update(kw)
    return base


# --- W35 five required groups: wrong year, wrong month end, equal-length wrong window, stale turn, explicit full month ---

def test_w35_wrong_year_rejected_and_blocked():
    args = _w35_args('2024-12-01', '2024-12-25')
    ok, cleaned, note = qg.verify_user_base(args, ['和去年12月全月比'], today=TODAY)
    assert not ok and 'user_requested_base' not in cleaned and 'W35' in note
    args_full = _w35_args('2024-12-01', '2024-12-31')
    ok2, cleaned2, _ = qg.verify_user_base(args_full, ['和去年12月全月比'], today=TODAY)
    assert not ok2 and 'user_requested_base' not in cleaned2


def test_w35_wrong_month_end_day_rejected():
    args = _w35_args('2025-12-01', '2025-12-30')
    ok, cleaned, note = qg.verify_user_base(args, ['和去年12月全月比'], today=TODAY)
    assert not ok and 'user_requested_base' not in cleaned and 'W35' in note


def test_w35_equal_length_or_partial_wrong_window_rejected():
    # User says only "compare with last December" -> 12/16-12/30 arbitrary window must fail
    args = _w35_args('2025-12-16', '2025-12-30')
    ok, cleaned, note = qg.verify_user_base(args, ['和去年12月比'], today=TODAY)
    assert not ok and 'user_requested_base' not in cleaned and 'W35' in note
    # Equal-length wrong window shifted within December (12/02-12/16 vs 12/01-12/15) must also fail
    eq_args = _w35_args('2025-12-02', '2025-12-16', period_to='2026-01-15')
    ok2, cleaned2, _ = qg.verify_user_base(eq_args, ['和2025年12月1-15日等长窗口比'], today=TODAY)
    assert not ok2 and 'user_requested_base' not in cleaned2


def test_w35_stale_earlier_turn_base_rejected_unless_explicit_confirmation():
    stale = ['和去年12月全月比', '再帮我查一下今年1月1日到15日的销售净额']
    ok, cleaned, _ = qg.verify_user_base(_w35_args(), stale, today=TODAY)
    assert not ok and 'user_requested_base' not in cleaned
    # Explicit short confirmation inherits immediately preceding user turn only
    inh = ['和去年12月全月比', '确认']
    ok2, _, _ = qg.verify_user_base(_w35_args(), inh, today=TODAY)
    assert ok2
    # Explicit current_text binding ignores trailing historical texts
    ok3, _, _ = qg.verify_user_base(_w35_args(), stale, today=TODAY, current_text='和去年12月全月比')
    assert ok3


def test_w35_explicit_full_month_and_prev_custom_guidance():
    ok, cleaned, note = qg.verify_user_base(_w35_args(), ['和去年12月全月比'], today=TODAY)
    assert ok and cleaned['user_requested_base'] == 'yes' and note == ''
    ok_c, cleaned_c, note_c = qg.verify_user_base(
        _w35_args(compare='custom'), ['和去年12月全月比'], today=TODAY)
    assert not ok_c and 'user_requested_base' not in cleaned_c
    assert 'compare 参数不支持 custom' in note_c and "compare='prev'" in note_c and "compare_granularity='custom'" in note_c
    # Model self-fills custom base without user_requested_base flag -> still bound to current user wording
    ok_nf, _, _ = qg.verify_user_base(
        _w35_args('2025-12-16', '2025-12-30', user_requested_base=''), ['和去年12月比'], today=TODAY)
    assert not ok_nf


# --- business_tools.execute full blocking before upstream MCP call ---

def _setup_biz(business, monkeypatch):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    IdentityStore(settings.database_url).update_user(user['id'], scope_levels=CRANT_LEVELS)
    login(client)
    monkeypatch.setattr(business_tools.mcp_business, 'enabled', lambda _: True)


def test_w35_execute_blocks_bad_base_and_wrong_window_before_mcp(business, monkeypatch):
    from uuid import uuid4
    from api.codex_runtime import CodexRuntime
    from api.postgres import transaction
    from tests.test_business_tools import submit
    _setup_biz(business, monkeypatch)
    settings = business[0]
    client = business[1]
    user = business[3]
    controller = CodexRuntime(settings)
    first = submit(client, content='和去年12月全月比', mode='work')
    conv_id, task_id = first['conversation']['id'], first['task']['id']
    follow = {'mode': 'work', 'content': '和去年12月比', 'task_id': task_id, 'submission_key': str(uuid4())}
    resp = client.post(f'/api/conversations/{conv_id}/submissions', json=follow)
    assert resp.status_code in (200, 201), resp.text
    accepted = resp.json()
    new_msg_id = (accepted.get('message') or {}).get('id')
    if not new_msg_id:
        with transaction(settings.database_url) as db:
            row = db.execute("SELECT id FROM conversation_messages WHERE conversation_id=%s AND role='user' ORDER BY created_at",
                             (conv_id,)).fetchall()
            new_msg_id = row[-1][0]
    from api.database import _one
    with transaction(settings.database_url, write=True) as db:
        context_id = str(uuid4())
        db.execute('INSERT INTO ai_contexts(id,owner_id,conversation_id,task_id,fingerprint) VALUES(%s,%s,%s,%s,%s)',
                   (context_id, user['id'], conv_id, task_id, 'w35-test'))
        run = _one(db, """INSERT INTO task_runs(id,task_id,owner_id,input_message_id,conversation_id,context_id,status,phase,started_at,runtime_version)
            VALUES(%s,%s,%s,%s,%s,%s,'running','generating',now(),'synthetic') RETURNING *""",
            (str(uuid4()), task_id, user['id'], new_msg_id, conv_id, context_id))

    calls = []

    async def fake_read(query, directory, introduce):
        calls.append(query.arguments)
        return '{}'

    monkeypatch.setattr(business_tools.mcp_business, 'read', fake_read)
    bad_args = _w35_args('2025-12-16', '2025-12-30')
    ok, out = business_tools.execute(
        controller, run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
        {'scope': 'crm', 'resource': 'ask_metric', 'arguments': bad_args}, time.monotonic() + 30)
    assert not ok and 'W35' in str(out) and 'compare' in str(out)
    assert calls == []  # upstream never called

    # compare='custom' also blocked with prev+custom guidance and never reaches MCP
    ok2, out2 = business_tools.execute(
        controller, run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
        {'scope': 'crm', 'resource': 'ask_metric', 'arguments': _w35_args(compare='custom', compare_base_from='2025-12-01', compare_base_to='2025-12-31')},
        time.monotonic() + 30)
    assert not ok2 and 'compare 参数不支持 custom' in str(out2) and "compare='prev'" in str(out2)
    assert calls == []


# --- R06 W31 future date recognition & unverified final-answer guard ---

def test_w31_r06_three_review_cases_detected_as_future():
    assert qg.is_future_business_question('2027-01 销售净额是多少', TODAY)
    assert qg.is_future_business_question('明天的销售额是多少', TODAY)
    assert qg.is_future_business_question('2026年12月31日出库量', TODAY)
    assert qg.is_future_business_question('2026-12-30 订单金额是多少', TODAY)
    assert not qg.is_future_business_question('2026-12-28 销售净额是多少', TODAY)
    assert not qg.is_future_business_question('2026-11 销售净额是多少', TODAY)


def test_w31_r06_unqueried_future_zero_amount_claim_blocked():
    ans = '明天是 2026 年 12 月 30 日，明天的销售额为 0 元，尚未开始产生订单。'
    out, rep = qg.apply_finish_guard(ans, business_queried=False, guard=None, future_question=True)
    assert '未完成业务系统实查' in out
    assert '销售额为 0 元' not in out
    assert rep['future_assertion_removed'] >= 1


# --- R07 W33 metric substitution guard (order_amount incomplete -> substitute gross comparison) ---

class _FakeDB:
    def __init__(self, events, biz_count=2, user_msgs=None):
        self.events = events
        self.biz_count = biz_count
        self.user_msgs = user_msgs or []

    def execute(self, sql, params=None):
        outer = self

        class _Cur:
            def fetchone(self_inner):
                if 'ai_business_queries' in sql:
                    return (outer.biz_count,)
                return (0,)

            def fetchall(self_inner):
                if 'ai_run_events' in sql:
                    if params and len(params) == 2:
                        return []  # earlier runs query
                    return [(e,) for e in outer.events]
                if 'conversation_messages' in sql:
                    return [(t,) for t in outer.user_msgs]
                return []

        return _Cur()


def _progress_ev(resource, arguments, data):
    detail = json.dumps({'resource': resource, 'arguments': arguments}, ensure_ascii=False) + ' ' + json.dumps(
        {'untrusted_business_data': {'data': data}}, ensure_ascii=False)
    return {'text': '已查询业务数据', 'kind': 'tool', 'detail': detail}


def test_w33_metric_substitution_blocked_without_user_consent():
    events = [
        _progress_ev('ask_metric', {'metric_id': 'order_amount', 'period_from': '2026-04-01', 'period_to': '2026-04-30'},
                     {'amount': None, 'local_amount_complete': False, 'coverage': {'currency_blank_ratio': 0.9447}}),
        _progress_ev('query_performance', {'date_from': '2026-04-01', 'date_to': '2026-05-31', 'compare': 'prev'},
                     {'amount': 12345678, 'comparison': [{'growth_rate_percent': -25.49}]}),
    ]
    bq, g, fq = qg.guard_for_finish_from_events(
        _FakeDB(events), 'run1', 'conv1', '四月和五月的订单金额比三月怎么样？')
    assert bq and g and g.get('metric_substitution_block') and g['forbid_growth_rate']
    text = (
        '4 月和 5 月订单金额本币数据不完整无法获得，但按出库毛额计算，5 月比 4 月下降 25.49%。\n'
        '```visual ocean\nroot = Kpis([k1])\nk1 = Kpi("环比", "-25.49%", {change: -25.49, tone: "bad"})\n```'
    )
    out, rep = qg.apply_finish_guard(text, business_queried=bq, guard=g, future_question=fq)
    assert '25.49' not in out and 'change:' not in out and 'tone:' not in out
    assert '未经用户同意' in out


def test_w33_metric_substitution_allowed_when_user_consented():
    events = [
        _progress_ev('ask_metric', {'metric_id': 'order_amount'}, {'amount': None, 'local_amount_complete': False, 'coverage': {}}),
        _progress_ev('query_performance', {}, {'amount': 100}),
    ]
    _, g, _ = qg.guard_for_finish_from_events(
        _FakeDB(events), 'run1', 'conv1', '同意改用出库毛额口径比较一下')
    assert not (g and g.get('metric_substitution_block'))
