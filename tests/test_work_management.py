import json
from datetime import date, datetime
from zoneinfo import ZoneInfo

import httpx
import pytest
from fastapi.testclient import TestClient

from api import team_progress, wecom
from api.main import create_app
from api.postgres import transaction
from api.settings import Settings
from api.workbenches import default_workbench_modes
from tests.helpers import authenticated_client, open_session

BASE = "/api/workbenches/workmanagement"


def settings(tmp_path, mode="active"):
    return Settings.from_data_dir(tmp_path / "data",
                                  workbench_modes=dict(default_workbench_modes(), workmanagement=mode))


def task(**overrides):
    payload = {"id": "wm-1", "title": "提交周报", "stage": "待执行", "start": "2026-12-21", "due": "2026-12-25",
               "priority": "重要且紧急", "tags": ["仓储改造", "仓储改造"], "note": "周五例会前提交。",
               "subs": [], "board_order": 0, "unscheduled_order": None}
    payload.update(overrides)
    return payload


def member(admin, config, username, level, name=None):
    scopes = {"workmanagement": level} if level else {}
    created = admin.post("/api/users", json={"username": username, "display_name": name or username, "scope_levels": scopes})
    assert created.status_code == 201, created.text
    client = TestClient(create_app(config))
    open_session(client, config, username)
    return client


# 虚构的部门：公司 > 示例中心 > 市场部 > 一组、二组；公司 > 总经办；公司 > 另一中心 > 售后部。
DEPARTMENTS = {"公司": None, "示例中心": "公司", "市场部": "示例中心", "一组": "市场部", "二组": "市场部", "总经办": "公司", "另一中心": "公司", "售后部": "另一中心"}


def departments(config):
    with transaction(config.database_url, write=True) as db:
        for index, (name, parent) in enumerate(DEPARTMENTS.items(), start=1):
            db.execute("INSERT INTO organization_departments (id,name,parent_id,wecom_id) VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING", (name, name, parent, index))


def user_id(client):
    return client.get("/api/me").json()["id"]


def place(config, client, department):
    """设主部门；再调一次就是调岗。"""
    me = user_id(client)
    departments(config)
    with transaction(config.database_url, write=True) as db:
        db.execute("DELETE FROM organization_memberships WHERE user_id=%s", (me,))
        db.execute("INSERT INTO organization_memberships (user_id,department_id,is_primary) VALUES (%s,%s,1)", (me, department))


def lead(config, client, *names):
    with transaction(config.database_url, write=True) as db:
        me = user_id(client)
        db.execute("DELETE FROM work_management_duties WHERE user_id=%s", (me,))
        db.cursor().executemany("INSERT INTO work_management_duties (user_id,department_id) VALUES (%s,%s)", [(me, name) for name in names])


def staff(admin, config, username, level, department, *leads):
    client = member(admin, config, username, level)
    if department:
        place(config, client, department)
    if leads:
        lead(config, client, *leads)
    return client


def save(client, tasks, known=()):
    return client.put(f"{BASE}/state", json={"tasks": tasks, "known": list(known)})


def test_stays_closed_when_off(tmp_path):
    with authenticated_client(settings(tmp_path, mode="off")) as admin:
        assert admin.get(f"{BASE}/state").status_code == 404
        assert admin.put(f"{BASE}/state", json={"tasks": [], "known": []}).status_code == 404


def test_switched_off_accounts_stay_out(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        outsider, paused = member(admin, config, "nobody", 0), member(admin, config, "paused", 4)
        assert admin.patch(f"/api/users/{user_id(paused)}", json={"disabled_workbenches": ["workmanagement"]}).status_code == 200
        open_session(paused, config, "paused")  # 改权限会退出登录
        for client in (outsider, paused):
            assert client.get(f"{BASE}/state").status_code == save(client, [task()]).status_code == 403
        # 三层之外的级别不收。
        for scopes in ({"workmanagement": 5}, {"workmanagement": 1}, {"knowledge": 5}, {"airesults": 6}):
            assert admin.post("/api/users", json={"username": "bad", "display_name": "bad", "scope_levels": scopes}).status_code == 422


def test_audit_records_which_task_was_saved(tmp_path):
    with authenticated_client(settings(tmp_path)) as admin:
        editor = member(admin, settings(tmp_path), "editor", 2, "李编辑")

        def latest():
            return admin.get("/api/admin/audit-events", params={"category": "workmanagement"}).json()["items"][0]

        assert save(editor, [task()]).status_code == 200
        assert (latest()["target_type"], latest()["target_id"], latest()["target_name"]) == ("task", "wm-1", "提交周报")
        assert save(editor, [task(id="wm-2", title="第二件"), task(id="wm-3", title="第三件")]).status_code == 200
        assert (latest()["target_type"], latest()["target_name"]) == ("workbench", None)
        body = {"name": "仓储改造", "start": "2026-12-07", "end": "2026-12-31"}
        assert editor.post(f"{BASE}/projects", json=body).status_code in (200, 201)
        assert (latest()["target_type"], latest()["target_name"]) == ("project", "仓储改造")


def test_save_roundtrip_and_validation(tmp_path):
    with authenticated_client(settings(tmp_path)) as admin:
        editor = member(admin, settings(tmp_path), "editor", 2, "李编辑")
        saved = save(editor, [task(subs=[{"title": "写初稿", "done": False, "due": "2026-12-23"},
                                                        {"title": "核对数据", "done": True, "due": ""}])])
        assert saved.status_code == 200, saved.text
        stored = saved.json()["tasks"][0]
        # 标签去重；没选负责人就是自己。
        assert stored["tags"] == ["仓储改造"]
        assert stored["owner_name"] == "李编辑" and stored["owner_user_id"] == user_id(editor)
        assert [sub["title"] for sub in stored["subs"]] == ["写初稿", "核对数据"]
        assert stored["subs"][0]["due"] == "2026-12-23" and stored["subs"][1]["due"] is None
        assert stored["revision"] == 1
        # 校验：日期格式、开始晚于截止、空名称、未知状态与优先级。节点可以晚于截止，到期后还能接着记。
        assert save(editor, [task(start="2026/12/21")]).status_code == 422
        assert save(editor, [task(start="2026-12-26", due="2026-12-25")]).status_code == 422
        assert save(editor, [task(id="late", due="2026-12-25", subs=[{"title": "收尾", "done": True, "due": "2026-12-26"}])]).status_code == 200
        assert save(editor, [task(title="  ")]).status_code == 422
        assert save(editor, [task(stage="已取消")]).status_code == 422
        assert save(editor, [task(priority="高")]).status_code == 422


def test_revision_conflict_rejects_whole_batch(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        alice = staff(admin, config, "alice", 3, "市场部", "市场部")
        bob = staff(admin, config, "bob", 3, "市场部", "市场部")
        assert save(alice, [task()]).status_code == 200
        assert save(alice, [task(title="第二次")], known=[{"id": "wm-1", "revision": 1}]).status_code == 200
        revision = alice.get(f"{BASE}/state").json()["tasks"][0]["revision"]
        assert revision == 2
        # bob 用旧的版本号写入被整批拒绝。
        stale = save(bob, [task(title="旧数据")], known=[{"id": "wm-1", "revision": revision - 1}])
        assert stale.status_code == 409
        assert alice.get(f"{BASE}/state").json()["tasks"][0]["title"] == "第二次"
        # 带最新版本号可以正常更新。
        fresh = save(bob, [task(title="新数据")], known=[{"id": "wm-1", "revision": revision}])
        assert fresh.status_code == 200
        assert fresh.json()["tasks"][0]["revision"] == revision + 1


def test_known_delete_semantics(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        alice = staff(admin, config, "alice", 3, "市场部", "市场部")
        bob = staff(admin, config, "bob", 3, "市场部", "市场部")
        assert save(alice, [task(), task(id="wm-2", title="旧任务")]).status_code == 200
        # bob 创建了 alice 还没看到的新任务。
        assert save(bob, [task(id="wm-3", title="bob 的新任务"), task(id="wm-1"), task(id="wm-2")],
                    known=[{"id": "wm-1", "revision": 1}, {"id": "wm-2", "revision": 1}]).status_code == 200
        alice_state = alice.get(f"{BASE}/state").json()["tasks"]
        assert [item["id"] for item in alice_state] == ["wm-1", "wm-2", "wm-3"]
        revisions = {item["id"]: item["revision"] for item in alice_state}
        # alice 只知道自己看到的两条：删除 wm-2 时不能动 bob 的 wm-3。
        reply = save(alice, [task(id="wm-1", title="改名")],
                     known=[{"id": "wm-1", "revision": revisions["wm-1"]}, {"id": "wm-2", "revision": revisions["wm-2"]}])
        assert reply.status_code == 200
        ids = [item["id"] for item in reply.json()["tasks"]]
        assert ids == ["wm-1", "wm-3"]
        assert reply.json()["tasks"][0]["title"] == "改名"


def test_stages_and_follow_up_reason(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        editor = staff(admin, config, "editor", 2, "市场部")
        stages = ["待执行", "处理中", "待跟进", "待验收"]
        saved = save(editor, [task(id=stage, stage=stage, follow_up=" 等物业回复 ", board_order=index)
                              for index, stage in enumerate(stages)])
        assert saved.status_code == 200, saved.text
        # 原因只在待跟进阶段保留。
        assert [(item["stage"], item["follow_up"]) for item in saved.json()["tasks"]] == [
            (stage, "等物业回复" if stage == "待跟进" else "") for stage in stages]
        # 移出待跟进后清除原因；停用的旧名称不再接受。
        moved = save(editor, [task(id="待跟进", stage="处理中", follow_up="等物业回复")], known=[{"id": "待跟进", "revision": 1}])
        assert next(item for item in moved.json()["tasks"] if item["id"] == "待跟进")["follow_up"] == ""
        assert save(editor, [task(id="new", stage="进行中")]).status_code == 422


def test_unscheduled_order_and_empty_clear(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        editor = member(admin, config, "editor", 3)
        saved = save(editor, [task(id="a", due="", start="", unscheduled_order=0),
                              task(id="b", due="", start="", unscheduled_order=1)])
        assert saved.status_code == 200
        assert saved.json()["tasks"][0]["due"] is None
        # 显式保存空列表表示清空全部。
        cleared = save(editor, [], known=[{"id": "a", "revision": 1}, {"id": "b", "revision": 1}])
        assert cleared.json()["tasks"] == []
        assert editor.get(f"{BASE}/state").json()["tasks"] == []


def test_completion_time_is_kept_by_the_server(tmp_path, monkeypatch):
    passed = []  # 顺带建在企业微信里的待办靠它一起完成
    monkeypatch.setattr('api.wecom_cards.finisher', lambda *_: passed.append)
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        editor, boss = staff(admin, config, "editor", 2, "市场部"), staff(admin, config, "boss", 4, "市场部", "市场部")

        def move(client, stage, revision, **extra):
            saved = save(client, [task(stage=stage, **extra)], [{"id": "wm-1", "revision": revision}])
            assert saved.status_code == 200, saved.text
            return saved.json()["tasks"][0]["completed_at"]

        assert save(editor, [task()]).json()["tasks"][0]["completed_at"] is None
        # 前端传来的完成时间不采用。
        done = move(boss, "已完成", 1, completed_at="2020-01-01T00:00:00+00:00")
        assert done and not done.startswith("2020")
        assert len(passed) == 1 and len(passed[0]) == 1
        # 已完成的任务再保存，时间不变；退回即清空；再次完成记新的时间。
        assert move(editor, "已完成", 2, title="改个名字") == done
        assert len(passed) == 1
        assert move(editor, "处理中", 3) is None
        assert move(boss, "已完成", 4) > done


def test_tasks_keep_their_project(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        editor = member(admin, config, "editor", 3)
        assert save(editor, [task(project_id="missing")]).status_code == 422
        with transaction(config.database_url, write=True) as db:
            db.execute("INSERT INTO work_management_projects (id,name,start_date,end_date,created_at,updated_at,owner_user_id) "
                       "VALUES ('p-1','仓储改造','2026-12-01','2026-12-31','2026-12-01T00:00:00+00:00','2026-12-01T00:00:00+00:00',%s)", (user_id(editor),))
        saved = save(editor, [task(project_id="p-1")])
        assert saved.status_code == 200, saved.text
        assert [(item["id"], item["ended"]) for item in saved.json()["projects"]] == [("p-1", False)]
        # 不带所属项目的旧页面保存时不清掉项目；明确传空才移出。
        assert save(editor, [task(title="改名")], [{"id": "wm-1", "revision": 1}]).json()["tasks"][0]["project_id"] == "p-1"
        assert save(editor, [task(project_id=None)], [{"id": "wm-1", "revision": 2}]).json()["tasks"][0]["project_id"] is None


def test_projects_are_created_edited_and_ended(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        editor, viewer = member(admin, config, "editor", 3, "编辑示例"), member(admin, config, "viewer", 2)
        body = {"name": " 仓储改造 ", "start": "2026-12-07", "end": "2026-12-31"}
        assert editor.post(f"{BASE}/projects", json={**body, "end": "2026-12-06"}).status_code == 422
        assert editor.post(f"{BASE}/projects", json={**body, "name": " "}).status_code == 422
        assert editor.post(f"{BASE}/projects", json={**body, "end": ""}).status_code == 422
        created = editor.post(f"{BASE}/projects", json=body)
        assert created.status_code == 201, created.text
        project = created.json()["projects"][0]
        assert (project["name"], project["owner_name"], project["ended"], project["revision"]) == ("仓储改造", "编辑示例", False, 1)
        assert project["owner_user_id"]
        assert save(editor, [task(project_id=project["id"])]).status_code == 200
        url = f"{BASE}/projects/{project['id']}"
        assert viewer.put(url, json={**body, "revision": 1}).status_code == 403
        ended = editor.put(url, json={**body, "end": "2027-01-08", "ended": True, "revision": 1})
        assert ended.status_code == 200, ended.text
        assert (ended.json()["projects"][0]["end"], ended.json()["projects"][0]["ended"]) == ("2027-01-08", True)
        # 结束项目不动任务；拿旧版本号再存会被拒绝。
        assert ended.json()["tasks"][0]["project_id"] == project["id"]
        assert editor.put(url, json={**body, "revision": 1}).status_code == 409
        assert editor.put(url, json={**body, "ended": False, "revision": 2}).json()["projects"][0]["ended"] is False



def test_team_project_look_and_own_chats(tmp_path):
    config = settings(tmp_path)
    config.module_modes["chat"] = "active"
    with authenticated_client(config) as admin:
        boss, worker = staff(admin, config, "boss", 3, "一组", "一组"), staff(admin, config, "worker", 2, "一组")
        outsider = staff(admin, config, "outsider", 2, "售后部")
        with transaction(config.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET ai_enabled=1")
        for client in (boss, worker, outsider):
            client.app.state.database = admin.app.state.database
        made = boss.post(f"{BASE}/projects", json={"name": "仓储改造", "start": "2026-12-07", "end": "2026-12-31"}).json()["projects"][0]
        url, place = f"{BASE}/projects/{made['id']}", f"/api/projects/team/{made['id']}"
        # 看得到的人能换图标和颜色，不影响别人正在改的内容；看不到的人换不了，也进不去。
        look = {"icon": "factory", "color": "teal"}
        changed = worker.put(f"{url}/look", json=look)
        assert changed.status_code == 200, changed.text
        assert {**look, "revision": 1}.items() <= changed.json()["projects"][0].items()
        assert outsider.put(f"{url}/look", json=look).status_code == 422 and outsider.post(place, json={}).status_code == 404
        # 每人各有一份自己的聊天归处，再开还是同一份；团队项目改名后跟着改。
        mine, theirs = worker.post(place, json={}).json(), boss.post(place, json={}).json()
        assert mine["team_id"] == theirs["team_id"] == made["id"] and mine["id"] != theirs["id"]
        assert worker.post("/api/conversations", json={"title": "问进度", "project_id": mine["id"]}).status_code == 201
        assert boss.post("/api/conversations", json={"title": "看别人的", "project_id": mine["id"]}).status_code == 404
        assert "仓储改造" in worker.get(f"/api/projects/{mine['id']}/instructions").json()["content"]
        assert boss.put(url, json={"name": "新仓改造", "start": "2026-12-07", "end": "2026-12-31", "revision": 1}).status_code == 200
        again = worker.post(place, json={}).json()
        assert (again["id"], again["title"]) == (mine["id"], "新仓改造")
        assert "新仓改造" in worker.get(f"/api/projects/{mine['id']}/instructions").json()["content"]

@pytest.fixture
def company(tmp_path):
    """每一层都有人：一线在一组和市场部，中层管一组、市场部、示例中心，chief 看全公司，stranger 只看另一中心。"""
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        people = {
            "worker": staff(admin, config, "worker", 2, "一组"), "peer": staff(admin, config, "peer", 2, "一组"),
            "assistant": staff(admin, config, "assistant", 2, "市场部"),
            "group": staff(admin, config, "group", 3, "一组", "一组"), "leader": staff(admin, config, "leader", 3, "市场部", "市场部"),
            "center": staff(admin, config, "center", 3, "示例中心", "示例中心"), "chief": staff(admin, config, "chief", 4, "公司"),
            "other": staff(admin, config, "other", 3, "售后部", "售后部"), "stranger": staff(admin, config, "stranger", 4, "公司", "另一中心"),
        }
        yield config, admin, people


def view(client, key="wm-1"):
    return next((item for item in client.get(f"{BASE}/state").json()["tasks"] if item["id"] == key), None)


def change(client, reader, key="wm-1", **over):
    """在最新内容上改几项再存；reader 用来取最新版本。"""
    now = view(reader, key)
    body = {name: now[name] for name in ("id", "title", "stage", "start", "due", "priority", "tags", "note", "subs", "board_order", "unscheduled_order", "follow_up", "project_id")}
    body["subs"] = [{name: sub[name] for name in ("id", "title", "done", "due")} for sub in body["subs"]]  # 和旧页面一样不带附件
    if now["stage"] == "待验收" and over.get("stage") == "处理中":
        over = {"return_reason": "数量没写全", **over}
    return save(client, [{**body, **over}], [{"id": key, "revision": now["revision"]}])


def test_each_level_sees_its_own_range(company):
    _, _, people = company
    for name, client in people.items():
        assert save(client, [task(id=name)]).status_code == 200, name
    seen = {name: {item["id"] for item in client.get(f"{BASE}/state").json()["tasks"]} for name, client in people.items()}
    unit = {"worker", "peer", "group"}
    assert seen == {"worker": {"worker"}, "peer": {"peer"}, "assistant": {"assistant"}, "group": unit, "leader": unit | {"assistant", "leader"},
                    "center": unit | {"assistant", "leader", "center"}, "chief": set(people), "other": {"other"}, "stranger": {"other", "stranger"}}
    # 看不到的任务，拿到编号也改不了、删不了，冲突提示里也不带出来。
    assert save(people["peer"], [task(id="worker", title="改")], [{"id": "worker", "revision": 1}]).status_code == 403
    assert save(people["peer"], [], [{"id": "worker", "revision": 1}]).status_code == 403
    clash = save(people["peer"], [], [{"id": "worker", "revision": 9}])
    assert clash.status_code == 409 and "worker" not in str([item["title"] for item in clash.json().get("tasks", [])])
    # 中层直接改管得到的；一线只改自己的。排列顺序不替别人存。
    assert change(people["leader"], people["chief"], "worker", note="补充").status_code == 200
    assert change(people["assistant"], people["chief"], "worker", note="补充").status_code == 403
    assert change(people["chief"], people["chief"], "worker", board_order=5).status_code == 200
    assert view(people["worker"], "worker")["board_order"] == 0


def test_top_level_places_own_task_anywhere_without_reordering_others(company):
    _, _, people = company
    chief, worker = people["chief"], people["worker"]
    assert save(worker, [task(id="w1", board_order=0), task(id="w2", board_order=1)]).status_code == 200
    assert save(chief, [task(id="c1", board_order=2)]).status_code == 200

    def put(*keys):
        now = {key: view(chief, key) for key in keys}
        return save(chief, [task(id=key, board_order=index) for index, key in enumerate(keys)], [{"id": key, "revision": row["revision"]} for key, row in now.items()])

    def order():
        return [item["id"] for item in sorted(worker.get(f"{BASE}/state").json()["tasks"] + [view(chief, "c1")], key=lambda item: item["board_order"])]

    assert put("c1", "w1", "w2").status_code == 200 and order() == ["c1", "w1", "w2"]
    assert put("w1", "c1", "w2").status_code == 200 and order() == ["w1", "c1", "w2"]
    # 自己的没动，或者别人任务彼此换了先后，都不存。
    assert put("w2", "c1", "w1").status_code == 200 and order() == ["w1", "c1", "w2"]


def test_top_level_writes_a_reason_to_change_others_tasks(company):
    _, _, people = company
    chief, worker = people["chief"], people["worker"]
    assert save(worker, [task()]).status_code == 200 and save(chief, [task(id="own")]).status_code == 200
    for over in ({"note": "改"}, {"stage": "处理中"}, {"note": "改", "edit_reason": "  "}):
        refused = change(chief, chief, **over)
        assert refused.status_code == 422 and "修改原因" in refused.json()["detail"]
    assert change(chief, chief, due="2026-12-24", stage="处理中", edit_reason="客户提前交货").status_code == 200
    seen = view(worker)
    assert (seen["due"], seen["stage"], seen["edited"]["by"], seen["edited"]["changes"], seen["edited"]["reason"]) == ("2026-12-24", "处理中", "chief", ["状态", "截止日期"], "客户提前交货")
    # 只能改，不能删；自己的任务、中层改下属的、指派都不用写。
    assert view(chief)["needs_reason"] and not view(chief)["can_delete"]
    assert save(chief, [], [{"id": "wm-1", "revision": view(chief)["revision"]}]).status_code == 403
    assert not view(chief, "own")["needs_reason"] and change(chief, chief, "own", note="改").status_code == 200
    assert change(people["group"], chief, note="组长改").status_code == 200
    assert change(chief, chief, owner_id=user_id(people["peer"])).status_code == 200
    # 只看选定范围的高层，范围外的看不到也改不了。
    assert change(people["stranger"], chief, note="改", edit_reason="越权").status_code == 403


def test_team_leaders_in_one_department_manage_their_own_people(company):
    config, admin, people = company
    ids = {name: user_id(client) for name, client in people.items()}
    lead(config, people["group"])
    second = staff(admin, config, "second", 3, "一组")
    third = staff(admin, config, "third", 2, "一组")
    url = f"{BASE}/access/"
    choose = lambda client, *members: admin.put(url + user_id(client), json={"departments": [], "members": list(members)})
    # 只能选同部门、开通了的人，不能选自己。
    for wrong in (ids["assistant"], ids["group"], "missing"):
        assert choose(people["group"], wrong).status_code == 422
    assert choose(people["group"], ids["worker"]).json()["people"][ids["group"]]["members"] == [ids["worker"]]
    assert choose(second, ids["peer"]).status_code == 200
    everyone = {"worker": people["worker"], "peer": people["peer"], "third": third, "group": people["group"], "second": second}
    for name, client in everyone.items():
        assert save(client, [task(id=name)]).status_code == 200
    visible = lambda client: {item["id"] for item in client.get(f"{BASE}/state").json()["tasks"]}
    assert visible(people["group"]) == {"worker", "group"} and visible(second) == {"peer", "second"}
    # 组员先由组长验收，组长自己和没人带的由部门负责人验收。
    assert {name: view(client, name)["reviewers"] for name, client in everyone.items()} == {
        "worker": ["group"], "peer": ["second"], "third": ["leader"], "group": ["leader"], "second": ["leader"]}
    assert change(people["group"], people["worker"], "worker", owner_id=ids["peer"]).status_code == 403
    assert change(people["group"], people["group"], "group", owner_id=ids["worker"]).status_code == 200
    # 组员调走就不归他带了，旧任务留在原部门。
    place(config, people["worker"], "二组")
    assert visible(people["group"]) == set() | {"group"}


def test_every_task_is_reviewed_one_level_up(company):
    _, _, people = company
    expected = {"worker": ["group"], "assistant": ["leader"], "group": ["leader"], "leader": ["center"], "center": ["chief"]}
    for owner, reviewers in expected.items():
        client = people[owner]
        assert save(client, [task(id=owner)]).status_code == 200
        assert view(client, owner)["reviewers"] == reviewers
        # 自己不能跳过，提交后自己不能通过、不能删，内容还能改。
        assert change(client, client, owner, stage="已完成").status_code == 403
        assert change(client, client, owner, stage="待验收").status_code == 200
        # 没验收前自己能撤回，撤回后要重新提交。
        assert view(client, owner)["can_withdraw"]
        assert change(client, client, owner, stage="处理中").status_code == 200
        assert change(client, client, owner, stage="待验收").status_code == 200
        assert save(client, [], [{"id": owner, "revision": view(client, owner)["revision"]}]).status_code == 403
        assert change(client, client, owner, note="补充").status_code == 200
        for name, person in people.items():
            if name not in reviewers:
                assert change(person, client, owner, stage="已完成").status_code == 403, (owner, name)
                assert not (view(person, owner) or {}).get("can_review")
        # 退回、再提交、通过。
        boss = people[reviewers[0]]
        assert view(boss, owner)["can_review"]
        assert change(boss, client, owner, stage="处理中").status_code == 200
        assert change(client, client, owner, stage="待验收").status_code == 200
        assert change(boss, client, owner, stage="已完成").status_code == 200
        # 只验收一次；重新打开后要再来一次。
        assert view(client, owner)["stage"] == "已完成"
        assert change(client, client, owner, stage="处理中").status_code == 200
        assert change(client, client, owner, stage="已完成").status_code == 403


def test_missing_levels_go_further_up(company):
    config, admin, people = company
    ids = {name: user_id(client) for name, client in people.items()}
    reviewers = lambda name: view(people[name], name)["reviewers"]
    for name in ("worker", "leader", "center"):
        save(people[name], [task(id=name)])

    def level(name, value):
        assert admin.patch(f"/api/users/{ids[name]}", json={"scope_levels": {"workmanagement": value}}).status_code == 200
        open_session(people[name], config, name)  # 改权限会退出登录

    # 小组没人管，找部门的；部门也没有，找中心的；都没有，到高层。
    for gone, found in (("group", "leader"), ("leader", "center"), ("center", "chief")):
        level(gone, 2)
        assert reviewers("worker") == [found]
    # 范围内没有高层时谁也验收不了，任务不丢。
    level("chief", 2)
    assert reviewers("worker") == []
    assert change(people["worker"], people["worker"], "worker", stage="待验收").status_code == 200
    assert change(people["worker"], people["worker"], "worker", stage="已完成").status_code == 403
    # 同一级有几位，任何一位都行。
    level("group", 3), level("leader", 3)
    lead(config, people["leader"], "一组")
    assert reviewers("worker") == ["group", "leader"]
    # 总经办上面没有中层：直接到高层，范围内有几位都算。
    office = staff(admin, config, "office", 3, "总经办", "总经办")
    save(office, [task(id="office")])
    level("chief", 4)
    assert view(office, "office")["reviewers"] == ["chief"]
    lead(config, people["stranger"], "公司")
    assert view(office, "office")["reviewers"] == ["chief", "stranger"]
    # 高层自己的任务由另一位验收。
    save(people["chief"], [task(id="chief")])
    assert reviewers("chief") == ["stranger"]


def test_ai_accounts_never_review_or_count_in_a_department(company):
    config, admin, people = company
    robot = staff(admin, config, "robot", 4, "市场部")
    save(people["worker"], [task(id="ai-review")])
    save(people["chief"], [task(id="chief-own")])
    before = view(people["chief"], "chief-own")["reviewers"]
    assert "robot" in before
    with transaction(config.database_url, write=True) as db:
        db.execute("UPDATE identity_users SET is_ai=true WHERE username='robot'")
    assert "robot" not in view(people["chief"], "chief-own")["reviewers"]
    assert "robot" not in view(people["worker"], "ai-review")["reviewers"]
    from api.work_management_access import Access
    with transaction(config.database_url) as db:
        assert user_id(robot) not in Access(db).homes


def test_only_superiors_assign(company):
    config, _, people = company
    ids = {name: user_id(client) for name, client in people.items()}
    # 一线新建只能归自己。
    for name in ("worker", "assistant"):
        assert save(people[name], [task(id="x", owner_id=ids["peer"])]).status_code == 403
    assert save(people["worker"], [task(owner_id=ids["worker"])]).status_code == 200
    assert change(people["worker"], people["worker"], owner_id=ids["peer"]).status_code == 403
    assert save(people["leader"], [task(id="lead")]).status_code == 200
    assert change(people["assistant"], people["leader"], "lead", owner_id=ids["assistant"]).status_code == 403
    # 只能指派给自己管的人；看全公司的高层可以给任何人。
    assert change(people["group"], people["worker"], owner_id=ids["assistant"]).status_code == 403
    assert change(people["leader"], people["worker"], owner_id=ids["other"]).status_code == 403
    assert change(people["leader"], people["worker"], owner_id="missing").status_code == 422
    assert change(people["group"], people["worker"], owner_id=ids["peer"]).status_code == 200
    moved = view(people["peer"])
    assert (moved["owner_name"], moved["assigned"]["from"], moved["assigned"]["by"]) == ("peer", "worker", "group")
    assert {item["name"] for item in people["group"].get(f"{BASE}/state").json()["people"]} == {"worker", "peer", "group"}
    assert [item["name"] for item in people["worker"].get(f"{BASE}/state").json()["people"]] == ["worker"]
    # 换到别的部门，任务跟着新负责人走。
    assert change(people["chief"], people["peer"], owner_id=ids["other"]).status_code == 200
    assert view(people["other"])["department"] == "售后部" and view(people["leader"]) is None
    # 提交验收后不能指派，退回后可以；指派和提交验收不能一次做。
    assert change(people["other"], people["other"], stage="待验收").status_code == 200
    assert change(people["chief"], people["other"], owner_id=ids["peer"]).status_code == 403
    assert change(people["stranger"], people["other"], stage="处理中").status_code == 200
    assert change(people["chief"], people["other"], owner_id=ids["peer"], stage="待验收").status_code == 403
    assert change(people["chief"], people["other"], owner_id=ids["peer"]).status_code == 200
    # 高层能新建并直接指派。
    assert save(people["chief"], [task(id="new", owner_id=ids["worker"])]).status_code == 200
    assert view(people["worker"], "new")["reviewers"] == ["group"]
    with transaction(config.database_url) as db:
        assert [row[0] for row in db.execute("SELECT to_name FROM work_management_assignments ORDER BY _order")] == ["peer", "other", "peer", "worker"]


def test_transfers_keep_old_tasks_in_the_old_department(company):
    config, _, people = company
    worker = people["worker"]
    assert save(worker, [task(id="old")]).status_code == 200
    place(config, worker, "售后部")
    assert save(worker, [task(id="new")]).status_code == 200
    # 本人两边都看得到，能做完旧的；旧部门看旧的，新部门看新的。
    assert view(worker, "old")["department"] == "一组" and view(worker, "new")["department"] == "售后部"
    assert view(people["group"], "old") and view(people["group"], "new") is None
    assert view(people["other"], "new") and view(people["other"], "old") is None
    assert change(worker, worker, "old", stage="待验收").status_code == 200
    assert view(worker, "old")["reviewers"] == ["group"] and view(worker, "new")["reviewers"] == ["other"]
    assert change(people["group"], worker, "old", stage="已完成").status_code == 200


def test_tasks_of_people_who_left_wait_for_a_new_owner(company):
    config, admin, people = company
    gone = user_id(people["worker"])
    assert save(people["worker"], [task()]).status_code == 200
    assert admin.patch(f"/api/users/{gone}", json={"is_active": False}).status_code == 200
    # 任务留在部门；只提醒最近的上一级，提交验收前要先指派。
    flags = {name: (view(people[name]) or {}).get("needs_owner") for name in ("peer", "assistant", "group", "leader", "center", "chief")}
    assert flags == {"peer": None, "assistant": None, "group": True, "leader": False, "center": False, "chief": False}
    assert view(people["group"])["owner_left"] and view(people["group"])["department"] == "一组"
    assert "重新指派" in change(people["group"], people["group"], stage="待验收").json()["detail"]
    assert change(people["group"], people["group"], owner_id=user_id(people["peer"])).status_code == 200
    assert change(people["peer"], people["peer"], stage="待验收").status_code == 200


def test_directory_fills_in_who_manages_what(company):
    config, admin, people = company
    with transaction(config.database_url, write=True) as db:
        db.execute("DELETE FROM work_management_duties")
        for name, leads, superior in (("group", [4], "leader"), ("leader", [3], "center"), ("center", [2], "chief"), ("chief", [], None)):
            db.execute("INSERT INTO wecom_members (userid,name,leader_department_ids,direct_leader_userids,job_title) VALUES (%s,%s,%s,%s,'')", (name, name, leads, [superior] if superior else []))
            db.execute("UPDATE identity_users SET wecom_userid=%s WHERE id=%s", (name, user_id(people[name])))
    for name, reviewers in (("worker", ["group"]), ("group", ["leader"]), ("leader", ["center"]), ("center", ["chief"])):
        save(people[name], [task(id=name)])
        assert view(people[name], name)["reviewers"] == reviewers
    # 设置页看得到识别结果；自己选过的优先，清空就回到通讯录。
    url = f"{BASE}/access"
    assert people["center"].get(url).status_code == 403
    shown = admin.get(url).json()["people"]
    assert (shown[user_id(people["leader"])]["leads"], shown[user_id(people["center"])]["suggested"], shown[user_id(people["chief"])]["range"]) == (["市场部"], 3, [])
    chief = user_id(people["chief"])
    assert people["chief"].put(f"{url}/{chief}", json={"departments": ["公司"]}).status_code == 403
    assert admin.put(f"{url}/{chief}", json={"departments": ["missing"]}).status_code == 422
    assert admin.put(f"{url}/{user_id(people['stranger'])}", json={"departments": ["另一中心"]}).status_code == 200
    assert admin.put(f"{url}/{chief}", json={"departments": ["另一中心"]}).json()["people"][chief]["chosen"] == ["另一中心"]
    assert view(people["center"], "center")["reviewers"] == []
    # 几位高层都看得到时，只给登记的直属上级。
    assert admin.put(f"{url}/{user_id(people['stranger'])}", json={"departments": ["公司"]}).status_code == 200
    assert admin.put(f"{url}/{chief}", json={"departments": []}).status_code == 200
    assert view(people["center"], "center")["reviewers"] == ["chief"]
    # 通讯录同步会清空重建部门表，任务归属和选过的部门都要留下。
    admin.put(f"{url}/{chief}", json={"departments": ["示例中心"]})
    with transaction(config.database_url, write=True) as db:
        db.execute("DELETE FROM organization_memberships")
        db.execute("DELETE FROM organization_departments")
    departments(config)
    assert view(people["worker"], "worker")["department"] == "一组"
    assert view(people["center"], "center")["reviewers"] == ["chief"]


def test_direct_superior_comes_before_the_department_head(company):
    config, admin, people = company
    office = staff(admin, config, "office", 3, "总经办", "总经办")
    helper = staff(admin, config, "helper", 2, "总经办")
    aide = staff(admin, config, "aide", 4, "总经办")
    for client, name in ((office, "office"), (helper, "helper"), (aide, "aide")):
        save(client, [task(id=name)])
    ids = {name: user_id(client) for name, client in (*people.items(), ("office", office), ("helper", helper), ("aide", aide))}
    reviewers = lambda client, name: view(client, name)["reviewers"]
    number = {name: index for index, name in enumerate(DEPARTMENTS, start=1)}

    def directory(rows):
        with transaction(config.database_url, write=True) as db:
            db.execute("DELETE FROM work_management_duties")
            db.execute("DELETE FROM wecom_members")
            for name, (leads, superior) in rows.items():
                db.execute("INSERT INTO wecom_members (userid,name,leader_department_ids,direct_leader_userids,job_title) VALUES (%s,%s,%s,%s,'')", (name, name, [number[item] for item in leads], [superior] if superior else []))
                db.execute("UPDATE identity_users SET wecom_userid=%s WHERE id=%s", (name, ids[name]))

    # 总经办由 chief 负责，直属上级是另一位高层 aide：给 aide；aide 自己的给 chief。
    directory({"chief": (["总经办"], None), "aide": ([], "chief"), "office": ([], "aide"), "helper": ([], "aide"), "leader": (["市场部"], "center"), "worker": ([], "aide")})
    assert (reviewers(office, "office"), reviewers(helper, "helper"), reviewers(aide, "aide")) == (["aide"], ["aide"], ["chief"])
    # 有中层负责人的部门也一样；直属上级是中层的，照旧按部门找。
    save(people["worker"], [task(id="worker")])
    assert reviewers(people["worker"], "worker") == ["aide"]
    directory({"chief": (["总经办"], None), "office": ([], None), "leader": (["市场部"], "center"), "worker": ([], "center")})
    assert (reviewers(office, "office"), reviewers(people["worker"], "worker")) == (["chief"], ["leader"])
    # 调走以前留在旧部门的任务，只按旧部门找。
    directory({"leader": (["市场部"], "center"), "aide": ([], None), "worker": ([], "aide")})
    with transaction(config.database_url, write=True) as db:
        db.execute("UPDATE organization_memberships SET department_id=%s WHERE user_id=%s", ("总经办", ids["worker"]))
    assert reviewers(people["worker"], "worker") == ["leader"]


def test_defaults_come_from_titles_and_the_directory(tmp_path):
    """打开团队工作时，层级、管哪些部门和组员、看哪些范围先按通讯录带出来。"""
    config = settings(tmp_path)
    number = {name: index for index, name in enumerate(DEPARTMENTS, start=1)}
    roster = {  # 姓名: 职位, 主部门, 负责的部门, 直属上级
        "boss": ("总经理", "总经办", ["总经办"], None), "subsidiary": ("总经理", "另一中心", ["另一中心"], None), "vice": ("副总经理", "示例中心", ["示例中心"], None),
        "aide": ("总经理助理", "总经办", [], None), "vice-aide": ("副总经理助理", "总经办", [], None), "engineer-aide": ("总工程师助理", "总经办", [], None),
        "engineer": ("总工程师", "示例中心", [], None), "cleaner": ("保洁组长", "公司", [], None), "clerk": ("", "公司", [], None),
        "manager": ("副经理", "市场部", [], None), "supervisor": ("主管", "市场部", [], None), "seller": ("业务员", "市场部", [], None),
        "captain": ("组长", "一组", [], None), "deputy": ("包装副组长", "一组", [], None), "one": ("操作工", "一组", [], None),
        "head": ("主管", "二组", ["二组"], None), "sole": ("组长", "二组", [], None), "two": ("操作工", "二组", [], None),
        "left": ("组长", "售后部", [], None), "right": ("组长", "售后部", [], None), "three": ("操作工", "售后部", [], "left"), "four": ("操作工", "售后部", [], None),
    }
    with authenticated_client(config) as admin:
        departments(config)
        ids = {}
        for name in roster:
            ids[name] = admin.post("/api/users", json={"username": name, "display_name": name, "scope_levels": {"workmanagement": 2}}).json()["id"]
        with transaction(config.database_url, write=True) as db:
            for name, (title, home, leads, superior) in roster.items():
                db.execute("INSERT INTO wecom_members (userid,name,department_ids,main_department_id,leader_department_ids,direct_leader_userids,job_title) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                           (name, name, [number[home]], number[home], [number[item] for item in leads], [superior] if superior else [], title))
                db.execute("UPDATE identity_users SET wecom_userid=%s WHERE id=%s", (name, ids[name]))
                db.execute("INSERT INTO organization_memberships (user_id,department_id,is_primary) VALUES (%s,%s,1)", (ids[name], home))
        found = admin.get(f"{BASE}/access").json()["people"]
    of = lambda key: {name: found[ids[name]][key] for name in roster if found[ids[name]][key]}
    tiers = {tier: {name for name in roster if found[ids[name]]["suggested"] == tier} for tier in (2, 3, 4)}
    assert tiers[4] == {"boss", "subsidiary", "vice", "aide"}
    assert tiers[2] == {"engineer-aide", "cleaner", "clerk", "seller", "one", "two", "three", "four"}
    # 没设负责人的部门，由职位最高的一位带；两位一样高就不猜。
    assert of("leads") == {"boss": ["总经办"], "subsidiary": ["另一中心"], "vice": ["示例中心"], "manager": ["市场部"], "captain": ["一组"], "head": ["二组"]}
    # 另设了负责人的，唯一的组长带其余的人；有两位组长时看直属上级。
    names = {value: key for key, value in ids.items()}
    teams = {name: sorted(names[item] for item in people) for name, people in of("followers").items()}
    assert teams == {"captain": ["deputy", "one"], "sole": ["two"], "left": ["three"]}
    # 单独管一家公司的总经理只看那一家，其余高层看全公司。
    assert of("range") == {"subsidiary": ["另一中心"]}


def test_admins_count_by_their_chosen_level(company):
    config, admin, people = company
    assert save(people["worker"], [task(stage="待验收")]).status_code == 200
    # 没选层级按一线算，没有自动的查看和验收权。
    assert admin.get(f"{BASE}/state").json()["level"] == 2 and view(admin) is None
    me = user_id(admin)
    assert change(admin, people["worker"], stage="已完成").status_code == 403
    assert admin.patch(f"/api/users/{me}", json={"scope_levels": {"workmanagement": 3}}).status_code == 200
    lead(config, admin, "一组")
    assert view(admin)["can_review"]
    assert change(admin, people["worker"], stage="已完成").status_code == 200
    assert admin.get("/api/me").json()["scope_levels"]["workmanagement"] == 3


class Messages:
    """只记下发了什么的企业微信。"""

    def __init__(self):
        self.cards, self.invalid, self.down = [], "", False

    def __call__(self, request):
        if request.url.path == "/cgi-bin/gettoken":
            return httpx.Response(200, json={"errcode": 0, "access_token": "token", "expires_in": 7200})
        if request.url.path != "/cgi-bin/message/send":
            return httpx.Response(200, json={"errcode": 60011})  # 启动时的通讯录同步，这里用不到
        if self.down:
            raise httpx.ConnectError("down")
        body = json.loads(request.content)
        self.cards.append((body["touser"], body["textcard"]["title"], body["textcard"]["description"], body["textcard"]["url"]))
        return httpx.Response(200, json={"errcode": 0, "invaliduser": self.invalid})

    def take(self):
        found, self.cards = [card[:2] for card in self.cards], []
        return found


@pytest.fixture
def wecom_messages(monkeypatch):
    fake = Messages()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"CORP_ID": "corp", "AGENT_ID": "1000002", "SECRET": "app-secret"}.items():
        monkeypatch.setenv("HONGHAO_WECOM_" + name, value)
    monkeypatch.setenv("HONGHAO_PUBLIC_URL", "https://ai.example.com")
    return fake


def bind(config, people, *names):
    with transaction(config.database_url, write=True) as db:
        for name in names:
            db.execute("UPDATE identity_users SET wecom_userid=%s WHERE id=%s", ("wx-" + name, user_id(people[name])))


def test_review_steps_are_sent_to_the_other_side(wecom_messages, company):
    config, _, people = company
    worker, group = people["worker"], people["group"]
    bind(config, people, "worker", "group")
    assert save(worker, [task(id="a/b")]).json()["notice"] is None
    sent = change(worker, worker, "a/b", stage="待验收").json()
    assert sent["notice"] == {"sent": ["group"], "failed": []}
    assert wecom_messages.cards == [("wx-group", "请验收：提交周报", "worker提交了验收<br>截止日期：12 月 25 日", "https://ai.example.com/?go=team-work&task=a%2Fb")]
    wecom_messages.take()
    # 只改内容不发；撤回告诉验收人；退回和通过告诉负责人。
    assert change(worker, worker, "a/b", note="补充").json()["notice"] is None
    change(worker, worker, "a/b", stage="处理中")
    change(worker, worker, "a/b", stage="待验收")
    change(group, worker, "a/b", stage="处理中")
    change(worker, worker, "a/b", stage="待验收")
    change(group, worker, "a/b", stage="已完成")
    submitted = ("wx-group", "请验收：提交周报")
    assert wecom_messages.take() == [("wx-group", "已撤回：提交周报"), submitted, ("wx-worker", "已退回：提交周报"), submitted, ("wx-worker", "验收通过：提交周报")]


def test_assigning_tells_the_new_owner(wecom_messages, company):
    config, _, people = company
    bind(config, people, "worker", "group")
    group, ids = people["group"], {name: user_id(people[name]) for name in ("worker", "peer")}
    assert save(group, [task(owner_id=ids["worker"])]).json()["notice"] == {"sent": ["worker"], "failed": []}
    assert wecom_messages.take() == [("wx-worker", "新任务：提交周报")]
    # 没绑定企业微信的发不到，要说出是谁。
    assert change(group, group, owner_id=ids["peer"]).json()["notice"] == {"sent": [], "failed": ["peer"]}
    assert wecom_messages.take() == []


def remind(client, reader=None, key="wm-1", note="已逾期 3 天，请更新进展或调整日期。", **over):
    return client.post(f"{BASE}/tasks/{key}/remind", json={"note": note, "revision": view(reader or client, key)["revision"], **over})


def test_superiors_remind_the_owner(wecom_messages, company):
    config, admin, people = company
    worker, group = people["worker"], people["group"]
    bind(config, people, "worker")
    save(worker, [task(id="a/b")])
    assert (view(group, "a/b")["can_remind"], view(group, "a/b")["reminded"], view(group, "a/b")["owner_unbound"]) == (True, None, False)
    done = remind(group, key="a/b")
    assert done.status_code == 200 and done.json()["notice"] == {"sent": ["worker"], "failed": []}
    assert wecom_messages.cards == [("wx-worker", "提醒：提交周报", "group提醒你<br>已逾期 3 天，请更新进展或调整日期。<br>截止日期：12 月 25 日",
                                     "https://ai.example.com/?go=team-work&task=a%2Fb&at=nodes")]
    # 谁提醒的，上级都看得到；负责人自己不显示。再提醒不限次数，任务本身不变。
    assert (view(group, "a/b")["reminded"]["by"], view(group, "a/b")["reminded"]["mine"], view(people["leader"], "a/b")["reminded"]["mine"]) == ("group", True, False)
    assert view(worker, "a/b")["reminded"] is None and view(group, "a/b")["revision"] == 1
    assert remind(people["leader"], key="a/b").status_code == 200
    assert view(group, "a/b")["reminded"]["by"] == "leader"
    # 自己的、一线、看不到的人都不能提醒；内容必填；任务变了要先看最新的。
    assert remind(worker, key="a/b").status_code == 403
    assert remind(people["peer"], group, "a/b").status_code == 403
    assert remind(people["stranger"], group, "a/b").status_code == 403
    assert remind(group, key="a/b", note="  ").status_code == 422
    assert remind(group, key="a/b", revision=9).status_code == 409
    # 换了负责人，以前的提醒不算在新负责人头上。
    change(group, group, "a/b", owner_id=user_id(people["peer"]))
    assert (view(group, "a/b")["reminded"], view(group, "a/b")["owner_unbound"]) == (None, True)
    # 待验收的不用提醒。
    save(worker, [task()])
    change(worker, worker, stage="待验收")
    assert view(group)["can_remind"] is False and remind(group).status_code == 403
    # 关掉以后不能发。
    assert admin.put(f"{BASE}/notices", json={"reminded": False}).json()["enabled"]["reminded"] is False
    assert remind(group, key="a/b").status_code == 422


def test_undelivered_reminders_are_not_counted(wecom_messages, company):
    config, _, people = company
    worker, group = people["worker"], people["group"]
    save(worker, [task()])
    assert remind(group).json()["notice"] == {"sent": [], "failed": ["worker"]}
    bind(config, people, "worker")
    wecom_messages.down = True
    assert remind(group).json()["notice"] == {"sent": [], "failed": ["worker"]}
    assert view(group)["reminded"] is None


def test_failed_messages_never_block_the_task(wecom_messages, company):
    config, _, people = company
    worker = people["worker"]
    save(worker, [task()])
    assert view(worker)["unreachable"] == ["group"]
    bind(config, people, "group")
    assert view(worker)["unreachable"] == []
    wecom_messages.invalid = "WX-GROUP"
    assert change(worker, worker, stage="待验收").json()["notice"] == {"sent": [], "failed": ["group"]}
    wecom_messages.down = True
    done = change(worker, worker, stage="处理中")
    assert done.status_code == 200 and done.json()["notice"] == {"sent": [], "failed": ["group"]}
    assert view(worker)["stage"] == "处理中"


def test_admins_switch_notices_off(wecom_messages, company):
    config, admin, people = company
    worker = people["worker"]
    bind(config, people, "group")
    assert people["chief"].get(f"{BASE}/notices").status_code == 403
    assert people["chief"].put(f"{BASE}/notices", json={"submitted": False}).status_code == 403
    assert admin.get(f"{BASE}/notices").json() == {"available": True, "enabled": dict.fromkeys(("submitted", "withdrawn", "result", "assigned", "reminded"), True)}
    assert admin.put(f"{BASE}/notices", json={"submitted": False}).json()["enabled"]["submitted"] is False
    save(worker, [task()])
    assert change(worker, worker, stage="待验收").json()["notice"] is None
    assert worker.get(f"{BASE}/state").json()["notices"] == {"submitted": False, "withdrawn": True, "result": True, "assigned": True, "reminded": True}
    change(worker, worker, stage="处理中")
    assert wecom_messages.take() == [("wx-group", "已撤回：提交周报")]


def test_without_wecom_nothing_is_promised(company):
    _, admin, people = company
    assert admin.get(f"{BASE}/notices").json()["available"] is False
    assert not any(people["worker"].get(f"{BASE}/state").json()["notices"].values())


def attach(client, name="盘点表.txt", raw="A 区 12 箱".encode(), key="wm-1"):
    return client.put(f"{BASE}/tasks/{key}/files", params={"filename": name}, content=raw)


def test_nodes_keep_progress_and_files(company):
    config, _, people = company
    worker, group, peer = people["worker"], people["group"], people["peer"]
    save(worker, [task()])
    sent = attach(worker)
    assert sent.status_code == 201 and (sent.json()["name"], sent.json()["image"]) == ("盘点表.txt", False)
    file_id = sent.json()["id"]
    assert attach(worker, "程序.exe").status_code == 422 and attach(peer).status_code == 403
    nodes = [{"title": "A 区清点完", "done": True, "due": "2026-12-24", "files": [file_id]}, {"title": "B 区清点", "done": False, "due": "2026-12-26"}]
    assert change(worker, worker, subs=nodes).status_code == 200
    seen = view(group)["subs"]
    assert [(sub["title"], sub["done"], sub["due"], [item["name"] for item in sub["files"]]) for sub in seen] == [
        ("A 区清点完", True, "2026-12-24", ["盘点表.txt"]), ("B 区清点", False, "2026-12-26", [])]
    # 旧页面保存时不带附件，附件还在；别的任务的附件不能拿来用。
    assert change(worker, worker, note="补充").status_code == 200 and view(worker)["subs"][0]["files"][0]["id"] == file_id
    assert save(worker, [task(id="wm-2", subs=[{"title": "借用", "files": [file_id]}])]).status_code == 422
    # 看得到任务的人能下载，看不到的不能；附件随快照备份。
    got = group.get(f"{BASE}/files/{file_id}")
    assert got.status_code == 200 and got.content == "A 区 12 箱".encode() and got.headers["content-disposition"].startswith("attachment")
    assert peer.get(f"{BASE}/files/{file_id}").status_code == 403
    from api.operations import _snapshot_sources
    path = config.data_dir / "team-work" / file_id
    assert path in _snapshot_sources(config)
    # 待验收时不能再改节点、加附件。
    assert change(worker, worker, stage="待验收").status_code == 200
    assert change(worker, worker, subs=[]).status_code == 403 and attach(worker).status_code == 403
    assert change(group, worker, stage="处理中").status_code == 200 and change(worker, worker, subs=nodes[1:]).status_code == 200
    # 没用上的附件过一天再清；任务删掉时一起删。
    assert path.is_file()
    with transaction(config.database_url, write=True) as db:
        db.execute("UPDATE work_management_files SET created_at='2026-01-01' WHERE id=%s", (file_id,))
    fresh = attach(worker).json()["id"]
    assert not path.exists() and (path.parent / fresh).is_file()
    assert save(worker, [], [{"id": "wm-1", "revision": view(worker)["revision"]}]).status_code == 200
    assert not (path.parent / fresh).exists()


def test_submission_and_return_reason_reach_both_sides(wecom_messages, company):
    config, _, people = company
    worker, group = people["worker"], people["group"]
    bind(config, people, "worker", "group")
    save(worker, [task()])
    assert view(worker)["submission"] is None and view(worker)["returned"] is None
    file_id = attach(worker).json()["id"]
    assert change(worker, worker, stage="待验收", submission={"note": "两个区都盘完了，差异 5 项。", "files": [file_id]}).status_code == 200
    done = view(group)["submission"]
    assert (done["note"], done["by"], [item["id"] for item in done["files"]]) == ("两个区都盘完了，差异 5 项。", "worker", [file_id])
    assert wecom_messages.cards[-1][2] == "worker提交了验收<br>截止日期：12 月 25 日<br>完成情况：两个区都盘完了，差异 5 项。<br>附件：1 个"
    # 退回必须写原因；负责人自己撤回不用写。
    assert change(group, worker, stage="处理中", return_reason=" ").status_code == 422
    assert change(group, worker, stage="处理中", return_reason="B 区少了 3 个货位").status_code == 200
    seen = view(worker)
    assert (seen["returned"]["note"], seen["returned"]["by"], seen["submission"]["note"]) == ("B 区少了 3 个货位", "group", "两个区都盘完了，差异 5 项。")
    assert wecom_messages.cards[-1][2].endswith("退回原因：B 区少了 3 个货位")
    # 重新提交后不再算退回；撤回以后也不回到退回状态。以前的几次都留着。
    assert change(worker, worker, stage="待验收", submission={"note": "补齐了", "files": [file_id]}).status_code == 200
    assert view(worker)["returned"] is None and view(worker)["submission"]["note"] == "补齐了"
    assert change(worker, worker, stage="处理中", return_reason="").status_code == 200
    # 验收人自己放进待验收的，拿出来不用写原因。
    assert change(group, worker, stage="待验收").status_code == 200
    assert view(group)["submission"]["mine"] is True and view(worker)["submission"]["mine"] is False
    assert change(group, worker, stage="处理中", return_reason="").status_code == 200
    assert view(worker)["returned"] is None
    with transaction(config.database_url) as db:
        assert [row[0] for row in db.execute("SELECT kind FROM work_management_reviews ORDER BY _order")] == ["submitted", "returned", "submitted", "submitted"]


def test_weekly_tasks_line_up_the_next_one_once(tmp_path):
    with authenticated_client(settings(tmp_path)) as client:
        steps = [{"title": "拍照", "done": True, "due": "2026-12-24", "step": True}, {"title": "已巡一楼", "done": True, "due": "2026-12-24", "step": False}]
        first = save(client, [task(repeat="weekly", subs=steps)]).json()["tasks"][0]
        assert first["repeat"] == "weekly"
        # 旧页面不带这个字段，保持原样；没有截止日期就不再重复
        kept = save(client, [task(title="交巡检表", subs=steps)], [{"id": "wm-1", "revision": 1}]).json()["tasks"][0]
        assert kept["repeat"] == "weekly"
        done = {item["id"]: item for item in save(client, [task(stage="待验收", repeat="weekly", subs=steps)], [{"id": "wm-1", "revision": 2}]).json()["tasks"]}
        after = next(item for key, item in done.items() if key != "wm-1")
        assert done["wm-1"]["repeat"] == "" and after["repeat"] == "weekly" and after["stage"] == "待执行"
        gap = (date.fromisoformat(after["due"]) - date(2026, 12, 25)).days
        assert gap > 0 and gap % 7 == 0 and date.fromisoformat(after["due"]) > datetime.now(ZoneInfo("Asia/Shanghai")).date() and (date.fromisoformat(after["start"]) - date(2026, 12, 21)).days == gap
        assert [(sub["title"], sub["done"]) for sub in after["subs"]] == [("拍照", False)]
        # 撤回来再交，不会又排一次
        save(client, [task(stage="处理中", repeat="weekly", subs=steps)], [{"id": "wm-1", "revision": 3}])
        again = save(client, [task(stage="待验收", subs=steps)], [{"id": "wm-1", "revision": 4}]).json()["tasks"]
        assert len(again) == 2
        assert save(client, [task(id="wm-9", due=None, start=None, repeat="weekly")]).json()["tasks"][-1]["repeat"] == ""


def test_ai_reads_only_the_tasks_this_person_can_see(company):
    config, _, people = company
    for name in ("worker", "peer", "leader", "other"):
        assert save(people[name], [task(id="t-" + name, title="事-" + name)]).status_code == 200
    ranges = {}
    for name, client in people.items():
        seen = {item["title"] for item in client.get(f"{BASE}/state").json()["tasks"]}
        ok, text = team_progress.execute(config.database_url, user_id(client), {})
        ranges[name] = {line[2:].split("；")[0] for line in text.splitlines() if line.startswith("- ")}
        assert ok and ranges[name] == seen, name
    assert ranges["worker"] == {"事-worker"} and ranges["chief"] == {"事-worker", "事-peer", "事-leader", "事-other"}
    # 看不到的人，点名查也查不出来
    assert "没有符合的" in team_progress.execute(config.database_url, user_id(people["worker"]), {"person": "peer"})[1]
    assert "共 1 件" in team_progress.execute(config.database_url, user_id(people["leader"]), {"person": "我"})[1]
    # 按状态查时也给出总数，免得把没查的说成 0；过了截止日的天数直接给出来
    done = team_progress.execute(config.database_url, user_id(people["leader"]), {"stage": "没做完"})[1]
    assert "做完 0" in done and "比计划慢" in done
    # 等谁验收看的是验收人，不是负责人
    assert change(people["worker"], people["worker"], "t-worker", stage="待验收").status_code == 200
    ask = lambda who, **want: team_progress.execute(config.database_url, user_id(people[who]), want)[1]
    assert "事-worker" in ask("group", reviewer="我") and "没有符合的" in ask("worker", reviewer="我")
    assert "等这位用户验收的 0 件" in ask("worker") and "等这位用户验收的 1 件" in ask("group")
    with transaction(config.database_url) as db:
        assert team_progress.available(config, db, user_id(people["worker"])) and not team_progress.available(config, db, "nobody")
    assert team_progress.execute(config.database_url, "nobody", {})[0] is False
