"""CACHE03 single-flight 取消/超时隔离与 CACHE02 Wiki 版本一致性测试。"""
import asyncio
from pathlib import Path

import pytest

from api.cache_gateway.singleflight import SingleFlight
from api.cache_gateway.wiki import WikiReadInconsistentError, WikiVersionedReader, atomic_write_text, sha256_bytes


def test_sf_concurrent_identical_requests_merged():
    async def main():
        sf = SingleFlight()
        calls = 0

        async def factory():
            nonlocal calls
            calls += 1
            await asyncio.sleep(0.03)
            return {"v": 1}

        res = await asyncio.gather(*[sf.do("scopeA|params1", factory) for _ in range(5)])
        assert all(r == {"v": 1} for r in res)
        assert calls == 1 and sf.stats.started == 1 and sf.stats.shared == 4
        assert sf.inflight_count() == 0
    asyncio.run(main())


def test_sf_different_permission_scope_not_merged():
    async def main():
        sf = SingleFlight()
        calls = 0

        async def factory(tag):
            nonlocal calls
            calls += 1
            await asyncio.sleep(0.01)
            return tag

        r = await asyncio.gather(sf.do("permA|p", lambda: factory("A")),
                                 sf.do("permB|p", lambda: factory("B")))
        assert set(r) == {"A", "B"} and calls == 2 and sf.stats.started == 2
    asyncio.run(main())


def test_sf_one_waiter_cancel_does_not_kill_others():
    async def main():
        sf = SingleFlight()
        calls = 0

        async def factory():
            nonlocal calls
            calls += 1
            await asyncio.sleep(0.05)
            return "shared_result"

        t1 = asyncio.create_task(sf.do("k1", factory))
        t2 = asyncio.create_task(sf.do("k1", factory))
        await asyncio.sleep(0.005)  # 两个等待者均已进入
        t1.cancel()
        with pytest.raises(asyncio.CancelledError):
            await t1
        r2 = await t2  # 第二个等待者不受 t1 取消影响
        assert r2 == "shared_result" and calls == 1 and sf.stats.cancelled_upstream == 0
        assert sf.inflight_count() == 0
    asyncio.run(main())


def test_sf_all_waiters_cancel_cleans_and_next_call_fresh():
    async def main():
        sf = SingleFlight(cancel_upstream_when_no_waiters=True)
        started_event = asyncio.Event()
        cancelled_flag = []

        async def factory():
            started_event.set()
            try:
                await asyncio.sleep(5)
            except asyncio.CancelledError:
                cancelled_flag.append(True)
                raise
            return "never"

        t1 = asyncio.create_task(sf.do("k2", factory))
        t2 = asyncio.create_task(sf.do("k2", factory))
        await started_event.wait()
        await asyncio.sleep(0.005)
        t1.cancel()
        t2.cancel()
        for t in (t1, t2):
            with pytest.raises(asyncio.CancelledError):
                await t
        await asyncio.sleep(0.01)
        assert sf.inflight_count() == 0 and sf.stats.cancelled_upstream == 1
        # 后续新请求可正常发起
        r = await sf.do("k2", lambda: asyncio.sleep(0.001, result="fresh"))
        assert r == "fresh"
    asyncio.run(main())


def test_sf_waiter_timeout_isolated_and_upstream_continues_for_others():
    async def main():
        sf = SingleFlight()
        calls = 0

        async def factory():
            nonlocal calls
            calls += 1
            await asyncio.sleep(0.05)
            return 99

        async def impatient():
            with pytest.raises(asyncio.TimeoutError):
                await sf.do("k3", factory, timeout=0.01)

        t1 = asyncio.create_task(impatient())
        await asyncio.sleep(0.002)
        t2 = asyncio.create_task(sf.do("k3", factory, timeout=1.0))
        await asyncio.gather(t1, t2)
        assert sf.stats.started == 1 and calls == 1
    asyncio.run(main())


def test_sf_errors_propagate_and_never_cached():
    async def main():
        sf = SingleFlight()
        attempts = 0

        async def failing():
            nonlocal attempts
            attempts += 1
            await asyncio.sleep(0.01)
            raise ValueError("upstream boom")

        res = await asyncio.gather(sf.do("ke", failing), sf.do("ke", failing), return_exceptions=True)
        assert all(isinstance(r, ValueError) for r in res) and attempts == 1
        assert sf.inflight_count() == 0
        ok = await sf.do("ke", lambda: asyncio.sleep(0, result="recovered"))
        assert ok == "recovered" and attempts == 1
    asyncio.run(main())


def test_wiki_atomic_write_and_sha_bound_reader(tmp_path: Path):
    topic_dir = tmp_path
    atomic_write_text(topic_dir / "product.md", "第一版口径")
    reader = WikiVersionedReader(topic_dir, instructions_wiki_version=sha256_bytes("第一版口径".encode())[:8])
    d1 = reader.read_verified("产品分析", "product.md")
    assert d1.content == "第一版口径" and d1.snapshot_drift is False

    # 进程启动后磁盘文件被覆盖（模拟 17:39 落盘），reader 立即读到新 sha 且标记与内存 instructions 漂移
    atomic_write_text(topic_dir / "product.md", "第二版口径（新）")
    d2 = reader.read_verified("产品分析", "product.md")
    assert d2.file_sha != d1.file_sha and d2.content == "第二版口径（新）"
    assert d2.snapshot_drift is True
    assert d2.instructions_wiki_version == sha256_bytes("第一版口径".encode())[:8]


def test_wiki_mid_write_inconsistency_detected_and_never_cached(tmp_path: Path, monkeypatch):
    p = tmp_path / "topic.md"
    p.write_text("版本A内容", encoding="utf-8")
    reader = WikiVersionedReader(tmp_path)
    real_read = Path.read_bytes
    state = {"n": 0}

    def flaky_read(self):
        state["n"] += 1
        # 第 1 次读到 A，第 2 次读到被半写/覆盖的 B；随后重试两次也持续读到不一致直到第 3 次外部写完
        if state["n"] == 1:
            return real_read(self)
        if state["n"] == 2:
            self.write_text("版本B新内容", encoding="utf-8")
            return real_read(self)
        return real_read(self)

    monkeypatch.setattr(Path, "read_bytes", flaky_read)
    # max_attempts=1 时第一次校验就发现 sha 前后不一致并抛错，绝不返回半写内容
    with pytest.raises(WikiReadInconsistentError):
        reader.read_verified("产品分析", "topic.md", max_attempts=1)


def test_wiki_unknown_file_and_path_escape_rejected(tmp_path: Path):
    sub = tmp_path / "sub"
    sub.mkdir()
    reader = WikiVersionedReader(sub)
    (tmp_path / "secret.md").write_text("x")
    with pytest.raises(FileNotFoundError):
        reader.read_verified("t", "../secret.md")
    with pytest.raises(FileNotFoundError):
        reader.read_verified("t", "missing.md")
