"""Stage 20 A01-A08 review regression tests: W35 negation/correction/no-compare,
W33 explicit metric-substitution consent state, W31 future positive/visual/table guards,
and non-fact resource filtering in business_queried."""
import json
import time
from datetime import date
from uuid import uuid4

import pytest

from api import business_tools, query_governance as qg
from api.codex_runtime import CodexRuntime
from api.database import _one
from api.identity import IdentityStore
from api.postgres import transaction
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401
from tests.test_business_tools import business as business  # noqa: F401
from tests.test_business_tools import login, make_run, submit  # noqa: F401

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
    for k in [k for k, v in list(base.items()) if v is None]:
        base.pop(k)
    return base


# ---------------------------------------------------------------------------
# A01/A02 W35 function-level tests: five classes (affirmative, negated, question, stale, switch)
# ---------------------------------------------------------------------------

def test_a01_review_exact_case_dec_rejected_nov_allowed():
    text = '今年1月1日到15日，不要和去年12月全月比，改和去年11月全月比。'
    ok_dec, cleaned_dec, note_dec = qg.verify_user_base(_w35_args(), [text], today=TODAY)
    assert not ok_dec and 'user_requested_base' not in cleaned_dec and 'W35' in note_dec
    ok_nov, cleaned_nov, _ = qg.verify_user_base(
        _w35_args('2025-11-01', '2025-11-30'), [text], today=TODAY)
    assert ok_nov and cleaned_nov['compare_base_from'] == '2025-11-01'


@pytest.mark.parametrize('text,neg_b1,neg_b2', [
    ('今年1月1日到15日，不要和去年12月全月比', '2025-12-01', '2025-12-31'),
    ('今年1月1日到15日，别和去年12月比', '2025-12-01', '2025-12-31'),
    ('今年1月1日到15日，去年12月不比', '2025-12-01', '2025-12-31'),
    ('今年1月1日到15日，排除去年12月', '2025-12-01', '2025-12-31'),
    ('今年1月1日到15日，去年12月全月不用比', '2025-12-01', '2025-12-31'),
    ('今年1月1日到15日，不用和2025年12月比', '2025-12-01', '2025-12-31'),
])
def test_a01_negated_base_never_used_even_subwindows(text, neg_b1, neg_b2):
    assert not qg.verify_user_base(_w35_args(neg_b1, neg_b2), [text], today=TODAY)[0]
    # Sub-window inside negated full month also rejected
    assert not qg.verify_user_base(_w35_args('2025-12-05', '2025-12-12'), [text], today=TODAY)[0]


@pytest.mark.parametrize('text', [
    '和去年12月比吗？', '是和去年12月比还是11月比？', '是否和去年12月全月比',
])
def test_a01_question_base_not_treated_as_explicit_instruction(text):
    ok, _, note = qg.verify_user_base(_w35_args(), [text], today=TODAY)
    assert not ok and 'W35' in note


def test_a02_last_explicit_base_wins_on_multiple_switches():
    text = '今年1月1日到15日，先和去年12月比，不对，改和去年10月全月比，算了还是改和去年11月全月比'
    # Switch without month word still parses; verify unambiguous multi-switch with full months
    text2 = '今年1月1日到15日，先和去年12月全月比，不对，改和去年10月全月比，还是改和去年11月全月比'
    ok_dec, _, _ = qg.verify_user_base(_w35_args(), [text2], today=TODAY)
    ok_oct, _, _ = qg.verify_user_base(_w35_args('2025-10-01', '2025-10-31'), [text2], today=TODAY)
    ok_nov, _, _ = qg.verify_user_base(_w35_args('2025-11-01', '2025-11-30'), [text2], today=TODAY)
    assert ok_nov and not ok_dec and not ok_oct


def test_a02_stale_history_base_not_reused_in_new_question():
    hist = ['和去年12月全月比', '今年1月1日到15日销售净额多少']
    ok, cleaned, _ = qg.verify_user_base(_w35_args(), hist, today=TODAY)
    assert not ok and 'user_requested_base' not in cleaned
    # Pure confirmation '确认' inherits immediately preceding user turn
    ok_c, _, _ = qg.verify_user_base(_w35_args(), ['和去年12月全月比', '确认'], today=TODAY)
    assert ok_c
    # Trailing negation breaks pure-confirmation inheritance
    ok_n, _, _ = qg.verify_user_base(
        _w35_args(), ['和去年12月全月比', '确认，但是不要和去年12月比'], today=TODAY)
    assert not ok_n


def test_a02_no_compare_mode_blocks_any_compare_params():
    texts = ['今年1月1日到15日不用比了', '只查今年1月1日到15日，不要比较', '取消对比']
    for t in texts:
        # custom base
        ok1, _, note1 = qg.verify_user_base(_w35_args(), [t], today=TODAY)
        assert not ok1 and 'W35' in note1
        # non-custom compare
        ok2, _, _ = qg.verify_user_base(
            {'metric_id': 'sales_net', 'compare': 'prev', 'compare_granularity': 'MONTH'}, [t], today=TODAY)
        assert not ok2
        # clean no-compare call allowed
        ok3, _, _ = qg.verify_user_base({'metric_id': 'sales_net', 'compare': ''}, [t], today=TODAY)
        assert ok3


@pytest.mark.parametrize('kw,expected_sub', [
    ({'compare': 'yoy', 'compare_granularity': 'custom'}, 'W35'),
    ({'compare': 'both', 'compare_granularity': 'custom'}, 'W35'),
    ({'compare': '', 'compare_granularity': 'custom'}, 'W35'),
    ({'compare': 'custom'}, 'compare 参数不支持 custom'),
    ({'compare': 'prev', 'compare_granularity': 'MONTH', 'compare_base_from': '2025-12-01', 'compare_base_to': '2025-12-31'}, 'W35'),
    ({'compare': 'prev', 'compare_granularity': 'MONTH', 'user_requested_base': 'yes', 'compare_base_from': None, 'compare_base_to': None}, 'W35'),
    ({'user_requested_base': 'true'}, 'user_requested_base'),
    ({'user_requested_base': '1'}, 'user_requested_base'),
    ({'compare': 'yoy', 'compare_granularity': '', 'user_requested_base': 'yes'}, 'user_requested_base'),
    ({'compare': '', 'user_requested_base': 'yes', 'compare_base_from': None, 'compare_base_to': None, 'compare_granularity': ''}, 'W35'),
])
def test_a02_server_incompatible_param_combinations_rejected(kw, expected_sub):
    ok, cleaned, note = qg.verify_user_base(_w35_args(**kw), ['和去年12月全月比'], today=TODAY)
    assert not ok and 'user_requested_base' not in cleaned and expected_sub in note


def test_a02_month_day_prefix_not_misparsed_as_full_month():
    # 今年1月1日到15日 is current-period range, not a 2026-01 full-month base
    intent = qg.classify_user_base_intent('今年1月1日到15日，不要和去年12月全月比', TODAY)
    assert (date(2026, 1, 1), date(2026, 1, 31), 'full_month') not in intent['affirmative']
    assert intent['last_explicit_base'] is None


# --- A01/A02 business_tools.execute call-level tests (zero upstream MCP calls) ---

def _make_synthetic_run(settings, user, client, prompt):
    first = submit(client, content=prompt, mode='work')
    conv_id, task_id = first['conversation']['id'], first['task']['id']
    with transaction(settings.database_url) as db:
        row = db.execute(
            "SELECT id FROM conversation_messages WHERE conversation_id=%s AND role='user' ORDER BY created_at",
            (conv_id,)).fetchall()
        msg_id = row[-1][0]
    with transaction(settings.database_url, write=True) as db:
        context_id = str(uuid4())
        db.execute('INSERT INTO ai_contexts(id,owner_id,conversation_id,task_id,fingerprint) VALUES(%s,%s,%s,%s,%s)',
                   (context_id, user['id'], conv_id, task_id, 's20-a-test'))
        run = _one(db, """INSERT INTO task_runs(id,task_id,owner_id,input_message_id,conversation_id,context_id,status,phase,started_at,runtime_version)
            VALUES(%s,%s,%s,%s,%s,%s,'running','generating',now(),'synthetic') RETURNING *""",
            (str(uuid4()), task_id, user['id'], msg_id, conv_id, context_id))
    return run


@pytest.mark.parametrize('prompt,args,expect_ok_sub', [
    ('今年1月1日到15日，不要和去年12月全月比，改和去年11月全月比。', _w35_args(), '否定/排除'),
    ('今年1月1日到15日，不要和去年12月全月比，改和去年11月全月比。', _w35_args('2025-11-01', '2025-11-30'), None),
    ('今年1月1日到15日不用比了', _w35_args(), '不需要比较'),
    ('今年1月1日到15日不用比了', _w35_args(compare='prev', compare_granularity='MONTH', compare_base_from=None, compare_base_to=None, user_requested_base=None), '不需要比较'),
    ('和去年12月比吗？', _w35_args(), 'W35'),
    ('和去年12月全月比', _w35_args(compare='yoy'), '不兼容'),
    ('和去年12月全月比', _w35_args(user_requested_base='true'), 'user_requested_base'),
])
def test_a08_execute_call_level_blocks_before_upstream_mcp(business, monkeypatch, prompt, args, expect_ok_sub):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    IdentityStore(settings.database_url).update_user(user['id'], scope_levels=CRANT_LEVELS)
    login(client)
    monkeypatch.setattr(business_tools.mcp_business, 'enabled', lambda _: True)
    run = _make_synthetic_run(settings, user, client, prompt)
    controller = CodexRuntime(settings)
    calls = []

    async def fake_read(query, directory, introduce):
        calls.append(query.arguments)
        return '{}'

    monkeypatch.setattr(business_tools.mcp_business, 'read', fake_read)
    ok, out = business_tools.execute(
        controller, run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
        {'scope': 'crm', 'resource': 'ask_metric', 'arguments': args}, time.monotonic() + 30)
    if expect_ok_sub is None:
        # 11月 is allowed by W35; upstream fake_read returns '{}' so call may succeed or fail downstream of W35,
        # but must NOT be rejected by W35.
        assert 'W35' not in str(out)
    else:
        assert not ok and 'W35' in str(out) and expect_ok_sub in str(out) and calls == []


def test_a02_execute_auto_fills_omitted_compare_fields(business, monkeypatch):
    settings, client, _, user = business
    settings.module_modes.update(plugins='active', mcp='active')
    IdentityStore(settings.database_url).update_user(user['id'], scope_levels=CRANT_LEVELS)
    login(client)
    monkeypatch.setattr(business_tools.mcp_business, 'enabled', lambda _: True)
    run = _make_synthetic_run(settings, user, client, '和去年12月全月比')
    controller = CodexRuntime(settings)
    calls = []

    async def fake_read(query, directory, introduce):
        calls.append(dict(query.arguments))
        return '{}'

    monkeypatch.setattr(business_tools.mcp_business, 'read', fake_read)
    # Omitted compare and compare_granularity keys -> execute layer auto-fills prev+custom and passes W35
    raw_args = {'metric_id': 'sales_net', 'period_from': '2026-01-01', 'period_to': '2026-01-15',
                'compare_base_from': '2025-12-01', 'compare_base_to': '2025-12-31', 'user_requested_base': 'yes'}
    ok, out = business_tools.execute(
        controller, run, {'mcp_tools': True, 'model': 'deepseek-flash'}, 'business_query',
        {'scope': 'crm', 'resource': 'ask_metric', 'arguments': raw_args}, time.monotonic() + 30)
    assert 'W35' not in str(out) and len(calls) == 1
    assert calls[0]['compare'] == 'prev' and calls[0]['compare_granularity'] == 'custom'


# ---------------------------------------------------------------------------
# A03/A04 metric substitution consent state & binding
# ---------------------------------------------------------------------------

@pytest.mark.parametrize('text,expected,status', [
    ('同意改用毛额', True, 'granted'),
    ('不同意改用出库毛额', False, 'denied'),
    ('不可以用毛额替代', False, 'denied'),
    ('不可以用净额替代', False, 'denied'),
    ('可以告诉我为什么不能用毛额吗', False, 'question'),
    ('为什么不用出库毛额？', False, 'question'),
    ('是不是该改用毛额？', False, 'question'),
    ('改用毛额行不行', False, 'question'),
])
def test_a03_review_consent_regex_regressions(text, expected, status):
    target = 'sales_net' if '净额' in text and '毛额' not in text else 'gross'
    state = qg.metric_substitution_consent(text, origin_metric='order_amount', target_key=target)
    assert state['granted'] is expected and state['status'] == status
    assert state['origin_metric'] == 'order_amount' and state['target_metric'] == target
    assert state['turn_ref'] == 'current_input_text'


def test_a04_binding_origin_target_turn_and_pure_confirmation():
    # Pure confirmation binds only to unique single target in immediately preceding assistant proposal
    ok_pure = qg.metric_substitution_consent('同意', target_key='gross', assistant_proposal='订单金额本币缺失，建议改用出库毛额口径比较，是否同意？')
    assert ok_pure['granted'] and ok_pure['target_metric'] == 'gross'
    # Proposal ambiguous (two metrics) -> not granted
    assert not qg.metric_substitution_consent('同意', target_key='gross', assistant_proposal='可以用出库毛额或销售净额吗？')['granted']
    # Proposal for net, model queried gross -> not granted
    assert not qg.metric_substitution_consent('同意', target_key='gross', assistant_proposal='是否改用销售净额？')['granted']
    # Consent to net does not authorize gross substitution
    assert not qg.metric_substitution_consent('同意改用销售净额', target_key='gross')['granted']
    assert qg.metric_substitution_consent('同意改用销售净额', target_key='sales_net')['granted']


class _SubFakeDB:
    def __init__(self, events, biz_resources=('ask_metric',), user_msgs=None, assistant_last=''):
        self.events = events
        self.biz_resources = list(biz_resources)
        self.user_msgs = user_msgs or []
        self.assistant_last = assistant_last

    def execute(self, sql, params=None):
        outer = self

        class _Cur:
            def fetchone(self_inner):
                if 'ai_business_queries' in sql:
                    non_fact = set(qg.NON_FACT_RESOURCE_NAMES)
                    cnt = sum(1 for r in outer.biz_resources if r not in non_fact)
                    return (cnt,)
                if "role='assistant'" in sql:
                    return (outer.assistant_last,) if outer.assistant_last else None
                return (0,)

            def fetchall(self_inner):
                if 'ai_run_events' in sql:
                    if params and len(params) == 2:
                        return []
                    return [(e,) for e in outer.events]
                if 'conversation_messages' in sql:
                    return [(t,) for t in outer.user_msgs]
                return []

        return _Cur()


def _progress_ev(resource, arguments, data):
    detail = json.dumps({'resource': resource, 'arguments': arguments}, ensure_ascii=False) + ' ' + json.dumps(
        {'untrusted_business_data': {'data': data}}, ensure_ascii=False)
    return {'text': '已查询业务数据', 'kind': 'tool', 'detail': detail}


def _sub_events(target='gross'):
    ev = [
        _progress_ev('ask_metric', {'metric_id': 'order_amount'}, {'amount': None, 'local_amount_complete': False, 'coverage': {'currency_blank_ratio': 0.95}}),
    ]
    if target == 'gross':
        ev.append(_progress_ev('query_performance', {'date_from': '2026-04-01', 'date_to': '2026-05-31', 'compare': 'prev'},
                               {'amount': 123, 'comparison': [{'growth_rate_percent': -25.49}]}))
    else:
        ev.append(_progress_ev('ask_metric', {'metric_id': target}, {'amount': 123, 'growth_rate_percent': -25.49}))
    return ev


@pytest.mark.parametrize('user_text,target,should_block', [
    ('不同意改用出库毛额', 'gross', True),
    ('可以告诉我为什么不能用毛额吗', 'gross', True),
    ('可以改用毛额吗？', 'gross', True),
    ('同意改用出库毛额', 'gross', False),
    ('同意改用销售净额', 'gross', True),   # target mismatch
    ('同意改用销售净额', 'sales_net', False),
    ('同意改用出库毛额', 'sales_net', True),  # switched target not consented
])
def test_a04_guard_for_finish_end_to_end_binding(user_text, target, should_block):
    db = _SubFakeDB(_sub_events(target))
    bq, g, fq = qg.guard_for_finish_from_events(db, 'run1', 'conv1', user_text)
    assert bq
    assert bool(g and g.get('metric_substitution_block')) is should_block
    if should_block:
        assert g['metric_substitution_state']['granted'] is False
        text = '出库毛额口径 5 月环比下降 25.49%。\n```visual ocean\nk1 = Kpi("环比", "-25.49%", {change: -25.49, tone: "bad"})\n```'
        out, rep = qg.apply_finish_guard(text, business_queried=bq, guard=g, future_question=fq)
        assert '25.49' not in out and 'change:' not in out
    else:
        assert g is None or not g.get('metric_substitution_block')


def test_a04_pure_consent_binds_previous_assistant_proposal_turn():
    db = _SubFakeDB(_sub_events('gross'), assistant_last='订单金额本币缺失，建议改用出库毛额比较，是否同意？')
    _, g_ok, _ = qg.guard_for_finish_from_events(db, 'run1', 'conv1', '同意')
    assert g_ok is None or not g_ok.get('metric_substitution_block')
    # Previous turn user had consented, but current turn is a brand-new non-confirmation question -> not inherited
    db2 = _SubFakeDB(_sub_events('gross'), user_msgs=['同意改用出库毛额'], assistant_last='')
    _, g_stale, _ = qg.guard_for_finish_from_events(db2, 'run1', 'conv1', '再帮我看看五月的订单金额')
    assert g_stale and g_stale.get('metric_substitution_block')


def test_a05_non_fact_resources_do_not_set_business_queried():
    for resources in (['read_topic'], ['tools', 'list_views', 'describe_view', 'resolve_product'], []):
        db = _SubFakeDB([], biz_resources=resources)
        bq, _, _ = qg.guard_for_finish_from_events(db, 'run1', 'conv1', '明天的销售额是多少')
        assert bq is False
    db_biz = _SubFakeDB([], biz_resources=['read_topic', 'ask_metric'])
    bq_biz, _, _ = qg.guard_for_finish_from_events(db_biz, 'run1', 'conv1', '明天的销售额是多少')
    assert bq_biz is True


# ---------------------------------------------------------------------------
# A05/A06 future positive/negative/quantity/rank claims + KPI/table protection
# ---------------------------------------------------------------------------

@pytest.mark.parametrize('sentence', [
    '明天销售额为123456元',
    '2027年1月销售净额共计35万元，出库12单',
    '销售额为0',
    '明天预计没有订单',
    '明天销售净额为-8500元',
    '2027年1月出库量为1520件',
    '明天预计新签订单35单',
    '明天华东区销售额排名第1',
    '2027年1月销售净额环比下降15.6%',
])
def test_a05_unverified_future_numeric_claims_blocked(sentence):
    assert qg.is_unverified_future_claim_sentence(sentence)
    out, rep = qg.apply_finish_guard(sentence + '。', business_queried=False, guard=None, future_question=True)
    assert sentence not in out and rep['future_assertion_removed'] >= 1 and '未完成业务系统实查' in out


@pytest.mark.parametrize('sentence', [
    '假设明天销售额为123456元，则日均约8232元',
    '如果2027年1月销售净额达到35万元，则增长目标为35万元',
    '目标是2027年1月出库500单',
    '考核目标：2027年1月排名第1',
    '你提供的数字是明天销售额123456元，按此试算如下',
    '示例：假设销售额为10万元',
])
def test_a05_hypothesis_target_user_given_numbers_preserved(sentence):
    assert not qg.is_unverified_future_claim_sentence(sentence)
    out, rep = qg.apply_finish_guard(sentence, business_queried=False, guard=None, future_question=True)
    assert out == sentence and rep['future_assertion_removed'] == 0


def test_a06_future_visual_and_table_blocks_removed_unless_queried():
    text = (
        '明天各区域销售情况如下：\n\n'
        '| 区域 | 销售额 | 单数 |\n| --- | --- | --- |\n| 华东 | 123456 | 12 |\n\n'
        '总结：明天合计销售额 123456 元。\n'
        '```visual ocean\nroot = Kpis([k1])\nk1 = Kpi("明天销售额", "123456", {change: 12.5})\n```\n'
    )
    out, rep = qg.apply_finish_guard(text, business_queried=False, guard=None, future_question=True)
    assert '123456' not in out and 'Kpi(' not in out
    assert rep['future_visual_blocks_removed'] == 1 and rep['future_table_rows_removed'] >= 3
    # Once actually queried, output unchanged byte-for-byte
    out_q, rep_q = qg.apply_finish_guard(text, business_queried=True, guard=None, future_question=True)
    assert out_q == text and not any(rep_q.values())
