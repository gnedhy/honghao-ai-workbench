"""第二大脑的连线和图谱。人、部门和口径全是编的，AI 的回答用固定脚本代替。"""
import json
from itertools import count
from threading import Lock

import pytest

from api import second_brain_chat as brain_chat
from api.identity import IdentityStore
from api.postgres import transaction
from api.second_brain_links import BATCH, MOST, TIMES, connect, graph, groups, waiting
from tests.test_second_brain import Script, seed, world  # noqa: F401
from tests.test_second_brain_chat import runtime_of, use

WHY = "换完规格要接着送首件"


def answer(*pairs):
    """按标题写要连哪两条；AI 只看得到序号。"""
    def reply(payload):
        data = json.loads(payload)
        number = {row["title"]: row["n"] for row in data["知识"]}
        return [{"n": number[one], "with": number[other], "why": why} for one, other, why in pairs if one in number and other in number]
    return Script(连线=reply)


def put(world, title, body, who="alead", **more):
    return world[1].put(world[2][who], layer=more.pop("layer", "department"), title=title, body=body, **more)


def link(world, script, layer="department", place="甲部"):
    while connect(world[0], script, None, layer, place):
        pass


def links(world):
    with transaction(world[0]) as db:
        return db.execute("SELECT one_id,other_id,reason FROM second_brain_links ORDER BY _order").fetchall()


def test_links_help_lookup_and_follow_content(world):
    url, brain, ids = world
    change, first = put(world, "换规格", "换规格前先停机，机台要清洗"), put(world, "首件送检", "机台开机以后先送首件")
    put(world, "机台打扫", "机台下班打扫地面")
    assert waiting(url) == [("department", "甲部")]
    link(world, answer(("换规格", "首件送检", WHY)))
    assert links(world) == [(*sorted((change["id"], first["id"])), WHY)] and waiting(url) == []
    assert brain.item(ids["a1"], change["id"])["links"] == [{"id": first["id"], "title": "首件送检", "reason": WHY}]
    ok, told, found, _ = brain_chat.execute(runtime_of(url), {"owner_id": ids["a1"]}, {"question": "换规格 清洗"})
    assert ok and [row["title"] for row in found] == ["换规格"]
    assert f"- 《首件送检》：和《换规格》，{WHY}" in told and "先送首件" not in told  # 只提标题，不算查到
    # 只改状态，连线还在；停用的不再出现，恢复后还在
    brain.edit(ids["alead"], first["id"], 1, status="stopped")
    assert brain.item(ids["a1"], change["id"])["links"] == []
    brain.edit(ids["alead"], first["id"], 2, status="official")
    assert len(brain.item(ids["a1"], change["id"])["links"]) == 1 and waiting(url) == []
    # 内容改了，原来的原因作废，等着重连
    brain.edit(ids["alead"], first["id"], 3, body="每天早上送首件")
    assert links(world) == [] and waiting(url) == [("department", "甲部")]


def test_only_offered_pairs_with_an_honest_reason_are_kept(world):
    url = world[0]
    for title in ("换规格", "首件送检", "机台打扫"):
        put(world, title, f"机台{title}先登记")
    put(world, "乙部机台", "机台先登记", "head", place="乙部")
    seen = []

    def reply(payload):
        data = json.loads(payload)
        seen.append(payload)
        n = {row["title"]: row["n"] for row in data["知识"]}
        return [{"n": n["换规格"], "with": n["换规格"], "why": WHY}, {"n": n["换规格"], "with": 99, "why": WHY}, {"n": True, "with": "1", "why": WHY}, {},
                {"n": n["换规格"], "with": n["机台打扫"], "why": "打扫满 45 分钟才能换规格"}, {"n": n["首件送检"], "with": n["机台打扫"], "why": "有关"},
                {"n": n["换规格"], "with": n["首件送检"], "why": WHY}, {"n": n["首件送检"], "with": n["换规格"], "why": "反过来再说一遍"}]
    link(world, Script(连线=reply))
    assert [row[2] for row in links(world)] == [WHY]
    assert "乙部机台" not in seen[0]  # 别的部门的不放在一起
    with transaction(url) as db:
        assert db.execute("SELECT count(*) FROM second_brain_items WHERE linked").fetchone()[0] == 3


def test_many_items_go_in_batches_and_no_item_gets_too_many(world):
    for n in range(BATCH + 2):
        put(world, f"机台第{n}条", "机台先登记再开机")
    calls = []

    def reply(payload):
        data = json.loads(payload)
        calls.append(len(data["要连的"]))
        return [{"n": row["n"], "with": other, "why": WHY} for row in data["要连的"][:1] for other in row["候选"]]
    link(world, Script(连线=reply))
    assert calls == [BATCH] * TIMES + [2] * TIMES and MOST <= len(links(world)) <= 2 * MOST


def test_only_links_found_more_than_once_are_kept(world):
    for title in ("换规格", "首件送检", "机台打扫"):
        put(world, title, f"机台{title}先登记")
    turn = count()
    both, once = answer(("换规格", "首件送检", WHY), ("换规格", "机台打扫", WHY)), answer(("首件送检", "换规格", WHY))
    link(world, Script(连线=lambda payload: ([], once, both)[n]("", payload, "连线") if (n := next(turn)) else []))
    assert len(links(world)) == 1 and next(turn) == TIMES  # 两头对调也算同一对；只有一遍连上的不要


def test_change_during_linking_is_not_overwritten(world):
    url, brain, ids = world
    item = put(world, "换规格", "机台换规格前先停机")
    put(world, "首件送检", "机台开机先送首件")
    edited, one_at_a_time = [], Lock()

    def reply(payload):
        with one_at_a_time:
            return change(payload)

    def change(payload):
        if not edited:
            edited.append(brain.edit(ids["alead"], item["id"], 1, body="机台换规格要签字"))
        return answer(("换规格", "首件送检", WHY))("", payload, "连线")
    assert connect(url, Script(连线=reply), None, "department", "甲部") == 2
    assert links(world) == [] and waiting(url) == [("department", "甲部")]


def test_graph_shows_only_what_the_person_may_see(world):
    url, _, ids = world
    seed(world, "a1", "私人条目", "机台换规格前先停机")
    open_, secret = put(world, "机台口径", "机台先登记", "boss", layer="company"), put(world, "管理层机台", "机台安排先登记", "boss", layer="company", managers_only=True)
    link(world, answer(("机台口径", "管理层机台", WHY)), "company", "company")
    boss, staff = graph(url, ids["boss"]), graph(url, ids["a1"])
    assert boss["links"] == [{"from": min(open_["id"], secret["id"]), "to": max(open_["id"], secret["id"]), "kind": "related", "reason": WHY}]
    assert {node["title"] for node in boss["nodes"]} == {"机台口径", "管理层机台"} and boss["groups"][0]["size"] == 2
    assert {node["title"] for node in staff["nodes"]} == {"机台口径", "私人条目"} and staff["links"] == staff["groups"] == []
    assert all(node["links"] == 0 and node["group"] is None for node in staff["nodes"])  # 看不到的那头，连有几条线也不说
    assert world[1].item(ids["a1"], open_["id"])["links"] == [] == world[1].links(ids["a1"])
    assert [row["reason"] for row in world[1].links(ids["boss"])] == [WHY]
    world[1].edit(ids["boss"], open_["id"], 1, status="stopped")
    assert world[1].links(ids["boss"]) == []
    with pytest.raises(PermissionError):
        graph(url, ids["off"])


def test_origin_lines_need_both_ends(world):
    url, brain, ids = world
    seed(world, "a1", "寄样登记", "寄样前先登记再发出去")
    from api.second_brain_tidy import Tidy
    assert Tidy(url, Script()).run("department", "甲部")["added"] == 1
    assert [row["kind"] for row in graph(url, ids["a1"])["links"]] == ["origin"] and graph(url, ids["a2"])["links"] == []


def test_groups_split_where_links_are_thin():
    ids = list("abcdefg")
    found = groups(ids, [("a", "b"), ("b", "c"), ("a", "c"), ("d", "e"), ("e", "f"), ("d", "f"), ("c", "d")])
    assert found["a"] == found["b"] == found["c"] != found["d"] == found["e"] == found["f"] and "g" not in found
    assert groups([], []) == groups(["a"], []) == {}


def test_night_links_rest_after_failure_and_respect_memory_switch(world, monkeypatch):
    url, _, ids = world
    seed(world, "a1", "私人一", "机台换规格前先停机")
    seed(world, "a1", "私人二", "机台开机先送首件")
    keeper = brain_chat.Keeper(runtime_of(url).settings, runtime_of(url))
    tries = []
    broken = lambda payload: tries.append(1) or (_ for _ in ()).throw(brain_chat.NoAnswer("连线"))
    actors = use(monkeypatch, Script(连线=broken))
    keeper.link()
    keeper.link()
    assert len(tries) == TIMES and actors == [ids["a1"]]  # 没连成先歇一小时
    keeper.resting.clear()
    with transaction(url, write=True) as db:
        db.execute("INSERT INTO personalizations(owner_id,memory_enabled) VALUES(%s,false) ON CONFLICT(owner_id) DO UPDATE SET memory_enabled=false", (ids["a1"],))
    keeper.link()
    assert len(tries) == TIMES
    with transaction(url, write=True) as db:
        db.execute("UPDATE personalizations SET memory_enabled=true")
    admin = IdentityStore(url).create_user(username="root", display_name="虚构管理员", department=None, password="Test-Password-2026", is_system_admin=True)["id"]
    with transaction(url, write=True) as db:
        db.execute("UPDATE identity_users SET access_level=5 WHERE id=%s", (admin,))
    put(world, "部门一", "机台先登记")
    put(world, "部门二", "机台先清洗")
    actors = use(monkeypatch, answer(("私人一", "私人二", WHY), ("部门一", "部门二", WHY)))
    keeper.link()
    assert actors == [ids["a1"], admin] and len(links(world)) == 2 and waiting(url) == []
