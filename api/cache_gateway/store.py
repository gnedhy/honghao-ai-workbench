"""CACHE07 缓存存储、generation 失效时钟、防脏写回填令牌与 fail-open/fail-closed 网关包装。"""
from __future__ import annotations

import hashlib
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Sequence

from .keys import CacheKey, CacheKeyBuilder, PermissionScopeFingerprint
from .policy import (
    CacheConfig,
    CacheabilityDecision,
    check_cacheability,
    clone_cached_value,
)

GLOBAL_DATASET = "__global__"


class GenerationClock:
    """数据源 generation 时钟：增量/全量同步批次完成、视图刷新后 bump 对应 dataset。

    生产实现应将计数持久化在共享存储（如 Redis INCR 或 DB 单行版本表），多实例原子递增；
    原型用进程内锁保护计数语义，单测/回放用 advance_to 模拟历史 bump 序列。
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._gens: dict[str, int] = {GLOBAL_DATASET: 0}

    def bump(self, dataset: str = GLOBAL_DATASET, *, also_global: bool = False) -> int:
        with self._lock:
            self._gens[dataset] = self._gens.get(dataset, 0) + 1
            if also_global or dataset != GLOBAL_DATASET:
                self._gens[GLOBAL_DATASET] = self._gens.get(GLOBAL_DATASET, 0) + 1
            return self._gens[dataset]

    def current(self, datasets: Sequence[str] | None = None) -> dict[str, int]:
        with self._lock:
            if datasets is None:
                return dict(self._gens)
            return {d: self._gens.get(d, 0) for d in datasets}

    def token(self, datasets: Sequence[str]) -> "WriteToken":
        return WriteToken(generations=self.current(datasets))


@dataclass(frozen=True)
class WriteToken:
    generations: dict[str, int]


@dataclass
class CacheEntry:
    key: str
    value: Any  # 完整权威响应信封（含 outlier_guard/notes/coverage），存取均深拷贝
    expires_at: float
    generations: dict[str, int]
    integrity_tag: str
    created_at: float


@dataclass
class StoreStats:
    hits: int = 0
    misses: int = 0
    expired_misses: int = 0
    generation_misses: int = 0
    puts: int = 0
    put_rejected: int = 0
    stale_write_dropped: int = 0
    evictions: int = 0
    prefix_invalidations: int = 0
    keys_invalidated: int = 0
    integrity_anomalies: int = 0  # 必须为 0；非 0 时拒绝返回并告警


def _integrity_tag(key: CacheKey) -> str:
    raw = key.factors["canonical_params_hash"] + "|" + key.factors["permission_scope_hash"]
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class CacheStore:
    """进程内 LRU + TTL + generation 校验存储；所有方法支持注入事件时间 now 便于离线回放。"""

    def __init__(self, capacity: int = 4096, now_fn: Callable[[], float] | None = None) -> None:
        self.capacity = max(1, int(capacity))
        self._now_fn = now_fn or time.monotonic
        self._data: "OrderedDict[str, CacheEntry]" = OrderedDict()
        self._lock = threading.RLock()
        self.stats = StoreStats()

    def __len__(self) -> int:
        with self._lock:
            return len(self._data)

    def get(
        self,
        key: CacheKey,
        clock: GenerationClock | None = None,
        *,
        now: float | None = None,
    ) -> tuple[bool, Any]:
        t = self._now_fn() if now is None else now
        with self._lock:
            entry = self._data.get(key.key)
            if entry is None:
                self.stats.misses += 1
                return False, None
            # 纵深防御：键的权限/参数因子与条目绑定标签不一致时绝不返回（宁可穿透查上游）
            if entry.integrity_tag != _integrity_tag(key):
                self.stats.integrity_anomalies += 1
                self.stats.misses += 1
                return False, None
            if t >= entry.expires_at:
                del self._data[key.key]
                self.stats.expired_misses += 1
                self.stats.misses += 1
                return False, None
            if clock is not None and clock.current(list(entry.generations.keys())) != entry.generations:
                del self._data[key.key]
                self.stats.generation_misses += 1
                self.stats.misses += 1
                return False, None
            self._data.move_to_end(key.key)
            self.stats.hits += 1
            return True, clone_cached_value(entry.value)

    def put(
        self,
        key: CacheKey,
        value: Any,
        ttl_seconds: float,
        *,
        token: WriteToken,
        clock: GenerationClock,
        now: float | None = None,
    ) -> bool:
        return self.put_if_fresh(token, key, value, ttl_seconds, clock=clock, now=now)

    def put_if_fresh(
        self,
        token: WriteToken,
        key: CacheKey,
        value: Any,
        ttl_seconds: float,
        *,
        clock: GenerationClock,
        now: float | None = None,
    ) -> bool:
        """写入前重读当前 generation：请求开始 generation 与提交时 generation 不一致则丢弃写入。"""
        t = self._now_fn() if now is None else now
        datasets = list(token.generations.keys())
        with clock._lock:  # 与 bump 互斥，消除「校验通过但 bump 刚插入、条目随后落盘」间隙
            current_gens = clock.current(datasets)
            if current_gens != token.generations:
                self.stats.stale_write_dropped += 1
                return False
            entry = CacheEntry(
                key=key.key,
                value=clone_cached_value(value),
                expires_at=t + float(ttl_seconds),
                generations=dict(token.generations),
                integrity_tag=_integrity_tag(key),
                created_at=t,
            )
            with self._lock:
                self._data[key.key] = entry
                self._data.move_to_end(key.key)
                self.stats.puts += 1
                while len(self._data) > self.capacity:
                    self._data.popitem(last=False)
                    self.stats.evictions += 1
            return True

    def invalidate_prefix(self, prefix: str) -> int:
        with self._lock:
            doomed = [k for k in self._data if k.startswith(prefix)]
            for k in doomed:
                del self._data[k]
            self.stats.prefix_invalidations += 1
            self.stats.keys_invalidated += len(doomed)
            return len(doomed)

    def invalidate_namespace(self, namespace: str) -> int:
        return self.invalidate_prefix(namespace + ":")

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


@dataclass
class GatewayResult:
    value: Any
    cache_status: str  # disabled | bypass | hit | miss_filled | miss_stale_dropped | miss_uncacheable | cache_fault_passthrough
    key: str | None
    upstream_calls: int


class CacheGateway:
    """缓存网关包装：权限校验每次必做（fail-closed），缓存后端故障直通上游（fail-open）。

    对缓存值在返回给调用方前可执行 field_policy_fn(value, scope) 做字段级可见性投影；
    缓存内部完整性标签异常时绝不返回可疑条目，而是穿透上游重新取数。
    """

    def __init__(
        self,
        builder: CacheKeyBuilder,
        store: CacheStore,
        clock: GenerationClock,
        config: CacheConfig,
    ) -> None:
        self.builder = builder
        self.store = store
        self.clock = clock
        self.config = config
        self.cache_faults = 0
        self.auth_denials = 0

    def execute(
        self,
        *,
        layer: str,
        tool_name: str,
        params: Mapping[str, Any] | None,
        scope: PermissionScopeFingerprint,
        snapshot_version: Mapping[str, Any],
        code_contract: Mapping[str, Any],
        datasets: Sequence[str],
        loader: Callable[[], Any],
        authorizer: Callable[[str, Mapping[str, Any] | None, PermissionScopeFingerprint], None],
        field_policy_fn: Callable[[Any, PermissionScopeFingerprint], Any] | None = None,
        cross_subject: bool = False,
        defaults: Mapping[str, Any] | None = None,
        now: float | None = None,
    ) -> GatewayResult:
        # 1) 权限校验先于缓存查询；authorizer 抛错（含 PermissionError）直接向上传播，绝不回退缓存。
        try:
            authorizer(tool_name, params, scope)
        except Exception:
            self.auth_denials += 1
            raise

        lp = self.config.policies[layer]
        if not self.config.layer_enabled(layer, tool_name):
            return GatewayResult(loader(), "disabled", None, 1)

        try:
            key = self.builder.build(
                layer=layer, tool_name=tool_name, params=params, scope=scope,
                snapshot_version=snapshot_version, code_contract=code_contract,
                defaults=defaults, cross_subject=cross_subject,
            )
            hit, cached = self.store.get(key, self.clock, now=now)
        except Exception:
            # 缓存自身故障：fail-open 直通上游，保证查询可用性
            self.cache_faults += 1
            return GatewayResult(loader(), "cache_fault_passthrough", None, 1)

        if hit:
            out = field_policy_fn(cached, scope) if field_policy_fn else cached
            return GatewayResult(out, "hit", key.key, 0)

        # 未命中：开始上游执行前捕获 generation token
        token = self.clock.token(datasets)
        value = loader()  # loader 自身异常直接抛出，不写入缓存
        decision: CacheabilityDecision = check_cacheability(layer, tool_name, value, policy=lp)
        if not decision.cacheable:
            self.store.stats.put_rejected += 1
            return GatewayResult(
                value, "miss_uncacheable", key.key, 1
            )
        try:
            ok_write = self.store.put_if_fresh(
                token, key, value, lp.effective_ttl(), clock=self.clock, now=now
            )
        except Exception:
            self.cache_faults += 1
            return GatewayResult(value, "cache_fault_passthrough", key.key, 1)
        status = "miss_filled" if ok_write else "miss_stale_dropped"
        out = field_policy_fn(value, scope) if field_policy_fn else value
        return GatewayResult(out, status, key.key, 1)
