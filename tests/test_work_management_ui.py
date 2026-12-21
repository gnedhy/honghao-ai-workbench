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


def test_browser_work_management(tmp_path):
    settings = Settings.from_data_dir(tmp_path / "data")
    settings.workbench_modes.update(workmanagement="active")
    with authenticated_client(settings) as client, socket.socket() as listener:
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
