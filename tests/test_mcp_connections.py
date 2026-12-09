import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, call

import pytest

from mcp_types import PaginatedRequestParams
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import mcp_connections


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

    class DirectorySession:
        async def initialize(self): pass

        async def call_tool(self, name, arguments):
            assert arguments == {}
            calls.append(name)
            if revoke:
                user["scope_levels"].pop("plugins", None)
            return SimpleNamespace(is_error=False, content=[SimpleNamespace(type="text", text="table A")])

    @asynccontextmanager
    async def session(config):
        yield DirectorySession()

    monkeypatch.setattr(mcp_connections, "service_session", session)
    monkeypatch.setattr(mcp_connections, "configured_servers", lambda: {"honghao-crm": {"test": True}, "honghao-mes": {"test": True}})
    app = FastAPI()
    app.include_router(mcp_connections.create_mcp_router(lambda _: None, lambda _, **kw: user))
    with TestClient(app) as client:
        assert [r["name"] for r in client.get("/api/mcp-connections").json()] == ["CRM"]
        async def check(config, tool):
            assert tool == "crm_list_tables"
            return {"state": "connected", "tools": ["private diagnostic detail"]}

        monkeypatch.setattr(mcp_connections, "check_service", check)
        status = client.get("/api/mcp-connections", params={"status": True}).json()
        assert len(status) == 1 and status[0]["name"] == "CRM"
        assert status[0]["state"] == "connected" and status[0]["checked_at"]
        assert set(status[0]) == {"name", "description", "state", "checked_at"}
        assert client.get("/api/mcp-connections/MES/tables").status_code == 403
        result = client.get("/api/mcp-connections/CRM/tables")
        assert result.json() == {"name": "CRM", "content": "table A"}
        assert result.headers["Cache-Control"] == "no-store"
        revoke = True
        assert client.get("/api/mcp-connections/CRM/tables").status_code == 403
        assert calls == ["crm_list_tables", "crm_list_tables"]
        assert client.get("/api/mcp-connections").json() == []
        revoke = False
        user["scope_levels"].update(plugins=2, mes=2)
        assert client.get("/api/mcp-connections/mes/tables").status_code == 200
        assert calls[-1] == "mes_list_tables"
