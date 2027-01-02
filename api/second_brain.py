"""第二大脑：四层知识的存放、权限、查找和改动。AI 怎么整理在 second_brain_tidy.py。

每次取用都按当时的通讯录和权限现算，不存旧结果。没权限的和不存在的回同样的话，不透露有这么一条。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from math import log
from pathlib import Path
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

from api.airesults import FUNCTION_CENTER, FUNCTION_DEPARTMENTS
from api.postgres import transaction
from api.second_brain_meaning import nearness
from api.work_management_access import Access

SCOPE = "knowledge"
STAFF, MIDDLE, EXECUTIVE = 2, 3, 4
LAYERS = ("personal", "department", "center", "company")
KINDS = ("规定口径", "做事方法", "项目情况", "常见问答", "资料要点", "偏好习惯")
COMPANY = "company"
NEAR, ALONE, BY_MEANING, LEAST = .45, .5, .75, .5  # 按意思查找：低于多近算无关（一个字词都对不上的要更近）、占多少分量、不到最好那条的几成就不要
LOCAL = ZoneInfo("Asia/Shanghai")
DEFAULTS = {"personal": (1, 22), "department": (3, 22), "center": (5, 22), "company": (7, 22)}  # 隔几天、几点
OWN_LINE = "总经办"  # 不进任何中心，从部门直接到企业
EXCLUDED = "宏昊生物"  # 暂不纳入第二大脑
FIELDS = ("title", "body", "kind", "topic", "status", "shareable", "managers_only", "one_customer", "remark", "valid_until")
PINS = 3  # 一处最多几条重点知识
CURRENT = f"SELECT i.id,i.layer,i.owner_id,i.place,i.version,i.pinned_at,{','.join('v.' + name for name in FIELDS)},v.editor_name,v.created_at FROM second_brain_items i JOIN second_brain_versions v ON v.item_id=i.id AND v.version=i.version"
COLUMNS = ("id", "layer", "owner_id", "place", "version", "pinned_at", *FIELDS, "editor_name", "updated_at")
# 依据的下一层口径刚改过或停用，上层这条先不给人用，等马上重算
STALE = """(v.status<>'official' AND EXISTS (SELECT 1 FROM second_brain_origins o JOIN second_brain_items li ON li.id=o.lower_id
    JOIN second_brain_versions lv ON lv.item_id=li.id AND lv.version=li.version
    WHERE o.upper_id=i.id AND li.layer<>'personal' AND li.version>o.lower_version AND lv.status IN ('official','stopped')))"""


class NotFound(LookupError):
    def __init__(self) -> None:
        super().__init__("没有找到这条知识。")


class Denied(PermissionError):
    pass


class Changed(RuntimeError):
    def __init__(self) -> None:
        super().__init__("这条刚被改过，请刷新后再改。")


@dataclass
class Reader:
    """一个人此刻在第二大脑里的位置。"""
    id: str
    name: str
    level: int
    department: str | None = None
    center: str | None = None
    departments: set[str] = field(default_factory=set)  # 负责的部门
    centers: set[str] = field(default_factory=set)  # 负责的中心
    also: set[str] = field(default_factory=set)  # 兼任的部门：能用，自己的内容只提炼到主部门
    also_centers: set[str] = field(default_factory=set)

    @property
    def top(self) -> bool:
        return self.level == EXECUTIVE

    def manages(self, item: dict[str, Any]) -> bool:
        """能不能改、停用、定正式口径。「我的」只有本人，企业层只有高层。"""
        if item["layer"] == "personal":
            return item["owner_id"] == self.id
        if self.top:
            return True
        return self.level == MIDDLE and not item.get("managers_only") and item["place"] in {"department": self.departments, "center": self.centers}.get(item["layer"], ())


class Places:
    """通讯录里的部门分到部门和中心两层；小组算到所在部门。"""

    def __init__(self, access: Access) -> None:
        self.access = access
        roots = [key for key, (_, parent) in access.departments.items() if parent not in access.departments]
        self.company = roots[0] if len(roots) == 1 and len(access.departments) > 1 else None
        self.parents = {parent for _, parent in access.departments.values()}
        self.leaves: dict[str, tuple[str | None, str | None]] = {key: self._split(key) for key in access.departments}

    def _split(self, key: str) -> tuple[str | None, str | None]:
        chain = [node for node in reversed(self.access.chain(key)) if node != self.company]
        if not chain or self.access.name(chain[0]) in (EXCLUDED, "其他"):
            return None, None
        top = chain[0]
        if self.company and self.access.name(top) in FUNCTION_DEPARTMENTS:
            return top, None if self.access.name(top) == OWN_LINE else FUNCTION_CENTER
        if top not in self.parents:
            return top, None  # 自成一个中心的部门，直接到企业层
        return (chain[1] if len(chain) > 1 else None), top

    def of(self, department: str | None) -> tuple[str | None, str | None]:
        return self.leaves.get(department or "", (None, None))

    def departments(self) -> dict[str, str | None]:
        """全部部门，和各自的中心。"""
        return {department: center for department, center in self.leaves.values() if department}

    def excluded(self, department: str | None) -> bool:
        return any(self.access.name(node) == EXCLUDED for node in self.access.chain(department))

    def name(self, layer: str, place: str | None) -> str:
        return "企业" if layer == "company" else place if place == FUNCTION_CENTER else self.access.name(place)


def reader(db, user_id: str) -> Reader:
    # 系统管理员不用单独开通，按高层算，和设置里写的一致；别人的「我的」仍然看不到。
    row = db.execute("""SELECT u.display_name,CASE WHEN u.access_level=5 THEN %s ELSE s.access_level END FROM identity_users u LEFT JOIN identity_user_scopes s ON s.user_id=u.id AND s.scope_id=%s
        WHERE u.id=%s AND u.is_active=1 AND NOT u.is_ai""", (EXECUTIVE, SCOPE, user_id)).fetchone()
    access = Access(db)
    home = access.homes.get(user_id)
    places = Places(access)
    if not row or (row[1] or 0) < STAFF or places.excluded(home):
        raise Denied("没有开通第二大脑。")
    department, center = places.of(home)
    found = Reader(user_id, row[0], row[1], department, center)
    for extra, in db.execute("SELECT department_id FROM organization_memberships WHERE user_id=%s AND is_primary=0", (user_id,)).fetchall():
        department, center = places.of(extra)
        found.also |= {department} - {None}
        found.also_centers |= {center} - {None}
    if found.level == MIDDLE:
        roots = access.chosen.get(user_id) or access.leads.get(user_id, set())
        found.departments = {key for key in places.departments() if access.covers(roots, key)}
        found.centers = {key for key in places.departments().values() if key and key != FUNCTION_CENTER and access.covers(roots, key)}
    return found


def visible(who: Reader) -> tuple[str, list[Any]]:
    """能看到哪些。先按这个筛，再比对内容。"""
    if who.top:
        return "(i.owner_id=%s OR i.layer<>'personal')", [who.id]
    return ("(i.owner_id=%s OR NOT v.managers_only AND (i.layer='department' AND i.place=ANY(%s) OR i.layer='center' AND i.place=ANY(%s) OR i.layer='company'))",
            [who.id, sorted({who.department or ""} | who.departments | who.also), sorted({who.center or ""} | who.centers | who.also_centers)])


def _items(rows) -> list[dict[str, Any]]:
    return [dict(zip(COLUMNS, row)) for row in rows]


def load(db, who: Reader, *, layer: str | None = None, stopped: bool = False) -> list[dict[str, Any]]:
    """这个人现在用得到的全部知识；停用的、过了有效期的、等着重算的都不算。"""
    condition, values = visible(who)
    if not stopped:
        condition += f" AND v.status<>'stopped' AND (v.valid_until IS NULL OR v.valid_until>=%s) AND NOT {STALE}"
        values.append(datetime.now(LOCAL).date())
    if layer:
        condition += " AND i.layer=%s"
        values.append(layer)
    return _items(db.execute(f"{CURRENT} WHERE {condition} ORDER BY v._order DESC", values).fetchall())


def one(db, who: Reader, item_id: str) -> dict[str, Any]:
    condition, values = visible(who)
    found = _items(db.execute(f"{CURRENT} WHERE i.id=%s AND {condition}", [item_id, *values]).fetchall())
    # 停用的只给能管的人留底查看
    if not found or found[0]["status"] == "stopped" and not who.manages(found[0]):
        raise NotFound
    return found[0]


# ---- 查找 ----

def grams(text: str) -> set[str]:
    """中文拆成相邻两个字，英文、数字和型号按整个词。"""
    text = text.lower()
    found = set(re.findall(r"[a-z0-9][a-z0-9.\-]*", text))
    for run in re.findall(r"[\u4e00-\u9fff]+", text):
        found |= {run[index:index + 2] for index in range(len(run) - 1)} or {run}
    return found


def rank(items: list[dict[str, Any]], question: str, limit: int = 8, near: dict[str, float] | None = None) -> list[dict[str, Any]]:
    """按字词比对，少见的词分量重；near 是每条和问题意思有多近，有就合着算。差不多相关时正式口径在前，再看哪一层离本人更近。"""
    wanted = grams(question)
    texts = [(grams(item["title"] + " " + item["topic"]), grams(item["body"])) for item in items]
    weight = {word: log(1 + len(items) / (1 + sum(word in title or word in body for title, body in texts))) for word in wanted}
    exact = {word for word in wanted if re.search(r"[a-z]", word) and re.search(r"[0-9]", word)}  # 型号写得一样的，意思不近也留
    scores = [sum(weight[word] * (2 if word in title else 1) for word in wanted if word in title or word in body) for title, body in texts]
    top = max(scores, default=0) or 1
    scored = []
    for item, (title, body), score in zip(items, texts, scores):
        close = near.get(item["id"]) if near else None
        if close is None:
            score = score / top
        else:
            if exact & (title | body):
                close = max(close, .6)
            if close < (NEAR if score else ALONE):
                continue
            score = (1 - BY_MEANING) * score / top + BY_MEANING * min(max((close - .3) / .5, 0), 1)
        if score:
            scored.append((score, item))
    if not scored:
        return []
    best = max(score for score, _ in scored)
    scored.sort(key=lambda pair: (-round(pair[0] / best * 5), pair[1]["status"] != "official", LAYERS.index(pair[1]["layer"]), -pair[0]))
    return [item for score, item in scored if score >= best * (LEAST if near else .25)][:limit]


def connections(db, ids: list[str]) -> list[tuple[str, str, str]]:
    """这些知识之间的连线。ids 要先按权限筛过，两头都在里面才给。"""
    return db.execute("SELECT one_id,other_id,reason FROM second_brain_links WHERE one_id=ANY(%s) AND other_id=ANY(%s) ORDER BY _order", (ids, ids)).fetchall()


def beside_found(db, items: list[dict[str, Any]], found: list[dict[str, Any]], limit: int = 5) -> list[tuple[dict[str, Any], dict[str, Any], str]]:
    """和查到的那几条连着、自己没查到的：(连着的, 从哪条连过来, 原因)。排在前面的先给。"""
    known, seen = {item["id"]: item for item in items}, {item["id"] for item in found}
    lines, more = connections(db, list(known)) if found else [], []
    for item in found:
        for one, other, reason in lines:
            end = other if one == item["id"] else one if other == item["id"] else None
            if end and end not in seen:
                seen.add(end)
                more.append((known[end], item, reason))
    return more[:limit]


# ---- 写入 ----

def write(db, item: dict[str, Any], *, editor: Reader | None = None, run: str | None = None, reason: str = "") -> dict[str, Any]:
    """新增，或在当前这一版上再加一版。item 有 id 就是改。"""
    values = {"topic": "", "status": "ai", "shareable": False, "managers_only": False, "one_customer": False, "remark": "", "valid_until": None, **item}
    if item.get("id"):
        version = db.execute("UPDATE second_brain_items SET version=version+1,pinned_at=CASE WHEN %s THEN pinned_at END WHERE id=%s RETURNING version",
                             (values["status"] == "official" and not values["managers_only"], item["id"])).fetchone()[0]
        if db.execute("SELECT title,body FROM second_brain_versions WHERE item_id=%s AND version=%s", (item["id"], version - 1)).fetchone() != (values["title"], values["body"]):
            db.execute("DELETE FROM second_brain_links WHERE %s IN (one_id,other_id)", (item["id"],))  # 内容变了，原来的原因不一定还对
            db.execute("UPDATE second_brain_items SET linked=false WHERE id=%s", (item["id"],))
    else:
        values["id"], version = str(uuid4()), 1
        db.execute("INSERT INTO second_brain_items(id,layer,owner_id,place) VALUES(%s,%s,%s,%s)", (values["id"], item["layer"], item.get("owner_id"), item.get("place")))
    db.execute(f"INSERT INTO second_brain_versions(item_id,version,{','.join(FIELDS)},run_id,editor_id,editor_name,reason) VALUES({','.join(['%s'] * (len(FIELDS) + 6))})",
               (values["id"], version, *(values[name] for name in FIELDS), run, editor.id if editor else None, editor.name if editor else "AI 整理", reason))
    return {**values, "version": version}


def _pin(db, item: dict[str, Any], on: bool) -> dict[str, str] | None:
    """设成或取消重点知识；满了就把最早设的那条换下来，返回换下的那条。"""
    if not on:
        db.execute("UPDATE second_brain_items SET pinned_at=NULL WHERE id=%s", (item["id"],))
        return None
    if item["status"] != "official":
        raise ValueError("只有正式口径能设成重点知识。")
    if item["managers_only"]:
        raise ValueError("仅管理层可见的不能设成重点知识。")
    today = datetime.now(LOCAL).date()
    if item["valid_until"] and item["valid_until"] < today:
        raise ValueError("已经过了有效期，不能设成重点知识。")
    pinned = db.execute("""SELECT i.id,v.title,v.valid_until FROM second_brain_items i JOIN second_brain_versions v ON v.item_id=i.id AND v.version=i.version
        WHERE i.pinned_at IS NOT NULL AND i.id<>%s AND i.layer=%s AND i.place IS NOT DISTINCT FROM %s ORDER BY i.pinned_at,i._order""", (item["id"], item["layer"], item["place"])).fetchall()
    over = [row[0] for row in pinned if row[2] and row[2] < today]  # 过了有效期的看不到，不占位置
    live = [row for row in pinned if row[0] not in over]
    out = live[0] if len(live) >= PINS else None
    db.execute("UPDATE second_brain_items SET pinned_at=NULL WHERE id=ANY(%s)", ([*over, *([out[0]] if out else [])],))
    db.execute("UPDATE second_brain_items SET pinned_at=COALESCE(pinned_at,now()) WHERE id=%s", (item["id"],))
    return {"id": out[0], "title": out[1]} if out else None


def _text(value: Any, name: str, limit: int) -> str:
    value = value.replace("\x00", "").strip() if isinstance(value, str) else ""
    if not value:
        raise ValueError(f"请填写{name}。")
    if len(value) > limit:
        raise ValueError(f"{name}太长了，最多 {limit} 个字。")
    return value


class SecondBrain:
    def __init__(self, url: str) -> None:
        self.url = url

    # ---- 看 ----

    def items(self, user_id: str, *, layer: str | None = None, stopped: bool = False) -> list[dict[str, Any]]:
        with transaction(self.url) as db:
            who = reader(db, user_id)
            places = Places(Access(db))
            return [self._card(who, places, item) for item in load(db, who, layer=layer, stopped=stopped) if item["status"] != "stopped" or who.manages(item)]

    def search(self, user_id: str, question: str, limit: int = 8, data_dir: Path | None = None) -> list[dict[str, Any]]:
        with transaction(self.url) as db:
            who = reader(db, user_id)
            places = Places(Access(db))
            items = load(db, who)
            return [self._card(who, places, item) for item in rank(items, question, limit, nearness(data_dir, db, items, question))]

    def item(self, user_id: str, item_id: str) -> dict[str, Any]:
        with transaction(self.url) as db:
            who = reader(db, user_id)
            item = one(db, who, item_id)
            card = self._card(who, Places(Access(db)), item)
            if who.manages(item):
                rows = db.execute("SELECT version,title,body,status,editor_name,reason,created_at FROM second_brain_versions WHERE item_id=%s ORDER BY version DESC", (item_id,)).fetchall()
                card["history"] = [dict(zip(("version", "title", "body", "status", "editor_name", "reason", "at"), row)) for row in rows]
            if item["layer"] == "personal":
                rows = db.execute("""SELECT s.said_by,s.quote,s.conversation_id,c.title FROM second_brain_sources s LEFT JOIN conversations c ON c.id=s.conversation_id AND c.owner_id=%s
                    WHERE s.item_id=%s ORDER BY s._order""", (user_id, item_id)).fetchall()
                card["sources"] = [dict(zip(("said_by", "quote", "conversation_id", "conversation"), row)) for row in rows]
            card["links"] = [{"id": other["id"], "title": other["title"], "reason": reason} for other, _, reason in beside_found(db, load(db, who), [item], 50)]
            return card

    def links(self, user_id: str) -> list[dict[str, str]]:
        """这个人看得到的知识之间的连线；一头看不到或停用的不给。"""
        with transaction(self.url) as db:
            items = load(db, reader(db, user_id))
            return [dict(zip(("one", "other", "reason"), row)) for row in connections(db, [item["id"] for item in items])]

    @staticmethod
    def _card(who: Reader, places: Places, item: dict[str, Any]) -> dict[str, Any]:
        """给界面和 AI 的样子：上层只写来自哪里的工作经验，不带人和对话。"""
        card = {key: item[key] for key in ("id", "layer", "version", *FIELDS, "updated_at", "pinned_at")}
        card["pinned"] = item["pinned_at"] is not None
        card["place"] = "我的" if item["layer"] == "personal" else places.name(item["layer"], item["place"])
        card["can_edit"] = who.manages(item)
        if item["layer"] == "personal" or who.manages(item):
            card["editor_name"] = item["editor_name"]
        return card

    # ---- 改 ----

    def _place(self, who: Reader, layer: str, place: str | None, places: Places) -> str | None:
        if layer == "company":
            return None
        if layer not in ("department", "center"):
            raise ValueError("只能放进部门、中心或企业。")
        known = places.departments()
        place = place or (who.department if layer == "department" else who.center)
        if place not in (known if layer == "department" else set(known.values()) - {None}):
            raise ValueError("没有这个部门。" if layer == "department" else "没有这个中心。")
        return place

    def may_put(self, user_id: str, layer: str, place: str | None = None) -> bool:
        """能不能直接放进这一层；只看身份，和内容无关。"""
        with transaction(self.url) as db:
            try:
                who = reader(db, user_id)
                return who.manages({"layer": layer, "place": self._place(who, layer, place, Places(Access(db)))})
            except (Denied, ValueError):
                return False

    def beside(self, user_id: str, layer: str, place: str | None = None) -> dict[str, dict[str, Any]]:
        """要放进去的地方现有哪些知识，用来找该取代哪几条。"""
        with transaction(self.url) as db:
            who = reader(db, user_id)
            place = self._place(who, layer, place, Places(Access(db)))
            return {item["id"]: item for item in load(db, who, layer=layer) if item["place"] == place}

    def put(self, user_id: str, *, layer: str, title: str, body: str, kind: str = "规定口径", topic: str = "", place: str | None = None,
            managers_only: bool = False, one_customer: bool = False, remark: str = "", replaces: tuple[str, ...] = ()) -> dict[str, Any]:
        """负责人直接放进：核对身份后马上成为正式口径，被取代的旧条目同时停用。"""
        title, body = _text(title, "标题", 80), _text(body, "内容", 4000)
        if kind not in KINDS or kind == "偏好习惯":
            raise ValueError("个人偏好只留在「我的」。" if kind == "偏好习惯" else "没有这个类型。")
        with transaction(self.url, write=True) as db:
            who = reader(db, user_id)
            place = self._place(who, layer, place, Places(Access(db)))
            fresh = {"layer": layer, "place": place, "title": title, "body": body, "kind": kind, "topic": topic, "status": "official",
                     "managers_only": managers_only, "one_customer": one_customer, "remark": remark}
            if not who.manages(fresh):
                raise Denied("只有这里的负责人能直接放进，这条先留在「我的」。")
            for old in replaces:
                item = one(db, who, old)
                if (item["layer"], item["place"]) != (layer, place):
                    raise ValueError("只能取代同一个地方的知识。")
                write(db, {**item, "status": "stopped"}, editor=who, reason=f"改了口径：{title}")
            return write(db, fresh, editor=who, reason="负责人直接放进")

    def edit(self, user_id: str, item_id: str, version: int, *, reason: str = "", pinned: bool | None = None, **changes: Any) -> dict[str, Any]:
        """改内容、停用、恢复、标状态。人改过的，上层跟着重算。只设重点知识不算改动。"""
        if unknown := changes.keys() - {"title", "body", "kind", "topic", "status", "managers_only", "valid_until"}:
            raise ValueError(f"不能改：{'、'.join(sorted(unknown))}")
        with transaction(self.url, write=True) as db:
            who = reader(db, user_id)
            item = one(db, who, item_id)
            if not who.manages(item):
                raise Denied("只有这里的负责人能改。")
            if item["version"] != version:
                raise Changed
            item.update(changes)
            item["title"], item["body"] = _text(item["title"], "标题", 80), _text(item["body"], "内容", 4000)
            if item["kind"] not in KINDS or item["status"] not in ("ai", "verified", "official", "stopped"):
                raise ValueError("没有这个类型或状态。")
            if item["layer"] == "personal":
                item["managers_only"] = False
                if item["status"] == "official":
                    raise ValueError("正式口径由部门、中心或公司的负责人来定。")
                if item["kind"] == "偏好习惯":
                    item["shareable"] = False
            elif item["kind"] == "偏好习惯":
                raise ValueError("个人偏好只留在「我的」。")
            if item["managers_only"] and not who.top:
                raise Denied("只有高层能设成仅管理层可见。")
            if changes or pinned is None:
                item = write(db, item, editor=who, reason=reason)
            return {**item, "unpinned": None if pinned is None else _pin(db, item, pinned)}

    def delete(self, user_id: str, item_id: str) -> None:
        """只能删自己的；已经提炼到上层、去掉个人信息的留用。"""
        with transaction(self.url, write=True) as db:
            who = reader(db, user_id)
            if one(db, who, item_id)["layer"] != "personal":
                raise Denied("上层的知识只能停用，旧的留底。")
            db.execute("DELETE FROM second_brain_items WHERE id=%s", (item_id,))

    # ---- 整理频率 ----

    def schedule(self) -> dict[str, dict[str, Any]]:
        with transaction(self.url) as db:
            saved = {row[0]: row[1:] for row in db.execute("SELECT layer,every_days,hour FROM second_brain_settings").fetchall()}
            last = dict(db.execute("SELECT layer,max(finished_at) FROM second_brain_runs WHERE status='succeeded' GROUP BY layer").fetchall())
        return {layer: {"every_days": (saved.get(layer) or DEFAULTS[layer])[0], "hour": (saved.get(layer) or DEFAULTS[layer])[1], "last": last.get(layer)} for layer in LAYERS}

    def set_schedule(self, actor: dict[str, Any], layer: str, every_days: int, hour: int) -> None:
        if not actor.get("is_system_admin"):
            raise Denied("只有系统管理员能改整理频率。")
        if layer not in LAYERS or not 1 <= every_days <= 30 or not 0 <= hour <= 23:
            raise ValueError("隔 1 到 30 天，时间选整点。")
        with transaction(self.url, write=True) as db:
            db.execute("""INSERT INTO second_brain_settings(layer,every_days,hour,updated_by) VALUES(%s,%s,%s,%s)
                ON CONFLICT(layer) DO UPDATE SET every_days=EXCLUDED.every_days,hour=EXCLUDED.hour,updated_by=EXCLUDED.updated_by,updated_at=now()""", (layer, every_days, hour, actor["id"]))


def next_time(last: datetime, every_days: int, hour: int) -> datetime:
    """上次之后隔几天、几点再整理。上次是补跑的，也回到原来的钟点。"""
    day: date = (last.astimezone(LOCAL) - timedelta(hours=hour)).date() + timedelta(days=every_days)
    return datetime.combine(day, datetime.min.time(), LOCAL).replace(hour=hour).astimezone(UTC)
