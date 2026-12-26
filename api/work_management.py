"""团队工作：总经办日常工作任务的服务端存储与访问边界。

原型阶段数据保存在浏览器本地；本模块把它迁到 PostgreSQL：
列表、写入、排序和删除统一在一个事务里完成，每次写入携带读取时的版本号，
不一致时整批拒绝（409），由前端刷新后重试。
任务进入「已完成」时由服务端记下完成时间，离开时清空；前端传来的完成时间不采用。
三层权限的规则都在 work_management_access.py：只返回本人能看的任务，改、指派、验收逐件检查。
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from api.authorization import AuthorizationStore
from api.postgres import transaction
from api.wecom import WeComClient
from api.work_management_access import CLOSED, EXECUTIVE, MIDDLE, SCOPE, Access, Person
from api.work_management_notices import KINDS, cards, deliver, enabled_kinds

# 与任务面板（src/tasks/taskBoardGroups.ts）同名同序。
STAGES = ("待执行", "处理中", "待跟进", "待验收", "已完成")
PRIORITIES = ("重要且紧急", "重要不紧急", "紧急不重要", "不重要不紧急")
DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
MAX_TASKS = 500
FIELDS = {"title": "名称", "stage": "状态", "start": "开始日期", "due": "截止日期", "priority": "优先级", "tags": "标签", "note": "说明", "follow_up": "待跟进原因", "project_id": "所属项目"}


class ConflictError(Exception):
    """批量写入携带的版本号与当前数据不一致；附带服务端当前任务列表。"""

    def __init__(self, ids: list[str], tasks: list[dict[str, Any]], message: str = "任务已被其他人更新，界面已刷新，请重试。") -> None:
        super().__init__(message)
        self.ids = ids
        self.tasks = tasks


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _text(moment: datetime) -> str:
    return moment.isoformat()


def _clean_date(value: Any) -> str | None:
    if value in (None, ""):
        return None
    value = str(value)
    if not DATE.match(value):
        raise ValueError("日期格式应为 YYYY-MM-DD。")
    return value


class SubBody(BaseModel):
    id: str | None = Field(default=None, max_length=64)
    title: str = Field(min_length=1, max_length=200)
    done: bool = False
    due: str | None = Field(default=None, max_length=10)


class KnownBody(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    revision: int = Field(ge=1)


class TaskBody(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=200)
    stage: str
    start: str | None = Field(default=None, max_length=10)
    due: str | None = Field(default=None, max_length=10)
    priority: str
    tags: list[str] = Field(default_factory=list, max_length=20)
    note: str = Field(default="", max_length=5000)
    follow_up: str = Field(default="", max_length=30)
    # 负责人的账号；不带时，新任务归自己，旧任务不变。
    owner_id: str | None = Field(default=None, max_length=64)
    subs: list[SubBody] = Field(default_factory=list, max_length=50)
    board_order: int = Field(default=0, ge=0)
    unscheduled_order: int | None = Field(default=None, ge=0)
    # 不带这个字段的旧页面保存时，保留任务原来的所属项目。
    project_id: str | None = Field(default=None, max_length=64)
    # 高层改别人的任务时必填。
    edit_reason: str = Field(default="", max_length=200)


class ProjectBody(BaseModel):
    name: str = Field(max_length=60)
    owner_id: str | None = Field(default=None, max_length=64)
    start: str = Field(max_length=10)
    end: str = Field(max_length=10)
    ended: bool = False
    # 修改时带上读到的版本号；新建不用带。
    revision: int | None = Field(default=None, ge=1)


class SaveBody(BaseModel):
    """整批保存：tasks 是期望的完整任务列表，known 是本端读到的任务及版本号。

    known 里存在但 tasks 里没有的任务会被删除；不在 known 里的服务端任务
    （本端尚未看到的新任务）保持不动。known 版本号与当前数据不一致时整批拒绝。
    """

    tasks: list[TaskBody] = Field(max_length=MAX_TASKS)
    known: list[KnownBody] = Field(default_factory=list, max_length=MAX_TASKS)


class DutyBody(BaseModel):
    """中层管哪些部门、哪些组员，高层只看哪些部门。空的都按通讯录识别，高层识别不到就是看全公司。"""

    departments: list[str] = Field(max_length=200)
    members: list[str] = Field(default_factory=list, max_length=500)


class NoticesBody(BaseModel):
    """企业微信通知的开关，只带要改的。"""

    submitted: bool | None = None
    withdrawn: bool | None = None
    result: bool | None = None
    assigned: bool | None = None


class WorkManagementStore:
    def __init__(self, url: str, wecom: WeComClient | None = None) -> None:
        self.url = url
        self.wecom = wecom

    # ---- 通知设置 ----

    def notices(self, user: dict[str, Any]) -> dict[str, Any]:
        self._admin(user, "只有系统管理员能设置团队工作的通知。")
        with transaction(self.url) as db:
            return {"available": self.wecom is not None, "enabled": enabled_kinds(db)}

    def set_notices(self, user: dict[str, Any], body: NoticesBody) -> dict[str, Any]:
        self._admin(user, "只有系统管理员能设置团队工作的通知。")
        wanted = {kind: getattr(body, kind) for kind in KINDS if getattr(body, kind) is not None}
        with transaction(self.url, write=True) as db:
            for kind, enabled in wanted.items():
                db.execute("INSERT INTO work_management_notices (kind,enabled) VALUES (%s,%s) ON CONFLICT (kind) DO UPDATE SET enabled=excluded.enabled", (kind, enabled))
            if wanted:
                AuthorizationStore(self.url).audit("workmanagement.notices_changed", actor_user_id=user["id"], target_type="workbench", target_id=SCOPE, connection=db)
        return self.notices(user)

    # ---- 用户管理里的「管哪里」 ----

    @staticmethod
    def _admin(user: dict[str, Any], message: str = "只有系统管理员能设置团队工作的权限。") -> None:
        if not user["is_system_admin"]:
            raise PermissionError(message)

    def duties(self, user: dict[str, Any]) -> dict[str, Any]:
        """每个账号选过的部门和组员、通讯录识别到的部门，和建议的层级。"""
        self._admin(user)
        with transaction(self.url) as db:
            access = Access(db)
            names = dict(db.execute("SELECT id,display_name FROM identity_users WHERE is_active=1").fetchall())
        order = lambda keys: [key for key in access.departments if key in keys]
        people_of = lambda keys: [key for key in access.people if key in keys]
        return {
            "departments": [{"id": key, "name": name, "parent_id": parent} for key, (name, parent) in access.departments.items()],
            "people": {key: {"name": names[key], "enabled": key in access.people, "department": access.homes.get(key), "chosen": order(access.chosen.get(key, ())), "leads": order(access.leads.get(key, ())),
                             "range": order(access.watched(key)),
                             "members": people_of(access.members.get(key, set())), "followers": people_of(access.followers(key)), "suggested": access.suggested(key)} for key in access.active},
        }

    def set_duties(self, user: dict[str, Any], user_id: str, body: DutyBody) -> dict[str, Any]:
        self._admin(user)
        wanted, members = list(dict.fromkeys(body.departments)), list(dict.fromkeys(body.members))
        with transaction(self.url, write=True) as db:
            if db.execute("SELECT 1 FROM identity_users WHERE id=%s", (user_id,)).fetchone() is None:
                raise ValueError("账号已不存在，请刷新后重试。")
            if len(db.execute("SELECT id FROM organization_departments WHERE id=ANY(%s)", (wanted,)).fetchall()) != len(wanted):
                raise ValueError("部门已不存在，请刷新后重新选择。")
            access = Access(db)
            home = access.homes.get(user_id)
            if any(item == user_id or item not in access.people or home is None or access.homes.get(item) != home for item in members):
                raise ValueError("组员只能选同部门、开通了团队工作的人，请刷新后重新选择。")
            db.execute("DELETE FROM work_management_duties WHERE user_id=%s", (user_id,))
            db.cursor().executemany("INSERT INTO work_management_duties (user_id,department_id) VALUES (%s,%s)", [(user_id, key) for key in wanted])
            db.execute("DELETE FROM work_management_members WHERE user_id=%s", (user_id,))
            db.cursor().executemany("INSERT INTO work_management_members (user_id,member_id) VALUES (%s,%s)", [(user_id, key) for key in members])
            AuthorizationStore(self.url).audit("workmanagement.duties_changed", actor_user_id=user["id"], target_type="account", target_id=user_id, connection=db)
        return self.duties(user)

    # ---- 读取 ----

    def _rows(self, db) -> list[dict[str, Any]]:
        tasks = db.execute(
            "SELECT t.id,t.title,t.stage,t.start_date,t.due_date,t.priority,t.tags,t.note,"
            "t.owner_user_id,t.owner_name,t.board_order,t.unscheduled_order,t.revision,t.follow_up,"
            "t.project_id,t.completed_at,t.department_id,t.created_by "
            "FROM work_management_tasks t ORDER BY t.board_order, t._order"
        ).fetchall()
        subs: dict[str, list[dict[str, Any]]] = {str(row[0]): [] for row in tasks}
        for task_id, sub_id, title, done, due in db.execute(
            "SELECT task_id,id,title,done,due_date FROM work_management_subtasks ORDER BY _order"
        ):
            if task_id in subs:
                subs[task_id].append({"id": str(sub_id), "title": str(title), "done": bool(done), "due": due})
        return [
            {
                "id": str(row[0]), "title": str(row[1]), "stage": str(row[2]),
                "start": row[3], "due": row[4], "priority": str(row[5]),
                "tags": list(row[6]), "note": str(row[7]),
                "owner_user_id": row[8], "owner_name": str(row[9]),
                "board_order": int(row[10]), "unscheduled_order": row[11], "revision": int(row[12]),
                "follow_up": str(row[13]), "project_id": row[14], "completed_at": row[15],
                "department_id": row[16], "created_by": row[17],
                "subs": subs.get(str(row[0]), []),
            }
            for row in tasks
        ]

    def _projects(self, db) -> list[dict[str, Any]]:
        return [
            {"id": str(row[0]), "name": str(row[1]), "owner_user_id": row[2], "owner_name": str(row[3]),
             "owner_avatar_id": row[4], "start": str(row[5]), "end": str(row[6]), "ended": row[7] is not None,
             "revision": int(row[8]), "created_by": row[9]}
            for row in db.execute(
                "SELECT p.id,p.name,p.owner_user_id,p.owner_name,u.avatar_id,p.start_date,p.end_date,p.ended_at,p.revision,p.created_by "
                "FROM work_management_projects p LEFT JOIN identity_users u ON u.id=p.owner_user_id "
                "ORDER BY p.end_date,p.name,p._order"
            ).fetchall()
        ]

    @staticmethod
    def _edits_project(access: Access, person: Person, project: dict[str, Any]) -> bool:
        return access.own(person, project) or person.manages and access.in_scope(person, access.homes.get(project["owner_user_id"]), project["owner_user_id"])

    def _seen_projects(self, access: Access, person: Person, projects: list[dict[str, Any]], tasks: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """项目跟着任务的范围走：自己的、管得到的、含有看得到的任务的，以及本部门和各级上级部门的（好把任务归进去）。"""
        used, home = {task["project_id"] for task in tasks}, set(access.chain(person.department))
        return [project for project in projects if person.level == EXECUTIVE and access.in_scope(person, access.homes.get(project["owner_user_id"])) or project["id"] in used or self._edits_project(access, person, project)
                or access.homes.get(project["owner_user_id"]) in home]

    def _visible(self, access: Access, person: Person, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [task for task in rows if access.can_see(person, task)]

    def _state(self, db, access: Access, person: Person) -> dict[str, Any]:
        rows = self._visible(access, person, self._rows(db))
        last = {task_id: {"from": before, "by": by, "at": at} for task_id, before, by, at in db.execute(
            "SELECT DISTINCT ON (task_id) task_id,from_name,by_name,created_at FROM work_management_assignments WHERE task_id=ANY(%s) ORDER BY task_id,_order DESC",
            ([task["id"] for task in rows],)).fetchall()}
        edits = {task_id: {"by": by, "changes": changes, "reason": reason, "at": at} for task_id, by, changes, reason, at in db.execute(
            "SELECT DISTINCT ON (task_id) task_id,by_name,changes,reason,created_at FROM work_management_edits WHERE task_id=ANY(%s) ORDER BY task_id,_order DESC",
            ([task["id"] for task in rows],)).fetchall()}
        tasks = []
        for task in rows:
            left, reviewers, department = access.owner_left(task), access.reviewers(task), access.department_of(task)
            open_ = task["stage"] != "已完成"
            tasks.append({
                **{key: value for key, value in task.items() if key != "created_by"}, "department_id": department, "department": access.name(department),
                "can_edit": access.can_edit(person, task), "needs_reason": access.needs_reason(person, task), "can_delete": access.can_delete(person, task),
                "edited": edits.get(task["id"]), "can_assign": access.can_assign(person, task), "can_review": person in reviewers,
                "can_withdraw": access.can_withdraw(person, task),
                "reviewers": [item.name for item in reviewers], "unreachable": [item.name for item in reviewers if not item.userid], "owner_left": left and open_, "assigned": last.get(task["id"]),
                # 负责人离职后，提醒离这个部门最近的上一级重新指派。
                "needs_owner": left and open_ and person in access.in_charge(task) and access.can_assign(person, task),
            })
        people = [{"id": item.id, "name": item.name, "department": access.name(item.department)} for item in access.people.values() if access.may_receive(person, item)]
        projects = self._seen_projects(access, person, self._projects(db), rows)
        # 实际会不会发：开关打开，并且配置了企业微信。
        notices = {kind: enabled and self.wecom is not None for kind, enabled in enabled_kinds(db).items()}
        return {"tasks": tasks, "level": person.level, "people": people, "notices": notices, "projects": [
            {**{key: value for key, value in project.items() if key != "created_by"}, "can_edit": self._edits_project(access, person, project)} for project in projects]}

    def state(self, user: dict[str, Any]) -> dict[str, Any]:
        with transaction(self.url) as db:
            access = Access(db)
            return self._state(db, access, access.person(user))

    # ---- 写入 ----

    @staticmethod
    def _validate(body: TaskBody, index: int) -> dict[str, Any]:
        label = f"第 {index + 1} 项"
        title = body.title.strip()
        if not title:
            raise ValueError(f"{label}的任务名称不能为空。")
        if body.stage not in STAGES:
            raise ValueError(f"{label}的状态不正确。")
        if body.priority not in PRIORITIES:
            raise ValueError(f"{label}的优先级不正确。")
        start = _clean_date(body.start)
        due = _clean_date(body.due)
        if start and due and start > due:
            raise ValueError(f"{label}的开始日期不得晚于截止日期。")
        tags = list(dict.fromkeys(tag.strip() for tag in body.tags if tag.strip()))
        if any(len(tag) > 30 for tag in tags):
            raise ValueError(f"{label}的项目标签过长。")
        subs = []
        for sub in body.subs:
            sub_title = sub.title.strip()
            if not sub_title:
                raise ValueError(f"{label}存在没有名称的子任务。")
            sub_due = _clean_date(sub.due)
            if due and sub_due and sub_due > due:
                raise ValueError(f"{label}的子任务截止不得晚于主任务截止。")
            subs.append({"id": sub.id, "title": sub_title, "done": sub.done, "due": sub_due})
        return {"id": body.id, "title": title, "stage": body.stage, "start": start,
                "due": due, "priority": body.priority, "tags": tags, "note": body.note,
                # 原因只属于待跟进，移到其他阶段即清除。
                "follow_up": body.follow_up.strip() if body.stage == "待跟进" else "", "owner_id": body.owner_id or None,
                "subs": subs, "board_order": body.board_order, "unscheduled_order": body.unscheduled_order,
                "project_id": body.project_id or None, "keep_project": "project_id" not in body.model_fields_set, "edit_reason": body.edit_reason.strip()}

    @staticmethod
    def _target(access: Access, person: Person, owner_id: str | None) -> Person:
        """新任务、新项目的负责人，或指派给谁。"""
        if owner_id is None or owner_id == person.id:
            return person
        if person.level < MIDDLE:
            raise PermissionError("负责人只能是自己，指派由上级来做。")
        target = access.people.get(owner_id)
        if target is None:
            raise ValueError("这个人已离职或没有开通团队工作，请重新选择负责人。")
        if not access.may_receive(person, target):
            raise PermissionError(f"{target.name}不在你管的范围里，不能指派。")
        return target

    @staticmethod
    def _names(people: list[Person]) -> str:
        return "、".join(item.name for item in people)

    def _guard(self, access: Access, person: Person, before: dict[str, Any] | None, after: dict[str, Any] | None) -> None:
        """进入「已完成」、动「待验收」的状态或删掉它，都只有上一级能做；负责人自己可以把没验收的撤回来。after 为空表示删除；两边都带负责人和部门。"""
        old, new = before and before["stage"], after and after["stage"]
        if old == new or (old != "待验收" and new not in CLOSED):
            return
        task = after or before
        if new == "待验收":
            if access.owner_left(task):
                raise PermissionError("负责人已离职或没有账号，重新指派后才能提交验收。")
            return
        reviewers = access.reviewers(task)
        if person in reviewers or before and after and new != "已完成" and access.can_withdraw(person, before):
            return
        if old == "待验收":
            raise PermissionError(f"任务在待验收，只有{self._names(reviewers) or '上一级'}能{'改状态' if after else '删除'}。")
        if new == "已完成":
            raise PermissionError(f"任务要经{self._names(reviewers)}通过才算完成。" if reviewers else "这件任务还没有人能验收，请系统管理员在用户管理里设置上一级。")

    def _plan(self, access: Access, person: Person, item: dict[str, Any], stored: dict[str, Any] | None) -> dict[str, Any] | None:
        """按权限检查一件任务的改动，返回要写入的内容；没有改动时返回空。"""
        if stored is None:
            owner = self._target(access, person, item["owner_id"])
            created = {**item, "owner_user_id": owner.id, "owner_name": owner.name, "department_id": owner.department, "created_by": person.id,
                       "assigned": owner.id != person.id}
            self._guard(access, person, None, created)
            return created
        if not access.can_see(person, stored):
            raise PermissionError("有一件任务不在你能看到的范围里，请刷新后重试。")
        if item["keep_project"]:
            item["project_id"] = stored["project_id"]
        same = lambda *keys: all(item[key] == stored[key] for key in keys)
        subs = [{**sub, "id": sub["id"] or ""} for sub in item["subs"]] == stored["subs"]
        moved = not same("stage")
        # 状态变了，「待跟进」的原因跟着清掉，不算改内容。
        content = not (subs and same("title", "start", "due", "priority", "tags", "note", "project_id") and (moved and not item["follow_up"] or same("follow_up")))
        ordered = same("board_order", "unscheduled_order")
        assigned = item["owner_id"] is not None and item["owner_id"] != stored["owner_user_id"]
        if not (content or moved or assigned or not ordered):
            return None
        reasoned = access.needs_reason(person, stored)
        planned = {**item, "only_order": not (content or moved or assigned), "owner_user_id": stored["owner_user_id"], "owner_name": stored["owner_name"], "department_id": access.department_of(stored),
                   "created_by": stored["created_by"], "assigned": assigned}
        if reasoned:
            if not (content or moved or assigned):
                return None  # 别人任务的排列顺序，不替别人存
            planned.update(board_order=stored["board_order"], unscheduled_order=stored["unscheduled_order"])
        if assigned:
            if not access.can_assign(person, stored):
                raise PermissionError("已提交验收的任务，退回后才能重新指派。" if person.level >= MIDDLE and stored["stage"] in CLOSED else "只有上级能指派任务。")
            if item["stage"] in CLOSED:
                raise PermissionError("重新指派和提交验收要分开做。")
            owner = self._target(access, person, item["owner_id"])
            planned.update(owner_user_id=owner.id, owner_name=owner.name, department_id=owner.department)
        self._guard(access, person, stored, planned)
        # 指派、通过和退回不用写原因；高层改别人的内容，或把状态改到别处，都要写。
        reviewing = moved and (stored["stage"] == "待验收" or item["stage"] == "已完成")
        if reasoned and (content or moved and not reviewing):
            if not item["edit_reason"]:
                raise ValueError(f"「{stored['title']}」不是你的任务，请填写修改原因。")
            planned["changes"] = [label for key, label in FIELDS.items() if not same(key) and not (key == "stage" and reviewing)] + ([] if subs else ["子任务"])
        return planned

    def _write_task(self, db, item: dict[str, Any], stored: dict[str, Any] | None, person: Person, now: str) -> None:
        completed_at = None
        if item["stage"] == "已完成":
            completed_at = stored["completed_at"] if stored and stored["stage"] == "已完成" else now
        values = {
            "title": item["title"], "stage": item["stage"], "start_date": item["start"], "due_date": item["due"], "priority": item["priority"],
            "tags": item["tags"], "note": item["note"], "owner_user_id": item["owner_user_id"], "owner_name": item["owner_name"], "department_id": item["department_id"],
            "board_order": item["board_order"], "unscheduled_order": item["unscheduled_order"], "updated_by": person.id, "updated_at": now,
            "follow_up": item["follow_up"], "project_id": item["project_id"], "completed_at": completed_at,
        }
        if stored is None:
            values.update(id=item["id"], created_by=person.id, created_at=now)
            db.execute(f"INSERT INTO work_management_tasks ({','.join(values)}) VALUES ({','.join(['%s'] * len(values))})", tuple(values.values()))
        else:
            db.execute(f"UPDATE work_management_tasks SET {','.join(f'{key}=%s' for key in values)},revision=revision+1 WHERE id=%s", (*values.values(), item["id"]))
        if item["assigned"]:
            db.execute("INSERT INTO work_management_assignments (task_id,from_user_id,from_name,to_user_id,to_name,by_user_id,by_name,created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                       (item["id"], stored and stored["owner_user_id"], stored["owner_name"] if stored else "", item["owner_user_id"], item["owner_name"], person.id, person.name, now))
        if item.get("changes"):
            db.execute("INSERT INTO work_management_edits (task_id,by_user_id,by_name,changes,reason,created_at) VALUES (%s,%s,%s,%s,%s,%s)",
                       (item["id"], person.id, person.name, item["changes"], item["edit_reason"], now))
        db.execute("DELETE FROM work_management_subtasks WHERE task_id=%s", (item["id"],))
        db.cursor().executemany(
            "INSERT INTO work_management_subtasks (id,task_id,title,done,due_date) VALUES (%s,%s,%s,%s,%s)",
            [(sub["id"] or str(uuid.uuid4()), item["id"], sub["title"], sub["done"], sub["due"])
             for sub in item["subs"]],
        )

    def save(self, user: dict[str, Any], body: SaveBody) -> dict[str, Any]:
        now = _text(_now())
        incoming = [self._validate(task, index) for index, task in enumerate(body.tasks)]
        ids = [item["id"] for item in incoming]
        if len(set(ids)) != len(ids):
            raise ValueError("任务标识重复，请刷新后重试。")
        # known 的每一条都做版本校验：本端声明读过的任务，只要服务端已经变版就整批拒绝。
        known = {task.id: task.revision for task in body.known}
        with transaction(self.url, write=True) as db:
            access = Access(db)
            person = access.person(user)
            db.execute("SELECT 1 FROM work_management_tasks WHERE id = ANY(%s) ORDER BY id FOR UPDATE", (list({*known, *ids}),)).fetchall()
            rows = self._rows(db)
            stored = {task["id"]: task for task in rows}
            conflicts = [task_id for task_id, revision in known.items() if task_id in stored and stored[task_id]["revision"] != revision]
            if conflicts:
                raise ConflictError(conflicts, self._visible(access, person, rows))
            planned = [(plan, stored.get(item["id"])) for item in incoming if (plan := self._plan(access, person, item, stored.get(item["id"])))]
            removed = []
            for task_id in known.keys() - set(ids):
                task = stored.get(task_id)
                if task is None:
                    continue
                if not access.can_delete(person, task):
                    raise PermissionError(f"「{task['title']}」不是你的任务，不能删除。" if access.can_see(person, task) else "有一件任务不在你能看到的范围里，请刷新后重试。")
                self._guard(access, person, task, None)
                db.execute("DELETE FROM work_management_tasks WHERE id=%s", (task_id,))
                removed.append(task_id)
            seen = {project["id"] for project in self._seen_projects(access, person, self._projects(db), self._visible(access, person, rows))}
            for plan, old in planned:
                if plan["project_id"] and plan["project_id"] not in seen and not (old and old["project_id"] == plan["project_id"]):
                    raise ValueError("所选项目已不存在，请刷新后重试。")
                self._write_task(db, plan, old, person, now)
                if plan["assigned"]:
                    AuthorizationStore(self.url).audit("workmanagement.assigned", actor_user_id=user["id"], target_type="account",
                                                       target_id=plan["owner_user_id"], connection=db)
            # 只动了一件任务就记下它的编号，日志里能看到是哪件；一次改了几件或只调了顺序，仍记工作台。
            changed = [plan["id"] for plan, _ in planned if not plan.get("only_order")] + removed
            AuthorizationStore(self.url).audit(
                "workmanagement.saved", actor_user_id=user["id"], target_type="task" if len(changed) == 1 else "workbench",
                target_id=changed[0] if len(changed) == 1 else SCOPE, connection=db,
            )
            enabled = enabled_kinds(db)
            found = [card for plan, old in planned for card in cards(access, person, old, plan) if enabled[card["kind"]]]
            result = self._state(db, access, person)
        # 存好以后再发，企业微信慢或出错都不影响任务。
        return {**result, "notice": deliver(self.wecom, found) if self.wecom and found else None}

    def save_project(self, user: dict[str, Any], body: ProjectBody, project_id: str | None = None) -> dict[str, Any]:
        """新建或修改项目；「结束项目」只记下时间，任务不动。"""
        name, start, end = body.name.strip(), _clean_date(body.start), _clean_date(body.end)
        if not name:
            raise ValueError("请填写项目名称。")
        if not start or not end:
            raise ValueError("请选择开始日期和结束日期。")
        if end < start:
            raise ValueError("结束日期不能早于开始日期。")
        now = _text(_now())
        with transaction(self.url, write=True) as db:
            access = Access(db)
            person = access.person(user)
            if project_id is None:
                owner = self._target(access, person, body.owner_id)
                project_id = str(uuid.uuid4())
                db.execute(
                    "INSERT INTO work_management_projects (id,name,owner_user_id,owner_name,start_date,end_date,ended_at,"
                    "created_by,updated_by,created_at,updated_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                    (project_id, name, owner.id, owner.name, start, end, now if body.ended else None, user["id"], user["id"], now, now),
                )
            else:
                stored = db.execute(
                    "SELECT revision,ended_at,owner_name,owner_user_id,created_by FROM work_management_projects WHERE id=%s FOR UPDATE", (project_id,)
                ).fetchone()
                if stored is None:
                    raise ValueError("项目已不存在，请刷新后重试。")
                if not self._edits_project(access, person, {"owner_user_id": stored[3], "created_by": stored[4]}):
                    raise PermissionError("这个项目不归你管，不能修改。")
                if int(stored[0]) != body.revision:
                    raise ConflictError([project_id], [], "项目已被其他人更新，请关闭后重新打开再改。")
                owner_id, owner_name = stored[3], stored[2]
                if body.owner_id and body.owner_id != owner_id:
                    owner = self._target(access, person, body.owner_id)
                    owner_id, owner_name = owner.id, owner.name
                db.execute(
                    "UPDATE work_management_projects SET name=%s,owner_user_id=%s,owner_name=%s,start_date=%s,end_date=%s,"
                    "ended_at=%s,updated_by=%s,updated_at=%s,revision=revision+1 WHERE id=%s",
                    (name, owner_id, owner_name, start, end,
                     (stored[1] or now) if body.ended else None, user["id"], now, project_id),
                )
            AuthorizationStore(self.url).audit(
                "workmanagement.project_saved", actor_user_id=user["id"], target_type="project",
                target_id=project_id, connection=db,
            )
            return self._state(db, access, person)


def create_work_management_router(store: WorkManagementStore, settings) -> APIRouter:
    router = APIRouter(prefix="/api/workbenches/workmanagement", tags=["workmanagement"])

    def actor(request: Request) -> dict[str, Any]:
        if settings.workbench_modes[SCOPE] == "off":
            raise HTTPException(404, "团队工作未启用")
        user = getattr(request.state, "current_user", None)
        if not user:
            raise HTTPException(401, "请登录")
        return user

    def run(fn, *args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except PermissionError as error:
            raise HTTPException(403, str(error)) from error
        except ConflictError as error:
            raise HTTPException(409, str(error)) from error
        except ValueError as error:
            raise HTTPException(422, str(error)) from error

    @router.get("/state")
    def state(request: Request):
        return run(store.state, actor(request))

    @router.put("/state")
    def save(request: Request, body: SaveBody):
        return run(store.save, actor(request), body)

    @router.get("/access")
    def duties(request: Request):
        return run(store.duties, actor(request))

    @router.put("/access/{user_id}")
    def set_duties(request: Request, user_id: str, body: DutyBody):
        return run(store.set_duties, actor(request), user_id, body)

    @router.get("/notices")
    def notices(request: Request):
        return run(store.notices, actor(request))

    @router.put("/notices")
    def set_notices(request: Request, body: NoticesBody):
        return run(store.set_notices, actor(request), body)

    @router.post("/projects", status_code=201)
    def create_project(request: Request, body: ProjectBody):
        return run(store.save_project, actor(request), body)

    @router.put("/projects/{project_id}")
    def update_project(request: Request, project_id: str, body: ProjectBody):
        return run(store.save_project, actor(request), body, project_id)

    return router
