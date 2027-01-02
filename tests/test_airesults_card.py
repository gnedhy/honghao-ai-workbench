"""应用页卡片：各中心、部门、个人的提报数谁能看到哪些，和本人有关的是哪件事。姓名、部门都是虚构的。"""
from datetime import UTC, datetime

from api import airesults_card
from tests.helpers import authenticated_client
from tests.test_airesults import BASE, clock, member, settings  # noqa: F401
from tests.test_airesults_review import model, rules, submit  # noqa: F401

COMPANY = "示例公司"


def row(owner, path, tier=None, key=None):
    return {"owner_user_id": key or owner, "owner_name": owner, "owner_department": path.split(" / ")[-1], "owner_department_path": path, "tier": tier}


ROWS = [row("甲", f"{COMPANY} / 研发中心 / 配方部"), row("甲", f"{COMPANY} / 研发中心 / 配方部"), row("乙", f"{COMPANY} / 研发中心 / 检测部"),
        row("丙", f"{COMPANY} / 财务部"), row("丁", f"{COMPANY} / 制造中心 / 车间 / 一班"), row("戊", f"{COMPANY} / 其他")]


def test_place_follows_the_ranking_rules():
    assert airesults_card.place(f"{COMPANY} / 财务部", "财务部") == ("职能中心", "财务部")
    assert airesults_card.place("财务部", "财务部") == ("职能中心", "财务部")
    assert airesults_card.place("研发中心 / 配方部", "配方部") == ("研发中心", "配方部")
    assert airesults_card.place(f"{COMPANY} / 制造中心 / 车间 / 一班", "一班") == ("制造中心", "车间")


def test_staff_sees_company_own_center_and_own_department_only():
    scopes = airesults_card.ranks(ROWS, {"id": "甲"}, ("研发中心", "配方部"), False)
    assert [(scope["id"], scope["by"], scope["total"]) for scope in scopes] == [("", "center", 6), ("研发中心", "department", 3), ("配方部", "person", 2)]
    # 「其他」不进中心榜，总数照算
    assert [(item["name"], item["n"], item["mine"]) for item in scopes[0]["rows"]] == [("研发中心", 3, True), ("制造中心", 1, False), ("职能中心", 1, False)]
    assert scopes[2]["rows"] == [{"name": "甲", "n": 2, "mine": True}]
    wide = airesults_card.ranks(ROWS, {"id": "甲"}, ("研发中心", "配方部"), True)
    assert [scope["id"] for scope in wide] == ["", "制造中心", "研发中心", "职能中心", "配方部"]


def test_card_says_what_is_waiting_for_me(settings, clock, model):
    with authenticated_client(settings) as admin:
        staff, reviewer = member(admin, settings, "chen", 2, "陈一"), member(admin, settings, "judge", 3, "评审甲")
        admin.post(f"{BASE}/periods")
        card = lambda client: client.get(f"{BASE}/overview").json()["card"]
        assert card(staff) == {"lacking": 0, "review": None, "final": None, "won": None, "counted": None, "scopes": []}
        first = submit(staff, "来料登记")
        submit(staff, "周报整理")
        assert card(staff)["counted"] == {"id": "2026-12", "published": False} and card(staff)["scopes"][0]["total"] == 2
        rules(settings)
        clock["now"] = datetime(2026, 12, 20, 16, 0, tzinfo=UTC)
        assert reviewer.post(f"{BASE}/periods/2026-12/reviews", json={}).status_code == 200
        reviewer.patch(f"{BASE}/reviews/{first}", json={"done": True})
        assert card(reviewer)["review"] == {"total": 2, "done": 1}
        # 普通同事看不到评审进度，没公布也看不到任何结果
        assert card(staff)["review"] is None and card(staff)["won"] is None


def test_reviewing_period_stays_in_the_numbers_after_the_next_one_opens(settings, clock, model):
    """12 月还在评审、1 月已经开放：12 月的提报照样算数，但不带任何结果。"""
    with authenticated_client(settings) as admin:
        staff = member(admin, settings, "chen", 2, "陈一")
        admin.post(f"{BASE}/periods")
        submit(staff, "来料登记")
        clock["now"] = datetime(2027, 1, 2, 2, 0, tzinfo=UTC)
        admin.post(f"{BASE}/periods")
        overview = staff.get(f"{BASE}/overview").json()
        assert overview["period"]["id"] == "2027-01" and overview["current"]["submitted"] == 0
        assert [(row["id"], row["submitted"], row["awarded"]) for row in overview["history"]] == [("2026-12", 1, None), ("2027-01", 0, None)]
        assert [(row["name"], row["period_id"], row["mine"]) for row in overview["latest"]] == [("来料登记", "2026-12", True)]
        assert [(row["owner_name"], row["submitted"], row["awarded"]) for row in overview["leaderboard"]] == [("陈一", 1, 0)]
