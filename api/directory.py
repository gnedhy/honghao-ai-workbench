"""Match business records to people in the synced WeCom directory, so department questions use today's roster."""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation

BASIS = '企业微信通讯录'
UNMATCHED = 30
_DIGITS = str.maketrans('0123456789', '〇一二三四五六七八九')
_NOTE = re.compile(r'[（(][^（）()]*[）)]|电话\d+$|\d{7,}$|\s+')


class UnknownDepartment(ValueError):
    """The message lists real department names, so the model can correct itself."""


def person(name):
    """“张三(一部工程师)”“张三电话138…”都按“张三”比对。"""
    return _NOTE.sub('', str(name or ''))


def _plain(name):
    return re.sub(r'\s+', '', str(name or '')).translate(_DIGITS).upper()


class Directory:
    def __init__(self, departments, members, synced_at=None):
        """departments: (id, name, parent id)；members: (name, department ids, main department id[, 职位])。"""
        self.synced_at = synced_at
        self.departments = {key: (name, parent) for key, name, parent in departments}
        self.members = [(person(name), tuple(d for d in dict.fromkeys((main, *(ids or ()))) if d in self.departments), main)
                        for name, ids, main, *_ in members]
        self.jobs = [job[0] if job else None for _, _, _, *job in members]
        self.chains = {key: self._chain(key) for key in self.departments}
        roots = [key for key, (_, parent) in self.departments.items() if parent not in self.departments]
        self.company = roots[0] if len(roots) == 1 and len(self.departments) > 1 else None
        self.named = defaultdict(list)
        for member in self.members:
            self.named[member[0]].append(member)

    def _chain(self, key):
        chain = []
        while key in self.departments and key not in chain:
            chain.append(key)
            key = self.departments[key][1]
        return chain[::-1]

    def path(self, key):
        return ' / '.join(self.departments[k][0] for k in self.chains.get(key, ()) if k != self.company) or (
            self.departments[key][0] if key in self.departments else '')

    def unit(self, key):
        """排行用的部门：公司 → 中心 → 部门，子部门并到所属部门。"""
        chain = [k for k in self.chains.get(key, ()) if k != self.company] or ([key] if key in self.departments else [])
        return (chain[1] if len(chain) > 1 else chain[0]) if chain else None

    def resolve(self, text):
        wanted = _plain(text).split('/')[-1]
        if not wanted:
            raise UnknownDepartment('请写明部门名称。')
        found = [key for key, (name, _) in self.departments.items() if _plain(name) == wanted]
        if not found:
            found = [key for key, (name, _) in self.departments.items() if wanted in _plain(name)]
        if len(found) == 1:
            return found[0]
        if found:
            raise UnknownDepartment(f'通讯录里有多个部门符合“{text}”：{"、".join(map(self.path, found[:12]))}。请按问题选一个完整名称再查；分不清时问用户。')
        names = [name for key, (name, _) in self.departments.items() if len([k for k in self.chains[key] if k != self.company]) <= 2 and key != self.company]
        raise UnknownDepartment(f'通讯录里没有“{text}”这个部门。现有部门：{"、".join(names[:60])}。')

    def within(self, key, member):
        return any(key in self.chains[d] for d in member[1])

    def roster(self, key):
        return [member for member in self.members if self.within(key, member)]

    def find(self, name):
        """姓名唯一，或同名的人都在同一主部门时才算对上。"""
        same = self.named.get(person(name), ())
        return same[0] if same and len({member[2] for member in same}) == 1 else None

    def belongs(self, key, name):
        same = self.named.get(person(name), ())
        return bool(same) and all(self.within(key, member) for member in same)

    def listing(self, key):
        people = []
        for member, job in zip(self.members, self.jobs):
            if not self.within(key, member):
                continue
            name, ids, main = member
            inside = next((d for d in sorted(ids, key=lambda d: -len(self.chains[d])) if key in self.chains[d]), key)
            people.append({'姓名': name, '部门': self.path(inside), **({'职位': job} if job else {}), **self._elsewhere(key, main)})
        return people

    def _elsewhere(self, key, main):
        return {} if key in self.chains.get(main, ()) else {'主部门': self.path(main)}

    def _group(self, rows, place, who, customer, amount):
        tally, people, clients, money = Counter(), defaultdict(set), defaultdict(set), defaultdict(Decimal)
        for row in rows:
            for key in place(row):
                tally[key] += 1
                people[key].add(person(row[who]))
                if customer and row.get(customer):
                    clients[key].add(row[customer])
                if amount:
                    money[key] += _number(row.get(amount))
        order = sorted(tally, key=lambda k: (-money[k], self.path(k)) if amount else (-tally[k], self.path(k)))
        return [{'部门': self.departments[key][0], '条数': tally[key], '人数': len(people[key]),
                 **({'客户数': len(clients[key])} if customer else {}),
                 **({'金额合计': float(money[key])} if amount else {})} for key in order], tally

    def summarize(self, rows, who, customer=None, amount=None):
        """每条记录按人员的主部门只算一次；兼属其他部门的另给一个数，与单查该部门一致。"""
        def main_unit(row):
            member = self.find(row.get(who))
            unit = self.unit(member[2]) if member else None
            return (unit,) if unit else ()
        groups, _ = self._group(rows, main_unit, who, customer, amount)
        wide = Counter()
        for row in rows:
            same = self.named.get(person(row.get(who)), ())
            for unit in {self.unit(d) for member in same for d in member[1]}:
                if unit and self.belongs(unit, row.get(who)):
                    wide[self.departments[unit][0]] += 1
        for group in groups:
            if wide[group['部门']] > group['条数']:
                group['含兼属人员条数'] = wide[group['部门']]
        return {'按部门': groups, **self.unmatched(rows, who)}

    def unmatched(self, rows, who):
        lost = Counter(str(row[who]) for row in rows if row.get(who) and not self.find(row[who]))
        if not lost:
            return {}
        return {'未对上部门': {'条数': sum(lost.values()), '人数': len(lost),
                          '人员': [{'姓名': name, '条数': n} for name, n in lost.most_common(UNMATCHED)]}}

    def team(self, key, rows, who, customer=None, amount=None):
        """这个部门现在有谁、谁有记录、谁没有；子部门各多少。"""
        people = self.roster(key)
        seen = {person(row[who]) for row in rows} if who else set()
        result = {'部门': self.path(key), '在册人数': len(people)}
        if who or not rows:
            result['没有记录的人'] = [name for name, _, _ in people if name not in seen and self.belongs(key, name)]
            twins = sorted({name for name, _, _ in people if not self.belongs(key, name)})
            if twins:
                result['同名无法区分'] = twins
        guests = [{'姓名': name, **self._elsewhere(key, main)} for name, _, main in people if self._elsewhere(key, main)]
        if guests:
            result['兼属人员'] = guests
        if rows and who and any(parent == key for _, parent in self.departments.values()):
            def child(row):
                member = self.named[person(row[who])][0]
                chain = next((self.chains[d] for d in member[1] if key in self.chains[d]), [key])
                step = chain.index(key) + 1
                return (chain[step] if step < len(chain) else key,)
            result['按下级部门'] = self._group(rows, child, who, customer, amount)[0]
        return result


def _number(value):
    try:
        number = Decimal(str(value))
        return number if number.is_finite() else Decimal()
    except InvalidOperation:
        return Decimal()


def load(db):
    """没有同步过通讯录时返回 None。"""
    departments = db.execute('''SELECT d.wecom_id,d.name,p.wecom_id FROM organization_departments d
        LEFT JOIN organization_departments p ON p.id=d.parent_id WHERE d.wecom_id IS NOT NULL ORDER BY d._order''').fetchall()
    members = db.execute('SELECT name,department_ids,main_department_id,job_title FROM wecom_members ORDER BY _order').fetchall()
    if not departments or not members:
        return None
    synced = db.execute("SELECT finished_at FROM wecom_sync_runs WHERE status='succeeded' ORDER BY _order DESC LIMIT 1").fetchone()
    return Directory(departments, members, synced[0] if synced else None)
