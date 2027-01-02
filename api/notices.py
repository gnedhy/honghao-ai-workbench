"""铃铛里的通知：团队工作、AI工作、会话和 AI成果共享里，和这个人有关的新消息和等他处理的事。

只有这一份：主页长条、别的页面的铃铛和侧栏的小黄点都从这里取。每一条由各模块现有的数据现算，权限也按各模块自己的来；
这里只记谁看过哪几条。todo 是等本人处理的，看过也一直在，处理完自己消失；其他的只是告诉一声，保留 KEEP_DAYS 天。
"""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from api import airesults, airesults_news, business_sources, work_management
from api.database import CONVERSATION_MODE_SQL, TASK_LATEST_COLUMNS, TASK_LATEST_JOIN, TASK_TITLE_SQL, _rows
from api.postgres import transaction
from api.work_management_access import CLOSED, Access

KEEP_DAYS, LIMIT = 14, 100
BAD = ("failed", "blocked")


def _notice(kind: str, name: str, at: str, text: str, action: str, *, todo: bool = False, **target: Any) -> dict[str, Any]:
    return {"id": f"{kind}:{name}:{at}", "kind": kind, "at": at, "text": text, "action": action, "todo": todo, "target": target}


def _team(db, store: work_management.WorkManagementStore, user: dict[str, Any], since: str) -> list[dict[str, Any]]:
    access = Access(db)
    me = access.people.get(user["id"])
    if me is None:
        return []
    today = (datetime.now(UTC) + timedelta(hours=8)).date().isoformat()
    found, rows = [], [task for task in store._rows(db) if task["owner_user_id"] == me.id or task["stage"] == "待验收"]
    ids = [task["id"] for task in rows]
    reviews: dict[tuple[str, str], tuple[str | None, str, str]] = {}
    for task_id, kind, by, name, at in db.execute("SELECT task_id,kind,by_user_id,by_name,created_at FROM work_management_reviews WHERE task_id=ANY(%s) ORDER BY _order", (ids,)):
        reviews[(task_id, kind)] = (by, name, at)
    told = {}  # 指派和提醒：只看最近一次，而且是给现在这位负责人的
    for table in ("assignments", "reminders"):
        told[table] = {row[0]: row[1:] for row in db.execute(
            f"SELECT DISTINCT ON (task_id) task_id,to_user_id,by_user_id,by_name,created_at FROM work_management_{table} WHERE task_id=ANY(%s) ORDER BY task_id,_order DESC", (ids,))}
    for task in rows:
        key, title = task["id"], f"「{task['title']}」"
        sent, back = reviews.get((key, "submitted")), reviews.get((key, "returned"))
        if task["stage"] == "待验收" and me in access.reviewers(task):
            found.append(_notice("team", f"check:{key}", sent[2] if sent else "", f"{task['owner_name']}交了{title}，等你验收", "验收", todo=True, task=key))
            if task["due"] == today:
                found[-1]["due"] = True
        if task["owner_user_id"] != me.id:
            continue
        if task["stage"] == "已完成" and task["completed_at"] and sent and me not in access.reviewers(task):
            found.append(_notice("team", f"passed:{key}", task["completed_at"], f"{title}验收通过了", "去看看", task=key))
        if task["stage"] in CLOSED:
            continue
        if back and back[0] != me.id and (not sent or sent[2] < back[2]):
            found.append(_notice("team", f"back:{key}", back[2], f"{back[1]}退回了{title}", "去看看", task=key))
        for table, text in (("assignments", "{}安排给你{}"), ("reminders", "{}提醒你更新{}")):
            to, by, name, at = told[table].get(key, (None, None, "", ""))
            if to == me.id and by != me.id:
                found.append(_notice("team", f"{table}:{key}", at, text.format(name, title), "去看看", task=key, nodes=table == "reminders"))
    return [row for row in found if row["todo"] or row["at"] >= since]


def _tasks(db, actor: str, since: str) -> list[dict[str, Any]]:
    rows = _rows(db, f"SELECT t.id,t.status,t.conversation_id,{TASK_LATEST_COLUMNS},{TASK_TITLE_SQL} AS title,left(t.objective,28) AS objective,"
                     "(SELECT COALESCE(r.ended_at,r.started_at) FROM task_runs r WHERE r.id=recent.id) AS run_at,"
                     "(SELECT w.conversation_id FROM chat_work w WHERE w.work_conversation_id=t.conversation_id) AS origin "
                     f"FROM tasks t {TASK_LATEST_JOIN} JOIN conversations c ON c.id=t.conversation_id "
                     "WHERE t.owner_id=%s AND NOT c.archived AND (t.status IN ('waiting','review') OR t.status=ANY(%s) AND EXISTS (SELECT 1 FROM task_runs r WHERE r.id=recent.id AND r.ended_at>=%s))", (actor, list(BAD), since))
    seen, found = business_sources.visible_conversations(db, actor, [row["conversation_id"] for row in rows]), []
    for row in rows:
        if row["conversation_id"] not in seen or row["status"] == "waiting" and not row["needs_input"]:
            continue
        title = f"「{row['title'] or row['objective']}」"
        text, action = {"waiting": (f"AI 做{title}时有事问你", "回答"), "failed": (f"{title}没做成", "去看看"), "blocked": (f"{title}没做成", "去看看")}.get(
            row["status"], (f"{title}的计划写好了，等你确认", "看计划") if row["plan_ready"] else (f"AI 做好了{title}，等你验收", "验收"))
        found.append(_notice("task", f"{row['status']}:{row['id']}", row["run_at"] or "", text, action, todo=row["status"] not in BAD,
                             task=row["id"], conversation=row["origin"] or row["conversation_id"]))
    return found


def _chats(db, actor: str, since: str) -> list[dict[str, Any]]:
    """每段聊天最近一条回复。点开过就不再列出来，聊天本来就在侧栏里。"""
    rows = _rows(db, f"""SELECT c.id,c.title,last.run_id,last.ended_at FROM conversations c JOIN LATERAL (
            SELECT r.id AS run_id,r.ended_at,r.status FROM task_runs r WHERE r.conversation_id=c.id ORDER BY r._order DESC LIMIT 1) last ON true
        WHERE c.owner_id=%s AND NOT c.archived AND last.status='completed' AND last.ended_at>=%s AND {CONVERSATION_MODE_SQL}='chat'""", (actor, since))
    seen = business_sources.visible_conversations(db, actor, [row["id"] for row in rows])
    return [_notice("chat", row["id"], row["ended_at"], f"「{row['title']}」回复好了", "看回复", conversation=row["id"]) for row in rows if row["id"] in seen]


def _award(db, store: airesults.AiResultsStore, user: dict[str, Any], since: str) -> list[dict[str, Any]]:
    if airesults.SCOPE in user["disabled_workbenches"] or store.level(user) < 3:
        return []
    news, found = airesults_news.NewsDesk(store)._news(db, user), []
    for row in news["replies"]:
        found.append(_notice("award", f"reply:{row['id']}", row["at"], f"{row['who']}回复了「{row['name']}」" if row["count"] == 1 else f"「{row['name']}」有 {row['count']} 人回复", "看回复", page="review"))
    for row in news["finals"]:
        found.append(_notice("award", f"final:{row['userid']}", row["at"], f"{row['name']}确定了终审", "去看看", page="review"))
    for row in news["filled"]:
        found.append(_notice("award", f"filled:{row['id']}", row["at"], f"「{row['name']}」补齐了：{row['text']}" if row["text"] else f"「{row['name']}」补齐了", "去看看", page="manage"))
    # 还没评的合成一条，几十项不占满列表。锁定以后评审人就不用再动了。
    for period, left, at in db.execute(
            "SELECT p.id,count(*),max(v.started_at) FROM airesults_periods p JOIN airesults_period_reviewers w ON w.period_id=p.id AND w.user_id=%s "
            "JOIN airesults_submissions s ON s.period_id=p.id AND s.status='submitted' JOIN airesults_reviews v ON v.submission_id=s.id AND v.ai_status='done' "
            "LEFT JOIN airesults_review_records r ON r.submission_id=s.id AND r.reviewer_id=w.user_id "
            "WHERE p.locked_at IS NULL AND r.reviewed_at IS NULL AND p.id=ANY(%s) GROUP BY p.id",
            (user["id"], [period["id"] for period in store._periods(db) if period["stage"] == "reviewing"])):
        found.append(_notice("award", f"review:{period}", at.astimezone(UTC).isoformat() if at else "", f"{int(period[5:])} 月成果还有 {left} 项等你评审", "评审", todo=True, page="review"))
    return [row for row in found if row["todo"] or row["at"] >= since]


class SeenBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(min_length=1, max_length=LIMIT * 5)
    seen: bool = True  # False 是撤销刚才的「全部看过」


def _updates(db, user: dict[str, Any], since: str) -> list[dict[str, Any]]:
    """管理员发的更新通知，点开是那一版的更新日志。"""
    return [_notice("update", key, at, title, "看更新", day=day) for key, day, title, at in db.execute(
        "SELECT id,day,title,sent_at FROM update_notices WHERE sent_at>=%s AND people && %s", (since, [f"user:{user['id']}", user.get("wecom_userid") or ""]))]


def create_notices_router(settings, database, team, award, allowed) -> APIRouter:
    router = APIRouter(prefix="/api/notices", tags=["notices"])

    def actor(request: Request) -> dict[str, Any]:
        user = getattr(request.state, "current_user", None)
        if not user:
            raise HTTPException(401, "请登录")
        return user

    def listed(db, user: dict[str, Any], start: str) -> list[dict[str, Any]]:
        me, since = user["id"], (datetime.now(UTC) - timedelta(days=KEEP_DAYS)).isoformat()
        seen = {row[0] for row in db.execute("SELECT notice_id FROM notice_seen WHERE user_id=%s", (me,))}
        found = _updates(db, user, since)
        if settings.workbench_modes[work_management.SCOPE] != "off":
            found += _team(db, team, user, since)
        if settings.workbench_modes[airesults.SCOPE] != "off":
            found += _award(db, award, user, since)
        if allowed("tasks", user):
            found += _tasks(db, me, since)
        if allowed("chat", user):
            found += _chats(db, me, since)
        rows = [{**row, "seen": row["at"] <= start or row["id"] in seen} for row in found]
        rows = [row for row in rows if row["kind"] != "chat" or not row["seen"]]
        # 等处理的一件都不能被挤掉
        rows.sort(key=lambda row: row["at"], reverse=True)
        kept = [row for row in rows if row["todo"]]
        return sorted(kept + [row for row in rows if not row["todo"]][:LIMIT], key=lambda row: row["at"], reverse=True)

    def started(db, me: str) -> str:
        row = db.execute("SELECT seen_at FROM notice_seen WHERE user_id=%s AND notice_id=''", (me,)).fetchone()
        return row[0] if row else ""

    @router.get("")
    def notices(request: Request):
        user = actor(request)
        with transaction(database) as db:
            start = started(db, user["id"])
            if start:
                return listed(db, user, start)
        with transaction(database, write=True) as db:  # 第一次打开：以前的都算看过，不一下子冒出一大堆
            db.execute("INSERT INTO notice_seen (user_id,notice_id,seen_at) VALUES (%s,'',%s) ON CONFLICT DO NOTHING", (user["id"], datetime.now(UTC).isoformat()))
            return listed(db, user, started(db, user["id"]))

    @router.post("/seen")
    def seen(request: Request, body: SeenBody):
        user, now = actor(request), datetime.now(UTC)
        with transaction(database, write=True) as db:
            if body.seen:
                db.cursor().executemany("INSERT INTO notice_seen (user_id,notice_id,seen_at) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                                        [(user["id"], key, now.isoformat()) for key in dict.fromkeys(body.ids)])
                # 等处理的事可能放很久，留够时间再清，免得又变成没看过
                db.execute("DELETE FROM notice_seen WHERE user_id=%s AND notice_id<>'' AND seen_at<%s", (user["id"], (now - timedelta(days=180)).isoformat()))
            else:
                db.execute("DELETE FROM notice_seen WHERE user_id=%s AND notice_id=ANY(%s)", (user["id"], body.ids))
            return listed(db, user, started(db, user["id"]) or now.isoformat())

    return router
