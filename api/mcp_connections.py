"""Connection diagnostics for administrators and for employees granted a service."""
import asyncio
import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic, perf_counter

import httpx2
from mcp_types import PaginatedRequestParams
from api.authorization import can_use_mcp_service
from fastapi import APIRouter, HTTPException, Request, Response
from jsonschema import Draft202012Validator, SchemaError
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client


SERVERS = (("honghao-crm", "CRM", "查客户、业绩和跟进"), ("honghao-mes", "MES", "查订单和生产进度"))


class UpstreamHTTPError(Exception):
    def __init__(self, status_code):
        self.status_code = status_code
        super().__init__(f'HTTP {status_code}')


async def _check_post_response(response):
    # Surface this POST's status before the MCP SDK replaces it with a generic JSON-RPC error.
    # Event streams and session teardown are independent of the business read.
    status = response.status_code
    if response.request.method == 'POST' and (status in (401, 403) or 500 <= status <= 599):
        raise UpstreamHTTPError(status)


def configured_servers():
    path = os.environ.get("HONGHAO_MCP_CONFIG")
    try:
        servers = json.loads(Path(path).read_text(encoding="utf-8-sig"))["mcpServers"] if path else {}
        if not isinstance(servers, dict):
            raise ValueError("Invalid MCP server configuration")
        return servers
    except (OSError, ValueError, KeyError, TypeError):
        raise HTTPException(503, "MCP configuration unavailable") from None


@asynccontextmanager
async def service_session(config):
    url = config["url"]
    if config["type"] != "http" or not url.startswith(("http://", "https://")):
        raise ValueError("Unsupported MCP transport")
    headers = {"Authorization": config["headers"]["Authorization"]}
    async with asyncio.timeout(12), httpx2.AsyncClient(
        headers=headers, follow_redirects=False, trust_env=False, timeout=8,
        event_hooks={'response': [_check_post_response]},
    ) as client:
        async with streamable_http_client(url, http_client=client) as (reader, writer):
            async with ClientSession(reader, writer) as session:
                yield session


async def list_tools(session):
    cursor = None
    seen = set()
    while True:
        page = await session.list_tools(params=PaginatedRequestParams(cursor=cursor) if cursor else None)
        for tool in page.tools:
            yield tool
        cursor = page.next_cursor
        if not cursor:
            return
        if cursor in seen:
            raise ValueError("Repeated tool cursor")
        seen.add(cursor)


def pending_steps():
    return [{"label": label, "status": "未执行"} for label in ("建立连接", "服务心跳", "读取工具清单", "只读调用")]


def check_definition(tool) -> dict:
    check = {"name": tool.name, "status": "定义通过"}
    try:
        Draft202012Validator.check_schema(tool.input_schema)
    except SchemaError as error:
        location = ".".join(str(item) for item in error.path) or "根节点"
        check.update(status="定义异常", reason=f"参数定义的 {location} 不符合 JSON Schema，未执行调用。")
    return check


async def check_service(config: dict, probe_name: str) -> dict:
    steps = pending_steps()
    checks = []
    probe = None
    index = 0
    started = perf_counter()

    def passed(detail=""):
        nonlocal index, started
        now = perf_counter()
        steps[index].update(status="通过", ms=round((now - started) * 1000), detail=detail)
        index += 1
        started = now

    state = "unavailable"
    message = "无法完成连接或认证。"
    try:
        async with service_session(config) as session:
            hello = await session.initialize()
            passed(hello.protocol_version)
            message = "服务未通过 MCP 心跳检测。"
            await session.send_ping()
            passed()
            state = "degraded"
            message = "服务已响应，工具清单读取失败。"

            checks.extend([check_definition(tool) async for tool in list_tools(session)])
            names = [tool["name"] for tool in checks]
            passed(f"{len(names)} 个工具")
            invalid = sum("reason" in tool for tool in checks)
            if invalid:
                steps[2].update(status="失败", detail=f"{len(names)} 个工具，{invalid} 项参数定义异常")
            steps[index]["detail"] = probe_name
            message = "服务已响应，只读表目录查询失败。"
            probe = next((tool for tool in checks if tool["name"] == probe_name), None)
            if probe is None:
                message = "服务已响应，缺少表目录检测工具。"
                raise ValueError(message)
            if "reason" in probe:
                message = "只读表目录工具的参数定义异常。"
                raise ValueError(message)
            result = await session.call_tool(probe_name, {})
            if result.is_error:
                probe["reason"] = "工具已响应，但返回执行错误。请检查服务端日志和数据源权限。"
                raise ValueError(message)
            if not (result.content or result.structured_content is not None):
                probe["reason"] = "调用成功返回，但响应中缺少表目录内容。"
                raise ValueError(message)
            probe["status"] = "调用通过"
            passed(probe_name)
            if invalid:
                return {"state": "degraded", "message": "部分工具参数定义异常。", "steps": steps,
                        "version": hello.protocol_version, "tools": names, "tool_checks": checks}
            return {"steps": steps, "state": "connected", "message": "心跳、工具清单和只读表目录查询均正常。",
                    "version": hello.protocol_version, "tools": names, "tool_checks": checks}
    except Exception:
        # Return the failing stage only. Transport exceptions may contain private details.
        if index < len(steps):
            steps[index].update(status="失败", ms=round((perf_counter() - started) * 1000))
        else:
            message = "检测已完成，关闭会话失败。"
        if probe is not None and index == 3 and probe["status"] != "定义异常":
            probe["status"] = "调用异常"
            probe.setdefault("reason", "表目录调用未完成。请检查连接或工具响应时间，然后重新测试。")
        return {"state": state, "message": message, "steps": steps, "tool_checks": checks}


async def connection_status(key: str, name: str, description: str, servers: dict) -> dict:
    status = await check_service(servers[key], name.lower() + "_list_tables") if key in servers else {
        "steps": pending_steps(), "state": "unconfigured", "message": "请在服务端配置连接。"
    }
    return {"name": name, "description": description, **status,
            "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def create_mcp_router(require_system_admin, current_user):
    router = APIRouter()
    ttl = int(os.environ.get("HONGHAO_MCP_STATUS_TTL_SECONDS", "120"))
    if ttl < 0:
        raise ValueError("HONGHAO_MCP_STATUS_TTL_SECONDS must be non-negative")
    cached: dict[str, tuple[float, dict]] = {}
    probes: dict[str, asyncio.Task] = {}

    async def refresh_employee_status(key, name, description, servers):
        try:
            result = await connection_status(key, name, description, servers)
            cached[key] = (monotonic() + ttl, result)
            return result
        finally:
            probes.pop(key, None)

    async def employee_status(key, name, description, refresh=False):
        previous = None if refresh else cached.get(key)
        if previous and monotonic() < previous[0]:
            return previous[1]
        if key not in probes:
            servers = configured_servers()
            probes[key] = asyncio.create_task(refresh_employee_status(key, name, description, servers))
        # A disconnected request must not cancel a probe shared with other employees.
        return await asyncio.shield(probes[key])

    @router.get("/api/admin/mcp-connections")
    async def connections(request: Request, response: Response, service: str | None = None):
        require_system_admin(request)
        response.headers["Cache-Control"] = "no-store"
        targets = [item for item in SERVERS if service is None or item[1] == service]
        if not targets:
            raise HTTPException(404, "Unknown MCP service")
        servers = configured_servers()
        results = await asyncio.gather(*(connection_status(*item, servers) for item in targets))
        recent = getattr(request.app.state, "mcp_checks", {})
        for result in results:
            recent[result["name"].lower()] = {"state":result["state"], "checked_at":result["checked_at"]}
        request.app.state.mcp_checks = recent
        return results

    def authorized(user, name):
        return user["ai_enabled"] and can_use_mcp_service(user["scope_levels"], name.lower())

    @router.get("/api/mcp-connections")
    async def available(request: Request, response: Response, status: bool = False, detail: bool = False,
                        refresh: bool = False, service: str | None = None):
        """status 只给状态和检测时间；detail 给和管理员一样的检测详情；refresh 跳过缓存重测，同时发起的合并成一次。"""
        user = current_user(request)
        response.headers["Cache-Control"] = "no-store"
        if service is not None and service not in [item[1] for item in SERVERS]:
            raise HTTPException(404, "Unknown MCP service")
        targets = [item for item in SERVERS if service in (None, item[1]) and authorized(user, item[1])]
        if service is not None and not targets:
            raise HTTPException(403, "Permission denied")
        if not (status or detail) or not targets:
            return [{"name": name, "description": description} for _, name, description in targets]
        results = await asyncio.gather(*(employee_status(*item, refresh=refresh) for item in targets))
        # A slow probe may span an administrator revoking this grant.
        user = current_user(request, revalidate=True)
        rows = [row for row in results if authorized(user, row["name"])]
        if service is not None and not rows:
            raise HTTPException(403, "Permission denied")
        return rows if detail else [{field: row[field] for field in ("name", "description", "state", "checked_at")} for row in rows]

    return router
