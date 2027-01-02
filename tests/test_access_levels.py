import os
from pathlib import Path

from fastapi.testclient import TestClient

from api.authorization import AuthorizationStore
from api.identity import IdentityStore
from api.main import create_app
from api.postgres import transaction
from api.settings import Settings
from tests.helpers import authenticated_client


def test_each_scope_keeps_its_own_level_and_limits_visible_workbenches(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    app = create_app(settings)

    with authenticated_client(settings) as admin, TestClient(app) as sales:
        created = admin.post(
            "/api/users",
            json={
                "username": "sales-user",
                "display_name": "销售经办",
                "department": "销售部",
                "password": "Sales-Password-2026",
                "scope_levels": {"airesults": 4, "knowledge": 2},
            },
        )
        login = sales.post(
            "/api/login",
            json={"username": "sales-user", "password": "Sales-Password-2026"},
        )
        workbenches = sales.get("/api/workbenches")

    assert created.status_code == 201
    assert created.json()["is_system_admin"] is False
    assert created.json()["scope_levels"] == {"airesults": 4, "knowledge": 2}
    assert login.status_code == 200
    assert [item["id"] for item in workbenches.json()] == ["airesults"]


def test_unassigned_user_has_no_workbench_viewer_can_enter_and_system_admin_sees_all(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    app = create_app(settings)

    with authenticated_client(settings) as admin, TestClient(app) as member:
        admin.post(
            "/api/users",
            json={
                "username": "member",
                "display_name": "成果查看",
                "password": "Member-Password-2026",
                "scope_levels": {"airesults": 2},
            },
        )
        member.post(
            "/api/login",
            json={"username": "member", "password": "Member-Password-2026"},
        )
        basic = member.get("/api/workbenches")
        all_workbenches = admin.get("/api/workbenches")

    assert basic.status_code == 200
    assert basic.json() == [{"id": "airesults", "mode": "off"}]
    assert [item["id"] for item in all_workbenches.json()] == ["airesults", "workmanagement"]


def test_scope_level_change_invalidates_existing_session(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    app = create_app(settings)

    with authenticated_client(settings) as admin, TestClient(app) as employee:
        user = admin.post(
            "/api/users",
            json={
                "username": "buyer",
                "display_name": "采购查看",
                "password": "Buyer-Password-2026",
                "scope_levels": {"airesults": 2},
            },
        ).json()
        employee.post(
            "/api/login",
            json={"username": "buyer", "password": "Buyer-Password-2026"},
        )
        changed = admin.patch(
            f"/api/users/{user['id']}",
            json={"scope_levels": {"airesults": 3, "knowledge": 2}},
        )
        current = employee.get("/api/me")

    assert changed.status_code == 200
    assert changed.json()["scope_levels"] == {"airesults": 3, "knowledge": 2}
    assert current.status_code == 401


def test_current_system_admin_cannot_remove_own_system_access(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with authenticated_client(settings) as admin:
        current = admin.get("/api/me").json()
        response = admin.patch(
            f"/api/users/{current['id']}",
            json={"is_system_admin": False},
        )

    assert response.status_code == 422


def test_admin_can_change_own_connectors_but_not_managed_levels(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with authenticated_client(settings) as admin:
        path = f"/api/users/{admin.get('/api/me').json()['id']}"
        mine = lambda: admin.get("/api/me").json()["scope_levels"]
        # 页面会把原有的级别一起带上，没改的不算改
        assert admin.patch(path, json={"scope_levels": {**mine(), "crm": 2}}).status_code == 200
        assert mine()["crm"] == 2
        other = 2 if mine().get("knowledge") == 3 else 3
        refused = admin.patch(path, json={"scope_levels": {**mine(), "knowledge": other}})
        assert refused.status_code == 422 and "自己" in refused.json()["detail"]


def test_only_the_owner_hands_out_admin_rights(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "owner")
    with authenticated_client(settings) as owner, TestClient(create_app(settings)) as other:
        store = IdentityStore(settings.database_url)
        password = "Second-Admin-Password-2026"
        # 最早的管理员是主管理员，后来的都不是。
        assert owner.get("/api/me").json()["is_owner"]
        second = owner.post("/api/users", json={"username": "second", "display_name": "管理员乙", "password": password, "is_system_admin": True}).json()
        third = owner.post("/api/users", json={"username": "third", "display_name": "管理员丙", "password": password, "is_system_admin": True}).json()
        staff = owner.post("/api/users", json={"username": "staff", "display_name": "同事", "password": password}).json()
        assert second["is_system_admin"] and not second["is_owner"]
        assert other.post("/api/login", json={"username": "second", "password": password}).status_code == 200
        me = owner.get("/api/me").json()["id"]
        change = lambda client, user_id, **data: client.patch(f"/api/users/{user_id}", json=data).status_code
        # 其他管理员不能给出、收回管理员权限，不能停用主管理员，也不能靠新建绕过去。
        assert change(other, staff["id"], is_system_admin=True) == 403
        assert change(other, third["id"], is_system_admin=False) == 403
        assert change(other, me, is_system_admin=False) == 403
        assert change(other, me, is_active=False) == 403
        assert change(other, me, is_active=True) == 403
        assert other.post("/api/users", json={"username": "fourth", "display_name": "管理员丁", "password": password, "is_system_admin": True}).status_code == 403
        # 谁都不能改自己的。
        assert change(other, second["id"], is_system_admin=False) == 422
        assert change(owner, me, is_system_admin=False) == 422
        # 其他管理员照常管理普通账号。
        assert change(other, staff["id"], is_active=False) == 200
        assert change(other, staff["id"], is_active=True, scope_levels={"airesults": 2}) == 200
        # 其他管理员可以停用管理员，重新启用只由主管理员操作。
        assert change(other, third["id"], is_active=False) == 200
        assert change(other, third["id"], is_active=True) == 403
        assert change(owner, third["id"], is_active=True) == 200
        # 主管理员可以收回和给出。
        assert change(owner, third["id"], is_system_admin=False) == 200
        assert change(owner, staff["id"], is_system_admin=True) == 200
        assert change(owner, second["id"], is_active=False) == 200
        assert [user["username"] for user in store.list_users() if user["is_owner"]] == ["test-admin"]


def test_current_system_admin_cannot_resave_own_access_and_keeps_session(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with authenticated_client(settings) as admin:
        current = admin.get("/api/me").json()
        response = admin.patch(
            f"/api/users/{current['id']}",
            json={"is_system_admin": True, "scope_levels": {}},
        )
        session = admin.get("/api/me")

    assert response.status_code == 422
    assert session.status_code == 200


def test_system_admin_never_persists_specific_scopes(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with authenticated_client(settings) as admin:
        created = admin.post(
            "/api/users",
            json={
                "username": "second-admin",
                "display_name": "第二管理员",
                "department": None,
                "password": "Second-Admin-Password-2026",
                "is_system_admin": True,
                "scope_levels": {"airesults": 4},
            },
        )

    assert created.status_code == 201
    assert created.json()["is_system_admin"] is True
    assert created.json()["scope_levels"] == {}


def test_user_api_rejects_old_global_level_and_removed_scope_levels(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with authenticated_client(settings) as admin:
        old_shape = admin.post(
            "/api/users",
            json={
                "username": "old-shape",
                "display_name": "旧权限格式",
                "password": "Old-Shape-Password-2026",
                "access_level": 3,
                "scope_ids": ["procurement"],
            },
        )
        invalid_level = admin.post(
            "/api/users",
            json={
                "username": "invalid-scope-level",
                "display_name": "错误范围等级",
                "password": "Invalid-Level-Password-2026",
                "scope_levels": {"procurement": 5},
            },
        )
        removed_basic_level = admin.post(
            "/api/users",
            json={
                "username": "removed-basic-level",
                "display_name": "旧基础等级",
                "password": "Removed-Level-Password-2026",
                "scope_levels": {"procurement": 1},
            },
        )

    assert old_shape.status_code == 422
    assert invalid_level.status_code == 422
    assert removed_basic_level.status_code == 422


def test_identity_v1_is_rejected_without_promoting_legacy_roles(tmp_path: Path) -> None:
    """Legacy roles must be upgraded by the old app before importing a current snapshot."""
    settings = Settings.from_data_dir(tmp_path / "data")
    store = IdentityStore(settings.database_url)
    user = store.create_user(username='legacy-buyer', display_name='旧采购账号', department='采购部', password='Legacy-Password-2026')
    with transaction(settings.database_url, write=True) as connection:
        connection.execute("INSERT INTO identity_user_roles (user_id,role_id) VALUES (%s,'procurement')", (user['id'],))
        connection.execute("DELETE FROM identity_user_scopes WHERE user_id=%s", (user['id'],))
        connection.execute("UPDATE identity_users SET access_level=1 WHERE id=%s", (user['id'],))
        connection.execute("UPDATE schema_metadata SET value=1 WHERE key='identity_schema_version'")
    with TestClient(create_app(settings)) as client:
        assert client.get('/api/readiness').status_code == 503
        assert client.get('/api/users').status_code == 503
    unchanged = store.get_user(user['id'])
    assert unchanged is not None and not unchanged['is_system_admin']
    assert unchanged['scope_levels'] == {}
    with transaction(settings.database_url) as connection:
        assert connection.execute("SELECT value FROM schema_metadata WHERE key='identity_schema_version'").fetchone() == (1,)
        assert connection.execute("SELECT role_id FROM identity_user_roles WHERE user_id=%s", (user['id'],)).fetchall() == [('procurement',)]


def test_identity_v2_is_rejected_without_distributing_global_level(tmp_path: Path) -> None:
    """The old app must migrate scope columns; the PostgreSQL runtime cannot alter schemas."""
    settings = Settings.from_data_dir(tmp_path / "data")
    user = IdentityStore(settings.database_url).create_user(username='legacy-manager', display_name='旧范围负责人', department='采购部', password='Legacy-Manager-2026')
    with transaction(os.environ['HONGHAO_TEST_MIGRATION_URL'], write=True) as connection:
        connection.execute("DROP TABLE identity_user_scopes")
        connection.execute("CREATE TABLE identity_user_scopes (user_id TEXT NOT NULL REFERENCES identity_users(id) ON DELETE CASCADE,scope_id TEXT NOT NULL,PRIMARY KEY(user_id,scope_id))")
        connection.cursor().executemany("INSERT INTO identity_user_scopes (user_id,scope_id) VALUES (%s,%s)", [(user['id'],'procurement'),(user['id'],'research')])
        connection.execute("UPDATE identity_users SET access_level=4 WHERE id=%s", (user['id'],))
        connection.execute("UPDATE schema_metadata SET value=2 WHERE key='identity_schema_version'")
    with TestClient(create_app(settings)) as client:
        assert client.get('/api/readiness').status_code == 503
        assert client.get('/api/users').status_code == 503
    with transaction(settings.database_url) as connection:
        assert connection.execute("SELECT scope_id FROM identity_user_scopes WHERE user_id=%s ORDER BY scope_id", (user['id'],)).fetchall() == [('procurement',),('research',)]
        assert connection.execute("SELECT access_level FROM identity_users WHERE id=%s", (user['id'],)).fetchone() == (4,)
        assert connection.execute("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='identity_user_scopes' ORDER BY ordinal_position").fetchall() == [('user_id',),('scope_id',)]
        assert connection.execute("SELECT value FROM schema_metadata WHERE key='identity_schema_version'").fetchone() == (2,)


def test_identity_v3_is_rejected_without_promoting_basic_level(tmp_path: Path) -> None:
    """Upgrade historical SQLite basic levels with the old app before taking the migration snapshot."""
    settings = Settings.from_data_dir(tmp_path / "data")
    store = IdentityStore(settings.database_url)
    user = store.create_user(username='legacy-basic', display_name='旧基础权限', department='采购部', password='Legacy-Basic-Password-2026', scope_levels={'airesults':2})
    with transaction(settings.database_url, write=True) as connection:
        connection.execute("UPDATE identity_user_scopes SET access_level=1 WHERE user_id=%s", (user['id'],))
        connection.execute("UPDATE schema_metadata SET value=3 WHERE key='identity_schema_version'")
    with TestClient(create_app(settings)) as client:
        assert client.get('/api/readiness').status_code == 503
        assert client.get('/api/users').status_code == 503
    assert store.get_user(user['id'])['scope_levels'] == {'airesults':1}
    with transaction(settings.database_url) as connection:
        assert connection.execute("SELECT value FROM schema_metadata WHERE key='identity_schema_version'").fetchone() == (3,)


def test_app_rejects_access_migration_without_creating_automatic_sqlite_backups(tmp_path: Path) -> None:
    """Backup and schema upgrades are explicit deployment work, never application startup writes."""
    settings = Settings.from_data_dir(tmp_path / "data")
    with transaction(settings.database_url, write=True) as connection:
        connection.execute("UPDATE schema_metadata SET value=1 WHERE key='identity_schema_version'")
    with TestClient(create_app(settings)) as client:
        assert client.get('/api/readiness').status_code == 503
        assert client.get('/api/users').status_code == 503
    with transaction(settings.database_url) as connection:
        assert connection.execute("SELECT value FROM schema_metadata WHERE key='identity_schema_version'").fetchone() == (1,)
    assert list(settings.data_dir.rglob('*.db')) == []


def test_workbench_switches_pause_only_the_target_and_restore_its_level(tmp_path):
    from api.business_sources import access
    from api.database import WorkspaceAccessError
    import pytest
    from api.modules import default_module_modes
    from api.workbenches import default_workbench_modes
    settings = Settings.from_data_dir(tmp_path / "data", module_modes=dict(default_module_modes(), workbench="active"),
                                      workbench_modes=dict(default_workbench_modes(), airesults="active"))
    with authenticated_client(settings) as admin, TestClient(create_app(settings)) as employee:
        actor = admin.get("/api/me").json()
        base = admin.get("/api/admin/module-settings").json()
        entry = admin.post("/api/users", json={"username":"buyer", "display_name":"Buyer", "password":"Member-Password-2026", "ai_enabled":True,
                                               "scope_levels":{"airesults":3}}).json()
        def login():
            assert employee.post("/api/login", json={"username":"buyer","password":"Member-Password-2026"}).status_code == 200
        login()
        for client, target in ((admin, actor), (employee, entry)):
            path = "/api/users/" + target["id"]
            bench = "/api/workbenches/airesults/overview"
            assert client.get(bench).status_code == 200
            assert admin.patch(path, json={"disabled_workbenches":["airesults"]}).status_code == 200
            if client is employee:
                login()
            assert client.get(bench).status_code == 403
            assert "airesults" not in [r["id"] for r in client.get("/api/workbenches").json()]
            with transaction(settings.database_url) as db:
                with pytest.raises(WorkspaceAccessError):
                    access(db,target["id"],"airesults")
            other = employee if client is admin else admin
            assert other.get(bench).status_code == 200
            assert admin.patch(path,json={"disabled_workbenches":[]}).status_code == 200
            if client is employee:
                login()
            assert client.get(bench).status_code == 200
            assert client.get("/api/me").json()["scope_levels"] == target["scope_levels"]
        assert admin.patch("/api/users/" + actor["id"], json={"disabled_workbenches":["airesults"]}).status_code == 200
        assert admin.get("/api/workbenches").json() == [{"id": "workmanagement", "mode": "off"}]
        assert admin.patch("/api/users/" + actor["id"], json={"disabled_workbenches":[]}).status_code == 200
        assert admin.get("/api/admin/module-settings").json() == base
