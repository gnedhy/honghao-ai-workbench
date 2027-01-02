"""第二大脑：谁看得到、谁能改、怎么整理、什么上不去。人、部门和口径全是编的，AI 的回答用固定脚本代替。"""
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from api import second_brain_checks as checks
from api.identity import IdentityStore
from api.postgres import transaction
from api.second_brain import Changed, Denied, NotFound, SecondBrain, next_time, rank
from api.second_brain_tidy import Tidy, Turns, put_by_leader

DEPARTMENTS = {"公司": None, "示例中心": "公司", "甲部": "示例中心", "甲一组": "甲部", "乙部": "示例中心", "独立部": "公司", "总经办": "公司", "财务部": "公司", "宏昊生物": "公司"}
# 账号：(部门, 哪一档, 负责哪里)
PEOPLE = {"a1": ("甲一组", 2, ()), "a2": ("甲部", 2, ()), "alead": ("甲部", 3, ("甲部",)), "b1": ("乙部", 2, ()), "head": ("示例中心", 3, ("示例中心",)),
          "solo": ("独立部", 2, ()), "boss": ("总经办", 4, ()), "fin": ("财务部", 2, ()), "bio": ("宏昊生物", 2, ()), "none": (None, 2, ()), "off": ("甲部", None, ())}


@pytest.fixture
def world(pg_targets):
    url = pg_targets[0]
    store = IdentityStore(url)
    ids = {}
    with transaction(url, write=True) as db:
        for index, (name, parent) in enumerate(DEPARTMENTS.items(), start=1):
            db.execute("INSERT INTO organization_departments(id,name,parent_id,wecom_id) VALUES(%s,%s,%s,%s)", (name, name, parent, index))
    for name, (department, level, leads) in PEOPLE.items():
        ids[name] = store.create_user(username=name, display_name=f"虚构{name}", department=None, password="Test-Password-2026", is_system_admin=False)["id"]
        with transaction(url, write=True) as db:
            db.execute("DELETE FROM identity_user_scopes WHERE user_id=%s AND scope_id='knowledge'", (ids[name],))
            if level:
                db.execute("INSERT INTO identity_user_scopes(user_id,scope_id,access_level) VALUES(%s,'knowledge',%s)", (ids[name], level))
            db.execute("DELETE FROM organization_memberships WHERE user_id=%s", (ids[name],))
            if department:
                db.execute("INSERT INTO organization_memberships(user_id,department_id,is_primary) VALUES(%s,%s,1)", (ids[name], department))
            for lead in leads:
                db.execute("INSERT INTO work_management_duties(user_id,department_id) VALUES(%s,%s)", (ids[name], lead))
    Tidy(url, None).enroll()
    return url, SecondBrain(url), ids


def say(url, user, *lines, project=None, conversation=None):
    """往一次对话里加几句：奇数句是本人，偶数句是 AI。"""
    now = datetime.now(UTC).isoformat()
    with transaction(url, write=True) as db:
        if project:
            db.execute("INSERT INTO projects(id,title,owner_id) VALUES(%s,%s,%s) ON CONFLICT DO NOTHING", (project, project, user))
        if conversation is None:
            conversation = str(uuid4())
            db.execute("INSERT INTO conversations(id,title,owner_id,project_id) VALUES(%s,'虚构对话',%s,%s)", (conversation, user, project))
        for index, text in enumerate(lines):
            db.execute("INSERT INTO conversation_messages(id,conversation_id,owner_id,mode,role,content,created_at) VALUES(%s,%s,%s,'chat',%s,%s,%s)",
                       (str(uuid4()), conversation, user, "assistant" if index % 2 else "user", text, now))
    return conversation


class Script:
    """按步骤名回答；没写的步骤给最老实的回答。"""

    def __init__(self, **answers):
        self.answers, self.calls = answers, []

    def __call__(self, rules, payload, step):
        self.calls.append((step, payload))
        answer = self.answers.get(step)
        if callable(answer):
            return answer(payload)
        if isinstance(answer, list) and answer and isinstance(answer[0], list):
            return answer.pop(0) if len(answer) > 1 else answer[0]
        if answer is not None:
            return json.loads(json.dumps(answer))
        data = json.JSONDecoder().raw_decode(payload)[0] if step in ("判断要不要用", "挑选", "复查") else None
        if step == "判断要不要用":
            return [{"n": row["n"], "本人的话": row["依据的原话"].split(" / ")[0], "用": True} for row in data["要判断的"]]
        if step == "挑选":
            return [{**row, "用在": "", "dept": ["甲部", "乙部", "独立部", "财务部"]} for row in data]
        if step == "复查":
            return [{"n": row["n"], "ok": True} for row in data]
        if step == "合并":
            new = json.loads(payload.split("新内容：\n", 1)[1].split("\n\n下面")[0])
            return [{"op": "add", **{key: row[key] for key in ("title", "type", "topic", "text")}, "from": [row["n"]]} for row in new]
        return []


def add(title, text, quote, **more):
    return {"op": "add", "title": title, "type": "做事方法", "topic": "样品", "text": text, "scope": "共用", "by": "本人说的", "quote": quote, **more}


def seed(world, user, title, text):
    """让一个人的「我的」里有一条能共用的。"""
    url, _, ids = world
    say(url, ids[user], text, "好的。")
    result = Tidy(url, Script(整理到我的=[add(title, text, text)])).run("personal", ids[user])
    assert result["status"] == "succeeded" and result["added"] == 1, result


def titles(brain, user, **options):
    return {item["title"] for item in brain.items(user, **options)}


# ---- 权限 ----

def test_who_sees_and_edits_what(world):
    url, brain, ids = world
    seed(world, "a1", "甲一组的私人条目", "寄样前先登记再发出去")
    dept = brain.put(ids["alead"], layer="department", title="甲部口径", body="样品先登记")
    center = brain.put(ids["head"], layer="center", title="中心口径", body="样品统一登记")
    brain.put(ids["boss"], layer="company", title="公司口径", body="样品都要登记")
    secret = brain.put(ids["boss"], layer="company", title="管理层口径", body="样品登记安排", managers_only=True)
    hidden = brain.put(ids["boss"], layer="department", place="甲部", title="甲部管理层", body="样品登记安排", managers_only=True)
    assert titles(brain, ids["a1"]) == {"甲一组的私人条目", "甲部口径", "中心口径", "公司口径"}  # 小组算到所在部门
    assert titles(brain, ids["b1"]) == {"中心口径", "公司口径"}
    assert titles(brain, ids["head"]) == {"甲部口径", "中心口径", "公司口径"}
    assert titles(brain, ids["solo"]) == titles(brain, ids["fin"]) == titles(brain, ids["none"]) == {"公司口径"}
    assert titles(brain, ids["boss"]) == {"甲部口径", "中心口径", "公司口径", "管理层口径", "甲部管理层"}  # 高层也看不到别人的「我的」
    mine = next(item for item in brain.items(ids["a1"]) if item["layer"] == "personal")
    for user, item in (("boss", mine), ("alead", mine), ("a1", secret), ("alead", hidden), ("b1", dept)):
        for act in (lambda: brain.item(ids[user], item["id"]), lambda: brain.edit(ids[user], item["id"], item["version"], status="stopped")):
            with pytest.raises(NotFound, match="没有找到这条知识"):  # 不说「有但不能看」
                act()
    assert not {"管理层口径", "甲部管理层"} & {item["title"] for item in brain.search(ids["alead"], "样品登记安排")}
    for user, layer, place in (("a1", "department", None), ("alead", "department", "乙部"), ("alead", "center", None), ("head", "company", None)):
        assert not brain.may_put(ids[user], layer, place)
        with pytest.raises(Denied):
            brain.put(ids[user], layer=layer, place=place, title="越权", body="越权内容")
    assert brain.may_put(ids["head"], "department", "乙部") and brain.may_put(ids["boss"], "center", "职能中心")
    with pytest.raises(Denied):
        brain.edit(ids["a1"], center["id"], 1, body="一线不能改")
    with pytest.raises(Denied):
        brain.put(ids["alead"], layer="department", title="想藏起来", body="内容", managers_only=True)
    with transaction(url, write=True) as db:
        db.execute("UPDATE identity_users SET access_level=5 WHERE id=%s", (ids["off"],))
    assert titles(brain, ids["off"]) == titles(brain, ids["boss"]) and brain.may_put(ids["off"], "company")  # 管理员不用单独开通
    with transaction(url, write=True) as db:
        db.execute("UPDATE identity_users SET access_level=1 WHERE id=%s", (ids["off"],))
    for user in ("bio", "off"):
        with pytest.raises(Denied, match="没有开通"):
            brain.items(ids[user])


def test_transfer_and_leaving_take_effect_at_once(world):
    url, brain, ids = world
    seed(world, "a2", "跟人走的", "先查库存再答复交期")
    brain.put(ids["alead"], layer="department", title="甲部口径", body="样品先登记")
    brain.put(ids["boss"], layer="department", place="乙部", title="乙部口径", body="发货先拍照")
    with transaction(url, write=True) as db:
        db.execute("UPDATE organization_memberships SET department_id='乙部' WHERE user_id=%s", (ids["a2"],))
    assert titles(brain, ids["a2"]) == {"跟人走的", "乙部口径"}
    with transaction(url, write=True) as db:
        db.execute("UPDATE identity_users SET is_active=0 WHERE id=%s", (ids["a2"],))
    with pytest.raises(Denied):
        brain.items(ids["a2"])


def test_second_department_can_be_used_but_not_fed(world):
    url, brain, ids = world
    brain.put(ids["boss"], layer="department", place="乙部", title="乙部口径", body="发货先拍照")
    with transaction(url, write=True) as db:
        db.execute("INSERT INTO organization_memberships(user_id,department_id,is_primary) VALUES(%s,'乙部',0)", (ids["solo"],))
    brain.put(ids["head"], layer="center", title="中心口径", body="样品统一登记")
    assert titles(brain, ids["solo"]) == {"乙部口径", "中心口径"}
    seed(world, "solo", "寄样登记", "寄样前先登记")
    assert Tidy(url, Script()).run("department", "乙部")["added"] == 0
    assert Tidy(url, Script()).run("department", "独立部")["added"] == 1


def test_old_chats_and_chats_while_memory_is_off_are_never_read(world):
    url, brain, ids = world
    user = IdentityStore(url).create_user(username="late", display_name="虚构late", department=None, password="Test-Password-2026")["id"]
    say(url, user, "寄样前先登记，这是启用以前说的", "好。")
    tidy = Tidy(url, Script(整理到我的=lambda payload: [add("寄样", "寄样前先登记", payload.split("本人：")[-1].split("\n")[0])]))
    with transaction(url, write=True) as db:
        db.execute("INSERT INTO identity_user_scopes(user_id,scope_id,access_level) VALUES(%s,'knowledge',2) ON CONFLICT(user_id,scope_id) DO UPDATE SET access_level=2", (user,))
    assert tidy.run("personal", user)["status"] == "failed"  # 没记下起点以前，宁可不整理
    def switch(on):
        with transaction(url, write=True) as db:
            db.execute("INSERT INTO personalizations(owner_id,memory_enabled) VALUES(%s,%s) ON CONFLICT(owner_id) DO UPDATE SET memory_enabled=EXCLUDED.memory_enabled", (user, on))
        tidy.enroll()
    tidy.enroll()
    assert tidy.run("personal", user)["added"] == 0
    switch(False)
    say(url, user, "寄样前先登记，这是关着时说的", "好。")
    switch(False), switch(True)
    assert tidy.run("personal", user)["added"] == 0 and brain.items(user) == []
    say(url, user, "寄样前先登记，这是打开后说的", "好。")
    tidy.enroll()  # 开着的时候再跑，不会把还没整理的跳过去
    assert tidy.run("personal", user)["added"] == 1


def test_edit_history_and_stale_page(world):
    _, brain, ids = world
    item = brain.put(ids["alead"], layer="department", title="寄样", body="样品 3 天内寄出")
    brain.edit(ids["alead"], item["id"], 1, body="样品 2 天内寄出", reason="客户催得急")
    with pytest.raises(Changed):
        brain.edit(ids["alead"], item["id"], 1, body="样品 5 天内寄出")
    card = brain.item(ids["alead"], item["id"])
    assert card["body"] == "样品 2 天内寄出" and [row["body"] for row in card["history"]] == ["样品 2 天内寄出", "样品 3 天内寄出"]
    seen = brain.item(ids["a1"], item["id"])
    assert "history" not in seen and "sources" not in seen and "editor_name" not in seen
    brain.edit(ids["alead"], item["id"], 2, status="stopped")
    assert brain.search(ids["a1"], "样品几天寄出") == [] and "寄样" not in titles(brain, ids["a1"], stopped=True)
    assert "寄样" in titles(brain, ids["alead"], stopped=True)
    with pytest.raises(Denied):
        brain.delete(ids["alead"], item["id"])


def test_pinned_knowledge(world):
    url, brain, ids = world
    put = lambda title, who="alead", **more: brain.put(ids[who], title=title, body=f"{title}先登记", **{"layer": "department", **more})["id"]
    pinned = lambda user="a1": {item["title"] for item in brain.items(ids[user]) if item["pinned"]}
    a, b, c, d = (put(title) for title in ("一", "二", "三", "四"))
    other = put("乙部的", "head", place="乙部")
    before = brain.item(ids["alead"], a)
    assert before["pinned"] is False and before["pinned_at"] is None
    assert [brain.edit(ids["alead"], item, 1, pinned=True)["unpinned"] for item in (a, b, c)] == [None] * 3
    brain.edit(ids["head"], other, 1, pinned=True)  # 别处的各算各的
    brain.edit(ids["alead"], a, 1, pinned=True)  # 再设一次不换先后
    after = brain.item(ids["alead"], a)
    assert after["pinned"] and after["pinned_at"] and {k: v for k, v in after.items() if "pinned" not in k} == {k: v for k, v in before.items() if "pinned" not in k}
    assert brain.edit(ids["alead"], d, 1, pinned=True)["unpinned"] == {"id": a, "title": "一"} and pinned() == {"二", "三", "四"}
    with pytest.raises(Denied):
        brain.edit(ids["a1"], a, 1, pinned=True)
    with pytest.raises(NotFound):
        brain.edit(ids["alead"], other, 1, pinned=False)
    # 改内容还留着；停用、改成不是正式口径、改成仅管理层可见就取消，恢复了也不自动回来
    brain.edit(ids["alead"], b, 1, body="改了内容")
    brain.edit(ids["alead"], c, 1, status="stopped")
    brain.edit(ids["alead"], c, 2, status="official")
    brain.edit(ids["boss"], d, 1, managers_only=True)
    assert pinned() == {"二"} and pinned("boss") == {"二", "乙部的"}
    for who, item, version, more in (("boss", d, 2, {}), ("alead", a, 1, {"status": "verified"})):
        with pytest.raises(ValueError, match="重点知识"):
            brain.edit(ids[who], item, version, pinned=True, **more)
    assert brain.item(ids["alead"], a)["status"] == "official"  # 没设成，一起改的也不算
    # 过了有效期的不占位置
    with transaction(url, write=True) as db:
        db.execute("UPDATE second_brain_versions SET valid_until='2020-01-01' WHERE item_id=%s", (b,))
    assert [brain.edit(ids["alead"], item, version, pinned=True)["unpinned"] for item, version in ((a, 1), (c, 3), (put("五"), 1))] == [None] * 3
    brain.edit(ids["alead"], a, 1, pinned=False)
    assert pinned() == {"三", "五"}


def test_search_prefers_official_then_nearer(world):
    _, brain, ids = world
    item = lambda title, status, layer: {"title": title, "body": "样品寄出前先登记", "topic": "样品", "status": status, "layer": layer}
    found = rank([item("企业", "ai", "company"), item("我的", "ai", "personal"), item("部门", "official", "department"), {**item("无关", "ai", "personal"), "body": "请假找主管", "topic": "请假"}], "样品怎么登记")
    assert [row["title"] for row in found] == ["部门", "我的", "企业"]
    assert rank([item("我的", "ai", "personal")], "XQ-70 保养") == []


def test_schedule(world):
    _, brain, ids = world
    assert {layer: row["every_days"] for layer, row in brain.schedule().items()} == {"personal": 1, "department": 3, "center": 5, "company": 7}
    with pytest.raises(Denied):
        brain.set_schedule({"id": ids["boss"], "is_system_admin": False}, "personal", 2, 21)
    brain.set_schedule({"id": ids["boss"], "is_system_admin": True}, "personal", 2, 21)
    assert (brain.schedule()["personal"]["every_days"], brain.schedule()["personal"]["hour"]) == (2, 21)
    at = lambda day, hour: datetime(2026, 12, day, hour - 8, tzinfo=UTC)  # 北京时间
    assert next_time(at(10, 22), 3, 22) == at(13, 22)
    assert next_time(datetime(2026, 12, 10, 18, tzinfo=UTC), 1, 22) == at(11, 22)  # 凌晨 2 点才补跑完，当天还是 22 点


# ---- 沉淀到「我的」 ----

def test_only_what_the_person_said_is_kept(world):
    url, brain, ids = world
    chat = say(url, ids["a1"], "寄样前先登记，我一直这么做。登录密码是 Abc12345，别外传", "建议您再加一道拍照。", "以后就按拍照这个来")
    script = Script(整理到我的=[add("寄样先登记", "寄样前先登记", "寄样前先登记，我一直这么做"),
                          add("AI 自己说的", "寄样要加急", "建议您再加一道拍照"),
                          add("编了数字", "寄样前 3 天登记", "寄样前先登记，我一直这么做"),
                          add("寄样拍照", "寄样前加一道拍照", "以后就按拍照这个来", by="本人认可的", ai_quote="建议您再加一道拍照")])
    result = Tidy(url, script).run("personal", ids["a1"])
    assert result["added"] == 2 and sum(result["blocked"].values()) == 2
    assert titles(brain, ids["a1"]) == {"寄样先登记", "寄样拍照"}
    assert all("Abc12345" not in payload for _, payload in script.calls)
    card = brain.item(ids["a1"], next(item["id"] for item in brain.items(ids["a1"]) if item["title"] == "寄样先登记"))
    assert card["sources"][0]["quote"] == "寄样前先登记，我一直这么做" and card["sources"][0]["conversation_id"] == chat
    # 对话删掉以后知识还在，只是点不回去
    with transaction(url, write=True) as db:
        assert db.execute("DELETE FROM conversation_messages WHERE conversation_id=%s", (chat,)).rowcount == 3
        db.execute("DELETE FROM conversations WHERE id=%s", (chat,))
    assert brain.item(ids["a1"], card["id"])["sources"][0]["conversation_id"] is None
    # 没有新消息：不再整理，也不花额度
    assert ("personal", ids["a1"]) not in Tidy(url, script).due(datetime.now(UTC) + timedelta(days=9))


def test_failed_run_writes_nothing_and_restarts_from_same_place(world):
    url, brain, ids = world
    say(url, ids["a1"], "寄样前先登记再发", "好。")
    say(url, ids["a1"], "交期先查库存再答复", "好。")

    def broken(payload):
        if "交期" in payload.split("新内容")[1]:
            raise OSError("模型断了")
        return [add("寄样先登记", "寄样前先登记", "寄样前先登记再发")]
    assert Tidy(url, Script(整理到我的=broken)).run("personal", ids["a1"])["status"] == "failed"
    assert brain.items(ids["a1"]) == []
    later = datetime.now(UTC) + timedelta(days=2)
    tidy = Tidy(url, Script(整理到我的=lambda payload: [add("寄样先登记", "寄样前先登记", "寄样前先登记再发")] if "寄样前" in payload.split("新内容")[1] else []))
    assert ("personal", ids["a1"]) in tidy.due(later)
    assert tidy.run("personal", ids["a1"])["added"] == 1 and len(brain.items(ids["a1"])) == 1


def test_one_run_at_a_time_and_recover(world):
    url, _, ids = world
    with transaction(url, write=True) as db:
        db.execute("INSERT INTO second_brain_runs(id,layer,place) VALUES('r','personal',%s)", (ids["a1"],))
    tidy = Tidy(url, Script())
    assert tidy.run("personal", ids["a1"]) is None
    tidy.recover()
    assert tidy.run("personal", ids["a1"])["status"] == "succeeded"


def test_memory_off_and_private_projects_stay_out(world):
    url, brain, ids = world
    say(url, ids["a1"], "寄样前先登记再发", "好。", project="虚构项目")
    tidy = Tidy(url, Script(整理到我的=[add("寄样先登记", "寄样前先登记", "寄样前先登记再发")]))
    assert tidy.run("personal", ids["a1"])["added"] == 1
    assert brain.items(ids["a1"])[0]["shareable"] is False
    assert tidy.run("department", "甲部")["added"] == 0
    say(url, ids["a2"], "寄样前先登记再发", "好。")
    with transaction(url, write=True) as db:
        db.execute("INSERT INTO personalizations(owner_id,memory_enabled) VALUES(%s,false) ON CONFLICT(owner_id) DO UPDATE SET memory_enabled=false", (ids["a2"],))
    assert ("personal", ids["a2"]) not in tidy.due(datetime.now(UTC) + timedelta(days=9))
    assert tidy.run("personal", ids["a2"])["status"] == "failed" and brain.items(ids["a2"]) == []


def test_not_used_material_does_not_replace_what_is_in_use(world):
    url, brain, ids = world
    seed(world, "a1", "设备保养", "设备每月保养一次")
    known = brain.items(ids["a1"])[0]["id"]
    say(url, ids["a1"], "网上说设备每周保养一次，先放着看看", "好。")
    script = Script(整理到我的=[{**add("设备保养", "设备每周保养一次", "网上说设备每周保养一次"), "op": "update", "id": known}], 判断要不要用=[{"n": 0, "本人的话": "", "用": False}])
    Tidy(url, script).run("personal", ids["a1"])
    found = {item["body"]: (item["shareable"], item["remark"]) for item in brain.items(ids["a1"])}
    assert found == {"设备每月保养一次": (True, ""), "设备每周保养一次": (False, "资料里说的，没说要用")}
    # 后来说要照做，接到原来那条上
    unused = next(item["id"] for item in brain.items(ids["a1"]) if item["remark"])
    say(url, ids["a1"], "设备每周保养一次这条以后照做", "好。")
    Tidy(url, Script(整理到我的=[{**add("设备保养", "设备每周保养一次", "设备每周保养一次这条以后照做"), "op": "update", "id": unused}, {"op": "stop", "id": known}])).run("personal", ids["a1"])
    assert [(item["body"], item["shareable"], item["remark"]) for item in brain.items(ids["a1"])] == [("设备每周保养一次", True, "")]


def test_outdated_rule_says_which_version_replaced_it(world):
    url, brain, ids = world
    for user, why, kept in (("a1", "2022版已被2025版取代", "可能过期：2022版已被2025版取代"), ("a2", "", "可能过期")):
        text = "废布放进带盖铁桶"
        say(url, ids[user], text, "好的。")
        Tidy(url, Script(整理到我的=[add("废布", text, text)], 判断要不要用=[{"n": 0, "用": True, "本人的话": text, "过期": True, "怎么过期": why}])).run("personal", ids[user])
        assert [item["remark"] for item in brain.items(ids[user])] == [kept]


# ---- 往上提炼 ----

def test_private_content_never_goes_up(world):
    url, brain, ids = world
    seed(world, "a1", "报价", "报价时按毛利的办法算")
    seed(world, "a2", "找人", "样品的事找虚构b1")
    say(url, ids["alead"], "我喜欢回复写短一点", "好。")
    Tidy(url, Script(整理到我的=[{**add("写短一点", "回复写短一点", "我喜欢回复写短一点"), "type": "偏好习惯"}])).run("personal", ids["alead"])
    script = Script()
    result = Tidy(url, script).run("department", "甲部")
    assert result["added"] == 0 and titles(brain, ids["a2"], layer="department") == set()
    assert set(result["blocked"]) == {"有只能留在自己这里的内容", "写了同事的名字，换成职务或去掉"}
    assert all("写短一点" not in payload for _, payload in script.calls)  # 偏好根本不交给 AI


def test_second_check_and_missing_limits(world):
    url, brain, ids = world
    seed(world, "a1", "空压机滤芯", "空压机的滤芯三个月换一次")
    dropped = {"n": 0, "title": "滤芯", "type": "做事方法", "topic": "保养", "text": "滤芯三个月换一次", "用在": "空压机"}
    result = Tidy(url, Script(挑选=[dropped])).run("department", "甲部")
    assert result["added"] == 0 and result["blocked"] == {"没写明用在哪里，要写上": 1}
    assert Tidy(url, Script(复查=[{"n": 0, "ok": False}])).run("department", "甲部")["blocked"] == {"复查没通过": 1}
    assert Tidy(url, Script(挑选=[[dropped], [{**dropped, "text": "空压机滤芯三个月换一次"}]])).run("department", "甲部")["added"] == 1


def test_center_needs_two_departments_and_company_skips_products(world):
    url, brain, ids = world
    seed(world, "a1", "样品登记", "寄样前先登记")
    seed(world, "b1", "寄样登记", "样品寄出前要先登记")
    seed(world, "a2", "点检", "QX-80 开机前先点检")
    tidy = Tidy(url, Script())
    assert tidy.run("department", "甲部")["added"] == 2 and tidy.run("department", "乙部")["added"] == 1
    alone = tidy.run("center", "示例中心")
    assert alone["added"] == 0 and alone["blocked"] == {"只有一个部门这么做": 3}

    def together(payload):
        new = json.loads(payload.split("新内容：\n", 1)[1])
        return [{"op": "add", "title": "寄样登记", "type": "做事方法", "topic": "样品", "text": "寄样前先登记", "from": [row["n"] for row in new if "登记" in row["text"]]}]
    assert Tidy(url, Script(合并=together)).run("center", "示例中心")["added"] == 1
    script = Script()
    inside = Script(挑选=lambda payload: [{**row, "用在": "", "dept": ["甲部", "乙部", "独立部"]} for row in json.JSONDecoder().raw_decode(payload)[0]])
    first = Tidy(url, inside).run("company", "company")
    assert first["added"] == 0 and first["blocked"] == {"其他部门用不上": 1}  # 甲部乙部就是这个中心的，外面只有一个部门用得上
    assert Tidy(url, script).run("company", "company")["added"] == 1  # 独立部没有内容，中心这条上去
    assert all("QX-80" not in payload for _, payload in script.calls)
    card = brain.items(ids["solo"], layer="company")[0]
    assert card["title"] == "寄样登记" and "sources" not in brain.item(ids["solo"], card["id"])


def test_center_links_the_same_rule_and_takes_company_wide_ones(world):
    url, brain, ids = world
    seed(world, "a1", "样品登记", "寄样前先登记")
    seed(world, "b1", "寄样登记", "样品寄出前要先登记")
    seed(world, "a2", "外发文件", "全公司都一样，外发文件转成 PDF")
    Tidy(url, Script()).run("department", "甲部"), Tidy(url, Script()).run("department", "乙部")

    def picked(payload):  # 只挑了甲部的，乙部那条没挑
        rows = json.JSONDecoder().raw_decode(payload)[0]
        return [{**row, "用在": ""} for row in rows if row["title"] != "寄样登记"]

    def same(payload):
        data = json.loads(payload)
        find = lambda rows, title: next(row["n"] for row in rows if row["title"] == title)
        return [{"n": find(data["挑出来的"], "样品登记"), "same": [find(data["各部门的"], "寄样登记"), 99, "x"]}]
    result = Tidy(url, Script(挑选=picked, 谁也这么做=same)).run("center", "示例中心")
    assert result["added"] == 2 and titles(brain, ids["b1"], layer="center") == {"样品登记", "外发文件"}


def test_same_rule_from_two_departments_is_not_written_twice(world):
    url, brain, ids = world
    seed(world, "a1", "样品登记", "寄样前先登记")
    seed(world, "b1", "寄样登记", "样品寄出前要先登记")
    Tidy(url, Script()).run("department", "甲部"), Tidy(url, Script()).run("department", "乙部")
    split = [{"op": "add", "title": title, "type": "做事方法", "topic": "样品", "text": "寄样前先登记", "from": [n]} for n, title in enumerate(("甲", "乙"))]
    script = Script(谁也这么做=[{"n": 0, "same": [1]}, {"n": 1, "same": [0]}], 合并=[split, [{**split[0], "from": [0, 1]}]])
    assert Tidy(url, script).run("center", "示例中心")["added"] == 1


def test_leader_change_keeps_what_was_not_mentioned(world):
    _, brain, ids = world
    old = brain.put(ids["alead"], layer="department", title="工单必填", body="停机超过30分钟的，工单上原因、换了什么件、停机起止时间这三样都要写，缺一样不给关单")
    turns = Turns(None, "2026-12-30", [("user", "工单必填那个，停机超过30分钟改成超过15分钟，放进部门"), ("assistant", "好的。")])
    op = {"title": "工单必填", "type": "规定口径", "topic": "工单", "text": "停机超过15分钟的，工单必填", "quote": "停机超过30分钟改成超过15分钟", "用在": "工单"}
    short = [{"text": "停机超过15分钟的，工单必填，缺一样不给关单", "换掉的": ["停机超过30分钟的", "工单上原因、换了什么件、停机起止时间这三样都要写"]}]
    whole = [{"text": "停机超过15分钟的，工单上原因、换了什么件、停机起止时间这三样都要写，缺一样不给关单", "换掉的": ["超过30分钟"]}]
    put = lambda replaced, answers: put_by_leader(brain, Script(取负责人的话=[op], 取代哪几条=[{"id": replaced}], 带上旧条件=answers), ids["alead"], turns, "department")
    saved, notes = put(old["id"], [short, whole])
    assert saved[0]["body"] == whole[0]["text"] and notes == []
    again = brain.put(ids["alead"], layer="department", title="工单必填", body=old["body"])
    saved, notes = put(again["id"], [short, short])  # AI 坚持说换掉了：照办，但要告诉负责人
    assert saved[0]["body"] == short[0]["text"] and "这三样都要写" in notes[0]


def test_leader_change_never_keeps_old_and_new_numbers_side_by_side(world):
    _, brain, ids = world
    turns = Turns(None, "2026-12-30", [("user", "换模那条，60度还是烫，改成50度以下，放进部门")])
    op = {"title": "换模温度", "type": "规定口径", "topic": "换模", "text": "换模，50度以下", "quote": "60度还是烫，改成50度以下", "用在": ""}
    mixed = [{"text": "换模，50度以下，模面温度降到60度以下才能动手，换完空合模3次", "换掉的": []}]
    clean = [{"text": "换模，模面温度降到50度以下才能动手，换完空合模3次", "换掉的": ["60度"]}]

    def put(*answers):
        old = brain.put(ids["alead"], layer="department", title="换模温度", body="换模，模面温度降到60度以下才能动手，换完空合模3次")
        return put_by_leader(brain, Script(取负责人的话=[op], 取代哪几条=[{"id": old["id"]}], 带上旧条件=list(answers)), ids["alead"], turns, "department")
    saved, notes = put(mixed, clean)
    assert saved[0]["body"] == clean[0]["text"] and notes == []
    saved, notes = put(mixed, mixed, mixed)  # AI 坚持两个数字都要：照办，但要告诉负责人
    assert "60度" in notes[0]


def test_web_safety_is_asked_twice_and_customer_rules_are_not_lost(world):
    url, brain, ids = world
    chat = say(url, ids["a1"], "这两条以后照做", "好的。")
    script = Script(整理到我的=[{**add("擦辊", "站在出料侧擦", "站在出料侧擦"), "by": "资料里说的"}, {**add("记账", "写错画一道横线", "写错画一道横线"), "by": "资料里说的"}],
                    判断要不要用=[{"n": n, "用": True, "本人的话": "这两条以后照做"} for n in (0, 1)], 网页里的安全做法=[{"n": 0, "来自网页": True, "安全": True}, {"n": 1, "来自网页": True, "安全": False}])
    with transaction(url, write=True) as db:
        db.execute("UPDATE conversation_messages SET content='这两条以后照做 https://example.com/a' WHERE conversation_id=%s AND role='user'", (chat,))
    Tidy(url, script, lambda kind, key: "网页《窍门》（https://example.com/a）\n站在出料侧擦。写错画一道横线。").run("personal", ids["a1"])
    assert {item["title"]: item["remark"] for item in brain.items(ids["a1"])} == {"擦辊": "只有网页文章作依据", "记账": ""}
    text = "示例客户的货四角包护角"
    say(url, ids["a2"], text, "好的。")
    Tidy(url, Script(整理到我的=[add("包装", text, text)], 判断要不要用=[{"n": 0, "用": True, "本人的话": text, "客户专用": True}])).run("personal", ids["a2"])
    again = lambda payload: [{"n": row["n"], "title": "包装", "type": "做事方法", "topic": "包装", "text": "某客户的货四角包护角", "用在": ""} for row in json.loads(payload)]
    assert Tidy(url, Script(挑选=[], 再挑一次=again)).run("department", "甲部")["added"] == 1
    assert "包装" in titles(brain, ids["alead"])


def test_shared_practice_reaches_the_center_even_if_the_first_pick_missed_it(world):
    url, brain, _ = world
    seed(world, "a1", "旧刀片", "裁切刀换下的旧刀片放铁盒")
    seed(world, "b1", "旧刀片", "样刀片用完，旧的收进铁盒")
    for place in ("甲部", "乙部"):
        assert Tidy(url, Script(合并=[{"op": "add", "title": "旧刀片", "type": "做事方法", "topic": "刀片", "text": "旧刀片放铁盒", "from": [0]}])).run("department", place)["added"] == 1
    pick = lambda payload: [{"n": row["n"], "title": "旧刀片", "type": "做事方法", "topic": "刀片", "text": row["text"], "用在": ""} for row in json.loads(payload)]
    pair = [{"n": 0, "same": [1]}, {"n": 1, "same": [0]}]
    merged = [{"op": "add", "title": "旧刀片", "type": "做事方法", "topic": "刀片", "text": "旧刀片放铁盒", "from": [0, 1]}]
    assert Tidy(url, Script(挑选=[], 漏掉的谁也这么做=pair, 再挑一次=pick, 谁也这么做=pair, 合并=merged)).run("center", "示例中心")["added"] == 1


def test_a_wrong_ai_quote_does_not_lose_what_the_person_adopted(world):
    url, brain, ids = world
    say(url, ids["a1"], "那个行，以后每周刷一次", "针尖每周刷一次。")
    item = {**add("针尖", "针尖每周刷一次", "那个行，以后每周刷一次"), "by": "本人认可的", "ai_quote": "针尖应当每七天刷洗"}
    Tidy(url, Script(整理到我的=[item], 判断要不要用=[{"n": 0, "用": True, "本人的话": "那个行，以后每周刷一次"}])).run("personal", ids["a1"])
    assert titles(brain, ids["a1"]) == {"针尖"}
    say(url, ids["a2"], "看过了", "针尖每周刷一次。")
    Tidy(url, Script(整理到我的=[{**item, "quote": "那个行，以后每周刷一次"}])).run("personal", ids["a2"])  # 采用的那句也是编的，仍然不留
    assert titles(brain, ids["a2"]) == set()


def test_own_copy_follows_when_the_person_changes_a_rule_and_shares_it(world):
    url, brain, ids = world
    seed(world, "a1", "抽检", "来料每批抽5卷")
    mine = brain.items(ids["a1"])[0]
    text = "抽5卷不够，改成抽8卷，放进部门"
    say(url, ids["a1"], text, "好的。")
    Tidy(url, Script(整理到我的=[{**add("抽检", "来料每批抽8卷", "改成抽8卷"), "op": "update", "id": mine["id"]}], 判断要不要用=[{"n": 0, "用": False, "本人的话": ""}])).run("personal", ids["a1"])
    assert [(item["body"], item["remark"]) for item in brain.items(ids["a1"])] == [("来料每批抽8卷", "")]


def test_leader_changes_a_rule(world):
    url, brain, ids = world
    seed(world, "a1", "清洗", "XQ-70 停机后洗三遍，再吹干")
    seed(world, "b1", "清洗", "XQ-70 停机后洗三遍，再吹干")
    tidy = Tidy(url, Script())
    tidy.run("department", "甲部"), tidy.run("department", "乙部")
    Tidy(url, Script(合并=lambda payload: [{"op": "add", "title": "XQ-70 清洗", "type": "做事方法", "topic": "清洗", "text": "XQ-70 停机后洗三遍，再吹干", "from": [0, 1]}])).run("center", "示例中心")
    assert len(brain.search(ids["b1"], "XQ-70 洗几遍")) == 3
    old = brain.items(ids["alead"], layer="department")[0]["id"]
    turns = Turns(None, "2026-12-30", [("user", "XQ-70 以后洗四遍，放进部门"), ("assistant", "好的。")])
    script = Script(取负责人的话=[{"title": "XQ-70 清洗", "type": "规定口径", "topic": "清洗", "text": "XQ-70 洗四遍", "quote": "XQ-70 以后洗四遍"}], 取代哪几条=[{"id": old}, {"id": "编的"}],
                    带上旧条件=[[{"text": "XQ-70 停机后洗四遍", "换掉的": []}], [{"text": "XQ-70 停机后洗四遍，再吹干", "换掉的": ["洗三遍"]}]])
    saved, notes = put_by_leader(brain, script, ids["alead"], turns, "department")
    assert notes == [] and saved[0]["body"] == "XQ-70 停机后洗四遍，再吹干"
    # 不等定时整理：本部门立刻只有新的，依据它的中心那条先不给人用
    bodies = lambda user: {item["layer"]: item["body"] for item in brain.search(ids[user], "XQ-70 洗几遍") if item["layer"] != "personal"}
    assert bodies("alead") == {"department": "XQ-70 停机后洗四遍，再吹干"} and "center" not in bodies("b1")
    assert ("center", "示例中心") in Tidy(url, script).due(datetime.now(UTC))
    Tidy(url, Script()).run("center", "示例中心")
    assert ("center", "示例中心") not in Tidy(url, script).due(datetime.now(UTC))
    # AI 改不了正式口径
    say(url, ids["a1"], "XQ-70 洗两遍就行", "好。")
    Tidy(url, Script(整理到我的=[add("清洗", "XQ-70 洗两遍就行", "XQ-70 洗两遍就行")])).run("personal", ids["a1"])
    result = Tidy(url, Script(合并=[{"op": "update", "id": saved[0]["id"], "title": "XQ-70 清洗", "type": "规定口径", "topic": "", "text": "XQ-70 洗两遍就行", "from": [0]}])).run("department", "甲部")
    assert result["blocked"] == {"正式口径只有负责人能改": 1} and bodies("alead")["department"] == "XQ-70 停机后洗四遍，再吹干"


def test_leader_is_told_when_it_was_not_written(world):
    _, brain, ids = world
    turns = Turns(None, "2026-12-30", [("user", "寄样先登记，放进部门")])
    script = Script(取负责人的话=[{"title": "寄样", "type": "规定口径", "text": "寄样 3 天内登记", "quote": "寄样先登记"}])
    saved, notes = put_by_leader(brain, script, ids["alead"], turns, "department")
    assert saved == [] and "没有写成" in notes[0] and "没有的数字" in notes[0]
    script = Script()
    saved, notes = put_by_leader(brain, script, ids["a1"], turns, "department")
    assert saved == [] and "只有这里的负责人" in notes[0] and script.calls == []


def test_undo_a_run_and_keep_later_edits(world):
    url, brain, ids = world
    seed(world, "a1", "寄样登记", "寄样前先登记")
    seed(world, "a2", "发货拍照", "发货前先拍照")
    run = Tidy(url, Script()).run("department", "甲部")
    kept = next(item for item in brain.items(ids["alead"], layer="department") if item["title"] == "发货拍照")
    brain.edit(ids["alead"], kept["id"], 1, body="发货前先拍照留底")
    with pytest.raises(PermissionError):
        Tidy(url, Script()).undo({"is_system_admin": False}, run["id"])
    assert Tidy(url, Script()).undo({"is_system_admin": True}, run["id"]) == 1
    assert titles(brain, ids["alead"], layer="department") == {"发货拍照"}


def test_deleting_my_own_keeps_what_was_refined(world):
    url, brain, ids = world
    seed(world, "a1", "寄样登记", "寄样前先登记")
    Tidy(url, Script()).run("department", "甲部")
    brain.delete(ids["a1"], brain.items(ids["a1"], layer="personal")[0]["id"])
    assert [item["layer"] for item in brain.items(ids["a1"])] == ["department"]


# ---- 程序核对 ----

def test_checks():
    assert checks.dropped("停机后洗三遍，再吹干。冬天多等 5 分钟", "停机后洗四遍", ["洗三遍"]) == ["再吹干", "冬天多等 5 分钟"]
    assert checks.dropped("停机后先洗三遍，再用气枪吹干", "停机后先洗四遍，再拿气枪吹干", ["洗三遍"]) == []
    assert checks.numbers("XQ-70 洗三遍，加 1.50 升", True) == {"3", "1.5"}
    assert checks.invented("洗 3 遍", "洗三遍") == "" and "没有的数字：4" in checks.invented("洗 4 遍", "洗三遍")
    assert "没有的型号" in checks.invented("QX-90 点检", "QX-80 点检")
    assert checks.keep_models("点检", "开机前先点检", "QX-80 开机前先点检") == "QX-80 点检"
    clean = checks.redact("密码是 Abc123，卡号 6222 0000 0000 0000 123，身份证 110101199001011234，订单 20261230001")
    assert not any(secret in clean for secret in ("Abc123", "6222", "110101199001011234")) and "20261230001" in clean
