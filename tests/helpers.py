from collections.abc import Iterator
from contextlib import contextmanager

from fastapi.testclient import TestClient

from api.identity import SESSION_COOKIE_NAME, DuplicateIdentityError, IdentityStore
from api.main import create_app
from api.settings import Settings


TEST_ADMIN_PASSWORD = "Test-Admin-Password-2026"


@contextmanager
def authenticated_client(settings: Settings) -> Iterator[TestClient]:
    with TestClient(create_app(settings)) as client:
        try:
            IdentityStore(settings.database_url).create_user(
                username="test-admin",
                display_name="测试管理员",
                department=None,
                password=TEST_ADMIN_PASSWORD,
                is_system_admin=True,
            )
        except DuplicateIdentityError:
            pass
        login = client.post(
            "/api/login",
            json={"username": "test-admin", "password": TEST_ADMIN_PASSWORD},
        )
        assert login.status_code == 200
        yield client


def open_session(client: TestClient, settings: Settings, username: str) -> None:
    """像从企业微信进入那样直接建立会话：接入企业微信后，普通账号不能用密码登录。"""
    store = IdentityStore(settings.database_url)
    user = next(user for user in store.list_users() if user["username"] == username)
    token = store.create_session(user["id"], 3600)
    assert token
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE_NAME, token, path="/api")
