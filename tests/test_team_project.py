"""团队项目页：共用的说明谁能写、资料谁能传能删，以及聊天时 AI 看到什么。"""
import uuid

import pytest

from api.postgres import transaction
from tests.helpers import authenticated_client
from tests.test_work_management import BASE, save, settings, staff, task, user_id


@pytest.fixture
def place(tmp_path):
    """一个项目：boss 负责，worker 有一件任务，mate 同组没有任务，outsider 在别的部门。"""
    config = settings(tmp_path)
    config.module_modes.update(chat="active", library="active")
    with authenticated_client(config) as admin:
        people = {"boss": staff(admin, config, "boss", 3, "一组", "一组"), "worker": staff(admin, config, "worker", 2, "一组"),
                  "mate": staff(admin, config, "mate", 2, "一组"), "outsider": staff(admin, config, "outsider", 2, "售后部")}
        with transaction(config.database_url, write=True) as db:
            db.execute("UPDATE identity_users SET ai_enabled=1")
        for client in people.values():
            client.app.state.database = admin.app.state.database
        made = people["boss"].post(f"{BASE}/projects", json={"name": "仓储改造", "start": "2026-12-07", "end": "2026-12-31"}).json()["projects"][0]
        done = save(people["worker"], [task(title="问清货架尺寸", project_id=made["id"], start="2026-12-08", due="2026-12-10", tags=[])])
        assert done.status_code == 200, done.text
        yield config, admin, made["id"], people


def page(client, project):
    found = client.get(f"{BASE}/projects/{project}/page")
    assert found.status_code == 200, found.text
    return found.json()


def brief(config, admin, client, project, **options):
    """这个人在项目里开一段聊天，AI 收到的说明和项目情况。"""
    mine = client.post(f"/api/projects/team/{project}", json={}).json()
    chat = client.post("/api/conversations", json={"title": "问进度", "project_id": mine["id"]}).json()
    from api.team_project import TeamProjects
    from api.work_management import WorkManagementStore
    store = TeamProjects(WorkManagementStore(config.database_url, config.data_dir))
    run = {"id": str(uuid.uuid4()), "owner_id": user_id(client), "conversation_id": chat["id"]}
    with transaction(config.database_url) as db:
        said = store.instructions(db, user_id(client), project, "仓储改造")
    return said, *store.brief(run, **{"known": False, "library": True, **options})


def test_note_is_written_by_the_lead_and_those_they_add(place):
    config, admin, project, people = place
    boss, worker, mate, outsider = people.values()
    url = f"{BASE}/projects/{project}"
    assert (page(boss, project)["can_write"], page(boss, project)["leads"], page(worker, project)["can_write"]) == (True, True, False)
    saved = boss.put(f"{url}/note", json={"revision": 0, "note": "金额一律写含税价。"})
    assert saved.status_code == 200 and saved.json()["note"] | {"at": None} == {"text": "金额一律写含税价。", "revision": 1, "by": "你", "at": None}
    # 其他人看得到、改不了；别的部门看不到。
    assert page(worker, project)["note"]["text"] == "金额一律写含税价。" and page(worker, project)["members"] == []
    assert worker.put(f"{url}/note", json={"revision": 1, "note": "改掉"}).status_code == 403
    assert outsider.get(f"{url}/page").status_code == outsider.put(f"{url}/note", json={"revision": 1, "note": ""}).status_code == 422
    # 只有负责人能加人，而且只能加在项目里有任务的人。
    key = user_id(worker)
    assert worker.put(f"{url}/writers", json={"user_ids": [key]}).status_code == 403
    assert boss.put(f"{url}/writers", json={"user_ids": [user_id(mate)]}).status_code == 422
    added = boss.put(f"{url}/writers", json={"user_ids": [key]})
    assert [(item["id"], item["writes"]) for item in added.json()["members"]] == [(key, True)]
    assert worker.put(f"{url}/note", json={"revision": 1, "note": "金额写含税价，日期写全。"}).status_code == 200
    # 拿旧的一份再存会被拒绝；加进来的人不能再加别人；撤掉以后就不能写了。
    assert boss.put(f"{url}/note", json={"revision": 1, "note": "旧的"}).status_code == 409
    assert worker.put(f"{url}/writers", json={"user_ids": []}).status_code == 403
    assert boss.put(f"{url}/writers", json={"user_ids": []}).status_code == 200
    assert worker.put(f"{url}/note", json={"revision": 2, "note": "再改"}).status_code == 403


def test_files_follow_who_added_them(place):
    config, admin, project, people = place
    boss, worker, mate, outsider = people.values()
    url = f"{BASE}/projects/{project}/files"
    add = lambda client, name="要求.txt": client.put(url, params={"filename": name}, content="货架高两米四".encode())
    assert [page(client, project)["can_add"] for client in (boss, worker, mate)] == [True, True, False]
    assert add(mate).status_code == 403 and add(outsider).status_code == 422 and add(boss, "坏.exe").status_code == 422
    mine, theirs = add(worker).json()["files"][0], add(boss, "预算.txt").json()["files"][0]
    # 看得到项目的都能看能下载；删只能删自己传的，负责人都能删。
    seen = {item["name"]: item for item in page(mate, project)["files"]}
    assert set(seen) == {"要求.txt", "预算.txt"} and not any(item["can_delete"] for item in seen.values())
    assert mate.get(f"{url}/{mine['id']}", params={"download": True}).content.decode() == "货架高两米四"
    assert mate.get(f"{url}/{mine['id']}/preview").status_code == 200 and outsider.get(f"{url}/{mine['id']}").status_code == 422
    assert worker.delete(f"{url}/{theirs['id']}").status_code == 403
    assert [item["name"] for item in boss.delete(f"{url}/{mine['id']}").json()["files"]] == ["预算.txt"]
    assert worker.get(f"{url}/{mine['id']}").status_code == 403
    assert len(boss.post(f"{url}/{mine['id']}/restore").json()["files"]) == 2
    # 任务里用上的附件自动列出来，在这里不能删。
    sent = worker.put(f"{BASE}/tasks/wm-1/files", params={"filename": "尺寸.txt"}, content=b"ok").json()
    assert "尺寸.txt" not in {item["name"] for item in page(boss, project)["files"]}
    assert save(worker, [task(title="问清货架尺寸", project_id=project, start="2026-12-08", due="2026-12-10", tags=[], files=[sent["id"]], revision=1)], [{"id": "wm-1", "revision": 1}]).status_code == 200
    given = next(item for item in page(boss, project)["files"] if item["name"] == "尺寸.txt")
    assert given["task"]["title"] == "问清货架尺寸" and given["can_delete"] is False
    assert boss.delete(f"{url}/{given['id']}").status_code == 422


def test_chats_in_the_project_know_the_note_tasks_and_files(place):
    config, admin, project, people = place
    boss, worker, mate, outsider = people.values()
    boss.put(f"{BASE}/projects/{project}/note", json={"revision": 0, "note": "金额一律写含税价。"})
    said, text, filed = brief(config, admin, worker, project)
    assert "金额一律写含税价。" in said and "问清货架尺寸" in text and "用户本人" in text and '"超期": true' in text and filed is False
    boss.put(f"{BASE}/projects/{project}/files", params={"filename": "要求.txt"}, content="货架高两米四".encode())
    said, text, filed = brief(config, admin, worker, project)
    assert "货架高两米四" in text and filed is True
    # 没开资料库的只知道有哪些资料；没有任务的同组人看不到别人的任务。
    _, text, filed = brief(config, admin, worker, project, library=False)
    assert "要求.txt" in text and "货架高两米四" not in text and filed is False
    assert "问清货架尺寸" not in brief(config, admin, mate, project)[1]
    # 交代工作时资料放进工作目录。
    inputs = config.data_dir / "inputs-check"
    inputs.mkdir()
    assert "inputs/" in brief(config, admin, worker, project, inputs=inputs)[1] and len([*inputs.iterdir()]) == 1


def test_latest_note_reaches_everyone_and_old_chats(place):
    config, admin, project, people = place
    boss, worker = people["boss"], people["worker"]
    mine = worker.post(f"/api/projects/team/{project}", json={}).json()
    boss.put(f"{BASE}/projects/{project}/note", json={"revision": 0, "note": "称呼客户用贵司。"})
    from api.personalization import PersonalizationStore
    from api.team_project import TeamProjects
    from api.work_management import WorkManagementStore
    store = PersonalizationStore(config.database_url, config.data_dir)
    store.team_instructions = TeamProjects(WorkManagementStore(config.database_url, config.data_dir)).instructions
    with transaction(config.database_url, write=True) as db:
        store.snapshot(actor_id=user_id(worker), mode="chat", project_id=mine["id"], connection=db)
    seen = worker.get(f"/api/projects/{mine['id']}/instructions").json()
    assert "称呼客户用贵司。" in seen["content"]
    # 说明是共用的一份，不能从自己这边改。
    assert worker.put(f"/api/projects/{mine['id']}/instructions", json={"revision": seen["revision"], "content": "自己改"}).status_code in (403, 404)
