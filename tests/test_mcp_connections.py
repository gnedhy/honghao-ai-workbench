import asyncio
import json
from collections import Counter
from contextlib import asynccontextmanager
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, call

import pytest
import httpx

from mcp_types import PaginatedRequestParams
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import mcp_connections
from api.identity import IdentityStore
from api.modules import default_module_modes
from api.settings import Settings
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client


def test_discovery_is_independent_and_returns_only_public_metadata(tmp_path, monkeypatch):
    path = tmp_path / "servers.json"
    path.write_text(json.dumps({"mcpServers": {
        "honghao-crm": {"url": "private-crm"},
        "honghao-mes": {"url": "private-mes"},
    }}))
    monkeypatch.setenv("HONGHAO_MCP_CONFIG", str(path))

    async def probe(config, probe_name):
        if config["url"] == "private-mes":
            return {"state": "unavailable", "message": "连接异常"}
        return {"state": "connected", "version": "2025-11-25", "tools": [probe_name]}

    monkeypatch.setattr(mcp_connections, "check_service", probe)
    app = FastAPI()
    app.include_router(mcp_connections.create_mcp_router(lambda request: None, lambda request: None))
    with TestClient(app) as client:
        response = client.get("/api/admin/mcp-connections")
        assert response.headers["cache-control"] == "no-store"
        crm, mes = response.json()
        assert crm["state"] == "connected" and crm["tools"] == ["crm_list_tables"] and crm["checked_at"]
        assert mes["state"] == "unavailable" and "tools" not in mes
        assert "private" not in response.text
        only = client.get("/api/admin/mcp-connections", params={"service": "CRM"})
        assert [row["name"] for row in only.json()] == ["CRM"]
        assert client.get("/api/admin/mcp-connections?service=unknown").status_code == 404
        path.write_text("{}")
        assert client.get("/api/admin/mcp-connections").status_code == 503
        monkeypatch.delenv("HONGHAO_MCP_CONFIG")
        assert all(row["state"] == "unconfigured" for row in client.get("/api/admin/mcp-connections").json())


@pytest.mark.parametrize(("failure", "state"), [
    ("initialize", "unavailable"), ("send_ping", "unavailable"),
    ("list_tools", "degraded"), ("missing", "degraded"), ("call_tool", "degraded"),
    ("tool_error", "degraded"), ("", "connected"),
])
def test_health_requires_a_live_session_and_read_only_tool(monkeypatch, failure, state):
    tool = "crm_list_tables"
    session = AsyncMock()
    session.initialize.return_value = SimpleNamespace(protocol_version="2025-11-25")
    session.list_tools.return_value = SimpleNamespace(
        tools=[] if failure == "missing" else [SimpleNamespace(name=tool, input_schema={"type":"object"})], next_cursor=None,
    )
    if not failure:
        session.list_tools.side_effect = [
            SimpleNamespace(tools=[], next_cursor="page-two"),
            session.list_tools.return_value,
        ]
    session.call_tool.return_value = SimpleNamespace(is_error=failure == "tool_error", content=["ok"])
    if failure in {"initialize", "send_ping", "list_tools", "call_tool"}:
        getattr(session, failure).side_effect = TimeoutError("private transport details")

    @asynccontextmanager
    async def transport(*args, **kwargs):
        yield None, None

    @asynccontextmanager
    async def client(*args):
        yield session

    monkeypatch.setattr(mcp_connections, "streamable_http_client", transport)
    monkeypatch.setattr(mcp_connections, "ClientSession", client)
    config = {"type": "http", "url": "http://example.invalid/mcp", "headers": {"Authorization": "private"}}
    status = asyncio.run(mcp_connections.check_service(config, tool))
    assert status["state"] == state and "private" not in str(status)
    labels = [step["status"] for step in status["steps"]]
    assert all(("ms" in step) == (step["status"] != "未执行") for step in status["steps"])
    if state == "connected":
        assert labels == ["通过"] * 4
        assert status["tool_checks"][0]["status"] == "调用通过"
        assert session.list_tools.await_args_list == [
            call(params=None), call(params=PaginatedRequestParams(cursor="page-two")),
        ]
        session.call_tool.assert_awaited_once_with(tool, {})
    else:
        assert labels.count("失败") == 1
        if failure in {"call_tool", "tool_error"}:
            assert status["tool_checks"][0]["reason"]
        assert "tools" not in status


def test_invalid_tool_definition_is_identified_without_returning_private_values():
    tool = SimpleNamespace(name="sample", input_schema={"properties": {"source": {"type": "private-value"}}})
    check = mcp_connections.check_definition(tool)
    assert check["status"] == "定义异常"
    assert "properties.source.type" in check["reason"] and "private-value" not in check["reason"]


def test_employee_directories_respect_each_service_and_recheck_after_the_call(monkeypatch):
    user = {"is_system_admin": False, "scope_levels": {"plugins": 2, "mcp": 2, "crm": 2}, "ai_enabled": True}
    calls = []
    revoke = False

    async def check(config, tool):
        calls.append(tool)
        if revoke:
            user["scope_levels"].pop("plugins", None)
        return {"state": "connected", "message": "正常", "steps": [], "tools": [tool], "tool_checks": [{"name": tool, "status": "调用通过"}]}

    monkeypatch.setattr(mcp_connections, "check_service", check)
    monkeypatch.setattr(mcp_connections, "configured_servers", lambda: {"honghao-crm": {"url": "private-crm"}, "honghao-mes": {"url": "private-mes"}})
    app = FastAPI()
    app.include_router(mcp_connections.create_mcp_router(lambda _: None, lambda _, **kw: user))
    with TestClient(app) as client:
        def read(**params):
            return client.get("/api/mcp-connections", params=params)

        assert read().json() == [{"name": "CRM", "description": "查客户、业绩和跟进"}] and calls == []
        # 会话右栏只要状态；插件页要和管理员一样的详情，两者共用同一次检测。
        status, = read(status=True).json()
        assert set(status) == {"name", "description", "state", "checked_at"}
        response = read(detail=True)
        detail, = response.json()
        assert detail["tools"] == ["crm_list_tables"] and detail["tool_checks"] and detail["message"] == "正常"
        assert detail["checked_at"] == status["checked_at"] and calls == ["crm_list_tables"]
        assert response.headers["Cache-Control"] == "no-store" and "private" not in response.text
        # 手动重测跳过缓存；只能测授权给自己的服务。
        assert [row["name"] for row in read(detail=True, refresh=True, service="CRM").json()] == ["CRM"]
        assert calls == ["crm_list_tables"] * 2
        assert read(detail=True, refresh=True, service="MES").status_code == 403
        assert read(detail=True, service="unknown").status_code == 404
        assert calls == ["crm_list_tables"] * 2
        # 检测期间权限被收回：结果不返回。
        revoke = True
        assert read(detail=True, refresh=True, service="CRM").status_code == 403
        assert read(detail=True).json() == []
        revoke = False
        user["scope_levels"].update(plugins=2, mes=2)
        assert [row["name"] for row in read(detail=True).json()] == ["CRM", "MES"]
        assert calls[-1] == "mes_list_tables"


def test_employee_status_ttl_is_per_service_and_admin_always_probes(tmp_path, monkeypatch):
    now = 100
    calls = Counter()

    class ProbeTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime.fromtimestamp(now, tz)

    async def probe(config, name):
        calls[name] += 1
        return {"state": "unavailable" if name == "crm_list_tables" else "connected", "tools": ["private"]}

    monkeypatch.setenv("HONGHAO_MCP_STATUS_TTL_SECONDS", "10")
    monkeypatch.setattr(mcp_connections, "monotonic", lambda: now)
    monkeypatch.setattr(mcp_connections, "datetime", ProbeTime)
    monkeypatch.setattr(mcp_connections, "check_service", probe)
    monkeypatch.setattr(mcp_connections, "configured_servers", lambda: {"honghao-crm": {}, "honghao-mes": {}})
    modes = dict(default_module_modes(), chat="active", plugins="active", mcp="active")
    settings = Settings.from_data_dir(tmp_path, module_modes=modes)
    with authenticated_client(settings) as client:
        identities = IdentityStore(settings.database_url)
        for username, services in [("crm-reader", {"crm": 2}), ("both-reader", {"crm": 2, "mes": 2})]:
            identities.create_user(username=username, display_name=username, department=None, password=TEST_ADMIN_PASSWORD,
                                   ai_enabled=True, is_system_admin=False, scope_levels={"plugins": 2, "mcp": 2, **services})

        def login(username):
            assert client.post("/api/login", json={"username": username, "password": TEST_ADMIN_PASSWORD}).status_code == 200

        def statuses():
            response = client.get("/api/mcp-connections?status=true")
            assert response.status_code == 200, response.text
            return response.json()

        login("crm-reader")
        first, = statuses()
        assert first["name"] == "CRM" and first["state"] == "unavailable"
        assert set(first) == {"name", "description", "state", "checked_at"}
        assert calls == {"crm_list_tables": 1}
        assert client.get("/api/admin/mcp-connections").status_code == 403
        now = 104
        login("both-reader")
        crm, mes = statuses()
        assert crm == first and mes["name"] == "MES" and mes["checked_at"] != crm["checked_at"]
        assert calls == {"crm_list_tables": 1, "mes_list_tables": 1}
        login("crm-reader")
        assert statuses() == [first]   # MES is in the shared cache but this employee cannot read it.
        now = 110
        login("both-reader")
        refreshed, still_fresh = statuses()
        assert refreshed["checked_at"] != first["checked_at"] and still_fresh == mes
        assert calls == {"crm_list_tables": 2, "mes_list_tables": 1}
        login("test-admin")
        for _ in range(2):
            assert client.get("/api/admin/mcp-connections?service=CRM").json()[0]["tools"] == ["private"]
        assert calls == {"crm_list_tables": 4, "mes_list_tables": 1}


def test_concurrent_employees_share_probe_and_each_rechecks_permissions(monkeypatch):
    async def scenario():
        started, second_request, release = asyncio.Event(), asyncio.Event(), asyncio.Event()
        calls = []
        crm_user = {"ai_enabled": True, "scope_levels": {"plugins": 2, "mcp": 2, "crm": 2}}

        def user(request, *, revalidate=False):
            if request.headers["actor"] == "revoked":
                if revalidate:
                    return {"ai_enabled": False, "scope_levels": {}}
                second_request.set()
            return crm_user

        async def probe(config, name):
            calls.append(name)
            started.set()
            await release.wait()
            return {"state": "connected"}

        monkeypatch.setattr(mcp_connections, "configured_servers", lambda: {"honghao-crm": {}, "honghao-mes": {}})
        monkeypatch.setattr(mcp_connections, "check_service", probe)
        app = FastAPI()
        app.include_router(mcp_connections.create_mcp_router(lambda _: None, user))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            def read(actor):
                return asyncio.create_task(client.get("/api/mcp-connections?detail=true&refresh=true", headers={"actor": actor}))

            disconnected = read("disconnected")
            await asyncio.wait_for(started.wait(), timeout=2)
            allowed, revoked = read("allowed"), read("revoked")
            await asyncio.wait_for(second_request.wait(), timeout=2)
            disconnected.cancel()
            with pytest.raises(asyncio.CancelledError):
                await disconnected
            release.set()
            permitted, denied = await asyncio.gather(allowed, revoked)
            assert [row["name"] for row in permitted.json()] == ["CRM"]
            assert denied.json() == []
            assert calls == ["crm_list_tables"]

    asyncio.run(scenario())
