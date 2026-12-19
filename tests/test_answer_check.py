import json

from api import answer_check, business_summary

PEOPLE = {'吴海': 12, '李永': 9, '钟明（工程师）': 7, '宋琴': 4, '赵磊': 2}
DAYS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']


def rows():
    found = []
    for name, count in PEOPLE.items():
        for index in range(count):
            found.append({'客户·客户名称': f'合成{"甲乙丙丁戊己庚辛壬癸子丑"[index]}纺织有限公司', '用户·姓名': name,
                          '拜访记录·签到时间': DAYS[len(found) % 5] + 'T10:30:00+08:00', '拜访记录·反馈与结果': '柔软剂150 已试样'})
    return found


def wrapped(result):
    return json.dumps({'untrusted_business_data': result}, ensure_ascii=False)


def inputs(*extra, output=None):
    result = {'source': 'mcp://crm/ask_scene', 'coverage': {'status': 'complete'}, 'statistics': business_summary.summarize(rows()), 'data': {'data': rows()}}
    return [{'role': 'user', 'content': '上周的拜访情况如何'}, {'type': 'function_call', 'name': 'business_query', 'call_id': 'a', 'arguments': '{}'},
            {'type': 'function_call_output', 'call_id': 'a', 'output': output or wrapped(result)}, *extra]


def line(event):
    return b'data: ' + json.dumps(event, ensure_ascii=False).encode() + b'\n'


def reply(text, size=7):
    """供应商的真实形状：每条数据前有事件名、后有空行，结尾几个事件各带一遍全文。"""
    for start in range(0, len(text), size):
        yield b'event: response.output_text.delta\n'
        yield line({'type': 'response.output_text.delta', 'item_id': 'm', 'delta': text[start:start + size]})
        yield b'\n'
    yield line({'type': 'response.output_text.done', 'text': text})
    yield line({'type': 'response.completed', 'response': {'output': [{'type': 'message', 'content': [{'type': 'output_text', 'text': text}]}],
                                                         'usage': {'input_tokens': 10, 'output_tokens': 5, 'total_tokens': 15}}})


def run(text, repair=''):
    sent = []
    def send(request):
        sent.append(request)
        yield from reply(repair)
    out = list(answer_check.stream(reply(text), answer_check.gathered(inputs()), send, {'model': 'm', 'input': []}))
    events = [json.loads(item[5:]) for item in out if item.startswith(b'data:')]
    shown = ''.join(event['delta'] for event in events if event['type'] == 'response.output_text.delta')
    assert events[-1]['response']['output'][0]['content'][0]['text'] == shown, '结尾事件里的全文要和显示的一致'
    return shown, sent, events


GOOD = '''上周（12 月 7 日至 11 日）共拜访 34 次，5 人参与，吴海以 12 次居首，前两名合计 21 次，占 61.8%。

```visual ocean
root = Card([a, b, c])
a = OverviewCardItem("v", Text("text", "拜访次数"), MetricIndicatorInline("34 次", "人均 6.8 次"))
b = HorizontalBarChart(["吴海", "李永", "钟明", "宋琴", "赵磊"], [Series("拜访次数", [12, 9, 7, 4, 2])])
c = Table([Col("日期", ["12-07", "12-08", "12-09", "12-10", "12-11"], "string"), Col("次数", [7, 7, 7, 7, 6], "number")])
```
'''


def test_correct_answer_passes_unchanged():
    shown, sent, events = run(GOOD)
    assert shown == GOOD and not sent
    assert events[-1]['response']['usage']['total_tokens'] == 15


def test_wrong_chart_and_table_values_are_replaced_by_the_statistics():
    wrong = GOOD.replace('[12, 9, 7, 4, 2]', '[12, 9, 8, 4, 2]').replace('[7, 7, 7, 7, 6]', '[7, 7, 5, 7, 6]')
    shown, sent, _ = run(wrong)
    assert shown == GOOD and not sent


def test_unfounded_number_holds_the_line_until_it_is_corrected():
    wrong = GOOD.replace('共拜访 34 次', '共拜访 217 次')
    first = GOOD.split('\n')[0]
    shown, sent, events = run(wrong, '0|' + first)
    assert shown == GOOD
    assert len(sent) == 1 and sent[0]['reasoning'] == {'effort': 'none'} and sent[0]['tools'] == []
    assert '217' in sent[0]['input'][0]['content'] and '"总条数": 34' in sent[0]['input'][0]['content']
    assert events[-1]['response']['usage']['total_tokens'] == 30, '更正的用量要计入'
    assert not any('217' in event.get('delta', '') for event in events)


def test_wrong_count_for_a_named_person_is_questioned():
    facts = answer_check.gathered(inputs())
    assert facts.check('李永次之（9 次），宋琴 4 次。')[1] == []
    assert facts.check('李永次之，吴海 9 次。')[1] == ['9']


def test_numbers_with_units_are_compared_with_the_same_kind_of_count():
    facts = answer_check.gathered(inputs())
    assert facts.check('共 34 次，占 61.8%')[1] == []
    for text, odd in (('覆盖 34 家客户', '34'), ('34 名业务员', '34'), ('共 150 次', '150'), ('占 62.8%', '62.8')):
        assert facts.check(text)[1] == [odd], text


def test_repair_never_breaks_the_chart_code():
    wrong = GOOD.replace('"34 次"', '"217 次"')
    shown, _, _ = run(wrong, '3|a = OverviewCardItem("坏了"')
    assert shown == wrong


def test_dates_quotes_and_derived_numbers_are_not_questioned():
    facts = answer_check.gathered(inputs())
    for text in ('2026-12-07 至 2026-12-11', '2026年12月共 34 条', '柔软剂150 已试样', '其余 22 次由 4 人完成，占 64.7%', '{{pct(217, 999)}}'):
        assert facts.check(text)[1] == [], text


def test_amounts_are_recognised_in_ten_thousands_and_as_totals():
    data = [{'业务员': '甲', '金额': 12345678.4}, {'业务员': '乙', '金额': 2300000}]
    facts = answer_check.gathered(inputs(output=wrapped({'coverage': {'status': 'complete'}, 'data': {'data': data}})))
    assert facts.check('甲 1,234.57 万元（12,345,678 元），乙 230 万元，合计 1464.57 万元，甲占 84.3%')[1] == []
    assert facts.check('甲 1,324.57 万元')[1] == ['1324.57']


def test_only_complete_data_is_treated_as_ready():
    assert answer_check.gathered([{'role': 'user', 'content': '你好'}]) is None
    assert answer_check.gathered(inputs(output=wrapped({'coverage': {'status': 'partial'}, 'data': {'data': rows()}}))) is None
    failed = {'type': 'function_call_output', 'call_id': 'b', 'output': '查询参数无效'}
    assert answer_check.gathered(inputs(failed)) is None, '刚查询失败时要留给模型想清楚'
    assert answer_check.gathered(inputs({'role': 'user', 'content': '下个问题'})) is None
    assert answer_check.gathered(inputs({'role': 'developer', 'content': '提示'})) is not None


def test_text_keeps_flowing_at_the_original_pace():
    """正文逐字显示：没有数字时随到随放，遇到数字最多多等几个字。"""
    writer, text = answer_check._Writer(answer_check.gathered(inputs())), GOOD.split('\n')[0]
    shown, behind = '', 0
    for index, char in enumerate(text, 1):
        shown += writer.feed(char)
        assert text.startswith(shown)
        behind = max(behind, index - len(shown))
        if not any(item.isdigit() for item in text[max(0, index - 12):index]):
            assert len(shown) == index, '没有数字的文字不能等'
    assert behind <= 20 and shown + writer.feed('', True) == text


def test_shown_beginning_of_a_line_never_changes_after_repair():
    wrong = '上周整体情况平稳，共拜访 217 次。\n其余正常。'
    assert run(wrong, '0|上周整体情况平稳，共拜访 34 次。')[0] == '上周整体情况平稳，共拜访 34 次。\n其余正常。'
    assert run(wrong, '0|换了开头，共拜访 34 次。')[0] == wrong


def test_analysis_questions_keep_their_full_thinking():
    for question in ('上周的业务员拜访情况如何', '合成姓名今年的业绩如何', '近三年的累计业绩和累计收款数据如何', '合成原料 的行情价和库存价分别是多少'):
        assert answer_check.plain_lookup(question), question
    for question in ('为什么上周拜访少了', '分析一下合成姓名今年的业绩', '今年业绩怎么提升', '这些对行业会不会有影响', '和去年相比业绩如何'):
        assert not answer_check.plain_lookup(question), question
