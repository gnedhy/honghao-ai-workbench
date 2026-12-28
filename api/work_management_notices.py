"""团队工作的企业微信通知：提交验收、撤回验收、验收结果、指派任务、提醒负责人。

任务存好以后再发，发不出去不影响任务；没送达的是谁会告诉正在操作的人。每种通知可以由系统管理员单独关掉。
"""
from __future__ import annotations

from typing import Any
from urllib.parse import quote

from api.wecom import WeComClient, WeComError
from api.work_management_access import CLOSED, Access, Person

KINDS = ("submitted", "withdrawn", "result", "assigned", "reminded")


def enabled_kinds(db) -> dict[str, bool]:
    """没有记录的都算打开。"""
    return {**dict.fromkeys(KINDS, True), **dict(db.execute("SELECT kind,enabled FROM work_management_notices").fetchall())}


def _due(task: dict[str, Any]) -> str:
    return f"\n截止日期：{int(task['due'][5:7])} 月 {int(task['due'][8:10])} 日" if task["due"] else ""


def _brief(text: str, limit: int) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit] + "…"


def _result(task: dict[str, Any]) -> str:
    """提交时写的完成情况和附件个数。"""
    done = task["submission"]
    if done is None:
        return ""
    return (f"\n完成情况：{_brief(done.note, 60)}" if done.note.strip() else "") + (f"\n附件：{len(done.files)} 个" if done.files else "")


def cards(access: Access, actor: Person, before: dict[str, Any] | None, after: dict[str, Any]) -> list[dict[str, Any]]:
    """一件任务的这次改动要发哪些卡片。操作的人自己不用收。"""
    old, new = before and before["stage"], after["stage"]
    found: list[dict[str, Any]] = []

    def add(kind: str, people: list[Person], title: str, text: str, button: str = "看任务") -> None:
        people = [person for person in people if person.id != actor.id]
        if people:
            found.append({"kind": kind, "people": people, "task": after["id"], "title": f"{title}：{after['title']}", "text": text, "button": button})

    owner = [access.people[after["owner_user_id"]]] if after["owner_user_id"] in access.people else []
    mine = after["owner_user_id"] == actor.id
    if after["assigned"]:
        add("assigned", owner, "新任务", f"{actor.name}指派给你{_due(after)}")
    if old == new:
        return found
    if new == "待验收":
        add("submitted", access.reviewers(after), "请验收", f"{actor.name}提交了验收" + ("" if mine else f"\n负责人：{after['owner_name']}") + _due(after) + _result(after), "去验收")
        if not after["assigned"]:
            add("result", owner, "等待验收", f"{actor.name}把你的任务放到了「待验收」。")
    elif old == "待验收" and mine:
        add("withdrawn", access.reviewers(before), "已撤回", f"{actor.name}撤回了验收，暂时不用处理。")
    elif new == "已完成":
        add("result", owner, "验收通过", f"{actor.name}通过了你的任务。")
    elif old in CLOSED:
        add("result", owner, "已退回", f"{actor.name}退回了你的任务，现在是「{new}」。" + (f"\n退回原因：{_brief(after['return_reason'], 100)}" if old == "待验收" and after["return_reason"] else ""))
    return found


def reminder(actor: Person, owner: Person, task: dict[str, Any], note: str) -> dict[str, Any]:
    """点开直接到写节点的地方。"""
    return {"kind": "reminded", "people": [owner], "task": task["id"], "at": "nodes", "title": f"提醒：{task['title']}",
            "text": f"{actor.name}提醒你\n{note}{_due(task)}", "button": "去更新"}


def deliver(client: WeComClient, found: list[dict[str, Any]]) -> dict[str, list[str]]:
    """逐张发送，返回送达和没送达的名字。企业微信出错后，剩下的不再试，免得让人一直等。"""
    sent, failed, broken = [], [], False
    for card in found:
        bound = {person.userid: person.name for person in card["people"] if person.userid}
        failed += [person.name for person in card["people"] if not person.userid]
        if not bound:
            continue
        missed = list(bound)
        if not broken:
            try:
                missed = client.send_card(card["title"], card["text"], f"{client.config.public_url}/?go=team-work&task={quote(card['task'], safe='')}" + (f"&at={card['at']}" if card.get("at") else ""),
                                          button=card["button"], userids=list(bound))
            except WeComError as error:
                broken = error.code is None  # 有错误码的只是这一张没发成，例如收件人都不在可见范围里
            except ValueError:
                broken = True
        lost = {value.lower() for value in missed}  # 企业微信返回的成员编号可能变成小写
        for userid, name in bound.items():
            (failed if userid.lower() in lost else sent).append(name)
    return {"sent": list(dict.fromkeys(sent)), "failed": list(dict.fromkeys(failed))}
