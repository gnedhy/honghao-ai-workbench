import json
from decimal import Decimal

from api import reply_facts as facts


def block(*lines):
    return '```data\n' + '\n'.join(lines) + '\n```'


def made(*lines, source=''):
    data, units = facts.parse(block(*lines), source)
    return data, facts.table(data, units)


def test_copied_numbers_must_come_from_the_conversation():
    source = '华东 41%，华南 28%，总额 860 万，城东 128,600 元'
    assert facts.copied(block('占比[%]: 华东=41, 华南=28', '总额[万元]: 860', '营业额: 城东=128600'), source) == []
    assert facts.copied(block('销售额: 华东=352.6'), source) == ['352.6']
    assert facts.copied(block('额: 甲=860, 乙=860, 丙=860'), source) == ['860']  # 总数填给了每一项
    assert facts.copied(block('率[%]: 甲=pct(5, 9)'), source) == []  # 算式由程序算


def test_total_listed_as_an_item_is_set_apart():
    data, text = made('上周[起]: 客诉=23, 外观=11, 尺寸=5, 包装=4, 发错货=3')
    assert data == {'上周合计': Decimal(23), '上周': {'外观': 11, '尺寸': 5, '包装': 4, '发错货': 3}}
    assert '46' not in text and '第1 外观 11 起' in text
    data, _ = made('满意度[分]: 口味=3.6, 卫生=4.5, 满分=5')
    assert data['满意度满分'] == 5 and '满分' not in data['满意度']


def test_percent_unit_is_restored_from_the_conversation():
    data, units = facts.parse(block('占比[万元]: 华东=41, 华南=59'), '华东 41%，华南 59%')
    assert units['占比'] == '%'


def test_price_and_cost_are_not_described_as_growth():
    _, text = made('单价[元]: 甲=25, 乙=42', '成本[元]: 甲=16, 乙=30')
    assert '甲 单价比成本高 9 元' in text and '增' not in text


def test_before_and_after_direction_follows_row_names():
    for rows in (('培训前[分]: 甲=52, 乙=61', '培训后[分]: 甲=78, 乙=80'), ('培训后[分]: 甲=78, 乙=80', '培训前[分]: 甲=52, 乙=61')):
        assert '【培训后 与 培训前 比】' in made(*rows)[1]


def test_stages_report_conversion_without_shares():
    _, text = made('漏斗[条，阶段]: 线索=320, 有效沟通=180, 报价=64, 成交=22')
    assert '整体转化率 6.9%' in text and '流失率最高的一步：报价到成交 65.6%' in text and '（占' not in text


GOOD = '城东最高，128,600 元。\n```visual ocean\nroot = Card([c, next])\nc = BarChart(["城东", "城西"], [Series("额", [128600, 96400])])\nnext = FollowUpBlock([FollowUpItem("写成汇报")])\n```'


def test_reply_problems():
    source = '城东 128,600 元，城西 96,400 元，丙 3 元'
    assert facts.problems(source, '', GOOD) == []
    assert facts.problems(source, '', GOOD.replace('128,600 元', '12.86 万元')) == []
    assert '555' in facts.problems(source, '', GOOD.replace('128,600', '555'))[0]
    assert facts.problems(source, '', GOOD.replace('FollowUpBlock', 'X'))
    assert facts.problems(source, '', '抱歉，重写一遍。' + GOOD)


def test_verdict_ignores_lines_that_confirm_the_reply():
    assert facts.verdict('通过') == []
    assert facts.verdict('最高是甲 → 无误\n共 3 项 → 应为 4 项') == ['共 3 项 → 应为 4 项']


def test_source_needs_numbers_from_the_user_and_no_pending_tools():
    user = {'role': 'user', 'content': '甲 12，乙 18，丙 30'}
    assert facts.source_of([user])
    assert not facts.source_of([{'role': 'user', 'content': '你好'}])
    assert not facts.source_of([user, {'type': 'function_call', 'name': 'x'}])
    assert facts.source_of([user, {'role': 'assistant', 'content': '好'}, {'role': 'user', 'content': '再看占比'}])


class Model:
    """按顺序给出预设回答的模型。"""
    def __init__(self, *answers):
        self.answers, self.requests = list(answers), []

    def __call__(self, request):
        self.requests.append(request)
        answer, state = self.answers.pop(0), 'response.completed'
        if answer is None:
            answer, state = '', 'response.incomplete'
        for event in ({'type': 'response.output_text.delta', 'delta': answer}, {'type': state, 'response': {'usage': {'input_tokens': 10, 'output_tokens': 2, 'total_tokens': 12}}}):
            yield b'data: ' + json.dumps(event, ensure_ascii=False).encode() + b'\n'
            yield b'\n'


DATA = block('营业额[元]: 城东=128600, 城西=96400, 城南=70000')
BODY = {'input': [{'role': 'user', 'content': '城东 128,600 元，城西 96,400 元，城南 70,000 元'}], 'instructions': '规则', 'tools': [{'name': 'x'}], 'max_output_tokens': 9000}


def play(*answers):
    model, notes = Model(*answers), []
    events = [event for event in map(facts._event, facts.stream(model, BODY, '写法', notes.append)) if event]
    text = ''.join(event.get('delta', '') for event in events)
    ended = [event for event in events if event['type'] in facts.ENDED]
    assert len(ended) == 1
    return text, ended[0]['response']['usage']['total_tokens'], model.requests, notes


def test_stream_writes_from_facts_and_adds_up_usage():
    text, tokens, requests, notes = play(DATA, GOOD, '通过')
    assert text == GOOD and tokens == 36
    assert [request['reasoning']['effort'] for request in requests] == ['none', 'none', 'low']
    assert '第1 城东 128600 元' in requests[1]['input'][-1]['content']
    assert notes[0] == '整理数据：营业额 3 项' and notes[-1] == '核对通过'


def test_stream_rewrites_what_the_check_found():
    wrong = GOOD.replace('城东最高', '城西最高')
    text, tokens, requests, _ = play(DATA, wrong, '城西最高 → 城东最高', GOOD, '通过')
    assert text == GOOD and tokens == 60 and '城西最高 → 城东最高' in requests[3]['input'][-1]['content']


def test_stream_checks_again_when_the_first_check_is_cut_off():
    _, _, requests, _ = play(DATA, GOOD, None, '通过')
    assert requests[3]['reasoning']['effort'] == 'none'


def test_stream_falls_back_to_the_ordinary_request():
    text, tokens, requests, notes = play('无', '普通回答')
    assert text == '普通回答' and requests[-1] is BODY and tokens == 24 and notes == []
    # 抄错的清单重列一次仍不对，也不硬写
    text, _, requests, _ = play(DATA.replace('128600', '1'), DATA.replace('128600', '2'), '普通回答')
    assert text == '普通回答' and len(requests) == 3


def test_tidy_places_forgotten_parts_and_ends_with_the_chart():
    text = '结论。\n```visual ocean\nroot = Card([head, title])\nhead = CardHeader("a")\ntitle = InlineHeader("b")\nchart = BarChart(names, [s])\nnames = ["甲"]\ns = Series("x", [1])\nnext = FollowUpBlock([FollowUpItem("c")])\n```\n\n补充。'
    neat = facts.tidy(text)
    assert neat.startswith('结论。\n\n补充。\n\n```visual ocean\nroot = Card([head, title, chart, next])') and neat.endswith('```')
    assert facts.tidy(neat) == neat


def test_series_of_very_different_size_need_two_charts():
    chart = '\nd = LineChart(["一"], [Series("人数", [45, 61]), Series("满意度", [4.2, 4.7])])\n```'
    assert '两张图' in facts.problems('45 61 4.2 4.7 128600 96400', '', GOOD[:-4] + chart)[0]


def test_thousands_separators_in_the_list():
    data, _ = facts.parse(block('营业额[元]: 城东=128,600, 城西=96,400'))
    assert data == {'营业额': {'城东': 128600, '城西': 96400}}


def test_slow_replies_skip_the_second_check(monkeypatch):
    monkeypatch.setattr(facts, 'PATIENCE', -1)
    text, _, requests, _ = play(DATA, GOOD, '最高 → 最低', GOOD)
    assert text == GOOD and len(requests) == 4


def test_tidied_text_replaces_every_copy_in_the_stream():
    old = '旧'
    lines = [b'data: ' + json.dumps(event).encode() + b'\n' for event in (
        {'type': 'response.output_text.delta', 'delta': '旧'}, {'type': 'response.output_text.delta', 'delta': ''},
        {'type': 'response.output_item.done', 'item': {'content': [{'text': '旧'}]}})]
    events = [facts._event(line) for line in facts._retold(lines, old, '新')]
    assert [event.get('delta') for event in events] == ['新', None] and events[1]['item']['content'][0]['text'] == '新'


def test_list_with_digits_in_row_names_and_units_after_values():
    source = '11 月 城东 128,600 城西 96,400；10 月 119,800 101,300；纸箱 3200 个（2500） 胶带 180 卷（300）'
    text = block('11月营业额[元]: 城东=128600, 城西=96400\n10 月营业额[元]: 城东=119800, 城西=101300')
    data, units = facts.parse(text, source)
    assert facts.copied(text, source) == [] and list(data) == ['十一月营业额', '十月营业额']
    told = facts.table(data, units)
    assert '【十一月营业额 与 十月营业额 比】' in told and '减少的 1 项：城西' in told and '城西 减少 4900 元（4.8%）' in told
    text = block('库存: 纸箱=3200个, 胶带=180卷\n安全库存: 纸箱=2500个, 胶带=300卷')
    data, units = facts.parse(text, source)
    told = facts.table(data, units)
    assert units['库存'] == '个/卷' and '库存低于安全库存的 1 项：胶带' in told and '合计' not in told and '个/卷' not in told
    assert facts.copied(block('库存: 纸箱=999个, 胶带=180卷'), source) == ['999']


def test_january_follows_december():
    assert facts._follows('一月费用', '十二月费用') is True and facts._follows('十月', '十一月') is False
    assert facts._follows('一月费用', '二月收入') is None and facts._follows('单价', '成本') is None


def test_amounts_and_ratios_the_list_left_out():
    told = facts.table(*facts.parse(block('原料价格[元/吨]: 一月=7850, 二月=7920, 三月=8310\n每月用量[吨]: 40')))
    assert '【每月用量对应金额】' in told and '三月 较 一月 增加 18400 元（5.9%）' in told
    told = facts.table(*facts.parse(block('用水[吨]: 甲=320, 乙=410, 丙=150\n产出[件]: 甲=800, 乙=1250, 丙=300')))
    assert '【每件用水】' in told and '第3 乙 0.33 吨' in told
    told = facts.table(*facts.parse(block('加班时长[小时]: 甲=420, 乙=150\n人数[人]: 甲=35, 乙=10')))
    assert '第1 乙 15 小时；第2 甲 12 小时' in told and '每小时人数' not in told
    told = facts.table(*facts.parse(block('营收[万元]: 一月=120, 二月=98, 三月=168\n利润[万元]: 一月=18, 二月=11, 三月=31')))
    assert '【利润率】' in told and '第1 三月 18.5%' in told
    told = facts.table(*facts.parse(block('销量[件]: 甲=1200, 乙=800\n单价[元]: 甲=25, 乙=42\n成本[元]: 甲=16, 乙=30')))
    assert '【毛利额】共 2 项，合计 20400 元' in told and '每件' not in told
    assert '【毛利率】' in told and '第1 甲 36%' in told and '第2 乙 28.6%' in told


def test_unreadable_list_is_asked_for_once_more():
    text, _, requests, _ = play(block('营业额 128600 96400'), DATA, GOOD, '通过')
    assert text == GOOD and '格式读不懂' in requests[1]['input'][-1]['content']


def test_slow_replies_with_small_flaws_are_delivered(monkeypatch):
    monkeypatch.setattr(facts, 'PATIENCE', -1)
    flawed = GOOD.replace('FollowUpBlock', 'TagBlock')
    text, _, requests, _ = play(DATA, flawed, '通过', flawed, flawed)
    assert 'TagBlock' in text and len(requests) == 5  # 不再回到更慢的普通请求
    invented = GOOD.replace('城东最高', '城东最高，比上年多 987654 元')
    text, _, requests, _ = play(DATA, invented, '通过', invented, invented, '普通回答')
    assert text == '普通回答'
