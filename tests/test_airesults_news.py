"""「有新回复」提醒：谁能看到、怎么算新的、看过以后只清自己的。姓名都是虚构的，模型和企业微信用替身。"""
from datetime import UTC, datetime

import httpx
import pytest

from api import postgres, wecom
from api.airesults_check import CheckDesk
from tests.helpers import authenticated_client
from tests.test_airesults import BASE, FakeMessages, clock, member, settings, upload  # noqa: F401
from tests.test_airesults_review import answer, draft, model, rules, submit  # noqa: F401

LONG = "原来每周手工汇总三张表，要两个小时，还经常抄错数字；现在上传原表后自动核对并生成汇总，十分钟完成，错漏会标出来。"


@pytest.fixture
def fake(monkeypatch):
    messages = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(messages))
    monkeypatch.setattr(CheckDesk, "kick", lambda self: None)
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    return messages


def news(client):
    return client.get(f"{BASE}/news").json()


def seen(client, kind, items):
    return client.post(f"{BASE}/news/seen", json={"kind": kind, "items": items})


def test_replies_and_confirmations_clear_per_reader(settings, clock, model, fake):
    model.answers = {"来料登记": answer(), "周报整理": answer()}
    with authenticated_client(settings) as admin:
        def sql(text, *params):
            with postgres.transaction(settings.database_url, write=True) as db:
                db.execute(text, params)

        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, judge, second, outside = (member(admin, settings, key, level, name) for key, level, name in
                                         [("chen", 2, "陈一"), ("judge", 3, "评审甲"), ("judge2", 3, "评审乙"), ("judge3", 3, "评审丙")])
        li, zhang = member(admin, settings, "li", 2, "黎五"), member(admin, settings, "zhang", 2, "章三")
        for key in ("li", "zhang"):
            sql("UPDATE identity_users SET wecom_userid=%s WHERE username=%s", key, key)
        ids = {name: client.get("/api/me").json()["id"] for name, client in [("judge", judge), ("judge2", second)]}
        admin.post(f"{BASE}/periods")
        one, two = submit(staff, "来料登记"), submit(li, "周报整理")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        assert admin.post(f"{BASE}/periods/2026-12/reviews", json={"reviewers": list(ids.values())}).status_code == 200
        assert judge.post(f"{BASE}/reviews/{one}/check", json={"messages": [{"text": "你们用过吗？", "userids": ["li", "zhang"]}]}).status_code == 200
        assert news(judge)["replies"] == [] and news(judge)["total"] == 2

        # 一项算一条，几个人回都是一条；没有权限的拿不到，不是本期评审人的不提醒。
        li.post(f"{BASE}/checks/{one}", json={"answer": "using"})
        sql("UPDATE airesults_check_replies SET replied_at='2026-12-21T01:00:00+00:00'")
        zhang.post(f"{BASE}/checks/{one}", json={"answer": "used", "note": "上个月用过两次"})
        sql("UPDATE airesults_check_replies SET replied_at='2026-12-21T02:00:00+00:00' WHERE userid='zhang'")
        fresh = [{"id": one, "name": "来料登记", "count": 2, "who": "章三", "text": "上个月用过两次", "at": "2026-12-21T02:00:00+00:00"}]
        assert news(judge)["replies"] == news(second)["replies"] == fresh and news(outside)["replies"] == []
        assert staff.get(f"{BASE}/news").status_code == 403 and seen(staff, "reply", {one: fresh[0]["at"]}).status_code == 403

        # 看过只清自己的；页面上只看到前一条时，后一条仍算新的；同一个人改了回复也重新算新的。
        assert [row["count"] for row in seen(judge, "reply", {one: "2026-12-21T01:00:00+00:00"}).json()["replies"]] == [1]
        assert seen(judge, "reply", {one: "2099-01-01T00:00:00+00:00", "没有这项": "x"}).json()["replies"] == []
        assert news(second)["replies"] == fresh
        sql("UPDATE airesults_check_replies SET note='又想起来一件事',replied_at='2026-12-21T03:00:00+00:00' WHERE userid='li'")
        assert [(row["count"], row["who"], row["text"]) for row in news(judge)["replies"]] == [(1, "黎五", "又想起来一件事")]

        # 上线以前的不算新。
        sql("UPDATE airesults_periods SET news_from='2026-12-21T03:00:00+00:00'")
        assert news(judge)["replies"] == news(second)["replies"] == []
        sql("UPDATE airesults_periods SET news_from=''")

        # 审核人新确定的只告诉管理员；写到一半的不算，解锁以后不算。
        sql("UPDATE airesults_periods SET locked_at='2026-12-22T00:00:00+00:00'")
        for key, name, at in (("li", "黎五", "2026-12-22T01:00:00+00:00"), ("zhang", "章三", None)):
            sql("INSERT INTO airesults_final_reviews (period_id,userid,name,ok,confirmed_at,overall) VALUES ('2026-12',%s,%s,true,%s,'写了点评')", key, name, at)
        assert news(admin)["finals"] == [{"userid": "li", "name": "黎五", "at": "2026-12-22T01:00:00+00:00"}] and news(judge)["finals"] == []
        assert seen(admin, "final", {"2026-12": "2026-12-22T01:00:00+00:00"}).json()["finals"] == []
        sql("UPDATE airesults_final_reviews SET confirmed_at='2026-12-22T02:00:00+00:00' WHERE userid='zhang'")
        assert [row["name"] for row in news(admin)["finals"]] == ["章三"]
        sql("UPDATE airesults_periods SET locked_at=NULL")
        assert news(admin)["finals"] == []

        # 公布以后都不再提醒。
        sql("UPDATE airesults_periods SET published_at='2026-12-23T00:00:00+00:00'")
        assert (news(second)["period"], news(second)["replies"]) == (None, []) and two


def test_reminded_submissions_report_what_was_filled(settings, clock, fake):
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        judge, zhang = member(admin, settings, "judge", 3, "评审甲"), member(admin, settings, "zhang", 2, "章三")
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='zhang' WHERE username='zhang'")
        owner = zhang.get("/api/me").json()["id"]
        admin.post(f"{BASE}/periods")
        fields = {"kinds": ["skill"], "problem": LONG, "usage": LONG, "effect": "办公提效", "reuse_scope": "department"}
        early, late = (zhang.post(f"{BASE}/submissions", json={**fields, "name": name}).json()["id"] for name in ("没催就交了", "领料核对"))

        def finish(key):
            upload(zhang, key, "file", "说明.txt", "步骤说明".encode())
            shots = [upload(zhang, key, "proof").json()["id"] for _ in range(2)]
            assert zhang.post(f"{BASE}/submissions/{key}/submit").status_code == 200
            return shots
        finish(early)
        assert news(judge)["filled"] == []

        # 催过的补齐才算，说清补了什么；只补一部分不算。
        assert judge.post(f"{BASE}/periods/2026-12/followups/remind", json={"items": [{"owner_user_id": owner}]}).json()["sent"] == [owner]
        zhang.patch(f"{BASE}/submissions/{late}", json={"name": "领料单核对"})
        assert news(judge)["filled"] == []
        shots = finish(late)
        row = news(judge)["filled"][0]
        assert (row["id"], row["name"], row["owner"], row["text"]) == (late, "领料单核对", "章三", "已提交、补了成果文件、补了 2 份佐证材料")
        assert judge.get(f"{BASE}/periods/2026-12/followups").json()["total"] == 0
        assert seen(judge, "done", {late: row["at"]}).json()["filled"] == [] and len(news(admin)["filled"]) == 1

        # 补齐以后再改别的不重复提醒；又改回缺就不算补齐。
        zhang.patch(f"{BASE}/submissions/{late}", json={"name": "领料单自动核对"})
        assert news(judge)["filled"] == [] and len(news(admin)["filled"]) == 1
        zhang.patch(f"{BASE}/submissions/{late}", json={"usage": "太短了"})
        assert news(admin)["filled"] == [] and shots


def test_followups_show_what_was_missing_and_what_is_filled(settings, clock, fake):
    with authenticated_client(settings) as admin:
        judge, zhang = member(admin, settings, "judge", 3, "评审甲"), member(admin, settings, "zhang", 2, "章三")
        admin.post(f"{BASE}/periods")
        fields = {"kinds": ["skill"], "problem": LONG, "usage": LONG, "effect": "办公提效", "reuse_scope": "self"}

        def create(name, **changes):
            return zhang.post(f"{BASE}/submissions", json={**fields, "name": name, **changes}).json()["id"]

        def tags():
            owners = judge.get(f"{BASE}/periods/2026-12/followups").json()["owners"]
            return {item["name"]: (item["lacking"], item["filled"]) for owner in owners for item in owner["items"]}

        # 附件只看成果文件，佐证传了什么都算，「仅本人使用」不算缺；同一次保存里先建后传的不算缺过。
        only_proof, documents = create("只有佐证"), create("佐证是文档")
        for _ in range(2):
            upload(zhang, only_proof, "proof")
        upload(zhang, documents, "file", "说明.txt", "步骤说明".encode()), upload(zhang, documents, "proof", "记录.txt", "使用记录".encode())
        assert tags() == {"只有佐证": (["草稿", "附件"], []), "佐证是文档": (["草稿"], [])}

        # 没催过的也记得缺过什么：下一次保存补上就变成已补，删掉又变回没补。
        zhang.patch(f"{BASE}/submissions/{only_proof}", json={"problem": "太短"})
        added = upload(zhang, only_proof, "file", "说明.txt", "步骤说明".encode()).json()["id"]
        assert tags()["只有佐证"] == (["草稿", "说明"], ["附件"])
        zhang.patch(f"{BASE}/submissions/{only_proof}", json={"problem": LONG})
        assert tags()["只有佐证"] == (["草稿"], ["附件", "说明"])
        zhang.delete(f"{BASE}/submissions/{only_proof}/attachments/{added}")
        assert tags()["只有佐证"] == (["草稿", "附件"], ["说明"])

        # 材料齐全的提交以后不再列出；没催过的不进「刚补好」。
        assert zhang.post(f"{BASE}/submissions/{documents}/submit").status_code == 200
        assert "佐证是文档" not in tags() and news(judge)["filled"] == []
