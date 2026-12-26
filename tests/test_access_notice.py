"""保存授权时的企业微信通知：只发给被授权的人，试发只发给管理员自己，AI 改写不保存也不发送。"""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from api import access_notice, wecom
from api.access_notice import AccessNotice, NoticeUnavailable
from api.airesults_review import ModelClient, ReviewFailed
from api.identity import IdentityStore
from api.main import create_app
from api.settings import Settings
from tests.helpers import authenticated_client
from tests.test_wecom_directory import FakeWeCom


class FakeClient:
    def __init__(self, invalid=None):
        self.config = type("Config", (), {"public_url": "https://ai.example.com"})()
        self.sent = []
        self.invalid = invalid or []

    def send_card(self, title, text, url, *, button, userids):
        self.sent.append({"title": title, "text": text, "url": url, "button": button, "userids": userids})
        return self.invalid


class FakeModel:
    def __init__(self, answer=None, error=None):
        self.answer, self.error, self.asked = answer, error, []

    def ask(self, actor, instructions, content, name, schema):
        self.asked.append({"actor": actor, "text": content[0]["text"], "name": name})
        if self.error:
            raise self.error
        return self.answer


ADMIN = {"id": "admin", "wecom_userid": "boss"}


def test_send_goes_only_to_the_target_and_test_only_to_the_admin():
    client = FakeClient()
    notice = AccessNotice(client, FakeModel())
    notice.send({"id": "u1", "wecom_userid": "zhang"}, " 你的工作台权限有更新 ", "新增：聊天")
    notice.test(ADMIN, "你的工作台权限有更新", "新增：聊天")
    assert [item["userids"] for item in client.sent] == [["zhang"], ["boss"]]
    assert client.sent[0]["title"] == "你的工作台权限有更新" and client.sent[1]["title"] == "【测试】你的工作台权限有更新"
    assert client.sent[0]["url"] == "https://ai.example.com/" and client.sent[0]["button"] == "查看"


def test_unbound_unconfigured_undelivered_and_empty_are_refused():
    client = FakeClient()
    notice = AccessNotice(client, FakeModel())
    with pytest.raises(NoticeUnavailable, match="没有绑定企业微信"):
        notice.send({"id": "u1", "wecom_userid": None}, "标题", "正文")
    with pytest.raises(NoticeUnavailable, match="不能试发"):
        notice.test({"id": "admin", "wecom_userid": None}, "标题", "正文")
    with pytest.raises(ValueError):
        notice.send({"id": "u1", "wecom_userid": "zhang"}, "标题", "  ")
    with pytest.raises(NoticeUnavailable, match="还没有配置企业微信"):
        AccessNotice(None, FakeModel()).send({"id": "u1", "wecom_userid": "zhang"}, "标题", "正文")
    with pytest.raises(NoticeUnavailable, match="没能送达"):
        AccessNotice(FakeClient(invalid=["zhang"]), FakeModel()).send({"id": "u1", "wecom_userid": "zhang"}, "标题", "正文")
    assert client.sent == []


def test_revise_returns_the_new_text_without_sending():
    client, model = FakeClient(), FakeModel({"change_title": True, "title": " 权限更新啦 ", "text": "新增：聊天\n有问题找我"})
    result = AccessNotice(client, model).revise(ADMIN, "你的工作台权限有更新", "新增：聊天", "标题也改，语气亲切一点")
    assert result == {"title": "权限更新啦", "text": "新增：聊天\n有问题找我"}
    assert model.asked[0]["actor"] == "admin" and "语气亲切一点" in model.asked[0]["text"] and "新增：聊天" in model.asked[0]["text"]
    assert client.sent == []
    with pytest.raises(NoticeUnavailable, match="太忙"):
        AccessNotice(client, FakeModel(error=ReviewFailed("模型现在太忙，稍后重试"))).revise(ADMIN, "标题", "正文", "短一点")
    with pytest.raises(NoticeUnavailable, match="没有写完"):
        AccessNotice(client, FakeModel({"change_title": False, "title": "标题", "text": ""})).revise(ADMIN, "标题", "正文", "短一点")


def test_revise_keeps_the_title_unless_asked_to_change_it():
    # 没写要求时，模型就算要改标题也不采用
    model = FakeModel({"change_title": True, "title": "模型改的标题", "text": "新正文"})
    assert AccessNotice(None, model).revise(ADMIN, "欢迎使用 AI小组", "新增：聊天", "  ") == {"title": "欢迎使用 AI小组", "text": "新正文"}
    assert "欢迎使用 AI小组" in model.asked[0]["text"]
    model = FakeModel({"change_title": False, "title": "模型改的标题", "text": "新正文"})
    assert AccessNotice(None, model).revise(ADMIN, "欢迎使用 AI小组", "新增：聊天", "短一点")["title"] == "欢迎使用 AI小组"


class MessagingWeCom(FakeWeCom):
    def __init__(self):
        super().__init__()
        self.messages = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/cgi-bin/message/send":
            assert dict(request.url.params)["access_token"] == "token"
            self.messages.append(json.loads(request.content))
            return httpx.Response(200, json={"errcode": 0, "invaliduser": ""})
        return super().__call__(request)


def test_access_notice_endpoints(tmp_path, monkeypatch):
    fake = MessagingWeCom()
    monkeypatch.setattr(wecom, "TRANSPORT", httpx.MockTransport(fake))
    for name, value in {"HONGHAO_WECOM_CORP_ID": "corp", "HONGHAO_WECOM_AGENT_ID": "1000002",
                        "HONGHAO_WECOM_SECRET": "app-secret", "HONGHAO_PUBLIC_URL": "http://testserver"}.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(ModelClient, "ask", lambda self, actor, instructions, content, name, schema: {"change_title": True, "title": "改好的标题", "text": "改好的正文"})
    settings = Settings.from_data_dir(tmp_path / "notice")
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        staff = store.create_user(username="zhangsan", display_name="章三", department=None, password="Staff-Password-2026")
        before = store.get_user(staff["id"])["scope_levels"]
        plain = store.create_user(username="lisi", display_name="李四", department=None, password="Staff-Password-2026")
        assert client.post("/api/admin/directory/sync", json={}).status_code == 200
        me = client.get("/api/me").json()
        assert client.put(f"/api/users/{staff['id']}/wecom", json={"userid": "zhang"}).status_code == 200
        body = {"title": "你的工作台权限有更新", "text": "新增：聊天"}

        # 没绑定企业微信的管理员不能试发；绑定后只发给自己
        assert client.post("/api/admin/access-notice/test", json=body).status_code == 409
        assert fake.messages == []
        assert client.put(f"/api/users/{me['id']}/wecom", json={"userid": "deng"}).status_code == 200
        assert client.post("/api/admin/access-notice/test", json=body).status_code == 204
        assert fake.messages[-1]["touser"] == "deng" and fake.messages[-1]["textcard"]["title"] == "【测试】你的工作台权限有更新"

        sent = client.post(f"/api/users/{staff['id']}/access-notice", json=body)
        assert sent.status_code == 204, sent.text
        assert fake.messages[-1]["touser"] == "zhang" and fake.messages[-1]["textcard"]["description"] == "新增：聊天"
        assert len(fake.messages) == 2
        assert client.post(f"/api/users/{plain['id']}/access-notice", json=body).status_code == 409
        assert client.post("/api/users/00000000-0000-0000-0000-000000000000/access-notice", json=body).status_code == 404
        assert any(event["action"] == "user.access_notice.sent" for event in client.get("/api/admin/audit-events").json()["items"])

        revised = client.post("/api/admin/access-notice/revise", json={**body, "ask": "标题也改一下"})
        assert revised.status_code == 200 and revised.json() == {"title": "改好的标题", "text": "改好的正文"}
        # 不写要求也能改，标题不动
        revised = client.post("/api/admin/access-notice/revise", json={**body, "ask": ""})
        assert revised.status_code == 200 and revised.json() == {"title": body["title"], "text": "改好的正文"}
        assert len(fake.messages) == 2
        # 发通知不改任何权限
        assert store.get_user(staff["id"])["scope_levels"] == before

    with TestClient(create_app(settings)) as staff_client:
        assert staff_client.post("/api/login", json={"username": "lisi", "password": "Staff-Password-2026"}).status_code == 200
        assert staff_client.post("/api/admin/access-notice/test", json=body).status_code == 403
        assert staff_client.post(f"/api/users/{staff['id']}/access-notice", json=body).status_code == 403
        assert staff_client.post("/api/admin/access-notice/revise", json={**body, "ask": "短一点"}).status_code == 403
    assert len(fake.messages) == 2


def test_limits_match_card_limits():
    assert access_notice.TITLE_LIMIT == wecom.CARD_TITLE_LIMIT and access_notice.TEXT_LIMIT == wecom.CARD_TEXT_LIMIT
