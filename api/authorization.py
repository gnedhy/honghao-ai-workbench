from __future__ import annotations

import json
import psycopg
from api.postgres import transaction
from contextlib import nullcontext
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

from api.modules import ModuleId


AUTHORIZATION_SCHEMA_VERSION = 5
SCOPE_IDS = ("airesults", "knowledge")
WORKBENCH_SCOPE_IDS = ("airesults", "workmanagement")

# 日志分类只看动作的开头，界面上的分类名称和图标在前端。
AUDIT_CATEGORY = """(CASE WHEN events.action ~ '^(login|password)[.]' THEN 'security'
    WHEN events.action ~ '^(user|department)[.]' THEN 'accounts'
    WHEN events.action ~ '^field[.]' THEN 'permissions'
    WHEN events.action ~ '^(module|workbench)[.]' THEN 'modules'
    WHEN events.action ~ '^airesults[.]' THEN 'airesults'
    WHEN events.action ~ '^workmanagement[.]' THEN 'workmanagement'
    ELSE 'other' END)"""
AUDIT_ATTENTION = "(events.action = 'login.failed' OR events.action ~ '[.](deleted|retained|unbound)$')"

FIELD_CATALOG: tuple[tuple[str, str, str, str], ...] = ()

def can_use_mcp_service(scope_levels: dict[str, int], service: str) -> bool:
    return all(scope_levels.get(scope, 0) >= 2 for scope in ("plugins", "mcp", service))


def _period_name(period_id: str) -> str:
    year, month = period_id.split("-")
    return ("" if int(year) == datetime.now(ZoneInfo("Asia/Shanghai")).year else f"{year} 年 ") + f"{int(month)} 月期次"


class AuthorizationStore:
    def __init__(self, url: str) -> None:
        self.url = url


    def has_module_access(
        self,
        is_system_admin: bool,
        scope_levels: dict[str, int],
        module_id: ModuleId,
        method: str,
        *, ai_enabled: bool = False,
    ) -> bool:
        if module_id == "chat":
            return ai_enabled
        if module_id == "skills" and scope_levels.get("plugins", 0) < 2:
            return False
        if module_id in ("tasks", "library", "plugins", "skills"):
            return ai_enabled and scope_levels.get(module_id, 0) >= 2
        if module_id == "mcp":
            return ai_enabled and any(can_use_mcp_service(scope_levels, service) for service in ("crm", "mes"))
        if is_system_admin:
            return True
        if module_id == "knowledge":
            return scope_levels.get("knowledge", 0) >= (2 if method == "GET" else 3)
        if module_id == "workbench":
            minimum_level = 2 if method == "GET" else 3
            return any(scope_levels.get(scope_id, 0) >= minimum_level for scope_id in WORKBENCH_SCOPE_IDS)
        return False

    @staticmethod
    def can_access_workbench(is_system_admin: bool, scope_levels: dict[str, int], workbench_id: str, disabled_workbenches=()) -> bool:
        return workbench_id not in disabled_workbenches and (is_system_admin or scope_levels.get(workbench_id, 0) >= 2)

    def list_field_policies(self) -> list[dict[str, Any]]:
        with transaction(self.url) as connection:
            rows = {
                str(row[0]): (int(row[1]), int(row[2]), json.loads(str(row[3])), json.loads(str(row[4])))
                for row in connection.execute(
                    "SELECT field_id, read_min_level, write_min_level, read_scope_ids, write_scope_ids FROM authorization_field_policies"
                )
            }
        return [
            {
                "id": field_id,
                "area": area,
                "name": name,
                "description": description,
                "read_min_level": min(rows.get(field_id, (4, 4, [], []))[0], 4),
                "write_min_level": min(rows.get(field_id, (4, 4, [], []))[1], 4),
                "read_scope_ids": rows.get(field_id, (4, 4, [], []))[2],
                "write_scope_ids": rows.get(field_id, (4, 4, [], []))[3],
            }
            for field_id, area, name, description in self._field_catalog()
        ]

    def create_field(
        self,
        area: str,
        name: str,
        description: str,
        read_min_level: int,
        write_min_level: int,
        read_scope_ids: list[str],
        write_scope_ids: list[str],
    ) -> dict[str, Any]:
        field_id = f"custom.{uuid4()}"
        read_scopes = _validate_policy(read_min_level, read_scope_ids)
        write_scopes = _validate_policy(write_min_level, write_scope_ids, write=True)
        with transaction(self.url, write=True) as connection:
            try:
                connection.execute(
                    "INSERT INTO authorization_custom_fields (id, area, name, description) VALUES (%s, %s, %s, %s)",
                    (field_id, area, name, description),
                )
                connection.execute(
                    "INSERT INTO authorization_field_policies (field_id, read_role_ids, write_role_ids, read_min_level, write_min_level, read_scope_ids, write_scope_ids) VALUES (%s, '[]', '[]', %s, %s, %s, %s)",
                    (field_id, read_min_level, write_min_level, json.dumps(read_scopes), json.dumps(write_scopes)),
                )
            except psycopg.IntegrityError as error:
                raise ValueError("Field already exists") from error
        return next(field for field in self.list_field_policies() if field["id"] == field_id)

    def set_field_policy(
        self,
        field_id: str,
        read_min_level: int,
        write_min_level: int,
        read_scope_ids: list[str],
        write_scope_ids: list[str],
    ) -> dict[str, Any]:
        if field_id not in {field[0] for field in self._field_catalog()}:
            raise ValueError("Unknown field")
        read_scopes = _validate_policy(read_min_level, read_scope_ids)
        write_scopes = _validate_policy(write_min_level, write_scope_ids, write=True)
        with transaction(self.url, write=True) as connection:
            connection.execute(
                "INSERT INTO authorization_field_policies (field_id, read_role_ids, write_role_ids, read_min_level, write_min_level, read_scope_ids, write_scope_ids) VALUES (%s, '[]', '[]', %s, %s, %s, %s) ON CONFLICT(field_id) DO UPDATE SET read_min_level = excluded.read_min_level, write_min_level = excluded.write_min_level, read_scope_ids = excluded.read_scope_ids, write_scope_ids = excluded.write_scope_ids",
                (field_id, read_min_level, write_min_level, json.dumps(read_scopes), json.dumps(write_scopes)),
            )
        return next(field for field in self.list_field_policies() if field["id"] == field_id)

    def filter_readable_fields(
        self,
        payload: dict[str, Any],
        field_ids_by_key: dict[str, str],
        is_system_admin: bool,
        scope_levels: dict[str, int],
    ) -> dict[str, Any]:
        return {
            key: value
            for key, value in payload.items()
            if key not in field_ids_by_key or self._field_allowed(field_ids_by_key[key], is_system_admin, scope_levels, "read")
        }

    def can_write_field(self, field_id: str, is_system_admin: bool, scope_levels: dict[str, int]) -> bool:
        return self._field_allowed(field_id, is_system_admin, scope_levels, "write")

    def audit(
        self,
        action: str,
        *,
        actor_user_id: str | None,
        target_type: str,
        target_id: str,
        connection: psycopg.Connection | None = None,
    ) -> None:
        with (nullcontext(connection) if connection is not None else transaction(self.url, write=True)) as connection:
            connection.execute(
                "INSERT INTO authorization_audit_events (id, actor_user_id, action, target_type, target_id, created_at) VALUES (%s, %s, %s, %s, %s, %s)",
                (str(uuid4()), actor_user_id, action, target_type, target_id, datetime.now(UTC).isoformat()),
            )

    def list_audit_events(self, *, category: str = "all", actor: str | None = None, since: datetime | None = None,
                          hide_logins: bool = False, attention_only: bool = False, page: int = 1, limit: int = 25) -> dict[str, Any]:
        """按条件取一页日志。总数按筛选后算；需留意条数和人员名单按全部记录算。

        日志里只有编号，成果、期次、任务和项目的名称读取时现查，对象已删除就为空。
        """
        where = ["TRUE"]
        values: dict[str, Any] = {"limit": limit, "offset": (page - 1) * limit}
        if category != "all":
            where.append(f"{AUDIT_CATEGORY} = %(category)s")
            values["category"] = category
        if actor:
            where.append("events.actor_user_id = %(actor)s")
            values["actor"] = actor
        if since:
            where.append('events.created_at COLLATE "C" >= %(since)s')
            values["since"] = since.astimezone(UTC).isoformat()
        if hide_logins:
            where.append("events.action <> 'login.succeeded'")
        if attention_only:
            where.append(AUDIT_ATTENTION)
        condition = " AND ".join(where)
        with transaction(self.url) as connection:
            total = connection.execute(f"SELECT count(*) FROM authorization_audit_events AS events WHERE {condition}", values).fetchone()[0]
            attention = connection.execute(f"SELECT count(*) FROM authorization_audit_events AS events WHERE {AUDIT_ATTENTION}").fetchone()[0]
            actors = connection.execute(
                "SELECT id, display_name FROM identity_users WHERE id IN (SELECT actor_user_id FROM authorization_audit_events) ORDER BY display_name, id"
            ).fetchall()
            rows = connection.execute(
                f"""SELECT events.id, events.action, events.target_type, events.target_id, events.created_at, users.display_name,
                    COALESCE(targets.display_name, NULLIF(submissions.name, ''), tasks.title, projects.name), periods.id,
                    {AUDIT_CATEGORY}, {AUDIT_ATTENTION}
                FROM (SELECT * FROM authorization_audit_events AS events WHERE {condition}
                      ORDER BY events.created_at DESC, events._order DESC LIMIT %(limit)s OFFSET %(offset)s) AS events
                LEFT JOIN identity_users AS users ON users.id = events.actor_user_id
                LEFT JOIN identity_users AS targets ON events.target_type IN ('user', 'account') AND targets.id = events.target_id
                LEFT JOIN airesults_submissions AS submissions ON events.target_type = 'submission' AND submissions.id = events.target_id
                LEFT JOIN airesults_periods AS periods ON events.target_type = 'period' AND periods.id = events.target_id
                LEFT JOIN work_management_tasks AS tasks ON events.target_type = 'task' AND tasks.id = events.target_id
                LEFT JOIN work_management_projects AS projects ON events.target_type = 'project' AND projects.id = events.target_id
                ORDER BY events.created_at DESC, events._order DESC""",
                values,
            ).fetchall()
        return {
            "total": total,
            "attention": attention,
            "actors": [{"id": row[0], "name": row[1]} for row in actors],
            "items": [
                {
                    "id": row[0],
                    "action": row[1],
                    "target_type": row[2],
                    "target_id": row[3],
                    "created_at": row[4],
                    "actor_name": row[5],
                    "target_name": _period_name(row[7]) if row[7] else row[6],
                    "category": row[8],
                    "attention": row[9],
                }
                for row in rows
            ],
        }

    def _field_allowed(self, field_id: str, is_system_admin: bool, scope_levels: dict[str, int], operation: str) -> bool:
        if field_id not in {field[0] for field in FIELD_CATALOG}:
            return False
        if is_system_admin:
            return True
        return scope_levels.get(field_id.split(".", 1)[0], 0) >= (2 if operation == "read" else 3)

    def _field_catalog(self) -> list[tuple[str, str, str, str]]:
        with transaction(self.url) as connection:
            custom_fields = connection.execute(
                "SELECT id, area, name, description FROM authorization_custom_fields ORDER BY _order"
            ).fetchall()
        return [*FIELD_CATALOG, *(tuple(str(value) for value in row) for row in custom_fields)]

def _validate_policy(min_level: int, scope_ids: list[str], *, write: bool = False) -> list[str]:
    if min_level not in ((3, 4) if write else (2, 3, 4)):
        raise ValueError("Field write permission must be edit or manage" if write else "Field read permission must be view, edit, or manage")
    normalized = list(dict.fromkeys(scope_ids))
    if any(scope_id not in SCOPE_IDS for scope_id in normalized):
        raise ValueError("Unknown access scope")
    return [scope_id for scope_id in SCOPE_IDS if scope_id in normalized]


def _legacy_policy(role_ids: list[str]) -> tuple[int, list[str]]:
    scopes = [scope_id for scope_id in WORKBENCH_SCOPE_IDS if scope_id in role_ids]
    if "knowledge-admin" in role_ids:
        scopes.append("knowledge")
    if "employee" in role_ids:
        scopes = list(SCOPE_IDS)
    return (2 if scopes else 4, scopes)
