"""第二大脑的连线：哪两条知识要放在一起看、为什么，以及图谱要的点和线。

只在同一个人、同一个部门、同一个中心或企业层里面连；不同层之间靠「由哪些提炼来」连着。
先由程序给每条挑出最像的几条，AI 只在里面选、写原因；同样的内容问三遍，至少两遍都连上才写。连不上不影响整理和查找。
"""
from __future__ import annotations

import json
from collections import Counter
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Any

from api.postgres import transaction
from api.second_brain import COLUMNS, CURRENT, LAYERS, LOCAL, Places, SecondBrain, connections, load, rank, reader
from api.second_brain_checks import invented, plain
from api.second_brain_meaning import nearness, text
from api.work_management_access import Access

BATCH, CANDIDATES, MOST, LONGEST = 10, 8, 4, 600  # 一次连几条、每条给几个候选、最多连几条、每条给 AI 看多少字
TIMES, AGREED = 3, 2  # 同样的内容问几遍、几遍都连上才算
RULES = """你在给知识连线：找出哪两条要放在一起看。用简体中文。
输入有「知识」和「要连的」。每个「要连的」只能从它自己的「候选」里选。
每一对先这样问：有人正要照其中一条做事，不告诉他另一条，他会做错、漏做，或做不下去吗？会，才连。常见的有：
- 同一件事的前后步骤，做完这条接着就做那条；
- 一条是另一条的例外、补充条件，或者对不上、出了问题时该怎么办；
- 一条是总的要求，另一条做的时候也要照着；
- 两条说法对不上，用之前要先弄清楚；或者平常的做法，遇上某个客户、某台设备时要求不一样。
下面这些不连：
- 只是同一台设备、同一个客户、同一批货、同一个地方，但各做各的，不看另一条也能做对；
- 两条说的是同一件事，只是重复写了；
- 要靠推测才扯得上，或者要把两件事硬拼成一句才说得通；
- 只是主题相近，或都要登记、都要签字；
- 谁做的、哪个方向不一样：我们收别人的货和客户收我们的货，是两回事；
- 一条讲的是整份文件多久更新、哪版有效，不用和文件里每一条都连；
- 一条是交接班、开会、填单这类什么事都可能碰上的，另一条里又没有提到它。
拿不准就不连。多数知识只连一两条，没有就不连，不要凑数。
why 用一句话直接说两条怎么接：先做哪个后做哪个、哪条是例外、出了问题按哪条办、还要照哪条做。三十个字以内，读起来像平常说话。只用两条里写明的内容，不编后果，不推出新的规定，不写「不看会」「漏看」「一起看」，也不写序号。
输出 JSON 数组，每项 {"n":要连的序号,"with":候选的序号,"why":""}。都没有就输出 []。只输出 JSON。"""
WAITING = "NOT i.linked AND v.status<>'stopped' AND (v.valid_until IS NULL OR v.valid_until>=%s)"


def waiting(url: str) -> list[tuple[str, str]]:
    """哪些地方有新写的或内容改过、还没连线的知识。"""
    with transaction(url) as db:
        rows = db.execute(f"""SELECT DISTINCT i.layer,COALESCE(i.owner_id,i.place,'company') FROM second_brain_items i
            JOIN second_brain_versions v ON v.item_id=i.id AND v.version=i.version WHERE {WAITING}""", (datetime.now(LOCAL).date(),)).fetchall()
    return sorted(((row[0], row[1]) for row in rows), key=lambda row: (LAYERS.index(row[0]), row[1]))


def _closest(items: list[dict[str, Any]], item: dict[str, Any], near: dict[str, float]) -> list[dict[str, Any]]:
    others = [other for other in items if other["id"] != item["id"]]
    if near:
        return sorted(others, key=lambda other: -near.get(other["id"], 0))[:CANDIDATES]
    return rank(others, text(item), CANDIDATES)


def _picked(rows: list[dict[str, Any]], shown: list[dict[str, Any]], allowed: dict[int, set[int]]) -> dict[tuple[str, str], str]:
    """AI 这一遍连的里面，哪些能算。"""
    pairs: dict[tuple[str, str], str] = {}
    count = Counter()
    for row in rows:
        one, other, why = row.get("n"), row.get("with"), row.get("why")
        if type(one) is not int or type(other) is not int or other not in allowed.get(one, ()) or not isinstance(why, str):
            continue
        first, second = shown[one], shown[other]
        if not 4 <= len(plain(why)) <= 60 or invented(why, f"{first['title']} {first['body']} {second['title']} {second['body']}"):
            continue
        pair = tuple(sorted((first["id"], second["id"])))
        if pair not in pairs and count[one] < MOST:
            pairs[pair] = why.strip()
            count[one] += 1
    return pairs


def connect(url: str, ask: Callable[[str, str, str], list[dict[str, Any]]], data_dir: Path | None, layer: str, place: str) -> int:
    """给一个地方的几条知识连线，返回这次处理了几条；0 是都连过了。"""
    where = {"personal": "i.owner_id=%s", "company": "%s='company'"}.get(layer, "i.place=%s")
    today = datetime.now(LOCAL).date()
    with transaction(url) as db:
        items = [dict(zip(COLUMNS, row)) for row in db.execute(
            f"{CURRENT} WHERE i.layer=%s AND {where} AND v.status<>'stopped' AND (v.valid_until IS NULL OR v.valid_until>=%s) ORDER BY i._order", (layer, place, today)).fetchall()]
        new = {row[0] for row in db.execute(f"SELECT i.id FROM second_brain_items i JOIN second_brain_versions v ON v.item_id=i.id AND v.version=i.version WHERE i.id=ANY(%s) AND {WAITING}",
                                           ([item["id"] for item in items], today)).fetchall()}
        todo = [item for item in items if item["id"] in new][:BATCH]
        options = [_closest(items, item, nearness(data_dir, db, items, text(item))) for item in todo]
    shown = {item["id"]: item for group in ([item, *found] for item, found in zip(todo, options) if found) for item in group}
    number = {item_id: n for n, item_id in enumerate(shown)}
    pairs: dict[tuple[str, str], str] = {}
    if shown:
        payload = {"知识": [{"n": number[item["id"]], "title": item["title"], "text": item["body"][:LONGEST]} for item in shown.values()],
                   "要连的": [{"n": number[item["id"]], "候选": [number[other["id"]] for other in found]} for item, found in zip(todo, options) if found]}
        allowed = {number[item["id"]]: {number[other["id"]] for other in found} for item, found in zip(todo, options) if found}
        content = json.dumps(payload, ensure_ascii=False)
        with ThreadPoolExecutor(TIMES) as pool:
            passes = [_picked(rows, list(shown.values()), allowed) for rows in pool.map(lambda _: ask(RULES, content, "连线"), range(TIMES))]
        votes = Counter(pair for found in passes for pair in found)
        pairs = {pair: why for found in reversed(passes) for pair, why in found.items() if votes[pair] >= AGREED}
    with transaction(url, write=True) as db:
        # AI 想的这会儿内容被人改过的不算，等下一次；只是状态变了的照写
        now = {row[0]: row[1:] for row in db.execute("SELECT i.id,v.title,v.body FROM second_brain_items i JOIN second_brain_versions v ON v.item_id=i.id AND v.version=i.version WHERE i.id=ANY(%s)",
                                                  ([*shown, *(item["id"] for item in todo)],)).fetchall()}
        same = {item["id"] for item in (*shown.values(), *todo) if now.get(item["id"]) == (item["title"], item["body"])}
        for (one, other), why in pairs.items():
            if {one, other} <= same:
                db.execute("INSERT INTO second_brain_links(one_id,other_id,reason) VALUES(%s,%s,%s) ON CONFLICT(one_id,other_id) DO NOTHING", (one, other, why))
        db.execute("UPDATE second_brain_items SET linked=true WHERE id=ANY(%s)", ([item["id"] for item in todo if item["id"] in same],))
    return len(todo)


# ---- 图谱 ----

def groups(ids: list[str], edges: list[tuple[str, str]]) -> dict[str, int]:
    """关系密切的归成一团（模块度，逐点挪到最合适的团）。没有连线的不归。"""
    near: dict[str, Counter] = {item: Counter() for item in ids}
    for one, other in edges:
        near[one][other] += 1
        near[other][one] += 1
    order = [item for item in ids if near[item]]
    degree = {item: near[item].total() for item in order}
    team, weight, total = {item: item for item in order}, Counter(degree), sum(degree.values())
    for _ in range(20):
        moved = False
        for item in order:
            weight[team[item]] -= degree[item]
            ties = Counter({team[item]: 0})
            for other, times in near[item].items():
                ties[team[other]] += times
            best = max(ties, key=lambda name: (round(ties[name] - weight[name] * degree[item] / total, 9), name == team[item], name))
            moved |= best != team[item]
            team[item] = best
            weight[best] += degree[item]
        if not moved:
            break
    names = {name: n for n, (name, _) in enumerate(Counter(team.values()).most_common())}
    return {item: names[team[item]] for item in order}


def graph(url: str, user_id: str) -> dict[str, Any]:
    """这个人看得到的点和线；一头看不到的线不给，也不说有。归团只按看得到的算。"""
    with transaction(url) as db:
        who = reader(db, user_id)
        places = Places(Access(db))
        items = load(db, who)
        ids = [item["id"] for item in items]
        related = connections(db, ids)
        made = db.execute("SELECT lower_id,upper_id FROM second_brain_origins WHERE lower_id=ANY(%s) AND upper_id=ANY(%s) ORDER BY _order", (ids, ids)).fetchall()
    lines = [(one, other) for one, other, _ in related] + [tuple(row) for row in made]
    team, count = groups(ids, lines), Counter(end for line in lines for end in line)
    nodes = [{**{key: item[key] for key in ("id", "layer", "title", "kind", "topic", "status")}, "place": SecondBrain._card(who, places, item)["place"],
              "links": count[item["id"]], "group": team.get(item["id"])} for item in items]
    found = []
    for n in sorted(set(team.values())):
        inside = sorted((node for node in nodes if node["group"] == n), key=lambda node: -node["links"])
        topic = Counter(node["topic"] for node in inside if node["topic"]).most_common(1)
        found.append({"id": n, "name": topic[0][0] if topic else inside[0]["title"], "size": len(inside)})
    return {"nodes": nodes, "groups": found,
            "links": [{"from": one, "to": other, "kind": "related", "reason": reason} for one, other, reason in related]
                     + [{"from": lower, "to": upper, "kind": "origin", "reason": "由它提炼来"} for lower, upper in made]}
