import json
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from api.modules import create_activation_confirmation, create_activation_review_record, create_mode_change_record, default_module_modes, load_persisted_module_modes, save_persisted_module_modes
from api.settings import Settings
from tests.helpers import authenticated_client


def test_module_registry_defaults_to_workbench_only(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with authenticated_client(settings) as client:
        response = client.get("/api/modules")

    assert response.status_code == 200
    assert response.json() == [
        {"id": "chat", "mode": "off"},
        {"id": "knowledge", "mode": "off"},
        {"id": "workbench", "mode": "active"},
        {"id": "tasks", "mode": "off"},
        *[{"id": key, "mode": "off"} for key in ("library", "plugins", "skills", "mcp")],
    ]


def test_admin_can_read_environment_and_pending_module_settings(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data", environment="test")

    with authenticated_client(settings) as client:
        response = client.get("/api/admin/module-settings")

    assert response.status_code == 200
    assert response.json() == {
        "environment": "test",
        "modules": [
            {"id": "chat", "current_mode": "off", "pending_mode": "off", "can_reactivate": False, "can_change": True},
            {"id": "knowledge", "current_mode": "off", "pending_mode": "off", "can_reactivate": False, "can_change": True},
            {"id": "workbench", "current_mode": "active", "pending_mode": "active", "can_reactivate": False, "can_change": True},
            {"id": "tasks", "current_mode": "off", "pending_mode": "off", "can_reactivate": False, "can_change": True},
            *[{"id": key, "current_mode": "off", "pending_mode": "off", "can_reactivate": False, "can_change": True} for key in ("library", "plugins", "skills", "mcp")],
        ],
        "workbenches": [
            {"id": "airesults", "current_mode": "off", "pending_mode": "off", "can_reactivate": False, "can_change": True},
            {"id": "workmanagement", "current_mode": "off", "pending_mode": "off", "can_reactivate": False, "can_change": True},
        ],
    }


def test_module_mode_change_is_pending_until_restart(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    settings = Settings.from_data_dir(data_dir, environment="test")
    with authenticated_client(settings) as client:
        changed = client.put("/api/admin/module-settings/workbench", json={"mode": "off"})
        running = client.get("/api/modules")
        assert changed.status_code == 200
        assert changed.json() == {
            "id": "workbench", "current_mode": "active", "pending_mode": "off",
            "can_reactivate": False, "can_change": True,
        }
        assert next(item for item in running.json() if item["id"] == "workbench")["mode"] == "active"
        assert client.put("/api/admin/module-settings/workbench", json={"mode": "active"}).status_code == 200

        assert client.put("/api/admin/module-settings/workbench", json={"mode": "off"}).status_code == 200

    with authenticated_client(Settings.from_data_dir(data_dir, environment="test")) as client:
        restarted = client.get("/api/modules")
        applied = client.get("/api/admin/module-settings")
        assert next(item for item in restarted.json() if item["id"] == "workbench")["mode"] == "off"
        assert next(item for item in applied.json()["modules"] if item["id"] == "workbench") == {
            "id": "workbench", "current_mode": "off", "pending_mode": "off",
            "can_reactivate": False, "can_change": True,
        }
        assert client.put("/api/admin/module-settings/workbench", json={"mode": "active"}).status_code == 200


def test_active_module_review_renewal_requires_and_records_all_four_reviews(tmp_path: Path) -> None:
    data_dir = tmp_path / "production"
    # Already deployed module whose review revision is now stale; locked modules cannot be enabled.
    previous = create_activation_review_record(
        ["business", "security", "code", "rollback"],
        reviewed_by="00000000-0000-4000-8000-000000000001", issue_url="", pull_request_url="",
    )
    previous["activation_revision"] = 0
    save_persisted_module_modes(
        data_dir, "production", {**default_module_modes("production"), "knowledge": "active"},
        approved_module="knowledge", approved_review_record=previous,
    )
    settings = Settings.from_data_dir(data_dir, environment="production")

    with authenticated_client(settings) as client:
        blocked = client.put(
            "/api/admin/module-settings/knowledge",
            json={
                "mode": "active",
                "reviews": ["business", "security", "code"],
                "issue_url": "https://github.com/gnedhy/honghao-ai-workbench/issues/43",
                "pull_request_url": "https://github.com/gnedhy/honghao-ai-workbench/pull/56",
            },
        )
        allowed = client.put(
            "/api/admin/module-settings/knowledge",
            json={
                "mode": "active",
                "reviews": ["business", "security", "code", "rollback"],
                "issue_url": "https://github.com/gnedhy/honghao-ai-workbench/issues/43",
                "pull_request_url": "https://github.com/gnedhy/honghao-ai-workbench/pull/56",
            },
        )

    assert blocked.status_code == 422
    assert blocked.json() == {
        "detail": "Production activation requires business, security, code, and rollback reviews"
    }
    assert allowed.status_code == 200
    assert allowed.json()["pending_mode"] == "active"
    config = json.loads((data_dir / "runtime-config.json").read_text(encoding="utf-8"))
    record = config["activation_reviews"]["knowledge"]
    assert record["checks"] == [
        "business",
        "code",
        "rollback",
        "security",
    ]
    assert record["issue_url"].endswith("/issues/43")
    assert record["pull_request_url"].endswith("/pull/56")
    assert record["reviewed_by"]
    assert record["reviewed_at"]

    restarted_settings = Settings.from_data_dir(data_dir, environment="production")
    with authenticated_client(restarted_settings) as restarted_client:
        restarted = restarted_client.get("/api/modules")

    assert next(item for item in restarted.json() if item["id"] == "knowledge")["mode"] == "active"

    with authenticated_client(restarted_settings) as restarted_client:
        downgraded = restarted_client.put(
            "/api/admin/module-settings/knowledge",
            json={"mode": "prototype", "reviews": []},
        )
        audit = restarted_client.get("/api/admin/audit-events")

    assert downgraded.status_code == 200
    config = json.loads((data_dir / "runtime-config.json").read_text(encoding="utf-8"))
    assert config["activation_reviews"]["knowledge"] == record
    assert [entry["mode"] for entry in config["activation_history"]] == ["active", "prototype"]
    assert audit.json()["items"][0]["action"] == "module.mode.prototype"


def test_fresh_production_starts_with_every_module_off(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "production", environment="production")

    with authenticated_client(settings) as client:
        response = client.get("/api/modules")

    assert response.status_code == 200
    assert all(item["mode"] == "off" for item in response.json())


def test_fresh_production_from_environment_starts_with_every_module_off(
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.setenv("HONGHAO_DATA_DIR", str(tmp_path / "production"))
    monkeypatch.setenv("HONGHAO_ENVIRONMENT", "production")

    settings = Settings.from_environment()

    assert all(mode == "off" for mode in settings.module_modes.values())


def test_production_rejects_active_module_without_recorded_reviews(tmp_path: Path) -> None:
    data_dir = tmp_path / "production"
    data_dir.mkdir()
    (data_dir / "runtime-config.json").write_text(
        json.dumps({
            "version": 1,
            "environment": "production",
            "module_modes": {**default_module_modes("production"), "knowledge": "active"},
        }),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="require recorded reviews"):
        Settings.from_data_dir(data_dir, environment="production")


def test_production_rejects_malformed_activation_reviews_as_configuration_error(
    tmp_path: Path,
) -> None:
    data_dir = tmp_path / "production"
    data_dir.mkdir()
    (data_dir / "runtime-config.json").write_text(
        json.dumps({
            "version": 1,
            "environment": "production",
            "module_modes": {**default_module_modes("production"), "knowledge": "active"},
            "reviewed_active_modules": ["knowledge"],
            "activation_reviews": {
                "knowledge": {
                    "checks": ["business", "code", "rollback", "security"],
                    "reviewed_by": "not-a-user-id",
                    "reviewed_at": "not-a-date",
                    "issue_url": "x",
                    "pull_request_url": "y",
                }
            },
        }),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="activation_reviews"):
        Settings.from_data_dir(data_dir, environment="production")


def test_production_rejects_unreviewed_active_module_history(tmp_path: Path) -> None:
    data_dir = tmp_path / "production"
    data_dir.mkdir()
    (data_dir / "runtime-config.json").write_text(
        json.dumps({
            "version": 1,
            "environment": "production",
            "module_modes": default_module_modes("production"),
            "activation_reviews": {},
            "activation_history": [{
                "target_id": "knowledge",
                "mode": "active",
                "changed_by": "00000000-0000-4000-8000-000000000001",
                "changed_at": "2026-08-30T10:00:00+00:00",
                "activation_review": None,
            }],
        }),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="activation_history"):
        Settings.from_data_dir(data_dir, environment="production")


def test_non_admin_cannot_read_or_change_module_settings(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    app = create_app(settings)

    with authenticated_client(settings) as admin, TestClient(app) as employee:
        created = admin.post(
            "/api/users",
            json={
                "username": "employee",
                "display_name": "普通员工",
                "department": None,
                "password": "Employee-Password-2026",
            },
        )
        assert created.status_code == 201
        login = employee.post(
            "/api/login",
            json={"username": "employee", "password": "Employee-Password-2026"},
        )
        assert login.status_code == 200

        read = employee.get("/api/admin/module-settings")
        write = employee.put(
            "/api/admin/module-settings/knowledge",
            json={"mode": "active", "reviews": []},
        )

    assert read.status_code == 403
    assert write.status_code == 403
    assert not (settings.data_dir / "runtime-config.json").exists()


def test_runtime_configuration_cannot_be_reused_by_another_environment(tmp_path: Path) -> None:
    data_dir = tmp_path / "shared-by-mistake"
    settings = Settings.from_data_dir(data_dir, environment="test")

    with authenticated_client(settings) as client:
        response = client.put(
            "/api/admin/module-settings/workbench",
            json={"mode": "prototype", "reviews": []},
        )

    assert response.status_code == 200
    with pytest.raises(ValueError, match="different environment"):
        Settings.from_data_dir(data_dir, environment="production")


def test_started_data_directory_is_bound_to_its_environment(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    settings = Settings.from_data_dir(data_dir, environment="test")

    with TestClient(create_app(settings)) as client:
        assert client.get("/api/health").status_code == 200

    assert (data_dir / "environment").read_text(encoding="utf-8") == "test"
    with pytest.raises(ValueError, match="different environment"):
        Settings.from_data_dir(data_dir, environment="production")


def test_unregistered_module_cannot_be_enabled(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with authenticated_client(settings) as client:
        response = client.put(
            "/api/admin/module-settings/not-installed",
            json={"mode": "active", "reviews": []},
        )

    assert response.status_code == 404
    assert response.json() == {"detail": "Module not found"}


def test_module_mode_change_audit_distinguishes_target_mode(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with authenticated_client(settings) as client:
        changed = client.put(
            "/api/admin/module-settings/workbench",
            json={"mode": "prototype", "reviews": []},
        )
        events = client.get("/api/admin/audit-events")

    assert changed.status_code == 200
    event = next(item for item in events.json()["items"] if item["action"] == "module.mode.prototype")
    assert event["target_type"] == "module"
    assert event["target_id"] == "workbench"


def test_module_registry_reads_environment_modes(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("HONGHAO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("HONGHAO_MODULE_KNOWLEDGE_MODE", "prototype")
    monkeypatch.setenv("HONGHAO_MODULE_WORKBENCH_MODE", "off")
    settings = Settings.from_environment()

    with authenticated_client(settings) as client:
        response = client.get("/api/modules")

    assert response.status_code == 200
    assert response.json() == [
        {"id": "chat", "mode": "off"},
        {"id": "knowledge", "mode": "prototype"},
        {"id": "workbench", "mode": "off"},
        {"id": "tasks", "mode": "off"},
        *[{"id": key, "mode": "off"} for key in ("library", "plugins", "skills", "mcp")],
    ]


def test_invalid_module_mode_stops_startup(monkeypatch) -> None:
    monkeypatch.setenv("HONGHAO_MODULE_CHAT_MODE", "enabled")

    with pytest.raises(
        ValueError,
        match="HONGHAO_MODULE_CHAT_MODE must be off, prototype, or active",
    ):
        Settings.from_environment()


def test_production_cannot_bypass_review_gate_with_module_environment_variables(
    tmp_path: Path,
    monkeypatch,
) -> None:
    monkeypatch.setenv("HONGHAO_DATA_DIR", str(tmp_path / "production"))
    monkeypatch.setenv("HONGHAO_ENVIRONMENT", "production")
    monkeypatch.setenv("HONGHAO_MODULE_KNOWLEDGE_MODE", "active")

    with pytest.raises(
        ValueError,
        match="Production module modes must be changed through admin settings",
    ):
        Settings.from_environment()


@pytest.mark.parametrize(
    ("module_id", "path"),
    [
        ("chat", "/api/projects"),
        ("knowledge", "/api/knowledge"),
        ("chat", "/api/skills"),
        ("chat", "/api/admin/mcp-connections"),
        ("chat", "/api/feedback/answers"),
        ("chat", "/api/feedback/answers/sample/evidence"),
        ("chat", "/api/ai-files/limits"),
        ("chat", "/api/personalization"),
        ("workbench", "/api/workbenches"),
        ("tasks", "/api/tasks"),
    ],
)
def test_off_module_business_routes_are_not_available(
    tmp_path: Path,
    module_id: str,
    path: str,
) -> None:
    module_modes = default_module_modes()
    module_modes[module_id] = "off"
    settings = Settings.from_data_dir(tmp_path / module_id, module_modes=module_modes)

    with authenticated_client(settings) as client:
        response = client.get(path)

    assert response.status_code == 404
    assert response.json() == {"detail": "Module not available"}


@pytest.mark.parametrize("module_id", ["chat", "knowledge", "workbench", "tasks"])
@pytest.mark.parametrize("mode", ["off", "prototype", "active"])
def test_module_registry_reports_every_module_mode(
    tmp_path: Path,
    module_id: str,
    mode: str,
) -> None:
    module_modes = default_module_modes()
    module_modes[module_id] = mode
    settings = Settings.from_data_dir(tmp_path / f"{module_id}-{mode}", module_modes=module_modes)

    with authenticated_client(settings) as client:
        response = client.get("/api/modules")

    assert response.status_code == 200
    assert next(item for item in response.json() if item["id"] == module_id)["mode"] == mode


def test_work_submission_is_blocked_when_tasks_are_off(tmp_path: Path) -> None:
    module_modes = default_module_modes()
    module_modes["chat"] = "active"
    settings = Settings.from_data_dir(tmp_path / "tasks-off", module_modes=module_modes)

    with authenticated_client(settings) as client:
        conversation = client.post("/api/conversations", json={"title": "只聊天"}).json()
        response = client.post(
            f"/api/conversations/{conversation['id']}/submissions",
            json={
                "mode": "work",
                "content": "不应创建任务",
                "submission_key": "cbb9fd0e-d44a-4e1b-b56d-63021f88e907",
            },
        )
        messages = client.get(f"/api/conversations/{conversation['id']}/messages")

    assert response.status_code == 404
    assert response.json() == {"detail": "Module not available"}
    assert messages.json() == []


def test_initial_work_submission_is_blocked_when_tasks_are_off(tmp_path: Path) -> None:
    module_modes = default_module_modes()
    module_modes["chat"] = "active"
    settings = Settings.from_data_dir(tmp_path / "initial-tasks-off", module_modes=module_modes)

    with authenticated_client(settings) as client:
        response = client.post(
            "/api/conversation-submissions",
            json={
                "title": "不应创建会话",
                "project_id": None,
                "mode": "work",
                "content": "不应创建任务",
                "submission_key": "26240e3f-8d84-4b73-9b68-64364558af12",
            },
        )
        conversations = client.get("/api/conversations")

    assert response.status_code == 404
    assert response.json() == {"detail": "Module not available"}
    assert conversations.json() == []


def test_new_feature_requires_production_activation_and_can_restore_review(tmp_path: Path):
    data_dir = tmp_path / "production"
    settings = Settings.from_data_dir(data_dir, environment="production")
    path = "/api/admin/module-settings/library"
    with authenticated_client(settings) as client:
        assert client.put(path, json={"mode": "prototype"}).status_code == 422
        assert client.put(path, json={"mode": "active"}).status_code == 422
        assert client.put(path, json={"mode": "active", "reviews": ["business", "code", "security", "rollback"]}).status_code == 200
        assert client.put(path, json={"mode": "off"}).status_code == 200
    with authenticated_client(Settings.from_data_dir(data_dir, environment="production")) as client:
        restored = client.put(path, json={"mode": "active"})
        assert restored.status_code == 200
        assert restored.json()["can_reactivate"]


def test_legacy_ai_feature_grants_do_not_grant_external_service_access(tmp_path: Path, pg_targets):
    from api.identity import IdentityStore
    from api.postgres import MIGRATIONS, transaction
    settings = Settings.from_data_dir(tmp_path)
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        for name, ai in (("existing", True), ("other", False)):
            store.create_user(username=name, display_name=name, password="Synthetic-Upgrade-2026", department=None, ai_enabled=ai)
        with transaction(pg_targets[1], write=True) as db:
            db.execute((MIGRATIONS / "0045_ai_feature_scopes.sql").read_text(encoding="utf-8"))
        users = {user["username"]: user for user in client.get("/api/users").json()}
        assert users["existing"]["scope_levels"] == {"tasks": 2, "skills": 2, "library": 2}
        assert users["other"]["scope_levels"] == {}
        created = client.post("/api/users", json={"username": "new-ai", "display_name": "新员工", "ai_enabled": True})
        assert created.status_code == 201 and created.json()["scope_levels"] == {}


def test_plugin_parent_restores_only_configured_children(tmp_path: Path):
    data_dir = tmp_path / "data"
    modes = dict(default_module_modes(), chat="active", plugins="active", skills="active", mcp="off")
    for parent, next_mode in (("active", "off"), ("off", "active"), ("active", None)):
        with authenticated_client(Settings.from_data_dir(data_dir, module_modes=modes)) as client:
            effective = {row["id"]: row["mode"] for row in client.get("/api/modules").json()}
            assert (effective["plugins"], effective["skills"], effective["mcp"]) == (parent, parent, "off")
            assert client.get("/api/skills").status_code == (200 if parent == "active" else 404)
            assert client.get("/api/mcp-connections").status_code == 404
            if next_mode:
                assert client.put("/api/admin/module-settings/plugins", json={"mode":next_mode}).status_code == 200


def test_plugin_scope_upgrade_preserves_asymmetric_grants(tmp_path, pg_targets):
    from api.identity import IdentityStore
    from api.postgres import MIGRATIONS, transaction
    settings = Settings.from_data_dir(tmp_path)
    with authenticated_client(settings):
        store = IdentityStore(settings.database_url)
        for name, grants in (("one", {"skills":2}), ("two", {"crm":2}), ("three", {"library":2})):
            store.create_user(username=name, display_name=name, password="Synthetic-Upgrade-2026",
                              department=None, ai_enabled=True, scope_levels=grants)
        with transaction(pg_targets[1], write=True) as db:
            db.execute((MIGRATIONS / "0046_plugin_gates.sql").read_text(encoding="utf-8"))
        scopes = {u["username"]:u["scope_levels"] for u in store.list_users()}
        assert scopes["one"] == {"plugins":2, "skills":2}
        assert scopes["two"] == {"plugins":2, "mcp":2, "crm":2}
        assert scopes["three"] == {"library":2}


def test_legacy_plugin_review_keeps_its_source_and_disabled_child(tmp_path):
    from api.modules import load_persisted_module_modes, reusable_activation_review
    review = create_activation_review_record(
        ["business", "security", "code", "rollback"], reviewed_by="12345678-1234-4234-8234-123456789abc",
        issue_url="", pull_request_url="")
    path = tmp_path / "runtime-config.json"
    path.write_text(json.dumps({"environment":"production", "module_modes":{"skills":"active","mcp":"off"},
                                "activation_reviews":{"skills":review}}), encoding="utf-8")
    modes = load_persisted_module_modes(tmp_path, "production", default_module_modes("production"))
    assert modes["plugins"] == modes["skills"] == "active" and modes["mcp"] == "off"
    assert reusable_activation_review(tmp_path, path.name, "plugins") == {**review, "inherited_from":"skills"}
    save_persisted_module_modes(tmp_path, "production", {**modes, "plugins":"off"})
    assert load_persisted_module_modes(tmp_path, "production", modes)["plugins"] == "off"

def test_admin_can_first_enable_pilot_modes_only_after_review(tmp_path):
    settings = Settings.from_data_dir(tmp_path, environment="production")
    with authenticated_client(settings) as client:
        for module in ("chat", "tasks"):
            path = f"/api/admin/module-settings/{module}"
            assert client.put(path, json={"mode": "prototype"}).status_code == 422
            assert client.put(path, json={"mode": "active", "reviews": ["code"]}).status_code == 422
            res = client.put(path, json={"mode": "active", "reviews": ["business", "security", "code", "rollback"]})
            assert res.status_code == 200
            assert res.json()["current_mode"] == "off" and res.json()["pending_mode"] == "active"
    restarted = Settings.from_data_dir(tmp_path, environment="production")
    assert all(restarted.module_modes[key] == "active" for key in ("chat", "tasks"))


def test_admin_confirmation_records_only_the_action_and_survives_restart(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path, environment="production")
    with authenticated_client(settings) as client:
        actor = client.get("/api/me").json()["id"]
        for kind, target, filename in (
            ("module", "chat", "runtime-config.json"),
            ("workbench", "airesults", "workbench-runtime-config.json"),
        ):
            path = f"/api/admin/{kind}-settings/{target}"
            assert client.put(path, json={"mode": "active", "confirmed": False}).status_code == 422
            response = client.put(path, json={"mode": "active", "confirmed": True})
            assert response.status_code == 200
            assert response.json()["pending_mode"] == "active"
            config = json.loads((tmp_path / filename).read_text(encoding="utf-8"))
            record = config["activation_reviews"][target]
            assert record["method"] == "administrator_confirmation"
            assert record["reviewed_by"] == actor and record["reviewed_at"]
            assert "checks" not in record
            assert config["activation_history"][-1]["activation_review"] == record
    restarted = Settings.from_data_dir(tmp_path, environment="production")
    assert restarted.module_modes["chat"] == restarted.workbench_modes["airesults"] == "active"


def test_config_saved_before_automation_was_removed_still_loads(tmp_path: Path) -> None:
    review = create_activation_confirmation(str(uuid4()))
    saved = {
        "version": 1,
        "environment": "production",
        "module_modes": {**default_module_modes("production"), "automation": "active", "knowledge": "active"},
        "reviewed_active_modules": ["automation", "knowledge"],
        "activation_reviews": {"automation": review, "knowledge": review},
        "activation_history": [create_mode_change_record("automation", "active", review["reviewed_by"], review)],
    }
    (tmp_path / "runtime-config.json").write_text(json.dumps(saved), encoding="utf-8")

    modes = load_persisted_module_modes(tmp_path, "production", default_module_modes("production"))

    assert modes["knowledge"] == "active"
    assert "automation" not in modes
