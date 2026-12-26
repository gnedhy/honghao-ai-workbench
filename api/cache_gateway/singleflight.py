"""CACHE03 在途请求合并（single-flight）：相同权限+相同参数请求合并为一次上游执行。

- 合并键必须已包含 permission_scope_hash 与 canonical_params_hash（调用方传入 scope_id 防跨权限合并）。
- 每个等待者通过 asyncio.shield 等待共享任务：单个调用方取消/超时不取消共享上游任务，不波及其他等待者。
- 可配置 cancel_upstream_when_no_waiters：仅当所有等待者都取消时才取消上游任务（引用计数语义）。
- 上游异常不缓存，传播给当前所有等待者后从在途表移除，后续请求可重新发起。
"""
from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from .keys import CacheKey


@dataclass
class _Flight:
    task: asyncio.Task
    waiters: int = 0


@dataclass
class SingleFlightStats:
    started: int = 0
    shared: int = 0
    completed: int = 0
    failed: int = 0
    cancelled_upstream: int = 0


class SingleFlight:
    def __init__(self, *, cancel_upstream_when_no_waiters: bool = True) -> None:
        self._inflight: dict[str, _Flight] = {}
        self._lock = asyncio.Lock()
        self.cancel_upstream_when_no_waiters = cancel_upstream_when_no_waiters
        self.stats = SingleFlightStats()

    def inflight_count(self) -> int:
        return len(self._inflight)

    @staticmethod
    def _validate_cache_key(cache_key: CacheKey) -> None:
        if not isinstance(cache_key, CacheKey):
            raise TypeError("SingleFlight key must be a full CacheKey object (never a bare tool/param string)")
        km = cache_key.key_material
        for req in ("permission_scope_hash", "canonical_params_hash", "snapshot_version"):
            if not km.get(req):
                raise ValueError(f"CacheKey key_material missing {req} for SingleFlight")
        if km.get("scope_mode") == "turn" and not km.get("turn_id"):
            raise ValueError("turn-scoped CacheKey missing turn_id for SingleFlight")

    async def do_for_key(
        self,
        cache_key: CacheKey,
        factory: Callable[[], Awaitable[Any]],
        *,
        timeout: float | None = None,
    ) -> Any:
        """强制以完整 CacheKey.key（已含权限+参数+代际，turn 模式另含 turn_id）为合并键。"""
        self._validate_cache_key(cache_key)
        return await self.do(cache_key.key, factory, timeout=timeout)

    async def do_for_key_with_leader(
        self,
        cache_key: CacheKey,
        factory: Callable[[], Awaitable[Any]],
        *,
        timeout: float | None = None,
    ) -> tuple[Any, bool]:
        """返回 (结果, 是否本组上游发起者)，供网关保证合并组只写一次缓存。"""
        self._validate_cache_key(cache_key)
        return await self._do_impl(cache_key.key, factory, timeout=timeout)

    async def do(
        self,
        key: str,
        factory: Callable[[], Awaitable[Any]],
        *,
        timeout: float | None = None,
    ) -> Any:
        res, _ = await self._do_impl(key, factory, timeout=timeout)
        return res

    async def _do_impl(
        self,
        key: str,
        factory: Callable[[], Awaitable[Any]],
        *,
        timeout: float | None = None,
    ) -> tuple[Any, bool]:
        async with self._lock:
            fl = self._inflight.get(key)
            is_creator = fl is None or fl.task.done()
            if fl is None or fl.task.done():
                task = asyncio.create_task(self._run(key, factory))
                fl = _Flight(task=task, waiters=0)
                self._inflight[key] = fl
                self.stats.started += 1
            else:
                self.stats.shared += 1
            fl.waiters += 1

        try:
            if timeout is not None:
                res = await asyncio.wait_for(asyncio.shield(fl.task), timeout=timeout)
            else:
                res = await asyncio.shield(fl.task)
            return res, is_creator
        finally:
            should_cancel = False
            async with self._lock:
                cur = self._inflight.get(key)
                if cur is fl:
                    fl.waiters -= 1
                    if fl.waiters <= 0 and not fl.task.done() and self.cancel_upstream_when_no_waiters:
                        should_cancel = True
                        self._inflight.pop(key, None)
            if should_cancel:
                fl.task.cancel()
                self.stats.cancelled_upstream += 1

    async def _run(self, key: str, factory: Callable[[], Awaitable[Any]]) -> Any:
        try:
            res = await factory()
            self.stats.completed += 1
            return res
        except asyncio.CancelledError:
            raise
        except Exception:
            self.stats.failed += 1
            raise
        finally:
            # 字典 pop 在事件循环内原子完成；按 task 身份匹配避免误删同 key 的新任务
            cur_task = asyncio.current_task()
            cur3 = self._inflight.get(key)
            if cur3 is not None and cur3.task is cur_task:
                self._inflight.pop(key, None)
