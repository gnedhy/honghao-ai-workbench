"""终审：审核人从企业微信卡片打开的那一页。只有这次送审发到的人能看，只看这一期；可以写点评，确定以后不能再改。

业务说明见 docs/business/AI成果共享.md。
"""
from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from api import airesults, airesults_review
from api.postgres import transaction


class FinalDesk:
    def __init__(self, store: airesults.AiResultsStore) -> None:
        self.store = store

    def _open(self, db, user: dict[str, Any], period_id: str, *, lock: bool = False) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
        """期次、这次送审的所有人、我那一份。不看工作台级别，只认收件人。"""
        period = self.store._period(db, period_id, lock=lock)
        rows = airesults_review.final_rows(db, period_id)
        mine = next((row for row in rows if user.get("wecom_userid") and row["userid"] == user["wecom_userid"]), None)
        if not mine:
            raise PermissionError("这份结果没有发给您，只有收到送审消息的人能打开")
        if not period["locked_at"]:
            raise airesults.Closed("这份结果正在修改，改好后会重新发给您")
        return period, rows, mine

    @staticmethod
    def _done(rule: str, rows: list[dict[str, Any]], mine: dict[str, Any]) -> dict[str, Any] | None:
        """不用我再处理时，是谁确定的：我自己，或者一人确定即可时的另一位。"""
        if mine["confirmed_at"]:
            return mine
        return min((row for row in rows if row["confirmed_at"]), key=lambda row: row["confirmed_at"], default=None) if rule == "any" else None

    def _page(self, db, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        period, rows, mine = self._open(db, user, period_id)
        rule, sent_at, sent_by = db.execute("SELECT p.final_rule,p.final_sent_at,u.display_name FROM airesults_periods p LEFT JOIN identity_users u ON u.id=p.locked_by WHERE p.id=%s", (period_id,)).fetchone()
        rewards = db.execute("SELECT rewards FROM airesults_review_rules WHERE rewards IS NOT NULL ORDER BY _order DESC LIMIT 1").fetchone()
        reviews = airesults_review._reviews(db, "s.period_id=%s AND s.status='submitted'", (period_id,))
        listed = {row["id"]: row for row in self.store._submissions(db, "s.period_id=%s AND s.status='submitted'", (period_id,))}
        done = self._done(rule, rows, mine)
        return {"month": period["label"].removesuffix("期"), "total": len(reviews), "sent_by": sent_by or "", "sent_at": sent_at, "published": period["stage"] == "published",
                "items": [_item(listed[review["submission_id"]], review) for review in reviews if review["outcome"] in airesults_review.AWARDS],
                "rewards": rewards[0] if rewards else None, "draft": {"overall": mine["overall"], "comments": mine["comments"]},
                "waiting": [row["name"] for row in rows if not row["confirmed_at"]] if period["final_waiting"] else [],
                "done": {"name": done["name"], "at": done["confirmed_at"], "mine": done is mine, "overall": done["overall"], "comments": done["comments"]} if done else None}

    def page(self, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        with transaction(self.store.url) as db:
            return self._page(db, user, period_id)

    def save(self, user: dict[str, Any], period_id: str, sent_at: str, overall: str, comments: dict[str, str], *, confirm: bool) -> dict[str, Any]:
        """存点评草稿；confirm 时一起交回，之后不能再改。sent_at 是页面上那次送审，对不上说明结果已经换了一版。"""
        with transaction(self.store.url, write=True) as db:
            period, rows, mine = self._open(db, user, period_id, lock=True)
            rule, current = db.execute("SELECT final_rule,final_sent_at FROM airesults_periods WHERE id=%s", (period_id,)).fetchone()
            if sent_at != current:
                raise airesults.Closed("结果已经更新，请刷新后再看")
            if done := self._done(rule, rows, mine):
                raise airesults.Closed("你已经确定过了，不能再改" if done is mine else f"{done['name']}已确定，不用再处理")
            if period["stage"] != "reviewing":
                raise airesults.Closed("结果已发布，不用再处理")
            won = {key for key, in db.execute("SELECT v.submission_id FROM airesults_reviews v JOIN airesults_submissions s ON s.id=v.submission_id "
                                              "WHERE s.period_id=%s AND s.status='submitted' AND v.outcome IN ('1','2','3')", (period_id,))}
            said = {key: text.strip() for key, text in comments.items() if text.strip()}
            if said.keys() - won:
                raise ValueError("点评的成果不在这份名单里")
            db.execute("UPDATE airesults_final_reviews SET overall=%s,comments=%s,confirmed_at=%s WHERE period_id=%s AND userid=%s",
                       (overall.strip(), Jsonb(said), airesults_review._stamp() if confirm else None, period_id, mine["userid"]))
            if confirm:
                self.store._audit(db, "airesults.period.final_confirmed", user, "period", period_id)
            return self._page(db, user, period_id)


def _item(submission: dict[str, Any], review: dict[str, Any]) -> dict[str, Any]:
    final, story, ai = airesults_review.draft_of(review), review["story"] or {}, review["ai"] or {}
    cover = (story.get("playbook") or {}).get("cover") or {}
    axes: dict[str, int] = {}
    for item in review["items"]:
        axes[item["axis"]] = axes.get(item["axis"], 0) + final["scores"][item["key"]]
    return {"id": submission["id"], "name": submission["name"], "people": airesults_review.split_names(submission["owner_name"]),
            "department": submission["owner_department"], "kind": story.get("main_kind") or next(iter(submission["kinds"] or []), ""), "tier": int(review["outcome"]), "score": final["total"], "axes": axes,
            "before": story.get("before_text", ""), "after": story.get("after_text", ""),
            "gain": " ".join(filter(None, (cover.get("fig"), cover.get("unit")))), "gain_note": cover.get("note", ""), "why": final["reason"],
            "check": ai.get("verify", "") if final["verify"] == "todo" else "",
            "exception": f"{review['exception_reason']}：{review['exception_note']}" if review["exception_reason"] else ""}


class FinalBody(BaseModel):
    sent_at: str = Field(max_length=40)
    overall: str = Field(default="", max_length=1000)
    comments: dict[UUID, Annotated[str, Field(max_length=1000)]] = Field(default={}, max_length=200)


def add_final_routes(router: APIRouter, store: airesults.AiResultsStore, actor, run) -> None:
    desk = FinalDesk(store)

    @router.get("/finals/{period_id}")
    def final_page(request: Request, period_id: str):
        return run(desk.page, actor(request), period_id)

    def save(request: Request, period_id: str, body: FinalBody, confirm: bool):
        return run(desk.save, actor(request), period_id, body.sent_at, body.overall, {str(key): text for key, text in body.comments.items()}, confirm=confirm)

    @router.put("/finals/{period_id}/draft")
    def save_final_draft(request: Request, period_id: str, body: FinalBody):
        return save(request, period_id, body, False)

    @router.post("/finals/{period_id}/confirm")
    def confirm_final(request: Request, period_id: str, body: FinalBody, background: BackgroundTasks):
        # 够人确定了就告诉管理员；没发成的由后台定时再试。
        background.add_task(store.send_due_notifications)
        return save(request, period_id, body, True)
