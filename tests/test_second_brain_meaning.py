"""按意思查找。模型文件不进仓库，这里用假模型：同一件事的几种说法给同一个方向。"""
from types import SimpleNamespace

import numpy as np
import pytest

from api import second_brain_chat as brain_chat, second_brain_meaning as meaning
from api.postgres import transaction
from api.second_brain import SecondBrain, rank
from tests.test_second_brain import world  # noqa: F401

SAME = (("访客", "外面的师傅"), ("寄样", "快递样板"), ("停机", "关设备"))


class Fake(meaning.Meaning):
    def __init__(self):
        self.np, self.asked = np, []

    def vectors(self, texts):
        self.asked.append(list(texts))
        rows = np.array([[float(any(word in text for word in group)) for group in SAME] + [.2] for text in texts], np.float32)
        return rows / np.linalg.norm(rows, axis=1, keepdims=True)


@pytest.fixture
def fake(monkeypatch):
    model = Fake()
    monkeypatch.setattr(meaning, "load_model", lambda data_dir: data_dir and model)
    return model


def test_finds_by_meaning_only_within_what_the_person_may_see(world, fake, tmp_path):
    url, brain, ids = world
    mine = brain.put(ids["alead"], layer="department", title="访客进厂", body="先在门卫领牌")
    brain.put(ids["alead"], layer="department", title="寄样", body="先登记")
    assert brain.search(ids["a1"], "外面的师傅要办什么") == []  # 只按字词找不到
    assert [row["id"] for row in brain.search(ids["a1"], "外面的师傅要办什么", data_dir=tmp_path)] == [mine["id"]]
    seen = len(fake.asked)
    assert brain.search(ids["b1"], "外面的师傅要办什么", data_dir=tmp_path) == []
    assert not any("门卫" in text for texts in fake.asked[seen:] for text in texts)
    runtime = SimpleNamespace(settings=SimpleNamespace(database_url=url, data_dir=tmp_path, module_modes={"knowledge": "active"}))
    ok, told, found, shared = brain_chat.execute(runtime, {"owner_id": ids["a1"]}, {"question": "外面的师傅要办什么"})
    assert ok and shared and [row["id"] for row in found] == [mine["id"]] and "门卫" in told


def test_numbers_follow_the_current_version(world, fake, tmp_path):
    url, brain, ids = world
    item = brain.put(ids["alead"], layer="department", title="访客进厂", body="先在门卫领牌")
    assert meaning.catch_up(url, tmp_path) == 1 and meaning.catch_up(url, tmp_path) == 0
    fake.asked.clear()
    assert brain.search(ids["a1"], "外面的师傅", data_dir=tmp_path) and len(fake.asked[0]) == 1  # 存过的不再算
    brain.edit(ids["alead"], item["id"], item["version"], title="停机", body="先拍急停")
    assert brain.search(ids["a1"], "外面的师傅", data_dir=tmp_path) == []  # 旧说法的数字不能再用
    assert brain.search(ids["a1"], "关设备", data_dir=tmp_path)
    assert meaning.catch_up(url, tmp_path) == 1
    with transaction(url) as db:
        assert db.execute("SELECT item_id,version FROM second_brain_vectors").fetchall() == [(item["id"], item["version"] + 1)]


def test_broken_or_missing_model_falls_back_to_words(world, tmp_path, monkeypatch):
    url, brain, ids = world
    brain.put(ids["alead"], layer="department", title="寄样", body="样品寄出前先登记")
    assert brain.search(ids["a1"], "样品登记", data_dir=tmp_path) and meaning.catch_up(url, tmp_path) == 0  # 没放模型
    # 数据目录里没有时，找 Python 环境里的那份
    used = []
    with monkeypatch.context() as patch:
        patch.setattr(meaning.sys, "prefix", str(tmp_path / "env"))
        patch.setattr(meaning, "Meaning", lambda found: used.append(found) or "model")
        (tmp_path / "env" / meaning.FOLDER).mkdir(parents=True)
        assert meaning.load_model(tmp_path / "empty") == "model" and used == [tmp_path / "env" / meaning.FOLDER]
    folder = tmp_path / "other" / meaning.FOLDER
    folder.mkdir(parents=True)
    for name in meaning.FILES:
        (folder / name).write_bytes(b"wrong")
    assert meaning.load_model(tmp_path / "other") is None  # 文件不对

    class Broken(Fake):
        def near(self, db, items, question):
            db.execute("SELECT * FROM no_such_table")

    monkeypatch.setattr(meaning, "load_model", lambda data_dir: Broken())
    assert brain.search(ids["a1"], "样品登记", data_dir=tmp_path)


def test_rank_keeps_exact_model_numbers_and_drops_far_ones():
    item = lambda name, body: {"id": name, "title": name, "topic": "", "body": body, "status": "ai", "layer": "company"}
    items = [item("型号", "HB6 换规格要签字"), item("近", "首件送检"), item("远", "换班打扫地面")]
    found = rank(items, "HB6 换规格", near={"型号": .2, "近": .7, "远": .3})
    assert {row["id"] for row in found} == {"型号", "近"}


def test_words_split_like_the_model_expects():
    vocab = {word: number for number, word in enumerate(["[PAD]", "[UNK]", "[CLS]", "[SEP]", "冷", "库", "-", "18", "度", "hb", "##6"])}
    assert meaning.Words(vocab).ids("冷库 -18度，HB6 xyz") == [2, 4, 5, 6, 7, 8, 1, 9, 10, 1, 3]
    assert len(meaning.Words(vocab).ids("冷" * 900)) == meaning.LONGEST
