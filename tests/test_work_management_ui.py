"""Work management navigation and editing on an isolated app."""
import json
import os
import socket
import subprocess
from threading import Thread
from time import monotonic, sleep

import uvicorn
from api.postgres import transaction
from api.airesults_review import ReviewFailed
from api.workbenches import default_workbench_modes
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client
from tests.test_tasks import chat_and_task_settings


def test_work_management_default_mode():
    assert default_workbench_modes()["workmanagement"] == "off"


# 浏览器脚本按示例数据的标签与日期断言，先经接口写入。
DEMO_TASKS = [
    ("仓库盘点流程现场调研", "2026-12-21", "2026-12-21", "重要且紧急", "仓储改造"),
    ("仓储改造需求清单交付", "2026-12-22", "2026-12-22", "重要且紧急", "仓储改造"),
    ("仓储改造方案评审配合", "2026-12-25", "2026-12-21", "重要且紧急", "仓储改造"),
    ("项目周会 + 周报", "2026-12-25", "2026-12-25", "重要不紧急", "仓储改造"),
    ("季度成果评审配合", "2026-12-25", "2026-12-01", "重要不紧急", "内部平台"),
    ("培训系统课程反馈跟进", "2026-12-25", "2026-12-25", "重要且紧急", "培训系统"),
    ("内部平台：任务看板模块开发", "2026-12-25", "2026-12-21", "重要且紧急", "内部平台"),
    ("售后工单自动提醒方案初稿", "2026-12-24", "2026-12-24", "重要且紧急", "客户服务"),
    ("样品寄送台账整理", "2026-12-25", "2026-12-25", "不重要不紧急", "样品管理"),
]


def seed_demo_tasks(client, owner) -> None:
    tasks = [
        {"id": f"wm-demo-{index}", "title": title, "stage": "待执行", "start": start, "due": due,
         "priority": priority, "tags": [tag], "note": "", "owner_id": owner, "subs": [],
         "board_order": index - 1, "unscheduled_order": None}
        for index, (title, due, start, priority, tag) in enumerate(DEMO_TASKS, start=1)
    ]
    saved = client.put("/api/workbenches/workmanagement/state", json={"tasks": tasks, "known": []})
    assert saved.status_code == 200, saved.text


class FakeModel:
    """每周总结用的假模型：一件任务写一句；要改的句子前面加「改过：」。"""

    def check(self, actor):
        return {}

    def ask(self, actor, instructions, content, name, schema):
        sleep(.4)  # 留出时间让页面显示「正在写周报」
        parts = [part["text"] for part in content]
        if "模拟断开" in parts[-1]:
            raise ReviewFailed("没有连上模型或等待超时，再试一次")
        for part in parts:
            if part.startswith("【要改的句子，JSON】"):
                return {"sentences": [{**item, "text": "改过：" + item["text"].removeprefix("改过："), "from": [item["from"]]}
                                      for item in json.loads(part.split("\n", 1)[1])]}
        wording = {"done": ("progress", "已完成。"), "doing": ("progress", "还在进行。"), "late": ("issues", "到期，还没有交。"), "next": ("plan", "下周到期。")}
        return {"sentences": [{"section": wording[item["group"]][0], "label": item["project"] or "其他", "text": item["title"] + wording[item["group"]][1],
                               "tasks": [item["code"]], "from": []} for item in json.loads(parts[1].split("\n", 1)[1])]}


def test_browser_work_management(tmp_path, monkeypatch):
    monkeypatch.setattr("api.main.ModelClient", lambda runtime: FakeModel())
    # 团队工作的安排、改周报都从底部输入框进，聊天要开着
    settings = chat_and_task_settings(tmp_path / "data")
    settings.workbench_modes.update(workmanagement="active")
    with authenticated_client(settings) as client, socket.socket() as listener:
        # 管理员在主流程里是示例部的中层，任务由成员负责；另有一位一线、一位高层。
        people = {}
        for username, name, level in (("wm-member", "成员示例", 2), ("wm-editor", "编辑示例", 2), ("wm-viewer", "高层示例", 4)):
            created = client.post("/api/users", json={"username": username, "display_name": name, "password": "Member-Password-2026", "ai_enabled": True,
                                                    "scope_levels": {"workmanagement": level}})
            assert created.status_code == 201, created.text
            people[name] = created.json()["id"]
        me = client.get("/api/me").json()["id"]
        assert client.patch(f"/api/users/{me}", json={"ai_enabled": True, "scope_levels": {"workmanagement": 3}}).status_code == 200
        with transaction(settings.database_url, write=True) as db:
            db.execute("INSERT INTO organization_departments (id,name) VALUES ('示例部','示例部')")
            for person in (me, people["成员示例"], people["编辑示例"]):
                db.execute("INSERT INTO organization_memberships (user_id,department_id,is_primary) VALUES (%s,'示例部',1)", (person,))
            db.execute("INSERT INTO work_management_duties (user_id,department_id) VALUES (%s,'示例部')", (me,))
        assert client.post("/api/login", json={"username": "test-admin", "password": TEST_ADMIN_PASSWORD}).status_code == 200  # 改权限会退出登录
        seed_demo_tasks(client, people["成员示例"])
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        server = uvicorn.Server(uvicorn.Config(client.app, lifespan="off", log_level="critical", access_log=False))
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 10
            while not server.started and thread.is_alive() and monotonic() < deadline:
                sleep(.02)
            assert server.started
            result = subprocess.run(
                ["node", "scripts/check-work-management.mjs"],
                env={**os.environ, "WM_TEST_API": f"http://127.0.0.1:{listener.getsockname()[1]}",
                     "WM_TEST_PASSWORD": TEST_ADMIN_PASSWORD, "WM_TEST_VIEWER_PASSWORD": "Member-Password-2026"},
                capture_output=True, text=True, encoding="utf-8", timeout=240,
            )
            assert result.returncode == 0, result.stderr
            assert json.loads(result.stdout) == [
                {"name": "work-management-home-and-overview", "status": "passed"},
                {"name": "work-management-projects", "status": "passed"},
                {"name": "work-management-weekly", "status": "passed"},
                {"name": "work-management-board-calendar-local-edit", "status": "passed"},
                {"name": "work-management-levels", "status": "passed"},
                {"name": "work-management-beijing-day-utc", "status": "passed"}]
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            assert not thread.is_alive()
