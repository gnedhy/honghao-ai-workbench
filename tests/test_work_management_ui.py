"""Work management navigation and browser-local editing on an isolated app."""
import json
import os
import socket
import subprocess
from threading import Thread
from time import monotonic, sleep

import uvicorn
from api.settings import Settings
from api.workbenches import default_workbench_modes
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client


def test_work_management_default_mode():
    assert default_workbench_modes()["workmanagement"] == "prototype"


# 浏览器脚本按示例数据的标签与日期断言；独立预览靠本地示例，服务端模式先经接口写入同源数据。
DEMO_TASKS = [
    ("影刀材料汇报（IT 场补课）", "2026-12-21", "2026-12-21", "重要且紧急", "影刀 PMC"),
    ("方案设计期输入交付", "2026-12-22", "2026-12-22", "重要且紧急", "影刀 PMC"),
    ("影刀 PMC 方案设计配合", "2026-12-25", "2026-12-21", "重要且紧急", "影刀 PMC"),
    ("项目例会 + 周报", "2026-12-25", "2026-12-25", "重要不紧急", "影刀 PMC"),
    ("12月AI成果评审配合", "2026-12-25", "2026-12-01", "重要不紧急", "AI成果项目"),
    ("培训助手必修课记录反馈跟进", "2026-12-25", "2026-12-25", "重要且紧急", "培训助手"),
    ("AI小组工作台：日常工作管理 + 知识库模块分支开发", "2026-12-25", "2026-12-21", "重要且紧急", "AI成果项目"),
    ("CRM 客诉完结自动通知方案初稿", "2026-12-24", "2026-12-24", "重要且紧急", "CRM 客诉"),
    ("研发二部来样工作台跟进", "2026-12-25", "2026-12-25", "不重要不紧急", "研发来样"),
]


def seed_demo_tasks(client) -> None:
    me = client.get("/api/me").json()
    tasks = [
        {"id": f"wm-demo-{index}", "title": title, "stage": "待执行", "start": start, "due": due,
         "priority": priority, "tags": [tag], "note": "", "owner": me["display_name"], "subs": [],
         "board_order": index - 1, "unscheduled_order": None}
        for index, (title, due, start, priority, tag) in enumerate(DEMO_TASKS, start=1)
    ]
    saved = client.put("/api/workbenches/workmanagement/state", json={"tasks": tasks, "known": []})
    assert saved.status_code == 200, saved.text


def test_browser_work_management(tmp_path):
    settings = Settings.from_data_dir(tmp_path / "data")
    settings.workbench_modes.update(workmanagement="active")
    with authenticated_client(settings) as client, socket.socket() as listener:
        seed_demo_tasks(client)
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
                     "WM_TEST_PASSWORD": TEST_ADMIN_PASSWORD},
                capture_output=True, text=True, encoding="utf-8", timeout=240,
            )
            assert result.returncode == 0, result.stderr
            assert json.loads(result.stdout) == [{"name": "work-management-board-calendar-local-edit", "status": "passed"}]
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            assert not thread.is_alive()
