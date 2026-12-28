"""手机左滑（浏览器后退）逐级返回：在隔离的本地服务上跑浏览器脚本。"""
import json
import os
import socket
import subprocess
from threading import Thread
from time import monotonic, sleep

import uvicorn
from api.modules import default_module_modes
from api.postgres import transaction
from api.settings import Settings
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client


def test_browser_back_step(tmp_path):
    settings = Settings.from_data_dir(tmp_path / "data", module_modes={key: "active" for key in default_module_modes()})
    settings.workbench_modes.update(workmanagement="active", airesults="active")
    with authenticated_client(settings) as client, socket.socket() as listener:
        me = client.get("/api/me").json()["id"]
        with transaction(settings.database_url, write=True) as db:
            db.execute("INSERT INTO conversations(id,title,owner_id) VALUES('back-chat','引用示例会话',%s)", (me,))
            for index, (role, content) in enumerate((("user", "请整理示例"), ("assistant", "示例第一段，说明先做什么。\n\n示例第二段，说明后做什么。"))):
                db.execute("INSERT INTO conversation_messages(id,conversation_id,owner_id,role,mode,content,created_at) VALUES(%s,'back-chat',%s,%s,'chat',%s,%s)",
                           (f"back-message-{index}", me, role, content, f"2026-12-2{index}T00:00:00+00:00"))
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
                ["node", "scripts/check-back-step.mjs"],
                env={**os.environ, "BACK_TEST_API": f"http://127.0.0.1:{listener.getsockname()[1]}", "BACK_TEST_PASSWORD": TEST_ADMIN_PASSWORD},
                capture_output=True, text=True, encoding="utf-8", timeout=180,
            )
            assert result.returncode == 0, result.stdout + result.stderr
            assert len(json.loads(result.stdout.splitlines()[-1])["scenarios"]) == 13
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            assert not thread.is_alive()
