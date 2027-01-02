import io
import json
import zipfile
from datetime import UTC, datetime

import httpx
import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from PIL import Image

from api import airesults, postgres, wecom
from api.identity import wecom_avatar
from api.cli import main as cli
from api.main import create_app
from api.settings import Settings
from api.workbenches import default_workbench_modes
from tests.helpers import authenticated_client, open_session
from tests.test_wecom_directory import FakeWeCom, wecom_login

BASE = "/api/workbenches/airesults"
FIELDS = {"name": "研发领料单生成", "kinds": ["automation", "skill"], "problem": "原来按 RD 手工做领料单，每次 40 分钟；现在 2 分钟。",
          "usage": "在 WorkBuddy 里说一句话并给出 RD 号。", "effect": "跨部门协同、办公提效", "reuse_scope": "department"}


def picture() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(output, "PNG")
    return output.getvalue()


@pytest.fixture
def clock(monkeypatch):
    """可拨动的时钟：期次阶段只看时间。"""
    state = {"now": datetime(2026, 12, 10, 2, 0, tzinfo=UTC)}
    monkeypatch.setattr(airesults, "_now", lambda: state["now"])
    return state


@pytest.fixture
def settings(tmp_path):
    return Settings.from_data_dir(tmp_path / "data", workbench_modes=dict(default_workbench_modes(), airesults="active"))


def member(admin, settings, username, level, name=None):
    created = admin.post("/api/users", json={"username": username, "display_name": name or username, "scope_levels": {"airesults": level} if level else {}})
    assert created.status_code == 201, created.text
    client = TestClient(create_app(settings))
    open_session(client, settings, username)
    return client


def upload(client, submission_id, role, name="截图.png", content=None):
    return client.put(f"{BASE}/submissions/{submission_id}/attachments/{role}", params={"filename": name}, content=content or picture())


def test_stays_closed_until_enabled(tmp_path):
    with authenticated_client(Settings.from_data_dir(tmp_path / "data")) as admin:
        assert {"id": "airesults", "mode": "off"} in admin.get("/api/workbenches").json()
        assert admin.get(f"{BASE}/state").status_code == 404


def test_submission_lifecycle(settings, clock):
    with authenticated_client(settings) as admin:
        staff = member(admin, settings, "liang", 2, "凌四")
        other = member(admin, settings, "huang", 2)
        outsider = member(admin, settings, "nobody", 0)
        assert outsider.get(f"{BASE}/state").status_code == 403
        # 没有期次时不能提报；只有管理员能建期次。
        assert staff.post(f"{BASE}/submissions", json={}).status_code == 409
        assert staff.post(f"{BASE}/periods").status_code == 403
        period = admin.post(f"{BASE}/periods").json()
        assert (period["id"], period["stage"], period["closing_soon"]) == ("2026-12", "collecting", False)
        assert period["closes_at"] == "2026-12-20T15:59:00+00:00"
        assert staff.get(f"{BASE}/state").json()["period"]["id"] == "2026-12"

        # 草稿可以不完整；提交前要补齐必填项和两类附件。
        draft = staff.post(f"{BASE}/submissions", json={"name": "研发领料单生成"}).json()
        assert draft["status"] == "draft" and draft["code"] is None and draft["owner_name"] == "凌四"
        assert draft["missing"] == ["AI成果类型", "成果解决了什么工作问题", "成果如何使用", "成果取得了哪些效果", "成果目前的复用范围", "成果文件", "成果佐证材料"]
        path = f"{BASE}/submissions/{draft['id']}"
        assert staff.post(f"{path}/submit").status_code == 422
        assert staff.patch(path, json={"kinds": ["wrong"]}).status_code == 422
        saved = staff.patch(path, json=FIELDS).json()
        # 类型和成效都可多选，按选项顺序保存；成效用「、」连成一段
        assert (saved["kinds"], saved["effect"]) == (["skill", "automation"], "办公提效、跨部门协同")
        assert staff.patch(path, json={"effect": "办公提效、节省时间"}).status_code == 422
        package = io.BytesIO()
        with zipfile.ZipFile(package, "w") as archive:
            archive.writestr("SKILL.md", "# 领料单")
        assert upload(staff, draft["id"], "file", "领料单技能.zip", package.getvalue()).status_code == 201
        assert upload(staff, draft["id"], "proof", "run.exe", b"MZ").status_code == 422
        assert upload(staff, draft["id"], "proof", "伪装.png", b"not a picture").status_code == 422
        shot = upload(staff, draft["id"], "proof").json()
        assert shot["image"] and shot["content_type"] == "image/png"
        # WebP 截图按图片收，不靠系统的扩展名表
        webp = io.BytesIO()
        Image.new("RGB", (8, 8), "white").save(webp, "WEBP")
        shot_webp = upload(staff, draft["id"], "proof", "界面.webp", webp.getvalue()).json()
        assert shot_webp["image"] and shot_webp["content_type"] == "image/webp"
        staff.delete(f"{BASE}/submissions/{draft['id']}/attachments/{shot_webp['id']}")
        # 别人的提报既看不到也改不了。
        assert other.get(path).status_code == 404 and other.patch(path, json={"name": "x"}).status_code == 404
        assert upload(other, draft["id"], "proof").status_code == 404
        assert other.get(f"{BASE}/attachments/{shot['id']}").status_code == 404

        submitted = staff.post(f"{path}/submit").json()
        assert (submitted["status"], submitted["code"], submitted["missing"]) == ("submitted", "2026-12-001", [])
        # 截止前可以改，但不能改成不完整，也不能删掉最后一个附件。
        assert staff.patch(path, json={"name": "研发领料单自动生成"}).json()["name"] == "研发领料单自动生成"
        assert staff.patch(path, json={"problem": " "}).status_code == 422
        assert staff.delete(f"{path}/attachments/{shot['id']}").status_code == 409
        assert staff.delete(path).status_code == 409
        # 撤回变回草稿，编号保留；再提交沿用。
        assert staff.post(f"{path}/withdraw").json()["status"] == "draft"
        assert staff.post(f"{path}/submit").json()["code"] == "2026-12-001"
        second = other.post(f"{BASE}/submissions", json=FIELDS).json()
        upload(other, second["id"], "file"), upload(other, second["id"], "proof")
        assert other.post(f"{BASE}/submissions/{second['id']}/submit").json()["code"] == "2026-12-002"
        spare = staff.post(f"{BASE}/submissions", json={}).json()
        assert staff.delete(f"{BASE}/submissions/{spare['id']}").status_code == 204

        mine = staff.get(f"{BASE}/submissions/mine").json()
        assert [item["code"] for item in mine["current"]] == ["2026-12-001"] and mine["past"] == []
        overview = staff.get(f"{BASE}/overview").json()
        assert overview["current"]["submitted"] == 2 and overview["mine"] == {"submitted": 1, "drafts": 0}
        assert overview["current"]["daily"][-1] == 2 and len(overview["current"]["daily"]) == 10
        assert {"problem", "usage"}.isdisjoint(overview["latest"][0])
        image = staff.get(f"{BASE}/attachments/{shot['id']}")
        assert image.status_code == 200 and image.headers["content-type"] == "image/png" and image.headers["content-disposition"].startswith("inline")

        # 提报管理与导出只给评审人。
        reviewer = member(admin, settings, "judge", 3)
        assert staff.get(f"{BASE}/periods/2026-12/submissions").status_code == 403
        listing = reviewer.get(f"{BASE}/periods/2026-12/submissions").json()
        assert [item["code"] for item in listing["items"]] == ["2026-12-001", "2026-12-002"]
        sheet = load_workbook(io.BytesIO(reviewer.get(f"{BASE}/periods/2026-12/export.xlsx").content)).active
        assert [cell.value for cell in sheet[2]][:7] == ["2026-12-001", "已提交", "凌四", None, None, "研发领料单自动生成", "技能、自动化／工作流"]
        with zipfile.ZipFile(io.BytesIO(reviewer.get(f"{BASE}/periods/2026-12/attachments.zip").content)) as archive:
            assert "2026-12-001 研发领料单自动生成/成果文件/领料单技能.zip" in archive.namelist() and len(archive.namelist()) == 4
        assert not list((settings.data_dir / "ai-results").glob(".export-*"))
        # 附件随数据快照备份。
        from api.operations import _snapshot_sources
        assert sum(1 for path in _snapshot_sources(settings) if path.parent.parent.name == "ai-results") == 4

        # 即将截止，然后截止：不能再提报和修改。
        clock["now"] = datetime(2026, 12, 18, 2, 0, tzinfo=UTC)
        assert staff.get(f"{BASE}/state").json()["period"]["closing_soon"] is True
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        assert staff.get(f"{BASE}/state").json()["period"]["stage"] == "closed"
        assert staff.patch(path, json={"name": "迟了"}).status_code == 409
        assert staff.post(f"{BASE}/submissions", json={}).status_code == 409
        assert staff.post(f"{path}/withdraw").status_code == 409

        # 评审人开始评审；没有评审结果时不能发布。
        assert reviewer.post(f"{BASE}/periods/2026-12/publish").status_code == 403
        assert reviewer.post(f"{BASE}/periods/2026-12/review").json()["stage"] == "reviewing"
        assert admin.post(f"{BASE}/periods/2026-12/publish").status_code == 409
        assert admin.post(f"{BASE}/periods").json()["id"] == "2027-01"
        assert admin.post(f"{BASE}/periods").status_code == 409
        for client in (staff, other, outsider, reviewer):
            client.close()


def test_partners_share_one_submission(settings, clock):
    with authenticated_client(settings) as admin:
        staff, mate, other = (member(admin, settings, key, 2, name) for key, name in (("liang", "凌四"), ("huang", "黄五"), ("wu", "吴六")))
        admin.post(f"{BASE}/periods")
        found = staff.get(f"{BASE}/colleagues", params={"q": "黄"}).json()
        assert [person["name"] for person in found] == ["黄五"]
        mate_id = found[0]["id"]
        draft = staff.post(f"{BASE}/submissions", json={**FIELDS, "scope_note": "仓库两人每天用", "partners": [mate_id]}).json()
        assert (draft["owner_name"], draft["scope_note"]) == ("凌四、黄五", "仓库两人每天用")
        assert draft["partners"] == [{"id": mate_id, "name": "黄五"}]
        # 草稿只有提报人看得到；提交以后一起做的人能看、能改，别人不行。
        assert mate.get(f"{BASE}/submissions/mine").json()["current"] == []
        proof = upload(staff, draft["id"], "proof").json()["id"]
        upload(staff, draft["id"], "file")
        assert staff.post(f"{BASE}/submissions/{draft['id']}/submit").json()["owner_name"] == "凌四、黄五"
        assert [item["lead"] for item in mate.get(f"{BASE}/submissions/mine").json()["current"]] == [False]
        assert mate.get(f"{BASE}/attachments/{proof}").status_code == 200 and other.get(f"{BASE}/attachments/{proof}").status_code == 404
        assert mate.patch(f"{BASE}/submissions/{draft['id']}", json={"problem": "原来要 40 分钟"}).json()["problem"] == "原来要 40 分钟"
        assert other.patch(f"{BASE}/submissions/{draft['id']}", json={"problem": "x"}).status_code == 404
        # 撤回和改一起做的人只有提报人可以。
        assert mate.post(f"{BASE}/submissions/{draft['id']}/withdraw").status_code == 404
        assert mate.patch(f"{BASE}/submissions/{draft['id']}", json={"partners": []}).status_code == 403
        board = staff.get(f"{BASE}/overview").json()["leaderboard"]
        assert [(row["owner_name"], row["submitted"]) for row in board] == [("凌四", 1)]
        assert staff.patch(f"{BASE}/submissions/{draft['id']}", json={"partners": []}).json()["owner_name"] == "凌四"
        assert mate.get(f"{BASE}/submissions/mine").json()["current"] == []
        assert staff.patch(f"{BASE}/submissions/{draft['id']}", json={"partners": ["不存在"]}).status_code in (400, 422)


def test_period_settings(settings, clock):
    with authenticated_client(settings) as admin:
        clock["now"] = datetime(2026, 11, 25, tzinfo=UTC)
        admin.post(f"{BASE}/periods")
        period = admin.post(f"{BASE}/periods").json()
        assert (period["id"], period["stage"]) == ("2026-12", "upcoming")
        path = f"{BASE}/periods/2026-12"
        changed = admin.patch(path, json={"opens_at": "2026-12-02T00:00", "closes_at": "2026-12-22T18:00", "soon_days": 5,
                                          "closed_tip": "下期 1 月 1 日开放", "notify": {"remind": False}}).json()
        assert changed["opens_at"] == "2026-12-01T16:00:00+00:00" and changed["closes_at"] == "2026-12-22T10:00:00+00:00"
        assert changed["soon_days"] == 5 and changed["notify"] == {"open": True, "remind": False, "publish": True}
        assert admin.patch(path, json={"closes_at": "2026-12-01T00:00"}).status_code == 422
        assert admin.patch(path, json={"soon_days": 9}).status_code == 422
        clock["now"] = datetime(2026, 12, 5, tzinfo=UTC)
        assert admin.patch(path, json={"opens_at": "2026-12-03T00:00"}).status_code == 409
        assert admin.patch(path, json={"closes_at": "2026-12-25T23:59"}).status_code == 200
        clock["now"] = datetime(2026, 12, 26, tzinfo=UTC)
        assert admin.patch(path, json={"soon_days": 2}).status_code == 409
        assert admin.patch(path, json={"closed_tip": "已结束"}).json()["closed_tip"] == "已结束"


def test_import_publishes_case_library(settings, clock, tmp_path, capsys):
    pictures = tmp_path / "pics"
    pictures.mkdir()
    (pictures / "1-0.png").write_bytes(picture())
    case = {"owner_name": "测试管理员", "department": "总经办", "department_path": "职能中心 / 总经办", "usage": "打开网页", "problem": "原来靠口头通知",
            "reuse_scope": "center", "rubric": ["实际成效 31/35"], "review_comment": "评语", "review_ask": "待核", "review_compare": "上版 78 分",
            "before_text": "口头通知", "after_text": "自动推送", "effect_text": "16 批变更已推送", "method_text": "定时快照"}
    package = {"period": {"id": "2026-11", "opens_at": "2026-11-01T00:00", "closes_at": "2026-11-20T23:59", "review_started_at": "2026-11-24T09:12",
                          "published_at": "2026-11-27T11:12", "share_at": "2026-12-12T14:30", "share_place": "三楼大会议室"},
               "cases": [{**case, "seq": 28, "name": "BOM-AI识别变化推送", "main_kind": "app", "sub_kinds": ["automation"], "legacy_forms": "自动化任务、系统",
                          "rank": 1, "score": 77, "tier": 2, "share_order": 1, "playbook": {"summary": "每天抓快照"},
                          "pictures": [{"src": "1-0.png", "label": "佐证材料 · 信息推送界面 (1).png"}]},
                         {**case, "seq": 3, "owner_name": "李某", "name": "客服可视化工作台", "main_kind": "app", "rank": 12, "score": 60.5, "standing": "候补"}]}
    source = tmp_path / "package.json"
    source.write_text(json.dumps(package, ensure_ascii=False), encoding="utf-8")
    with authenticated_client(settings) as admin:
        me = admin.get("/api/me").json()
        assert cli(["airesults-import", str(source), "--pictures", str(pictures)], settings=settings) == 0
        assert '"applied": false' in capsys.readouterr().out and admin.get(f"{BASE}/periods").json() == []
        assert cli(["airesults-import", str(source), "--pictures", str(pictures), "--apply"], settings=settings) == 0
        assert cli(["airesults-import", str(source), "--pictures", str(pictures), "--apply"], settings=settings) != 0

        staff = member(admin, settings, "liang", 2)
        library = staff.get(f"{BASE}/cases").json()
        assert [p["id"] for p in library["periods"]] == ["2026-11"] and library["periods"][0]["cases"] == 2
        first = next(item for item in library["items"] if item["code"] == "2026-11-028")
        assert (first["tier"], first["main_kind"], first["sub_kinds"], first["share_order"], first["after_text"]) == (2, "app", ["automation"], 1, "自动推送")
        assert first["pictures"][0]["label"] == "佐证材料 · 信息推送界面 (1)"
        # 员工看不到分数、评语和候补。
        assert first["rank"] is None and {"score", "standing", "review_comment"}.isdisjoint(first)
        detail = staff.get(f"{BASE}/cases/{first['id']}").json()
        # 列表带 detail 时每项和单项详情一样，员工仍看不到评审信息。
        assert "usage" not in first and next(i for i in staff.get(f"{BASE}/cases", params={"detail": True}).json()["items"] if i["id"] == first["id"]) == detail
        assert detail["playbook"] == {"summary": "每天抓快照"} and detail["usage"] == "打开网页" and "rubric" not in detail
        assert staff.get(f"{BASE}/attachments/{first['pictures'][0]['id']}").status_code == 200
        assert staff.put(f"{BASE}/cases/{first['id']}/recommended", json={"value": True}).status_code == 403

        reviewer = member(admin, settings, "judge", 3)
        seen = reviewer.get(f"{BASE}/cases/{first['id']}").json()
        assert (seen["score"], seen["rank"], seen["rubric"], seen["review_ask"]) == (77.0, 1, ["实际成效 31/35"], "待核")
        other = next(item for item in reviewer.get(f"{BASE}/cases", params={"period": "2026-11"}).json()["items"] if item["code"] == "2026-11-003")
        assert other["standing"] == "候补" and other["score"] == 60.5
        assert reviewer.put(f"{BASE}/cases/{other['id']}/recommended", json={"value": True}).json()["recommended"] is True
        assert staff.get(f"{BASE}/overview").json()["library"] == {"total": 2, "awarded": 1, "recommended": 1, "latest_period": "2026-11", "latest_added": 2}

        # 按姓名对上了账号的提报人能在往期提报里看到结果。
        mine = admin.get(f"{BASE}/submissions/mine").json()
        assert mine["period"]["id"] == "2026-11" and mine["current"][0]["result"]["tier"] == 2 and me["display_name"] == "测试管理员"
        clock["now"] = datetime(2026, 12, 10, 3, 0, tzinfo=UTC)
        assert admin.post(f"{BASE}/periods").json()["id"] == "2026-12"
        past = admin.get(f"{BASE}/submissions/mine").json()["past"]
        assert past[0]["period"]["id"] == "2026-11" and past[0]["items"][0]["result"] == {"main_kind": "app", "sub_kinds": ["automation"], "tier": 2, "recommended": False, "share_order": 1}

        # 共享会：举行前可调名单和上传 PPT，举行后名单不能再改。
        share = f"{BASE}/periods/2026-11/share"
        assert reviewer.put(share, json={"order": []}).status_code == 403
        assert admin.put(share, json={"at": "2026-12-12T14:30", "place": "三楼大会议室", "order": [other["id"], first["id"]]}).json()["share"]["done"] is False
        assert staff.get(f"{BASE}/cases/{other['id']}").json()["share_order"] == 1
        deck = io.BytesIO()
        Image.new("RGB", (8, 8)).save(deck, "PDF")
        assert upload(staff, first["id"], "deck", "分享.pdf", deck.getvalue()).status_code == 404
        assert upload(admin, first["id"], "deck", "分享.png").status_code == 422
        added = upload(admin, first["id"], "deck", "分享.pdf", deck.getvalue())
        assert added.status_code == 201
        assert staff.get(f"{BASE}/cases/{first['id']}").json()["decks"][0]["filename"] == "分享.pdf"
        # 转好的逐页预览存盘后直接返回，不用再转一次（服务重启也一样）
        store = airesults.AiResultsStore(settings.database_url, settings.data_dir).preview_store(added.json()["id"], pdf=True)
        store.parent.mkdir(parents=True, exist_ok=True)
        store.write_bytes(b"<figure>stored-pages</figure>")
        seen = staff.get(f"{BASE}/attachments/{added.json()['id']}/preview", params={"reader": "pages"})
        assert seen.status_code == 200 and "stored-pages" in seen.text
        clock["now"] = datetime(2026, 12, 13, tzinfo=UTC)
        assert admin.put(share, json={"order": []}).status_code == 409
        assert admin.patch(f"{BASE}/periods/2026-11", json={"closed_tip": "x"}).status_code == 409
        staff.close(), reviewer.close()



class FakeMessages(FakeWeCom):
    """在通讯录之外再接住应用消息。"""

    def __init__(self):
        super().__init__()
        self.departments += [{"id": 4, "name": "职能中心", "parentid": 1, "order": 70}, {"id": 5, "name": "总经办", "parentid": 4, "order": 60},
                             {"id": 6, "name": "财务部", "parentid": 4, "order": 50}]
        self.users["li"] = {"userid": "li", "name": "黎五", "department": [5], "main_department": 5, "status": 1}
        self.sent = []
        self.cards = []

    def __call__(self, request):
        if request.url.path == "/cgi-bin/message/send" and not self.error:
            body = json.loads(request.content)
            assert request.method == "POST" and request.url.params["access_token"] == "token"
            assert (body["msgtype"], body["agentid"]) == ("textcard", 1000002)
            card = body["textcard"]
            self.cards.append(card)
            target = body.get("touser") or "party:" + body["toparty"]
            if body.get("touser") and body.get("toparty"):
                target = body["touser"] + "+party:" + body["toparty"]
            self.sent.append((target, card["description"]))
            missing = [value for value in body.get("touser", "").split("|") if value and value != "@all" and value not in self.users]
            return httpx.Response(200, json={"errcode": 0, "invaliduser": "|".join(missing), "invalidparty": ""})
        return super().__call__(request)


def test_import_submissions_into_open_period(settings, clock, tmp_path, capsys):
    files = tmp_path / "files"
    files.mkdir()
    (files / "a.png").write_bytes(picture())
    item = {**FIELDS, "owner_name": "测试管理员", "submitted_at": "2026-12-05T10:00", "attachments": [{"src": "a.png", "role": "proof", "name": "界面.png"}]}
    package = {"period": "2026-12", "items": [item, {"owner_name": "查无此人", "name": "考勤表自动汇总", "kinds": ["automation"]}]}
    source = tmp_path / "submissions.json"
    source.write_text(json.dumps(package, ensure_ascii=False), encoding="utf-8")
    with authenticated_client(settings) as admin:
        # 期次不在征集中时不导入。
        assert cli(["airesults-import-submissions", str(source), "--files", str(files)], settings=settings) != 0
        assert admin.post(f"{BASE}/periods").status_code == 201
        assert cli(["airesults-import-submissions", str(source), "--files", str(files)], settings=settings) == 0
        assert '"applied": false' in capsys.readouterr().out and admin.get(f"{BASE}/periods/2026-12/submissions").json()["items"] == []
        assert cli(["airesults-import-submissions", str(source), "--files", str(files), "--apply"], settings=settings) == 0
        report = json.loads(capsys.readouterr().out)
        assert report["imported"] == ["2026-12-001 测试管理员：研发领料单生成", "2026-12-002 查无此人：考勤表自动汇总"]
        assert report["unmatched"] == ["查无此人"] and len(report["incomplete"]) == 2 and "成果文件" in report["incomplete"][0]
        # 再导一次全部跳过，编号不再往后排。
        assert cli(["airesults-import-submissions", str(source), "--files", str(files), "--apply"], settings=settings) == 0
        assert len(json.loads(capsys.readouterr().out)["skipped"]) == 2
        mine = admin.get(f"{BASE}/submissions/mine").json()["current"]
        assert [(s["code"], s["status"], s["submitted_at"], [a["filename"] for a in s["attachments"]]) for s in mine] == [
            ("2026-12-001", "submitted", "2026-12-05T02:00:00+00:00", ["界面.png"])]
        # 导入的提报和自己提交的一样，截止前本人可改，新提报编号接着往后排。
        assert admin.patch(f"{BASE}/submissions/{mine[0]['id']}", json={"usage": "改过的用法"}).json()["usage"] == "改过的用法"
        staff = member(admin, settings, "liang", 2)
        draft = staff.post(f"{BASE}/submissions", json=FIELDS).json()
        upload(staff, draft["id"], "proof")
        upload(staff, draft["id"], "file", "说明.md", "说明".encode())
        assert staff.post(f"{BASE}/submissions/{draft['id']}/submit").json()["code"] == "2026-12-003"


def test_imported_submissions_follow_member_to_new_account(settings, clock, monkeypatch, tmp_path, capsys):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002",
                        "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    source = tmp_path / "submissions.json"
    source.write_text(json.dumps({"period": "2026-12", "items": [{**FIELDS, "owner_name": "萧二"}]}, ensure_ascii=False), encoding="utf-8")
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        assert admin.post(f"{BASE}/periods").status_code == 201
        # 导入时萧二还没开通账号，只记了企业微信成员号和通讯录里的部门。
        assert cli(["airesults-import-submissions", str(source), "--files", str(tmp_path), "--apply"], settings=settings) == 0
        assert json.loads(capsys.readouterr().out)["unmatched"] == []
        listed = admin.get(f"{BASE}/periods/2026-12/submissions").json()["items"][0]
        assert (listed["owner_user_id"], listed["owner_department_path"]) == (None, "宏昊化工 / 研发部 / 配方组")
        # 还没开账号也先有头像：按企业微信成员号固定算出，开账号后账号头像就是这一个。
        assert listed["owner_avatar_id"] == wecom_avatar("xiao@hh")
        xiao = TestClient(create_app(settings))
        assert wecom_login(xiao, fake, "xiao@hh").status_code == 303
        assert xiao.get("/api/me").json()["avatar_id"] == wecom_avatar("xiao@hh")
        assert admin.get(f"{BASE}/periods/2026-12/submissions").json()["items"][0]["owner_avatar_id"] == wecom_avatar("xiao@hh")
        # 本人换了头像，提报还没归到账号名下时卡片也跟着换。
        changed = wecom_avatar("xiao@hh") % 100 + 1
        assert xiao.patch("/api/me/avatar", json={"avatar_id": changed}).status_code == 200
        assert admin.get(f"{BASE}/periods/2026-12/submissions").json()["items"][0]["owner_avatar_id"] == changed
        # 第一次打开「我的提报」就归到本人名下，截止前可以自己补改。
        mine = xiao.get(f"{BASE}/submissions/mine").json()["current"]
        assert [(item["code"], item["status"]) for item in mine] == [("2026-12-001", "submitted")]
        assert xiao.patch(f"{BASE}/submissions/{mine[0]['id']}", json={"usage": "补充了用法"}).status_code == 200


def test_notifications_followups_and_coverage(settings, clock, monkeypatch):
    fake = FakeMessages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002",
                        "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    long_text = "原来每周手工汇总三张表，要两个小时，还经常抄错数字；现在上传原表后自动核对并生成汇总，十分钟完成，错漏会标出来。"
    with authenticated_client(settings) as admin:
        assert admin.post("/api/admin/directory/sync", json={}).status_code == 200
        people = {}
        for userid in ("xiao@hh", "zhang", "li"):
            people[userid] = TestClient(create_app(settings))
            assert wecom_login(people[userid], fake, userid).status_code == 303
        xiao, zhang, li = people.values()
        liang = member(admin, settings, "liang", 2, "凌四")
        ids = {name: client.get("/api/me").json()["id"] for name, client in (*people.items(), ("liang", liang))}
        store = airesults.AiResultsStore(settings.database_url, settings.data_dir, wecom.WeComClient(wecom.WeComConfig.from_environment()))

        # 提报链接用服务器配置的公网地址，不随管理员打开的地址变。
        assert admin.get(f"{BASE}/state").json()["submit_link"] == "http://testserver/?go=ai-results-submit"
        # 期次一开放就通知全员，只发一次。
        period = admin.post(f"{BASE}/periods").json()
        assert period["notify_sent"] == {"open": None, "remind": None, "publish": None}
        assert fake.sent == [("@all", "12 月 20 日 23:59 截止，点开直接进入申报表。")]
        assert fake.cards[0] == {"title": "AI成果共享 · 12 月期开始征集", "description": "12 月 20 日 23:59 截止，点开直接进入申报表。",
                                 "url": "http://testserver/?go=ai-results-submit", "btntxt": "去提报"}
        store.send_due_notifications()
        assert len(fake.sent) == 1 and admin.get(f"{BASE}/periods").json()[0]["notify_sent"]["open"] == "2026-12-10T02:00:00+00:00"

        draft = xiao.post(f"{BASE}/submissions", json={"name": "配方检索", "reuse_scope": "self"}).json()
        assert draft["owner_department_path"] == "宏昊化工 / 研发部 / 配方组"
        short = zhang.post(f"{BASE}/submissions", json=FIELDS).json()
        upload(zhang, short["id"], "file", "说明.txt", "步骤说明".encode()), upload(zhang, short["id"], "proof")
        assert zhang.post(f"{BASE}/submissions/{short['id']}/submit").status_code == 200
        full = li.post(f"{BASE}/submissions", json={**FIELDS, "name": "周报汇总", "problem": long_text, "usage": long_text}).json()
        document = io.BytesIO()
        Image.new("RGB", (8, 8)).save(document, "PDF")
        manual = upload(li, full["id"], "file", "说明.pdf", document.getvalue()).json()
        shot = upload(li, full["id"], "proof").json()
        assert li.post(f"{BASE}/submissions/{full['id']}/submit").status_code == 200
        liang.post(f"{BASE}/submissions", json={"name": "没绑定成员的草稿"})

        # 待跟进：按提报人合并，原因在服务端算。
        assert li.get(f"{BASE}/periods/2026-12/followups").status_code == 403
        followups = admin.get(f"{BASE}/periods/2026-12/followups").json()
        assert followups["can_remind"] and followups["total"] == 3
        owners = {owner["owner_name"]: owner for owner in followups["owners"]}
        assert set(owners) == {"萧二", "章三", "凌四"}
        assert owners["萧二"]["items"] == [{"id": draft["id"], "code": None, "name": "配方检索", "status": "draft", "lacking": ["草稿", "附件", "佐证", "说明"], "filled": []}]
        assert followups["reasons"] == airesults.FOLLOWUPS and "《配方检索》：草稿未提交、没传成果文件、没传佐证材料、说明不满 50 字" in owners["萧二"]["message"]
        assert owners["章三"]["items"][0]["lacking"] == ["说明"] and owners["章三"]["owner_wecom_userid"] == "zhang"
        assert (owners["萧二"]["department"], owners["萧二"]["reminded_at"], owners["凌四"]["owner_wecom_userid"]) == ("配方组", None, None)
        assert "《研发领料单生成》：说明不满 50 字" in owners["章三"]["message"] and "12 月 20 日 23:59" in owners["章三"]["message"]

        # 催报：企业微信出错时不记已提醒；没绑定成员、没有待跟进的跳过并说明。
        remind = f"{BASE}/periods/2026-12/followups/remind"
        assert li.post(remind, json={"items": [{"owner_user_id": ids["zhang"]}]}).status_code == 403
        fake.error = 60020
        failed = admin.post(remind, json={"items": [{"owner_user_id": ids["zhang"]}]}).json()
        assert failed["sent"] == [] and "可信 IP" in failed["skipped"][0]["reason"] and len(fake.sent) == 1
        fake.error = None
        done = admin.post(remind, json={"items": [{"owner_user_id": ids["xiao@hh"], "message": "记得交"}, {"owner_user_id": ids["zhang"]},
                                                  {"owner_user_id": ids["liang"]}, {"owner_user_id": ids["li"]}]}).json()
        assert done["sent"] == [ids["xiao@hh"], ids["zhang"]] and fake.sent[1] == ("xiao@hh", "记得交")
        # 卡片自带入口：提醒内容不再带链接，换行转成 <br>。
        assert "http" not in owners["章三"]["message"] and fake.sent[2] == ("zhang", owners["章三"]["message"].replace("\n", "<br>"))
        assert fake.cards[2]["title"] == "AI成果共享 · 12 月期提报待补充" and fake.cards[2]["url"].endswith("/?go=ai-results-submit")
        assert [(item["owner_user_id"], item["reason"]) for item in done["skipped"]] == [(ids["liang"], "账号没有绑定企业微信成员"), (ids["li"], "没有待跟进的提报")]
        assert {owner["owner_name"]: owner["reminded_at"] for owner in done["owners"]} == {"萧二": "2026-12-10T02:00:00+00:00", "章三": "2026-12-10T02:00:00+00:00", "凌四": None}
        assert any(row["action"] == "airesults.followup.reminded" for row in admin.get("/api/admin/audit-events").json()["items"])

        # 手动发提报提醒：可选通讯录里的部门（人数含下级部门）和成员；按选中的人和部门发卡片，或发给全员。
        nudge, recipients = f"{BASE}/periods/2026-12/nudge", f"{BASE}/periods/2026-12/recipients"
        assert li.get(recipients).status_code == 403 and li.post(nudge, json={"everyone": True}).status_code == 403
        targets = admin.get(recipients).json()
        assert targets["can_send"] and targets["me"] is None
        departments = {item["name"]: item for item in targets["departments"]}
        assert (departments["研发部"]["members"], departments["研发部"]["path"], departments["宏昊化工"]["members"]) == (2, "宏昊化工 / 研发部", 4)
        assert {item["userid"]: item["department"] for item in targets["members"]}["xiao@hh"] == "宏昊化工 / 研发部 / 配方组"
        assert admin.post(nudge, json={}).status_code == 422 and admin.post(nudge, json={"userids": ["nobody"]}).status_code == 422
        before = len(fake.sent)
        # 界面上正在改的内容直接用来发，{期次} {截止时间} {剩余天数} 换成实际值。
        sent = admin.post(nudge, json={"userids": ["deng", "xiao@hh"], "department_ids": [departments["财务部"]["id"]],
                                       "title": "{期次}提报提醒", "text": "还有 {剩余天数} 天 <截止>\n{截止时间}"}).json()
        assert (sent["members"], sent["departments"], sent["undelivered"]) == (2, 1, [])
        assert fake.sent[before] == ("deng|xiao@hh+party:6", "还有 10 天 &lt;截止&gt;<br>12 月 20 日 23:59")
        assert fake.cards[before]["title"] == "12 月期提报提醒" and fake.cards[before]["btntxt"] == "去提报"
        # 不带内容时用期次里设的提报提醒。
        assert admin.post(nudge, json={"everyone": True}).json()["everyone"]
        assert fake.sent[-1] == ("@all", "距离截止还有 10 天（12 月 20 日 23:59）。把你用 AI 做成的工具、方法和成果提报上来，点开直接进入申报表。")
        assert [(item["manual"], item["sent_at"]) for item in admin.get(f"{BASE}/periods").json()[0]["nudges"]] == [(True, "2026-12-10T02:00:00+00:00")] * 2
        assert any(row["action"] == "airesults.nudge.sent" for row in admin.get("/api/admin/audit-events").json()["items"])
        fake.error = 60020
        assert "可信 IP" in admin.post(nudge, json={"everyone": True}).json()["detail"]
        fake.error = None

        # 通知内容可以改，和默认一样的不单独存。
        period_url = f"{BASE}/periods/2026-12"
        texts = {"nudge": {"title": "{期次}还在征集", "text": "还剩 {剩余天数} 天"}, "remind": {"title": airesults.NOTICE_DEFAULTS["remind"][0], "text": ""}}
        assert li.patch(period_url, json={"notices": texts}).status_code == 403
        updated = admin.patch(period_url, json={"notices": texts}).json()
        assert updated["notices"]["nudge"] == {"title": "{期次}还在征集", "text": "还剩 {剩余天数} 天", "scope": airesults.EVERYONE}
        assert updated["notices"]["remind"] == dict(zip(("title", "text"), airesults.NOTICE_DEFAULTS["remind"]))
        with postgres.transaction(settings.database_url) as db:
            assert db.execute("SELECT notice_texts FROM airesults_periods WHERE id='2026-12'").fetchone()[0] == {"nudge": texts["nudge"]}

        # 测试发送：按正在改的内容发给选中的人，不选时发给自己；不受阶段限制，不记为已发送。
        test = f"{BASE}/periods/2026-12/notices/test"
        assert li.post(test, json={"kind": "open"}).status_code == 403
        assert "没有绑定企业微信成员" in admin.post(test, json={"kind": "open"}).json()["detail"]
        tried = admin.post(test, json={"kind": "remind", "userids": ["xiao@hh"], "department_ids": [departments["财务部"]["id"]]}).json()
        assert (tried["members"], tried["departments"], tried["undelivered"]) == (1, 1, [])
        assert fake.sent[-1][0] == "xiao@hh+party:6" and fake.cards[-1]["title"] == "【测试】AI成果共享 · 12 月期即将截止"
        assert admin.post(test, json={"kind": "open", "userids": ["nobody"]}).status_code == 422
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET wecom_userid='deng' WHERE id=%s", (admin.get("/api/me").json()["id"],))
        assert admin.post(test, json={"kind": "nudge"}).status_code == 200
        assert fake.sent[-1] == ("deng", "还剩 10 天") and fake.cards[-1]["title"] == "【测试】12 月期还在征集"
        assert admin.post(test, json={"kind": "publish", "title": "结果 {期次}", "text": "看看"}).status_code == 200
        assert (fake.cards[-1]["title"], fake.cards[-1]["url"], fake.cards[-1]["btntxt"]) == ("【测试】结果 12 月期", "http://testserver/?go=ai-results-awards", "查看")
        assert admin.get(f"{BASE}/periods").json()[0]["notify_sent"]["publish"] is None
        assert any(row["action"] == "airesults.notice.tested" for row in admin.get("/api/admin/audit-events").json()["items"])

        # 定时提报提醒：时间要在现在和截止之间；只换还没发的定时；到点发给全员，每条只发一次。
        assert admin.patch(period_url, json={"nudges": ["2026-12-09T09:00"]}).status_code == 422
        assert admin.patch(period_url, json={"nudges": ["2026-12-21T09:00"]}).status_code == 422
        saved = admin.patch(period_url, json={"nudges": ["2026-12-15T09:00", "2026-12-12T09:00", "2026-12-12T09:00"]}).json()
        assert [(item["at"], item["manual"]) for item in saved["nudges"]][2:] == [("2026-12-12T01:00:00+00:00", False), ("2026-12-15T01:00:00+00:00", False)]
        before = len(fake.sent)
        clock["now"] = datetime(2026, 12, 12, 1, 0, tzinfo=UTC)
        store.send_due_notifications(), store.send_due_notifications()
        assert fake.sent[before:] == [("@all", "还剩 8 天")] and fake.cards[-1]["title"] == "12 月期还在征集"
        # 发送范围：提报提醒可以只发给指定的部门和成员，定时的按这个范围发；不在通讯录里的不能存。
        bad = {"nudge": {**texts["nudge"], "scope": {"everyone": False, "userids": ["nobody"]}}}
        assert admin.patch(period_url, json={"notices": bad}).status_code == 422
        assert admin.patch(period_url, json={"notices": {"nudge": {**texts["nudge"], "scope": {"everyone": False}}}}).status_code == 422
        scoped = {"nudge": {**texts["nudge"], "scope": {"everyone": False, "userids": ["li"], "department_ids": [departments["研发部"]["id"]]}}}
        saved = admin.patch(period_url, json={"notices": scoped, "nudges": ["2026-12-13T09:00"]}).json()
        assert saved["notices"]["nudge"]["scope"] == {"everyone": False, "department_ids": [departments["研发部"]["id"]], "userids": ["li"]}
        assert saved["notices"]["open"]["scope"] == saved["notices"]["publish"]["scope"] == airesults.EVERYONE and "scope" not in saved["notices"]["remind"]
        clock["now"] = datetime(2026, 12, 13, 1, 0, tzinfo=UTC)
        store.send_due_notifications()
        assert fake.sent[-1] == ("li+party:2", "还剩 7 天")
        kept = admin.patch(period_url, json={"nudges": []}).json()["nudges"]
        assert [(item["manual"], item["sent_at"] is not None) for item in kept] == [(True, True), (True, True), (False, True), (False, True)]
        sent_count = len(fake.sent)

        # 部门覆盖：中心下的部门按提报里的部门路径对上；直接挂在中心下和没有部门的不计入，其中只数已提交的。
        assert li.get(f"{BASE}/periods/2026-12/coverage").status_code == 403
        coverage = admin.get(f"{BASE}/periods/2026-12/coverage").json()
        assert coverage["totals"] == {"departments": 3, "submitted": 1, "draft": 1, "none": 1} and coverage["unmatched"] == 1
        assert [(c["name"], c["submitted"], c["total"], [(d["name"], d["status"]) for d in c["departments"]]) for c in coverage["centers"]] == [
            ("研发部", 0, 1, [("配方组", "draft")]), ("职能中心", 1, 2, [("总经办", "submitted"), ("财务部", "none")])]
        assert coverage["missing"] == ["配方组", "财务部"]
        assert coverage["kinds"][0] == {"kind": "skill", "label": "技能", "count": 2} and sum(k["count"] for k in coverage["kinds"]) == 2

        # 附件预览走资料空间同一套：图片、PDF 原样内嵌，压缩包不能预览，别人的看不到。
        seen = li.get(f"{BASE}/attachments/{manual['id']}/preview", params={"reader": "native"})
        assert seen.status_code == 200 and seen.headers["content-type"] == "application/pdf" and "frame-ancestors 'self'" in seen.headers["content-security-policy"]
        assert li.get(f"{BASE}/attachments/{shot['id']}/preview").headers["content-type"] == "image/png"
        assert zhang.get(f"{BASE}/attachments/{manual['id']}/preview").status_code == 404

        # 截止前提醒：截止前 3 天 9:00 发给待跟进里的人，只差说明的也发；发送失败下次再试。
        clock["now"] = datetime(2026, 12, 17, 0, 59, tzinfo=UTC)
        store.send_due_notifications()
        assert len(fake.sent) == sent_count
        clock["now"] = datetime(2026, 12, 17, 1, 0, tzinfo=UTC)
        fake.error = 60020
        store.send_due_notifications()
        assert len(fake.sent) == sent_count and admin.get(f"{BASE}/periods").json()[0]["notify_sent"]["remind"] is None
        fake.error = None
        store.send_due_notifications(), store.send_due_notifications()
        assert len(fake.sent) == sent_count + 1 and fake.sent[-1] == ("xiao@hh|zhang", "将于 12 月 20 日 23:59 截止。你还有没提交的草稿，或成果文件、佐证材料、说明没补齐的提报，请在截止前补充并提交。")
        assert {owner["owner_wecom_userid"] for owner in admin.get(f"{BASE}/periods/2026-12/followups").json()["owners"]} == {"xiao@hh", "zhang", None}

        # 结果发布通知默认发给全员，也可以只发给指定的人。
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        assert admin.post(remind, json={"items": [{"owner_user_id": ids["zhang"]}]}).status_code == 409
        assert admin.post(f"{BASE}/periods/2026-12/review").status_code == 200
        publish_scope = {"publish": {"title": "", "text": "", "scope": {"everyone": False, "userids": ["li", "zhang"]}}}
        assert admin.patch(period_url, json={"notices": publish_scope}).json()["notices"]["publish"]["scope"]["userids"] == ["li", "zhang"]
        with postgres.transaction(settings.database_url, write=True) as db:
            db.execute("INSERT INTO airesults_results (submission_id,main_kind,updated_at) VALUES (%s,'skill','x')", (short["id"],))
            db.execute("UPDATE airesults_periods SET locked_at='x' WHERE id='2026-12'")
        assert admin.post(f"{BASE}/periods/2026-12/publish").json()["stage"] == "published"
        assert len(fake.sent) == sent_count + 2 and sorted(fake.sent[-1][0].split("|")) == ["li", "zhang"] and fake.cards[-1]["title"] == "AI成果共享 · 12 月期评审结果已发布"
        assert admin.get(f"{BASE}/periods").json()[0]["notify_sent"]["publish"] == "2026-12-20T16:00:00+00:00"
        store.send_due_notifications()
        assert len(fake.sent) == sent_count + 2
        # 发布后不能再发提报提醒，也不能再设定时。
        assert admin.post(nudge, json={"everyone": True}).status_code == 409
        assert admin.patch(period_url, json={"nudges": []}).status_code == 409
        assert airesults.AiResultsStore(settings.database_url, settings.data_dir).send_due_notifications() is None
        for client in (xiao, zhang, li, liang):
            client.close()


def test_functional_departments_form_one_center():
    """通讯录里直接挂在公司下的职能部门合成「职能中心」，其他中心照通讯录；「其他」和宏昊生物不算。"""
    listed = [("co", "宏昊", None), ("mfg", "制造中心", "co"), ("prod", "生产部", "mfg"), ("it", "IT部", "co"), ("gm", "总经办", "co"),
              ("gm1", "总经办秘书", "gm"), ("bio", "宏昊生物", "co"), ("misc", "其他", "co")]
    _, _, groups = airesults._center_groups(listed)
    assert groups == [("制造中心", "mfg", ["prod"]), ("职能中心", None, ["gm", "it"])]
