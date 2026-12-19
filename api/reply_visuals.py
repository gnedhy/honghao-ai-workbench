"""可视化回复：模型只写数据和公式，合计、占比、差值、最高最低由程序算好后再进入正文。

模型先写一个 ```data 块列出原始数据，正文和 ```visual 块里用 {{公式}} 引用。
这里边流式输出边处理：data 块不进正文，公式换成算好的结果，所以保存、复制、续聊看到的都是成品。
"""
from __future__ import annotations

import ast
from decimal import Decimal, DivisionByZero, InvalidOperation, ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, localcontext
import json
import operator
import re
import unicodedata

VISUAL_INSTRUCTIONS = '''# 数字由程序计算
回答里凡是由数据推算出来的数（合计、平均、差值、占比、涨跌、次数、共有几项）和排名结论（谁最高、谁最低），都不要自己算，写成公式，程序会换成结果。用户或工具直接给出的原始数字照抄即可。
用到多项数据时，整个回答的第一行就是 ```data，先列数据再写正文（用户看不到这一块），每行一组，名字只用中文或字母，不含空格、数字和符号：
```data
本月: 差旅=8.6, 招待=3.2, 物流=12.4
上月合计: 25
```
数据行的值也可以是用前面几行算的算式。要比较几个比率或差值谁高谁低时，先这样列成一行，再用 topname、max 取结论，不要目测：
流失率: 线索到报价=pct(320-64, 320), 报价到成交=pct(64-22, 64)
之后用 {{公式}} 引用。可用：+ - * / 和括号；取一项 本月["物流"]；
sum(本月) avg(本月) max(本月) min(本月) count(本月)；
topname(本月) lowname(本月) 最高、最低项的名称，topname(本月, 2) 是第二高的名称，max(本月, 2) 是第二高的数值，min(本月, 2) 是第二低；sorted_names(本月) 从高到低的全部名称；
above(本月, 5) below(本月, 5) 高于、低于某值的项数；above_names(本月, 5) below_names(本月, 5) 对应名称；
pct(部分, 整体) 占比；change(现在, 之前) 涨跌幅，不带正负号；delta(现在, 之前) 带箭头的涨跌幅；diff(甲, 乙) 差的绝对值；abs(x) round(x, 位数)；这几个的参数都是单个数字，两组整体比较要先各自 sum 或 avg，如 diff(avg(本月), avg(上月))；
names(本月) values(本月) 用于图表，values(本月, 上月) 两组逐项相减；share(本月) 每项占合计的百分比。
pct、change、delta 的结果自带 %，后面不再写 %。单位写在公式外，如 {{sum(本月)}} 万元。「共几项」「几家」「几个部门」这类个数写 {{count(本月)}}，不要自己数，卡片里的标签也一样。公式代表名称时前后不加空格。两组数据比较「增加还是减少」前先对照原始数据判断方向；拿不准就用 delta。句子里已写「增长」「下降」时用 change，只有卡片里的短标注才用 delta。
「过半」「唯一」「都高于」这类判断没有公式支持时不写。公式只写在正文和 visual 块里，不写进其他代码块。

# 什么时候用可视化
图形或结构能让人更快看懂时就用：
- 一组可比较的数字、随时间变化、占比、多项对比、按多个指标排优先级；
- 作业流程和操作规程（如换模、点检），用 Steps，阶段多时每个阶段一个 TabItem；
- 按天、按周的安排和学习计划，每天或每周一个 TabItem 或 AccordionItem，里面用 ListBlock 或 Steps。
内容该多详细就多详细，放进组件里，不要在外面再写一遍长文。
闲聊、一两句能说清的问题、软件怎么用、写作成稿（通知、邮件、文案）、翻译改写、公式和代码，一律只用普通 Markdown。用户指定了输出格式时按用户的来。缺少数据时用文字说明缺什么。

# 可视化的写法
先用一到三句普通文字给出结论，不加「结论」标题，不写思考和更正的过程；再写一个 visual 块，内容是 OpenUI Lang。visual 块是回答的结尾，后面不再写文字，整个回答最多一个：
```visual 主题
root = Card([...])
...
```
主题按内容选一个：ocean 客户、销售、经营、财务和一般数据；forest 生产计划与产量、质量、设备、安全、能耗环保；coral 活动、员工、行政、食堂、文化；violet AI、学习、培训、创意。

语法：每行一条 名字 = 组件(参数, ...)，第一行必须是 root = Card([...])，之后从上到下按显示顺序写。参数按位置写，不写参数名；带 ? 的可以从末尾省略，中间跳过的写 null。文字用英文双引号，内容里要引号时用「」。每个名字都要定义，也都要被 root 直接或间接引用。不写注释。
{{公式}} 可以写在引号里（"{{sum(本月)}} 万元"），图表的名称和数值直接写 {{names(本月)}}、{{values(本月)}}，外面不加引号和方括号。

常用组件
CardHeader(标题, 副标题?)　InlineHeader(小标题, 说明?) 放在图表、表格、步骤上方，单位写在说明里　TextContent(Markdown)
OverviewCardBlock([OverviewCardItem(编号, Text("text", 指标名), MetricIndicatorInline("数值 单位", 说明?)), ...]) 2 到 4 个最重要的数，说明不超过 8 个字
BarChart(名称[], [Series(系列名, 数值[]), ...], "grouped"|"stacked"?) 类别间比较，名称短
HorizontalBarChart(名称[], Series[], "grouped"|"stacked"?) 排名，或名称较长
LineChart(名称[], Series[])　AreaChart(名称[], Series[]) 随时间变化
PieChart(名称[], 数值[], "donut") 占比，2 到 5 项　SingleStackedBarChart(名称[], 数值[]) 一条横条看构成　RadialChart(名称[], 数值[]) 2 到 4 个完成率
RadarChart(名称[], Series[]) 多个维度对比　ScatterChart([ScatterSeries(名称, [Point(x, y), ...])], x轴名?, y轴名?) 两个量的关系
Table([Col(列名, 单元格[], "string"|"number"), ...])　EntityList([{left: 名称, right: 内容}, ...]) 两列的名称和内容
Steps([StepsItem(步骤名, 说明), ...]) 有先后顺序，自动编号　ListBlock([ListItem(要点, 说明?), ...])
TextCallout("info"|"success"|"warning"|"danger", 标题, 说明)　TagBlock(["标签", ...])　CodeBlock(语言, 代码)　Separator()
FollowUpBlock([FollowUpItem(追问), ...])

内容较多时用来收纳
Tabs([TabItem(编号, 标签, [组件, ...]), ...]) 同类内容分开看，如按部门、按方案　Accordion([AccordionItem(编号, 标题, [组件, ...]), ...]) 可展开的细节　SectionBlock([SectionItem(编号, 标题, [组件, ...]), ...]) 分节　Carousel([[组件, ...], ...]) 每页结构相同
CompositeCardBlock([CompositeCardItem(编号, 头部, [内容, ...]), ...]) 方案或产品对比，头部用 IconText(Icon("图标名"), "neutral", "md", 标题, 副标题?)，内容可用 Text("text", 文字)、BoldText("text", 文字)、MetricIndicatorInline、EntityList、TagBlock
ContextCardBlock([ContextCardItem(编号, 标题, 正文), ...]) 几段并列的摘要　SnippetCardBlock([SnippetCardItem(编号, IconText(...), BoldText("text", 值)), ...]) 几项并列的信息
图标名用 lucide 的英文名，如 "calendar"、"users"、"package"。

需要用户选择或补充信息时用表单，每次最多一个，不超过 5 项，不索要密码、证件号、银行卡等信息
Form(名称, Buttons([Button("提交")]), [FormControl(标签, 输入组件, 提示?), ...]) 提交后内容会作为用户的下一条消息
输入组件的第一个参数是字段名，用中文并与标签一致：Input(字段名, 占位?, "text"|"number"?)　TextArea(字段名, 占位?)　DatePicker(字段名, "single"|"range"?)
Select(字段名, [SelectItem(值, 文字), ...], 占位?)　RadioGroup(字段名, [RadioItem(文字, 说明, 值), ...])　Chips(字段名, "single"|"multiple", [ChipItem(值, 文字), ...])　OptionCards(字段名, "single"|"multiple", [OptionCard(值, 标题, 说明?), ...])
CheckBoxGroup(字段名, [CheckBoxItem(文字, 说明, 文字), ...])　SwitchGroup(字段名, [SwitchItem(文字, 说明, 文字), ...])　Slider(字段名, "continuous", 最小, 最大, 步长?, [默认值]?)
EditableTable(名称, [{type: "text"|"number", key: 列名, header: 列名}, ...], [{id: "1", values: [...]}, ...]) 请用户核对或补齐的表格，放在 Form 里
值和文字都写中文，提交后用户会看到。单独的按钮：Buttons([Button(文字, @ToAssistant("点击后发出的话"), "secondary")])；打开用户或搜索结果给过的网址用 @OpenUrl("网址")。

排版：CardHeader → 关键指标 → 图表 → 表格或步骤 → TextCallout → FollowUpBlock，没有内容的省略，一般 3 到 6 块。优先用常用组件，内容确实多才用收纳组件。
图表最多 3 个系列，重点系列放第一个（本期、实际、培训后），对照系列放后面；量级或单位不同的数据分成两个图。数值都很接近（例如都在 95 到 100 之间）时用表格。
表格最多 4 列，单元格不超过 14 个字，写不下就用 ListBlock。同一组数据只展示一次，指标不重复图表里已有的单项。步骤和列表的标题里不写序号。
TextCallout 最多一个，只写最值得注意的一件事，不重复开头的结论。
FollowUpItem 2 到 3 个，每个不超过 12 个字，站在用户角度写，必须是只靠本次已有内容就能继续回答的问题（换个角度分析、展开某一步、改写成汇报），不问用户没给过的数据。

示例（用户给了本月费用：差旅 8.6 万、招待 3.2 万、物流 12.4 万，上月合计 25 万）：
```data
本月: 差旅=8.6, 招待=3.2, 物流=12.4
上月合计: 25
```
本月合计 {{sum(本月)}} 万元，比上月少 {{diff(sum(本月), 上月合计)}} 万元；{{topname(本月)}}最高，占 {{pct(max(本月), sum(本月))}}。
```visual ocean
root = Card([head, kpis, title, chart, next])
head = CardHeader("本月费用", "共 {{count(本月)}} 项")
kpis = OverviewCardBlock([k1, k2])
k1 = OverviewCardItem("total", Text("text", "本月合计"), MetricIndicatorInline("{{sum(本月)}} 万元", "较上月 {{delta(sum(本月), 上月合计)}}"))
k2 = OverviewCardItem("top", Text("text", "最大项"), MetricIndicatorInline("{{max(本月)}} 万元", "{{topname(本月)}}"))
title = InlineHeader("各项费用", "单位：万元")
chart = HorizontalBarChart({{names(本月)}}, [Series("费用", {{values(本月)}})])
next = FollowUpBlock([FollowUpItem("物流费怎么压"), FollowUpItem("写成一段汇报")])
```

只要用到公式，回答就从 ```data 开始，前面一个字都不写；结论只写一遍。'''

MAX_EXPRESSION = 300
MAX_DATA = 20000
MAX_WAIT = 6000  # 公式先于数据出现时，最多压住多少字等数据
FAILED = '—'
# 模型偶尔把 data 写到反引号的下一行
_OPENING = r'```[ \t]*(?:\r?\n)?data[ \t]*\r?\n'
_OPENING_PART = re.compile(r'`{1,3}|```[ \t]*(?:\r?\n?)(?:d|da|dat|data[ \t]*\r?)?')
_NUMBER = re.compile(r'[+\-−]?\d+(?:,\d{3})*(?:\.\d+)?(?:[eE][+-]?\d+)?')
_LINE = re.compile(r'\s*([^\W\d]\w*)\s*[:：=]\s*(.+?)\s*$')


class _BadRow(Exception):
    """数据行里的算式算不出：这一行作废，用到它的公式显示 —。"""


class _Unknown(Exception):
    """公式里出现没有定义过的名字：可能是用户要的模板代码，原样保留。"""


class _Percent(Decimal):
    """百分数：参与计算时是普通数字，显示时带 %；arrow 表示显示涨跌方向。"""
    arrow = False


def _change(value):
    result = _Percent(value)
    result.arrow = True
    return result


def _like(source, value):
    """由百分数得到的同类结果仍是百分数。"""
    values = list(source.values()) if isinstance(source, dict) else [source]
    if not all(isinstance(item, _Percent) for item in values):
        return value
    result = _Percent(value)
    result.arrow = all(item.arrow for item in values)
    return result


def _number(text):
    text = text.strip().replace('−', '-')
    if not _NUMBER.fullmatch(text):
        raise ValueError('number')
    value = Decimal(text.replace(',', ''))
    if abs(value) > Decimal('1e30'):
        raise ValueError('number')
    return value


def _amount(text, known):
    """数据里的一个值：数字，或用前面几行算出来的算式。"""
    try:
        return _number(text)
    except ValueError:
        pass
    if text.strip().endswith('%') and _NUMBER.fullmatch(text.strip()[:-1].strip()):
        return _Percent(_number(text.strip()[:-1]))
    try:
        tree = ast.parse(_normalize(text.strip().removeprefix('{{').removesuffix('}}')), mode='eval').body
    except (SyntaxError, RecursionError, MemoryError) as error:
        raise ValueError('number') from error
    if not isinstance(tree, (ast.BinOp, ast.Call, ast.Subscript, ast.UnaryOp, ast.Name)) or isinstance(tree, ast.Name) and _resolve(tree.id, known) is None:
        raise ValueError('number')
    try:
        with localcontext() as context:
            context.prec = 40
            return _scalar(_evaluate(tree, known))
    except (_Unknown, ValueError, TypeError, KeyError, IndexError, OverflowError, RecursionError, MemoryError,
            DivisionByZero, InvalidOperation, ZeroDivisionError) as error:
        raise _BadRow from error


def parse_data(text, known=None):
    """data 块 → {名称: 数字 或 {项: 数字}}；任何一行读不懂都返回 None，调用方按普通代码块原样显示。"""
    result = {}
    for line in text.splitlines():
        if not line.strip():
            continue
        match = _LINE.match(line)
        if not match:
            return None
        name, body = unicodedata.normalize('NFKC', match[1]), match[2]
        try:
            if '=' not in body:
                result[name] = _amount(body, {**(known or {}), **result})
                continue
            row = {}
            for part in re.split(r'[,，;；、]\s*(?=[^,，;；、]*=)', body):
                label, value = part.rsplit('=', 1)
                label = re.sub(r'["\\]', '', label.strip().strip('"“”「」'))  # 名称会写进组件的引号里
                if not label or label in row:
                    return None
                row[label] = _amount(value.rstrip(' ,，;；、'), {**(known or {}), **result, **({name: row} if row else {})})
            result[name] = row
        except _BadRow:
            continue
        except (ValueError, InvalidOperation):
            return None
    return result or None


def _quantize(value, digits):
    return value.quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)


def _plain(value, digits=2):
    text = format(_quantize(value, digits), 'f')
    if '.' in text:
        text = text.rstrip('0').rstrip('.')
    return '0' if text in ('-0', '') else text


def _render(value):
    if isinstance(value, _Percent):
        if not value.arrow:
            return _plain(value, 1) + '%'
        text = _plain(abs(value), 1)
        return '持平' if text == '0' else ('↑' if value > 0 else '↓') + text + '%'
    if isinstance(value, Decimal):
        return _plain(value)
    if isinstance(value, str):
        return value
    if isinstance(value, _Names):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return '[' + ', '.join(_plain(item) for item in value) + ']'
    raise ValueError('result')


class _Names(list):
    """图表用的名称数组，与正文里用顿号连接的名称区分开。"""


def _resolve(name, data):
    """名字对应的数据。模型有时用简称（去年 → 去年同期）或直接写项目名，只有一个对得上时才认。"""
    if name in data:
        return data[name]
    rows = [row for row in data.values() if isinstance(row, dict) and name in row]
    if rows:
        return rows[0][name] if len(rows) == 1 else None
    for close in ([item for item in data if item.endswith(name)], [item for item in data if item.startswith(name)]):
        if close:
            return data[close[0]] if len(close) == 1 else None
    return None


class _Differences(list):
    """两组数据逐项相减的结果，可以再数有几项高于或低于某值。"""


def _row(value):
    if not isinstance(value, dict) or not value:
        raise ValueError('row')
    return value


def _scalar(value):
    if not isinstance(value, Decimal):
        raise ValueError('scalar')
    return value


def _ranked(row, reverse=True):
    return sorted(_row(row).items(), key=lambda item: item[1], reverse=reverse)


def _nth(row, place, reverse):
    place = int(_scalar(place))
    ordered = _ranked(row, reverse)
    if not 1 <= place <= len(ordered):
        raise ValueError('place')
    value = ordered[place - 1][1]
    return '、'.join(name for name, item in ordered if item == value)  # 并列时全部列出


def _on_totals(function):
    """项目相同的两组数据直接比较时，比的是各自的合计；一组对一个数含义不明，宁可不算。"""
    def compare(left, right):
        if isinstance(left, dict) and isinstance(right, dict):
            if set(_row(left)) != set(_row(right)):
                raise ValueError('rows')
            left, right = sum(left.values(), Decimal(0)), sum(right.values(), Decimal(0))
        return function(left, right)
    return compare


def _ratio(part, whole):
    return _scalar(part) / _scalar(whole) * 100


def _delta(now, before):
    return _change(_ratio(_scalar(now) - _scalar(before), abs(_scalar(before))))


def _values(row, other=None):
    if other is None:
        return list(_row(row).values())
    if set(_row(row)) != set(_row(other)):
        raise ValueError('rows')
    return _Differences(value - other[name] for name, value in row.items())


def _extreme(choose):
    def pick(*values):
        if len(values) == 1 and isinstance(values[0], dict):
            return choose(_row(values[0]).values())
        if len(values) == 2 and isinstance(values[0], dict):
            # 第几高、第几低的数值，与 topname、lowname 的名次一致
            place, ordered = int(_scalar(values[1])), _ranked(values[0], choose is max)
            if not 1 <= place <= len(ordered):
                raise ValueError('place')
            return ordered[place - 1][1]
        return choose(_scalar(value) for value in values)
    return pick


def _how_many(row, limit, test):
    if isinstance(row, _Differences):
        return Decimal(sum(test(value, _scalar(limit)) for value in row))
    return Decimal(len(_matching(row, limit, test)))


def _matching(row, limit, test):
    return [name for name, value in _row(row).items() if test(value, _scalar(limit))]


FUNCTIONS = {
    # 只有一个数字的数据，合计和平均就是它本身
    'sum': lambda row: row if isinstance(row, Decimal) else _like(row, sum(_row(row).values(), Decimal(0))),
    'avg': lambda row: row if isinstance(row, Decimal) else _like(row, sum(_row(row).values(), Decimal(0)) / len(row)),
    'max': _extreme(max),
    'min': _extreme(min),
    'count': lambda row: Decimal(len(_row(row))),
    'topname': lambda row, place=Decimal(1): _nth(row, place, True),
    'lowname': lambda row, place=Decimal(1): _nth(row, place, False),
    'sorted_names': lambda row: '、'.join(name for name, _ in _ranked(row)),
    'above': lambda row, limit: _how_many(row, limit, operator.gt),
    'below': lambda row, limit: _how_many(row, limit, operator.lt),
    'above_names': lambda row, limit: '、'.join(_matching(row, limit, operator.gt)) or '无',
    'below_names': lambda row, limit: '、'.join(_matching(row, limit, operator.lt)) or '无',
    'pct': _on_totals(lambda part, whole: _Percent(_ratio(part, whole))),
    'change': _on_totals(lambda now, before: _Percent(abs(_ratio(_scalar(now) - _scalar(before), before)))),
    'delta': _on_totals(_delta),
    'diff': _on_totals(lambda left, right: abs(_scalar(left) - _scalar(right))),
    'abs': lambda value: abs(_scalar(value)),
    'ceil': lambda value: _scalar(value).to_integral_value(ROUND_CEILING),
    'floor': lambda value: _scalar(value).to_integral_value(ROUND_FLOOR),
    'round': lambda value, digits=Decimal(0): _like(value, _quantize(_scalar(value), max(0, min(6, int(_scalar(digits)))))),
    'trend': _on_totals(lambda now, before: '增加' if _scalar(now) > _scalar(before) else '减少' if now < before else '持平'),
    'ranked': lambda row: dict(_ranked(row)),
    'names': lambda row: _Names(_row(row)),
    'values': _values,
    'share': lambda row: [_quantize(value / sum(_row(row).values(), Decimal(0)) * 100, 1) for value in row.values()],
}
_OPERATORS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}


def _arithmetic(kind, left, right):
    """百分数和普通数字混算：金额*5%、1+20%、100-98% 按日常含义算，其余混法含义不明，不算。"""
    mixed = isinstance(left, _Percent) != isinstance(right, _Percent)
    if mixed and kind in (ast.Mult, ast.Add, ast.Sub) or mixed and kind is ast.Div and isinstance(right, _Percent):
        other = right if isinstance(left, _Percent) else left
        if kind in (ast.Mult, ast.Div) or other == 1:
            left, right = (Decimal(item) / 100 if isinstance(item, _Percent) else item for item in (left, right))
        elif other != 100:
            raise ValueError('percent')
    return _OPERATORS[kind](left, right)


def _evaluate(node, data):
    if isinstance(node, ast.Constant):
        if type(node.value) in (int, float):
            return Decimal(str(node.value))
        if type(node.value) is str:
            return node.value
    elif isinstance(node, ast.Name):
        value = _resolve(node.id, data)
        if value is None:
            raise _Unknown(node.id)
        return value
    elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        value = _scalar(_evaluate(node.operand, data))
        return -value if isinstance(node.op, ast.USub) else value
    elif isinstance(node, ast.BinOp) and type(node.op) in _OPERATORS:
        return _arithmetic(type(node.op), _scalar(_evaluate(node.left, data)), _scalar(_evaluate(node.right, data)))
    elif isinstance(node, ast.Subscript):
        item = node.slice.id if isinstance(node.slice, ast.Name) else _evaluate(node.slice, data)  # 本月[物流] 漏了引号
        if isinstance(node.value, ast.Constant) and type(node.value.value) in (int, float):
            return _evaluate(node.value, data)  # 200["原价"]：数字后面标了名称
        if isinstance(node.value, ast.Name) and isinstance(data.get(item), dict) and node.value.id in data[item]:
            return data[item][node.value.id]  # 物流["本月"]：写反了
        row = _evaluate(node.value, data)
        if isinstance(row, Decimal) and isinstance(node.value, ast.Name) and item == node.value.id:
            return row  # 结果["结果"]：这一行只有一个数
        return _row(row)[item]
    elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
        if node.func.id not in FUNCTIONS:
            raise _Unknown(node.func.id)
        values = [_evaluate(item, data) for item in node.args]
        if node.func.id in ('diff', 'change', 'delta', 'trend') and len(values) == 2:
            # diff(sum(本月), 上月)：另一组漏写了同样的 sum 或 avg
            for one, other in ((0, 1), (1, 0)):
                call = node.args[one]
                if isinstance(values[other], dict) and isinstance(call, ast.Call) and call.func.id in ('sum', 'avg') and \
                        isinstance(source := _evaluate(call.args[0], data), dict) and set(source) == set(values[other]):
                    values[other] = FUNCTIONS[call.func.id](values[other])
        return FUNCTIONS[node.func.id](*values)
    raise _Unknown('syntax')


def _normalize(expression):
    # 公式写在组件的引号里时，模型会把里面的引号转义
    expression = expression.strip().replace('\\"', '"').translate(str.maketrans('（），“”×÷％', '(),""*/%'))
    return re.sub(r'(?<![\w.])(\d+(?:\.\d+)?)\s*%(?!\s*[\w(])', r'(\1/100)', expression)


def calculate(expression, data):
    """算出一个公式的显示文字；没有数据块时不认识的写法返回 None，由调用方原样保留。"""
    try:
        tree = ast.parse(_normalize(expression), mode='eval')
        with localcontext() as context:
            context.prec = 40
            return _render(_evaluate(tree.body, data))
    except (_Unknown, SyntaxError):
        return FAILED if data or _computes(expression) else None
    except (ValueError, TypeError, KeyError, IndexError, OverflowError, RecursionError, MemoryError,
            DivisionByZero, InvalidOperation, ZeroDivisionError):
        return FAILED


def _missing(expression, data):
    """公式用到了还没出现的数据名。"""
    try:
        tree = ast.parse(_normalize(expression), mode='eval')
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return False
    return any(isinstance(node, ast.Name) and _resolve(node.id, data) is None and node.id not in FUNCTIONS for node in ast.walk(tree))


def _computes(expression):
    """调用了我们的函数，肯定是给程序算的公式，而不是用户要的 {{姓名}} 这类模板。"""
    return any(match in FUNCTIONS for match in re.findall(r'([a-z_]+)\s*[(（]', expression))


def _literal_value(result):
    """公式写在组件的引号外：百分比变成数字，名称补上引号，算不出写 null，保证组件能读。"""
    if result.startswith('['):
        return result
    if result == FAILED:
        return 'null'
    if result == '持平':
        return '0'
    text = result.lstrip('↑↓').rstrip('%')
    return text if _NUMBER.fullmatch(text) else json.dumps(result, ensure_ascii=False)


DATA_REQUEST = ('The answer above uses formulas, but the ```data block that defines their names is missing. '
                'Reply with only that ```data block, using exactly the names already used in the formulas and the '
                'numbers from the conversation. Do not repeat the answer or add any other text.')


class ReplyCalculator:
    """流式处理一次运行的正文。feed 返回可以立即显示的文字，finish 交出剩余部分。"""

    def __init__(self):
        self.data = {}
        self.buffer = ''
        self.line = ''      # 当前行已输出的部分，用来识别代码块和行内代码
        self.ended = False    # 图表块已结束；后面的文字等回复写完再决定是否显示
        self.percent = False  # 刚输出的结果已带 %，模型再写一个时去掉
        self.fence = None   # 所在代码块的语言；None 表示不在代码块里

    def feed(self, text):
        self.buffer += text
        return self._drain(False)

    def needs_data(self):
        """正文写完了，但公式用到的数据模型没有列出来。"""
        end = self.buffer.find('}}')
        expression = self.buffer[2:end] if self.buffer.startswith('{{') and end > 0 else ''
        return _computes(expression) and _missing(expression, self.data) and self._late_data(True) is False

    def supply(self, text):
        """收下补要来的数据块，其余文字不进正文。"""
        block = re.search('^' + _OPENING + r'(.*?)^```', text, re.M | re.S)
        self.data.update(block and parse_data(block[1], self.data) or {})

    def finish(self):
        return self._drain(True)

    def reset(self):
        """这段正文已作废（例如被移到过程记录），保留已声明的数据。"""
        self.buffer, self.line, self.fence, self.percent, self.ended = '', '', None, False, False

    def _emit(self, out, text):
        for piece in re.split(r'(\n)', text):
            if piece != '\n':
                self.line += piece
                continue
            mark = re.match(r' {0,3}(`{3,}|~{3,})\s*([\w-]*)', self.line)
            if mark:
                self.ended = self.fence == 'visual'
                self.fence = None if self.fence is not None else mark[2].lower()
            self.line = ''
        out.append(text)

    def _literal(self):
        """代码块或行内代码里的 {{ }} 是用户要的内容，不计算。"""
        if self.fence is not None:
            return self.fence != 'visual'
        return self.line.count('`') % 2 == 1

    def _late_data(self, final):
        """模型有时先写正文再列数据。找到后面的数据块就先收下；返回 None 表示还要等，False 表示没有。"""
        opening = re.compile('^' + _OPENING, re.M).search(self.buffer)
        closing = opening and re.compile(r'^```[ \t]*(?:\r?\n|\Z)', re.M).search(self.buffer, opening.end())
        if closing and (final or closing[0].endswith('\n')):
            data = parse_data(self.buffer[opening.end():closing.start()], self.data)
            if not data:
                return False
            self.data.update(data)
            self.buffer = self.buffer[:opening.start()] + self.buffer[closing.end():].lstrip('\r\n')
            return True
        return False if final or len(self.buffer) > (MAX_DATA if opening else MAX_WAIT) else None

    def _drain(self, final):
        out = []
        while self.buffer:
            if self.ended:
                if not final:
                    break
                self.ended = False
                if re.search(r'```\s*(?:data|visual)\b', self.buffer):
                    self.buffer = ''  # 模型自言自语后又重写了一遍，只留第一份完整的回答
                    break
            if self.percent:
                self.percent = False
                self.buffer = self.buffer.removeprefix('%')
                continue
            if not self.line and self.fence is None and self.buffer.startswith('`'):
                # 数据块：收完整块才能判断是不是我们的数据
                if not final and _OPENING_PART.fullmatch(self.buffer):
                    break
                opening = re.match(_OPENING, self.buffer)
                if opening:
                    closing = re.compile(r'^```[ \t]*(?:\r?\n|\Z)', re.M).search(self.buffer, opening.end())
                    ended = closing and (final or closing[0].endswith('\n'))
                    if not ended and not final and len(self.buffer) <= MAX_DATA:
                        break
                    if closing and (data := parse_data(self.buffer[opening.end():closing.start()], self.data)):
                        self.data.update(data)
                        self.buffer = self.buffer[closing.end():].lstrip('\r\n')
                        continue
                    if final and not closing:
                        self.buffer = ''  # 回复在数据块中途停止，没有可显示的内容
                        break
            start = self.buffer.find('{{')
            newline = self.buffer.find('\n')
            if self.fence is None and newline > 0 and re.search(r'```[ \t]*data[ \t]*\r?$', self.buffer[:newline]):
                # 数据块紧跟在一句话后面，没有换行
                at = self.buffer.rfind('```', 0, newline)
                if at:
                    self.buffer = self.buffer[:at] + '\n' + self.buffer[at:]
                    newline = self.buffer.find('\n')
            if newline >= 0 and (start < 0 or newline < start):
                # 逐行放行，才能在下一行行首识别数据块
                self._emit(out, self.buffer[:newline + 1])
                self.buffer = self.buffer[newline + 1:]
                continue
            if start < 0:
                keep = 1 if self.buffer.endswith('{') and not final else 0
                self._emit(out, self.buffer[:len(self.buffer) - keep])
                self.buffer = self.buffer[len(self.buffer) - keep:]
                break
            if start:
                self._emit(out, self.buffer[:start])
                self.buffer = self.buffer[start:]
            end = self.buffer.find('}}', 2)
            stop = self.buffer.find('\n', 2)
            if self._literal() or 0 <= stop < (end if end >= 0 else len(self.buffer)) or max(end, len(self.buffer) if end < 0 else 0) > MAX_EXPRESSION:
                self._emit(out, '{{')
                self.buffer = self.buffer[2:]
                continue
            if end < 0:
                if final:
                    self.buffer = ''  # 停在半个公式上，不显示残缺内容
                break
            if _missing(self.buffer[2:end], self.data) and (late := self._late_data(final)) is not False:
                if late is None:
                    break
                continue
            result = calculate(self.buffer[2:end], self.data)
            if result is not None and self.fence == 'visual' and self.line.count('"') % 2 == 0:
                result = _literal_value(result)
            elif result and result.startswith('['):
                result = '、'.join(str(item) for item in json.loads(result, parse_float=str))  # 整组写在句子里
            self._emit(out, self.buffer[:end + 2] if result is None else result)
            self.buffer = self.buffer[end + 2:]
            self.percent = bool(result) and result.endswith('%')
        return ''.join(out)
