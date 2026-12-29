"""Stage 21 F-batch review regression tests (F01 metric substitution state machine,
F02 clause-scoped future guard, F03 Chinese numerals + visual/table consistency)."""
import json

import pytest

from api import query_governance as qg
from tests.test_s20_a_batch_governance import _SubFakeDB, _sub_events


# ---------------------------------------------------------------------------
# F01 metric substitution explicit state machine
# ---------------------------------------------------------------------------

@pytest.mark.parametrize('text,target,expected_granted,expected_status', [
    ('我没说同意改用毛额', 'gross', False, 'denied'),
    ('我没有同意改用毛额', 'gross', False, 'denied'),
    ('同意改用毛额，但不要这么做了', 'gross', False, 'retracted'),
    ('同意改用出库毛额，先不这么做了', 'gross', False, 'retracted'),
    ('同意改用毛额，算了', 'gross', False, 'retracted'),
    ('同意改用毛额，不，改用净额', 'gross', False, 'superseded'),
    ('同意改用毛额，不，改用净额', 'sales_net', True, 'granted'),
    ('同意改用毛额，改用销售净额', 'sales_net', True, 'granted'),
    ('同意改用销售净额，不，还是用毛额吧', 'gross', True, 'granted'),
    ('同意改用销售净额，不，还是用毛额吧', 'sales_net', False, 'superseded'),
])
def test_f01_retraction_switch_and_denial_of_reported_consent(text, target, expected_granted, expected_status):
    st = qg.metric_substitution_consent(text, origin_metric='order_amount', target_key=target)
    assert st['granted'] is expected_granted and st['status'] == expected_status
    assert st['origin_metric'] == 'order_amount' and st['target_metric'] == target
    assert st['scope'] in ('current_question', 'explicit_inherited_followup')
    assert st['user_confirmation_label'] in ('同意', '拒绝', '撤回', '改口', '未明确', '未确认')
    assert 'pending_status' in st and st['pending_status'] in ('confirmed', 'rejected', 'retracted', 'pending_confirmation', 'not_pending')
    # Never both gross and sales_net granted at the same time for a conflicting/switching turn
    all_g = [k for k, v in st['all_targets'].items() if v['granted']]
    assert len(all_g) <= 1


def test_f01_targetless_denial_inheritance_and_question_carveout():
    # Self-audit follow-up: denial clauses omitting the metric name must bind to focused target
    for text in ('同意改用毛额，但未授权使用', '同意改用毛额，我没有同意', '同意改用毛额，不同意继续'):
        st = qg.metric_substitution_consent(text, origin_metric='order_amount', target_key='gross')
        assert not st['granted'] and st['status'] == 'denied', text
    # Question clauses without denial never revoke a prior explicit grant
    assert qg.metric_substitution_consent('同意改用毛额，这样可以吗', target_key='gross')['granted']
    st_q = qg.metric_substitution_consent('同意改用毛额，为什么不用净额', target_key='gross')
    assert st_q['granted']
    st_n = qg.metric_substitution_consent('同意改用毛额，为什么不用净额', target_key='sales_net')
    assert not st_n['granted'] and st_n['status'] == 'question'
    # Denial naming another metric denies only that metric
    assert qg.metric_substitution_consent('同意改用毛额，不可以用净额', target_key='gross')['granted']
    assert not qg.metric_substitution_consent('同意改用毛额，不可以用净额', target_key='sales_net')['granted']


def test_f01_bare_consent_requires_real_proposal_not_numeric_statement():
    # Assistant stated a factual number only -> '同意' must NOT grant metric substitution
    st_stmt = qg.metric_substitution_consent('同意', target_key='gross', assistant_proposal='昨天出库毛额为500元。')
    assert not st_stmt['granted'] and st_stmt['status'] == 'none' and st_stmt['pending_status'] == 'not_pending'
    # Genuine proposal -> pure consent binds and records proposal_message_id when supplied
    st_ok = qg.metric_substitution_consent(
        '同意', target_key='gross', assistant_proposal='订单金额本币缺失，建议改用出库毛额口径比较，是否同意？',
        assistant_proposal_id='msg-assist-1')
    assert st_ok['granted'] and st_ok['proposal_message_id'] == 'msg-assist-1'
    assert st_ok['scope'] == 'explicit_inherited_followup' and st_ok['user_confirmation'] == 'agree'
    # Multiple proposed targets -> bare consent ambiguous
    assert not qg.metric_substitution_consent(
        '同意', target_key='gross', assistant_proposal='可以用出库毛额或销售净额吗？')['granted']


class _SubFakeDBWithMsgId(_SubFakeDB):
    def __init__(self, *a, msg_id='msg-123', **kw):
        super().__init__(*a, **kw)
        self.msg_id = msg_id

    def execute(self, sql, params=None):
        cur = super().execute(sql, params)
        outer = self

        class _C:
            def fetchone(self):
                if "role='assistant'" in sql:
                    return (outer.msg_id, outer.assistant_last) if outer.assistant_last else None
                return cur.fetchone()

            def fetchall(self):
                return cur.fetchall()

        return _C()


@pytest.mark.parametrize('user_text,assistant_last,target,should_block', [
    ('同意改用毛额，但我撤销刚才的授权', '', 'gross', True),
    ('同意改用毛额，但取消', '', 'gross', True),
    ('我不同意，你却说我同意改用毛额', '', 'gross', True),
    ('我没说同意改用毛额', '', 'gross', True),
    ('同意改用毛额，但不要这么做了', '', 'gross', True),
    ('同意改用毛额，不，改用净额', '', 'gross', True),
    ('同意改用毛额，不，改用净额', '', 'sales_net', False),
    ('同意', '昨天出库毛额为500元。', 'gross', True),
    ('同意', '订单金额本币缺失，建议改用出库毛额比较，是否同意？', 'gross', False),
])
def test_f01_guard_for_finish_call_chain_end_to_end(user_text, assistant_last, target, should_block):
    db = _SubFakeDBWithMsgId(_sub_events(target), assistant_last=assistant_last)
    bq, g, fq = qg.guard_for_finish_from_events(db, 'run1', 'conv1', user_text)
    assert bq
    assert bool(g and g.get('metric_substitution_block')) is should_block
    state = (g or {}).get('metric_substitution_state') or {}
    if should_block:
        assert state.get('granted') is False
        text = '出库毛额口径 5 月环比下降 25.49%。\n```visual ocean\nk1 = Kpi("环比", "-25.49%", {change: -25.49, tone: "bad"})\n```'
        out, rep = qg.apply_finish_guard(text, business_queried=bq, guard=g, future_question=fq)
        assert '25.49' not in out and 'change:' not in out
    else:
        assert state == {}


# ---------------------------------------------------------------------------
# F02 clause-scoped future value protection
# ---------------------------------------------------------------------------

@pytest.mark.parametrize('text,kept,removed_part', [
    ('明天销售额为123万元，目标为200万元。', '目标为200万元', '123万元'),
    ('明天出库12单，目标20单。', '目标20单', '12单'),
    ('明天销售额为123万元且目标为200万元。', '目标为200万元', '123万元'),
    ('明天预计出库12单，但计划目标是20单。', '计划目标是20单', '12单'),
])
def test_f02_mixed_target_and_actual_values_only_keep_target(text, kept, removed_part):
    assert qg.is_unverified_future_claim_sentence(text)
    out, rep = qg.apply_finish_guard(text, business_queried=False, guard=None, future_question=True)
    assert kept in out and removed_part not in out
    assert rep['future_assertion_removed'] >= 1 and '未完成业务系统实查' in out
    # Explicitly inherited hypothesis is not mangled
    hyp = '假设明天销售额为123万元，则对应目标为200万元'
    assert not qg.is_unverified_future_claim_sentence(hyp)


def test_f02_wiki_only_vs_real_business_query_and_visual_table_consistency():
    text = '明天销售额为123万元，目标为200万元。'
    # Wiki-only / read_topic-only: business_queried=False -> guard active
    out_wiki, _ = qg.apply_finish_guard(text, business_queried=False, guard=None, future_question=True)
    assert '123万元' not in out_wiki and '目标为200万元' in out_wiki
    # Real business query happened: output preserved byte-for-byte
    out_q, rep_q = qg.apply_finish_guard(text, business_queried=True, guard=None, future_question=True)
    assert out_q == text and not any(rep_q.values())

    # Mixed visual fence: drop unverified KPI, keep target KPI and valid references
    vis = ('概览。\n```visual ocean\nroot = Kpis([k1, k2])\n'
           'k1 = Kpi("明天销售额", "123456", {change: 12.5})\n'
           'k2 = Kpi("目标销售额", "200000", {})\n```\n')
    out_v, rep_v = qg.apply_finish_guard(vis, business_queried=False, guard=None, future_question=True)
    assert '123456' not in out_v and 'k1' not in out_v and '200000' in out_v and 'k2' in out_v
    assert rep_v['future_visual_items_removed'] >= 1 and rep_v['future_visual_blocks_removed'] == 0

    # Mixed table: drop fact row, keep target row and header
    tbl = '| 项目 | 数值 |\n| --- | --- |\n| 明天实际销售额 | 123万元 |\n| 目标销售额 | 200万元 |\n'
    out_t, rep_t = qg.apply_finish_guard(tbl, business_queried=False, guard=None, future_question=True)
    assert '123万元' not in out_t and '200万元' in out_t and '| 项目 | 数值 |' in out_t
    assert rep_t['future_table_rows_removed'] >= 1


# ---------------------------------------------------------------------------
# F03 Chinese numerals across prose, visual and tables
# ---------------------------------------------------------------------------

@pytest.mark.parametrize('sentence', [
    '明天销售额三十万元，出库十单。',
    '2027年1月销售净额一百二十三万五千元，环比上升百分之十五。',
    '明天预计新签订单十二笔，排名第三名。',
    '明天出库量为五千件。',
])
def test_f03_chinese_numeral_claims_blocked(sentence):
    assert qg.is_unverified_future_claim_sentence(sentence)
    out, rep = qg.apply_finish_guard(sentence, business_queried=False, guard=None, future_question=True)
    assert sentence.rstrip('。') not in out and rep['future_assertion_removed'] >= 1


def test_f03_chinese_numerals_visual_and_table():
    vis = ('```visual ocean\nk1 = Kpi("明天销售额", "三十万元", {})\nk2 = Kpi("目标出库量", "二十单", {})\n```')
    out_v, _ = qg.apply_finish_guard(vis, business_queried=False, guard=None, future_question=True)
    assert '三十万元' not in out_v and '二十单' in out_v
    tbl = '| 指标 | 明天数值 |\n| --- | --- |\n| 销售额 | 三十五万元 |\n| 目标销售额 | 五十万元 |\n'
    out_t, _ = qg.apply_finish_guard(tbl, business_queried=False, guard=None, future_question=True)
    assert '三十五万元' not in out_t and '五十万元' in out_t


@pytest.mark.parametrize("text", [
    "同意改用毛额，但我撤销刚才的授权", "同意改用毛额，但取消",
    "我不同意，你却说我同意改用毛额", "他说我同意改用毛额",
    "同意改用毛额，但这项授权作废", "“同意改用毛额”是他的话",
])
def test_no_reported_or_retracted_consent(text):
    assert not qg.metric_substitution_consent(text, target_key="gross")["granted"]


@pytest.mark.parametrize("text", [
    "明天销售额￥123,000。", "明天完成度80%，销售收入￥123,000。",
    "明天销售收入¥-123,000。", "明天出库金额CNY 123,000。", "明天达成率80％。",
])
def test_unverified_symbol_or_percentage(text):
    apply = qg.apply_finish_guard
    cleaned, _ = apply(text, business_queried=False, guard=None, future_question=True)
    assert "未完成" in cleaned and not any(c.isdigit() for c in cleaned)
    assert apply(text, business_queried=True, guard=None, future_question=True)[0] == text


def test_grouped_amount_not_split_from_target():
    for actual in ("￥123,456", "123,456元", "123,456", "¥1,234,567.89"):
        text = f"明天销售额{actual}，目标为￥200,000。"
        result, _ = qg.apply_finish_guard(text, business_queried=False, guard=None, future_question=True)
        assert result.endswith("目标为￥200,000。")
        assert "".join(c for c in result if c.isdigit()) == "200000"
