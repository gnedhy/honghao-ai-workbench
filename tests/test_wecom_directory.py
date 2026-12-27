import httpx
import pytest
from fastapi.testclient import TestClient

from api import wecom
from api.identity import IdentityStore
from api.main import create_app
from api.postgres import transaction
from api.settings import Settings
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client


class FakeWeCom:
    """按官方接口形状应答的企业微信。"""

    def __init__(self):
        self.departments = [
            {"id": 1, "name": "宏昊化工", "parentid": 0, "order": 100},
            {"id": 2, "name": "研发部", "parentid": 1, "order": 90},
            {"id": 3, "name": "配方组", "parentid": 2, "order": 80},
        ]
        self.users = {
            "deng": {"userid": "deng", "name": "丁一", "department": [1], "main_department": 1, "status": 1},
            "xiao@hh": {"userid": "xiao@hh", "name": "萧二", "department": [3, 2], "main_department": 3, "position": " 配方工程师 ", "is_leader_in_dept": [1, 0], "direct_leader": ["deng"], "status": 1},
            "zhang": {"userid": "zhang", "name": "章三", "department": [2], "main_department": 2, "status": 1},
        }
        self.codes = {}
        self.error = None
        self.calls = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path, query = request.url.path, dict(request.url.params)
        self.calls.append(path)
        if path == "/cgi-bin/gettoken":
            assert query == {"corpid": "corp", "corpsecret": "app-secret"}
            return httpx.Response(200, json={"errcode": 0, "access_token": "token", "expires_in": 7200})
        assert query.pop("access_token") == "token"
        if self.error:
            return httpx.Response(200, json={"errcode": self.error, "errmsg": "x"})
        if path == "/cgi-bin/department/list":
            return httpx.Response(200, json={"errcode": 0, "department": self.departments})
        if path == "/cgi-bin/user/list":
            members = [u for u in self.users.values() if int(query["department_id"]) in u["department"]]
            return httpx.Response(200, json={"errcode": 0, "userlist": members})
        if path == "/cgi-bin/auth/getuserinfo":
            return httpx.Response(200, json={"errcode": 0, **self.codes.get(query["code"], {"openid": "outsider"})})
        if path == "/cgi-bin/user/get":
            user = self.users.get(query["userid"])
            return httpx.Response(200, json={"errcode": 0, **user} if user else {"errcode": 60111, "errmsg": "x"})
        raise AssertionError(path)


@pytest.fixture
def fake(monkeypatch):
    fake = FakeWeCom()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002",
                        "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    return fake


def wecom_login(client, fake, userid, next_path="/"):
    start = client.get("/api/auth/wecom/start", params={"next": next_path}, follow_redirects=False)
    assert start.status_code == 302
    location = httpx.URL(start.headers["location"].split("#")[0])
    assert location.host == "open.weixin.qq.com" and start.headers["location"].endswith("#wechat_redirect")
    state = location.params["state"]
    assert state.isalnum() and len(state) <= 128
    assert location.params["redirect_uri"] == "http://testserver/api/auth/wecom/callback"
    fake.codes["code-" + userid] = {"userid": userid}
    return client.get("/api/auth/wecom/callback", params={"code": "code-" + userid, "state": state}, follow_redirects=False)


def test_sync_binding_login_and_departure(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        legacy = store.create_user(username="legacy", display_name="萧二", department="旧研发部", password="Legacy-Password-2026", scope_levels={"knowledge": 3})
        status = client.get("/api/admin/directory").json()
        assert status["configured"] and status["managed"]
        # 交给通讯录后，部门和归属不能手工改。
        assert client.post("/api/departments", json={"name": "手工部门"}).status_code == 409
        assert client.put(f"/api/users/{legacy['id']}/departments", json={"primary_department_id": None}).status_code == 409

        synced = client.post("/api/admin/directory/sync", json={})
        assert synced.status_code == 200, synced.text
        status = synced.json()
        assert (status["department_count"], status["member_count"], status["opened_count"]) == (3, 3, 0)
        assert status["last_run"]["status"] == "succeeded" and status["last_success_at"]
        assert {m["userid"]: m["department"] for m in status["members"]}["xiao@hh"] == "宏昊化工 / 研发部 / 配方组"
        # 职位跟着同步；没填的为空。
        assert {m["userid"]: m["job_title"] for m in status["members"]} == {"xiao@hh": "配方工程师", "deng": None, "zhang": None}
        with transaction(settings.database_url) as db:
            assert dict(db.execute("SELECT userid,leader_department_ids FROM wecom_members").fetchall()) == {"xiao@hh": [3], "deng": [], "zhang": []}
            assert dict(db.execute("SELECT userid,direct_leader_userids FROM wecom_members").fetchall()) == {"xiao@hh": ["deng"], "deng": [], "zhang": []}
        assert status["suggestions"] == {legacy["id"]: ["xiao@hh"]}
        departments = client.get("/api/departments").json()
        assert [d["name"] for d in departments] == ["宏昊化工", "研发部", "配方组"]  # 旧的手工部门被替换
        assert store.get_user(legacy["id"])["department"] is None

        # 绑定已有账号：姓名、部门跟通讯录走，授权不变。
        assert client.put(f"/api/users/{legacy['id']}/wecom", json={"userid": "nobody"}).status_code == 422
        bound = client.put(f"/api/users/{legacy['id']}/wecom", json={"userid": "xiao@hh"})
        assert bound.status_code == 200, bound.text
        assert bound.json()["wecom_userid"] == "xiao@hh" and bound.json()["department"] == "配方组"
        assert [d["name"] for d in bound.json()["departments"]] == ["配方组"]  # 只带主部门
        assert bound.json()["scope_levels"] == {"knowledge": 3} and bound.json()["source"] == "local"
        me = client.get("/api/me").json()
        assert client.put(f"/api/users/{me['id']}/wecom", json={"userid": "xiao@hh"}).status_code == 409
        assert client.patch(f"/api/users/{legacy['id']}/profile", json={"display_name": "改名"}).status_code == 409

        with TestClient(create_app(settings)) as member:
            # 已绑定成员登录到原账号，并回到扫码时的页面。
            done = wecom_login(member, fake, "xiao@hh", "/workbench/airesults?period=2026-12")
            assert done.status_code == 303 and done.headers["location"] == "/workbench/airesults?period=2026-12"
            assert member.get("/api/me").json()["id"] == legacy["id"]
        with TestClient(create_app(settings)) as member:
            # 第一次进入的成员自动开通：只有姓名和部门，没有任何授权，也没有可用密码。
            done = wecom_login(member, fake, "zhang", "https://evil.example/x")
            assert done.status_code == 303 and done.headers["location"] == "/"
            created = member.get("/api/me").json()
            assert (created["display_name"], created["department"]) == ("章三", "研发部")
            assert store.get_user(created["id"])["source"] == "wecom"
            assert created["scope_levels"] == {"airesults": 2} and not created["ai_enabled"] and not created["is_system_admin"]
            assert member.get("/api/users").status_code == 403
            assert member.post("/api/login", json={"username": created["username"], "password": "123456"}).status_code == 401
            again = wecom_login(member, fake, "zhang")
            assert again.status_code == 303 and member.get("/api/me").json()["id"] == created["id"]
        assert client.put(f"/api/users/{created['id']}/wecom", json={"userid": None}).status_code == 422
        assert client.get("/api/admin/directory").json()["opened_count"] == 2

        with TestClient(create_app(settings)) as outsider:
            assert wecom_login(outsider, fake, "ghost").headers["location"] == "/?login_error=wecom_not_member"
            fake.codes["x"] = {"openid": "o"}
            start = outsider.get("/api/auth/wecom/start", follow_redirects=False)
            state = httpx.URL(start.headers["location"].split("#")[0]).params["state"]
            assert outsider.get("/api/auth/wecom/callback", params={"code": "x", "state": state}, follow_redirects=False).headers["location"] == "/?login_error=wecom_not_member"
            # state 对不上（别人发来的链接）不换取身份。
            fake.codes["code-deng"] = {"userid": "deng"}
            assert outsider.get("/api/auth/wecom/callback", params={"code": "code-deng", "state": "forged"}, follow_redirects=False).headers["location"] == "/?login_error=wecom_state"
            assert outsider.get("/api/me").status_code == 401

        # 接口失败或返回空名单：保留上一份。
        fake.error = 60020
        failed = client.post("/api/admin/directory/sync", json={})
        assert failed.status_code == 502 and "可信 IP" in failed.json()["detail"] and "app-secret" not in failed.text
        fake.error = None
        kept_users, fake.users = fake.users, {}
        assert client.post("/api/admin/directory/sync", json={}).status_code == 502
        status = client.get("/api/admin/directory").json()
        assert status["member_count"] == 3 and status["last_run"]["status"] == "failed" and status["last_success_at"]
        assert len(client.get("/api/departments").json()) == 3

        # 成员离开通讯录：下次同步停用账号、会话失效，数据保留；回来后恢复。
        fake.users = {k: v for k, v in kept_users.items() if k != "zhang"}
        with TestClient(create_app(settings)) as member:
            wecom_login(member, fake, "zhang")
            assert member.get("/api/me").status_code == 200
            assert client.post("/api/admin/directory/sync", json={}).json()["last_run"]["disabled_count"] == 1
            assert member.get("/api/me").status_code == 401
            assert wecom_login(member, fake, "zhang").headers["location"] == "/?login_error=wecom_disabled"
        gone = store.get_user(created["id"])
        assert not gone["is_active"] and gone["left_directory"] and gone["departments"] == []
        fake.users = kept_users
        restored = client.post("/api/admin/directory/sync", json={}).json()
        assert restored["last_run"]["restored_count"] == 1
        back = store.get_user(created["id"])
        assert back["is_active"] and not back["left_directory"] and back["department"] == "研发部"
        # 管理员手工停用的账号不会被同步恢复。
        client.patch(f"/api/users/{created['id']}", json={"is_active": False})
        client.post("/api/admin/directory/sync", json={})
        assert not store.get_user(created["id"])["is_active"]
        # 密码登录仍可用于本地账号。
        assert client.post("/api/login", json={"username": "test-admin", "password": TEST_ADMIN_PASSWORD}).status_code == 200


def test_ai_account_keeps_its_department_through_syncs(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        helper = store.create_user(username="helper", display_name="助手", department=None, password="Helper-Password-2026")
        person = store.create_user(username="person", display_name="同事", department=None, password="Person-Password-2026")
        assert client.post("/api/admin/directory/sync", json={}).status_code == 200
        department = next(d["id"] for d in client.get("/api/departments").json() if d["name"] == "研发部")
        place = {"primary_department_id": department}
        profile = lambda user, **data: client.patch(f"/api/users/{user['id']}/profile", json={"display_name": user["display_name"], **data})
        # 只有 AI 账号能由管理员指定部门，真人照旧跟通讯录走。
        assert profile(person, membership=place).status_code == 409
        done = profile(helper, is_ai=True, membership=place)
        assert done.status_code == 200, done.text
        assert done.json()["is_ai"] and done.json()["department"] == "研发部" and not done.json()["is_system_admin"]
        assert client.put(f"/api/users/{helper['id']}/wecom", json={"userid": "zhang"}).status_code == 422
        assert client.post("/api/admin/directory/sync", json={}).status_code == 200
        kept = store.get_user(helper["id"])
        assert (kept["department"], kept["primary_department_id"], kept["is_ai"]) == ("研发部", department, True)
        assert not store.get_user(person["id"])["is_ai"]
        # 部门在通讯录里撤销后不再保留。
        fake.departments = fake.departments[:1]
        for user in fake.users.values():
            user.update(department=[1], main_department=1)
        assert client.post("/api/admin/directory/sync", json={}).status_code == 200
        assert store.get_user(helper["id"])["department"] is None
        # 已绑定企业微信的真人不能设为 AI 账号。
        assert client.put(f"/api/users/{person['id']}/wecom", json={"userid": "zhang"}).status_code == 200
        assert profile({**person, "display_name": "章三"}, is_ai=True).status_code == 409


def test_password_login_is_for_admins_and_ai_accounts(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as admin, TestClient(create_app(settings)) as other:
        store = IdentityStore(settings.database_url)
        password = "Person-Password-2026"
        me = admin.get("/api/me").json()
        staff = store.create_user(username="staff", display_name="同事", department=None, password=password)
        robot = store.create_user(username="robot", display_name="助手", department=None, password=password)
        store.update_profile(robot["id"], actor_id=me["id"], is_ai=True)
        login = lambda name, value=password: other.post("/api/login", json={"username": name, "password": value}).status_code
        assert login("staff", "wrong") == 401
        assert login("staff") == 403
        assert other.get("/api/me").status_code == 401
        assert login("robot") == 200
        assert other.get("/api/me/profile").json()["password_login"]
        store.update_profile(robot["id"], actor_id=me["id"], is_ai=False)
        assert other.get("/api/me").status_code == 401
        # 从企业微信进来的员工：资料页不显示、接口也不接受修改密码。
        other.cookies.clear()
        other.cookies.set("honghao_session", store.create_session(staff["id"], 300), path="/api")
        assert other.get("/api/me/profile").json()["password_login"] is False
        assert other.post("/api/me/password", json={"current_password": password, "new_password": password + "x", "confirm_password": password + "x"}).status_code == 403


def test_wecom_session_resets_password_without_the_old_one(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as owner, TestClient(create_app(settings)) as phone, TestClient(create_app(settings)) as web:
        store = IdentityStore(settings.database_url)
        assert owner.post("/api/admin/directory/sync", json={}).status_code == 200
        old, new = "Second-Admin-Password-2026", "Renewed-Password-2026"
        second = store.create_user(username="second", display_name="管理员乙", department=None, password=old, is_system_admin=True)
        assert owner.put(f"/api/users/{second['id']}/wecom", json={"userid": "zhang"}).status_code == 200
        reset = lambda client, value=new, again=None: client.post("/api/me/password/reset", json={"new_password": value, "confirm_password": again or value}).status_code
        login = lambda value: web.post("/api/login", json={"username": "second", "password": value}).status_code
        # 用密码登录的不能跳过原密码。
        assert login(old) == 200
        assert web.get("/api/me/profile").json()["password_reset"] is False
        assert reset(web) == 403
        assert wecom_login(phone, fake, "zhang").status_code == 303
        assert phone.get("/api/me/profile").json()["password_reset"] is True
        assert reset(phone, "short") == reset(phone, new, new + "x") == 422
        assert reset(phone) == 204
        assert phone.get("/api/me").status_code == 200
        assert web.get("/api/me").status_code == 401
        assert login(old) == 401 and login(new) == 200
        # 普通员工没有密码，也不能借这个入口设一个。
        assert wecom_login(phone, fake, "xiao@hh").status_code == 303
        assert phone.get("/api/me/profile").json()["password_reset"] is False
        assert reset(phone) == 403


def test_manual_disable_survives_sync(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as admin:
        store = IdentityStore(settings.database_url)
        sync = lambda: admin.post("/api/admin/directory/sync", json={"confirm": True}).status_code
        assert sync() == 200
        user = store.create_user(username="person", display_name="同事", department=None, password="Person-Password-2026")
        assert admin.put(f"/api/users/{user['id']}/wecom", json={"userid": "zhang"}).status_code == 200
        active = lambda: store.get_user(user["id"])["is_active"]
        member = fake.users.pop("zhang")
        assert sync() == 200 and not active()
        # 离开后被手动启用、又被手动停用：回到通讯录也不自动恢复。
        assert admin.patch(f"/api/users/{user['id']}", json={"is_active": True}).status_code == 200
        assert admin.patch(f"/api/users/{user['id']}", json={"is_active": False}).status_code == 200
        fake.users["zhang"] = member
        assert sync() == 200 and not active()


def test_only_the_owner_rebinds_other_admins(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as owner, TestClient(create_app(settings)) as other:
        assert owner.post("/api/admin/directory/sync", json={}).status_code == 200
        create = lambda name: IdentityStore(settings.database_url).create_user(username=name, display_name=name, department=None, password="Second-Admin-Password-2026", is_system_admin=True)
        second, third = create("second"), create("third")
        assert other.post("/api/login", json={"username": "second", "password": "Second-Admin-Password-2026"}).status_code == 200
        bind = lambda client, user: client.put(f"/api/users/{user['id']}/wecom", json={"userid": "zhang"}).status_code
        assert bind(other, third) == 403
        assert bind(other, owner.get("/api/me").json()) == 403
        assert bind(owner, third) == 200


def test_admin_opens_member_account_before_first_login(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        fake.users["early"] = {"userid": "early", "name": "提前开通", "department": [2], "status": 1}
        client.post("/api/admin/directory/sync", json={})
        opened = client.post("/api/admin/directory/members/early/account", json={})
        assert opened.status_code == 201 and opened.json()["source"] == "wecom" and opened.json()["wecom_userid"] == "early"
        assert opened.json()["scope_levels"] == {"airesults": 2} and not opened.json()["is_system_admin"]
        assert client.post("/api/admin/directory/members/early/account", json={}).status_code == 409
        assert client.post("/api/admin/directory/members/ghost/account", json={}).status_code == 409
        # 本人之后从企业微信进入，登录到同一个账号。
        with TestClient(create_app(settings)) as member:
            assert wecom_login(member, fake, "early").status_code == 303
            assert member.get("/api/me").json()["id"] == opened.json()["id"]
        with TestClient(create_app(settings)) as stranger:
            assert stranger.post("/api/admin/directory/members/early/account", json={}).status_code == 401


def test_first_entry_waits_for_binding_when_same_name_account_exists(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        old = store.create_user(username="xc", display_name="萧二", department=None, password="Keep-Password-2026", scope_levels={"airesults": 3})
        client.post("/api/admin/directory/sync", json={})
        # 原账号还没绑定：不再另开一个空账号，提示找管理员绑定；管理员提前开通也同样拦下。
        with TestClient(create_app(settings)) as member:
            denied = wecom_login(member, fake, "xiao@hh")
            assert denied.status_code == 303 and denied.headers["location"].endswith("login_error=wecom_needs_binding")
        assert client.post("/api/admin/directory/members/xiao@hh/account", json={}).status_code == 409
        assert [user["display_name"] for user in store.list_users()].count("萧二") == 1
        assert client.put(f"/api/users/{old['id']}/wecom", json={"userid": "xiao@hh"}).status_code == 200
        with TestClient(create_app(settings)) as member:
            assert wecom_login(member, fake, "xiao@hh").status_code == 303
            assert member.get("/api/me").json()["id"] == old["id"]
        # 同名账号已停用时不拦：本人作为新成员进入，开通新账号。
        stale = store.create_user(username="zxy", display_name="章三", department=None, password="Stale-Password-2026")
        store.update_user(stale["id"], is_active=False)
        with TestClient(create_app(settings)) as member:
            assert wecom_login(member, fake, "zhang").status_code == 303
            assert member.get("/api/me").json()["id"] != stale["id"]


def test_retain_only_keeps_synced_departments(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        client.post("/api/admin/directory/sync", json={})
        synced = len(client.get("/api/departments").json())
        assert synced == 3
        directory = wecom.DirectoryStore(settings.database_url, None, store)
        result = directory.retain_only(["test-admin"], apply=True)
        assert result["departments_removed"] == 0 and len(client.get("/api/departments").json()) == synced


def test_wecom_login_assigns_preset_avatar_without_fetching(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        client.post("/api/admin/directory/sync", json={})
        with TestClient(create_app(settings)) as member:
            # 一律静默授权；旧的「同步头像」参数不再走手动授权。
            first = member.get("/api/auth/wecom/start", params={"avatar": "1"}, follow_redirects=False)
            assert "scope=snsapi_base" in first.headers["location"] and "snsapi_privateinfo" not in first.headers["location"]
            state = httpx.URL(first.headers["location"].split("#")[0]).params["state"]
            fake.codes["agreed"] = {"userid": "zhang", "user_ticket": "ticket-1"}
            assert member.get("/api/auth/wecom/callback", params={"code": "agreed", "state": state}, follow_redirects=False).status_code == 303
            me = member.get("/api/me").json()
            assert 1 <= me["avatar_id"] <= 100 and "avatar_version" not in me
            assert member.get(f"/api/users/{me['id']}/avatar").status_code == 404
        assert "/cgi-bin/auth/getuserdetail" not in fake.calls


def test_mass_departure_needs_confirmation(tmp_path, fake):
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        for index in range(4):
            fake.users[f"u{index}"] = {"userid": f"u{index}", "name": f"成员{index}", "department": [2], "status": 1}
        client.post("/api/admin/directory/sync", json={})
        for index in range(4):
            with TestClient(create_app(settings)) as member:
                assert wecom_login(member, fake, f"u{index}").status_code == 303
        for index in range(4):
            del fake.users[f"u{index}"]
        pending = client.post("/api/admin/directory/sync", json={})
        assert pending.status_code == 409 and pending.json()["needs_confirmation"] and len(pending.json()["names"]) == 4
        assert sum(u["is_active"] for u in store.list_users()) == 5
        assert client.get("/api/admin/directory").json()["last_run"]["status"] == "needs_confirmation"
        assert client.post("/api/admin/directory/sync", json={"confirm": True}).status_code == 200
        assert sum(u["is_active"] for u in store.list_users()) == 1
        # 已禁用的企业微信成员按离开处理。
        fake.users["deng"]["status"] = 2
        assert all(m["userid"] != "deng" for m in client.post("/api/admin/directory/sync", json={}).json()["members"])


def test_unconfigured_keeps_manual_directory_and_retain_only(tmp_path, monkeypatch):
    for name in ("HONGHAO_WECOM_CORP_ID", "HONGHAO_WECOM_AGENT_ID", "HONGHAO_WECOM_SECRET", "HONGHAO_PUBLIC_URL"):
        monkeypatch.delenv(name, raising=False)
    settings = Settings.from_data_dir(tmp_path / "wecom")
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        assert client.get("/api/auth/wecom/config").json() == {"enabled": False}
        assert client.get("/api/auth/wecom/start", follow_redirects=False).status_code == 404
        assert client.post("/api/admin/directory/sync", json={}).status_code == 409
        assert not client.get("/api/admin/directory").json()["managed"]
        department = client.post("/api/departments", json={"name": "采购部"}).json()
        keep = store.create_user(username="xc", display_name="萧二", department=None, password="Keep-Password-2026", primary_department_id=department["id"])
        drop = store.create_user(username="other", display_name="其他人", department="销售部", password="Drop-Password-2026", scope_levels={"airesults": 3})
        directory = wecom.DirectoryStore(settings.database_url, None, store)
        with pytest.raises(ValueError):
            directory.retain_only(["萧二"], apply=True)  # 没有保留管理员
        with pytest.raises(ValueError):
            directory.retain_only(["测试管理员", "不存在"], apply=True)
        preview = directory.retain_only(["test-admin", "萧二"], apply=False)
        assert preview == {"applied": False, "kept": ["测试管理员", "萧二"], "disabled": ["其他人"], "already_disabled": 0, "departments_removed": 2}
        assert store.get_user(drop["id"])["is_active"] and len(client.get("/api/departments").json()) == 2
        assert directory.retain_only(["test-admin", "萧二"], apply=True)["applied"]
        dropped = store.get_user(drop["id"])
        assert not dropped["is_active"] and dropped["scope_levels"] == {"airesults": 3}  # 数据和授权保留，可再启用
        assert store.get_user(keep["id"])["is_active"] and store.get_user(keep["id"])["department"] is None
        assert client.get("/api/departments").json() == []
        assert client.get("/api/me").status_code == 200


def test_config_validation():
    assert wecom.WeComConfig.from_environment({}) is None
    with pytest.raises(ValueError):
        wecom.WeComConfig.from_environment({"HONGHAO_WECOM_CORP_ID": "corp"})
    with pytest.raises(ValueError):
        wecom.WeComConfig.from_environment({"HONGHAO_WECOM_CORP_ID": "c", "HONGHAO_WECOM_AGENT_ID": "1", "HONGHAO_WECOM_SECRET": "s", "HONGHAO_PUBLIC_URL": "https://a.example/path"})
    config = wecom.WeComConfig.from_environment({"HONGHAO_WECOM_CORP_ID": "c", "HONGHAO_WECOM_AGENT_ID": "1", "HONGHAO_WECOM_SECRET": "zz-secret-value", "HONGHAO_PUBLIC_URL": "https://a.example:8443/"})
    assert "zz-secret-value" not in repr(config)
    cookie = config.sign_state("/a?b=1", "abc")
    assert config.read_state(cookie, "abc") == "/a?b=1"
    assert config.read_state(cookie, "other") is None and config.read_state(cookie[:-1] + "0", "abc") in (None, "/a?b=1")
    assert config.read_state(config.sign_state("/a", "abc", now=0), "abc") is None
    assert [wecom.safe_next(p) for p in ("//evil", "http://evil", "/api/logout", "/ok")] == ["/", "/", "/", "/ok"]


def test_card_description_escapes_breaks_and_clamps():
    assert wecom.card_description(" a<b>&c\n第二行 ") == "a&lt;b&gt;&amp;c<br>第二行"
    long = wecom.card_description("字" * 600)
    assert len(long) == wecom.CARD_TEXT_LIMIT and long.endswith("…")
    assert len(wecom.card_description("<" * 300)) <= wecom.CARD_TEXT_LIMIT
