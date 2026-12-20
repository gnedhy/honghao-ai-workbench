"""Match business records to people in the synced WeCom directory, so department questions use today's roster."""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
from typing import NamedTuple

BASIS = '企业微信通讯录'
UNMATCHED = 30
_DIGITS = str.maketrans('0123456789', '〇一二三四五六七八九')
_NOTE = re.compile(r'[（(][^（）()]*[）)]|电话\d+$|\d{7,}$|\s+')


# 问的是“谁管这个部门”，看企业微信的部门负责人标记，不看职位名称
_LEADERS = ('部门负责人', '负责人', '部门经理', '部门主管', '部门领导')
# 通讯录没有负责人标记时的退路：职位写明是部门、中心、区域的经理、主管等
_LEADER_TITLE = re.compile(r'(部|中心|大区|区|办事处|组)门?(副?经理|主管|总监|部长|主任|负责人)')


class UnknownDepartment(ValueError):
    """The message lists real department names or job titles, so the model can correct itself."""


class Member(NamedTuple):
    name: str
    departments: tuple
    main: int | None
    job: str | None = None
    leads: tuple = ()


class Group(NamedTuple):
    """按部门、职位选出的一批人；key 为空表示没有限定部门。"""
    label: str
    members: list
    key: int | None = None


def person(name):
    """“张三(一部工程师)”“张三电话138…”都按“张三”比对。"""
    return _NOTE.sub('', str(name or ''))


def _plain(name):
    return re.sub(r'\s+', '', str(name or '')).translate(_DIGITS).upper()


class Directory:
    def __init__(self, departments, members, synced_at=None):
        """departments: (id, name, parent id)；members: (name, department ids, main department id[, 职位[, 负责的部门 ids]])。"""
        self.synced_at = synced_at
        self.departments = {key: (name, parent) for key, name, parent in departments}
        self.members = []
        for name, ids, main, *rest in members:
            job, leads = (*rest, None, None)[:2]
            self.members.append(Member(person(name), tuple(d for d in dict.fromkeys((main, *(ids or ()))) if d in self.departments),
                                       main, job, tuple(d for d in leads or () if d in self.departments)))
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

    def titled(self, text):
        """按职位选人，可以用顿号写几个；问部门负责人时看负责人标记。"""
        words = [word for word in re.split(r'[、,，/\s]+', str(text or '')) if word]
        if not words:
            raise UnknownDepartment('请写明职位。')
        if not any(member.job or member.leads for member in self.members):
            raise UnknownDepartment('通讯录还没有同步到职位，暂时不能按职位查。请管理员在用户管理点「立即同步」。')
        marked = any(member.leads for member in self.members)

        def fits(member, word):
            if word in _LEADERS:
                return bool(member.leads) if marked else bool(member.job and _LEADER_TITLE.search(member.job))
            return bool(member.job) and word.upper() in member.job.upper()
        found = [member for member in self.members if any(fits(member, word) for word in words)]
        if not found:
            jobs = Counter(member.job for member in self.members if member.job)
            raise UnknownDepartment(f'通讯录里没有职位包含“{text}”的人。现有职位：{"、".join(job for job, _ in jobs.most_common(80))}。请选意思相同的职位再查，可用顿号写几个。')
        return found

    def select(self, department=None, job_title=None):
        key = self.resolve(department) if department else None
        members = self.titled(job_title) if job_title else self.members
        if key is not None:
            leading = job_title and any(word in _LEADERS for word in re.split(r'[、,，/\s]+', job_title))
            members = [m for m in members if self.within(key, m) and not (
                leading and m.leads and not any(key in self.chains[d] for d in m.leads))]
        label = ' · '.join(filter(None, (self.path(key) if key is not None else '', job_title)))
        return Group(label, members, key)

    def person_column(self, rows):
        """来源没有统一的人员栏名时，按内容找：多数值都是通讯录里的姓名才算。"""
        for key in dict.fromkeys(key for row in rows for key in row):
            names = {person(row[key]) for row in rows if isinstance(row.get(key), str) and row[key].strip()}
            if names and sum(name in self.named for name in names) * 5 >= len(names) * 4:
                return key
        return None

    def contains(self, group, name):
        """同名的人有的在、有的不在这批人里时，不能算对上。"""
        same = self.named.get(person(name), ())
        return bool(same) and all(any(member is other for other in group.members) for member in same)

    def search(self, name=None, department=None, job_title=None):
        group = self.select(department, job_title)
        wanted = person(name)
        if not wanted:
            return [self.card(member) for member in group.members]
        exact = [member for member in group.members if member.name == wanted]
        return [self.card(member) for member in exact or [m for m in group.members if wanted in m.name]]

    def card(self, member):
        others = [self.path(d) for d in member.departments if d != member.main
                  and not any(d in self.chains[o] for o in member.departments if o != d)]
        return {'姓名': member.name, '部门': self.path(member.main), **({'职位': member.job} if member.job else {}),
                **({'负责部门': [self.path(d) for d in member.leads]} if member.leads else {}),
                **({'兼属部门': others} if others else {})}

    def describe(self, entry):
        """给“按人员”的一行补上部门和职位；对不上唯一一人时不补。"""
        same = self.named.get(person(entry.get('姓名')), ())
        if len(same) != 1:
            return entry
        card = self.card(same[0])
        return {**entry, **{k: card[k] for k in ('部门', '职位', '负责部门') if card.get(k)}}

    def _elsewhere(self, key, main):
        return {} if key in self.chains.get(main, ()) else {'主部门': self.path(main)}

    def _group(self, rows, place, who, customer, amount, label):
        tally, people, clients, money = Counter(), defaultdict(set), defaultdict(set), defaultdict(Decimal)
        for row in rows:
            for key in place(row):
                tally[key] += 1
                people[key].add(person(row[who]))
                if customer and row.get(customer):
                    clients[key].add(row[customer])
                if amount:
                    money[key] += number(row.get(amount))
        order = sorted(tally, key=lambda k: (-money[k], self.path(k)) if amount else (-tally[k], self.path(k)))
        return [{'部门': self.departments[key][0], '条数': tally[key], '人数': len(people[key]),
                 **({'客户数': len(clients[key])} if customer else {}),
                 **({label: float(money[key])} if amount else {})} for key in order], tally

    def summarize(self, rows, who, customer=None, amount=None, label='金额合计'):
        """每条记录按人员的主部门只算一次；兼属其他部门的另给一个数，与单查该部门一致。"""
        def main_unit(row):
            member = self.find(row.get(who))
            unit = self.unit(member[2]) if member else None
            return (unit,) if unit else ()
        groups, _ = self._group(rows, main_unit, who, customer, amount, label)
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

    def team(self, group, rows, who, customer=None, amount=None, label='金额合计'):
        """这批人现在有谁、谁有记录、谁没有；限定部门时再分到子部门。"""
        people, key = group.members, group.key
        seen = {person(row[who]) for row in rows} if who else set()
        result = {'范围': group.label, '在册人数': len(people)}
        if who or not rows:
            result['没有记录的人'] = [m.name for m in people if m.name not in seen and self.contains(group, m.name)]
            twins = sorted({m.name for m in people if not self.contains(group, m.name)})
            if twins:
                result['同名无法区分'] = twins
        if key is None:
            return result
        guests = [{'姓名': m.name, **self._elsewhere(key, m.main)} for m in people if self._elsewhere(key, m.main)]
        if guests:
            result['兼属人员'] = guests
        if rows and who and any(parent == key for _, parent in self.departments.values()):
            def child(row):
                member = self.named[person(row[who])][0]
                chain = next((self.chains[d] for d in member[1] if key in self.chains[d]), [key])
                step = chain.index(key) + 1
                return (chain[step] if step < len(chain) else key,)
            result['按下级部门'] = self._group(rows, child, who, customer, amount, label)[0]
        return result


def number(value):
    try:
        number = Decimal(str(value))
        return number if number.is_finite() else Decimal()
    except InvalidOperation:
        return Decimal()


def load(db):
    """没有同步过通讯录时返回 None。"""
    departments = db.execute('''SELECT d.wecom_id,d.name,p.wecom_id FROM organization_departments d
        LEFT JOIN organization_departments p ON p.id=d.parent_id WHERE d.wecom_id IS NOT NULL ORDER BY d._order''').fetchall()
    members = db.execute('SELECT name,department_ids,main_department_id,job_title,leader_department_ids FROM wecom_members ORDER BY _order').fetchall()
    if not departments or not members:
        return None
    synced = db.execute("SELECT finished_at FROM wecom_sync_runs WHERE status='succeeded' ORDER BY _order DESC LIMIT 1").fetchone()
    return Directory(departments, members, synced[0] if synced else None)
