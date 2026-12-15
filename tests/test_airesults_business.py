"""AI成果共享接入聊天业务查询：只读全员公开数据，评审人和管理员也按提报人视角。"""
import json

import pytest
from psycopg.types.json import Jsonb
from pydantic import ValidationError

from api import airesults_reads, answer_evidence, business_sources, business_tools
from api.cli import main as cli
from api.identity import IdentityStore
from api.postgres import transaction
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client
from tests.test_airesults import clock, picture, settings  # noqa: F401  (pytest fixtures)

HIDDEN = ("score", "rank", "rubric", "review_comment", "review_ask", "review_compare", "standing", "legacy_forms", "decks", "files")


def test_query_accepts_only_public_filters_per_resource():
    query = airesults_reads.Query.model_validate({"scope": "airesults", "resource": "cases", "period": "latest", "department": "财务部",
                                                  "main_kind": "app", "awarded": True, "limit": 5})
    assert query.period == "latest" and query.awarded is True
    for bad in ({"resource": "cases", "page_size": 5}, {"resource": "cases", "period": "2026-13"}, {"resource": "mine", "period": "2026-11"},
                {"resource": "overview", "search": "x"}, {"resource": "case"}, {"resource": "cases", "rank": 1}, {"resource": "cases", "tier": 4}):
        with pytest.raises(ValidationError):
            airesults_reads.Query.model_validate({"scope": "airesults", **bad})


def test_definitions_list_airesults_resources_only_when_available():
    tool, = business_tools.definitions(False, ["airesults"])
    props = tool["inputSchema"]["properties"]
    assert props["scope"]["enum"] == ["airesults"] and set(props["resource"]["enum"]) == {"cases", "case", "overview", "mine"}
    assert {"period", "department", "main_kind", "tier", "awarded", "recommended", "search", "limit", "id"} <= set(props)
    assert "start" not in props and "group_by" not in props and "已公布" in tool["description"]
    research, = business_tools.definitions(False, ["research"])
    assert "airesults" not in json.dumps(research, ensure_ascii=False) and "period" not in research["inputSchema"]["properties"]
    mixed, = business_tools.definitions(False, ["research", "airesults"])
    assert {"cases", "list"} <= set(mixed["inputSchema"]["properties"]["resource"]["enum"])
    assert business_tools.definitions(True, ["crm"])[0]["inputSchema"]["properties"].keys() == {"scope", "resource", "arguments"}


def test_evidence_renders_airesults_sources():
    arguments = {"scope": "airesults", "resource": "cases", "period": "2026-11", "department": "财务部", "awarded": True}
    result = {"source": "/api/workbenches/airesults/cases?period=2026-11", "queried_at": "2026-12-10T02:00:00+00:00", "data_version": "v1",
              "data": {"period": "2026-11", "items": [{"name": "报销核对"}], "total": 3}}
    progress = [{"id": "call1", "kind": "tool", "text": "已查询业务数据",
                 "detail": json.dumps(arguments) + "\n" + json.dumps({"untrusted_business_data": result})}]
    parsed, incomplete = answer_evidence.business_evidence({"progress": progress})
    assert not incomplete and parsed[0]["scope"] == "airesults"
    # 来源路径必须属于 AI成果共享工作台。
    forged = [{**progress[0], "detail": json.dumps(arguments) + "\n" + json.dumps({"untrusted_business_data": {**result, "source": "/api/workbenches/sales/x"}})}]
    assert answer_evidence.business_evidence({"progress": forged})[1] == ["call1"]
    cases = answer_evidence._airesults_source("cases", arguments, result["data"], True)
    assert cases["records"] == "案例库 · 2026-11 · 财务部 · 获奖" and cases["coverage"] == "partial" and "1/3" in cases["basis"]
    assert answer_evidence._airesults_source("cases", arguments, {"items": [], "total": 0}, True)["coverage"] == "empty"
    assert answer_evidence._airesults_source("overview", {}, {}, True)["records"] == "概况"
    assert answer_evidence._airesults_source("mine", {}, {}, True)["records"] == "我的提报"
    assert answer_evidence._airesults_source("case", {}, {"name": "报销核对"}, True)["records"] == "案例详情 · 报销核对"
    assert "回执" in answer_evidence._airesults_source("mine", {}, {}, False)["basis"]


@pytest.fixture
def library(settings, clock, tmp_path):  # noqa: F811
    """一期已公布（2026-11），一期评审中（2026-10，结果未公布）。"""
    settings.module_modes.update(chat="active", tasks="active", workbench="active")
    pictures = tmp_path / "pics"
    pictures.mkdir()
    (pictures / "1-0.png").write_bytes(picture())
    private = {"rubric": ["实际成效 31/35"], "review_comment": "内部评语", "review_ask": "待核问题", "review_compare": "上版 78 分"}
    base = {"department": "财务部", "department_path": "宏昊 / 职能中心 / 财务部", "usage": "打开网页", "problem": "原来手工核对",
            "reuse_scope": "center", "before_text": "手工核对", "after_text": "自动核对", "effect_text": "每月省 2 天", "method_text": "定时比对", **private}
    packages = {
        "2026-11": [{**base, "seq": 1, "owner_name": "测试管理员", "name": "报销单自动核对", "main_kind": "automation", "rank": 1, "score": 88, "tier": 1,
                     "share_order": 1, "playbook": {"summary": "每天比对"}, "pictures": [{"src": "1-0.png", "label": "佐证"}]},
                    {**base, "seq": 2, "owner_name": "李某", "department": "研发五部", "department_path": "宏昊 / 研发中心 / 研发五部",
                     "name": "配方检索助手", "main_kind": "agent", "rank": 9, "score": 55.5, "standing": "候补", "recommended": True}],
        "2026-10": [{**base, "seq": 1, "owner_name": "测试管理员", "name": "未公布的成果", "main_kind": "app", "rank": 1, "score": 90, "tier": 1}],
    }
    with authenticated_client(settings) as admin:
        identity = IdentityStore(settings.database_url)
        staff = identity.create_user(username="air-staff", display_name="李某", department=None, password=TEST_ADMIN_PASSWORD,
                                     ai_enabled=True, scope_levels={"airesults": 2})
        reviewer = identity.create_user(username="air-judge", display_name="评审人", department=None, password=TEST_ADMIN_PASSWORD,
                                        ai_enabled=True, scope_levels={"airesults": 3})
        for period_id, cases in packages.items():
            month = period_id[-2:]
            package = {"period": {"id": period_id, "opens_at": f"2026-{month}-01T00:00", "closes_at": f"2026-{month}-20T23:59",
                                  "review_started_at": f"2026-{month}-24T09:12", "published_at": f"2026-{month}-27T11:12"}, "cases": cases}
            source = tmp_path / f"{period_id}.json"
            source.write_text(json.dumps(package, ensure_ascii=False), encoding="utf-8")
            assert cli(["airesults-import", str(source), "--pictures", str(pictures), "--apply"], settings=settings) == 0
        with transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE airesults_periods SET published_at=NULL WHERE id='2026-10'")
        yield settings, admin.get("/api/me").json()["id"], staff, reviewer


def query(settings, actor, **arguments):
    encoded, required, version = business_tools.read(settings, actor, airesults_reads.Query.model_validate({"scope": "airesults", **arguments}))
    result = json.loads(encoded)["untrusted_business_data"]
    assert result["source"].startswith("/api/workbenches/airesults/") and result["data_version"] == version and result["queried_at"]
    return result, required


def test_available_scopes_follow_workbench_mode_and_access(library):
    settings, admin, staff, _ = library
    identity = IdentityStore(settings.database_url)
    outsider = identity.create_user(username="air-outsider", display_name="外部", department=None, password=TEST_ADMIN_PASSWORD,
                                    ai_enabled=True, scope_levels={"tasks": 2})
    with transaction(settings.database_url) as db:
        assert "airesults" in business_tools.available_scopes(settings, db, staff["id"])
        assert "airesults" in business_tools.available_scopes(settings, db, admin)
        assert "airesults" not in business_tools.available_scopes(settings, db, outsider["id"])
    identity.update_user(staff["id"], disabled_workbenches=["airesults"])
    with transaction(settings.database_url) as db:
        assert "airesults" not in business_tools.available_scopes(settings, db, staff["id"])
    settings.workbench_modes["airesults"] = "off"
    with transaction(settings.database_url) as db:
        assert "airesults" not in business_tools.available_scopes(settings, db, admin)
    with pytest.raises(business_tools.WorkspaceAccessError):
        query(settings, admin, resource="overview")


@pytest.mark.parametrize("who", ["admin", "reviewer", "staff"])
def test_cases_return_only_published_public_fields(library, who):
    settings, admin, staff, reviewer = library
    actor = {"admin": admin, "reviewer": reviewer["id"], "staff": staff["id"]}[who]
    result, required = query(settings, actor, resource="cases")
    assert required == {"admin": False, "departments": []}
    data = result["data"]
    assert [p["id"] for p in data["periods"]] == ["2026-11"] and {item["period_id"] for item in data["items"]} == {"2026-11"}
    assert result["coverage"] == {"status": "complete", "returned": 2, "total": 2, "page": 1}
    text = json.dumps(result, ensure_ascii=False)
    assert "未公布的成果" not in text and "内部评语" not in text and "待核问题" not in text and "候补" not in text
    for item in data["items"]:
        assert set(HIDDEN).isdisjoint(item) and item["pictures"] >= 0
    first = next(item for item in data["items"] if item["name"] == "报销单自动核对")
    assert (first["tier"], first["share_order"], first["after_text"]) == (1, 1, "自动核对")
    assert [i["name"] for i in query(settings, actor, resource="cases", department="财务部", awarded=True)[0]["data"]["items"]] == ["报销单自动核对"]
    assert [i["name"] for i in query(settings, actor, resource="cases", recommended=True, period="latest")[0]["data"]["items"]] == ["配方检索助手"]
    assert query(settings, actor, resource="cases", period="2026-10")[0]["data"]["items"] == []
    detail = query(settings, actor, resource="case", id=first["id"])[0]["data"]
    assert detail["usage"] == "打开网页" and detail["playbook"] == {"summary": "每天比对"} and set(HIDDEN).isdisjoint(detail)
    with transaction(settings.database_url) as db:
        hidden = db.execute("SELECT id FROM airesults_submissions WHERE period_id='2026-10'").fetchone()[0]
    with pytest.raises(KeyError):
        query(settings, actor, resource="case", id=hidden)


def test_overview_has_rankings_without_reviewer_fields(library):
    settings, admin, _, _ = library
    data = query(settings, admin, resource="overview", limit=3)[0]["data"]
    assert data["library"]["total"] == 2 and "level" not in data
    boards = data["leaderboard"]
    assert {row["name"] for row in boards["center"]["items"]} == {"职能中心", "研发中心"}
    assert {row["name"] for row in boards["department"]["items"]} == {"财务部", "研发五部"}
    assert all(set(row) == {"owner_name", "department", "submitted", "awarded"} for row in boards["person"]["items"])
    assert "未公布的成果" not in json.dumps(data, ensure_ascii=False)


def test_mine_returns_only_the_actors_submissions(library):
    settings, admin, staff, _ = library
    own = query(settings, staff["id"], resource="mine")[0]["data"]
    names = [item["name"] for item in own["current"]] + [item["name"] for group in own["past"] for item in group["items"]]
    assert names == ["配方检索助手"] and own["current"][0]["result"]["recommended"] is True
    assert set(HIDDEN).isdisjoint(own["current"][0]["result"])
    mine = query(settings, admin, resource="mine")[0]["data"]
    listed = {item["name"]: item for item in mine["current"]} | {item["name"]: item for g in mine["past"] for item in g["items"]}
    assert set(listed) == {"报销单自动核对", "未公布的成果"} and listed["未公布的成果"]["result"] is None
    assert "owner_user_id" not in json.dumps(mine)


def test_revoked_access_hides_evidence_and_scope_check_accepts_airesults(library):
    settings, _, staff, _ = library
    _, required = query(settings, staff["id"], resource="overview")
    with transaction(settings.database_url, write=True) as db:
        db.execute("INSERT INTO ai_business_queries(id,owner_id,scope,access,parameters,data_version) VALUES('air-q',%s,'airesults',%s,%s,'v')",
                   (staff["id"], Jsonb(required), Jsonb({"scope": "airesults", "resource": "overview"})))
        assert business_sources.allowed(db, staff["id"], [("airesults", required)])
    IdentityStore(settings.database_url).update_user(staff["id"], scope_levels={"tasks": 2})
    with transaction(settings.database_url) as db:
        assert not business_sources.allowed(db, staff["id"], [("airesults", required)])
    with pytest.raises(business_tools.WorkspaceAccessError):
        query(settings, staff["id"], resource="mine")
