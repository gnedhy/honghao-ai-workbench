import http.client
import json
import threading

import pytest

from api import codex_runtime as runtime
from api.identity import IdentityStore
from api.postgres import transaction
from tests.test_ai_runtime import controlled, ended, endpoint, ORIGINAL_PROXY
from tests.test_ai_workspace import submit


@pytest.mark.parametrize("end_run", ["stop", "revoke", "shutdown"])
def test_every_inflight_provider_stream_closes(controlled, monkeypatch, end_run):
    settings, client, users, _ = controlled
    first_stream = threading.Event()
    second_stream = threading.Event()
    sockets = []
    proxy = {}

    class DelayedSocket:
        def __init__(self):
            self.closed = threading.Event()
        def shutdown(self, how):
            self.closed.set()

    class Provider:
        def __init__(self, *args, **kwargs):
            self.sock = DelayedSocket()
        def connect(self): pass
        def request(self, *args): pass
        def getresponse(self):
            sock = self.sock
            class Response:
                status = 200
                def readline(self, size):
                    sockets.append(sock)
                    first_stream.set()
                    if len(sockets) == 2:
                        second_stream.set()
                    sock.closed.wait(12)
                    return b""
            return Response()
        def close(self): pass

    def start_proxy(controller, run, config, token, key):
        server = ORIGINAL_PROXY(controller, run, config, token, key)
        proxy.update(port=server.server_port, token=token)
        return server

    monkeypatch.setattr(runtime.http.client, "HTTPSConnection", Provider)
    monkeypatch.setattr(runtime.CodexRuntime, "_proxy", start_proxy)
    monkeypatch.setattr(runtime.CodexRuntime, "_title", lambda *args: None)
    receipt = submit(client, mode="chat", content="LONG PROXY_DELAY")
    path = endpoint(receipt)
    run = client.post(path, json={}).json()
    assert first_stream.wait(7)
    worker = client.app.state.ai_runtime.workers[run['id']]
    client_socket = http.client.HTTPConnection("127.0.0.1", proxy["port"], timeout=5)
    try:
        client_socket.request("POST", "/responses", json.dumps({
            "model": "deepseek-flash", "input": [{"role":"user","type":"message","content":[{"type":"input_text","text":"同轮第二项"}]}]
        }), {"Authorization":"Bearer "+proxy["token"]})
        assert second_stream.wait(7)
        if end_run == "stop":
            assert client.post(f"/api/conversations/{run['conversation_id']}/executions/{run['id']}/stop", json={}).is_success
        elif end_run == "revoke":
            IdentityStore(settings.database_url).update_user(users[0]["id"], ai_enabled=False)
        else:
            client.app.state.ai_runtime.close()
        assert all(sock.closed.wait(5) for sock in sockets)
        worker.join(5)
        assert not worker.is_alive()
        if end_run != "revoke":
            assert ended(client,path)["status"] == "stopped"
        with transaction(settings.database_url) as db:
            assert db.execute("SELECT count(*) FROM ai_request_usage WHERE run_id=%s AND status='pending'", (run["id"],)).fetchone()[0] == 2
    finally:
        for sock in sockets:
            sock.closed.set()
        client_socket.close()
