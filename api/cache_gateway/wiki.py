"""CACHE02 Wiki 专题版本缓存辅助：原子读取 + 前后 sha 一致性校验 + sha 绑定命名空间。

线上 crm_read_topic 每次实时 open(path).read()，若外部写入器非原子覆盖，可能读到半写文本。
原型读取器：
1. 读前 stat + 读全文 + 读后 stat/sha 复核（默认两次 sha 一致才返回，否则抛 WikiReadInconsistentError，
   缓存层对该异常不缓存、可立即重读一次或直通上游最新读取）；
2. 缓存键 namespace 直接绑定 topic_file_sha，文件内容变化即自然换 key；
3. 配套披露 instructions 内存版本 sha（进程启动时 load_wiki 固定）与磁盘 sha 的漂移标记，避免把
   磁盘新文本与 instructions 旧文本当作「同一快照」而不披露（P1-05）。
"""
from __future__ import annotations

import hashlib
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Callable


class WikiReadInconsistentError(RuntimeError):
    """读取前后文件 sha 不一致，疑似并发覆盖/半写状态。"""


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@dataclass(frozen=True)
class WikiDocument:
    topic: str
    content: str
    file_sha: str
    disk_wiki_version: str  # 与 load_wiki 一致的 text.strip() 后 sha256 前 8 位
    instructions_wiki_version: str | None
    snapshot_drift: bool


class WikiVersionedReader:
    def __init__(self, topic_dir: str | Path, instructions_wiki_version: str | None = None) -> None:
        self.topic_dir = Path(topic_dir)
        self.instructions_wiki_version = instructions_wiki_version

    def read_verified(self, topic: str, filename: str, *, max_attempts: int = 2) -> WikiDocument:
        path = self.topic_dir / filename
        if not path.is_file() or path.parent.resolve() != self.topic_dir.resolve():
            raise FileNotFoundError(f"unknown topic file for {topic!r}")
        last_err: Exception | None = None
        for _ in range(max(1, max_attempts)):
            try:
                raw1 = path.read_bytes()
                st1 = path.stat()
                raw2 = path.read_bytes()
                st2 = path.stat()
                h1 = sha256_bytes(raw1)
                h2 = sha256_bytes(raw2)
                if h1 != h2 or st1.st_mtime_ns != st2.st_mtime_ns or st1.st_size != st2.st_size:
                    raise WikiReadInconsistentError(f"wiki file changed during read: {filename}")
                text = raw1.decode("utf-8")
                ver = sha256_bytes(text.strip().encode("utf-8"))[:8]
                drift = (
                    self.instructions_wiki_version is not None
                    and ver != self.instructions_wiki_version
                )
                return WikiDocument(
                    topic=topic,
                    content=text,
                    file_sha=h1,
                    disk_wiki_version=ver,
                    instructions_wiki_version=self.instructions_wiki_version,
                    snapshot_drift=drift,
                )
            except WikiReadInconsistentError as e:
                last_err = e
        raise last_err  # type: ignore[misc]


def atomic_write_text(path: str | Path, content: str, *, encoding: str = "utf-8") -> None:
    """供写入侧调用的参考实现（原型不在生产调用）：临时文件 + os.replace 原子替换。"""
    p = Path(path)
    tmp = p.with_name(p.name + f".tmp.{os.getpid()}")
    tmp.write_text(content, encoding=encoding)
    os.replace(tmp, p)
