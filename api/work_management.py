"""工作管理：总经办日常工作任务的服务端存储与访问边界。

原型阶段数据保存在浏览器本地；本模块把它迁到 PostgreSQL：
列表、写入、排序和删除统一在一个事务里完成，每次写入携带读取时的版本号，
不一致时整批拒绝（409），由前端刷新后重试。权限沿用工作台授权范围：
workmanagement 查看（等级 ≥2）可读，编辑（等级 ≥3）可写。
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

SCOPE = "workmanagement"
STAGES = ("待执行", "进行中", "待验收", "已完成")
PRIORITIES = ("重要且紧急", "重要不紧急", "紧急不重要", "不重要不紧急")
DATE = re.compile(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
MAX_TASKS = 500


class ConflictError(Exception):
    """批量写入携带的版本号与当前数据不一致；附带服务端当前任务列表。"""

    def __init__(self, ids: list[str], tasks: list[dict[str, Any]]) -> None:
        super().__init__("任务已被其他人更新，界面已刷新，请重试。")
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
    owner: str = Field(default="", max_length=100)
    subs: list[SubBody] = Field(default_factory=list, max_length=50)
    board_order: int = Field(default=0, ge=0)
    unscheduled_order: int | None = Field(default=None, ge=0)


class SaveBody(BaseModel):
    """整批保存：tasks 是期望的完整任务列表，known 是本端读到的任务及版本号。

    known 里存在但 tasks 里没有的任务会被删除；不在 known 里的服务端任务
    （本端尚未看到的新任务）保持不动。known 版本号与当前数据不一致时整批拒绝。
    """

    tasks: list[TaskBody] = Field(max_length=MAX_TASKS)
    known: list[KnownBody] = Field(default_factory=list, max_length=MAX_TASKS)


class WorkManagementStore:
    def __init__(self, url: str) -> None:
        self.url = url

    def level(self, user: dict[str, Any]) -> int:
        if user["is_system_admin"]:
            return 4
        return int(user["scope_levels"].get(SCOPE, 0))

    def require(self, user: dict[str, Any], minimum: int = 2) -> int:
        level = self.level(user)
        if level < minimum:
            raise PermissionError("需要工作管理" + ("查看" if minimum <= 2 else "编辑") + "权限。")
        return level

    # ---- 读取 ----

    def _rows(self, db) -> list[dict[str, Any]]:
        tasks = db.execute(
            "SELECT t.id,t.title,t.stage,t.start_date,t.due_date,t.priority,t.tags,t.note,"
            "t.owner_user_id,t.owner_name,t.board_order,t.unscheduled_order,t.revision "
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
                "subs": subs.get(str(row[0]), []),
            }
            for row in tasks
        ]

    def state(self, user: dict[str, Any]) -> dict[str, Any]:
        level = self.require(user)
        with transaction(self.url) as db:
            return {"tasks": self._rows(db), "can_edit": level >= 3}

    # ---- 写入 ----

    @staticmethod
    def _validate(body: TaskBody, index: int) -> dict[str, Any]:
        label = f"第 {index + 1} 项"
        title = body.title.strip()
        if not title:
            raise ValueError(f"{label}的工作名称不能为空。")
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
                "due": due, "priority": body.priority, "tags": tags, "note": body.note, "owner": body.owner.strip(),
                "subs": subs, "board_order": body.board_order, "unscheduled_order": body.unscheduled_order}

    def _owner_id(self, db, name: str) -> str | None:
        if not name:
            return None
        row = db.execute(
            "SELECT id FROM identity_users WHERE is_active=1 "
            "AND translate(display_name,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz') = "
            "translate(%s,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz') ORDER BY _order LIMIT 1",
            (name,),
        ).fetchone()
        return str(row[0]) if row else None

    def _write_task(self, db, item: dict[str, Any], user: dict[str, Any], now: str) -> bool:
        """写入单个任务；返回是否为新任务。"""
        existing = db.execute(
            "SELECT revision FROM work_management_tasks WHERE id=%s FOR UPDATE", (item["id"],)
        ).fetchone()
        owner_id = self._owner_id(db, item["owner"])
        created = existing is None
        if created:
            db.execute(
                "INSERT INTO work_management_tasks (id,title,stage,start_date,due_date,priority,tags,note,"
                "owner_user_id,owner_name,board_order,unscheduled_order,created_by,updated_by,revision,created_at,updated_at) "
                "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,1,%s,%s)",
                (item["id"], item["title"], item["stage"], item["start"], item["due"], item["priority"],
                 item["tags"], item["note"], owner_id, item["owner"], item["board_order"],
                 item["unscheduled_order"], user["id"], user["id"], now, now),
            )
        else:
            db.execute(
                "UPDATE work_management_tasks SET title=%s,stage=%s,start_date=%s,due_date=%s,priority=%s,tags=%s,"
                "note=%s,owner_user_id=%s,owner_name=%s,board_order=%s,unscheduled_order=%s,updated_by=%s,"
                "revision=revision+1,updated_at=%s WHERE id=%s",
                (item["title"], item["stage"], item["start"], item["due"], item["priority"], item["tags"],
                 item["note"], owner_id, item["owner"], item["board_order"], item["unscheduled_order"],
                 user["id"], now, item["id"]),
            )
        db.execute("DELETE FROM work_management_subtasks WHERE task_id=%s", (item["id"],))
        db.cursor().executemany(
            "INSERT INTO work_management_subtasks (id,task_id,title,done,due_date) VALUES (%s,%s,%s,%s,%s)",
            [(sub["id"] or str(uuid.uuid4()), item["id"], sub["title"], sub["done"], sub["due"])
             for sub in item["subs"]],
        )
        return created

    def save(self, user: dict[str, Any], body: SaveBody) -> dict[str, Any]:
        self.require(user, 3)
        now = _text(_now())
        incoming = [self._validate(task, index) for index, task in enumerate(body.tasks)]
        ids = [item["id"] for item in incoming]
        if len(set(ids)) != len(ids):
            raise ValueError("任务标识重复，请刷新后重试。")
        # known 的每一条都做版本校验：本端声明读过的任务，只要服务端已经变版就整批拒绝。
        known = {task.id: task.revision for task in body.known}
        with transaction(self.url, write=True) as db:
            checked = [task.id for task in body.known]
            stored = dict(db.execute(
                "SELECT id,revision FROM work_management_tasks WHERE id = ANY(%s)", (checked,)
            ).fetchall() or [])
            conflicts = [task_id for task_id, revision in known.items()
                         if task_id in stored and int(stored[task_id]) != revision]
            if conflicts:
                raise ConflictError(conflicts, self._rows(db))
            deleted = [task_id for task_id in checked if task_id not in set(ids)]
            for task_id in deleted:
                db.execute("DELETE FROM work_management_tasks WHERE id=%s", (task_id,))
            for item in incoming:
                self._write_task(db, item, user, now)
            AuthorizationStore(self.url).audit(
                "workmanagement.saved", actor_user_id=user["id"], target_type="workbench",
                target_id=SCOPE, connection=db,
            )
            return {"tasks": self._rows(db), "can_edit": self.level(user) >= 3}


def create_work_management_router(store: WorkManagementStore, settings) -> APIRouter:
    router = APIRouter(prefix="/api/workbenches/workmanagement", tags=["workmanagement"])

    def actor(request: Request) -> dict[str, Any]:
        if settings.workbench_modes[SCOPE] == "off":
            raise HTTPException(404, "工作管理未启用")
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

    return router
