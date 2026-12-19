"""可视化回复的数字由程序计算：公式、数据块和流式切分。"""
import pytest

from api.reply_visuals import VISUAL_INSTRUCTIONS, ReplyCalculator

DATA = '```data\n产线合格率: 1号线=98.2, 2号线=98.6, 3号线=97.9, 4号线=98.8\n本月: 差旅=8.6, 物流=12.4, 招待=3.2\n上月: 招待=3, 物流=10, 差旅=9\n目标: 45\n```\n'


def run(text, size=1):
    calculator = ReplyCalculator()
    return ''.join(calculator.feed(text[i:i + size]) for i in range(0, len(text), size)) + calculator.finish()


@pytest.mark.parametrize('expression,expected', [
    ('sum(本月)', '24.2'), ('avg(本月)', '8.07'), ('max(本月)', '12.4'), ('count(本月)', '3'), ('本月["物流"]', '12.4'),
    ('topname(产线合格率)', '4号线'), ('lowname(产线合格率)', '3号线'), ('topname(产线合格率, 2)', '2号线'), ('sorted_names(本月)', '物流、差旅、招待'),
    ('above(本月, 5)', '2'), ('below_names(本月, 5)', '招待'), ('above_names(本月, 50)', '无'),
    ('pct(max(本月), sum(本月))', '51.2%'), ('change(28, 25)', '12%'), ('delta(44, 47.4)', '↓7.2%'), ('delta(5, 5)', '持平'), ('diff(38, 目标)', '7'),
    ('sum(本月) - 4 * 目标', '-155.8'), ('round(sum(本月), 0)', '24'), ('values(本月, 上月)', '-0.4、2.4、0.2'),
    ('names(本月)', '差旅、物流、招待'), ('share(本月)', '35.5、51.2、13.2'),
])
def test_formulas_are_calculated_not_guessed(expression, expected):
    assert run(DATA + '结果 {{' + expression + '}}。') == f'结果 {expected}。'


@pytest.mark.parametrize('expression', ['1/0', 'sum(不存在)', '本月["没有"]', 'pct(1, 0)', '2**99', '__import__("os")', '本月.items()', 'topname(本月, 9)', 'sum('])
def test_failed_formulas_show_a_dash_and_never_execute_code(expression):
    assert run(DATA + '{{' + expression + '}}') == '—'


def test_ties_are_all_named_and_rows_align_by_label():
    assert run('```data\n票数: 甲=3, 乙=5, 丙=5\n```\n{{topname(票数)}}') == '乙、丙'


def test_chunking_never_changes_the_result():
    example = DATA + '合计 {{sum(本月)}} 万元。\n```visual ocean\nBarList("费用", "万元", {{names(本月)}}, [Series("本月", {{values(本月)}})])\n```'
    expected = '合计 24.2 万元。\n```visual ocean\nBarList("费用", "万元", ["差旅", "物流", "招待"], [Series("本月", [8.6, 12.4, 3.2])])\n```'
    assert {run(example, size) for size in (1, 2, 3, 7, 50, 9999)} == {expected}


@pytest.mark.parametrize('text', [
    '用 {{ user.name }} 输出', '行内 `{{1+1}}` 保留', '```vue\n<b>{{sum(a)}}</b>\n```\n', '```data\nimport x\n```\n完', '普通 { 花括号 }', '```database\nselect 1\n```\n',
])
def test_ordinary_code_and_templates_are_untouched(text):
    assert {run(text, size) for size in (1, 4, 9999)} == {text}


def test_interrupted_reply_hides_partial_data_and_formula():
    assert run('```data\n本月: 甲=1') == ''
    assert run('合计 {{sum(') == '合计 '


def test_prompt_example_is_valid():
    example = VISUAL_INSTRUCTIONS.split('示例（')[1].split('\n', 1)[1].rsplit('\n\n', 1)[0]
    result = run(example)
    assert '{{' not in result and '—' not in result and '```data' not in result


def test_unquoted_results_stay_readable_for_components():
    block = DATA + '```visual ocean\na = X("{{pct(4, 8)}}", {{pct(4, 8)}}, {{delta(4, 8)}}, {{topname(本月)}}, {{1/0}})\n```'
    assert run(block) == '```visual ocean\na = X("50%", 50, 50, "物流", null)\n```'


@pytest.mark.parametrize('size', [1, 7, 10000])
def test_data_listed_after_the_text_still_fills_the_formulas(size):
    late = '合计 {{sum(费用)}} 万元，{{topname(费用)}}最高。\n\n```data\n费用: 差旅=8, 物流=12\n```\n```visual ocean\na = BarChart({{names(费用)}})\n```'
    assert run(late, size) == '合计 20 万元，物流最高。\n\n```visual ocean\na = BarChart(["差旅", "物流"])\n```'
    # 一直没有数据：原样交还，不丢字
    assert run('写成 {{姓名}} 就行。\n第二行', size) == '写成 {{姓名}} 就行。\n第二行'


def test_escaped_quotes_inside_a_component_string():
    assert run(DATA + '```visual ocean\na = Text("text", "{{本月[\\"物流\\"]}} 万元")\n```').endswith('a = Text("text", "12.4 万元")\n```')


def test_single_number_counts_as_its_own_total():
    assert run(DATA + '{{sum(目标)}}') == '45'


def test_missing_data_is_requested_once_and_never_leaks_formulas():
    text = '共 {{sum(投票)}} 票。\n```visual coral\na = BarChart({{names(投票)}})\n```'
    calculator = ReplyCalculator()
    assert calculator.feed(text) == '共 ' and calculator.needs_data()
    calculator.supply('好的：\n```data\n投票: 露营=34, 聚餐=42\n```\n以上。')
    assert calculator.finish() == '76 票。\n```visual coral\na = BarChart(["露营", "聚餐"])\n```'
    assert '{{' not in run(text) and 'null' in run(text)
    template = ReplyCalculator()
    template.feed('写成 {{姓名}}')
    assert not template.needs_data()


def test_short_names_and_whole_rows_are_understood_only_when_unambiguous():
    data = '```data\n今年: 七月=8, 八月=9\n去年同期: 七月=10, 八月=10\n去年目标: 18\n```\n'
    assert run(data + '少 {{diff(今年, 去年同期)}}，降 {{change(今年, 去年同期)}}') == '少 3，降 15%'
    assert run(data + '{{sum(去年同)}}') == '20'
    assert run(data + '{{sum(去年)}}') == '—'  # 两个都对得上，不猜
    assert run(data + '{{diff(avg(今年), 去年同期)}}') == '1.5'  # 两边都按平均比
    # 一组对一个数：含义不明，显示算不出，绝不给错数
    for mixed in ('change(今年, 去年目标)', 'pct(max(今年), 今年)'):
        assert run(data + '{{' + mixed + '}}') == '—'
    assert run(data + '{{below(values(今年, 去年同期), 0)}}') == '2'


def test_second_place_value_matches_second_place_name():
    assert run(DATA + '{{topname(本月, 2)}} {{max(本月, 2)}}，{{lowname(本月, 2)}} {{min(本月, 2)}}，{{max(本月, 9)}}') == '差旅 8.6，差旅 8.6，—'


@pytest.mark.parametrize('size', [1, 5, 10000])
def test_data_label_on_the_next_line_is_still_hidden(size):
    body = '培训后: 提示词=78, 图片=63\n```\n平均 {{avg(培训后)}} 分'
    assert run('```\ndata\n' + body, size) == '平均 70.5 分'
    assert run('平均 {{avg(培训后)}} 分\n```\ndata\n培训后: 提示词=78, 图片=63\n```', size).startswith('平均 70.5 分')
    for other in ('```\ndate 2026\n```\n', '```\ndata\n第一行说明\n```\n', '``行内`` 代码'):
        assert run(other, size) == other


def test_rates_listed_as_formulas_can_be_ranked():
    data = '```data\n漏斗: 线索=320, 报价=64, 成交=22\n流失率: 线索到报价=(320-64)/320*100, 报价到成交={{pct(diff(漏斗["报价"], 漏斗["成交"]), 漏斗["报价"])}}\n```\n'
    assert run(data + '{{topname(流失率)}} {{max(流失率)}}%，{{lowname(流失率)}} {{round(min(流失率), 1)}}%') == '线索到报价 80%，报价到成交 65.6%'
    broken = '```data\n甲: 一=不是数\n```\n'
    assert run(broken) == broken


def test_names_inside_sentences_and_unique_item_names():
    data = '```data\n团建投票: 露营=34, 聚餐=42\n```\n'
    assert run(data + '{{names(投票)}}共 {{sum(投票)}} 票，聚餐 {{聚餐}} 票') == '露营、聚餐共 76 票，聚餐 42 票'
    assert run(data + '```visual coral\na = X("{{names(投票)}}", {{names(投票)}})\n```').endswith('a = X("露营、聚餐", ["露营", "聚餐"])\n```')


@pytest.mark.parametrize('size', [1, 10000])
def test_percentages_keep_their_unit_and_direction_through_data_rows(size):
    data = '```data\n营收: 一月=120, 二月=98, 六月=168\n增幅: change(营收["六月"], 营收["一月"])\n变化: 二月=delta(98, 120), 六月=delta(168, 120)\n利润率: 一月=pct(18, 120), 六月=pct(31, 168)\n坏行: 一月=营收["七月"]/2\n```\n'
    assert run(data + '增长 {{增幅}}，二月 {{变化["二月"]}}，最高 {{max(利润率)}}%，{{round(min(利润率), 1)}}%，差 {{diff(利润率["六月"], 利润率["一月"])}} 个百分点', size) \
        == '增长 40%，二月 ↓18.3%，最高 18.5%，15%，差 3.45 个百分点'
    assert run(data + '{{topname(变化)}} {{avg(利润率)}} {{坏行["一月"]}} {{values(营收)}}', size) == '六月 16.7% — 120、98、168'
    assert run(data + '```visual ocean\na = X({{values(利润率)}}, {{delta(5, 5)}})\n```', size).endswith('a = X([15, 18.45], 0)\n```')


@pytest.mark.parametrize('size', [1, 9, 10000])
def test_second_attempt_after_the_chart_is_dropped(size):
    first = DATA + '合计 {{sum(本月)}}。\n```visual ocean\na = X({{sum(本月)}})\n```\n'
    shown = '合计 24.2。\n```visual ocean\na = X(24.2)\n```\n'
    assert run(first + 'Hmm, remove it.```data\n本月: 甲=1\n```\n重来 {{sum(本月)}}\n```visual ocean\na = X(1)\n```', size) == shown
    assert run(first + '\n补充：共 {{count(本月)}} 项。', size) == shown + '\n补充：共 3 项。'


def test_data_rows_may_name_earlier_values_and_percentages():
    block = '```data\n未付: 200000\n上限: 5%\n按日计: 未付*0.0005*120\n封顶额: 未付*上限\n应付: 按日=按日计, 封顶=封顶额\n```\n'
    assert run(block + '{{min(应付)}} 元，按{{lowname(应付)}}') == '10000 元，按封顶'
    assert run('```data\n笔价: 笔=(11-10)/2\n本子价: 本=笔+10\n```\n{{笔}} {{本}}') == '0.5 10.5'
    assert run('```data\n合格率: 甲=98%, 乙=96.5%\n涨幅: 20%\n```\n{{max(合格率)}} {{100-合格率["乙"]}} {{200*(1+涨幅)*0.8}} {{50+涨幅}}') == '98% 3.5 192 —'


def test_percent_signs_inside_formulas():
    assert run('```data\n原价: 200\n```\n{{原价*(1+20%)*0.8}} 元，{{1280*15%}}') == '192 元，192'


def test_small_calculations_seen_in_real_replies():
    assert run('```data\n结果: 1280*0.15\n```\n{{结果["结果"]}}') == '192'
    assert run('```data\n箱数: ceil(500/48)\n件数: 箱数*48\n```\n{{箱数}} 箱 {{件数}} 件，最多 {{floor(500/48)}} 箱') == '11 箱 528 件，最多 10 箱'


def test_data_block_glued_to_a_sentence_is_still_hidden():
    assert run('共 10 天。```data\n总工期: 3+5+2\n```\n最短 {{总工期}} 天', 10000) == '共 10 天。\n最短 10 天'


def test_direction_and_order_come_from_the_program():
    assert run('```data\n本月: 差旅=8.6, 招待=3.2, 物流=12.4\n上月合计: 25\n```\n比上月{{trend(sum(本月), 上月合计)}} {{diff(sum(本月), 上月合计)}} 万元') == '比上月减少 0.8 万元'
    assert run(DATA + '```visual ocean\na = X({{names(ranked(本月))}}, {{values(ranked(本月))}})\n```') == '```visual ocean\na = X(["物流", "差旅", "招待"], [12.4, 8.6, 3.2])\n```'


def test_formula_slips_with_one_possible_meaning():
    rows = '```data\n今年: 七月=8, 八月=9\n去年: 七月=9, 八月=10\n原价: 200\n涨价后: 200["原价"]*1.2\n```\n'
    assert run(rows + '{{diff(sum(今年), 去年)}} {{trend(去年, avg(今年))}} {{今年[八月]}} {{八月["去年"]}} {{涨价后}}') == '2 增加 9 10 240'
    assert run('```data\n设备停机: 甲=12, 乙=3\n停机原因: 换模=9, 待料=6\n```\n{{sum(停机)}} {{topname(停机)}}') == '15 甲'
    assert run('```data\n今年: 七月=8, 八月=9\n```\n{{diff(max(今年), 今年)}}') == '—'
