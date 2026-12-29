"""W31-W35 query governance offline tests (pure rules + MCP adapter metadata)."""
import asyncio
import json
from contextlib import asynccontextmanager
from datetime import date
from types import SimpleNamespace

from api import codex_runtime, query_governance as qg
from api import mcp_business as mcp
from api import reply_visuals


def _bind(monkeypatch, payload, resource_name='ask_metric'):
    class Session:
        async def initialize(self):
            return SimpleNamespace(instructions='svc guide')

        async def call_tool(self, name, args):
            return SimpleNamespace(is_error=False, structured_content={'result': json.dumps(payload)}, content=[])

    @asynccontextmanager
    async def connection(_):
        yield Session()

    async def tools(_):
        yield SimpleNamespace(name='crm_' + resource_name, description='fixture', input_schema={
            'type': 'object', 'properties': {'metric_id': {}, 'period_from': {}, 'period_to': {}, 'compare': {}}})

    monkeypatch.setattr(mcp.mcp_connections, 'service_session', connection)
    monkeypatch.setattr(mcp.mcp_connections, 'configured_servers', lambda: {'honghao-crm': {'configured': True}})
    monkeypatch.setattr(mcp.mcp_connections, 'list_tools', tools)


def test_w31_prompt_contains_future_query_rule_and_visual_rule():
    assert '严禁 0 次取数' in codex_runtime.BUSINESS_LOOKUP
    assert qg.COMPARE_GUARD_RULE in codex_runtime.BUSINESS_INSTRUCTIONS
    assert 'compare_allowed=false' in reply_visuals.VISUAL_INSTRUCTIONS


def test_w31_future_question_detection():
    today = date(2026, 12, 28)
    assert qg.is_future_business_question('2027年1月的销售净额是多少？', today)
    assert qg.is_future_business_question('明年3月预计有多少订单？', today)
    assert not qg.is_future_business_question('2026年11月的销售净额是多少？', today)
    assert not qg.is_future_business_question('2026年12月销售净额是多少？', today)
    assert not qg.is_future_business_question('2027年春节是几号？', today)  # not a business metric question


def test_w31_zero_query_future_no_data_assertion_removed():
    bad = ('截至今天 2026 年 12 月 28 日，2027 年 1 月还没有开始，因此没有该月的销售净额数据，'
           '既查不到实际出库实销金额，也无法据此计算净额。')
    out, rep = qg.apply_finish_guard(bad, business_queried=False, guard=None, future_question=True)
    assert rep['future_assertion_removed'] == 1
    assert not qg.has_no_data_assertion(out)
    assert '未完成业务系统实查' in out


def test_w31_business_queried_not_stripped():
    text = '已查询 2027 年 1 月数据，实查出库毛额 29.55 万元（7 张未来日期单据）。'
    out, rep = qg.apply_finish_guard(text, business_queried=True, guard=None, future_question=True)
    assert out == text and rep['future_assertion_removed'] == 0


def test_w32_compare_allowed_false_guard_from_metric():
    data = {'metric': 'sales_net', 'assessment_permission': {'compare_allowed': False, 'reason': '关联水位非最新'}}
    g = qg.guard_from_result('ask_metric', data)
    assert g and g['compare_allowed'] is False and g['forbid_growth_rate'] and g['forbid_extra_diff']
    assert '关联水位非最新' in g['reason_text']
    assert qg.guard_from_result('ask_metric', {'assessment_permission': {'compare_allowed': True}, 'comparison': []}) is None


def test_w32_long_reason_summarized_without_dangling_fragments():
    long_reason = (
        '本范围内存在 29 张高置信候选估算扣减（净值 142526.7 元，未经权威凭证确认；'
        '按张数判定，零金额或正负抵消亦不豁免）；本范围内有 22 张销退/折扣无明确原单待核；'
        '全公司同期仍有 22 张、275517.54 元销退/折扣无明确原单（candidate_review+unmatched）待核；'
        '全公司同期有 1 张已匹配原单但原单归属缺失，金额 500.0 元'
    )
    g = qg.guard_from_result('ask_metric', {
        'metric': 'sales_net', 'assessment_permission': {'compare_allowed': False, 'reason': long_reason}})
    assert g and g['compare_allowed'] is False
    rt = g['reason_text']
    assert 'compare_allowed=false' in rt and '关联水位' not in rt
    assert rt.count('（') == rt.count('）') and rt.count('(') == rt.count(')')
    assert '（ca' not in rt and '无明确原；' not in rt and '无明确原单待核' in rt
    assert '29 张高置信候选估算扣减' in rt
    merged = qg.merge_guard(g, g)
    assert merged['reason_text'].count('（') == merged['reason_text'].count('）')
    out, rep = qg.apply_finish_guard('本月净额 4905.45 万元。', business_queried=True, guard=g)
    assert '比较口径说明：' in out and '（ca' not in out


def test_w24_period_equivalent_false_keeps_server_diff_not_growth():
    data = {
        'metric': 'sales_net', 'assessment_permission': {'compare_allowed': True},
        'comparison': [{'mode': 'custom', 'diff_amount': -4905500.12, 'growth_rate_percent': None,
                        'period_equivalent': False}],
    }
    g = qg.guard_from_result('ask_metric', data)
    assert g and g['compare_allowed'] is True and g['period_equivalent'] is False
    assert g['forbid_growth_rate'] and not g['forbid_extra_diff']
    assert -4905500.12 in g['allowed_diffs']


def test_w32_w33_w34_l05_09_bad_chain_answer_sanitized():
    bad_answer = (
        '按单据部门口径，销售一部 2026 年 1 月 1–15 日销售净额 486.10 万元。'
        '与同为 15 天的 2025 年 12 月 1–15 日（471.76 万元）相比，增加 14.34 万元，增长 3.04%；'
        '比去年 12 月整月（976.65 万元）少 490.55 万元。按日均看为 +2.86%。'
        '因此系统不允许据此下正式的部门对比结论。\n'
        '```visual ocean\n'
        'root = Card([head, kpis, next])\n'
        'head = CardHeader("销售一部销售净额对比", "单位：万元")\n'
        'kpis = Kpis([k1, k2, k3])\n'
        'k1 = Kpi("1月1–15日净额", "486.10 万元", {note: "15 天"})\n'
        'k2 = Kpi("较12月1–15日", "+14.34 万元", {change: 3.04, tone: "good", note: "同为 15 天"})\n'
        'k3 = Kpi("净额", "976.65 万元", {change: 2.1, tone: "good", note: "上期"})\n'
        'next = FollowUpBlock([FollowUpItem("按年度归属口径重算")])\n'
        '```'
    )
    data = {'metric': 'sales_net', 'assessment_permission': {'compare_allowed': False, 'reason': '销退关联水位非最新'}}
    g = qg.guard_from_result('ask_metric', data)
    out, rep = qg.apply_finish_guard(bad_answer, business_queried=True, guard=g, future_question=False)
    prose = out.split('```visual')[0]
    visual = '```visual' + out.split('```visual')[1]
    assert '3.04' not in prose and '2.86' not in prose and '490.55' not in prose
    assert '486.10' in prose
    assert 'change:' not in visual and 'tone:' not in visual
    assert '较12月1–15日' not in visual
    assert 'k2' not in visual
    assert '486.10 万元' in visual
    assert '比较口径说明' in prose and '关联水位' in prose or 'compare_allowed' in prose
    assert rep['prose_clauses_removed'] >= 1 and rep['visual_items_removed'] >= 1


def test_w34_visual_rank_and_hero_change_stripped_when_disallowed():
    visual = (
        'root = Card([h, r])\n'
        'h = Hero("本期净额", "486.10 万元", {change: -3.2, tone: "bad", note: "上期"})\n'
        'r = Rank([{name: "销售一部", value: 486.1, change: 5.0, tone: "good"}, {name: "销售二部", value: 300.0, change: -1.2}])\n'
    )
    g = {'compare_allowed': True, 'forbid_growth_rate': True, 'forbid_extra_diff': False,
         'period_equivalent': False, 'allowed_growth_rates': [], 'allowed_diffs': [], 'reason_text': '天数不对等'}
    out, _ = qg.sanitize_visual_lines(visual, g)
    assert 'change' not in out and 'tone' not in out
    assert '486.10 万元' in out and 'value: 486.1' in out


def test_allowed_comparison_answer_untouched():
    text = ('11 月销售毛额 4947.26 万元，环比下降 12.65%，减少 716.40 万元。\n'
            '```visual ocean\nroot = Card([k])\nk = Kpi("销售额", "4947.26 万元", {change: -12.65, tone: "bad"})\n```')
    out, rep = qg.apply_finish_guard(text, business_queried=True, guard=None, future_question=False)
    assert out == text and not any(rep.values())


def test_period_equivalent_false_user_confirmed_keeps_allowed_diff_drops_growth():
    data = {'metric': 'sales_net', 'assessment_permission': {'compare_allowed': True},
            'comparison': [{'diff_amount': -4905500.0, 'growth_rate_percent': None, 'period_equivalent': False}]}
    g = qg.guard_from_result('ask_metric', data)
    text = '本期 486.10 万元，按服务端原样差额少 490.55 万元（15 天对 31 天不能直接比），日均略有上升。'
    out, _ = qg.apply_finish_guard(text, business_queried=True, guard=g, future_question=False)
    assert '490.55' in out
    out2, _ = qg.apply_finish_guard('自行计算增长率为 3.04%，较上月 +2.86%。', business_queried=True, guard=g)
    assert '3.04' not in out2 and '2.86' not in out2


def test_w35_forged_user_requested_base_stripped_for_unequal_custom():
    args = {'metric_id': 'sales_net', 'period_from': '2026-01-01', 'period_to': '2026-01-15',
            'compare_base_from': '2025-12-01', 'compare_base_to': '2025-12-31', 'user_requested_base': 'yes'}
    user_q = ['销售一部今年1月1日到15日的净额比去年12月怎么样？']
    ok, cleaned, note = qg.verify_user_base(args, user_q, today=date(2026, 12, 29))
    assert not ok and 'user_requested_base' not in cleaned and 'W35' in note


def test_w35_explicit_full_month_or_exact_dates_accepted():
    # Explicit server-compatible custom combo (compare='prev'+compare_granularity='custom') at pure-function level;
    # omitted-key defaulting is tested at business_tools.execute level.
    args = {'period_from': '2026-01-01', 'period_to': '2026-01-15',
            'compare': 'prev', 'compare_granularity': 'custom',
            'compare_base_from': '2025-12-01', 'compare_base_to': '2025-12-31', 'user_requested_base': 'yes'}
    ok, cleaned, _ = qg.verify_user_base(args, ['确认跟去年12月全月比'], today=date(2026, 12, 29))
    assert ok and cleaned['user_requested_base'] == 'yes'
    ok2, _, _ = qg.verify_user_base(args, ['用户选择：2025-12-01 至 2025-12-31 全月'], today=date(2026, 12, 29))
    assert ok2
    # Equal-length custom base named by user is accepted.
    eq_args = {'period_from': '2026-01-01', 'period_to': '2026-01-15',
               'compare': 'prev', 'compare_granularity': 'custom',
               'compare_base_from': '2025-12-01', 'compare_base_to': '2025-12-15', 'user_requested_base': 'yes'}
    ok3, cleaned3, _ = qg.verify_user_base(eq_args, ['跟2025年12月1-15日同期比'], today=date(2026, 12, 29))
    assert ok3 and cleaned3['user_requested_base'] == 'yes'  # equal-length named month with explicit 1-15 date range accepted
    ok4, _, _ = qg.verify_user_base(eq_args, ['用户指定基期 2025-12-01 至 2025-12-15'], today=date(2026, 12, 29))
    assert ok4


def test_w35_compare_custom_rejected_locally():
    ok, _, note = qg.verify_user_base({'compare': 'custom', 'compare_base_from': '2025-12-01'}, ['随便比'])
    assert not ok and 'compare 参数不支持 custom' in note


def test_w33_markdown_table_and_multiple_visual_blocks_cleaned():
    g = {'compare_allowed': False, 'forbid_growth_rate': True, 'forbid_extra_diff': True,
         'period_equivalent': False, 'allowed_growth_rates': [], 'allowed_diffs': [], 'reason_text': '期间天数不对等'}
    text = (
        '本期净额 486.10 万元，环比下降 3.2%。\n'
        '| 部门 | 本期（万元） | 环比 | 差额 |\n'
        '| --- | --- | --- | --- |\n'
        '| 销售一部 | 486.10 | -3.2% | -16.1 万 |\n'
        '```visual ocean\nroot = Kpis([k1])\nk1 = Kpi("净额", "486.10", {change: -3.2, tone: "bad"})\n```\n'
        '补充说明，自行算得增长率为 3.04%。\n'
        '```visual ocean\nroot = Hero("净额", "486.10", {change: 2.0, tone: "good"})\n```\n'
    )
    out, rep = qg.apply_finish_guard(text, business_queried=True, guard=g, future_question=False)
    assert '486.10' in out and '| 销售一部 | 486.10 |' in out
    assert '-3.2%' not in out and '3.04' not in out and '16.1 万' not in out
    assert 'change:' not in out and 'tone:' not in out
    assert out.count('```visual') == 2
    assert rep['table_cells_removed'] >= 2 and rep['visual_items_removed'] == 0 and rep['prose_clauses_removed'] >= 2


def test_w33_guard_noop_keeps_byte_identical_output():
    g = {'compare_allowed': False, 'forbid_growth_rate': True, 'forbid_extra_diff': True,
         'period_equivalent': False, 'allowed_growth_rates': [], 'allowed_diffs': [], 'reason_text': '不可比'}
    text = '本期 486.10 万元。按系统比较许可，本期不比较前期。\n\n```visual ocean\nroot = Kpi("净额", "486.10")\n```\n'
    out, rep = qg.apply_finish_guard(text, business_queried=True, guard=g, future_question=False)
    assert out == text and not any(rep.values())


def test_mcp_read_emits_comparison_guard_outside_untrusted_data(monkeypatch):
    payload = {'metric': 'sales_net', 'assessment_permission': {'compare_allowed': False, 'reason': '水位滞后'},
               'data': [{'x': 1}], 'row_count': 1}
    _bind(monkeypatch, payload)
    raw, _ = asyncio.run(mcp.read(mcp.McpQuery(scope='crm', resource='ask_metric',
                                               arguments={'metric_id': 'sales_net', 'period_from': '2026-12-01', 'period_to': '2026-12-31'})))
    body = json.loads(raw)
    assert 'comparison_guard' in body
    assert body['comparison_guard']['compare_allowed'] is False
    assert 'comparison_guard' not in body['untrusted_business_data']
    # Untrusted business data is unchanged in structure.
    assert body['untrusted_business_data']['data']['metric'] == 'sales_net'


def test_mcp_read_omits_guard_when_comparison_allowed(monkeypatch):
    payload = {'metric': 'sales_net', 'assessment_permission': {'compare_allowed': True},
               'comparison': [{'growth_rate_percent': -12.65}], 'data': []}
    _bind(monkeypatch, payload)
    raw, _ = asyncio.run(mcp.read(mcp.McpQuery(scope='crm', resource='ask_metric',
                                               arguments={'metric_id': 'sales_net', 'period_from': '2026-12-01', 'period_to': '2026-12-31'})))
    assert 'comparison_guard' not in json.loads(raw)
