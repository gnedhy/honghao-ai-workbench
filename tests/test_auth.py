import time
from threading import Event,Thread,Timer
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from api.database import Database
from api.identity import AI_SCOPES, DuplicateIdentityError, IdentityStore, _hash_password
from api.main import create_app
from api.postgres import transaction
from api.settings import Settings


def create_admin(settings: Settings, password: str = "Correct-Horse-2026") -> None:
    IdentityStore(settings.database_url).create_user(
        username="admin",
        display_name="系统管理员",
        department="总经办",
        password=password,
        is_system_admin=True,
    )


def test_admin_can_log_in_and_read_current_session(tmp_path: Path,monkeypatch) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    app = create_app(settings)

    with TestClient(app) as client:
        create_admin(settings)
        login = client.post(
            "/api/login",
            json={"username": "admin", "password": "Correct-Horse-2026"},
        )
        lookups=[]
        original=IdentityStore.user_for_session
        def counted_session(store,token):
            lookups.append(True)
            return original(store,token)
        monkeypatch.setattr(IdentityStore,'user_for_session',counted_session)
        current = client.get("/api/me")
        assert len(lookups)==1,'One HTTP request repeats the session database lookup'

    assert login.status_code == 200
    assert login.json() == {
        "id": login.json()["id"],
        "username": "admin",
        "display_name": "系统管理员",
        "department": "总经办",
        "primary_department_id": login.json()["primary_department_id"],
        "additional_department_ids": [],
        "departments": [{"id": login.json()["primary_department_id"], "name": "总经办", "is_primary": True}],
        "is_system_admin": True,
        "disabled_workbenches": [],
        "is_ai": False,
        "is_owner": True,
        "ai_enabled": True,
        "scope_levels": dict.fromkeys(AI_SCOPES, 2),
        "avatar_id": login.json()["avatar_id"],
        "companion": None,
        "nickname": "",
        "welcomed": False,
    }
    assert 1 <= login.json()["avatar_id"] <= 100
    assert current.status_code == 200
    assert current.json() == login.json()
    assert "HttpOnly" in login.headers["set-cookie"]
    assert "SameSite=strict" in login.headers["set-cookie"]
    assert "Correct-Horse-2026" not in login.text


def test_companion_and_nickname_belong_to_the_member(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        picked = client.patch("/api/me/companion", json={"companion": "cat", "nickname": " 小林 "})
        assert picked.status_code == 200 and (picked.json()["companion"], picked.json()["nickname"]) == ("cat", "小林")
        client.patch("/api/me/companion", json={"companion": "none"})
        assert client.get("/api/me").json()["nickname"] == "小林", "只换伙伴时称呼不动"
        for fits in ("四个汉字", "Jonathan", "小高abcd"):
            assert client.patch("/api/me/companion", json={"nickname": fits}).json()["nickname"] == fits
        cleared = client.patch("/api/me/companion", json={"nickname": ""}).json()
        assert (cleared["companion"], cleared["nickname"]) == ("none", "")
        assert cleared["welcomed"] is False
        assert client.patch("/api/me/companion", json={"welcomed": True}).json()["welcomed"] is True
        assert client.patch("/api/me/companion", json={"companion": "owl"}).json()["welcomed"] is True, "看过的记着，不会变回去"
        for wrong in ({"welcomed": False}, {"companion": "dog"}, {"nickname": "字" * 5}, {"nickname": "abcdefghi"}, {"nickname": "小高abcde"}, {"nickname": "<b>"}, {"nickname": "a", "user_id": "other"}):
            assert client.patch("/api/me/companion", json=wrong).status_code == 422
        client.patch("/api/me/companion", json={"nickname": "小林"})
        listed = client.get("/api/users")
        assert listed.status_code == 200 and "小林" not in listed.text and "companion" not in listed.text
        client.cookies.clear()
        assert client.patch("/api/me/companion", json={"nickname": "小林"}).status_code == 401


def test_member_picks_a_preset_avatar(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        picked = client.patch("/api/me/avatar", json={"avatar_id": 37})
        assert picked.status_code == 200 and picked.json()["avatar_id"] == 37
        assert client.get("/api/me").json()["avatar_id"] == 37
        for wrong in (0, 101, "12", None, 3.5):
            assert client.patch("/api/me/avatar", json={"avatar_id": wrong}).status_code == 422
        assert client.patch("/api/me/avatar", json={"avatar_id": 5, "user_id": "other"}).status_code == 422
        assert client.get("/api/me").json()["avatar_id"] == 37
    with TestClient(create_app(settings)) as stranger:
        assert stranger.patch("/api/me/avatar", json={"avatar_id": 5}).status_code == 401


def test_account_without_avatar_gets_a_random_one(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        # 迁移 0061 之前的老账号：头像为空；存企业微信头像的旧表已被迁移 0062 删掉。
        with transaction(settings.database_url, write=True) as db:
            assert db.execute("SELECT to_regclass('wecom_avatars')").fetchone()[0] is None
            db.execute("UPDATE identity_users SET avatar_id = NULL")
        client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        first = client.get("/api/me").json()["avatar_id"]
        assert 1 <= first <= 100
        # 分配后固定下来，不会每次进来都换。
        assert client.get("/api/me").json()["avatar_id"] == first


def test_logout_invalidates_the_server_session(tmp_path: Path,monkeypatch) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        original=IdentityStore.user_for_session
        authenticated=Event()
        def logout_after_lookup(store,token):
            user=original(store,token)
            if user and not authenticated.is_set():
                authenticated.set();store.logout(token)
            return user
        with monkeypatch.context() as patch:
            patch.setattr(IdentityStore,'user_for_session',logout_after_lookup)
            denied=client.post('/api/users',json={'username':'stale-session-user','display_name':'synthetic','password':'Synthetic-Password-2026','scope_levels':{}})
            assert denied.status_code==401,'A write reused identity verified before session revocation'
        client.post('/api/login',json={'username':'admin','password':'Correct-Horse-2026'})
        assert not any(user['username']=='stale-session-user' for user in client.get('/api/users').json())
        logout = client.post("/api/logout")
        current = client.get("/api/me")

    assert logout.status_code == 204
    assert current.status_code == 401


def test_business_apis_require_authentication(tmp_path: Path,monkeypatch) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        health = client.get("/api/health")
        modules_before_login = client.get("/api/modules")
        create_admin(settings)
        client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        modules_after_login = client.get("/api/modules")
        entered,release=Event(),Event()
        original=IdentityStore.user_for_session
        def held_identity(store,token):
            entered.set()
            assert release.wait(5)
            return original(store,token)
        monkeypatch.setattr(IdentityStore,'user_for_session',held_identity)
        protected=[]
        reading=Thread(target=lambda:protected.append(client.get('/api/modules')))
        reading.start()
        assert entered.wait(5)
        guard=Timer(2,release.set);guard.start()
        try:
            assert client.get('/api/health').status_code==200
            assert not release.is_set(),'Session database lookup blocks unrelated HTTP requests'
        finally:
            release.set();guard.cancel();reading.join(timeout=5)
        assert not reading.is_alive() and protected[0].status_code==200

    assert health.status_code == 200
    assert modules_before_login.status_code == 401
    assert modules_after_login.status_code == 200


def test_admin_can_create_a_scoped_level_user(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        user = client.post(
            "/api/users",
            json={
                "username": "buyer",
                "display_name": "采购专员",
                "department": "采购部",
                "password": "Buyer-Password-2026",
                "scope_levels": {"airesults": 3, "knowledge": 2},
            },
        )
        client.post("/api/logout")
        login = client.post(
            "/api/login",
            json={"username": "buyer", "password": "Buyer-Password-2026"},
        )

    assert user.status_code == 201
    assert login.status_code == 200
    assert login.json()["is_system_admin"] is False
    assert login.json()["scope_levels"] == {"airesults": 3, "knowledge": 2}


def test_access_change_invalidates_existing_sessions(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    app = create_app(settings)

    with TestClient(app) as admin_client, TestClient(app) as employee_client:
        create_admin(settings)
        admin_client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        employee = admin_client.post(
            "/api/users",
            json={
                "username": "employee",
                "display_name": "普通员工",
                "department": "采购部",
                "password": "Employee-Password-2026",
            },
        ).json()
        employee_client.post(
            "/api/login",
            json={"username": "employee", "password": "Employee-Password-2026"},
        )
        changed = admin_client.patch(
            f"/api/users/{employee['id']}",
            json={"scope_levels": {"airesults": 2}},
        )
        current = employee_client.get("/api/me")

    assert changed.status_code == 200
    assert changed.json()["scope_levels"] == {"airesults": 2}
    assert current.status_code == 401


def test_deactivated_account_cannot_keep_or_create_a_session(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    app = create_app(settings)

    with TestClient(app) as admin_client, TestClient(app) as employee_client:
        create_admin(settings)
        admin_client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        employee = admin_client.post(
            "/api/users",
            json={
                "username": "employee",
                "display_name": "普通员工",
                "department": "采购部",
                "password": "Employee-Password-2026",
            },
        ).json()
        employee_client.post(
            "/api/login",
            json={"username": "employee", "password": "Employee-Password-2026"},
        )
        admin_client.patch(f"/api/users/{employee['id']}", json={"is_active": False})
        current = employee_client.get("/api/me")
        login_again = employee_client.post(
            "/api/login",
            json={"username": "employee", "password": "Employee-Password-2026"},
        )

    assert current.status_code == 401
    assert login_again.status_code == 401


def test_wrong_password_is_rejected_without_sensitive_response_data(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        response = client.post(
            "/api/login",
            json={"username": "admin", "password": "Wrong-Password-2026"},
        )

    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid username or password"}
    assert "Wrong-Password-2026" not in response.text
    assert "hash" not in response.text.lower()


def test_expired_session_is_rejected(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data", session_ttl_seconds=1)

    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"})
        time.sleep(1.1)
        current = client.get("/api/me")

    assert current.status_code == 401


def test_identity_schema_is_additive_to_core_schema_v5(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        health = client.get("/api/health")

    with transaction(settings.database_url) as connection:
        identity_version = connection.execute(
            "SELECT value FROM schema_metadata WHERE key = 'identity_schema_version'"
        ).fetchone()

    assert health.status_code == 200
    assert Database(settings.database_url).schema_version() == 18
    assert identity_version == (7,)


def test_non_admin_cannot_manage_users(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        IdentityStore(settings.database_url).create_user(
            username="employee",
            display_name="普通员工",
            department=None,
            password="Employee-Password-2026",
        )
        client.post(
            "/api/login",
            json={"username": "employee", "password": "Employee-Password-2026"},
        )
        users = client.get("/api/users")

    assert users.status_code == 403


def test_newer_identity_schema_is_not_silently_downgraded(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    settings.ensure_directories()
    with transaction(settings.database_url, write=True) as connection:
        connection.execute(
            "UPDATE schema_metadata SET value=8 WHERE key='identity_schema_version'"
        )

    with TestClient(create_app(settings)) as client:
        assert client.get("/api/readiness").status_code == 503
        assert client.get("/api/users").status_code == 503

    with transaction(settings.database_url) as connection:
        version = connection.execute(
            "SELECT value FROM schema_metadata WHERE key = 'identity_schema_version'"
        ).fetchone()
    assert version == (8,)


def test_postgresql_username_uniqueness_preserves_ascii_case_insensitivity(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / 'data')
    store = IdentityStore(settings.database_url)
    user = store.create_user(username='Mixed-Buyer', display_name='采购人员', department=None, password='Case-Password-2026')
    with pytest.raises(DuplicateIdentityError):
        store.create_user(username='mixed-buyer', display_name='重复人员', department=None, password='Other-Password-2026')
    session = store.login('MIXED-BUYER', 'Case-Password-2026', 300)
    assert session is not None and session[0]['id'] == user['id']
    assert len(store.list_users()) == 1


def test_postgresql_password_bytes_survive_store_restart_and_login(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / 'data')
    user = IdentityStore(settings.database_url).create_user(
        username='binary-password', display_name='密码校验', department=None, password='Binary-Password-2026',
    )
    with transaction(settings.database_url) as connection:
        saved = connection.execute('SELECT password_salt,password_hash FROM identity_users WHERE id=%s', (user['id'],)).fetchone()
    assert all(isinstance(value, bytes) for value in saved)
    assert len(saved[0]) == 16 and len(saved[1]) == 32
    assert _hash_password('Binary-Password-2026', saved[0]) == saved[1]
    assert IdentityStore(settings.database_url).login('binary-password', 'Binary-Password-2026', 300)
    with transaction(settings.database_url) as connection:
        assert connection.execute('SELECT password_salt,password_hash FROM identity_users WHERE id=%s', (user['id'],)).fetchone() == saved


def test_personal_ai_grants_leave_other_accounts_and_admin_controls_intact(tmp_path):
    from tests.helpers import authenticated_client
    from api.modules import default_module_modes
    modes = dict(default_module_modes(), chat="active", tasks="active", library="active",
                 plugins="active", skills="active", mcp="active")
    settings = Settings.from_data_dir(tmp_path, module_modes=modes)
    with authenticated_client(settings) as client:
        admin = client.get("/api/me").json()
        other = client.post("/api/users", json={"username": "second", "display_name": "Second", "password": "Member-Password-2026",
                                                "is_system_admin": True}).json()
        target = "/api/users/" + admin["id"]
        baseline = client.get("/api/admin/module-settings").json()
        grants = admin["scope_levels"].copy()
        del grants["mes"]
        assert client.patch(target, json={"scope_levels": grants}).status_code == 200
        assert [x["name"] for x in client.get("/api/mcp-connections").json()] == ["CRM"]
        assert client.get("/api/mcp-connections?detail=true&service=MES").status_code == 403
        assert client.patch(target, json={"ai_enabled": False}).status_code == 200
        for endpoint in ("/api/personalization", "/api/ai-files/limits", "/api/tasks", "/api/mcp-connections"):
            assert client.get(endpoint).status_code == 403, endpoint
        assert client.get("/api/me").json()["is_system_admin"]
        assert client.patch(target, json={"is_system_admin": False}).status_code == 422
        assert client.patch(target, json={"is_active": False}).status_code == 422
        assert client.patch(target, json={"ai_enabled": True}).status_code == 200
        assert client.get("/api/personalization").status_code == 200
        assert client.get("/api/me").json()["scope_levels"] == grants
        assert client.patch(target, json={"scope_levels": admin["scope_levels"]}).status_code == 200
        assert client.get("/api/me").json() == admin
        assert client.get("/api/admin/module-settings").json() == baseline
        assert next(user for user in client.get("/api/users").json() if user["id"] == other["id"]) == other
        login = client.post("/api/login", json={"username": "second", "password": "Member-Password-2026"})
        assert login.status_code == 200
        assert login.json() == {k: v for k, v in other.items() if k not in ("is_active", "source", "wecom_userid", "left_directory")} | {"companion": None, "nickname": "", "welcomed": False}
        assert {x["name"] for x in client.get("/api/mcp-connections").json()} == {"CRM","MES"}


def test_changelog_authors_resolve_account_ids_to_names_for_signed_in_users(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with TestClient(create_app(settings)) as client:
        create_admin(settings)
        assert client.get("/api/changelog/authors?ids=anyone").status_code == 401
        me = client.post("/api/login", json={"username": "admin", "password": "Correct-Horse-2026"}).json()
        found = client.get(f"/api/changelog/authors?ids={me['id']},missing,{me['id']}")
        assert found.status_code == 200 and found.json() == {me["id"]: me["display_name"]}
        shown = client.get(f"/api/changelog/authors?avatars=1&ids={me['id']}").json()
        assert shown == {me["id"]: {"id": me["id"], "display_name": me["display_name"], "avatar_id": me["avatar_id"]}}
        assert client.get("/api/changelog/authors").json() == {}
