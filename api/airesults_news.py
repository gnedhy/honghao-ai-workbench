"""「有新回复」提醒：问出去、催出去、送审出去的事有了回应，告诉还没看过的人。侧栏、首页卡片、标签页和列表都用这一份。

业务说明见 docs/business/AI成果共享.md。
"""
from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from api import airesults, airesults_check, airesults_review
from api.postgres import transaction

# 最新一次的时间晚于本人看过的时间，也晚于这个功能上线的时间，才算新的。
FRESH = "> GREATEST(p.news_from,COALESCE(e.seen_at,''))"
SEEN = "LEFT JOIN airesults_seen e ON e.user_id=%s AND e.kind=%s AND e.target_id="


# ---- 缺过什么、催过的补齐了没有 ----

def recall(db, submission: dict[str, Any]) -> None:
    """记下这项缺过什么，补上以后待跟进里显示成已补。

    每次保存都从新建或更新提报开始，后面才传附件和提交；所以在下一次更新开始时记上一次保存留下的缺项，同一次保存里先建后传的不算缺过。
    """
    lacked = db.execute("SELECT lacked FROM airesults_submissions WHERE id=%s", (submission["id"],)).fetchone()[0]
    if fresh := [label for label in airesults._lacking(submission) if label not in lacked]:
        db.execute("UPDATE airesults_submissions SET lacked=%s WHERE id=%s", (Jsonb(lacked + fresh), submission["id"]))


def chase(db, submission: dict[str, Any]) -> None:
    """催的时候记下这项缺什么；再催一次就重新记。"""
    recall(db, submission)
    db.execute("INSERT INTO airesults_chased (submission_id,reasons,chased_at) VALUES (%s,%s,%s) ON CONFLICT (submission_id) DO UPDATE SET "
               "reasons=EXCLUDED.reasons,chased_at=EXCLUDED.chased_at,filled='',done_at=NULL",
               (submission["id"], Jsonb(airesults._lacking(submission)), airesults_review._stamp()))


def settle(db, submission: dict[str, Any]) -> dict[str, Any]:
    """提报改动以后重新算：什么都不缺了才算补齐，又改回缺就不算。原样返回提报。"""
    row = db.execute("SELECT reasons,done_at FROM airesults_chased WHERE submission_id=%s", (submission["id"],)).fetchone()
    if row is None:
        return submission
    done = not airesults._lacking(submission)
    if done != bool(row[1]):
        db.execute("UPDATE airesults_chased SET filled=%s,done_at=%s WHERE submission_id=%s",
                   (_filled(submission, row[0]) if done else "", airesults_review._stamp() if done else None, submission["id"]))
    return submission


def _filled(submission: dict[str, Any], reasons: list[str]) -> str:
    proofs = sum(1 for item in submission["attachments"] if item["role"] == "proof")
    said = {"草稿": "已提交", "附件": "补了成果文件", "佐证": f"补了 {proofs} 份佐证材料", "说明": "补全了说明"}
    return "、".join(said[label] for label in airesults.FOLLOWUPS if label in reasons)


# ---- 没看过的 ----

class NewsDesk:
    def __init__(self, store: airesults.AiResultsStore) -> None:
        self.store = store

    def _news(self, db, user: dict[str, Any]) -> dict[str, Any]:
        periods = self.store._periods(db)
        # 和成果评审页同一期：已截止或评审中的里面最早的；补齐的看提报管理默认打开的当前期。
        judging = min((period for period in periods if period["stage"] in ("closed", "reviewing")), key=lambda period: period["id"], default=None)
        current, me = self.store._current(periods), user.get("wecom_userid") or ""
        news: dict[str, Any] = {"period": judging["id"] if judging else None, "total": 0, "replies": [], "finals": [], "filled": [],
                                "filled_period": current["id"] if current else None}
        if judging:
            news["total"] = db.execute("SELECT count(*) FROM airesults_submissions WHERE period_id=%s AND status='submitted'", (judging["id"],)).fetchone()[0]
            rows: dict[str, dict[str, Any]] = {}
            # 只给本期评审人：别人点不开那一项，也就看不掉。
            for key, title, name, answer, note, at in db.execute(
                    "SELECT s.id,s.name,r.name,r.answer,r.note,r.replied_at FROM airesults_check_replies r JOIN airesults_submissions s ON s.id=r.submission_id "
                    "JOIN airesults_periods p ON p.id=s.period_id JOIN airesults_period_reviewers w ON w.period_id=p.id AND w.user_id=%s "
                    f"{SEEN}s.id WHERE p.id=%s AND s.status='submitted' AND r.userid<>%s AND r.replied_at {FRESH} ORDER BY r.replied_at DESC,r._order DESC",
                    (user["id"], user["id"], "reply", judging["id"], me)):
                rows.setdefault(key, {"id": key, "name": title, "count": 0, "who": name, "text": note or airesults_check.ANSWERS.get(answer, ""), "at": at})["count"] += 1
            news["replies"] = list(rows.values())
            if judging["stage"] == "reviewing" and judging["locked_at"] and self.store.level(user) >= 4:
                news["finals"] = [{"userid": userid, "name": name, "at": at} for userid, name, at in db.execute(
                    f"SELECT f.userid,f.name,f.confirmed_at FROM airesults_final_reviews f JOIN airesults_periods p ON p.id=f.period_id {SEEN}p.id "
                    f"WHERE p.id=%s AND f.userid<>%s AND f.confirmed_at {FRESH} ORDER BY f.confirmed_at DESC,f._order DESC", (user["id"], "final", judging["id"], me))]
        if current and current["stage"] != "published":
            news["filled"] = [dict(zip(("id", "name", "department", "owner", "text", "at"), row)) for row in db.execute(
                "SELECT s.id,s.name,s.owner_department,s.owner_name,c.filled,c.done_at FROM airesults_chased c JOIN airesults_submissions s ON s.id=c.submission_id "
                f"JOIN airesults_periods p ON p.id=s.period_id {SEEN}s.id WHERE p.id=%s AND c.done_at {FRESH} ORDER BY c.done_at DESC,c._order DESC",
                (user["id"], "done", current["id"]))]
        return news

    def news(self, user: dict[str, Any]) -> dict[str, Any]:
        self.store.require(user, 3)
        with transaction(self.store.url) as db:
            return self._news(db, user)

    def seen(self, user: dict[str, Any], kind: str, items: dict[str, str]) -> dict[str, Any]:
        """记下本人看到哪一刻为止；页面显示之后才来的仍算新的，别人的提醒不动。"""
        self.store.require(user, 3)
        with transaction(self.store.url, write=True) as db:
            news = self._news(db, user)
            rows = {"reply": news["replies"], "final": [{**row, "id": news["period"]} for row in news["finals"]], "done": news["filled"]}[kind]
            latest: dict[str, str] = {}
            for row in rows:
                latest[row["id"]] = max(row["at"], latest.get(row["id"], ""))
            for target in items.keys() & latest.keys():
                db.execute("INSERT INTO airesults_seen (user_id,kind,target_id,seen_at) VALUES (%s,%s,%s,%s) ON CONFLICT (user_id,kind,target_id) DO UPDATE SET "
                           "seen_at=GREATEST(airesults_seen.seen_at,EXCLUDED.seen_at)", (user["id"], kind, target, min(items[target], latest[target])))
            return self._news(db, user)


class SeenBody(BaseModel):
    kind: Literal["reply", "final", "done"]
    # {看过的是哪一条: 页面上显示的最新时间}
    items: dict[Annotated[str, Field(max_length=40)], Annotated[str, Field(max_length=40)]] = Field(min_length=1, max_length=500)


def add_news_routes(router: APIRouter, store: airesults.AiResultsStore, actor, run) -> None:
    desk = NewsDesk(store)

    @router.get("/news")
    def news(request: Request):
        return run(desk.news, actor(request))

    @router.post("/news/seen")
    def seen(request: Request, body: SeenBody):
        return run(desk.seen, actor(request), body.kind, body.items)
