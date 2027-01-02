"""「让小林周五前把包装尺寸问清楚」这样的话，变成一张张能确认的安排。

AI 只把话拆开：做什么、谁做、哪天前。人和项目在这里按本人的权限对上，对不上或有重名就空着让人选。这里不建任务，确认以后走平常的保存。
"""
from __future__ import annotations

from datetime import date
from typing import Any

from api.airesults_review import _object
from api.work_management_access import Access, Person

MAX_ITEMS = 12
AI_OWNER = "ai"
_TEXT = {"type": "string"}
ITEM_SCHEMA = _object(title=_TEXT, owner=_TEXT, due=_TEXT, note=_TEXT, project=_TEXT, priority={"type": "string", "enum": ["", "重要且紧急", "重要不紧急", "紧急不重要", "不重要不紧急"]}, repeat={"type": "string", "enum": ["", "weekly"]})
SELF = ("", "我", "自己", "本人", "我自己")
TITLES = ("经理", "主管", "总监", "组长", "老师", "哥", "姐", "总", "工")


def _calls(name: str) -> set[str]:
    """一个人平常会被怎么叫：全名、去掉姓、小林、老林、林工、林经理。"""
    name = name.strip()
    found = {name}
    if 2 <= len(name) <= 4:
        found |= {name[:1] + title for title in TITLES} | {"小" + name[:1], "老" + name[:1], "阿" + name[-1:], "小" + name[-1:]}
        if len(name) > 2:
            found.add(name[1:])
    return found


def who(said: str, people: list[Person], me: Person) -> list[Person]:
    """这个称呼可能是谁；写了全名的优先，几位都像就都返回，让人在卡片上选。"""
    said = said.strip()
    if said in SELF or said == me.name:
        return [me]
    exact = [person for person in people if person.name == said]
    return exact or [person for person in people if said in _calls(person.name)]


def _day(value: Any) -> str | None:
    try:
        return date.fromisoformat(str(value).strip()).isoformat()
    except ValueError:
        return None


def _plain(text: str) -> str:
    return "".join(text.split()).casefold()


def which(said: str, text: str, projects: list[dict[str, Any]]) -> str | None:
    """归到哪个项目：AI 填了就按填的对；没填就看话里有没有提到项目名，空格和大小写不算。分不清是哪个就空着。"""
    want, whole = _plain(said), _plain(text)
    names = [(_plain(project["name"]), project["id"]) for project in projects]
    if want:
        like = [one for one in names if one[0] == want] or [one for one in names if want in one[0] or one[0] in want]
        if len(like) == 1:
            return like[0][1]
    told = sorted((one for one in names if len(one[0]) > 2 and one[0] in whole), key=lambda one: -len(one[0]))
    return told[0][1] if told and all(one[0] in told[0][0] for one in told) and [one[0] for one in told].count(told[0][0]) == 1 else None


def open_projects(access: Access, me: Person, store, db) -> list[dict[str, Any]]:
    """这个人看得到、还没结束的团队项目。"""
    return [project for project in store._seen_projects(access, me, store._projects(db), store._visible(access, me, store._rows(db))) if not project["ended"]]


def items(db, user: dict[str, Any], store, found: Any, ai: bool, sentence: str = "") -> list[dict[str, Any]]:
    """AI 拆好的几件，对上人和项目。没有团队工作权限的返回空。"""
    access = Access(db)
    me = access.people.get(user["id"])
    if me is None or not isinstance(found, list):
        return []
    people = [person for person in access.people.values() if access.may_receive(me, person)]
    projects = open_projects(access, me, store, db)
    result = []
    for item in found[:MAX_ITEMS]:
        if not isinstance(item, dict) or not isinstance(item.get("title"), str) or not item["title"].strip():
            continue
        text = {key: item[key].strip() if isinstance(item.get(key), str) else "" for key in ("owner", "note", "project", "priority")}
        to_ai = text["owner"].upper() == "AI"
        open_to = text["owner"] in ("?", "？")  # 要别人做，但没说是谁
        if open_to:
            text["owner"] = ""
        likely = ([me] if len(people) == 1 else []) if open_to else [] if to_ai else who(text["owner"], people, me)
        title = item["title"].strip()
        missed = "" if to_ai or open_to or likely else "no" if who(text["owner"], [*access.people.values()], me) else "none"
        if missed and len(people) == 1:
            # 只能给自己记任务的人，没有别人可选：先记在自己名下，标题留着要找谁
            likely = [me]
            if text["owner"] not in title:
                title = f"请{text['owner']}{title}"
        result.append({
            "title": title[:200], "note": text["note"][:2000], "due": _day(item.get("due")), "said": text["owner"][:40],
            "owner_id": AI_OWNER if to_ai and ai else likely[0].id if len(likely) == 1 else None, "likely": [person.id for person in likely] if len(likely) > 1 else [], "missed": missed,
            # 一句话只说了一件事，整句都算；说了几件就各看各的
            "project_id": which(text["project"], f"{title}\n{text['note']}\n{sentence if len(found) == 1 else ''}", projects), "priority": text["priority"],
            # 没写哪天就排不出下一次
            "repeat": "weekly" if item.get("repeat") == "weekly" and _day(item.get("due")) else "",
        })
    return result
