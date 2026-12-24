import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from api.settings import Settings
from api.workbenches import default_workbench_modes
from tests.helpers import authenticated_client

BASE = "/api/workbenches/workmanagement"


def settings(tmp_path, mode="active"):
    return Settings.from_data_dir(tmp_path / "data",
                                  workbench_modes=dict(default_workbench_modes(), workmanagement=mode))


def task(**overrides):
    payload = {"id": "wm-1", "title": "提交周报", "stage": "待执行", "start": "2026-12-21", "due": "2026-12-25",
               "priority": "重要且紧急", "tags": ["影刀 PMC", "影刀 PMC"], "note": "周五例会前提交。",
               "owner": "", "subs": [], "board_order": 0, "unscheduled_order": None}
    payload.update(overrides)
    return payload


def member(admin, config, username, level, name=None):
    scopes = {"workmanagement": level} if level else {}
    created = admin.post("/api/users", json={"username": username, "display_name": name or username, "scope_levels": scopes})
    assert created.status_code == 201, created.text
    client = TestClient(create_app(config))
    assert client.post("/api/login", json={"username": username, "password": "123456"}).status_code == 200
    return client


def save(client, tasks, known=()):
    return client.put(f"{BASE}/state", json={"tasks": tasks, "known": list(known)})


def test_stays_closed_when_off(tmp_path):
    with authenticated_client(settings(tmp_path, mode="off")) as admin:
        assert admin.get(f"{BASE}/state").status_code == 404
        assert admin.put(f"{BASE}/state", json={"tasks": [], "known": []}).status_code == 404


def test_permission_boundaries(tmp_path):
    with authenticated_client(settings(tmp_path)) as admin:
        editor = member(admin, settings(tmp_path), "editor", 3)
        viewer = member(admin, settings(tmp_path), "viewer", 2)
        outsider = member(admin, settings(tmp_path), "nobody", 0)
        assert outsider.get(f"{BASE}/state").status_code == 403
        assert viewer.get(f"{BASE}/state").json()["can_edit"] is False
        assert editor.get(f"{BASE}/state").json()["can_edit"] is True
        # 查看级能读不能写；写入在中间件与 store 两层都被拒绝。
        assert viewer.put(f"{BASE}/state", json={"tasks": [task()], "known": []}).status_code == 403
        saved = save(editor, [task()])
        assert saved.status_code == 200, saved.text
        assert saved.json()["can_edit"] is True
        assert viewer.get(f"{BASE}/state").json()["tasks"][0]["title"] == "提交周报"
        assert viewer.put(f"{BASE}/state", json={"tasks": [], "known": [{"id": "wm-1", "revision": 1}]}).status_code == 403


def test_save_roundtrip_and_validation(tmp_path):
    with authenticated_client(settings(tmp_path)) as admin:
        editor = member(admin, settings(tmp_path), "editor", 3, "李编辑")
        saved = save(editor, [task(owner="李编辑", subs=[{"title": "写初稿", "done": False, "due": "2026-12-23"},
                                                        {"title": "核对数据", "done": True, "due": ""}])])
        assert saved.status_code == 200, saved.text
        stored = saved.json()["tasks"][0]
        # 标签去重；负责人显示名匹配到账号时关联稳定用户 ID。
        assert stored["tags"] == ["影刀 PMC"]
        assert stored["owner_name"] == "李编辑" and stored["owner_user_id"]
        assert [sub["title"] for sub in stored["subs"]] == ["写初稿", "核对数据"]
        assert stored["subs"][0]["due"] == "2026-12-23" and stored["subs"][1]["due"] is None
        assert stored["revision"] == 1
        # 负责人名字对不上账号时保留显示名，不关联用户。
        renamed = save(editor, [task(owner="不存在的名字")], known=[{"id": "wm-1", "revision": stored["revision"]}])
        assert renamed.json()["tasks"][0]["owner_user_id"] is None
        # 校验：日期格式、开始晚于截止、子任务晚于主任务、空名称、未知状态与优先级。
        assert save(editor, [task(start="2026/12/21")]).status_code == 422
        assert save(editor, [task(start="2026-12-26", due="2026-12-25")]).status_code == 422
        assert save(editor, [task(due="2026-12-25", subs=[{"title": "超期", "done": False, "due": "2026-12-26"}])]).status_code == 422
        assert save(editor, [task(title="  ")]).status_code == 422
        assert save(editor, [task(stage="已取消")]).status_code == 422
        assert save(editor, [task(priority="高")]).status_code == 422


def test_revision_conflict_rejects_whole_batch(tmp_path):
    config = settings(tmp_path)
    with authenticated_client(config) as admin:
        alice = member(admin, config, "alice", 3)
        bob = member(admin, config, "bob", 3)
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
        alice = member(admin, config, "alice", 3)
        bob = member(admin, config, "bob", 3)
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
