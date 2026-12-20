"""Count complete business query results in code, so the model explains totals instead of tallying rows."""
import json
from collections import Counter, defaultdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

BEIJING = ZoneInfo('Asia/Shanghai')
COUNT_FROM = 10       # 少于这个条数，直接看明细就够
SHOW_CHARS = 8000     # 有统计时，随附明细的体积
PEOPLE = 100
CUSTOMERS = 20
DAYS = 62             # 日期再多就按月统计
PERSON = ('用户·姓名', '业务员', '业务员姓名', 'sales_owner', 'owner_name', 'visitor_name', 'salesman', 'product_manager')
CUSTOMER = ('客户名称', 'customer_name')


def _filled(value):
    return value is not None and value != ''


def _day(value):
    """北京时间业务日；带时区的时刻先换算，纯日期照原样。"""
    if not isinstance(value, str) or len(value) < 10 or value[4:5] != '-':
        return None
    try:
        if len(value) == 10:
            return date.fromisoformat(value).isoformat()
        moment = datetime.fromisoformat(value)
    except ValueError:
        return None
    return (moment.astimezone(BEIJING) if moment.tzinfo else moment).date().isoformat()


def _ranked(counter, limit=None):
    return sorted(counter.items(), key=lambda pair: (-pair[1], str(pair[0])))[:limit]


def columns_of(rows):
    """(人员栏, 客户栏)，没有就是 None。"""
    columns = list(dict.fromkeys(key for row in rows for key in row))
    return (next((key for key in columns if key in PERSON), None),
            next((key for key in columns if key.split('·')[-1] in CUSTOMER), None))


def summarize(rows, person=None):
    """只做计数。金额可能跨币种，或订单头金额在明细行里重复，所以不在这里合计。"""
    columns = list(dict.fromkeys(key for row in rows for key in row))
    values = {key: [row.get(key) for row in rows] for key in columns}
    days = {}
    for key in columns:
        found = [_day(value) for value in values[key]]
        if any(found) and all(day or not _filled(value) for day, value in zip(found, values[key])):
            days[key] = found
    known, customer = columns_of(rows)
    person = person or known
    first_day = next(iter(days), None)
    result = {'总条数': len(rows), '各栏已填条数': {key: sum(map(_filled, values[key])) for key in columns}}
    if customer:
        counts = Counter(filter(_filled, values[customer]))
        result['客户数'] = len(counts)
        result['按客户'] = [{'客户': name, '条数': n} for name, n in _ranked(counts, CUSTOMERS)]
        if len(counts) > CUSTOMERS:
            result['按客户说明'] = f'只列条数最多的 {CUSTOMERS} 家'
    if person:
        counts, clients, active = Counter(), defaultdict(set), defaultdict(set)
        for index, row in enumerate(rows):
            name = row.get(person)
            if not _filled(name):
                continue
            counts[name] += 1
            if customer and _filled(row.get(customer)):
                clients[name].add(row[customer])
            if first_day and days[first_day][index]:
                active[name].add(days[first_day][index])
        result['人数'] = len(counts)
        result['按人员'] = [{'姓名': name, '条数': n, **({'客户数': len(clients[name])} if customer else {}),
                          **({'天数': len(active[name])} if first_day else {})} for name, n in _ranked(counts, PEOPLE)]
        if len(counts) > PEOPLE:
            result['按人员说明'] = f'只列条数最多的 {PEOPLE} 人'
    if days:
        result['按日期'] = {}
        for key, found in days.items():
            counts = Counter(filter(None, found))
            if len(counts) > DAYS:
                counts = Counter(day[:7] for day in found if day)
            result['按日期'][key] = dict(sorted(counts.items()))
    groups = {}
    for key in columns:
        present = list(filter(_filled, values[key]))
        if key in days or key in (person, customer) or not present or not all(isinstance(v, str) and len(v) <= 20 for v in present):
            continue
        counts = Counter(present)
        if len(counts) <= 20 and len(counts) < len(present):
            groups[key] = dict(_ranked(counts))
    if groups:
        result['按分类'] = groups
    return result


def spread(rows, budget=SHOW_CHARS):
    """放得下就全给；放不下就从头到尾均匀取，避免只看到最近几天。"""
    size = len(json.dumps(rows, ensure_ascii=False, default=str))
    if size <= budget:
        return rows
    keep = max(1, len(rows) * budget // size)
    return [rows[index * len(rows) // keep] for index in range(keep)]
