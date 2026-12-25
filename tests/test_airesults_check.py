"""开始核实：挑收件人、改写成问同事的话、试发和发出。姓名都是虚构的，模型和企业微信用替身。"""
import io
from datetime import UTC, datetime

import httpx
from PIL import Image

from api import airesults_review as review
from api import postgres, wecom
from api.airesults_check import OWN_ASKS, OWN_OTHER_ASK, WHO, CheckDesk, whom
from tests.helpers import authenticated_client
from tests.test_airesults import BASE, FakeMessages, clock, member, settings  # noqa: F401
from tests.test_airesults_review import answer, model, rules, submit  # noqa: F401

MEMBERS = [{"userid": userid, "name": name, "department": department} for userid, name, department in
           [("he", "何川", "研发部"), ("zhen", "甄一", "总经办"), ("ming", "甄一鸣", "财务部"), ("bai", "白露", "研发部"), ("lu", "白露", "财务部"), ("chen", "陈一", "研发部")]]
UNITS = [{"id": key, "name": name, "path": name} for key, name in [("d1", "研发部"), ("d2", "市场部"), ("d3", "研发")]]


def test_people_and_departments_are_read_from_the_question():
    def pick(text, owner="chen"):
        found = whom(text, MEMBERS, UNITS, owner)
        return found["userids"], found["department_ids"], [one["name"] for one in found["same"]], found["fallback"]

    assert pick("向研发工程师何川、技术员甄一鸣及市场部核实：研发部有没有用过。") == (["he", "ming"], ["d2"], [], False)
    assert pick("找研发部配方工程师何川确认，市场部是否收到。") == (["he"], [], [], False)  # 部门只是说明这个人在哪
    assert pick("向研发部、市场部何川核实") == (["he"], ["d1"], [], False)
    assert pick("核实有没有用过，可以问甄一") == (["zhen"], [], [], False)
    assert pick("找白露核实") == ([], [], ["白露"], False)  # 重名不替人选
    assert pick("找外部客户核实") == (["chen"], [], [], True) and pick("", None) == ([], [], [], False)


def test_check_is_written_tested_and_sent(settings, clock, model, monkeypatch):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    model.answers = {"来料登记": answer(verify="向章三及财务部核实：有没有用过。")}
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge, second = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲"), member(admin, settings, "judge2", 3, "评审乙")
        admin.post(f"{BASE}/periods")
        one = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path = f"{BASE}/reviews/{one}/check"

        # 只有本期评审人能发起；打开时先选上原话里提到的人和部门。
        assert staff.get(path).status_code == 403
        info = judge.get(path).json()
        finance = next(unit["id"] for unit in info["departments"] if unit["name"] == "财务部")
        assert info["can_send"] and info["text"] == "" and info["lead"] == "《来料登记》（陈一提报）"
        assert info["pick"] == {"userids": ["zhang"], "department_ids": [finance], "same": [], "fallback": False}

        # AI 写的存下来，另一位评审人打开也是这一版；写不出来时说明原因。
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: model.calls.append((name, content[0]["text"])) or {"text": "想了解一下，这个你们用过吗？谢谢。"})
        assert judge.post(f"{path}/draft", json={}).json() == {"text": "想了解一下，这个你们用过吗？谢谢。", "none": False}
        assert model.calls[-1][0] == "check" and "向章三及财务部核实" in model.calls[-1][1] and "【已经出过的】" not in model.calls[-1][1]
        judge.post(f"{path}/draft", json={"past": ["多久用一次？", " 用在哪？ "]})
        assert "【已经出过的】\n1. 多久用一次？\n2. 用在哪？" in model.calls[-1][1] and second.get(path).json()["text"].startswith("想了解一下")

        # 固定的第一句 AI 又写了一遍，去掉，免得连问两次。
        monkeypatch.setattr(model, "ask", lambda *args: {"text": "你平时用过吗？大概多久用一次？"})
        assert judge.post(f"{path}/draft", json={}).json() == {"text": "大概多久用一次？", "none": False}

        # 又写回出过的就重写一次，还一样就说明；没有别的可问时如实返回，存着的那版不动。
        assert judge.post(f"{path}/draft", json={"past": ["大概多久用一次？"]}).status_code == 409
        monkeypatch.setattr(model, "ask", lambda *args: {"text": "", "none": True})
        assert judge.post(f"{path}/draft", json={"past": ["大概多久用一次？"]}).json() == {"text": "", "none": True}
        assert judge.get(path).json()["text"] == "大概多久用一次？"

        def refuse(*args):
            raise review.ReviewFailed("模型现在太忙，稍后重试")
        monkeypatch.setattr(model, "ask", refuse)
        assert judge.post(f"{path}/draft", json={}).status_code == 409

        # 测试发的是正在改的话，标题带【测试】，不留记录。
        body = {"text": "你们用过吗？", "userids": ["zhang"], "department_ids": [finance]}
        assert judge.post(f"{path}/test", json={**body, "userids": ["deng"], "department_ids": []}).json() == {"departments": 0, "members": 1, "undelivered": []}
        assert fake.sent[-1] == ("deng", "《来料登记》（陈一提报）<br>你平时用过吗？你们用过吗？") and fake.cards[-1]["title"].startswith("【测试】")
        checks = lambda client: client.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]["review"]["checks"]  # noqa: E731
        assert checks(judge) == []

        # 正式发出留一条记录，别的评审人也看得到；没送达的标出来，一个都没送达就不算发过。
        assert judge.post(path, json={"text": " ", "userids": ["zhang"]}).status_code == 422
        assert judge.post(path, json={"text": "用过吗"}).status_code == 422 and judge.post(path, json={"text": "用过吗", "userids": ["nobody"]}).status_code == 422
        assert staff.post(path, json=body).status_code == 403
        del fake.users["li"]
        assert judge.post(path, json={**body, "userids": ["li"], "department_ids": []}).status_code == 409 and checks(judge) == []
        sent = judge.post(path, json={**body, "userids": ["zhang", "li"]})
        assert sent.status_code == 200, sent.text
        assert not fake.cards[-1]["title"].startswith("【测试】") and fake.cards[-1]["url"].endswith(f"?go=ai-results-check&id={one}")
        [check] = checks(second)
        assert (check["text"], check["sent_name"]) == ("你们用过吗？", "评审甲")
        assert [(to["kind"], to["name"], to["ok"]) for to in check["recipients"]] == [("member", "章三", True), ("member", "黎五", False), ("dept", "财务部", True)]

        # 锁定以后不能再发。
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_periods SET locked_at=now()::text WHERE id='2026-12'")
        assert judge.get(path).status_code == 409 and judge.post(path, json=body).status_code == 409


def test_replies_are_judged_and_preselected(settings, clock, model, monkeypatch):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    monkeypatch.setattr(CheckDesk, "kick", CheckDesk.drain)
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    model.answers = {"来料登记": answer(verify="向黎五及财务部核实：有没有用过。")}
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲")
        li, zhang, other = (member(admin, settings, key, 2, name) for key, name in [("li", "黎五"), ("zhang", "章三"), ("other", "外人")])
        with postgres.transaction(settings.database_url, write=True) as db:
            for key in ("li", "zhang"):
                db.execute("UPDATE identity_users SET wecom_userid=%s WHERE username=%s", (key, key))
        admin.post(f"{BASE}/periods")
        one = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{one}/check", f"{BASE}/checks/{one}"
        info = judge.get(path).json()
        finance = next(unit["id"] for unit in info["departments"] if unit["name"] == "财务部")
        review_of = lambda: judge.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]["review"]  # noqa: E731

        # 只收到测试的，能打开、能试填，不留记录；没收到的打不开。
        assert li.get(asked).status_code == 403
        judge.post(f"{path}/test", json={"text": "试一下", "userids": ["li"]})
        page = li.get(asked).json()
        assert page["sent_name"] == "评审甲" and page["sent_at"]
        assert page["test"] and page["detail"] == "试一下" and li.post(asked, json={"answer": "using"}).json()["mine"]["answer"] == "using"
        assert review_of()["replies"] == [] and li.get(asked).json()["mine"] is None

        assert judge.post(path, json={"text": "你们用过吗？", "userids": ["li"], "department_ids": [finance]}).status_code == 200
        assert other.get(asked).status_code == 403 and staff.get(asked).status_code == 403
        page = li.get(asked).json()
        assert (page["test"], page["own"], page["detail"], page["sent_name"], page["closed"]) == (False, False, "你们用过吗？", "评审甲", False)

        assert (page["form"], page["ask"]) == ("peer", "你平时用过「来料登记」吗？") and li.post(asked, json={"note": "没选"}).status_code == 422
        assert fake.cards[-1]["description"].endswith("你平时用过吗？你们用过吗？")

        # 回复以后 AI 先判断，评审人自己那份不动；部门里有一个人回复就算回复了，再次发送不再选他们。
        said = []

        def judged(actor, instructions, content, name, schema):
            said.append((name, content[0]["text"]))
            return {"verify": "used", "note": "黎五说每周用两次"}
        monkeypatch.setattr(model, "ask", judged)
        assert li.post(asked, json={"answer": "using", "note": "每周两次"}).status_code == 200
        review_now = review_of()
        assert said[-1][0] == "check_result" and "黎五" in said[-1][1] and "「在用」，说：每周两次" in said[-1][1]
        assert (review_now["check_state"], review_now["check_result"], review_now["verify"]) == ("done", {"verify": "used", "note": "黎五说每周用两次"}, "todo")
        assert [(reply["name"], reply["answer"], reply["note"], reply["own"]) for reply in review_now["replies"]] == [("黎五", "using", "每周两次", False)]
        with postgres.transaction(settings.database_url) as db:
            li_units = db.execute("SELECT department_ids FROM airesults_check_replies").fetchone()[0]
        waiting = [to["id"] for to in review_now["checks"][0]["recipients"] if not to["replied"]]
        assert waiting == ([] if finance in li_units else [finance])
        again = judge.get(path).json()
        assert again["again"] and again["pick"]["userids"] == [] and again["pick"]["department_ids"] == waiting and not again["pick"]["fallback"]

        assert "【今天】2026-12-" in said[-1][1] and "- 问同事：你平时用过吗？你们用过吗？" in said[-1][1] and "问提报人本人" not in said[-1][1]

        # 字段写错时重看一次；还不对就算没看成，不当成「看不出来」。
        for second, want in (({"verify": "used", "note": "在用"}, "done"), ({"type": "used", "note": "在用"}, "failed")):
            answers = [{"type": "used", "note": "在用"}, second]
            monkeypatch.setattr(model, "ask", lambda *args: answers.pop(0))
            li.post(asked, json={"answer": "using"})
            assert review_of()["check_state"] == want and answers == []

        # 改了再填还是一条；模型没读成时不替人选，回复还在。
        def refuse(*args):
            raise review.ReviewFailed("模型现在太忙，稍后重试")
        monkeypatch.setattr(model, "ask", refuse)
        li.post(asked, json={"answer": "used"})
        review_now = review_of()
        assert (review_now["check_state"], review_now["check_result"], len(review_now["replies"])) == ("failed", None, 1)

        # 评完以后还能看，不能再填。
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_periods SET locked_at=now()::text WHERE id='2026-12'")
        assert li.get(asked).json()["closed"] and li.post(asked, json={"answer": "using"}).status_code == 409


def test_submitter_is_asked_who_uses_it(settings, clock, model, monkeypatch):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    monkeypatch.setattr(CheckDesk, "kick", CheckDesk.drain)
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    model.answers = {"来料登记": answer(verify="找外部客户核实有没有用过。")}
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge = member(admin, settings, "zhang", 2, "章三"), member(admin, settings, "judge", 3, "评审甲")
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='zhang' WHERE username='zhang'")
        admin.post(f"{BASE}/periods")
        one = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{one}/check", f"{BASE}/checks/{one}"
        info = judge.get(path).json()
        assert info["owner"] == "zhang" and info["pick"]["userids"] == ["zhang"] and info["pick"]["fallback"]

        prompts = []
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: prompts.append((name, instructions, content[0]["text"])) or (
            {"text": "平时哪几位同事在用？"} if name == "check" else {"verify": "todo", "note": "提报人说黎五在用，还没问到黎五"}))
        judge.post(f"{path}/draft", json={"own": True})
        info = judge.get(path).json()
        assert "发给提报人本人" in prompts[-1][1] and "复用范围：部门内其他同事使用" in prompts[-1][2] and (info["text"], info["own_text"]) == ("", "平时哪几位同事在用？")

        judge.post(path, json={"text": info["own_text"], "userids": ["zhang"]})
        page = staff.get(asked).json()
        assert (page["own"], page["form"], page["ask"], page["detail"]) == (True, "own", "平时哪几位同事在用？", "") and page["who"]
        assert "用过吗" not in fake.cards[-1]["description"] and staff.post(asked, json={"answer": "using"}).status_code == 422
        staff.post(asked, json={"note": "黎五每天在用"})
        assert "章三（提报人本人）说：黎五每天在用" in prompts[-1][2]
        # 提报人说了是谁在用，再次发送就先选上那位同事。
        assert judge.get(path).json()["pick"] == {"userids": ["li"], "department_ids": [], "same": [], "fallback": False}

        # 试发时按正在改的那一种显示；和同事一起问时，提报人单独收到问「哪几位在用」的那条。
        judge.post(f"{path}/test", json={"text": "哪几位在用？", "own": True, "userids": ["li"]})
        assert "用过吗" not in fake.cards[-1]["description"]
        judge.post(path, json={"text": "多久用一次？", "userids": ["zhang", "li"]})
        assert [target for target, _ in fake.sent[-2:]] == ["li", "zhang"]
        assert fake.cards[-2]["description"].endswith("你平时用过吗？多久用一次？") and "部门里有同事在用，方便说说是哪几位吗" in fake.cards[-1]["description"]
        assert staff.get(asked).json()["ask"].startswith("你提报时写了部门里有同事在用")


def test_submitter_is_asked_other_things_when_users_are_named(settings, clock, model, monkeypatch):
    assert all(WHO.search(text) for text in (*OWN_ASKS.values(), "除了这两位还有谁在用吗？", "现在是哪些同事在用？"))
    assert not any(WHO.search(text) for text in (OWN_OTHER_ASK, "数据平时是哪位同事在维护？", "谁负责更新，多久用一次？"))
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    monkeypatch.setattr(CheckDesk, "kick", CheckDesk.drain)
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    model.answers = {"来料登记": answer(verify="黎五在用，核实登记的数据谁在维护。")}
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge = member(admin, settings, "zhang", 2, "章三"), member(admin, settings, "judge", 3, "评审甲")
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='zhang' WHERE username='zhang'")
        admin.post(f"{BASE}/periods")
        one = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{one}/check", f"{BASE}/checks/{one}"
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_reviews SET check_own_text='目前有哪几位同事在用？'")
        info = judge.get(path).json()
        assert (info["own_ask"], info["own_text"]) == (OWN_OTHER_ASK, "")  # 以前存的那句不再用

        # 模型还是问谁在用时，重写一次；仍然不对就不给出来。
        said, prompts = ["除了黎五还有谁在用？", "数据平时是谁在维护？"], []
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: prompts.append(content[0]["text"]) or {"text": said.pop(0)})
        assert judge.post(f"{path}/draft", json={"own": True}).json()["text"] == "数据平时是谁在维护？"
        assert "【已经点名的同事】黎五" in prompts[0] and "刚才写的「除了黎五还有谁在用？」" in prompts[1]
        said = ["平时哪几位在用？"] * 2
        assert judge.post(f"{path}/draft", json={"own": True}).status_code == 409

        # 和同事一起问时，提报人收到的固定一句也不问谁在用；回答框的提示和给 AI 看的问题跟着这一句走。
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: prompts.append(content[0]["text"]) or {"verify": "todo", "note": "章三说自己在维护"})
        judge.post(path, json={"text": "多久用一次？", "userids": ["zhang", "li"]})
        assert fake.cards[-1]["description"].endswith(OWN_OTHER_ASK) and "用过吗？多久用一次？" in fake.cards[-2]["description"]
        page = staff.get(asked).json()
        assert (page["form"], page["ask"], page["who"]) == ("own", OWN_OTHER_ASK, False)
        staff.post(asked, json={"note": "数据我在维护"})
        assert f"- 问提报人本人：{OWN_OTHER_ASK}" in prompts[-1]

        # 这次改动以前发出的没有记下那一句，当时问的都是谁在用，页面照旧。
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_review_checks SET recipients=(SELECT jsonb_agg(x - 'ask') FROM jsonb_array_elements(recipients) x)")
        page = staff.get(asked).json()
        assert page["ask"] == OWN_ASKS["department"] and page["who"]


def _png(color):
    output = io.BytesIO()
    Image.new("RGB", (40, 30), color).save(output, "PNG")
    return output.getvalue()


def test_files_from_colleagues_are_placed_then_merged(settings, clock, model, monkeypatch):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    monkeypatch.setattr(CheckDesk, "kick", CheckDesk.drain)
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    model.answers = {"来料登记": answer(verify="向黎五核实：有没有用过。")}
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲")
        li, zhang = member(admin, settings, "li", 2, "黎五"), member(admin, settings, "zhang", 2, "章三")
        with postgres.transaction(settings.database_url, write=True) as db:
            for key in ("li", "zhang"):
                db.execute("UPDATE identity_users SET wecom_userid=%s WHERE username=%s", (key, key))
        admin.post(f"{BASE}/periods")
        one = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{one}/check", f"{BASE}/checks/{one}"
        item_of = lambda client=judge: client.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]  # noqa: E731
        add = lambda client, name, raw: client.put(f"{asked}/files", params={"filename": name}, content=raw)  # noqa: E731
        folder = settings.data_dir / "ai-results" / one

        # 没收到消息的不能传；测试时传的提交后就删。
        assert add(li, "a.png", _png("red")).status_code == 403
        judge.post(f"{path}/test", json={"text": "试一下", "userids": ["li"]})
        trial = add(li, "a.png", _png("red")).json()["id"]
        assert li.post(asked, json={"answer": "using", "files": [trial]}).json()["mine"]["files"] == [] and not (folder / trial).exists()

        judge.post(path, json={"text": "你们用过吗？", "userids": ["li", "zhang"]})
        shot, book, party, extra = (add(li, name, raw).json()["id"] for name, raw in [("使用.png", _png("blue")), ("模板.csv", "单号,结果\n1,合格".encode()), ("聚餐.png", _png("green")), ("多传的.png", _png("red"))])
        assert add(li, "a.exe", b"MZ").status_code == 422
        # 没提交前只有自己看得到。
        assert li.get(f"{asked}/files/{shot}").headers["content-type"] == "image/png" and judge.get(f"{asked}/files/{shot}").status_code == 404
        assert zhang.get(f"{asked}/files/{shot}").status_code == 403

        seen = []

        def judged(actor, instructions, content, name, schema):
            seen.append((instructions, content, schema))
            files = [{"n": 1, "place": "proof", "about": "登记异常的截图"}, {"n": 2, "place": "file", "about": "登记模板"}, {"n": 3, "place": "none", "about": "聚餐照片"}]
            return {"verify": "used", "note": "黎五在用，有截图", "files": files}
        monkeypatch.setattr(model, "ask", judged)
        sent = li.post(asked, json={"answer": "using", "files": [shot, book, party]})
        assert sent.status_code == 200, sent.text
        assert [(file["filename"], file["merged"]) for file in sent.json()["mine"]["files"]] == [("使用.png", False), ("模板.csv", False), ("聚餐.png", False)]
        assert not (folder / extra).exists() and "files" in seen[-1][2]["required"]
        assert sum(part["type"] == "input_image" for part in seen[-1][1]) == 2 and any("单号" in part.get("text", "") for part in seen[-1][1])

        # 收到消息的人都能点开看提报内容，附件只有截图；没收到的看不到。
        shown = zhang.get(f"{asked}/submission").json()
        given = {a["id"]: a for a in item_of()["attachments"]}
        assert (shown["submission"]["name"], shown["submission"]["owner_name"]) == ("来料登记", "陈一") and shown["submission"]["problem"] and "owner_user_id" not in shown["submission"]
        pictures = [a["id"] for a in shown["submission"]["attachments"]]
        assert pictures and pictures == [key for key, a in given.items() if a["image"]]
        assert all(zhang.get(f"{asked}/attachments/{key}").status_code == (200 if key in pictures else 404) for key in given)
        assert staff.get(f"{asked}/submission").status_code == 403 and staff.get(f"{asked}/attachments/{pictures[0]}").status_code == 403

        # AI 放好位置，评审人看得到；还没并入提报的附件，提报人也看不到。
        item = item_of()
        before = [a["id"] for a in item["attachments"]]
        assert shot not in before and judge.get(f"{asked}/files/{shot}").status_code == 200 and staff.get(f"{asked}/files/{shot}").status_code == 403
        assert [(file["place"], file["about"], file["opened"], file["merged"]) for file in item["review"]["replies"][0]["files"]] == [
            ("proof", "登记异常的截图", True, False), ("file", "登记模板", True, False), ("none", "聚餐照片", True, False)]
        # 让 AI 重看时也看得到补充的材料，出处能保存。
        label = f"截图 {sum(a['image'] for a in item['attachments']) + 1}"
        key = next(iter(item["review"]["scores"]))
        assert judge.patch(f"{BASE}/reviews/{one}", json={"why": {key: {"why": "同事在用", "source": label}}}).status_code == 200
        assert judge.patch(f"{BASE}/reviews/{one}", json={"why": {key: {"why": "同事在用", "source": "截图 99"}}}).status_code == 422

        # 审核完成才并入：无关的不并入；再点一次不重复。
        for _ in range(2):
            assert judge.patch(f"{BASE}/reviews/{one}", json={"done": True}).status_code == 200
        item = item_of()
        assert [(a["id"], a["role"]) for a in item["attachments"]][len(before):] == [(shot, "proof"), (book, "file")]
        assert [m["label"] for m in item["review"]["ai"]["materials"]][-2:] == [label, "模板.csv"]
        assert [file["merged"] for file in item["review"]["replies"][0]["files"]] == [True, True, False]
        assert staff.get(f"{BASE}/attachments/{shot}").status_code == 200
        # 别的同事补充的材料并入以后，收件人仍然看不到。
        assert [a["id"] for a in zhang.get(f"{asked}/submission").json()["submission"]["attachments"]] == pictures and zhang.get(f"{asked}/attachments/{shot}").status_code == 404

        # 并入以后同事再改回复，已经并入的留着，没并入的能删。
        assert [file["id"] for file in li.post(asked, json={"answer": "using", "files": []}).json()["mine"]["files"]] == [shot, book]
        assert (folder / shot).exists() and not (folder / party).exists()
        assert li.post(asked, json={"answer": "using", "files": [party]}).status_code == 409
