"""更新日志里的「通知同事」：选人按通讯录和权限现算，发一次只发一遍，没发成不留记录，铃铛里只有收到的人看得到。姓名都是虚构的。"""
from uuid import uuid4

import pytest

from api import main
from api.airesults_review import ModelClient, ReviewFailed
from api.postgres import transaction
from api.update_notice import UpdateNotice
from api.wecom import WeComError
from tests.helpers import authenticated_client
from tests.test_notices import bell, mark
from tests.test_work_management import settings, staff, user_id

PATH = "/api/admin/update-notices"


class Client:
    config = type("Config", (), {"public_url": "https://ai.example.com"})()

    def __init__(self):
        self.sent, self.invalid, self.error = [], [], None

    def send_card(self, title, text, url, *, button, userids):
        if self.error:
            raise self.error
        self.sent.append({"title": title, "url": url, "button": button, "userids": userids})
        return self.invalid


@pytest.fixture
def site(tmp_path, monkeypatch):
    client, config = Client(), settings(tmp_path)
    monkeypatch.setattr(main, "UpdateNotice", lambda url, _, *rest: UpdateNotice(url, client, *rest))
    with authenticated_client(config) as admin:
        lin, chen = staff(admin, config, "lin", 2, "一组"), staff(admin, config, "chen", 2, "二组")
        with transaction(config.database_url, write=True) as db:
            db.execute("INSERT INTO organization_departments (id,name,wecom_id) VALUES ('top','制造中心',901)")
            db.execute("INSERT INTO organization_departments (id,name,parent_id,wecom_id) VALUES ('sub','包装组','top',902)")
            db.execute("INSERT INTO wecom_members (userid,name,department_ids,main_department_id) VALUES ('w-lin','林一','{902}',902),('w-new','新同事','{901}',901)")
            db.execute("UPDATE identity_users SET wecom_userid='w-lin' WHERE id=%s", (user_id(lin),))
        for person in (admin, lin, chen):
            assert bell(person) == []
        yield config, client, admin, lin, chen


def body(**scope):
    return {"id": str(uuid4()), "day": "2027-01-02", "title": " 搭子更新了 ", "text": "主页一句话就能开始", **scope}


def test_only_admins_see_who_can_receive(site):
    config, _, admin, lin, _ = site
    assert lin.get(PATH).status_code == 403 and lin.post(PATH, json=body(everyone=True)).status_code == 403
    desk = admin.get(PATH).json()
    people = {row["name"]: row for row in desk["people"]}
    assert people["林一"]["id"] == "w-lin" and set(people["林一"]["departments"]) == {"top", "sub"} and "todo" in people["林一"]["features"]
    assert people["新同事"]["features"] == [] and people["chen"]["id"].startswith("user:") and "lin" not in people
    assert desk["can_send"] and desk["sent"] == [] and {"id": "todo", "name": "待办"} in desk["features"]
    config.workbench_modes["airesults"] = "off"
    assert "airesults" not in [row["id"] for row in admin.get(PATH).json()["features"]]


def test_a_notice_goes_once_to_the_chosen_people_and_their_bell(site):
    _, client, admin, lin, chen = site
    sent = body(departments=["top"])
    assert admin.post(PATH, json=sent).json() == {"people": 2, "missed": []}
    assert client.sent == [{"title": "搭子更新了", "url": "https://ai.example.com/?go=updates&day=2027-01-02", "button": "看更新", "userids": ["w-lin", "w-new"]}]
    assert admin.post(PATH, json=sent).json()["people"] == 2 and len(client.sent) == 1  # 没等到回应再点一次
    [told] = bell(lin)
    assert told["kind"] == "update" and told["text"] == "搭子更新了" and told["target"] == {"day": "2027-01-02"} and not told["todo"]
    assert mark(lin, [told])[0]["seen"] and bell(chen) == bell(admin) == []

    # 没绑定企业微信的人只在铃铛里收到
    client.invalid = ["w-lin"]
    assert admin.post(PATH, json=body(features=["todo"])).json()["missed"] == ["林一"]
    assert len(bell(chen)) == 1 and client.sent[-1]["userids"] == ["w-lin"]
    log = admin.get(PATH).json()["sent"]
    assert [row["audience"] for row in log] == ["能用待办的人", "制造中心"] and log[0]["missed"] == ["林一"]


def test_nothing_is_kept_when_it_cannot_be_sent(site):
    _, client, admin, lin, _ = site
    assert admin.post(PATH, json=body()).status_code == 422
    assert admin.post(PATH, json=body(people=["w-gone"])).status_code == 422
    assert admin.post(PATH, json={**body(everyone=True), "text": "  "}).status_code == 422
    client.error = WeComError("企业微信现在连不上")
    refused = admin.post(PATH, json=body(everyone=True))
    assert refused.status_code == 409 and refused.json()["detail"] == "企业微信现在连不上"
    assert admin.get(PATH).json()["sent"] == [] and bell(lin) == []


def test_trying_goes_only_to_the_admin_and_leaves_no_record(site):
    config, client, admin, _, _ = site
    card = {key: value for key, value in body().items() if key != "id"}
    assert admin.post(f"{PATH}/test", json=card).status_code == 409
    with transaction(config.database_url, write=True) as db:
        db.execute("UPDATE identity_users SET wecom_userid='w-boss' WHERE id=%s", (user_id(admin),))
    assert admin.post(f"{PATH}/test", json=card).status_code == 204
    assert client.sent[0]["userids"] == ["w-boss"] and client.sent[0]["title"] == "【测试】搭子更新了" and admin.get(PATH).json()["sent"] == []


def test_ai_writes_the_first_version(site, monkeypatch):
    _, client, admin, _, _ = site
    asked = []
    monkeypatch.setattr(ModelClient, "ask", lambda self, actor, prompt, content, name, schema: asked.append(content[0]["text"]) or {"title": " 更好用了 ", "text": "一句话就能开始"})
    assert admin.post(f"{PATH}/draft", json={"updates": "主页\n- 一句话开始"}).json() == {"title": "更好用了", "text": "一句话就能开始"}
    assert "一句话开始" in asked[0] and client.sent == []

    def broken(*_args):
        raise ReviewFailed("AI 现在忙")
    monkeypatch.setattr(ModelClient, "ask", broken)
    assert admin.post(f"{PATH}/draft", json={"updates": "主页"}).status_code == 409
