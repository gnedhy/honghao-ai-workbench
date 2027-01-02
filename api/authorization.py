from __future__ import annotations

import psycopg
from api.postgres import transaction
from contextlib import nullcontext
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

from api.modules import ModuleId


AUTHORIZATION_SCHEMA_VERSION = 5
SCOPE_IDS = ("airesults", "knowledge")
WORKBENCH_SCOPE_IDS = ("airesults", "workmanagement")

# 日志分类只看动作的开头，界面上的分类名称和图标在前端。
AUDIT_CATEGORY = """(CASE WHEN events.action ~ '^(login|password)[.]' THEN 'security'
    WHEN events.action ~ '^(user|department|directory|identity|maintenance[.]user)[.]' THEN 'accounts'
    WHEN events.action ~ '^ai[.]' THEN 'ai'
    WHEN events.action ~ '^(module|workbench)[.]' THEN 'modules'
    WHEN events.action ~ '^airesults[.]' THEN 'airesults'
    WHEN events.action ~ '^workmanagement[.]' THEN 'workmanagement'
    ELSE 'other' END)"""
AUDIT_ATTENTION = "(events.action = 'login.failed' OR events.action ~ '[.](deleted|retained|unbound)$')"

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

    def list_audit_events(self, *, category: str = "all", actor: str | None = None, since: datetime | None = None, until: datetime | None = None,
                          hide_logins: bool = False, attention_only: bool = False, page: int = 1, limit: int = 25) -> dict[str, Any]:
        """按条件取一页日志。总数按筛选后算；需留意的条数不看「只看需留意」，每天的条数不看时间，人员名单按全部记录算。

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
        if hide_logins:
            where.append("events.action <> 'login.succeeded'")
        # 近 30 天每天多少条，按北京时间分；翻看某一天时图还是 30 天
        daily_condition = " AND ".join(where)
        today = datetime.now(ZoneInfo("Asia/Shanghai")).replace(hour=0, minute=0, second=0, microsecond=0)
        values["first_day"] = (today - timedelta(days=29)).astimezone(UTC).isoformat()
        if since:
            where.append('events.created_at COLLATE "C" >= %(since)s')
            values["since"] = since.astimezone(UTC).isoformat()
        if until:
            where.append('events.created_at COLLATE "C" < %(until)s')
            values["until"] = until.astimezone(UTC).isoformat()
        attention_condition = " AND ".join([*where, AUDIT_ATTENTION])
        if attention_only:
            where.append(AUDIT_ATTENTION)
        condition = " AND ".join(where)
        with transaction(self.url) as connection:
            total = connection.execute(f"SELECT count(*) FROM authorization_audit_events AS events WHERE {condition}", values).fetchone()[0]
            attention = connection.execute(f"SELECT count(*) FROM authorization_audit_events AS events WHERE {attention_condition}", values).fetchone()[0]
            counted = {row[0]: row[1:] for row in connection.execute(
                f"""SELECT to_char(events.created_at::timestamptz AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD'), count(*), count(*) FILTER (WHERE {AUDIT_ATTENTION})
                FROM authorization_audit_events AS events WHERE {daily_condition} AND events.created_at COLLATE "C" >= %(first_day)s GROUP BY 1""",
                values,
            ).fetchall()}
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
            "daily": [{"date": day, "total": counted.get(day, (0, 0))[0], "attention": counted.get(day, (0, 0))[1]}
                      for day in ((today - timedelta(days=back)).date().isoformat() for back in range(29, -1, -1))],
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
