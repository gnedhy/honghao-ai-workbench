"""团队工作的三层权限：谁能看、改、指派、验收哪些任务。

层级存在 identity_user_scopes（2 一线、3 中层、4 高层），系统管理员也按这个算，没选过的按一线。
中层管部门、管组员，或两样都管：部门和组员在用户管理里选过的按选的，没选的按通讯录识别；组员只能是同部门的人。
高层看全公司，也可以只看选定的部门，没选的同样先按通讯录识别；改别人的任务要写原因。
部门是一棵任意深度的树，管一个部门就管它下面的全部。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable

SCOPE = "workmanagement"
TOP_TITLES = ("总经理", "副总经理", "总经理助理")
MIDDLE_WORDS = ("组长", "主管", "经理", "总监", "总工程师")  # 由低到高
MEMBER, MIDDLE, EXECUTIVE = 2, 3, 4
CLOSED = ("待验收", "已完成")


def tier_of(title: str) -> int:
    """只看职位该是哪一层。助理和后勤的保洁算一线，副总经理助理算中层。"""
    title = title.strip()
    if title in TOP_TITLES:
        return EXECUTIVE
    if title == "副总经理助理":
        return MIDDLE
    if "助理" in title or "保洁" in title or title.endswith("客户经理"):
        return MEMBER
    return MIDDLE if any(word in title for word in MIDDLE_WORDS) else MEMBER


def is_deputy(title: str) -> bool:
    """副职，「包装副组长」这样「副」字在中间的也算。"""
    return any("副" + word in title for word in MIDDLE_WORDS)


def rank_of(title: str) -> float:
    """同一个部门里谁更高：总工程师、总监、经理、主管、组长，副职低半级；一线和高层是 0。"""
    if tier_of(title) != MIDDLE:
        return 0
    found = max((index for index, word in enumerate(MIDDLE_WORDS, start=1) if word in title), default=1)
    return found - 0.5 if is_deputy(title) else found


@dataclass
class Person:
    id: str
    name: str
    level: int
    department: str | None
    userid: str | None = None  # 企业微信成员，没绑定的收不到通知
    roots: set[str] = field(default_factory=set)  # 中层管的部门；高层只看的部门，空的是全公司
    team: set[str] = field(default_factory=set)  # 中层管的组员

    @property
    def manages(self) -> bool:
        return self.level == MIDDLE


class Access:
    """一次请求里的部门树和人员；都是小表，每次现读，同步和改权限后立即生效。"""

    def __init__(self, db) -> None:
        self.departments: dict[str, tuple[str, str | None]] = {}
        wecom: dict[int, str] = {}
        for key, name, parent, wecom_id in db.execute("SELECT id,name,parent_id,wecom_id FROM organization_departments ORDER BY _order"):
            self.departments[key] = (name, parent)
            if wecom_id is not None:
                wecom[wecom_id] = key
        self.people: dict[str, Person] = {}  # 在用、并且开通了团队工作的账号
        self.homes: dict[str, str] = {}  # 所有账号的主部门
        self.active: set[str] = set()
        self.ai: set[str] = set()  # AI 使用的账号：不算哪个部门的人，也不当验收人
        members: dict[str, str] = {}
        titles: dict[str, str] = {}
        for user_id, name, active, admin, paused, level, home, userid, is_ai in db.execute(
            "SELECT u.id,u.display_name,u.is_active,u.access_level=5,%s=ANY(u.disabled_workbenches),s.access_level,m.department_id,u.wecom_userid,u.is_ai "
            "FROM identity_users u LEFT JOIN identity_user_scopes s ON s.user_id=u.id AND s.scope_id=%s "
            "LEFT JOIN organization_memberships m ON m.user_id=u.id AND m.is_primary=1 ORDER BY u.display_name,u._order", (SCOPE, SCOPE)):
            if is_ai:
                self.ai.add(user_id)
                home = None
            if home:
                self.homes[user_id] = home
            if userid:
                members[userid] = user_id
            if active:
                self.active.add(user_id)
                if not paused and (admin or (level or 0) >= MEMBER):
                    self.people[user_id] = Person(user_id, name, max(level or 0, MEMBER), home, userid)
        self.chosen: dict[str, set[str]] = {}
        for user_id, department in db.execute("SELECT user_id,department_id FROM work_management_duties"):
            if department in self.departments:
                self.chosen.setdefault(user_id, set()).add(department)
        self.leads: dict[str, set[str]] = {}  # 按通讯录识别到的，管哪些部门
        self.bosses: dict[str, set[str]] = {}  # 通讯录里的直属上级
        directory = db.execute("SELECT userid,leader_department_ids,direct_leader_userids,job_title,main_department_id FROM wecom_members").fetchall()
        led = {item for row in directory for item in row[1]}
        ranks: dict[int, list[tuple[float, str]]] = {}  # 每个部门里的中层，按职位高低
        captains: dict[int, list[str]] = {}  # 每个部门里的组长，副的不算
        for userid, _, _, title, main in directory:
            title = (title or "").strip()
            if main is None or not rank_of(title):
                continue
            ranks.setdefault(main, []).append((rank_of(title), userid))
            if "组长" in title and not is_deputy(title):
                captains.setdefault(main, []).append(userid)
        # 部门没设负责人时，职位最高的那一位带整个部门和下面的小组；最高的有几位就看不出来，不猜。
        heads = {main: max(found)[1] for main, found in ranks.items() if main not in led and [rank for rank, _ in found].count(max(found)[0]) == 1}
        self.captain: set[str] = {members[found[0]] for found in captains.values() if len(found) == 1 and found[0] in members}
        for userid, leads, superiors, title, main in directory:
            user_id = members.get(userid)
            if user_id is None:
                continue
            titles[user_id] = title or ""
            self.leads[user_id] = {wecom[item] for item in (leads or ([main] if heads.get(main) == userid else [])) if item in wecom}
            self.bosses[user_id] = {members[item] for item in superiors if item in members and item != userid}
        self.titles = titles
        self.members: dict[str, set[str]] = {}  # 选过的组员，调走的不算
        for user_id, member in db.execute("SELECT user_id,member_id FROM work_management_members"):
            if self.homes.get(user_id) and self.homes.get(member) == self.homes[user_id]:
                self.members.setdefault(user_id, set()).add(member)
        for person in self.people.values():
            if person.manages:
                person.roots = self.chosen.get(person.id) or self.leads.get(person.id, set())
                person.team = self.members.get(person.id) or self.followers(person.id)
            elif person.level == EXECUTIVE:
                person.roots = self.chosen.get(person.id) or self.watched(person.id)

    def followers(self, user_id: str) -> set[str]:
        """同部门里归他带的人：先看通讯录的直属上级，没填时，部门里只有一位组长的，其余一线和副组长都归他。"""
        home = self.homes.get(user_id)
        mates = {key for key, other in self.homes.items() if home and other == home and key != user_id}
        found = {key for key in mates if user_id in self.bosses.get(key, ())}
        if found or user_id not in self.captain:
            return found
        return {key for key in mates if key in self.titles and rank_of(self.titles[key]) < 1 and tier_of(self.titles[key]) != EXECUTIVE and home not in self.leads.get(key, ())}

    def watched(self, user_id: str) -> set[str]:
        """高层默认只看哪些部门，空的是全公司：单独管一家子公司的总经理只看那一家，总经办的看全公司。"""
        leads = self.leads.get(user_id, set())
        return set() if self.titles.get(user_id, "").strip() != "总经理" or any(self.name(key) == "总经办" for key in leads) else leads

    # ---- 部门树 ----

    def chain(self, department: str | None) -> list[str]:
        """这个部门和它的各级上级，由近到远。"""
        found: list[str] = []
        while department and department in self.departments and department not in found:
            found.append(department)
            department = self.departments[department][1]
        return found

    def covers(self, roots: Iterable[str], department: str | None) -> bool:
        return not set(roots).isdisjoint(self.chain(department))

    def below(self, roots: Iterable[str]) -> list[str]:
        roots = set(roots)
        return [key for key in self.departments if self.covers(roots, key)]

    def name(self, department: str | None) -> str:
        return self.departments[department][0] if department in self.departments else ""

    # ---- 人 ----

    def person(self, user: dict[str, Any]) -> Person:
        person = self.people.get(user["id"])
        if person is None:
            raise PermissionError("需要团队工作的使用权限。")
        return person

    def scope(self, person: Person) -> set[str]:
        """选定或识别到的部门，下面的也算。"""
        return person.roots

    def in_scope(self, person: Person, department: str | None, owner_id: str | None = None) -> bool:
        """这个部门、这个人名下的东西归不归他管（高层是看不看得到）。组员只算在本部门的，调来以前的旧任务不算。"""
        if person.level == EXECUTIVE and not person.roots:
            return True
        return self.covers(person.roots, department) or owner_id in person.team and department == person.department

    def edits_report(self, person: Person, department: str) -> bool:
        """每周总结：中层改管得到的部门，只管组员的也能改本部门那份；高层只看。"""
        return person.manages and (self.covers(person.roots, department) or bool(person.team) and department == person.department)

    # ---- 任务。task 要有 stage、owner_user_id、created_by、department_id ----

    def department_of(self, task: dict[str, Any]) -> str | None:
        return task["department_id"] or self.homes.get(task["owner_user_id"])

    @staticmethod
    def own(person: Person, task: dict[str, Any]) -> bool:
        return person.id in (task["owner_user_id"], task["created_by"])

    def can_see(self, person: Person, task: dict[str, Any]) -> bool:
        return self.own(person, task) or self.in_scope(person, self.department_of(task), task["owner_user_id"])

    def can_edit(self, person: Person, task: dict[str, Any]) -> bool:
        """看得到的都能改；高层改别人的要写原因，见 needs_reason。"""
        return self.can_see(person, task)

    def needs_reason(self, person: Person, task: dict[str, Any]) -> bool:
        return person.level == EXECUTIVE and not self.own(person, task)

    def can_delete(self, person: Person, task: dict[str, Any]) -> bool:
        return self.can_see(person, task) and not self.needs_reason(person, task)

    def can_assign(self, person: Person, task: dict[str, Any]) -> bool:
        return person.level >= MIDDLE and task["stage"] not in CLOSED and self.can_see(person, task)

    def can_remind(self, person: Person, task: dict[str, Any]) -> bool:
        """管得到负责人的人可以提醒；自己的、待验收和已完成的、负责人用不了团队工作的不用提醒。"""
        owner = self.people.get(task["owner_user_id"])
        return owner is not None and owner.id != person.id and self.can_assign(person, task) and self.in_scope(person, owner.department, owner.id)

    def can_withdraw(self, person: Person, task: dict[str, Any]) -> bool:
        """还没验收时，负责人自己可以撤回来。"""
        return task["stage"] == "待验收" and task["owner_user_id"] == person.id

    def may_receive(self, person: Person, target: Person) -> bool:
        """能不能把任务指派给这个人；自己的任务总能归自己。"""
        return target.id == person.id or self.in_scope(person, target.department, target.id)

    def owner_left(self, task: dict[str, Any]) -> bool:
        return task["owner_user_id"] not in self.active

    def superiors(self, department: str | None, owner: Person) -> list[Person]:
        """这个人在这个部门的任务，上一级是谁。同一级有几位都算。

        先是带他的组长；没有组长、通讯录里登记的直属上级是高层的，就给那位高层，不看部门由谁负责。
        再从本部门逐级往上找管这个部门的中层；中层没有、由高层直接带的部门，就是那位高层。
        都没有时范围内的高层都算。调走以前留在旧部门的任务，只按旧部门找。
        """
        others = [person for person in self.people.values() if person.id != owner.id and person.id not in self.ai]
        top = [person for person in others if person.level == EXECUTIVE and self.in_scope(person, department)]
        direct = [person for person in top if person.id in self.bosses.get(owner.id, ())]
        if owner.level != EXECUTIVE:
            if not (owner.manages and self.covers(owner.roots, department)):
                found = [person for person in others if owner.id in person.team and person.department == department]
                if found:
                    return found
            if direct and department == self.homes.get(owner.id):
                return direct
            for node in self.chain(department):
                # 自己管的这一层和下面，都不算上一级。
                mine = owner.manages and self.covers(owner.roots, node)
                found = [] if mine else [person for person in others if person.manages and node in person.roots]
                found = found or [person for person in others if person.level == EXECUTIVE and node in self.leads.get(person.id, ()) and self.in_scope(person, node)]
                if found:
                    return found
        return direct or top

    def in_charge(self, task: dict[str, Any]) -> list[Person]:
        # 停用了团队工作的、已离职的，按一线算。
        owner = self.people.get(task["owner_user_id"]) or Person(task["owner_user_id"], "", MEMBER, None)
        return self.superiors(self.department_of(task), owner)

    def reviewers(self, task: dict[str, Any]) -> list[Person]:
        """自己的任务都交给上一级。负责人已离职或没有账号的，先指派才能验收。"""
        return [] if self.owner_left(task) else self.in_charge(task)

    # ---- 用户管理里的显示 ----

    def suggested(self, user_id: str) -> int:
        """打开团队工作时按职位和部门负责人带出的层级，管理员可以改。"""
        tier = tier_of(self.titles.get(user_id, ""))
        return MIDDLE if tier == MEMBER and self.leads.get(user_id) else tier
