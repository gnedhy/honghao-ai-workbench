"""AI成果共享：真实应用里的提报流程，接隔离的接口和 PostgreSQL。"""
import base64
import io
import json
import os
import re
import socket
import subprocess
from datetime import UTC, datetime
from threading import Thread
from time import monotonic, sleep

import uvicorn
from PIL import Image

from api import airesults
from api.identity import IdentityStore
from api.postgres import transaction
from api.settings import Settings
from api.workbenches import default_workbench_modes
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client

BASE = "/api/workbenches/airesults"


def test_browser_airesults_submission(tmp_path, monkeypatch):
    # 期次阶段只看时间：固定在 12 月期征集中的一天，结果不随运行日期变化。
    monkeypatch.setattr(airesults, "_now", lambda: datetime(2026, 12, 10, 2, 0, tzinfo=UTC))
    settings = Settings.from_data_dir(tmp_path / "data", workbench_modes=dict(default_workbench_modes(), management="off", procurement="off", research="off", sales="off", airesults="active"))
    picture = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(picture, "PNG")
    with authenticated_client(settings) as admin:
        identities = IdentityStore(settings.database_url)
        for username, name, level in (("air-member", "梁秋敏", 2), ("air-reviewer", "评审人", 3)):
            identities.create_user(username=username, display_name=name, department=None, password=TEST_ADMIN_PASSWORD, scope_levels={"airesults": level})
        period = admin.post(f"{BASE}/periods")
        assert period.status_code == 201 and (period.json()["id"], period.json()["stage"]) == ("2026-12", "collecting")
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            server = uvicorn.Server(uvicorn.Config(admin.app, lifespan="off", log_level="critical", access_log=False))
            thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
            thread.start()
            deadline = monotonic() + 10
            try:
                while not server.started and thread.is_alive() and monotonic() < deadline:
                    sleep(.02)
                assert server.started
                result = subprocess.run(["node", "scripts/check-airesults.mjs"],
                                        env={**os.environ, "AIR_TEST_API": f"http://127.0.0.1:{listener.getsockname()[1]}",
                                             "AIR_TEST_PASSWORD": TEST_ADMIN_PASSWORD, "AIR_TEST_PNG": base64.b64encode(picture.getvalue()).decode()},
                                        capture_output=True, text=True, encoding="utf-8", timeout=240)
                stderr = re.sub(r"(?i)(honghao_session=)[^\s\x27\x22;]+", r"\1[redacted]", result.stderr)
                assert result.returncode == 0, stderr
                evidence = json.loads(result.stdout)
                print(result.stdout)
                assert [row["name"] for row in evidence] == ["member-lands-on-form-saves-draft-and-submits", "manage-page-only-in-reviewer-sidebar", "cases-link-lands-on-case-library", "reviewer-opens-submission-from-manage", "reviewer-sees-notice-settings",
                                                                "settings-lists-only-running-workbenches"]
                assert all(row["status"] == "passed" for row in evidence)
            finally:
                server.should_exit = True
                thread.join(timeout=10)
                assert not thread.is_alive()
        # 浏览器里的操作确实落库：一项已提交的提报、两类附件各一个，文件在数据目录里。
        with transaction(settings.database_url) as db:
            submissions = db.execute("SELECT id,status,code,owner_name,name,kinds,reuse_scope FROM airesults_submissions").fetchall()
            assert [row[1:] for row in submissions] == [("submitted", "2026-12-001", "梁秋敏", "研发领料单生成", ["skill"], "department")]
            attachments = db.execute("SELECT id,role,filename,content_type FROM airesults_attachments ORDER BY role").fetchall()
            assert [row[1:] for row in attachments] == [("file", "领料单流程.png", "image/png"), ("proof", "运行截图.png", "image/png")]
        folder = settings.data_dir / "ai-results" / submissions[0][0]
        assert sorted(path.name for path in folder.iterdir()) == sorted(row[0] for row in attachments)
        assert all((folder / row[0]).read_bytes() == picture.getvalue() for row in attachments)
