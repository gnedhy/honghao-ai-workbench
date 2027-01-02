import os
from datetime import datetime
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from api.authorization import AuthorizationStore
from api.database import Database
from api.identity import IdentityStore
from api.main import create_app
from api.postgres import transaction
from api.settings import Settings
from tests.helpers import authenticated_client


def test_field_management_endpoints_are_retired_without_changing_history(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with authenticated_client(settings) as admin:
        store = AuthorizationStore(settings.database_url)
        with transaction(settings.database_url, write=True) as connection:
            connection.execute("INSERT INTO authorization_custom_fields (id, area, name, description) VALUES ('custom.old', '成果', '合同付款条件', '历史配置')")
        store.audit("field.created", actor_user_id=None, target_type="field", target_id="custom.old")
        saved = lambda: transaction(settings.database_url)
        with saved() as connection:
            before = connection.execute("SELECT * FROM authorization_custom_fields").fetchall()
        for method, url in [
            ("GET", "/api/admin/fields"),
            ("POST", "/api/admin/fields"),
            ("PUT", "/api/admin/fields/procurement.material_unit_price"),
        ]:
            assert admin.request(method, url, json={}).status_code == 404
        with saved() as connection:
            assert connection.execute("SELECT * FROM authorization_custom_fields").fetchall() == before
        events = admin.get("/api/admin/audit-events")
        assert events.status_code == 200
        assert {"login.succeeded", "field.created"} <= {event["action"] for event in events.json()["items"]}
        assert "合同付款条件" not in events.text
        login = next(event for event in events.json()["items"] if event["action"] == "login.succeeded")
        assert login["target_name"] == login["actor_name"] and login["actor_name"]
        assert next(event for event in events.json()["items"] if event["action"] == "field.created")["target_name"] is None


def test_non_admin_cannot_read_management_policies_or_audit(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as employee:
        IdentityStore(settings.database_url).create_user(
            username="employee",
            display_name="普通员工",
            department=None,
            password="Employee-Password-2026",
            scope_levels={"airesults": 2},
        )
        employee.post(
            "/api/login",
            json={"username": "employee", "password": "Employee-Password-2026"},
        )
        responses = [
            employee.get("/api/admin/fields"),
            employee.post(
                "/api/admin/fields",
                json={
                    "area": "销售",
                    "name": "客户折扣",
                    "description": "客户协议折扣",
                    "read_min_level": 2,
                    "write_min_level": 3,
                    "read_scope_ids": ["airesults"],
                    "write_scope_ids": ["airesults"],
                },
            ),
            employee.get("/api/admin/audit-events"),
        ]

    assert [response.status_code for response in responses] == [404, 404, 403]


def test_authorization_v1_requires_explicit_upgrade_without_recreating_missing_table(tmp_path: Path) -> None:
    """Old SQLite schemas must be upgraded by the old app before PostgreSQL import."""
    settings = Settings.from_data_dir(tmp_path / "data")
    with transaction(os.environ['HONGHAO_TEST_MIGRATION_URL'], write=True) as connection:
        connection.execute("DROP TABLE authorization_custom_fields")
        connection.execute("UPDATE schema_metadata SET value=1 WHERE key='authorization_schema_version'")
    with TestClient(create_app(settings)) as client:
        assert client.get('/api/readiness').status_code == 503
        assert client.get('/api/admin/audit-events').status_code == 503
    with transaction(settings.database_url) as connection:
        assert connection.execute("SELECT value FROM schema_metadata WHERE key='authorization_schema_version'").fetchone() == (1,)
        assert connection.execute("SELECT to_regclass('authorization_custom_fields')").fetchone() == (None,)


def test_authorization_v3_is_rejected_without_rewriting_legacy_field_levels(tmp_path: Path) -> None:
    """A prior application's basic-to-view conversion is not performed by PostgreSQL startup."""
    settings = Settings.from_data_dir(tmp_path / "data")
    AuthorizationStore(settings.database_url)
    # 采购字段已随工作台退役，但历史策略行仍留在库里，启动不得改写它。
    with transaction(settings.database_url, write=True) as connection:
        connection.execute("INSERT INTO authorization_field_policies (field_id, read_role_ids, write_role_ids, read_min_level, write_min_level, read_scope_ids, write_scope_ids) VALUES ('procurement.material_unit_price', '[]', '[]', 1, 1, '[\"procurement\"]', '[\"procurement\"]')")
        connection.execute("UPDATE schema_metadata SET value=3 WHERE key='authorization_schema_version'")
    with TestClient(create_app(settings)) as client:
        assert client.get('/api/readiness').status_code == 503
        assert client.get('/api/admin/audit-events').status_code == 503
    with transaction(settings.database_url) as connection:
        assert connection.execute("SELECT read_min_level,write_min_level,read_scope_ids,write_scope_ids FROM authorization_field_policies WHERE field_id='procurement.material_unit_price'").fetchone() == (1, 1, '["procurement"]', '["procurement"]')
        assert connection.execute("SELECT value FROM schema_metadata WHERE key='authorization_schema_version'").fetchone() == (3,)


def test_authorization_schema_is_additive_and_not_downgraded(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        health = client.get("/api/health")

    with transaction(settings.database_url, write=True) as connection:
        version = connection.execute(
            "SELECT value FROM schema_metadata WHERE key = 'authorization_schema_version'"
        ).fetchone()
        connection.execute(
            "UPDATE schema_metadata SET value = 6 WHERE key = 'authorization_schema_version'"
        )

    assert health.status_code == 200
    assert Database(settings.database_url).schema_version() == 18
    assert version == (5,)
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/readiness").status_code == 503
        assert client.get("/api/admin/fields").status_code == 503


def test_audit_log_pages_filters_and_resolves_names(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with authenticated_client(settings) as admin:
        store = AuthorizationStore(settings.database_url)
        me = admin.get("/api/me").json()["id"]
        year = datetime.now(ZoneInfo("Asia/Shanghai")).year
        task, submission = str(uuid4()), str(uuid4())
        with transaction(settings.database_url, write=True) as db:
            db.execute("DELETE FROM authorization_audit_events")
            for period in (f"{year}-03", f"{year - 1}-12"):
                db.execute("INSERT INTO airesults_periods(id,opens_at,closes_at,created_at,updated_at) VALUES(%s,'1','2','1','1')", (period,))
            db.execute("INSERT INTO airesults_submissions(id,period_id,owner_name,name,status,created_at,updated_at) VALUES(%s,%s,'林夏','示例成果','draft','1','1')", (submission, f"{year}-03"))
            db.execute("INSERT INTO work_management_tasks(id,title,stage,priority,created_at,updated_at) VALUES(%s,'示例任务','待执行','重要且紧急','1','1')", (task,))

        def log(action: str, kind: str, target: str, actor: str | None = me) -> None:
            store.audit(action, actor_user_id=actor, target_type=kind, target_id=target)

        log("airesults.submission.submitted", "submission", submission)
        log("airesults.period.created", "period", f"{year}-03")
        log("airesults.period.created", "period", f"{year - 1}-12")
        log("airesults.case.recommended", "submission", "gone")
        log("workmanagement.saved", "task", task)
        log("login.failed", "account", "someone", None)
        for _ in range(230):
            log("login.succeeded", "account", me)
        with transaction(settings.database_url, write=True) as db:
            db.execute("UPDATE authorization_audit_events SET created_at='2020-01-01T00:00:00+00:00' WHERE action='login.failed'")

        def read(**params):
            response = admin.get("/api/admin/audit-events", params=params)
            assert response.status_code == 200
            return response.json()

        whole = read(limit=100)
        assert whole["total"] == 236 and whole["attention"] == 1 and [row["id"] for row in whole["actors"]] == [me]
        seen = [row["id"] for page in (1, 2, 3) for row in read(limit=100, page=page)["items"]]
        assert len(seen) == len(set(seen)) == 236 and read(limit=100, page=4)["items"] == []

        quiet = read(hide_logins=True)
        assert quiet["total"] == 6 and quiet["attention"] == 1
        names = [(row["target_name"], row["category"]) for row in quiet["items"]]
        assert names == [("示例任务", "workmanagement"), (None, "airesults"), (f"{year - 1} 年 12 月期次", "airesults"),
                         ("3 月期次", "airesults"), ("示例成果", "airesults"), (None, "security")]
        assert read(category="airesults")["total"] == 4
        assert read(actor=me)["total"] == 235
        assert [row["action"] for row in read(attention_only=True)["items"]] == ["login.failed"]
        assert read(since="2021-01-01T08:00:00+08:00")["total"] == 235
        # 近 30 天每天多少条；选了某一天，图不变，列表和需留意只算那天
        assert len(whole["daily"]) == 30 and whole["daily"][-1]["total"] == 235 and sum(day["attention"] for day in whole["daily"]) == 0
        old = read(since="2020-01-01T00:00:00+08:00", until="2020-01-02T00:00:00+08:00")
        assert (old["total"], old["attention"], old["daily"]) == (1, 1, whole["daily"])
        for wrong in ({"category": "x"}, {"page": 0}, {"limit": 101}, {"since": "yesterday"}):
            assert admin.get("/api/admin/audit-events", params=wrong).status_code == 422
