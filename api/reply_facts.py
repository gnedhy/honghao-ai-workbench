"""先算再写：模型先只列数据，程序把合计、占比、排名、增减算成一张事实表，模型再看着结果写回复。"""
from __future__ import annotations

from decimal import Decimal, localcontext
import json
import re
import time

from api.reply_visuals import VISUAL_INSTRUCTIONS, _Percent, _ranked, _render, parse_data

EXTRACT_INSTRUCTIONS = '''你只负责把对话里的数据整理成清单，交给程序计算，不回答问题，不解释。
如果用户最后的问题不是在请你汇总、分析、比较一组数据（例如写作、翻译、闲聊、一道应用题、条款或规则判断、软件用法），或者用户指定了回答格式（只要一句话、只要文字、只要表格），或者还需要查询对话里没有的数据，只输出：无
否则只输出一个 ```data 块，每行一组：
```data
本月[万元]: 差旅=8.6, 招待=3.2, 物流=12.4
上月合计[万元]: 25
```
写法：
- 行名只用中文或字母，不含空格、数字和符号；方括号里写单位，没有单位就省略。项目名照用户原话，简短。
- 只抄用户或工具给出的数字，一个不漏、一个不改；原话只说了一次的总数、目标只单独写一行，不要填给每一项；没给的不列；同一类数据放同一行，各行的项目名保持一致、顺序一致。
- 「甲 52→78」这样的前后变化分成两行：变化前: 甲=52 和 变化后: 甲=78，行名写清前后。没有名称的一串数按顺序命名，如五条线写 一线、二线、三线。
- 满分、目标、计划、合计这类用来对照的数单独成一行，不混在各项里。
- 依次经过、逐步减少的阶段数量（如 线索、有效沟通、报价、成交）放同一行，单位后加「阶段」，如 漏斗[条，阶段]: 线索=320, 有效沟通=180；各步的流失和转化率程序会自动算，不要列。
- 多个对象各有几个指标时，每个指标一行，如 单价[元]: 甲=12.5, 乙=11.8 和 交期[天]: 甲=7, 乙=12。某个对象没有的值就不列。
- 原话说「剩下的是某项」时，某项写成总数减其他各项的算式，如 上周[起]: 外观=11, 尺寸=5, 发错货=23-11-5。总数本身（如「客诉一共 23 起」）不是其中一项，单独写一行 上周合计[起]: 23。
- 问到价格变化的影响又给了用量时，列出金额：月采购额[元]: 一月=价格["一月"]*月用量, 二月=价格["二月"]*月用量。
- 既有单价又有成本时列出毛利率：毛利率[%]: 甲=pct(单价["甲"]-成本["甲"], 单价["甲"])。
- 合计、平均、占比、排名、同名两行之间的逐项增减，程序都会自动算，不要列。
- 回答问题还需要的其他推算写成算式行，可以引用前面的行，如 本月["物流"]，可用的函数有 sum(行) avg(行) count(行) pct(部分, 整体) change(现在, 之前)。每人、每件这类平均数用除法，pct 只用于占比。例如
  不良率[%]: pct(sum(不良数), 总产量)
  利润率[%]: 一月=pct(利润["一月"], 营收["一月"]), 二月=pct(利润["二月"], 营收["二月"])
推算出来的数一律写成算式，不要写自己算的结果。只输出一个数据块，前后不写别的。'''

_UNIT = re.compile(r'^(\s*[^\W\d]\w*)\s*[\[［(（【]([^\]］)）】]{0,12})[\]］)）】]\s*(?=[:：=])', re.M)
MAX_ITEMS = 60


NUMBER = re.compile(r'\d+(?:\.\d+)?')


def _numbers(text):
    """文字里的数字，千分位 128,600 按一个数算。"""
    return [Decimal(item) for item in NUMBER.findall(re.sub(r'(?<![\d.])\d{1,3}(?:,\d{3})+(?![\d,])', lambda m: m[0].replace(',', ''), text))]


_APART = re.compile(r'满分|目标|计划|合计|总计|总数|总额|标准|平均')


def _chinese(match):
    number, digits = int(match[0]), '零一二三四五六七八九'
    if number > 99:
        return ''.join(digits[int(item)] for item in match[0])
    ten, one = divmod(number, 10)
    return (('' if ten == 1 else digits[ten]) + '十' if ten else '') + (digits[one] if one or not ten else '')


def _listing(text):
    """取出清单，统一常见写法：行名里的数字改成中文（11月 → 十一月），数值后的单位（3200个）移到行名后面。"""
    block = re.search(r'```[ \t]*(?:\r?\n)?data[ \t]*\r?\n(.*?)(?:```|\Z)', text, re.S)
    if not block:
        return None
    block = re.sub(r'(?<=\d),(?=\d{3}(?!\d))', '', block[1])  # 128,600 的逗号不是分隔
    names = {name.strip() for name in re.findall(r'^([^\[\]［］(（【:：=\n]+?)[ \t]*(?=[\[［(（【:：])', block, re.M)}
    for name in sorted(names, key=len, reverse=True):
        plain = re.sub(r'\d+', _chinese, re.sub(r'\s+', '', name))
        if plain != name and plain not in names:
            block = re.sub(r'(?<![\w.])' + re.escape(name) + r'(?=\s*[\[［(（【:：])', plain, block)
    lines = []
    for line in block.splitlines():
        found = []
        line = re.sub(r'([=:：]\s*-?\d+(?:\.\d+)?)\s*((?![万亿千百])[^\W\d_]{1,3})(?=\s*(?:[,，;；、]|$))', lambda match: found.append(match[2]) or match[1], line)
        if found and not re.match(r'[^:：=]*[\[［(（【]', line):
            line = re.sub(r'\s*([:：])', lambda match: '[' + '/'.join(dict.fromkeys(found)) + ']' + match[1], line, count=1)
        lines.append(line)
    return '\n'.join(lines)


def copied(text, source):
    """清单里直接写出的数字必须来自原话；返回对不上的数字。算式和名称里的数字不查。"""
    block = _listing(text)
    spoken = _numbers(source)
    known = set(spoken)
    values = re.findall(r'(?:=|[:：])\s*-?(\d+(?:\.\d+)?)\s*%?\s*(?=[,，;；\n]|\Z)', (block or '').strip())
    used = [Decimal(item) for item in values]
    # 原话说一次的大数被填进好几项，也算抄错
    return [item for item in dict.fromkeys(values) if Decimal(item) not in known or Decimal(item) > 100 and used.count(Decimal(item)) > max(2, spoken.count(Decimal(item)))]


def _set_apart(data, units):
    """混在各项里的满分、合计、目标不是其中一项，单独成行。"""
    result = {}
    for name, row in data.items():
        if isinstance(row, dict) and len(row) >= 4:
            for item, value in row.items():
                # 有一项正好等于其余各项之和：它是总数
                if value > 0 and value * 2 == sum(row.values()) and min(row.values()) >= 0 and '阶段' not in units.get(name, ''):
                    result[name + '合计'] = value
                    units[name + '合计'] = units.get(name, '')
                    row = {key: other for key, other in row.items() if key != item}
                    break
        if isinstance(row, dict) and sum(not _APART.search(item) for item in row) >= 2:
            for item in [item for item in row if _APART.fullmatch(item)]:
                result[name + item] = row[item]
                units[name + item] = units.get(name, '')
                row = {key: value for key, value in row.items() if key != item}
        result[name] = row
    return result


def parse(text, source=''):
    """数据清单 → (数据, 单位)；没有可用数据返回 (None, {})。"""
    block = _listing(text)
    if not block:
        return None, {}
    units = {match[1].strip(): match[2].strip() for match in _UNIT.finditer(block)}
    data = parse_data(_UNIT.sub(r'\1', block))
    if not data or sum(len(row) if isinstance(row, dict) else 1 for row in data.values()) > MAX_ITEMS:
        return None, {}
    percents = {Decimal(item) for item in re.findall(r'(\d+(?:\.\d+)?)\s*[%％]', source)}
    for name, row in data.items():
        values = set(row.values()) if isinstance(row, dict) else {row}
        if percents and values <= percents and len(values) > 1:
            units[name] = '%'  # 原话里带百分号的数，单位写错时改回来
    return _set_apart(data, units), units


def _with(value, unit):
    text = _render(value)
    return text if text.endswith('%') or not unit else text + (unit if unit == '%' else ' ' + unit)


def _change(now, before):
    if not before:
        return ''
    return '（' + _render(_Percent(abs((now - before) / before * 100))) + '）'


def _moved(now, before, unit, up='增加', down='减少'):
    if now == before:
        return '持平'
    return (up if now > before else down) + ' ' + _with(abs(now - before), '个百分点' if unit == '%' else unit) + ('' if unit == '%' else _change(now, before))


def _listed(names):
    return f'{len(names)} 项' + ('：' + '、'.join(names) if names else '')


def derived(data, units):
    """回答常要用、模型又常漏列的推算：按用量折算的金额、人均、单耗、利润率、毛利率、毛利额。返回 (数据, 单位)。"""
    rows = {name: row for name, row in data.items() if isinstance(row, dict) and len(row) > 1 and '阶段' not in units.get(name, '')}
    result, marks = {}, {}

    def add(name, unit, values):
        if name not in data and not any(values == row for row in data.values()):
            result[name], marks[name] = values, unit

    def unit_of(name):
        return units.get(name, '')

    for price, row in rows.items():
        rate = re.fullmatch(r'(万?元)\s*/\s*(\w+)', unit_of(price))
        for amount, value in data.items() if rate else ():
            if isinstance(value, Decimal) and unit_of(amount) == rate[2]:
                add(amount + '对应金额', rate[1], {item: each * value for item, each in row.items()})
    for first, a in rows.items():
        for second, b in rows.items():
            if first == second or set(a) != set(b) or min(b.values()) <= 0:
                continue
            one, other = unit_of(first), unit_of(second)
            countable = all(unit and not re.search(r'[%％元分天度/]', unit) for unit in (one, other)) and one != other
            if countable and (other == '人' or re.search(r'产出|产量|件数|完成', second) and re.search(r'用|耗|工时|加班', first)):
                add(f'每{other}{first}', one, {item: a[item] / b[item] for item in a})
            if one == other and re.search(r'利润$', first) and re.search(r'营收|收入|销售额|营业额', second) and not any('利润率' in name for name in data):
                add(first + '率', '%', {item: _Percent(a[item] / b[item] * 100) for item in a})
            if one == other and re.search(r'单价|售价', first) and re.fullmatch(r'(单位|单件)?成本', second):
                if min(a.values()) > 0 and not any('毛利率' in name for name in data):
                    add('毛利率', '%', {item: _Percent((a[item] - b[item]) / a[item] * 100) for item in a})
                sold = next((name for name, row in rows.items() if '销量' in name and set(row) == set(a)), None)
                if sold:
                    add('毛利额', one, {item: (a[item] - b[item]) * rows[sold][item] for item in a})
    return result, marks


def table(data, units):
    """把每组数据能得出的结论写成文字，模型只需引用。"""
    extra, marks = derived(data, units)
    data, units = {**data, **extra}, {**units, **marks}
    lines = []
    stages = [name for name in data if '阶段' in units.get(name, '')]
    units = {name: re.sub(r'[，,、\s]*阶段', '', unit) for name, unit in units.items()}
    rows = {name: row for name, row in data.items() if isinstance(row, dict)}
    singles = {name: value for name, value in data.items() if isinstance(value, Decimal)}
    # 比率、单价、分数这类数据相加没有意义
    adds = {name: units.get(name, '') not in ('%', '分', '天', '度', '℃') and not any(isinstance(item, _Percent) for item in row.values())
            and name not in stages and not re.search(r'率|比|均|价|分$|评分|满意|^每', name) and '/' not in units.get(name, '')
            and not (name.endswith('成本') and any(re.search(r'单价|售价', other) for other in rows)) for name, row in rows.items()}
    with localcontext() as context:
        context.prec = 40
        for name, value in singles.items():
            lines.append(f'【{name}】{_with(value, units.get(name, ""))}')
        for name in stages:
            if not isinstance(data[name], dict) or len(data[name]) < 2 or min(data[name].values()) <= 0:
                continue
            items, unit = list(data[name].items()), units.get(name, '')
            steps = {f'{a}到{b}': (x, y) for (a, x), (b, y) in zip(items, items[1:])}
            lost = {step: x - y for step, (x, y) in steps.items()}
            rate = {step: _Percent((x - y) / x * 100) for step, (x, y) in steps.items()}
            lines.append(f'【{name}】依次为 ' + '、'.join(f'{item} {_with(value, unit)}' for item, value in items)
                         + f'；从{items[0][0]}到{items[-1][0]}的整体转化率 {_render(_Percent(items[-1][1] / items[0][1] * 100))}')
            lines.append('  各步：' + '；'.join(f'{step} 流失 {_with(lost[step], unit)}，流失率 {_render(rate[step])}，转化率 {_render(_Percent(100 - rate[step]))}' for step in steps))
            lines.append(f'  流失数量最多的一步：{max(lost, key=lost.get)} {_with(max(lost.values()), unit)}；流失率最高的一步：{max(rate, key=rate.get)} {_render(max(rate.values()))}')
        for name, row in rows.items():
            if name in stages:
                continue
            unit, ordered, total = units.get(name, ''), _ranked(row), sum(row.values(), Decimal(0))
            if _mixed(unit):
                lines.append(f'【{name}】共 {len(row)} 项，单位各不相同，不能相加、平均或互相排名：' + '、'.join(f'{item} {_render(value)}' for item, value in row.items()))
                continue
            share = adds[name] and total > 0 and min(row.values()) >= 0
            head = f'【{name}】共 {len(row)} 项'
            if adds[name]:
                head += f'，合计 {_with(total, unit)}'
            # 比率和单价直接平均不等于总体水平，不给
            computed = any(isinstance(value, _Percent) for value in row.values()) or bool(re.search(r'率|价|比|每|人均', name))
            lines.append(head if computed else head + f'，平均 {_with(total / len(row), unit)}')
            lines.append('  从高到低：' + '；'.join(
                f'第{1 + sum(v > value for v in row.values())} {item} {_with(value, unit)}' + (f'（占 {_render(_Percent(value / total * 100))}）' if share else '')
                for item, value in ordered))
            if len(row) > 1:
                top, low = ordered[0], ordered[-1]
                lines.append(f'  最高与最低相差 {_with(Decimal(top[1]) - Decimal(low[1]), "个百分点" if unit == "%" else unit)}')
            if share and len(row) > 2:
                lines.append(f'  前两项（{ordered[0][0]}、{ordered[1][0]}）合计 {_with(ordered[0][1] + ordered[1][1], unit)}，占 {_render(_Percent((ordered[0][1] + ordered[1][1]) / total * 100))}')
            whole = next((other for other in singles if unit == '%' and re.search(r'总|合计', other) and units.get(other, '') != '%'), None)
            if whole and abs(total - 100) <= Decimal('0.5'):
                lines.append(f'  按【{whole}】折算：' + '；'.join(f'{item} {_with(singles[whole] * value / 100, units.get(whole, ""))}' for item, value in ordered)
                             + f'；前两项（{ordered[0][0]}、{ordered[1][0]}）合计占 {_render(_Percent(ordered[0][1] + ordered[1][1]))}')
            if _in_time(row):
                items = list(row.items())
                lines.append('  按先后逐期：' + '；'.join(f'{b} 较 {a} {_moved(y, x, unit)}' for (a, x), (b, y) in zip(items, items[1:])))
                lines.append(f'  首尾：{items[-1][0]} 较 {items[0][0]} {_moved(items[-1][1], items[0][1], unit)}')
            for other, value in singles.items():
                if units.get(other, '') != unit:
                    continue
                title = f'  与【{other}】{_with(value, unit)} 比：'
                if re.search(r'总|合计|共|全部|整体', other):
                    # 总数只和合计比，拿来比单项没有意义
                    if adds[name]:
                        lines.append(title + f'合计比它{_moved(total, value, unit, "多", "少")}' + (f'，是它的 {_render(_Percent(total / value * 100))}' if value else ''))
                    continue
                above, below = ([item for item, v in row.items() if test(v)] for test in (lambda v: v > value, lambda v: v < value))
                lines.append(title + f'高于的 {_listed(above)}；低于的 {_listed(below)}；平均比它{_moved(total / len(row), value, unit, "高", "低")}'
                             + (f'；{len(row)} 项都按它算应为 {_with(value * len(row), unit)}，实际{_moved(total, value * len(row), unit, "多", "少")}，完成 {_render(_Percent(total / (value * len(row)) * 100))}' if adds[name] and value else ''))
                lines.append('  逐项与它比：' + '；'.join(f'{item} {_moved(v, value, unit, "高", "低")}' for item, v in row.items()))
        names = list(rows)
        for i, first in enumerate(names):
            for second in names[i + 1:]:
                if set(rows[first]) != set(rows[second]) or units.get(first, '') != units.get(second, '') or first in extra or second in extra:
                    continue
                if any(isinstance(value, _Percent) for value in [*rows[first].values(), *rows[second].values()]) and units.get(first, '') != '%':
                    continue  # 已经是算出来的幅度，不再拿去比
                earlier = re.compile(r'前|上[月周年季期]|去年|同期|计划|目标|预算|原')
                later = re.compile(r'后|本[月周年季期]|今年|实际|现')
                order = _follows(first, second)
                if order is None and not (earlier.search(first) or earlier.search(second) or later.search(first) or later.search(second)):
                    # 两个不同的量（如单价和成本），没有先后，只说高低和相差多少
                    a, b, unit = rows[first], rows[second], '' if _mixed(units.get(first, '')) else units.get(first, '')
                    lines.append(f'【{first} 与 {second}】逐项：' + '；'.join(f'{item} {first}{_level(a[item], b[item], second, unit)}' for item in a)
                                 + f'；{first}低于{second}的 {_listed([item for item in a if a[item] < b[item]])}')
                    continue
                now, before = (first, second) if order else (second, first) if order is False or earlier.search(first) or later.search(second) and not later.search(first) else (first, second)
                a, b, unit = rows[now], rows[before], units.get(now, '')
                moves = {item: Decimal(a[item]) - Decimal(b[item]) for item in a}
                more, less = [k for k, v in moves.items() if v > 0], [k for k, v in moves.items() if v < 0]
                lines.append(f'【{now} 与 {before} 比】' + (f'合计{_moved(sum(a.values()), sum(b.values()), unit)}；' if adds[now] and adds[before] else '')
                             + f'平均{_moved(sum(a.values()) / len(a), sum(b.values()) / len(b), unit)}')
                lines.append('  逐项：' + '；'.join(f'{item} {_moved(a[item], b[item], unit)}' for item in a))
                lines.append(f'  增加的 {_listed(more)}；减少的 {_listed(less)}')
                if more:
                    best = max(moves.values())
                    lines.append('  增加最多：' + '、'.join(k for k in more if moves[k] == best) + ' ' + _with(best, '个百分点' if unit == '%' else unit) + _widest(a, b, more, '增幅', max))
                if less:
                    worst = min(moves.values())
                    lines.append('  减少最多：' + '、'.join(k for k in less if moves[k] == worst) + ' ' + _with(-worst, '个百分点' if unit == '%' else unit) + _widest(a, b, less, '降幅', min))
    return '\n'.join(lines)


_PERIODS = '一二三四五六七八九十'


def _period(name):
    """行名开头的月份或季度 → (序号, 其余文字)；不是则返回 None。"""
    match = re.match(r'([一二三四五六七八九十]{1,2})(月份?|季度|周)(.*)$', name)
    if not match:
        return None
    ten, _, one = match[1].rpartition('十')
    return (10 if '十' in match[1] else 0) + (_PERIODS.index(one) + 1 if one else 0), match[2] + match[3]


def _follows(first, second):
    """同一个量的两个时期：first 在 second 之后为 True，之前为 False，看不出为 None。"""
    a, b = _period(first), _period(second)
    if not a or not b or a[1] != b[1] or a[0] == b[0]:
        return None
    return a[0] > b[0] if abs(a[0] - b[0]) < 11 else a[0] < b[0]  # 一月在十二月之后


def _mixed(unit):
    """个/卷/张 这样各项单位不同；元/吨 是单价，不算。"""
    return '/' in unit and '元' not in unit and all(len(part) == 1 for part in unit.split('/'))


def _level(value, other, name, unit):
    if value == other:
        return f'与{name}相同'
    return ('比' + name + ('高 ' if value > other else '低 ')) + _with(abs(value - other), '个百分点' if unit == '%' else unit)


def _widest(now, before, items, label, choose):
    """数量变化最大和幅度变化最大常常不是同一项，分开写明。"""
    rates = {item: (now[item] - before[item]) / before[item] for item in items if before[item] > 0}
    if not rates:
        return ''
    edge = choose(rates.values())
    return f'；{label}最大：' + '、'.join(k for k, v in rates.items() if v == edge) + ' ' + _render(_Percent(abs(edge) * 100))


def _in_time(row):
    return len(row) > 2 and all(re.search(r'周|月|日|季|年|天|号$|星期', item) for item in row) and not all(re.search(r'号机|号线', item) for item in row)


FACTS_NOTICE = '''以下是程序根据本轮数据算好的事实表，准确无误。写回答时数字、名称、方向、名次都照它写，不要自己再算，不要说与它不符的话；表里没有的推算不写。事实表是给你看的，不要提到它。
'''


def _write_instructions():
    """第二步的规则：可视化部分与原规则完全相同，只把“写公式”换成“照事实表写”。"""
    visual = VISUAL_INSTRUCTIONS[VISUAL_INSTRUCTIONS.index('# 什么时候用可视化'):VISUAL_INSTRUCTIONS.index('示例（用户给了')]
    formulas = re.search(r'^\{\{公式\}\}.*\n', visual, re.M)
    visual = visual.replace(formulas[0], '图表的名称和数值写成数组，如 ["物流", "差旅"]、[12.4, 8.6]；排名图表按从高到低排，时间按先后排。\n')
    return '''# 数字照事实表写
对话末尾有程序算好的事实表。回答里的数字、名称、名次、增减方向、高于低于谁，都从事实表里找到对应的一句照着写，直接写结果，不写公式、{{ }} 和 ```data 块。
- 事实表和用户原话里都没有的数不写，也不要自己推算；「过半」「接近三成」「两倍」这类概括只在和表里的数完全相符时才写。
- 一个数字归谁，以事实表同一句里的名称为准。「数量增加最多」和「增幅最大」可能不是同一项，分清楚再写。
- 挑最能回答问题的几条写，不要把表逐条复述；原因和建议是你的判断，要和表里的事实对得上。

''' + visual + '''示例（本月费用：差旅 8.6 万、招待 3.2 万、物流 12.4 万，上月合计 25 万）：
本月合计 24.2 万元，比上月减少 0.8 万元；物流最高，占 51.2%。
```visual ocean
root = Card([head, kpis, title, chart, next])
head = CardHeader("本月费用", "共 3 项")
kpis = OverviewCardBlock([k1, k2])
k1 = OverviewCardItem("total", Text("text", "本月合计"), MetricIndicatorInline("24.2 万元", "较上月 ↓3.2%"))
k2 = OverviewCardItem("top", Text("text", "最大项"), MetricIndicatorInline("12.4 万元", "物流"))
title = InlineHeader("各项费用", "单位：万元，从高到低")
chart = HorizontalBarChart(["物流", "差旅", "招待"], [Series("费用", [12.4, 8.6, 3.2])])
next = FollowUpBlock([FollowUpItem("物流费怎么压"), FollowUpItem("写成一段汇报")])
```

这一轮用户给了一组数据，适合用 visual 块；root 的最后一项永远是 FollowUpBlock；主题按内容选：生产、设备、能耗、安全用 forest，AI 和学习培训用 violet，活动、员工关怀、食堂用 coral，其余用 ocean。结论只写一遍，想好就直接写正式回答，不写草稿。'''


WRITE_INSTRUCTIONS = _write_instructions()


def problems(source, facts, reply):
    """程序能确定的毛病：来历不明的数、自言自语、露出的草稿、对不齐的表格、没按顺序的“从高到低”。"""
    found = []
    if re.search(r'\{\{|```[ \t]*data|抱歉|重写|改正|更正|检查[:：]|事实表|Wait|Hmm|Let me', reply):
        found.append('回答里有草稿、公式或自我更正，只写最终内容')
    if len(re.findall(r'```[ \t]*visual', reply)) != 1 or not re.search(r'```[ \t]*visual[^\n]*\n.*?^```', reply, re.S | re.M):
        found.append('要有且只有一个完整的 visual 块')
    elif 'FollowUpBlock' not in reply:
        found.append('visual 块最后缺少 FollowUpBlock')
    known = set(_numbers(source + ' ' + facts))
    for value in [value for value in known if value >= 10000]:
        known |= {round(value / 10000, places) for places in (0, 1, 2)}  # 128600 元写成 12.86 万元
    plain = {Decimal(item) for item in NUMBER.findall(reply)}  # 图表数组 [120,800] 不是千分位
    strange = [value for value in dict.fromkeys(_numbers(reply)) if value not in known and (value > 12 or value % 1) and (value in plain or len(str(value)) > 6)]
    if strange:
        found.append('这些数在数据和事实表里都没有，删掉或改成表里的数：' + '、'.join(format(value, 'f') for value in strange[:8]))
    for columns in re.findall(r'Table\(\[(.*)\]\)', reply):
        sizes = {_length(cells) for cells in re.findall(r'Col\("[^"]*",\s*(\[[^\]]*\])', columns)} - {None}
        if len(sizes) > 1:
            found.append('表格各列的行数不一致')
    for series in re.findall(r'(?:Bar|Line|Area)Chart\(\[[^\]]*\],\s*\[(Series\(.*?\]\)(?:,\s*Series\(.*?\]\))+)', reply):
        tops = [max((abs(Decimal(item)) for item in NUMBER.findall(values)), default=Decimal(0)) for values in re.findall(r'\[([^\]]*)\]', series)]
        if min(tops) > 0 and max(tops) / min(tops) >= 10:
            found.append('同一张图里几组数相差十倍以上，小的看不出变化：分成两张图，各写各的单位（图表没有左右双轴）')
    if '从高到低' in reply:
        for values in re.findall(r'HorizontalBarChart\(\[[^\]]*\],\s*\[Series\("[^"]*",\s*\[([^\]]*)\]\)\]', reply):
            try:
                row = [Decimal(item) for item in values.split(',')]
            except ArithmeticError:
                continue
            if row != sorted(row, reverse=True):
                found.append('写了从高到低，但图表没有按从高到低排列')
    return found


_LINE = re.compile(r'^\s*([A-Za-z_]\w*)\s*=\s*(.*)$')


def tidy(text):
    """补上写了却没放进版面的组件；图表后面的文字挪到图表前面，让“接着问”收尾。"""
    match = re.search(r'```[ \t]*visual[^\n]*\n(.*?)^```[ \t]*$', text, re.S | re.M)
    if not match:
        return text
    lines = match[1].splitlines()
    parts = {found[1]: found[2] for found in map(_LINE.match, lines) if found}
    root = re.fullmatch(r'Card\(\[([\w\s,]*)\]\)', parts.get('root', '').strip())
    if root:
        order = [name.strip() for name in root[1].split(',') if name.strip()]
        used = {name: set(re.findall(r'[A-Za-z_]\w*', re.sub(r'"(?:\\.|[^"\\])*"', '', body))) & set(parts) for name, body in parts.items()}
        reach, queue = set(), list(order)
        while queue:
            name = queue.pop()
            if name not in reach:
                reach.add(name)
                queue += used.get(name, ())
        inside = set().union(*(used[name] for name in parts if name not in reach and name != 'root'), set())
        before = None
        for name in parts:
            if name in order:
                before = name
            elif name not in reach and name != 'root' and name not in inside:
                order.insert(order.index(before) + 1 if before else 0, name)
                before = name
        last = [name for name in order if parts.get(name, '').startswith('FollowUpBlock')]
        order = [name for name in order if name not in last] + last
        lines = [f'root = Card([{", ".join(order)}])' if line.lstrip().startswith('root ') or line.lstrip().startswith('root=') else line for line in lines]
    head, tail = text[:match.start()].rstrip(), text[match.end():].strip()
    if not tail:
        return text[:match.start(1)] + '\n'.join(lines) + '\n' + text[match.end(1):]
    opening = match[0].split('\n', 1)[0]
    return '\n\n'.join(part for part in (head, tail) if part) + '\n\n' + opening + '\n' + '\n'.join(lines) + '\n```'


def _retold_value(value, old, new):
    if isinstance(value, dict):
        return {key: _retold_value(item, old, new) for key, item in value.items()}
    if isinstance(value, list):
        return [_retold_value(item, old, new) for item in value]
    return new if value == old else value


PIECES = 40


def _retold(lines, old, new):
    """把数据流里的整段回答换成整理后的文字，并分成几十段交出去：仍是逐步显示，但不必照几百个小段重放。"""
    sent = False
    for line in lines:
        event = _event(line)
        if not event:
            if not line.startswith(b'event:'):
                yield line
        elif event.get('type') != 'response.output_text.delta':
            yield b'data: ' + json.dumps(_retold_value(event, old, new), ensure_ascii=False).encode() + b'\n'
        elif not sent:
            sent = True
            size = max(1, len(new) // PIECES + 1)
            for start in range(0, len(new), size):
                yield b'data: ' + json.dumps({**event, 'delta': new[start:start + size]}, ensure_ascii=False).encode() + b'\n\n'


def _length(cells):
    try:
        return len(json.loads(cells))
    except ValueError:
        return None


CHECK_INSTRUCTIONS = '''你负责核对一份回答，只找会误导人的错误。对照用户原话和程序算好的事实表，逐句看正文、指标卡、标题、表格和提示：
- 数字配错了对象、单位或含义（如把占比说成转化率、把平均每项说成人均）；
- 谁最高、最低、最多、最大、第几、共几项、谁增谁减说错；
- 概括不符（如「都」「只有」「连续」「过半」「接近」「之后几个月」与事实对不上）；
- 前后矛盾，或语句不通、词语写错。
建议、可能的原因、措辞风格、写得多少、没有提到某项，都不算错误。图表代码的格式不用管。
拿不准、可改可不改、或核对后发现没错的，一律不输出。
没有错误只输出：通过
有错误每行输出一条：原文片段 → 应改成什么。不写别的。'''


def verdict(text):
    """核对结果 → 确实要改的几条。"""
    text = text.strip()
    if text.startswith('通过'):
        return []
    lines = [line.strip() for line in text.splitlines() if '→' in line and len(line) < 400]
    return [line for line in lines if not re.search(r'无误|无需|不需要改|不列为|表述(?:正确|成立)|可接受|没有错', line)]

REWRITE_NOTICE = '上一版回答有下面的问题。请重新写出完整的最终回答，只改这些地方，其余保持不变，不要提到修改：\n'


def summary(data, units):
    """给用户看的过程说明：整理了哪些数据、算出了什么。"""
    stages = [name for name, unit in units.items() if '阶段' in unit]
    units = {name: re.sub(r'[，,、\s]*阶段', '', unit) for name, unit in units.items()}
    listed = '、'.join(f'{name} {len(value)} 项' if isinstance(value, dict) else name for name, value in list(data.items())[:4])
    if len(data) > 4:
        listed += f'等 {len(data)} 组'
    row_name, row = next(((name, value) for name, value in data.items() if isinstance(value, dict)), (None, None))
    if not row or len(row) < 2:
        return listed, ''
    if row_name in stages:
        (first, start), (last, end) = list(row.items())[0], list(row.items())[-1]
        return listed, f'从{first}到{last}的整体转化率 {_render(_Percent(end / start * 100))}' if start else ''
    top, low = _ranked(row)[0], _ranked(row)[-1]
    unit = units.get(row_name, '')
    return listed, f'{row_name}最高的是{top[0]}（{_with(top[1], unit)}），最低的是{low[0]}（{_with(low[1], unit)}）'


def _text(item):
    content = item.get('content') if isinstance(item, dict) else None
    if isinstance(content, str):
        return content
    return '\n'.join(part.get('text') or '' for part in content or [] if isinstance(part, dict))


MAX_SOURCE = 12000
RECENT = 8


def source_of(inputs):
    """对话里有没有值得先算的数据。返回 (最近的对话, 全部文字)；不适合时返回 None。"""
    talk = [item for item in inputs if isinstance(item, dict) and item.get('role') in ('user', 'assistant')][-RECENT:]
    if not talk or talk[-1].get('role') != 'user' or any(isinstance(item, dict) and item.get('type') in ('function_call', 'function_call_output') for item in inputs[inputs.index(talk[-1]):]):
        return None
    text = '\n'.join(map(_text, talk))
    if len(NUMBER.findall('\n'.join(_text(item) for item in talk if item['role'] == 'user'))) < 3 or len(text) > MAX_SOURCE:
        return None
    return talk, text


def _add(total, usage):
    for key, value in (usage or {}).items():
        if isinstance(value, dict):
            total[key] = _add(total.get(key) or {}, value)
        elif type(value) is int:
            total[key] = total.get(key, 0) + value
        else:
            total.setdefault(key, value)
    return total


# 用户选的推理强度 → (写回复, 核对)。自动是默认档；手动调高时写得更细，数字依据相同
EFFORTS = {'auto': ('none', 'low'), 'low': ('none', 'low'), 'high': ('low', 'low'), 'max': ('high', 'low')}
CHECK_TOKENS = 1200  # 自动档核对的思考上限，约 4 秒
PATIENCE = 7  # 自动档改写后超过这个秒数，只做程序检查就交付
MINOR = re.compile(r'从高到低|缺少 FollowUpBlock|行数不一致|相差十倍')  # 影响观感、不影响数字对错的毛病
ENDED = ('response.completed', 'response.incomplete', 'response.failed')


def _event(line):
    if not line.startswith(b'data:') or line[5:].strip() == b'[DONE]':
        return None
    return json.loads(line[5:])


def stream(send, body, rules, note, write='none', check='low'):
    """先算再写。send(请求) 逐行给出模型的数据流；这里产出同样格式的一条流，用量合并到结尾。

    任何一步不合适就原样走普通请求 body，所以最坏情况只是多等一次列数据的时间。
    """
    used = {}

    def ask(instructions, inputs, effort, limit=None):
        request = {**body, 'instructions': instructions, 'input': inputs, 'reasoning': {'effort': effort}, 'tools': [], 'tool_choice': 'none'}
        if limit:
            request['max_output_tokens'] = min(limit, body.get('max_output_tokens') or limit)
        kept, text, done, beat = [], '', False, time.monotonic()
        for line in send(request):
            kept.append(line)
            event = _event(line)
            if event and event.get('type') == 'response.output_text.delta':
                text += event.get('delta') or ''
            elif event and event.get('type') in ENDED:
                _add(used, event.get('response', {}).get('usage'))
                done = event['type'] == 'response.completed'
            if time.monotonic() - beat > .25:
                beat = time.monotonic()
                yield b': working\n\n'  # 注释行：让外层有机会响应停止
        return (text if done else None), kept

    def finish(lines):
        for line in lines:
            event = _event(line)
            if event and event.get('type') in ENDED and used:
                own = event['response'].get('usage')
                event['response']['usage'] = _add(_add({}, used), own) if lines is not draft else used
                line = b'data: ' + json.dumps(event, ensure_ascii=False).encode() + b'\n'
            yield line

    draft = None
    found = source_of(body['input'])
    if found:
        draft = yield from _compose(ask, body, rules, note, write, check, *found)
    yield from finish(draft if draft else send(body))


def _compose(ask, body, rules, note, write, check, talk, source):
    """返回可以直接交出去的模型数据流；不适合先算时返回 None。"""
    text, _ = yield from ask(EXTRACT_INSTRUCTIONS, talk, 'none', 2000)
    wrong = copied(text or '', source)
    unread = not wrong and text and _listing(text) and not parse(text, source)[0]
    if wrong or unread:
        text, _ = yield from ask(EXTRACT_INSTRUCTIONS, [*talk, {'role': 'assistant', 'content': text}, {'role': 'user', 'content':
            ('这些数和原话对不上：' + '、'.join(wrong) if wrong else '格式读不懂：每行写成 行名[单位]: 项目=数字, 项目=数字，行名不含数字和空格，数字后不带单位') + '。重新输出完整的数据块：只抄原话里的数字，总数和目标只写一次，推算的写成算式。'}], 'none', 2000)
    if not text or copied(text, source):
        return None
    data, units = parse(text, source)
    if not data:
        return None
    facts = table(data, units)
    listed, result = summary(data, units)
    note('整理数据：' + listed)
    if result:
        note('算好了：' + result)
    began, quick = time.monotonic(), write == 'none'
    inputs = [*body['input'], {'role': 'developer', 'content': FACTS_NOTICE + facts}]
    note('正在写回复')
    text, lines = yield from ask(rules, inputs, write)
    for attempt in range(3):
        if not text:
            return None
        neat = tidy(text)
        lines, text = list(_retold(lines, text, neat)), neat
        certain = problems(source, facts, text)
        late = attempt and quick and time.monotonic() - began > PATIENCE
        if attempt == 2 or late and not certain:
            # 剩下的只是观感问题就交付：重新走普通请求更慢，也更容易写错数
            return lines if all(map(MINOR.search, certain)) else None
        if late:
            note(f'还有 {len(certain)} 处要改，正在改写')
            text, lines = yield from ask(rules, [*inputs, {'role': 'assistant', 'content': text}, {'role': 'user', 'content': REWRITE_NOTICE + '\n'.join(certain)}], write)
            continue
        note('正在核对数字和结论')
        question = [{'role': 'user', 'content': f'【用户原话】\n{source}\n\n【事实表】\n{facts}\n\n【回答】\n{text}'}]
        answer, _ = yield from ask(CHECK_INSTRUCTIONS, question, check, CHECK_TOKENS if check == 'low' and write == 'none' else 3500)
        if answer is None:  # 想得太久没说完：改用不思考的快速核对
            answer, _ = yield from ask(CHECK_INSTRUCTIONS, question, 'none', 1500)
        issues = certain + verdict(answer or '')
        if not issues:
            note('核对通过')
            return lines
        note(f'核对出 {len(issues)} 处要改，正在改写')
        text, lines = yield from ask(rules, [*inputs, {'role': 'assistant', 'content': text}, {'role': 'user', 'content': REWRITE_NOTICE + '\n'.join(issues)}], write)
    return None
