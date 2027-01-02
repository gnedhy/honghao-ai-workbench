"""成果评审：AI 初审、人工审核、定奖、锁定和发布。规则、姓名、分值都是虚构的，模型用替身。"""
import io
import json
import re
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from openpyxl import load_workbook
from PIL import Image

from api import airesults_review as review
from api import postgres, wecom
from api.main import create_app
from fastapi.testclient import TestClient
from tests.helpers import authenticated_client
from tests.test_wecom_directory import wecom_login
from tests.test_airesults import BASE, FIELDS, FakeMessages, clock, member, picture, settings, upload  # noqa: F401

ITEMS = [{"key": "result", "axis": "成效", "name": "做成了什么", "options": [0, 3, 6]},
         {"key": "worth", "axis": "成效", "name": "省了什么", "options": [0, 2, 4]},
         {"key": "spread", "axis": "推广", "name": "别人能不能用", "options": [0, 5, 10]}]


def answer(value=6, **more):
    return {"scores": {"result": {"value": value, "why": "截图里有单号", "source": "截图 1"}, "worth": {"value": 3, "why": "写了前后做法", "source": "【提报说明】"},
                       "spread": {"value": 5, "why": "有说明", "source": "不存在的文件"}},
            "tier": 2, "potential": 2, "signals": ["已共享"], "duplicate": "", "risk": "", "reason": "有同事用过的记录。", "verify": "找一位同事核实。", **more}


STORY = {"main_kind": "automation", "sub_kinds": ["skill", "automation"], "before_text": "手工登记", "after_text": "自动登记", "effect_text": "每次省 38 分钟", "method_text": "取数后写表。",
         "summary": "取数后写表", "nodes": [{"step": "取数", "title": "读清单", "tag": "每天一次", "value": "清单|A", "human": False}, {"step": "复核", "title": "看一眼", "tag": "", "value": "经办人", "human": True}],
         "pattern": "重复登记都能用", "scenes": [{"name": "领用登记", "cells": ["领用单"]}], "watch": "先对口径", "cover": {"pain": "手工登记", "change": "自动登记", "fig": "38", "unit": "分钟", "note": "每次节省"}}


class FakeModel:
    def __init__(self):
        self.calls, self.answers, self.broken, self.award = [], {}, set(), {}
        self.gaps, self.asks = None, []  # gaps 为空时当作没列成，评审照用初审写的那句

    def check(self, actor):
        return {}

    def ask(self, actor, instructions, content, name, schema):
        if name == "gaps" and self.gaps is None:
            raise review.ReviewFailed("模型现在太忙，稍后重试")
        self.calls.append((name, instructions, content, schema))
        text = "".join(part.get("text", "") for part in content)
        for title in self.broken:
            if f"成果名称：{title}\n" in text:
                raise review.ReviewFailed("模型现在太忙，稍后重试")
        if name == "story":
            return STORY
        if name == "award":
            return self.award
        if name in ("gaps", "asks"):
            return {name: getattr(self, name)}
        return next((value for title, value in self.answers.items() if f"成果名称：{title}\n" in text), answer())


@pytest.fixture
def model(monkeypatch):
    fake = FakeModel()
    monkeypatch.setattr(review, "ModelClient", lambda runtime: fake)
    monkeypatch.setattr("api.main.ModelClient", lambda runtime: fake)
    # 后台线程改成当场跑完，测试不用等。
    monkeypatch.setattr(review.ReviewDesk, "kick", lambda self: self._drain())
    return fake


def rules(settings):
    with postgres.transaction(settings.database_url, write=True) as db:
        db.execute("INSERT INTO airesults_review_rules (version,prompt,items,lines) VALUES ('测试版','按下面的小项打分。',%s,%s)", (json.dumps(ITEMS), json.dumps({"1": 18, "2": 12, "3": 8, "fix": 6})))


def submit(client, name):
    created = client.post(f"{BASE}/submissions", json={**FIELDS, "name": name}).json()
    upload(client, created["id"], "file")
    upload(client, created["id"], "proof")
    submitted = client.post(f"{BASE}/submissions/{created['id']}/submit")
    assert submitted.status_code == 200, submitted.text
    return created["id"]


def test_review_from_first_pass_to_publish(settings, clock, model):
    with authenticated_client(settings) as admin:
        staff, other, reviewer = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "lin", 2, "林二"), member(admin, settings, "judge", 3, "评审甲")
        admin.post(f"{BASE}/periods")
        first, second, third = submit(staff, "来料登记"), submit(staff, "周报整理"), submit(other, "台账生成")
        desk, item = f"{BASE}/periods/2026-12/reviews", f"{BASE}/reviews"
        lock = f"{BASE}/periods/2026-12/lock"

        # 只有评审人能看；征集中和没有规则时不能开始。
        assert staff.get(desk).status_code == 403 and staff.post(desk, json={}).status_code == 403
        assert reviewer.get(desk).json()["ready"] is False
        assert reviewer.post(desk, json={}).status_code == 409
        rules(settings)
        assert reviewer.post(desk, json={}).status_code == 409
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)

        # 开始初审会顺带开始评审；一项失败不影响其他项，只重试失败的。
        model.answers = {"来料登记": answer(risk="文案没有人工核对"), "周报整理": answer(7, tier=0, potential=2, duplicate="2026-12-001"), "台账生成": answer(3, tier=0, potential=0, risk="数字对不上")}
        model.broken = {"周报整理"}
        started = reviewer.post(desk, json={})
        assert started.status_code == 200, started.text
        listing = reviewer.get(desk).json()
        assert listing["period"]["stage"] == "reviewing"
        assert [(row["name"], row["review"]["ai_status"]) for row in listing["items"]] == [("来料登记", "done"), ("周报整理", "failed"), ("台账生成", "done")]
        assert listing["items"][1]["review"]["ai_error"] == "模型现在太忙，稍后重试"
        assert reviewer.patch(f"{item}/{second}", json={"done": True}).status_code == 409
        model.broken, before = set(), len(model.calls)
        assert reviewer.post(desk, json={"submission_id": second}).status_code == 200
        assert len(model.calls) == before + 2
        rows = {row["name"]: row["review"] for row in reviewer.get(desk).json()["items"]}

        # 不在分值里的分取低一档；出处对不上材料的留空；同批清单排在最前。
        assert rows["来料登记"]["scores"] == {"result": 6, "worth": 2, "spread": 5} and rows["来料登记"]["total"] == 13
        assert [rows["来料登记"]["ai"]["scores"][key]["source"] for key in ("result", "worth", "spread")] == ["截图 1", "提报说明", ""]
        assert rows["周报整理"]["ai"]["duplicate"] == "2026-12-001"
        name, instructions, content, schema = model.calls[0]
        assert name == "review" and instructions.startswith("按下面的小项打分。") and "台账生成" in content[0]["text"]
        assert sum(part["type"] == "input_image" for part in content) == 2 and content[-1]["image_url"].startswith("data:image/jpeg;base64,")
        assert schema["properties"]["scores"]["properties"]["result"]["properties"]["value"]["enum"] == [0, 3, 6]

        # 人工改分：只收可选分值，AI 原来的分留着对照。
        assert reviewer.patch(f"{item}/{first}", json={"scores": {"result": 5}}).status_code == 422
        changed = reviewer.patch(f"{item}/{first}", json={"scores": {"result": 3}, "done": True}).json()["items"][0]["review"]
        assert (changed["total"], changed["ai"]["scores"]["result"]["value"]) == (10, 6)
        for key in (second, third):
            assert reviewer.patch(f"{item}/{key}", json={"done": True}).status_code == 200

        # 定奖只给管理员；一人一奖，换项时原来那项退回未定。
        assert reviewer.put(f"{item}/{first}/outcome", json={"outcome": "2"}).status_code == 403
        assert admin.put(f"{item}/{first}/outcome", json={"outcome": "2"}).status_code == 200
        exception = {"outcome": "3", "reason": "有潜力，可以推广", "note": "下个月推广到两个部门"}
        assert admin.put(f"{item}/{second}/outcome", json={"outcome": "3"}).status_code == 422  # 没有同事用过，要写破例
        assert admin.put(f"{item}/{second}/outcome", json=exception).status_code == 409
        swapped = {row["id"]: row["review"]["outcome"] for row in admin.put(f"{item}/{second}/outcome", json={**exception, "replace": True}).json()["items"]}
        assert (swapped[first], swapped[second]) == ("", "3")
        assert admin.put(f"{item}/{first}/outcome", json={"outcome": "2", "replace": True}).status_code == 200
        # AI 只支持二档，定一档要破例；核实没人用之后二档也要破例。
        assert admin.put(f"{item}/{first}/outcome", json={"outcome": "1"}).status_code == 422
        assert admin.put(f"{item}/{second}/outcome", json={"outcome": "full"}).status_code == 200

        # 锁定前的检查，逐条说清楚还差什么。
        refused = admin.put(lock, json={"locked": True})
        assert refused.status_code == 409 and "1 项没定结果" in refused.text and "案例介绍没确认" in refused.text
        assert admin.post(f"{BASE}/periods/2026-12/publish").status_code == 409
        assert admin.put(f"{item}/{third}/outcome", json={"outcome": "evidence"}).status_code == 200
        reviewer.patch(f"{item}/{first}", json={"verify": "unused"})
        assert "破例原因" in admin.put(lock, json={"locked": True}).text
        reviewer.patch(f"{item}/{first}", json={"verify": "used", "verify_note": "问过两位同事，都在用"})
        assert admin.put(f"{item}/{first}/story", json={"before_text": " ", "confirmed": True}).status_code == 422
        assert admin.put(f"{item}/{first}/story", json={"after_text": "登记自动完成", "confirmed": True}).status_code == 200
        assert reviewer.put(lock, json={"locked": True}).status_code == 403
        locked = admin.put(lock, json={"locked": True}).json()
        # 疑点只作提醒，不挡锁定。
        assert locked["items"][0]["review"]["ai"]["risk"] and locked["period"]["locked_at"] and locked["locked_by"] and all(check["ok"] for check in locked["checks"])

        # 导出：锁定以后带结果和总分，管理员另外带奖金；解锁以后没有这几列。
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_review_rules SET rewards=%s", (json.dumps({key: {"money": 7, "pbc": 9} for key in "123"}),))

        def exported(client):
            sheet = load_workbook(io.BytesIO(client.get(f"{BASE}/periods/2026-12/export.xlsx").content)).active
            heads, *body = [[cell.value for cell in row] for row in sheet.iter_rows()]
            return [dict(zip(heads, values)) for values in body]
        sheet = {row["成果名称"]: row for row in exported(admin)}
        listed = {row["name"]: row["review"] for row in locked["items"]}
        for name, review in listed.items():
            assert sheet[name]["总分"] == review["final"]["total"] and sheet[name]["每项奖金（元）"] == (7 if review["outcome"] in ("1", "2", "3") else None)
        assert {row["获奖结果"] for row in sheet.values()} >= {"二档", "证据不足"}
        assert "获奖结果" in exported(reviewer)[0] and "每项奖金（元）" not in exported(reviewer)[0]

        # 锁定后都不能改，解锁后又能改。
        assert reviewer.patch(f"{item}/{first}", json={"scores": {"result": 6}}).status_code == 409
        assert admin.put(f"{item}/{first}/outcome", json={"outcome": "no"}).status_code == 409
        assert admin.put(f"{item}/{first}/story", json={"after_text": "x"}).status_code == 409
        assert admin.put(lock, json={"locked": False}).json()["period"]["locked_at"] is None
        assert "获奖结果" not in exported(admin)[0]
        assert reviewer.patch(f"{item}/{first}", json={"scores": {"result": 6}}).status_code == 200
        assert admin.put(lock, json={"locked": True}).status_code == 200

        # 发布前案例库和提报人都看不到；发布后不能解锁。
        assert staff.get(f"{BASE}/cases").json() == admin.get(f"{BASE}/cases").json()
        assert all(row["result"] is None for row in staff.get(f"{BASE}/submissions/mine").json()["current"])
        assert admin.post(f"{BASE}/periods/2026-12/publish").json()["stage"] == "published"
        assert admin.put(lock, json={"locked": False}).status_code == 409
        case = staff.get(f"{BASE}/cases/{first}").json()
        assert (case["tier"], case["main_kind"], case["sub_kinds"], case["after_text"]) == (2, "automation", ["skill"], "登记自动完成")
        assert case["playbook"]["nodes"] == ["取数|读清单|每天一次|清单／A", "!复核|看一眼||经办人"] and case["playbook"]["scenes"] == [["领用登记", "领用单", ""]]
        assert "score" not in case and "review_comment" not in case
        graded = reviewer.get(f"{BASE}/cases/{first}").json()
        assert (graded["score"], graded["rank"], graded["rubric"]) == (13, 1, ["成效 8/10", "推广 5/10"])

        sheet = {row["提报编号"]: row for row in exported(admin)}
        assert (sheet["2026-12-001"]["获奖结果"], sheet["2026-12-001"]["总分"], sheet["2026-12-001"]["每项奖金（元）"]) == ("二档", 13, 7)

        # 发布以后改介绍：评审人能改，同事马上看到；分数和名次不动，谁改的只给评审人看。
        book = {**case["playbook"], "watch": "先对口径，再试一周"}
        assert staff.put(f"{BASE}/cases/{first}/story", json={"playbook": book}).status_code == 403
        assert reviewer.put(f"{BASE}/cases/{first}/story", json={"after_text": " "}).status_code == 422
        assert reviewer.put(f"{item}/{first}/story", json={"after_text": "x"}).status_code == 409
        edited = reviewer.put(f"{BASE}/cases/{first}/story", json={"main_kind": "skill", "after_text": "登记和核对都自动完成", "playbook": book})
        assert edited.status_code == 200, edited.text
        assert (edited.json()["story_edited_by"], edited.json()["score"], edited.json()["rank"]) == ("评审甲", 13, 1) and edited.json()["story_edited_at"]
        shown = staff.get(f"{BASE}/cases/{first}").json()
        assert (shown["main_kind"], shown["sub_kinds"], shown["after_text"], shown["playbook"]["watch"]) == ("skill", [], "登记和核对都自动完成", "先对口径，再试一周")
        assert "story_edited_by" not in shown and shown["playbook"]["nodes"] == case["playbook"]["nodes"]

        # 提报人看得到自己没获奖的类别，看不到分数、评语和破例说明。
        own = json.dumps(staff.get(f"{BASE}/submissions/mine").json(), ensure_ascii=False)
        assert "够格，名额已满" in own and "有同事用过的记录" not in own and '"score"' not in own and "问过两位同事" not in own
        assert "够格，名额已满" not in json.dumps(other.get(f"{BASE}/cases").json(), ensure_ascii=False)
        for client in (staff, other, reviewer):
            client.close()


def draft():
    return {"main_kind": "skill", "before_text": "手工登记", "after_text": "自动登记",
            "playbook": {"summary": "取数后写表", "nodes": ["取数|读清单|每天一次|清单|Database", "写表|填台账||台账", "!复核|看一眼||经办人"], "pattern": "重复登记都能用", "watch": "先对口径",
                         "scenes": [["领用登记", "领用单", "领用台账", ""], ["来访登记", "来访单", "", "前台"]],
                         "cover": {"pain": "手工|登记", "change": "[自动]登记", "icon": "Trophy", "fig": "38", "unit": "分钟", "note": "每次节省", "flow": ["读清单", "填台账", "看一眼"]}}}


def rewrite(**more):
    """模型把每一处都改了，还在第 1 步后面加了一步、去掉了第 2 步。"""
    nodes = [{"from": 1, "step": "取数", "title": "读新清单", "tag": "", "value": "新清单", "human": False, "icon": "Search"},
             {"from": 0, "step": "核对", "title": "对数量", "tag": "", "value": "两张表", "human": False, "icon": "Scale"},
             {"from": 3, "step": "复核", "title": "抽查", "tag": "", "value": "组长", "human": True, "icon": ""}]
    return {"before_text": "新的原来", "after_text": "新的现在", "note": "新的说明", "summary": "新的思路", "pattern": "新的适用", "watch": "新的注意", "nodes": nodes,
            "scenes": [{"from": 1, "name": "新领用", "cells": ["新一", "新核对", "新三"]}, {"from": 0, "name": "车辆登记", "cells": ["车一", "车核对", "车三"]}],
            "pain": "新的麻烦", "change": "新的变化", "icon": "Bell", "missing": "没说用在哪个部门", **more}


def test_ai_only_changes_what_was_picked():
    old = draft()

    def run(*targets, **more):
        return review.revise(draft(), rewrite(**more), set(targets))

    # 只选一句：其他都是原样，记号也保留。
    one = run("watch")
    assert one["story"]["playbook"] == {**old["playbook"], "watch": "新的注意"} and one["story"]["before_text"] == "手工登记"
    assert (one["steps"], one["scenes"], one["missing"]) == ([0, 1, 2], [0, 1], "没说用在哪个部门")

    # 只选一格、一列：不碰步骤，也不碰别的格子。
    assert run("cell:0:0")["story"]["playbook"]["scenes"] == [["领用登记", "新一", "领用台账", ""], ["来访登记", "来访单", "", "前台"]]
    assert run("scene:0")["story"]["playbook"]["scenes"] == [["新领用", "新一", "领用台账", "新三"], ["来访登记", "来访单", "", "前台"]]

    # 选整张实现思路：步骤增删以后，对照表跟着换列，留下的格子还在自己那一步。
    idea = run("idea")
    book = idea["story"]["playbook"]
    assert idea["steps"] == [0, None, 2] and book["nodes"] == ["取数|读新清单||新清单|Search", "核对|对数量||两张表|Scale", "!复核|抽查||组长"]
    assert book["scenes"] == [["领用登记", "领用单", "新核对", ""], ["来访登记", "来访单", "", "前台"]]
    assert book["cover"]["flow"] == ["读新清单", "对数量", "抽查"] and book["pattern"] == "重复登记都能用"

    # 只选一步：没选的步骤不会因为模型漏写而丢。
    assert run("step:0")["story"]["playbook"]["nodes"] == ["取数|读新清单||新清单|Search", "核对|对数量||两张表|Scale", "写表|填台账||台账", "!复核|看一眼||经办人"]
    assert run("step:1", nodes=[])["story"]["playbook"]["nodes"] == old["playbook"]["nodes"]

    # 选整张怎么借鉴：场景可以增删。
    reuse = run("reuse")
    assert reuse["scenes"] == [0, None] and [row[0] for row in reuse["story"]["playbook"]["scenes"]] == ["新领用", "车辆登记"]

    # 封面：没变的话保留断行记号；认不得的图标不用；数字始终不动。
    cover = run("pain", "change", "icon", "overview", pain="手工，登记", icon="Rocket")["story"]["playbook"]["cover"]
    assert (cover["pain"], cover["change"], cover["icon"], cover["fig"], cover["unit"], cover["note"]) == ("手工|登记", "新的变化", "Trophy", "38", "分钟", "新的说明")


def test_ai_revision_is_returned_not_saved(settings, clock, model, monkeypatch):
    with authenticated_client(settings) as admin:
        staff, reviewer = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲")
        admin.post(f"{BASE}/periods")
        first = submit(staff, "来料登记")
        rules(settings)
        url, body = f"{BASE}/stories/{first}/revise", {"story": draft(), "targets": ["watch", "step:0"], "ask": "写得更具体"}
        assert reviewer.post(url, json=body).status_code == 409  # 还没开始评审
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        assert reviewer.post(f"{BASE}/periods/2026-12/reviews", json={}).status_code == 200
        kept = reviewer.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]["review"]["story"]
        ask = model.ask
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: rewrite() if ask(actor, instructions, content, name, schema) else {})
        assert staff.post(url, json=body).status_code == 403
        assert reviewer.post(url, json={**body, "targets": ["score"]}).status_code == 422 and reviewer.post(url, json={**body, "ask": ""}).status_code == 422
        answered = reviewer.post(url, json=body)
        assert answered.status_code == 200, answered.text
        assert answered.json()["story"]["playbook"]["watch"] == "新的注意" and answered.json()["missing"]
        name, _, content, _ = model.calls[-1]
        assert name == "revise" and "写得更具体" in content[0]["text"] and "nodes 第 1 项" in content[0]["text"] and "手工，登记" in content[0]["text"]
        assert reviewer.get(f"{BASE}/periods/2026-12/reviews").json()["items"][0]["review"]["story"] == kept
        for client in (staff, reviewer):
            client.close()


def test_ai_rescores_only_what_was_picked(settings, clock, model, monkeypatch):
    with authenticated_client(settings) as admin:
        staff, reviewer = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲")
        admin.post(f"{BASE}/periods")
        first = submit(staff, "来料登记")
        rules(settings)
        item, desk = f"{BASE}/reviews/{first}", f"{BASE}/periods/2026-12/reviews"
        assert reviewer.post(f"{item}/revise", json={"ask": "再看一遍"}).status_code == 409  # 还没开始评审
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        assert reviewer.post(desk, json={}).status_code == 200
        with postgres.transaction(settings.database_url, write=True) as db:  # 开评后换了规则，仍按开评时的那一版重看
            db.execute("INSERT INTO airesults_review_rules (version,prompt,items) VALUES ('新版','新的规则。',%s)", (json.dumps(ITEMS),))
        told = {"scores": {"result": {"value": 0, "why": "不该出现", "source": "截图 1"}, "spread": {"value": 9, "why": "采购和仓库都在用", "source": "评审补充"}},
                "reason": "不该出现", "verify": "used", "verify_note": "问过采购和仓库", "missing": "没说用了多久"}
        ask = model.ask
        monkeypatch.setattr(model, "ask", lambda actor, instructions, content, name, schema: ask(actor, instructions, content, name, schema) and told)
        assert staff.post(f"{item}/revise", json={"ask": "再看一遍"}).status_code == 403
        assert reviewer.post(f"{item}/revise", json={"targets": ["outcome"], "ask": "再看一遍"}).status_code == 422

        # 只选一项：没选的不动，不在分值里的取低一档（这里没变）；只返回，不保存。
        before = reviewer.get(desk).json()["items"][0]["review"]
        one = reviewer.post(f"{item}/revise", json={"targets": ["spread"], "ask": "采购和仓库都在用"})
        assert one.status_code == 200, one.text
        assert one.json() == {"why": {"spread": {"why": "采购和仓库都在用", "source": "评审补充"}}, "missing": "没说用了多久"}
        name, instructions, content, schema = model.calls[-1]
        assert name == "rescore" and instructions.startswith("按下面的小项打分。") and "采购和仓库都在用" in content[-1]["text"]
        assert sum(part["type"] == "input_image" for part in content) == 2
        assert list(schema["properties"]) == ["scores", "missing"] and list(schema["properties"]["scores"]["properties"]) == ["spread"]
        assert schema["properties"]["scores"]["properties"]["spread"]["properties"]["value"]["enum"] == [0, 5, 10]
        assert reviewer.get(desk).json()["items"][0]["review"] == before

        # 不选就是整项；没给的小项不动。保存后 AI 原来写的还在，改过的另存。
        whole = reviewer.post(f"{item}/revise", json={"ask": "问过，都在用"}).json()
        assert (whole["scores"], whole["verify"], whole["reason"]) == ({"result": 0}, "used", "不该出现")
        saved = reviewer.patch(item, json={"scores": {"spread": 10}, "why": one.json()["why"], "reason": "采购和仓库都在用它登记。", "verify": "used"})
        assert saved.status_code == 200, saved.text
        review_now = saved.json()["items"][0]["review"]
        assert review_now["ai"] == before["ai"] and review_now["edits"] == {"why": one.json()["why"], "reason": "采购和仓库都在用它登记。"}
        assert reviewer.patch(item, json={"why": {"result": {"why": "数量对得上", "source": "提报说明"}}}).json()["items"][0]["review"]["edits"]["why"].keys() == {"spread", "result"}
        for wrong in ({"result": {"why": "x", "source": "别的文件"}}, {"other": {"why": "x"}}):
            assert reviewer.patch(item, json={"why": wrong}).status_code == 422

        # 改过的判断随发布写进评审信息；锁定后不能再让 AI 改。
        assert reviewer.patch(item, json={"done": True}).status_code == 200
        assert admin.put(f"{item}/outcome", json={"outcome": "full"}).status_code == 200
        assert admin.put(f"{BASE}/periods/2026-12/lock", json={"locked": True}).status_code == 200
        assert reviewer.post(f"{item}/revise", json={"ask": "再看一遍"}).status_code == 409
        assert admin.post(f"{BASE}/periods/2026-12/publish").status_code == 200
        assert reviewer.get(f"{BASE}/cases/{first}").json()["review_comment"] == "采购和仓库都在用它登记。"
        for client in (staff, reviewer):
            client.close()


def test_each_reviewer_keeps_a_record(settings, clock, model):
    with authenticated_client(settings) as admin:
        staff, first, second = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲"), member(admin, settings, "judge2", 3, "评审乙")
        admin.post(f"{BASE}/periods")
        one = submit(staff, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        desk, item, people, lock = f"{BASE}/periods/2026-12/reviews", f"{BASE}/reviews/{one}", f"{BASE}/periods/2026-12/reviewers", f"{BASE}/periods/2026-12/lock"

        # 没指定时，两位评审人都算；只有管理员能调整名单，名单外的人只能看。
        started = first.post(desk, json={}).json()
        assert [person["name"] for person in started["reviewers"]] == ["评审甲", "评审乙"] and started["candidates"] == []
        ids = {person["name"]: person["id"] for person in started["reviewers"]}
        assert first.put(people, json={"reviewers": [ids["评审甲"]]}).status_code == 403
        assert admin.put(people, json={"reviewers": []}).status_code == 422
        assert admin.put(people, json={"reviewers": ["不在名单里"]}).status_code == 422
        assert admin.patch(item, json={"scores": {"result": 0}}).status_code == 409

        # 各改各的；自己没审完之前看不到别人的分。
        mine = first.patch(item, json={"scores": {"result": 3}, "reason": "甲的判断", "verify": "used", "verify_note": "问过一位同事", "done": True}).json()["items"][0]["review"]
        assert mine["total"] == 10 and [record["name"] for record in mine["records"]] == ["评审甲", "评审乙"]
        waiting = second.get(desk).json()["items"][0]["review"]
        assert waiting["total"] == 13 and waiting["final"] is None and waiting["reviewed_at"] is None
        assert waiting["records"][0]["reviewed_at"] and "scores" not in waiting["records"][0] and "甲的判断" not in json.dumps(waiting, ensure_ascii=False)
        assert "甲的判断" not in second.get(item).text and "甲的判断" in admin.get(item).text
        assert admin.put(f"{item}/outcome", json={"outcome": "2"}).status_code == 409
        assert "还有 1 项没审完（评审乙 1 项）" in admin.put(lock, json={"locked": True}).text

        # 都审完后先用看得最细的那份，管理员可以换；用谁的就按谁的分数和核实结果。
        assert admin.put(f"{item}/pick", json={"pick": "ai"}).status_code == 409
        done = second.patch(item, json={"verify": "unused", "done": True}).json()["items"][0]["review"]
        assert done["final"]["name"] == "评审甲"
        keys = {record["name"]: record["key"] for record in done["records"]}
        assert admin.put(lock, json={"locked": True}).status_code == 409  # 还没定结果
        assert first.put(f"{item}/pick", json={"pick": "ai"}).status_code == 403 and admin.put(f"{item}/pick", json={"pick": "0"}).status_code == 422

        def pick(key):
            final = admin.put(f"{item}/pick", json={"pick": key}).json()["items"][0]["review"]["final"]
            return final and (final["name"], final["total"], final["used"])

        assert [pick(key) for key in ("ai", keys["评审甲"], "", keys["评审乙"])] == [("AI 初审", 13, True), ("评审甲", 10, True), ("评审甲", 10, True), ("评审乙", 13, False)]
        assert done["records"][0]["edits"]["reason"] == "甲的判断" and done["scores"]["result"] == 6
        assert admin.put(f"{item}/outcome", json={"outcome": "2"}).status_code == 422
        # 选定的那份又改了内容，跟着变；别人改自己的不影响。
        assert second.patch(item, json={"verify": "used"}).json()["items"][0]["review"]["final"]["used"] is True
        assert pick(keys["评审甲"]) and second.patch(item, json={"verify": "unused"}).json()["items"][0]["review"]["final"]["name"] == "评审甲"

        # 选定的人移出名单后不算，用剩下的；加回来原来写的和选定的都还在。
        alone = admin.put(people, json={"reviewers": [ids["评审乙"]]}).json()["items"][0]["review"]
        assert alone["final"]["name"] == "评审乙" and len(alone["records"]) == 1 and pick("") == ("评审乙", 13, False)  # 只有一位评审人时不用选
        assert pick(keys["评审乙"])
        admin.put(people, json={"reviewers": list(ids.values())})
        assert pick(keys["评审甲"])
        assert admin.put(people, json={"reviewers": list(ids.values())}).json()["items"][0]["review"]["final"]["total"] == 10

        # 发布后写选定的那份，两份记录都还在。
        assert admin.put(f"{item}/outcome", json={"outcome": "2"}).status_code == 200
        assert admin.put(f"{item}/story", json={"confirmed": True}).status_code == 200
        assert first.get(f"{BASE}/reviews").json() == []
        assert admin.put(lock, json={"locked": True}).status_code == 200
        assert admin.put(people, json={"reviewers": [ids["评审乙"]]}).status_code == 409
        assert admin.post(f"{BASE}/periods/2026-12/publish").status_code == 200
        graded = first.get(f"{BASE}/cases/{one}").json()
        assert (graded["score"], graded["rubric"], graded["review_comment"]) == (10, ["成效 5/10", "推广 5/10"], "甲的判断")
        assert first.get(f"{BASE}/reviews").json() == ["2026-12"] and staff.get(item).status_code == 403
        assert {record["name"]: record["total"] for record in first.get(item).json()["records"]} == {"评审甲": 10, "评审乙": 13}
        for client in (staff, first, second):
            client.close()


def award(*items, missing=""):
    return {"items": [{"code": code, "outcome": outcome, "why": why, "reason": reason, "note": note}
                      for code, outcome, why, reason, note in ((*item, "", "", "")[:5] for item in items)], "missing": missing}


def row(number, owner, cap=1, total=50, outcome="", **more):
    return {"submission_id": f"s{number}", "code": f"c{number}", "name": f"成果{number}", "owner_name": owner, "outcome": outcome, "suggest_why": "", "exception_reason": "",
            "exception_note": "", "final": {"cap": cap, "total": total}, **more}


def test_award_answers_are_held_to_the_rules():
    # 第一次排：超名额的按分数留下，其余写名额已满；证据不够的降到能支持的档；同一人只留一项。
    rows = [row(1, "陈一", total=60), row(2, "林二", total=70), row(3, "周三", total=80), row(4, "吴四", cap=2), row(5, "郑五", cap=0), row(6, "陈一、王六", total=40)]
    made = review.award_of(rows, award(("c1", "1", "都在用"), ("c2", "1"), ("c3", "1"), ("c4", "1"), ("c5", "3", "", "有潜力，可以推广", "模型自己写的"), ("c6", "3")), True)
    assert [item["outcome"] for item in made["items"]] == ["full", "1", "1", "2", "evidence", "no"]
    assert made["items"][0]["why"] == "都在用" and all(not item["reason"] for item in made["items"])

    # 按要求改：只返回变化的；没说理由的破例不改并说明；说了理由的带上原因。
    rows = [row(1, "陈一", outcome="1"), row(2, "林二", cap=0, outcome="evidence"), row(3, "周三", cap=0, outcome="evidence")]
    made = review.award_of(rows, award(("c1", "1"), ("c2", "2"), ("c3", "3", "准备推广", "有潜力，可以推广", "下月推广")), False)
    assert [(item["id"], item["outcome"], item["note"]) for item in made["items"]] == [("s3", "3", "下月推广")]
    assert "成果2" in made["missing"]

    # 同一人换项：以这次改的为准，原来那项退下来。漏写的成果保持原样。
    rows = [row(1, "陈一", outcome="1"), row(2, "陈一", outcome="no"), row(3, "周三", outcome="2")]
    made = review.award_of(rows, award(("c1", "1"), ("c2", "2", "更值得")), False)
    assert {item["id"]: item["outcome"] for item in made["items"]} == {"s1": "no", "s2": "2"}

    # 本人已经有一项的，模型写「名额已满」也改成未入选，免得看着像名额不够。
    made = review.award_of([row(1, "陈一"), row(2, "陈一"), row(3, "周三")], award(("c1", "1"), ("c2", "full"), ("c3", "full")), True)
    assert [item["outcome"] for item in made["items"]] == ["1", "no", "full"]


def test_one_person_with_two_awards_cannot_be_locked():
    held = {"records": [], "story_confirmed_at": "2026-12-01"}
    one = review.checks([row(1, "陈一", outcome="1", **held), row(2, "陈一", outcome="no", **held), row(3, "周三", outcome="2", **held)])
    assert "person" not in {item["key"] for item in one}
    both = review.checks([row(1, "陈一", outcome="1", **held), row(2, "王六、陈一", outcome="3", **held)])
    assert [item["text"] for item in both if item["key"] == "person" and not item["ok"]] == ["有人获奖了两项，留一项"]


def test_award_suggestion_and_sending_for_final_review(settings, clock, model, monkeypatch):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, other, judge = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "lin", 2, "林二"), member(admin, settings, "judge", 3, "评审甲")
        admin.post(f"{BASE}/periods")
        one, two = submit(staff, "来料登记"), submit(other, "周报整理")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        judge.post(f"{BASE}/periods/2026-12/reviews", json={})
        period, item = f"{BASE}/periods/2026-12", f"{BASE}/reviews"

        # 有一项没审完，另一项也不能选定；没选定就不能让 AI 排。
        assert judge.patch(f"{item}/{one}", json={"done": True, "verify": "used"}).status_code == 200
        assert admin.put(f"{item}/{one}/pick", json={"pick": "ai"}).status_code == 409
        assert admin.post(f"{period}/award", json={}).status_code == 409
        judge.patch(f"{item}/{two}", json={"done": True, "verify": "used"})

        # AI 只给建议，不保存；存下来以后连同理由一起显示，管理员改了结果，建议还在。
        assert judge.post(f"{period}/award", json={}).status_code == 403
        codes = {row["id"]: row["code"] for row in admin.get(f"{period}/reviews").json()["items"]}
        model.award = award((codes[one], "2", "有同事用过"), (codes[two], "3", "刚开始用"))
        made = admin.post(f"{period}/award", json={}).json()["items"]
        assert [(entry["id"], entry["outcome"]) for entry in made] == [(one, "2"), (two, "3")]
        assert all(row["review"]["outcome"] == "" for row in admin.get(f"{period}/reviews").json()["items"])
        name, instructions, content, _ = model.calls[-1]
        assert name == "award" and "一档最多 2 项" in instructions and "评审稿" in instructions and "来料登记" in content[0]["text"]
        plan = [{"id": entry["id"], "outcome": entry["outcome"], "suggest": entry["outcome"], "suggest_why": entry["why"]} for entry in made]
        assert judge.put(f"{period}/award", json={"items": plan}).status_code == 403
        assert admin.put(f"{period}/award", json={"items": plan}).status_code == 200
        assert admin.put(f"{period}/award", json={"items": [{"id": one, "outcome": "1"}]}).status_code == 422  # 破例没写原因
        assert admin.put(f"{item}/{two}/outcome", json={"outcome": "full"}).status_code == 200
        kept = {row["id"]: row["review"] for row in admin.get(f"{period}/reviews").json()["items"]}
        assert (kept[one]["outcome"], kept[one]["suggest_why"]) == ("2", "有同事用过") and (kept[two]["outcome"], kept[two]["suggest"]) == ("full", "3")
        model.award = award((codes[one], "2", "有同事用过"), (codes[two], "3", "按要求补上"), missing="")
        assert [entry["id"] for entry in admin.post(f"{period}/award", json={"ask": "周报整理放三档"}).json()["items"]] == [two]
        assert "【管理员的要求】\n周报整理放三档" in model.calls[-1][2][0]["text"]

        # 弹窗：默认收件人存在数据库里，先空着；测试只发给选的人，标题带【测试】，不锁定。
        final = admin.get(f"{period}/final").json()
        assert final["can_send"] and final["defaults"] == [] and "共评审 2 项成果，二档 1 项" in final["text"] and judge.get(f"{period}/final").status_code == 403
        assert admin.put(f"{BASE}/final-reviewers", json={"userids": ["nobody"]}).status_code == 422
        assert admin.put(f"{BASE}/final-reviewers", json={"userids": ["li", "deng"]}).json() == ["li", "deng"]
        assert admin.get(f"{period}/final").json()["defaults"] == ["li", "deng"]
        for key in (one, two):
            assert admin.put(f"{item}/{key}/story", json={"confirmed": True}).status_code == 200
        fake.sent.clear()
        fake.cards.clear()
        tested = admin.post(f"{period}/notices/test", json={"kind": "final", "title": final["title"], "text": final["text"], "userids": ["zhang"]})
        assert tested.status_code == 200, tested.text
        assert fake.sent == [("zhang", final["text"])] and fake.cards[0]["title"] == "【测试】" + final["title"]
        assert admin.get(f"{period}/reviews").json()["period"]["locked_at"] is None

        # 一个都没送达就不锁定；部分没送达照样锁定，并记下是谁。解锁后送审记录清空。
        users = dict(fake.users)
        fake.users.clear()
        refused = admin.put(f"{period}/lock", json={"locked": True, "send_to": ["li"]})
        assert refused.status_code == 409 and "没有锁定" in refused.text and "黎五" in refused.text
        assert admin.get(f"{period}/reviews").json()["period"]["locked_at"] is None
        fake.users.update({key: value for key, value in users.items() if key != "deng"})
        locked = admin.put(f"{period}/lock", json={"locked": True, "send_to": ["li", "deng"]}).json()
        assert locked["period"]["locked_at"] and [(person["userid"], person["ok"]) for person in locked["final_to"]] == [("li", True), ("deng", False)]
        assert admin.post(f"{period}/award", json={}).status_code == 409 and admin.put(f"{period}/award", json={"items": plan}).status_code == 409
        opened = admin.put(f"{period}/lock", json={"locked": False}).json()
        assert opened["period"]["locked_at"] is None and opened["final_to"] == []

        # 终审：只有收到的人能看这一期；发送失败不会丢掉上一次的点评；规则没满足不能发布。
        fake.users["deng"] = users["deng"]
        li, deng = TestClient(create_app(settings)), TestClient(create_app(settings))
        for client, userid in ((li, "li"), (deng, "deng")):
            assert wecom_login(client, fake, userid).status_code == 303
        page, publish = f"{BASE}/finals/2026-12", f"{period}/publish"
        assert staff.get(page).status_code == 403 and admin.get(page).status_code == 403 and li.get(page).status_code == 409
        fake.cards.clear(), fake.sent.clear()
        locked = admin.put(f"{period}/lock", json={"locked": True, "send_to": ["li", "deng"]}).json()
        assert locked["period"]["final_waiting"] and locked["final_rule"] == "any" and fake.cards[-1]["url"].endswith("/?go=ai-results-final&period=2026-12")
        seen = li.get(page).json()
        assert (seen["month"], seen["total"], seen["done"], seen["rewards"]) == ("12 月", 2, None, None) and [entry["name"] for entry in seen["items"]] == ["来料登记"]
        shown = seen["items"][0]
        assert (shown["tier"], shown["people"], shown["axes"], shown["gain"], shown["after"]) == (2, ["陈一"], {"成效": 8, "推广": 5}, "38 分钟", "自动登记")
        assert "评审甲" not in json.dumps(seen, ensure_ascii=False)
        body = {"sent_at": seen["sent_at"], "overall": " 先看看 ", "comments": {one: "同意二档"}}
        assert li.put(f"{page}/draft", json=body).json()["draft"] == {"overall": "先看看", "comments": {one: "同意二档"}}
        assert deng.get(page).json()["draft"] == {"overall": "", "comments": {}}
        assert li.put(f"{page}/draft", json={**body, "comments": {two: "不在名单"}}).status_code == 422
        assert li.post(f"{page}/confirm", json={**body, "sent_at": "旧的"}).status_code == 409
        draft = admin.get(f"{period}/reviews").json()["final_to"][0]
        assert (draft["at"], draft["overall"], draft["comments"]) == (None, "", {}) and "还没有确定" in admin.post(publish).text
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='boss' WHERE username='test-admin'")
        fake.users["boss"] = {"userid": "boss", "name": "测试管理员", "department": [3], "main_department": 3, "status": 1}
        fake.error = 60020
        done = li.post(f"{page}/confirm", json=body).json()["done"]
        assert (done["name"], done["mine"], done["comments"]) == ("黎五", True, {one: "同意二档"}) and len(fake.cards) == 1
        assert li.put(f"{page}/draft", json=body).status_code == 409
        # 一人确定即可：另一位看到的是已处理；通知没发成会补发，只发一次。
        assert deng.get(page).json()["done"]["mine"] is False and deng.post(f"{page}/confirm", json=body).status_code == 409
        fake.error = None
        admin.app.state.review_desk.store.send_due_notifications(), admin.app.state.review_desk.store.send_due_notifications()
        assert fake.sent[1:] == [("boss", "黎五已确定结果，写了 2 条点评。请查看后公布。")]
        assert fake.cards[-1]["title"] == "AI成果共享 · 12 月期终审已确定" and fake.cards[-1]["url"].endswith("/?go=ai-results-review")

        # 解锁后确定作废，点评留着；没锁成时还在，重新送审才换掉。
        kept = admin.put(f"{period}/lock", json={"locked": False}).json()["final_to"]
        assert [(person["userid"], person["at"], person["overall"]) for person in kept] == [("li", None, "先看看")]
        assert li.get(page).status_code == 409
        fake.error = 60020
        assert admin.put(f"{period}/lock", json={"locked": True, "send_to": ["deng"]}).status_code == 409
        fake.error = None
        assert admin.get(f"{period}/reviews").json()["final_to"] == kept

        # 全员确定：差一人时不能发布，也不通知管理员；重新送审后旧页面不能确定。
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_review_rules SET rewards=%s", (json.dumps({key: {"money": 7, "pbc": 9} for key in "123"}),))
            db.execute("UPDATE airesults_periods SET final_sent_at='x'")
        again = admin.put(f"{period}/lock", json={"locked": True, "send_to": ["li", "deng"], "rule": "all"}).json()
        assert again["final_rule"] == "all" and all(not person["overall"] for person in again["final_to"])
        fake.sent.clear()
        fresh = li.get(page).json()
        assert fresh["rewards"]["1"] == {"money": 7, "pbc": 9} and fresh["draft"] == {"overall": "", "comments": {}}
        half = li.post(f"{page}/confirm", json={"sent_at": fresh["sent_at"]}).json()
        assert half["done"]["mine"] and half["waiting"] == ["丁一"] and admin.post(publish).status_code == 409 and not fake.sent
        assert deng.get(page).json()["done"] is None
        assert deng.post(f"{page}/confirm", json={"sent_at": fresh["sent_at"]}).json()["waiting"] == []
        assert fake.sent == [("boss", "黎五、丁一已确定结果，没有写点评。请查看后公布。")]
        assert admin.get(f"{period}/reviews").json()["period"]["final_waiting"] is False

        # 不送审直接锁定，上次的记录清掉，可以发布。
        admin.put(f"{period}/lock", json={"locked": False})
        alone = admin.put(f"{period}/lock", json={"locked": True}).json()
        assert alone["final_to"] == [] and alone["period"]["final_waiting"] is False and li.get(page).status_code == 403
        admin.put(f"{period}/lock", json={"locked": False})
        li.close(), deng.close()

        # 换了用谁的分，只有这一项按新的分重新定，AI 按原来那份写的理由不再显示；重复选同一份不影响。
        assert admin.put(f"{item}/{one}/pick", json={"pick": "ai"}).status_code == 200
        after = {row["id"]: row["review"] for row in admin.get(f"{period}/reviews").json()["items"]}
        assert (after[one]["outcome"], after[one]["suggest"], after[one]["suggest_why"]) == ("2", "2", "") and after[two]["outcome"] == "full"
        assert admin.put(f"{item}/{one}/outcome", json={"outcome": "2"}).status_code == 200
        assert admin.put(f"{item}/{one}/pick", json={"pick": "ai"}).json()["items"][0]["review"]["outcome"] == "2"


def test_interrupted_review_continues_after_restart(settings, clock, model):
    with authenticated_client(settings) as admin:
        admin.post(f"{BASE}/periods")
        submission = submit(admin, "来料登记")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        assert admin.post(f"{BASE}/periods/2026-12/reviews", json={}).status_code == 200
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_reviews SET ai_status='running',ai=NULL")
    with TestClient(create_app(settings)):
        with postgres.transaction(settings.database_url) as db:
            assert db.execute("SELECT submission_id,ai_status,ai IS NOT NULL FROM airesults_reviews").fetchall() == [(submission, "done", True)]


def test_attachments_are_opened_for_the_model(tmp_path):
    def read(name, raw, image=False):
        path = tmp_path / "one"
        path.write_bytes(raw)
        return review.read_attachment({"id": "x", "filename": name, "image": image}, path)

    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr("技能/SKILL.md", "先取数再写表")
        bundle.writestr("技能/图.bin", b"\x00")
    text, pictures = read("技能.zip", archive.getvalue())
    assert "技能/图.bin" in text and "先取数再写表" in text and pictures == []
    # 长截图切成几段，免得缩小后看不清字。
    tall = io.BytesIO()
    Image.new("RGB", (400, 2400), "white").save(tall, "PNG")
    assert len(read("长图.png", tall.getvalue(), image=True)[1]) == 4 and len(read("短图.png", picture(), image=True)[1]) == 1
    assert read("坏的.docx", b"not a file") == ("", []) and read("说明.md", "怎么用".encode()) == ("怎么用", [])


def test_rules_are_not_in_the_repository():
    """仓库是公开的：代码和迁移里没有正式规则的分值。"""
    root = Path(__file__).resolve().parents[1]
    source = (root / "api/migrations/postgresql/0067_airesults_reviews.sql").read_text(encoding="utf-8")
    assert "INSERT INTO airesults_review_rules" not in source


def test_review_starts_by_itself_when_reviewers_were_chosen(settings, clock, model):
    """截止前选好评审人，到点自动开始初审；没选人的停在截止，等管理员来选。"""
    with authenticated_client(settings) as admin:
        reviewer, staff = member(admin, settings, "auto-reviewer", 3), member(admin, settings, "auto-staff", 2)
        rules(settings)
        assert admin.post(f"{BASE}/periods").status_code == 201
        submit(staff, "来料登记")
        people, desk = f"{BASE}/periods/2026-12/reviewers", admin.app.state.review_desk
        chosen = reviewer.get("/api/me").json()["id"]
        assert reviewer.put(people, json={"reviewers": [chosen]}).status_code == 403
        find = admin.app.state.identities.get_user
        stage = lambda: admin.get(f"{BASE}/periods/2026-12/reviews").json()  # noqa: E731
        desk.start_due(find)
        assert stage()["period"]["stage"] == "collecting"
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        desk.start_due(find)
        assert stage()["period"]["stage"] == "closed" and not model.calls
        clock["now"] = datetime(2026, 12, 10, 2, 0, tzinfo=UTC)
        assert [row["id"] for row in admin.put(people, json={"reviewers": [chosen]}).json()["reviewers"]] == [chosen]
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        desk.start_due(find)
        after = stage()
        assert after["period"]["stage"] == "reviewing" and [row["review"]["ai_status"] for row in after["items"]] == ["done"]
        assert [row["id"] for row in after["reviewers"]] == [chosen]
        calls = len(model.calls)
        desk.start_due(find)
        assert len(model.calls) == calls


def test_list_is_arranged_by_itself_once_everyone_is_done(settings, clock, model, monkeypatch):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002", "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        staff, other = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "lin", 2, "林二")
        first, second = member(admin, settings, "judge", 3, "评审甲"), member(admin, settings, "judge2", 3, "评审乙")
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='li' WHERE display_name='评审乙'")
        admin.post(f"{BASE}/periods")
        one, two = submit(staff, "来料登记"), submit(other, "周报整理")
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        period, item = f"{BASE}/periods/2026-12", f"{BASE}/reviews"
        codes = {row["id"]: row["code"] for row in first.post(f"{period}/reviews", json={}).json()["items"]}
        for key in (one, two):
            assert first.patch(f"{item}/{key}", json={"verify": "used", "verify_note": "问过同事", "done": True}).status_code == 200

        # 提醒只发给没审完的人，刚提醒过不再发；自己没审完不算。
        fake.sent.clear()
        assert staff.post(f"{period}/reviewers/remind").status_code == 403
        told = first.post(f"{period}/reviewers/remind")
        assert told.status_code == 200 and told.json()["undelivered"] == [] and [userid for userid, _ in fake.sent] == ["li"] and "还有 2 项等你审" in json.dumps(fake.cards, ensure_ascii=False)
        assert first.post(f"{period}/reviewers/remind").status_code == 409
        assert not any(name == "award" for name, *_ in model.calls)

        # 最后一项审完，名单自己排好；分不一样的那项由 AI 说明用谁的分，换一位的分会怎样也算好。
        entry = {"code": codes[one], "outcome": "2", "why": "有同事用过", "reason": "", "note": "", "use": "评审甲", "use_why": "他问过在用的同事"}
        model.award = {"items": [entry, {**entry, "code": codes[two], "outcome": "3", "use": "", "use_why": ""}], "missing": ""}
        second.patch(f"{item}/{two}", json={"verify": "used", "done": True})
        second.patch(f"{item}/{one}", json={"scores": {"result": 0}, "verify": "used", "done": True})
        desk = admin.get(f"{period}/reviews").json()
        keys = {record["name"]: record["key"] for record in desk["items"][0]["review"]["records"]}
        review_of = {row["id"]: row["review"] for row in desk["items"]}
        assert desk["award_status"] == "done" and [review_of[key]["outcome"] for key in (one, two)] == ["2", "3"]
        asked = next(content for name, _, content, _ in model.calls if name == "award")[0]["text"]
        assert asked.count("几位评审人") == 1
        assert (review_of[one]["pick_ai"], review_of[one]["pick_why"]) == (keys["评审甲"], "他问过在用的同事")
        assert review_of[one]["routes"] == {keys["评审甲"]: "2", keys["评审乙"]: "no"}

        # 管理员换成另一位的分，按那份重新定；自己定过的，AI 重排时不动。
        assert admin.put(f"{item}/{one}/pick", json={"pick": keys["评审乙"]}).json()["items"][0]["review"]["outcome"] == "no"
        assert admin.put(f"{item}/{one}/pick", json={"pick": ""}).json()["items"][0]["review"]["outcome"] == "2"
        assert admin.put(f"{item}/{two}/outcome", json={"outcome": "full"}).status_code == 200
        assert first.post(f"{period}/award/start").status_code == 403
        again = admin.post(f"{period}/award/start")
        assert again.status_code == 200, again.text
        assert [row["review"]["outcome"] for row in admin.get(f"{period}/reviews").json()["items"]] == ["2", "full"]
        for client in (staff, other, first, second):
            client.close()
