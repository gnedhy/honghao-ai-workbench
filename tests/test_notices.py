"""铃铛里的通知：各人只看到和自己有关的，看过、撤销只管自己的，处理完就没了。姓名和内容都是虚构的。"""
from api.airesults_review import ModelClient
from api.postgres import transaction
from tests.helpers import authenticated_client
from tests.test_ai_runtime import controlled, endpoint, ended  # noqa: F401
from tests.test_ai_workspace import login, submit
from tests.test_chat_work import hand, run_of, works
from tests.test_work_management import BASE, save, settings, staff, task, user_id


def bell(client, kind=None):
    return [row for row in client.get("/api/notices").json() if kind in (None, row["kind"])]


def mark(client, rows, seen=True):
    return client.post("/api/notices/seen", json={"ids": [row["id"] for row in rows], "seen": seen}).json()


def revision(client, key="wm-1"):
    return next({"id": row["id"], "revision": row["revision"]} for row in client.get(f"{BASE}/state").json()["tasks"] if row["id"] == key)


def test_team_work_tells_the_right_person_and_clears_when_handled(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        lead = staff(admin, config, "lead", 3, "市场部", "市场部")
        lin, chen = staff(admin, config, "lin", 2, "一组"), staff(admin, config, "chen", 2, "二组")
        assert [bell(client) for client in (lead, lin, chen)] == [[], [], []]
        assert save(lead, [task(title="问清尺寸", owner_id=user_id(lin))]).status_code == 200
        [told] = bell(lin)
        assert told["text"] == "lead安排给你「问清尺寸」" and not told["todo"] and not told["seen"] and told["target"]["task"] == "wm-1"
        assert bell(lead) == bell(chen) == []

        # 看过的留在「以前的」里，撤销就变回没看过
        assert mark(lin, [told])[0]["seen"] and not mark(lin, [told], False)[0]["seen"]

        mine = task(title="问清尺寸", owner_id=user_id(lin), stage="待验收")
        assert save(lin, [mine], [revision(lin)]).status_code == 200
        [ask] = bell(lead)
        assert ask["text"] == "lin交了「问清尺寸」，等你验收" and ask["todo"] and ask["action"] == "验收"
        assert mark(lead, [ask])[0]["seen"]  # 看过了也还在，等着验收
        assert bell(lin) == [] and bell(chen) == []

        assert save(lead, [{**mine, "stage": "处理中", "return_reason": "少了高度"}], [revision(lead)]).status_code == 200
        assert bell(lead) == []
        assert [row["text"] for row in bell(lin)] == ["lead退回了「问清尺寸」", "lead安排给你「问清尺寸」"]
        # 再交一次是新的一条
        assert save(lin, [mine], [revision(lin)]).status_code == 200
        [again] = bell(lead)
        assert again["id"] != ask["id"] and not again["seen"]
        assert save(lead, [{**mine, "stage": "已完成"}], [revision(lead)]).status_code == 200
        assert bell(lead) == [] and [row["text"] for row in bell(lin)] == ["「问清尺寸」验收通过了"]

        # 第一次打开以前的事都算看过；停用的工作台不出现
        with transaction(config.database_url, write=True) as db:
            db.execute("DELETE FROM notice_seen")
        assert [row["seen"] for row in bell(lin)] == [True]
        config.workbench_modes["workmanagement"] = "off"
        assert bell(lin) == []


def test_replies_and_ai_work_belong_to_their_owner(controlled):
    app, client, _, _ = controlled
    assert bell(client) == []
    first = submit(client, mode="chat", content="hello")
    client.post(endpoint(first), json={}); ended(client, endpoint(first))
    chat = first["conversation"]["id"]
    [reply] = bell(client, "chat")
    assert reply["target"]["conversation"] == chat and reply["text"].endswith("回复好了") and not reply["todo"]
    assert mark(client, [reply]) == []  # 点开过的聊天不再列出来
    piece = hand(client, chat, "write a plan")[0].json()["work"]
    client.post(run_of(piece), json={}); ended(client, run_of(piece))
    [done] = bell(client)
    assert (done["kind"], done["todo"], done["action"], done["target"]["conversation"]) == ("task", True, "验收", chat)
    login(client, "bob")
    assert bell(client) == []
    login(client, "alice")
    row = works(client, chat)[0]
    assert client.post(f"/api/tasks/{row['task']['id']}/acceptance", json={"revision": row["task"]["revision"], "run_id": row["run"]["id"]}).status_code == 200
    assert bell(client) == []
    app.module_modes["chat"] = "off"
    assert client.get("/api/notices").json() == []


def test_a_sentence_becomes_arrangements_with_people_matched(tmp_path, monkeypatch):
    config = settings(tmp_path)
    said = {}
    monkeypatch.setattr(ModelClient, "ask", lambda self, actor, prompt, content, name, schema, **limits: said.update(prompt=prompt) or {"kind": "arrange", "items": said["items"]})
    row = lambda owner, **extra: {"title": "问清尺寸", "owner": owner, "due": "2027-01-01", "note": "", "project": "", "priority": "", **extra}
    with authenticated_client(config) as admin:
        def ask(client, *items, page="team"):
            said["items"] = list(items)
            return client.post("/api/conversation-work/sort", json={"text": "让小林问清尺寸", "page": page})

        lead = staff(admin, config, "lead", 3, "市场部", "市场部")
        lin, wang, li, away = (staff(admin, config, key, 2, where) for key, where in (("lin", "一组"), ("wang", "一组"), ("li", "二组"), ("away", "售后部")))
        with transaction(config.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET ai_enabled=1")
            for key, name in (("lin", "林小一"), ("wang", "王大文"), ("li", "王二文"), ("away", "林远方")):
                db.execute("UPDATE identity_users SET display_name=%s WHERE username=%s", (name, key))
        assert lead.post(f"{BASE}/projects", json={"name": "仓储改造", "start": "2026-12-07", "end": "2026-12-31"}).status_code in (200, 201)
        found = ask(lead, row("小林", project="仓储"), row("小王", due="随便"), row("我"), row("王二文"), row("老赵"), "坏的", row("AI")).json()
        rows = found["items"]
        assert found["kind"] == "arrange" and "arrange" in said["prompt"] and "团队工作" in said["prompt"]
        # 别的部门也有姓林的，不归这位管，不算重名
        assert rows[0]["owner_id"] == user_id(lin) and rows[0]["project_id"] and rows[0]["due"] == "2027-01-01"
        assert rows[1]["owner_id"] is None and set(rows[1]["likely"]) == {user_id(wang), user_id(li)} and rows[1]["due"] is None
        assert rows[2]["owner_id"] == user_id(lead) and rows[3]["owner_id"] == user_id(li)
        assert rows[4]["owner_id"] is None and rows[4]["said"] == "老赵" and rows[4]["likely"] == []
        assert len(rows) == 6 and rows[5]["owner_id"] is None  # 没有 AI 工作权限，不能交给 AI
        # 一线只能安排自己
        # 说要让别人做，就先记在自己名下，写明要找谁、为什么没派出去
        held = ask(lin, row("王大文"), row("老赵"), row("我")).json()["items"]
        assert [item["owner_id"] for item in held] == [user_id(lin)] * 3 and [item["missed"] for item in held] == ["no", "none", ""]
        assert [item["title"] for item in held] == ["请王大文问清尺寸", "请老赵问清尺寸", "问清尺寸"]
        assert [rows[place]["missed"] for place in (0, 1, 4)] == ["", "", "none"]
        assert ask(lin, row("小王"), row("我")).json()["items"][0]["likely"] == [] and ask(away, row("我")).json()["items"][0]["owner_id"] == user_id(away)
        # 要别人做、没说是谁：管人的自己选，一线就是自己
        assert [ask(who, row("?")).json()["items"][0]["owner_id"] for who in (lead, lin)] == [None, user_id(lin)]
        assert ask(lead, row("?")).json()["items"][0]["missed"] == ""
        assert ask(lead).json()["kind"] == "ask"
        with transaction(config.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET ai_enabled=0")
        assert ask(lead, row("我")).status_code == 403


def test_project_is_recognised_when_only_mentioned():
    from api.work_management_arrange import which
    projects = [{"id": "a", "name": "展厅 Work OS"}, {"id": "b", "name": "展厅"}, {"id": "c", "name": "官网改版"}, {"id": "d", "name": "官网改版二期"}]
    assert which("", "跟进展厅 work os首个演示的落地", projects) == "a"  # 没说属于哪个项目，只是提到；空格大小写不算
    assert which("官网改版", "", projects) == "c" and which("展厅workos", "", projects) == "a"
    assert which("", "把官网改版二期的首页定了", projects) == "d"  # 名字套名字时取长的
    assert which("", "官网改版和展厅 Work OS 各写一份", projects) is None  # 说了两个，让人选
    assert which("", "去展厅搬椅子", projects) is None and which("", "约客户吃饭", projects) is None
