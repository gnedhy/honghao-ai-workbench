"""开始核实：挑收件人、改写成问同事的话、试发和发出。姓名都是虚构的，模型和企业微信用替身。"""
import io
from datetime import UTC, datetime

import httpx
from PIL import Image

from api import airesults_review as review
from api import airesults_gaps, postgres, wecom
from api.airesults_check import OWN_ASKS, WHO, CheckDesk, settle, whom
from tests.helpers import authenticated_client
from tests.test_airesults import BASE, FakeMessages, clock, member, settings  # noqa: F401
from tests.test_airesults_review import answer, model, rules, submit  # noqa: F401

MEMBERS = [{"userid": userid, "name": name, "department": department} for userid, name, department in
           [("he", "何川", "研发部"), ("zhen", "甄一", "总经办"), ("ming", "甄一鸣", "财务部"), ("bai", "白露", "研发部"), ("lu", "白露", "财务部"), ("chen", "陈一", "研发部")]]
UNITS = [{"id": key, "name": name, "path": name} for key, name in [("d1", "研发部"), ("d2", "市场部"), ("d3", "研发")]]


def one(text, *userids, own=False, units=()):
    """只发一条的请求体。"""
    return {"messages": [{"text": text, "userids": list(userids), "department_ids": list(units), "own": own}]}


def gap(what, to="peer", who="", affects=("result",)):
    return {"what": what, "lacks": "材料里没看到", "affects": list(affects), "to": to, "who": who}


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
        sub = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path = f"{BASE}/reviews/{sub}/check"

        # 只有本期评审人能发起；初审时没列成的，打开时先让 AI 列出来，列过就不再写。
        assert staff.get(path).status_code == 403 and staff.post(f"{path}/gaps").status_code == 403
        info = judge.get(path).json()
        finance = next(unit["id"] for unit in info["departments"] if unit["name"] == "财务部")
        assert info["can_send"] and not info["listed"] and info["lead"] == "《来料登记》（陈一提报）"
        assert judge.post(f"{path}/gaps").status_code == 409
        model.gaps = [gap("有没有同事用它登记来料", who="章三、财务部"), gap("新来的业务员有没有照着做", who="新业务员"), gap("原来和现在各花多久", "owner", affects=("worth", "tier", "没有的项"))]
        model.asks = [{"n": 1, "text": "最近有用过登记表吗？有的话主要拿来做什么？"}, {"n": 2, "text": "最近有照着登记过吗？"}, {"n": 3, "text": "最近一次登记大概花多久？以前手工做的时候呢？"}]
        ai = judge.post(f"{path}/gaps").json()["items"][0]["review"]["ai"]
        assert [(one["to"], one["affects"]) for one in ai["gaps"]] == [("peer", ["result"]), ("peer", ["result"]), ("owner", ["worth", "tier"])]
        assert ai["verify"] == "有没有同事用它登记来料；新来的业务员有没有照着做；原来和现在各花多久。"
        calls = len(model.calls)
        assert second.post(f"{path}/gaps").status_code == 200 and len(model.calls) == calls

        # 提报人和同事分开两块；通讯录里对不上的那一方，有别人可问时先不摆出来。
        info = second.get(path).json()
        assert info["listed"] and [(block["to"], block["userids"], block["department_ids"]) for block in info["blocks"]] == [("peer", ["zhang"], [finance]), ("owner", [], [])] and info["blocks"][1]["who"] == "陈一"
        assert info["blocks"][1]["text"].startswith("最近一次登记") and info["past"] == []

        # 另写一句：问过的一起给 AI；写回问过的就重写一次，还一样就说明；没有别的可问时如实返回。
        said = []

        def again(*answers):
            left = list(answers)
            monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: said.append((name, content[0]["text"])) or left.pop(0))
        again({"text": "最近多久用一次？", "none": False})
        assert judge.post(f"{path}/draft", json={"to": "peer", "past": ["最近有用过吗？", " "]}).json() == {"text": "最近多久用一次？", "none": False}
        assert said[-1][0] == "ask_again" and "【已经问过的】\n1. 最近有用过吗？" in said[-1][1] and "有没有同事用它登记来料" in said[-1][1] and "各花多久" not in said[-1][1]
        again(*[{"text": "用过吗？", "none": False}] * 2)
        assert judge.post(f"{path}/draft", json={"to": "peer", "past": ["用过吗？"]}).status_code == 409
        again({"text": "", "none": True})
        assert judge.post(f"{path}/draft", json={"to": "owner"}).json() == {"text": "", "none": True}
        assert judge.post(f"{path}/draft", json={}).status_code == 422

        # 测试发的是正在改的话，标题带【测试】，不留记录；几条一起试发时都发。
        both = {"messages": [*one("你们用过吗？", "deng")["messages"], *one("以前要多久？", "deng", own=True)["messages"]]}
        assert judge.post(f"{path}/test", json=both).json() == {"departments": 0, "members": 1, "undelivered": []}
        assert fake.sent[-2] == ("deng", "《来料登记》（陈一提报）<br>你们用过吗？") and all(card["title"].startswith("【测试】") for card in fake.cards[-2:])
        checks = lambda client: client.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]["review"]["checks"]  # noqa: E731
        assert checks(judge) == []

        # 正式发出留记录，别的评审人也看得到；没送达的标出来，一个都没送达就不算发过。
        body = one("你们用过吗？", "zhang", units=[finance])
        for wrong in (one(" ", "zhang"), one("用过吗"), one("用过吗", "nobody"), {"messages": []}, {"messages": [*body["messages"], *one("再问一句", "zhang")["messages"]]}):
            assert judge.post(path, json=wrong).status_code == 422
        assert staff.post(path, json=body).status_code == 403
        del fake.users["li"]
        assert judge.post(path, json=one("用过吗？", "li")).status_code == 409 and checks(judge) == []
        sent = judge.post(path, json=one("你们用过吗？", "zhang", "li", units=[finance]))
        assert sent.status_code == 200, sent.text
        assert not fake.cards[-1]["title"].startswith("【测试】") and fake.cards[-1]["url"].endswith(f"?go=ai-results-check&id={sub}")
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
    model.gaps = [gap("有没有同事用它登记来料", who="黎五、财务部"), gap("原来和现在各花多久", "owner", affects=("worth",))]
    model.asks = [{"n": 1, "text": "你们用过吗？"}, {"n": 2, "text": "最近一次大概花多久？"}]
    model.answers = {"来料登记": answer(verify="向黎五及财务部核实：有没有用过。")}
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲")
        li, zhang, other = (member(admin, settings, key, 2, name) for key, name in [("li", "黎五"), ("zhang", "章三"), ("other", "外人")])
        with postgres.transaction(settings.database_url, write=True) as db:
            for key in ("li", "zhang"):
                db.execute("UPDATE identity_users SET wecom_userid=%s WHERE username=%s", (key, key))
        admin.post(f"{BASE}/periods")
        sub = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{sub}/check", f"{BASE}/checks/{sub}"
        info = judge.get(path).json()
        finance = next(unit["id"] for unit in info["departments"] if unit["name"] == "财务部")
        review_of = lambda: judge.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]["review"]  # noqa: E731

        # 只收到测试的，能打开、能试填，不留记录；没收到的打不开。
        assert li.get(asked).status_code == 403
        judge.post(f"{path}/test", json=one("试一下", "li"))
        page = li.get(asked).json()
        assert page["sent_name"] == "评审甲" and page["sent_at"]
        assert page["test"] and page["detail"] == "试一下" and li.post(asked, json={"answer": "using"}).json()["mine"]["answer"] == "using"
        assert review_of()["replies"] == [] and li.get(asked).json()["mine"] is None

        assert judge.post(path, json=one("你们用过吗？", "li", units=[finance])).status_code == 200
        assert other.get(asked).status_code == 403 and staff.get(asked).status_code == 403
        page = li.get(asked).json()
        assert (page["test"], page["own"], page["detail"], page["sent_name"], page["closed"]) == (False, False, "你们用过吗？", "评审甲", False)

        assert (page["form"], page["ask"]) == ("peer", "你平时用过「来料登记」吗？") and li.post(asked, json={"note": "没选"}).status_code == 422
        assert fake.cards[-1]["description"].endswith("）<br>你们用过吗？")

        # 回复以后 AI 先判断，评审人自己那份不动；部门里有一个人回复就算回复了，再次发送不再选他们。
        said = []

        def judged(actor, instructions, content, name, schema):
            said.append((name, content[0]["text"]))
            return {"verify": "used", "note": "黎五说每周用两次", "gaps": [{"n": 1, "state": "proven", "note": "黎五每周用两次"}, {"n": 9, "state": "proven", "note": "没有这一件"}]}
        monkeypatch.setattr(model, "ask", judged)
        assert li.post(asked, json={"answer": "using", "note": "每周两次"}).status_code == 200
        review_now = review_of()
        assert said[-1][0] == "check_result" and "黎五" in said[-1][1] and "「在用」，说：每周两次" in said[-1][1]
        assert (review_now["check_state"], {key: review_now["check_result"][key] for key in ("verify", "note")}, review_now["verify"]) == ("done", {"verify": "used", "note": "黎五说每周用两次"}, "todo")
        assert review_now["check_result"]["gaps"] == [{"what": "有没有同事用它登记来料", "state": "proven", "note": "黎五每周用两次"}, {"what": "原来和现在各花多久", "state": "unclear", "note": ""}]
        assert "1. 有没有同事用它登记来料（材料里没看到）" in said[-1][1]
        assert [(reply["name"], reply["answer"], reply["note"], reply["own"]) for reply in review_now["replies"]] == [("黎五", "using", "每周两次", False)]
        with postgres.transaction(settings.database_url) as db:
            li_units = db.execute("SELECT department_ids FROM airesults_check_replies").fetchone()[0]
        waiting = [to["id"] for to in review_now["checks"][0]["recipients"] if not to["replied"]]
        assert waiting == ([] if finance in li_units else [finance])
        again = judge.get(path).json()
        assert again["again"] and [(block["to"], block["userids"], block["department_ids"], block["text"]) for block in again["blocks"]] == [("peer", [], waiting, "你们用过吗？" if waiting else "")]

        assert said[-1][1].startswith("【今天】") and "- 问黎五、财务部：你们用过吗？" in said[-1][1] and "问提报人本人" not in said[-1][1]

        # 字段写错时重看一次；还不对就算没看成，不当成「看不出来」。
        for second, want in (({"verify": "used", "note": "在用"}, "done"), ({"type": "used", "note": "在用"}, "failed")):
            answers = [{"type": "used", "note": "在用"}, second]
            monkeypatch.setattr(model, "ask", lambda *args: answers.pop(0))
            li.post(asked, json={"answer": "using"})
            assert review_of()["check_state"] == want and answers == []

        # 审核完成后又有回复，AI 写的结论跟着更新；评审人自己改过的不动。
        def conclude(verify, note):
            monkeypatch.setattr(model, "ask", lambda *args: {"verify": verify, "note": note, "gaps": []})
            li.post(asked, json={"answer": "using"})
            now = review_of()
            return now["verify"], now["verify_note"]
        conclude("used", "黎五在用")
        mine = path.removesuffix("/check")
        assert judge.patch(mine, json={"done": True, "verify": "used", "verify_note": "黎五在用"}).status_code == 200
        assert conclude("used", "黎五每天在用") == ("used", "黎五每天在用")
        assert conclude("todo", "说法对不上") == ("todo", "")
        assert conclude("unused", "都没用过") == ("unused", "都没用过")
        judge.patch(mine, json={"verify_note": "我当面问过，没有人用"})
        assert conclude("used", "黎五在用") == ("unused", "我当面问过，没有人用")
        judge.patch(mine, json={"done": False, "verify": "todo", "verify_note": ""})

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
    model.gaps, model.asks = [gap("哪几位同事在用", "owner")], [{"n": 1, "text": "平时哪几位同事在用？"}]
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge = member(admin, settings, "zhang", 2, "章三"), member(admin, settings, "judge", 3, "评审甲")
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='zhang' WHERE username='zhang'")
        admin.post(f"{BASE}/periods")
        sub = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{sub}/check", f"{BASE}/checks/{sub}"
        review_of = lambda: judge.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]["review"]  # noqa: E731
        info = judge.get(path).json()
        assert info["owner"] == "zhang" and [(block["to"], block["userids"], block["text"]) for block in info["blocks"]] == [("owner", ["zhang"], "平时哪几位同事在用？")]

        prompts = []
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: prompts.append((name, instructions, content[0]["text"])) or
                            {"verify": "todo", "note": "提报人说黎五在用，还没问到黎五", "gaps": [{"n": 1, "state": "proven", "note": "章三说黎五每天在用"}]})
        judge.post(path, json=one("平时哪几位同事在用？", "zhang"))
        page = staff.get(asked).json()
        assert (page["own"], page["form"], page["ask"], page["detail"]) == (True, "own", "平时哪几位同事在用？", "") and page["who"]
        assert "用过吗" not in fake.cards[-1]["description"] and staff.post(asked, json={"answer": "using"}).status_code == 422
        staff.post(asked, json={"note": "黎五每天在用"})
        assert "章三（提报人本人）说：黎五每天在用" in prompts[-1][2] and "- 问提报人本人：平时哪几位同事在用？" in prompts[-1][2]
        # 只有提报人自己说的，不算证实。提报人说了是谁在用，再问时就先选上那位同事。
        assert review_of()["check_result"]["gaps"] == [{"what": "哪几位同事在用", "state": "claimed", "note": "章三说黎五每天在用"}]
        assert [(block["to"], block["userids"]) for block in judge.get(path).json()["blocks"]] == [("peer", ["li"])]

        # 两边一起问：各收各的；提报人混在同事里不让发。
        judge.post(f"{path}/test", json=one("哪几位在用？", "li", own=True))
        assert "用过吗" not in fake.cards[-1]["description"]
        assert judge.post(path, json=one("多久用一次？", "zhang", "li")).status_code == 422
        assert judge.post(path, json={"messages": [*one("以前要多久？", "zhang")["messages"], *one("多久用一次？", "li")["messages"]]}).status_code == 200
        assert [target for target, _ in fake.sent[-2:]] == ["zhang", "li"] and fake.cards[-1]["description"].endswith("多久用一次？")
        assert staff.get(asked).json()["ask"] == "以前要多久？" and len(review_of()["checks"]) == 3


def test_submitter_is_asked_other_things_when_users_are_named(settings, clock, model, monkeypatch):
    """早先发出的没有记下每个人收到的话，页面和再次发送照当时的样子。"""
    assert all(WHO.search(text) for text in (*OWN_ASKS.values(), "除了这两位还有谁在用吗？", "现在是哪些同事在用？"))
    assert not any(WHO.search(text) for text in ("数据平时是哪位同事在维护？", "谁负责更新，多久用一次？"))
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    monkeypatch.setattr(CheckDesk, "kick", CheckDesk.drain)
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge = member(admin, settings, "zhang", 2, "章三"), member(admin, settings, "judge", 3, "评审甲")
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='zhang' WHERE username='zhang'")
        admin.post(f"{BASE}/periods")
        sub = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{sub}/check", f"{BASE}/checks/{sub}"
        judge.post(path, json=one("多久用一次？", "li"))
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("""UPDATE airesults_review_checks SET recipients='[{"kind":"member","id":"li","name":"黎五","ok":true},{"kind":"member","id":"zhang","name":"章三","ok":true}]'""")
        page = staff.get(asked).json()
        assert page["ask"] == OWN_ASKS["department"] and page["who"]
        info = judge.get(path).json()
        assert info["listed"] and {(block["to"], *block["userids"], block["text"]) for block in info["blocks"]} == {("peer", "li", "你平时用过吗？多久用一次？"), ("owner", "zhang", OWN_ASKS["department"])}
        prompts = []
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: prompts.append((content[0]["text"], schema)) or {"verify": "todo", "note": "章三说黎五在用"})
        staff.post(asked, json={"note": "黎五在用"})
        assert "- 问黎五、章三：你平时用过吗？多久用一次？" in prompts[-1][0] and f"- 问提报人本人：{OWN_ASKS['department']}" in prompts[-1][0] and "gaps" not in prompts[-1][1]["required"]


def test_wrong_department_before_a_name_is_dropped(settings):
    """AI 把人写到别的部门时去掉部门；写对的、重名里有一位对得上的、不是紧挨着人名的都不动。"""
    with authenticated_client(settings):
        with postgres.transaction(settings.database_url, write=True) as db:
            for n, (key, name, parent) in enumerate([("a", "营销中心", None), ("b", "客服部", "a"), ("c", "销售三部", "a"), ("d", "人事行政部", None)], 9001):
                db.execute("INSERT INTO organization_departments (id,name,parent_id,wecom_id) VALUES (%s,%s,%s,%s)", (key, name, parent, n))
            for userid, name, units in [("u1", "何川", "{9003}"), ("u2", "白露", "{9002}"), ("u3", "白露", "{9003}"), ("u4", "甄一", "{9004}"), ("u5", "AI", "{9004}")]:
                db.execute("INSERT INTO wecom_members (userid,name,department_ids) VALUES (%s,%s,%s)", (userid, name, units))
        with postgres.transaction(settings.database_url) as db:
            fix = airesults_gaps.unit_fixer(db)
    assert fix("找客服部何川核实：客服部有没有用过") == "找何川核实：客服部有没有用过"
    assert fix("客服部的何川、客服部白露") == "何川、客服部白露"
    for text in ("销售三部何川", "营销中心何川", "行政部甄一", "人事行政部甄一", "客服部和何川", "客服部AI 看板", ""):
        assert fix(text) == text


def test_only_the_submitters_word_is_not_proof():
    gaps = [{"what": "甲"}, {"what": "乙"}]
    judged = [{"n": 1, "state": "proven", "note": "本人说的"}, {"n": 2, "state": "refuted", "note": "本人说没有"}]
    assert [one["state"] for one in settle(gaps, judged, only_owner=True, owner_spoke=True)] == ["claimed", "refuted"]
    assert [one["state"] for one in settle(gaps, judged, only_owner=False, owner_spoke=True)] == ["proven", "refuted"]
    assert [one["state"] for one in settle(gaps, None, only_owner=False, owner_spoke=True)] == ["unclear", "unclear"]
    assert settle(gaps, [{"n": 1, "state": "claimed", "note": ""}], only_owner=False, owner_spoke=False)[0]["state"] == "unclear"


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
        sub = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods/2026-12/reviews", json={})
        path, asked = f"{BASE}/reviews/{sub}/check", f"{BASE}/checks/{sub}"
        item_of = lambda client=judge: client.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]  # noqa: E731
        add = lambda client, name, raw: client.put(f"{asked}/files", params={"filename": name}, content=raw)  # noqa: E731
        folder = settings.data_dir / "ai-results" / sub

        # 没收到消息的不能传；测试时传的提交后就删。
        assert add(li, "a.png", _png("red")).status_code == 403
        judge.post(f"{path}/test", json=one("试一下", "li"))
        trial = add(li, "a.png", _png("red")).json()["id"]
        assert li.post(asked, json={"answer": "using", "files": [trial]}).json()["mine"]["files"] == [] and not (folder / trial).exists()

        judge.post(path, json=one("你们用过吗？", "li", "zhang"))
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
        assert judge.patch(f"{BASE}/reviews/{sub}", json={"why": {key: {"why": "同事在用", "source": label}}}).status_code == 200
        assert judge.patch(f"{BASE}/reviews/{sub}", json={"why": {key: {"why": "同事在用", "source": "截图 99"}}}).status_code == 422

        # 审核完成才并入：无关的不并入；再点一次不重复。
        for _ in range(2):
            assert judge.patch(f"{BASE}/reviews/{sub}", json={"done": True}).status_code == 200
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
