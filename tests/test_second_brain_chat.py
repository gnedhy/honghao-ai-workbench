"""第二大脑接到聊天、定时和接口。人、部门和口径全是编的，AI 的回答用固定脚本代替。"""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from api import second_brain_chat as brain_chat
from api.identity import IdentityStore
from api.postgres import transaction
from api.second_brain import SecondBrain
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401
from tests.test_ai_workspace import login, submit
from tests.test_second_brain import Script, add, say, seed, titles, world  # noqa: F401


def runtime_of(url):
    return SimpleNamespace(settings=SimpleNamespace(database_url=url, data_dir=Path("."), module_modes={"knowledge": "active"}))


def use(monkeypatch, script):
    """记下每次用谁的名义去问。"""
    actors = []
    monkeypatch.setattr(brain_chat.Model, "asker", lambda self, actor, seconds: actors.append(actor) or script)
    return actors


@pytest.fixture
def office(world):
    url, brain, ids = world

    def ask(user, *lines, read_only=False, **arguments):
        chat = say(url, ids[user], *lines)
        return brain_chat.execute(runtime_of(url), {"owner_id": ids[user], "conversation_id": chat}, arguments, read_only=read_only)
    return SimpleNamespace(url=url, brain=brain, ids=ids, ask=ask, world=world)


def test_lookup_only_uses_what_the_person_may_see(office):
    office.brain.put(office.ids["alead"], layer="department", title="甲部寄样", body="寄样前先登记")
    office.brain.put(office.ids["boss"], layer="department", place="乙部", title="乙部寄样", body="寄样前先拍照")
    ok, text, found, shared = office.ask("a1", "寄样要做什么", question="寄样 登记")
    assert ok and shared and [row["title"] for row in found] == ["甲部寄样"]
    assert "《甲部寄样》（甲部，正式口径" in text and "拍照" not in text and "虚构alead" not in text
    assert office.ask("b1", "寄样", question="登记")[1] == office.ask("b1", "寄样", question="根本没有的事")[1]  # 别的部门有没有，看不出来
    assert office.ask("off", "寄样", question="寄样")[0] is False and office.ask("a1", "寄样", question=" ")[0] is False


def test_own_items_stay_out_when_memory_use_is_off(office):
    seed(office.world, "a1", "寄样登记", "寄样前先登记")
    ok, _, found, shared = office.ask("a1", "寄样", question="寄样登记")
    assert ok and len(found) == 1 and not shared  # 只有自己的，不影响联网
    with transaction(office.url, write=True) as db:
        db.execute("INSERT INTO personalizations(owner_id,memory_use) VALUES(%s,false) ON CONFLICT(owner_id) DO UPDATE SET memory_use=false", (office.ids["a1"],))
    assert office.ask("a1", "寄样", question="寄样登记")[2] == []


def test_leader_puts_a_rule_in_by_saying_so(office, monkeypatch):
    said = "寄样以后都要先登记再发，这条放进部门"
    script = Script(取负责人的话=[{"title": "寄样登记", "type": "规定口径", "topic": "样品", "text": "寄样都要先登记再发", "quote": "寄样以后都要先登记再发"}])
    actors = use(monkeypatch, script)
    ok, text, found, _ = office.ask("alead", said, put={"layer": "department", "said": said})
    assert ok and "已放进甲部" in text and found[0]["place"] == "甲部" and actors == [office.ids["alead"]]
    assert titles(office.brain, office.ids["a2"]) == {"寄样登记"}
    calls = len(script.calls)
    # 一线说了不算；原话不是本人说的、只是问一句、计划模式、点了没有的部门：都不写，也不去问 AI
    for user, line, more, reason in (("a2", said, {}, "只有这里的负责人"), ("alead", "寄样要登记吗", {}, "没找到用户说要放进去的原话"),
                                     ("alead", said, {"read_only": True}, "只读"), ("fin", said, {}, "只有这里的负责人")):
        ok, text, found, _ = office.ask(user, line, put={"layer": "department", "said": said}, **more)
        assert not ok and not found and reason in text, text
    assert "没有叫" in office.ask("alead", said, put={"layer": "department", "place": "不存在部", "said": said})[1]
    assert "只有这里的负责人" in office.ask("alead", said, put={"layer": "department", "place": "乙部", "said": said})[1]
    assert "只有这里的负责人" in office.ask("alead", said, put={"layer": "company", "said": said})[1]
    # AI 自己转述的不算原话
    assert "没找到用户" in office.ask("alead", "寄样怎么做", said, put={"layer": "department", "said": said})[1]
    assert len(script.calls) == calls and len(office.brain.items(office.ids["boss"])) == 1


def test_put_says_so_when_the_model_does_not_answer(office, monkeypatch):
    def broken(*_):
        raise brain_chat.NoAnswer("x")
    use(monkeypatch, broken)
    said = "寄样都要先登记，放进部门"
    ok, text, found, _ = office.ask("alead", said, put={"layer": "department", "said": said})
    assert not ok and "没有写完" in text and not found and office.brain.items(office.ids["boss"]) == []


def test_chat_run_offers_the_tool_only_when_open(controlled):
    settings, client, users, _ = controlled
    login(client, "alice")
    actor = users[0]["id"]

    def chat():
        path = endpoint(submit(client, content='H07_BRAIN {"question":"寄样"}', mode="chat"))
        assert client.post(path, json={}).status_code == 200
        return ended(client, path)
    assert chat()["status"] != "completed"  # 总开关没开
    settings.module_modes["knowledge"] = "active"
    assert chat()["status"] != "completed"  # 这个人没开通
    with transaction(settings.database_url, write=True) as db:
        db.execute("INSERT INTO identity_user_scopes(user_id,scope_id,access_level) VALUES(%s,'knowledge',4) ON CONFLICT(user_id,scope_id) DO UPDATE SET access_level=4", (actor,))
    SecondBrain(settings.database_url).put(actor, layer="company", title="寄样登记", body="寄样前先登记")
    run = chat()
    assert run["status"] == "completed", run["stop_reason"]
    with transaction(settings.database_url) as db:
        events = [row[0] for row in db.execute("SELECT payload FROM ai_run_events WHERE run_id=%s ORDER BY seq", (run["id"],)).fetchall()]
    assert [row["title"] for event in events for row in event.get("knowledge_found", [])] == ["寄样登记"]
    assert [event["progress"]["text"] for event in events if (event.get("progress") or {}).get("id") == "brain-brain-1"] == ["正在查第二大脑", "已查第二大脑"]


def test_api_follows_the_same_permissions(controlled):
    settings, client, users, _ = controlled
    login(client, "alice")
    assert client.get("/api/second-brain/items").status_code == 404
    settings.module_modes["knowledge"] = "active"
    assert client.get("/api/second-brain/items").status_code == 403
    with transaction(settings.database_url, write=True) as db:
        for user, level in zip(users, (4, 2)):
            db.execute("INSERT INTO identity_user_scopes(user_id,scope_id,access_level) VALUES(%s,'knowledge',%s) ON CONFLICT(user_id,scope_id) DO UPDATE SET access_level=EXCLUDED.access_level", (user["id"], level))
    item = SecondBrain(settings.database_url).put(users[0]["id"], layer="company", title="寄样登记", body="寄样前先登记")
    path = f"/api/second-brain/items/{item['id']}"
    changed = client.patch(path, json={"version": 1, "body": "寄样前先登记再拍照", "reason": "补一步"})
    assert changed.status_code == 200 and changed.json()["version"] == 2 and len(changed.json()["history"]) == 2
    assert client.patch(path, json={"version": 1, "body": "旧页面"}).status_code == 409
    assert client.patch(path, json={"version": 2, "status": "乱写"}).status_code == 422
    pinned = client.patch(path, json={"version": 2, "pinned": True})
    assert pinned.status_code == 200 and (pinned.json()["pinned"], pinned.json()["unpinned"], pinned.json()["version"]) == (True, None, 2), pinned.text
    assert client.patch(path, json={"version": 2, "pinned": False}).json()["pinned"] is False and client.get("/api/second-brain/links").json() == []
    assert client.delete(path).status_code == 403  # 上层只能停用
    assert client.put("/api/second-brain/schedule/department", json={"every_days": 2, "hour": 23}).status_code == 403
    login(client, "bob")
    assert [row["title"] for row in client.get("/api/second-brain/items", params={"q": "拍照"}).json()] == ["寄样登记"]
    assert client.patch(path, json={"version": 2, "status": "stopped"}).status_code == 403
    assert client.get("/api/second-brain/items/none").status_code == 404
    assert client.get("/api/second-brain/schedule").json()["department"]["every_days"] == 3


def test_night_round_goes_from_the_bottom_up(office, monkeypatch):
    url, ids = office.url, office.ids
    monkeypatch.setattr(brain_chat, "at_night", lambda: False)  # 连线另测
    admin = IdentityStore(url).create_user(username="root", display_name="虚构管理员", department=None, password="Test-Password-2026", is_system_admin=True)["id"]
    with transaction(url, write=True) as db:
        db.execute("UPDATE identity_users SET access_level=5 WHERE id=%s", (admin,))
    text = "寄样前先登记再发出去"
    say(url, ids["a1"], text, "好的。")
    with transaction(url, write=True) as db:  # 当成两天前聊的，今晚都到点了
        db.execute("UPDATE conversation_messages SET created_at=(now()-interval '2 days')::text")
    script = Script(整理到我的=[add("寄样登记", text, text)])
    actors = use(monkeypatch, script)
    keeper = brain_chat.Keeper(runtime_of(url).settings, runtime_of(url))
    keeper.round()
    assert titles(office.brain, ids["a1"]) == {"寄样登记"} and actors == [ids["a1"]]
    with transaction(url, write=True) as db:
        db.execute("UPDATE second_brain_versions SET created_at=now()-interval '2 days'")
        db.execute("UPDATE second_brain_runs SET finished_at=now()-interval '2 days' WHERE status='succeeded'")
    keeper.round()
    assert titles(office.brain, ids["a2"]) == {"寄样登记"} and actors[1:] == [admin]  # 部门的算管理员的用量
    keeper.round()
    assert len(actors) == 2  # 没有新内容，不再花钱


def test_model_retries_bad_answers_and_settles_cost(monkeypatch):
    log, answers = [], ["不是 JSON", OSError("断了"), '好的：[{"n": 1}] 完']
    control = SimpleNamespace(
        selection=lambda actor, model, effort: {"key_version": 1, "effort": effort, "prices": {}, "price_revision": 1}, read_key=lambda version, fallback: "synthetic",
        begin_request=lambda actor, run, model, purpose, *rest, **more: log.append((actor, purpose)) or len(log), settle_request=lambda usage, value: log.append(("结清", value)),
        mark_unknown=lambda usage: log.append(("未知", usage)), void_request=lambda usage: log.append(("作废", usage)))

    class Connection:
        def __init__(self, host, **options): assert host == "api.deepseek.com"
        def connect(self): pass
        def request(self, method, path, body, headers): self.answer = answers.pop(0)
        def close(self): pass
        def getresponse(self):
            if isinstance(self.answer, Exception): raise self.answer
            body = {"usage": {"total_tokens": 3}, "output": [{"type": "message", "content": [{"type": "output_text", "text": self.answer}]}]}
            return SimpleNamespace(status=200, read=lambda: json.dumps(body).encode())
    monkeypatch.setattr(brain_chat.http.client, "HTTPSConnection", Connection)
    model = brain_chat.Model(SimpleNamespace(control=control, inspect_configuration=lambda: ({}, None)))
    assert model.asker("someone", 5)("规则", "内容", "一步") == [{"n": 1}] and not answers
    assert log.count(("someone", "memory")) == 3 and sum(row[0] == "结清" for row in log) == 2
    answers += ["坏的"] * 3
    with pytest.raises(brain_chat.NoAnswer):
        model.asker("someone", 5)("规则", "内容", "一步")


def test_rollback_gives_old_levels_back(world):
    """迁移把旧级别归到一线；照文件里写的回滚做，每个人回到原来的级别。"""
    url, _, ids = world
    text = Path("api/migrations/postgresql/0096_second_brain.sql").read_text(encoding="utf-8")
    back = [line[2:].strip() for line in text.splitlines() if line.startswith("--   ")]
    keep, lower = (next(line for line in text.splitlines() if line.startswith(start)) for start in ("INSERT INTO second_brain_old_levels", "UPDATE identity_user_scopes"))
    levels = "SELECT user_id,access_level FROM identity_user_scopes WHERE scope_id='knowledge' ORDER BY user_id"
    with transaction(url, write=True) as db:
        before = db.execute(levels).fetchall()
        db.execute(keep), db.execute(lower)
        assert {row[1] for row in db.execute(levels).fetchall()} == {2} != {row[1] for row in before}
        for line in back[:1]:
            db.execute(line)
        assert db.execute(levels).fetchall() == before
    assert back[1].startswith("DROP TABLE second_brain_old_levels")
