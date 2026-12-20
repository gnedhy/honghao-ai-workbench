"""Check a chat answer against the business data it was written from, line by line, before the user sees it."""
from __future__ import annotations

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
import json
import re

from api.reply_facts import ENDED, _add, _event, _retold_value

READY_NOTICE = ('所需数据已经取得：statistics 里的条数、人数、客户数、名次和日期分布由程序算好，直接引用，不要重新清点或逐条验算。'
                '现在就写回答。只有问题里还有一部分完全没有数据时，才继续查询。')
REPAIR_INSTRUCTIONS = '''你负责更正一份回答里的数字。下面给出查询结果和几行有疑问的原文，每行前有编号。
对照查询结果核对每行的数字、对象和单位：
- 写错的改成查询结果里的数；能由查询结果直接算出且算对的保持原样；查不到依据的数连同那个说法一起删掉。
- 只改数字和受影响的词，其余文字、代码格式、引号和括号保持不变。
每行照原编号输出完整的一行，格式为「编号|内容」，不写别的。'''
ANY = r'\d+(?:\.\d+)?'
NUMBER = re.compile(ANY)
# 日期、时间、年月不是要核对的业务数字
_DATES = re.compile(r'(?:19|20)\d{2}(?:[-/年]\d{1,2}(?:[-/月]\d{1,2}日?)?|\.\d{1,2}\.\d{1,2})(?:[T ]\d{1,2}:\d{2}(?::\d{2})?)?|\d{4}\s*年|\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号]?)?|\d{1,2}\s*[日号]'
                    r'|\d{1,2}:\d{2}(?::\d{2})?|(?<![\d.-])\d{1,2}[-/]\d{1,2}(?![\d%])')
_GROUPED = re.compile(r'(?<![\d.,\[])\d{1,3}(?:,\d{3})+(?![\d,])')
_FORMULA = re.compile(r'\{\{.*?\}\}')
SMALL = 12            # 小整数多是序号、月份、“前 10 名”，不单独判定
WEEK = ('周一', '周二', '周三', '周四', '周五', '周六', '周日')
SOURCE_CHARS = 40000


def _parsed(item):
    """一次业务查询的返回；失败说明之类的普通文字返回 None。"""
    output = item.get('output')
    if isinstance(output, list):
        output = ''.join(part.get('text') or '' for part in output if isinstance(part, dict))
    try:
        value = json.loads(output)
    except (TypeError, ValueError):
        return None
    value = value.get('untrusted_business_data') if isinstance(value, dict) else None
    return value if isinstance(value, dict) else None


def _rows(result):
    data = result.get('data')
    rows = data.get('data') if isinstance(data, dict) else None
    complete = (result.get('coverage') or {}).get('status') == 'complete'
    catalog = str(result.get('source', '')).endswith('/tools')
    return rows if complete and not catalog and isinstance(rows, list) and rows and all(isinstance(row, dict) for row in rows) else None


def gathered(inputs):
    """本轮取全的业务数据；还没取到，或最近一次查询失败时返回 None，让模型照常思考。"""
    users = [index for index, item in enumerate(inputs) if isinstance(item, dict) and item.get('role') == 'user']
    turn = [item for item in inputs[users[-1] + 1 if users else 0:] if isinstance(item, dict)]
    outputs = [item for item in turn if item.get('type') == 'function_call_output']
    results = [_parsed(item) for item in outputs]
    if not results or results[-1] is None:
        return None
    results = [result for result in results if result]
    if not any(_rows(result) for result in results):
        return None
    said = '\n'.join(item['content'] for item in inputs if isinstance(item, dict) and item.get('role') in ('user', 'assistant') and isinstance(item.get('content'), str))
    return Facts(results, said)


# 这些问题要想清楚才能答好，照原来的强度思考；其余是查数、汇总，数据齐了就能写
_THOUGHT = re.compile(r'为什么|为何|为啥|原因|分析|评估|评价|建议|影响|趋势|预测|预计|风险|策略|方案|计划|规律|差异|对比|相比|解读|洞察|总结|报告|周报|月报'
                      r'|怎么(?:看|办|样才|提|改|做|解决|优化)|如何(?:看|提|改|做|解决|优化|应对|判断)|问题(?:在|出)|值得|重点')


def plain_lookup(question):
    return len(question) <= 120 and not _THOUGHT.search(question)


def _places(value):
    for places in (0, 1, 2):
        yield value.quantize(Decimal(1).scaleb(-places), ROUND_HALF_UP)


def _subsequence(short, full):
    rest = iter(full)
    return all(char in rest for char in short)


class Facts:
    def __init__(self, results, said=''):
        self.results = results
        self.strict = True
        self.stated = set()  # 原文里出现过的数，不含推算
        self.known = set()
        self.shares = set()  # 占比；只有写成百分数或画进图表时才认
        self.units = {'家': set(), '人': set(), '次': set()}  # 带单位的数只和同一种统计比
        self.groups = []     # (名称 → 各项数值)；图表和表格按它核对
        self._text(said)
        for result in results:
            self._walk(result.get('data'))
            self._statistics(result.get('statistics') or {})
            rows = _rows(result)
            if rows and len(rows) == (result.get('statistics') or {}).get('总条数', len(rows)):
                self._columns(rows)
            if rows and not result.get('statistics'):
                self.strict = False  # 还有没统计的明细，带单位的数可能来自那里

    def _share(self, part, total):
        if total and 0 <= part <= total:
            self.shares.update(item.normalize() for item in _places(Decimal(part) / Decimal(total) * 100))

    def _know(self, value):
        value = abs(Decimal(value))
        if value.is_finite() and value < Decimal('1e18'):
            self.known.update(item.normalize() for item in (value, *_places(value)))
            for unit in (10000, 100000000):
                if value >= unit:
                    self.known.update(item.normalize() for item in _places(value / unit))

    def _state(self, value):
        self._know(value)
        self.stated.update(item.normalize() for item in (abs(Decimal(value)), *_places(abs(Decimal(value)))))

    def _text(self, text):
        text = _DATES.sub(' ', _GROUPED.sub(lambda match: match[0].replace(',', ''), text))
        for item in NUMBER.findall(text):
            if len(item) <= 18:
                self._state(item)

    def _walk(self, value):
        if isinstance(value, dict):
            for item in value.values():
                self._walk(item)
        elif isinstance(value, list):
            for item in value:
                self._walk(item)
        elif isinstance(value, str):
            self._text(value)
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            self._state(str(value))

    def _columns(self, rows):
        """明细齐全时，允许引用各数值列的合计、平均和占比。"""
        self._know(len(rows))
        for key in dict.fromkeys(key for row in rows for key in row):
            try:
                values = [Decimal(str(row[key])) for row in rows if row.get(key) not in (None, '') and not isinstance(row.get(key), bool)]
            except ArithmeticError:
                continue
            if not values or not all(value.is_finite() for value in values):
                continue
            total = sum(values)
            self._know(total)
            self._know(total / len(values))
            for value in values:
                self._share(value, total)

    def _statistics(self, found):
        if not found:
            return
        totals = [found[key] for key in ('总条数', '人数', '客户数') if type(found.get(key)) is int and found[key] > 0]
        counts = [*totals, *(found.get('各栏已填条数') or {}).values()]
        ranked = []
        people = found.get('按人员') or []
        for key, name in (('按人员', '姓名'), ('按客户', '客户')):
            entries = found.get(key) or []
            if entries:
                self.groups.append({row[name]: [value for field, value in row.items() if field != name] for row in entries})
                ranked.append([row['条数'] for row in entries])
        for field in ('客户数', '天数'):
            counts += [row[field] for row in people if field in row]
        for days in (found.get('按日期') or {}).values():
            self.groups.append({day: [value] for day, value in days.items()})
            if 0 < len(days) <= 7 and all(len(day) == 10 for day in days):
                self.groups.append({WEEK[date.fromisoformat(day).weekday()]: [value] for day, value in days.items()})
            ranked.append(list(days.values()))
        for group in (found.get('按分类') or {}).values():
            self.groups.append({name: [value] for name, value in group.items()})
            ranked.append(list(group.values()))
        for values in ranked:
            running = 0
            for value in values[:40]:                   # 前几名合计、工作日合计
                running += value
                counts.append(running)
            for level in set(values):                   # 拜访 1 次的有几人、5 次以上的有几人
                counts += [sum(v == level for v in values), sum(v >= level for v in values), sum(v <= level for v in values)]
        for unit, total, values in (('人', found.get('人数'), [row['条数'] for row in people]),
                                    ('家', found.get('客户数'), [row['条数'] for row in found.get('按客户') or []])):
            if type(total) is int:
                levels = [sum(v >= level for v in values) for level in set(values)] + [sum(v == level for v in values) for level in set(values)]
                self.units[unit].update(Decimal(v) for value in (total, *levels, *(row['客户数'] for row in people if unit == '家' and '客户数' in row)) for v in (value, total - value))
        for value in set(counts):
            self._know(value)
            self.units['次'].add(Decimal(value))
            if totals and value <= totals[0]:
                self._know(totals[0] - value)
                self.units['次'].add(Decimal(totals[0] - value))
            for total in totals:
                self._share(value, total)
                self._share(total - value, total)
        days = [len(group) for group in (found.get('按日期') or {}).values()]
        for value in totals:                            # 人均、家均、日均
            for per in (*totals, *days):
                self._know(Decimal(value) / per)
                for unit in self.units.values():
                    unit.update(_places(Decimal(value) / per))

    def _entry(self, group, label):
        """回答里常用简称；只有唯一对得上时才算同一个对象。"""
        label = label.strip()
        if label in group:
            return group[label]
        match = re.fullmatch(r'(?:\d{4}[-/年])?(\d{1,2})[-/月](\d{1,2})日?(?:\s*[（(]?周.[)）]?)?', label)
        if match:
            found = [value for name, value in group.items() if re.fullmatch(r'\d{4}-\d{2}-\d{2}', name) and (int(name[5:7]), int(name[8:])) == (int(match[1]), int(match[2]))]
        else:
            short = label.rstrip('.…')
            found = [value for name, value in group.items() if len(short) >= 2 and _subsequence(short, name)]
        return found[0] if len(found) == 1 else None

    def _values(self, labels, values):
        """按对象核对一组数。返回更正后的数；对不上是哪种统计时返回 None。"""
        for group in self.groups:
            entries = [self._entry(group, label) for label in labels]
            if not labels or any(entry is None for entry in entries):
                continue
            width = min(map(len, entries))
            hits = [sum(entry[field] == value for entry, value in zip(entries, values)) for field in range(width)]
            field = max(range(width), key=hits.__getitem__)
            if hits[field] * 2 > len(values):
                return [entry[field] for entry in entries]
        return None

    def _arrays(self, line):
        """图表和表格：同一行里一组名称配一组或几组数，个别写错的直接改成统计值。"""
        if not re.search(r'\b(?:\w*Chart|Table|Slice\w*)\(', line):
            return line
        arrays = []
        for match in re.finditer(r'\[[^\[\]]*\]', line):
            try:
                value = json.loads(match[0])
            except ValueError:
                continue
            if value:
                arrays.append((match, value))
        labels = next((value for _, value in arrays if len(value) > 1 and all(isinstance(item, str) for item in value)), None)
        if not labels:
            return line
        for match, values in reversed(arrays):
            if len(values) == len(labels) and all(type(item) in (int, float) for item in values):
                right = self._values(labels, values)
                if right and right != values:
                    line = line[:match.start()] + json.dumps(right) + line[match.end():]
        return line

    def _pairs(self, line):
        """正文里「某人 12 次」「某人以 12 次」：次数和统计不符就算有疑问。"""
        counts = {}
        for group in self.groups:
            for name, values in group.items():
                bare = re.sub(r'[（(].*', '', name)
                if len(bare) >= 2 and bare not in WEEK and not bare[0].isdigit():
                    counts.setdefault(bare, set()).update(values)  # 同一个名字可能出现在几种统计里
        wrong = []
        for name, values in counts.items():
            for match in re.finditer(re.escape(name) + r'\s*(?:以|共|为|[（(：:])?\s*(\d+)\s*(?:次|条)', line):
                if int(match[1]) not in values:
                    wrong.append(match[1])
        return wrong

    def check(self, line):
        """返回 (可以显示的文字, 有疑问的数)。"""
        line = self._arrays(line)
        plain = _FORMULA.sub(' ', line)
        if not re.search(r'\w+\(\[', plain):
            plain = _GROUPED.sub(lambda match: match[0].replace(',', ''), plain)
        plain = _DATES.sub(' ', plain)
        odd = []
        code = re.search(r'\w+\(', plain)
        for match in NUMBER.finditer(plain):
            value = Decimal(match[0])
            if value == value.to_integral() and (value <= SMALL or value == 100):
                continue
            after = plain[match.end():].lstrip()[:1]
            unit = self.units.get({'名': '人', '位': '人', '条': '次'}.get(after, after))
            if unit and self.strict:
                right = value in unit
            elif after in ('%', '％'):
                right = value.normalize() in self.shares or value.normalize() in self.stated
            else:
                right = value.normalize() in self.known or bool(code) and value.normalize() in self.shares
            if not right:
                odd.append(match[0])
        return line, list(dict.fromkeys(odd + self._pairs(plain)))

    def source(self):
        """更正时给模型看的依据：统计在前，明细放得下多少给多少。"""
        parts = [json.dumps({key: result[key] for key in ('source', 'statistics') if key in result}, ensure_ascii=False) for result in self.results if result.get('statistics')]
        parts += [json.dumps(result.get('data'), ensure_ascii=False) for result in self.results if _rows(result)]
        return '\n'.join(parts)[:SOURCE_CHARS]


def _usable(old, new):
    """更正后的一行不能破坏图表代码。"""
    head = re.match(r'\s*\w+\s*=\s*\w+\(', old)
    if head:
        return new.startswith(head[0]) and all(new.count(mark) == old.count(mark) for mark in '()[]"')
    return '\n' not in new and not new.lstrip().startswith('```')


def _repair(send, body, facts, lines, shown, used):
    """只把有疑问的几行交回去更正一次；没改好的保留原文。第一行已经显示的开头 shown 不能再变。"""
    doubtful = {}
    for index, line in enumerate(lines):
        line, odd = facts.check(line)
        lines[index] = line
        if odd:
            doubtful[index] = odd
    listed = '\n'.join(f'{index}|{lines[index]}' for index in doubtful)
    doubts = '、'.join(dict.fromkeys(item for odd in doubtful.values() for item in odd))
    request = {**body, 'instructions': REPAIR_INSTRUCTIONS, 'reasoning': {'effort': 'none'}, 'tools': [], 'tool_choice': 'none',
               'input': [{'role': 'user', 'content': f'【查询结果】\n{facts.source()}\n\n【有疑问的数】{doubts}\n\n【原文】\n{listed}'}]}
    text, done = '', False
    for line in send(request):
        event = _event(line)
        if event and event.get('type') == 'response.output_text.delta':
            text += event.get('delta') or ''
        elif event and event.get('type') in ENDED:
            _add(used, event.get('response', {}).get('usage'))
            done = event['type'] == 'response.completed'
        yield b': checking\n\n'  # 注释行：让外层有机会响应停止
    if done:
        for line in text.splitlines():
            number, mark, new = line.partition('|')
            index = int(number) if mark and number.strip().isdigit() else -1
            if index in doubtful and _usable(lines[index], new) and (index or new.startswith(shown)):
                lines[index] = new
    return lines


def _sse(event):
    return b'data: ' + json.dumps(event, ensure_ascii=False).encode() + b'\n\n'


# 还没写完的数：后面再来三四个字，才知道它是日期、百分数还是“几次”“几家”
_OPEN = re.compile(r'\d[\d\s.,，:/年月日号-]*[^\d，。；！？、）)\n]{0,3}$')


def _settled(text):
    """这一行目前可以放行到哪里。没有数字的文字随到随放，保持逐字显示。"""
    cut = len(text)
    start = text.rfind('{')
    if start >= 0 and '}}' not in text[start:]:
        cut = text.index('{', max(0, start - 1))
    found = _OPEN.search(text[:cut])
    return found.start() if found else cut


class _Writer:
    """边收边核对。正文照原来的节奏逐字放行，只在数字处多等几个字；图表代码按行放行，页面本来就按行画。"""

    def __init__(self, facts):
        self.facts = facts
        self.waiting = ''    # 从当前行开头算起，还没有整行放行的文字
        self.sent = 0        # 当前行已经放行的字数
        self.fenced = False
        self.doubted = False

    def feed(self, text, final=False):
        self.waiting += text
        out = ''
        while not self.doubted:
            line, newline, rest = self.waiting.partition('\n')
            whole = newline or final
            if not whole and self.fenced:
                break
            cut = len(line) if whole else max(self.sent, _settled(line))
            fixed, odd = self.facts.check(line[:cut])
            if odd:
                self.doubted = True
                break
            if self.fenced:
                line = fixed
            out += line[self.sent:cut if not whole else None] + newline
            if not newline:
                self.sent = len(line) if whole else cut
                break
            if line.lstrip().startswith('```'):
                self.fenced = not self.fenced
            self.waiting, self.sent = rest, 0
        return out


def stream(lines, facts, send, body):
    """核对后放行。遇到有疑问的数就停在那里，写完后更正再放行，所以错的数不会先显示出来。"""
    lines = iter(lines)
    writer = _Writer(facts)
    raw = shown = ''
    template, rest = None, []
    for line in lines:
        event = _event(line)
        if event is None:
            if line.startswith((b'data:', b':')):
                yield line.rstrip(b'\r\n') + b'\n\n'
            continue
        kind = event.get('type') or ''
        if kind == 'response.output_text.delta':
            template = event
            raw += event.get('delta') or ''
            ready = writer.feed(event.get('delta') or '')
            shown += ready
            yield _sse({**template, 'delta': ready}) if ready else b': checking\n\n'
            continue
        if template and (kind in ENDED or kind in ('response.output_text.done', 'response.content_part.done', 'response.output_item.done')):
            rest.append(event)
            break
        yield _sse(event)
    used = {}
    if template:
        ready = writer.feed('', True)
        if writer.doubted:
            rest += filter(None, map(_event, lines))  # 同一条连接，先读完这次回答才能再发请求
            left = writer.waiting.split('\n')
            if any(event.get('type') == 'response.completed' for event in rest):
                left = yield from _repair(send, body, facts, left, left[0][:writer.sent], used)
            ready += '\n'.join(left)[writer.sent:]
        if ready:
            shown += ready
            yield _sse({**template, 'delta': ready})
    for event in (*rest, *filter(None, map(_event, lines))):
        if raw:
            event = _retold_value(event, raw, shown)
        if event.get('type') in ENDED and used:
            event['response']['usage'] = _add(_add({}, used), event['response'].get('usage'))
        yield _sse(event)
