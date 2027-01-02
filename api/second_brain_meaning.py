"""按意思查找：在本机用一个小的中文模型，把文字变成一串数字，意思相近的数字也相近。文字不发到外面，不用显卡。

模型是 bge-small-zh-v1.5（MIT 许可），两个文件放在数据目录或 Python 环境的 models/bge-small-zh-v1.5，不进仓库。没有放、文件不对或出错时，查找退回只按字词。
"""
from __future__ import annotations

import hashlib
import json
import logging
import sys
import threading
import unicodedata
from pathlib import Path
from typing import Any, Iterable

from api.postgres import transaction

NAME = "bge-small-zh-v1.5/2"  # 换模型或换算法时改这里，旧的数字会重算
FOLDER = "models/bge-small-zh-v1.5"
FILES = {
    "model.onnx": "15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc",
    "tokenizer.json": "48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26",
}
ASK = "为这个句子生成表示以用于检索相关文章："  # 模型要求问题前面加这句，知识不加
LONGEST = 512  # 模型一次最多看这么多字，后面的只按字词找
BATCH, ROUND = 16, 320
log = logging.getLogger(__name__)
_loaded: dict[str, "Meaning | None"] = {}
_lock = threading.Lock()


class Words:
    """BERT 的分词：汉字逐个，英文和数字拆成词表里有的最长一段。"""

    def __init__(self, vocab: dict[str, int]) -> None:
        self.vocab = vocab

    def ids(self, text: str) -> list[int]:
        pieces, word = [], ""
        for char in text.lower() + " ":
            kind = unicodedata.category(char)
            if char in "\t\n\r" or kind == "Zs":
                alone = ""
            elif kind[0] == "C" or char == "\ufffd":
                continue
            elif kind[0] == "P" or "!" <= char <= "~" and not char.isalnum() or _han(char):
                alone = char
            else:
                word += char
                continue
            if word:
                pieces += self._split(word)
                word = ""
            if alone:
                pieces.append(self.vocab.get(alone, self.vocab["[UNK]"]))
        return [self.vocab["[CLS]"], *pieces[:LONGEST - 2], self.vocab["[SEP]"]]

    def _split(self, word: str) -> list[int]:
        found, start = [], 0
        while start < len(word) <= 100:
            end = next((end for end in range(len(word), start, -1) if ("##" if start else "") + word[start:end] in self.vocab), None)
            if end is None:
                return [self.vocab["[UNK]"]]
            found.append(self.vocab[("##" if start else "") + word[start:end]])
            start = end
        return found or [self.vocab["[UNK]"]]


def _han(char: str) -> bool:
    code = ord(char)
    return 0x4E00 <= code <= 0x9FFF or 0x3400 <= code <= 0x4DBF or 0x20000 <= code <= 0x2CEAF or 0xF900 <= code <= 0xFAFF or 0x2F800 <= code <= 0x2FA1F


class Meaning:
    def __init__(self, folder: Path) -> None:
        import numpy
        import onnxruntime

        for name, wanted in FILES.items():
            if hashlib.sha256((folder / name).read_bytes()).hexdigest() != wanted:
                raise ValueError(f"{name} 和登记的不一致")
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads, options.enable_cpu_mem_arena = 2, False  # 只占两个核，用完就还内存
        self.np = numpy
        self.words = Words(json.loads((folder / "tokenizer.json").read_text(encoding="utf-8"))["model"]["vocab"])
        self.session = onnxruntime.InferenceSession(str(folder / "model.onnx"), options, providers=["CPUExecutionProvider"])

    def vectors(self, texts: list[str]):
        np, found = self.np, []
        for start in range(0, len(texts), BATCH):
            ids = [self.words.ids(text) for text in texts[start:start + BATCH]]
            width = max(map(len, ids))
            tokens = np.array([row + [0] * (width - len(row)) for row in ids], np.int64)
            mask = np.array([[1] * len(row) + [0] * (width - len(row)) for row in ids], np.int64)
            rows = self.session.run(None, {"input_ids": tokens, "attention_mask": mask, "token_type_ids": np.zeros_like(tokens)})[0][:, 0]
            found.append(rows / np.linalg.norm(rows, axis=1, keepdims=True))
        return np.concatenate(found).astype(np.float32)

    def near(self, db, items: list[dict[str, Any]], question: str) -> dict[str, float]:
        """每条和问题有多近，1 是一样。items 是已经按权限筛过的，只取这些的数字。"""
        now = {item["id"]: item["version"] for item in items}
        known = {item_id: vector for item_id, version, vector in db.execute("SELECT item_id,version,vector FROM second_brain_vectors WHERE item_id=ANY(%s) AND model=%s", (list(now), NAME)).fetchall()
                 if now[item_id] == version}
        fresh = [item for item in items if item["id"] not in known][:BATCH * 2]  # 刚写进去、后台还没算到的，当场算
        rows = self.vectors([ASK + question, *(text(item) for item in fresh)])
        ids = [*known, *(item["id"] for item in fresh)]
        if not ids:
            return {}
        table = self.np.concatenate([self.np.frombuffer(b"".join(map(bytes, known.values())), self.np.float32).reshape(-1, rows.shape[1]), rows[1:]])
        return dict(zip(ids, (table * rows[0]).sum(axis=1).tolist()))  # 不用 @：它会让数学库给每个核占一块内存


def text(item: dict[str, Any]) -> str:
    return f"{item['title']}。{item['body']}"


def load_model(data_dir: Path | None) -> Meaning | None:
    """第一次用时载入，之后一直用同一个。没有放文件的，放进去以后要重启。"""
    if data_dir is None:
        return None
    folder = Path(data_dir) / FOLDER
    if not folder.is_dir():  # 也可以和服务装在同一个 Python 环境里
        folder = Path(sys.prefix) / FOLDER
    with _lock:
        if str(folder) not in _loaded:
            try:
                _loaded[str(folder)] = Meaning(folder)
            except Exception as error:
                log.warning("Second brain meaning search is off, using words only: %s", type(error).__name__)
                _loaded[str(folder)] = None
        return _loaded[str(folder)]


def nearness(data_dir: Path | None, db, items: Iterable[dict[str, Any]], question: str) -> dict[str, float]:
    """出任何问题都返回空，查找照样按字词进行。"""
    items = list(items)
    model = load_model(data_dir) if items else None
    if model is None:
        return {}
    try:
        with db.transaction():
            return model.near(db, items, question)
    except Exception:
        log.exception("Second brain meaning search failed, using words only")
        return {}


def catch_up(url: str, data_dir: Path | None) -> int:
    """给新写的和改过的知识补上数字。算的时候不占写入锁。"""
    with transaction(url) as db:
        rows = db.execute("""SELECT i.id,i.version,v.title,v.body FROM second_brain_items i JOIN second_brain_versions v ON v.item_id=i.id AND v.version=i.version
            LEFT JOIN second_brain_vectors n ON n.item_id=i.id AND n.version=i.version AND n.model=%s
            WHERE n.item_id IS NULL AND v.status<>'stopped' ORDER BY i._order LIMIT %s""", (NAME, ROUND)).fetchall()
    model = load_model(data_dir) if rows else None
    if model is None:
        return 0
    vectors = model.vectors([text({"title": row[2], "body": row[3]}) for row in rows])
    with transaction(url, write=True) as db:
        for (item_id, version, *_), vector in zip(rows, vectors):  # 算的这会儿被删掉的跳过
            db.execute("""INSERT INTO second_brain_vectors(item_id,version,model,vector) SELECT id,%s,%s,%s FROM second_brain_items WHERE id=%s
                ON CONFLICT(item_id) DO UPDATE SET version=excluded.version,model=excluded.model,vector=excluded.vector""", (version, NAME, vector.tobytes(), item_id))
    return len(rows)
