"""CACHE07 缓存存储、generation 失效时钟、防脏写回填令牌与 fail-open/fail-closed 网关包装。

锁纪律：CacheStore 与 GenerationClock 之间【零嵌套持锁】。任何方法都不在持有 self._lock 时调用
clock 方法，也不在持有 clock._lock 时获取 store._lock。写入采用「写前 clock 快照校验 -> 仅持
store 锁落盘 -> 释放 store 锁后再次 clock 复核并按对象身份回滚」的两阶段协议；读取采用「仅持
store 锁取不可变引用 -> 释放后查 clock 复核 -> 再短持 store 锁确认条目仍在且未过期」协议。
"""
from __future__ import annotations

import hashlib
import threading
import time
from collections import Counter, OrderedDict
from collections.abc import Awaitable
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Sequence

from .keys import (
    ISO_DATE_PARAM_KEYS,
    CacheKey,
    CacheKeyBuilder,
    PermissionScopeFingerprint,
    ServerAuthContext,
    is_strict_iso_date,
)
from .policy import (
    CacheConfig,
    CacheabilityDecision,
    LayerPolicy,
    check_cacheability,
    clone_cached_value,
)
from .singleflight import SingleFlight

GLOBAL_DATASET = "__global__"


class GenerationClock:
    """数据源 generation 时钟：dataset 必须先注册或由 bump 显式推进后才算已知 dataset。"""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._gens: dict[str, int] = {GLOBAL_DATASET: 0}

    def register(self, dataset: str, initial_gen: int = 0) -> int:
        if not isinstance(dataset, str) or not dataset:
            raise ValueError("dataset name must be non-empty str")
        with self._lock:
            self._gens.setdefault(dataset, int(initial_gen))
            return self._gens[dataset]

    register_dataset = register

    def bump(self, dataset: str = GLOBAL_DATASET, *, also_global: bool = False) -> int:
        if not isinstance(dataset, str) or not dataset:
            raise ValueError("dataset name must be non-empty str")
        with self._lock:
            self._gens[dataset] = self._gens.get(dataset, 0) + 1
            if also_global or dataset != GLOBAL_DATASET:
                self._gens[GLOBAL_DATASET] = self._gens.get(GLOBAL_DATASET, 0) + 1
            return self._gens[dataset]

    def snapshot_if_registered(self, datasets: Sequence[str]) -> dict[str, int] | None:
        """单次 clock 锁内原子读取；datasets 为空或含未注册 dataset 时返回 None。"""
        ds = list(datasets)
        if not ds or not all(isinstance(d, str) and d for d in ds):
            return None
        with self._lock:
            if any(d not in self._gens for d in ds):
                return None
            return {d: self._gens[d] for d in ds}

    def is_registered(self, dataset: str) -> bool:
        with self._lock:
            return dataset in self._gens

    def known_datasets(self) -> frozenset[str]:
        with self._lock:
            return frozenset(self._gens.keys())

    def current(self, datasets: Sequence[str] | None = None) -> dict[str, int]:
        with self._lock:
            if datasets is None:
                return dict(self._gens)
            return {d: self._gens[d] for d in datasets if d in self._gens}

    def token(self, datasets: Sequence[str]) -> "WriteToken":
        gens = self.snapshot_if_registered(datasets)
        if gens is None:
            raise ValueError("WriteToken requires non-empty datasets all registered in GenerationClock")
        return WriteToken(generations=gens)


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
    invalid_token_rejected: int = 0
    evictions: int = 0
    prefix_invalidations: int = 0
    keys_invalidated: int = 0
    integrity_anomalies: int = 0  # 必须为 0；非 0 时拒绝返回并告警


def _integrity_tag(key: CacheKey) -> str:
    raw = key.factors["canonical_params_hash"] + "|" + key.factors["permission_scope_hash"]
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


class CacheStore:
    """进程内 LRU + TTL + generation 校验存储；全类无 store/clock 交叉持锁，线程安全无 AB-BA。"""

    def __init__(self, capacity: int = 4096, now_fn: Callable[[], float] | None = None) -> None:
        self.capacity = max(1, int(capacity))
        self._now_fn = now_fn or time.monotonic
        self._data: "OrderedDict[str, CacheEntry]" = OrderedDict()
        self._lock = threading.RLock()
        self.stats = StoreStats()

    def __len__(self) -> int:
        with self._lock:
            return len(self._data)

    def _drop_if_same(self, k: str, entry: CacheEntry) -> bool:
        with self._lock:
            if self._data.get(k) is entry:
                del self._data[k]
                return True
            return False

    def get(
        self,
        key: CacheKey,
        clock: GenerationClock | None = None,
        *,
        now: float | None = None,
    ) -> tuple[bool, Any]:
        t = self._now_fn() if now is None else now
        # 阶段 1：仅在 store 锁内定位条目并做纯本地字段检查（绝不调用 clock）
        with self._lock:
            entry = self._data.get(key.key)
            if entry is None:
                self.stats.misses += 1
                return False, None
            if entry.integrity_tag != _integrity_tag(key):
                self.stats.integrity_anomalies += 1
                self.stats.misses += 1
                return False, None
            if not entry.generations:
                self.stats.generation_misses += 1
                self.stats.misses += 1
                return False, None
            expired = t >= entry.expires_at
            if expired:
                if self._data.get(key.key) is entry:
                    del self._data[key.key]
                self.stats.expired_misses += 1
                self.stats.misses += 1
                return False, None

        # 阶段 2：释放 store 锁后在锁外调用 clock 复核 generation
        if clock is not None:
            cur = clock.snapshot_if_registered(list(entry.generations.keys()))
            if cur is None or cur != entry.generations:
                if self._drop_if_same(key.key, entry):
                    with self._lock:
                        self.stats.generation_misses += 1
                with self._lock:
                    self.stats.misses += 1
                return False, None

        # 阶段 3：再短持 store 锁确认条目未被并发替换/淘汰，然后更新 LRU 与命中计数
        with self._lock:
            if self._data.get(key.key) is not entry or t >= entry.expires_at:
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
        """两阶段无嵌套持锁写入；旧 generation、空 datasets 或未注册 dataset 一律拒绝写入。"""
        t = self._now_fn() if now is None else now
        datasets = list(token.generations.keys())
        g_pre = clock.snapshot_if_registered(datasets)
        if not token.generations or g_pre is None or g_pre != token.generations:
            with self._lock:
                if g_pre is None or not token.generations:
                    self.stats.invalid_token_rejected += 1
                else:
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
        # 阶段 1：仅持 store 锁发布条目
        with self._lock:
            self._data[key.key] = entry
            self._data.move_to_end(key.key)
            self.stats.puts += 1
            while len(self._data) > self.capacity:
                self._data.popitem(last=False)
                self.stats.evictions += 1

        # 阶段 2：释放 store 锁后复核 generation；若期间发生 bump 且本条仍在，按对象身份精确回滚
        g_post = clock.snapshot_if_registered(datasets)
        if g_post != token.generations:
            removed = self._drop_if_same(key.key, entry)
            with self._lock:
                if removed:
                    self.stats.stale_write_dropped += 1
                    self.stats.puts -= 1
            return False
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
    cache_status: str
    key: str | None
    upstream_calls: int
    reason: str | None = None


def _snapshot_matches_clock(snapshot_version: Any, cur_gens: Mapping[str, int]) -> bool:
    if not isinstance(snapshot_version, Mapping) or not snapshot_version or not cur_gens:
        return False
    for ds, gen in cur_gens.items():
        keys = [ds, f"{ds}_gen"]
        if ds == GLOBAL_DATASET:
            keys += ["dataset_generation", "global_generation"]
        present = [k for k in keys if k in snapshot_version]
        if not present:
            return False
        for k in present:
            v = snapshot_version[k]
            if type(v) is not int or v != gen:
                return False
    return True


class CacheGateway:
    """缓存网关：权限校验每次先执行（fail-closed）；权限/键策略拒绝显式 policy_rejected 或原因直通；
    仅真正的缓存后端异常走 cache_fault_passthrough。

    - `auth_context: ServerAuthContext` 与业务 `params` 严格分离；`permission_scope_hash` 只由服务端
      auth_context 派生，params 中伪造的 row_scope/principal_id/permission_scope_hash 不会进入权限指纹。
    - `authorizer(tool_name, params, subject_fp)`：接口约定其必须由服务端认证上下文（subject_fp 的
      principal_id 等来自 ServerAuthContext，而非客户端自报）构造权限判断，禁止直接信 params 里的
      row_scope 自描述字段；authorizer 异常一律 fail-closed 向上抛出。
    - `defaults` 不接受调用方手传字典，只能由 `input_schema` 提取并经类型核对。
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
        self.policy_rejections = 0
        self.noncacheable_passthroughs = 0
        self.passthrough_reasons: Counter[str] = Counter()
        # 初始化阶段静态校验所有策略 scope_mode 合法性（配置错误立即暴露，不等到线上吞异常）
        for code, pol in config.policies.items():
            m = pol.normalized_scope_mode()
            if m == "turn" and pol.cross_subject_default:
                raise ValueError(f"{code} turn scope cannot set cross_subject_default=True")

    def _record_skip(self, status: str, reason: str, is_policy: bool) -> None:
        if is_policy:
            self.policy_rejections += 1
        else:
            self.noncacheable_passthroughs += 1
        self.passthrough_reasons[reason] += 1

    def _base_subject_fp(
        self,
        auth_context: ServerAuthContext | None,
        scope: PermissionScopeFingerprint | None,
    ) -> tuple[PermissionScopeFingerprint, bool]:
        """构造给 authorizer 的主体指纹；返回 (fp, is_complete)。"""
        if auth_context is not None:
            raw = PermissionScopeFingerprint(
                role=auth_context.role,
                principal_id=auth_context.principal_id,
                allowed_tools=tuple(auth_context.allowed_tools) if auth_context.allowed_tools is not None else None,
                allowed_views=tuple(auth_context.allowed_views) if auth_context.allowed_views is not None else None,
                row_scope=auth_context.row_scope,
                field_policy_hash=auth_context.field_policy_hash,
                tenant=auth_context.tenant,
                env=auth_context.env,
                permission_revision=auth_context.permission_revision,
                share_mode="subject",
            )
        elif scope is not None:
            raw = scope if scope.share_mode == "subject" else PermissionScopeFingerprint(
                role=scope.role, principal_id=scope.principal_id, allowed_tools=scope.allowed_tools,
                allowed_views=scope.allowed_views, row_scope=scope.row_scope,
                field_policy_hash=scope.field_policy_hash, tenant=scope.tenant, env=scope.env,
                permission_revision=scope.permission_revision, share_mode="subject",
            )
        else:
            raw = PermissionScopeFingerprint(role="", principal_id="")
        try:
            raw.require_complete()
            return raw, True
        except ValueError:
            return raw, False

    def _prepare_plan(
        self,
        *,
        layer: str,
        lp: LayerPolicy,
        tool_name: str,
        params: Mapping[str, Any] | None,
        base_fp: PermissionScopeFingerprint,
        perm_complete: bool,
        snapshot_version: Mapping[str, Any] | None,
        code_contract: Mapping[str, Any] | None,
        datasets: Sequence[str] | None,
        cross_subject: bool | None,
        defaults: Mapping[str, Any] | None,
        input_schema: Mapping[str, Any] | None,
        turn_id: str | None,
    ) -> tuple[CacheKey | None, Any, bool, tuple[str, str, bool] | None]:
        if defaults is not None:
            return None, None, False, ("policy_rejected", "defaults_must_come_from_input_schema", True)
        if not perm_complete:
            return None, None, False, ("permission_scope_incomplete", "permission_scope_incomplete", False)
        if params is not None and not isinstance(params, Mapping):
            return None, None, False, ("policy_rejected", "params_must_be_mapping", True)
        for dk in ISO_DATE_PARAM_KEYS:
            if isinstance(params, Mapping) and dk in params:
                dv = params[dk]
                if isinstance(dv, str) and dv != "" and not is_strict_iso_date(dv):
                    return None, None, False, (
                        "non_canonical_date_passthrough", f"date_param_not_strict_iso:{dk}", False,
                    )

        ds_list = [GLOBAL_DATASET] if datasets is None else list(datasets)
        if not ds_list:
            return None, None, False, (
                "generation_datasets_empty", "generation_datasets_empty", False,
            )
        cur_gens = self.clock.snapshot_if_registered(ds_list)
        if cur_gens is None:
            return None, None, False, (
                "unknown_dataset_passthrough", "unknown_dataset_not_registered", False,
            )
        if not _snapshot_matches_clock(snapshot_version, cur_gens):
            return None, None, False, (
                "snapshot_version_mismatch", "snapshot_version_not_current_generation", False,
            )
        snapshot_bound = bool(ds_list and cur_gens)

        mode = lp.normalized_scope_mode()
        if mode == "turn" and (not isinstance(turn_id, str) or not turn_id.strip()):
            return None, None, False, (
                "turn_id_missing", "turn_id_required_for_turn_scope", False,
            )
        cross_eff = cross_subject if cross_subject is not None else (lp.cross_subject_default or mode == "public_shared")
        if cross_subject is True and mode == "principal":
            mode = "public_shared"  # 交 builder 白名单复核：非白名单工具必抛 PermissionError -> policy_rejected
        try:
            key = self.builder.build(
                layer=layer, tool_name=tool_name, params=params, scope=base_fp,
                snapshot_version=snapshot_version, code_contract=code_contract or {},
                input_schema=input_schema, cross_subject=cross_eff, scope_mode=mode,
                turn_id=turn_id,
            )
            token = self.clock.token(ds_list)
        except (PermissionError, ValueError) as exc:
            return None, None, False, ("policy_rejected", str(exc), True)
        return key, token, snapshot_bound, None

    def execute(
        self,
        *,
        layer: str,
        tool_name: str,
        params: Mapping[str, Any] | None,
        scope: PermissionScopeFingerprint | None = None,
        auth_context: ServerAuthContext | None = None,
        snapshot_version: Mapping[str, Any] | None = None,
        code_contract: Mapping[str, Any] | None = None,
        datasets: Sequence[str] | None = None,
        loader: Callable[[], Any],
        authorizer: Callable[[str, Mapping[str, Any] | None, PermissionScopeFingerprint], None],
        field_policy_fn: Callable[[Any, PermissionScopeFingerprint], Any] | None = None,
        cross_subject: bool | None = None,
        defaults: Mapping[str, Any] | None = None,
        input_schema: Mapping[str, Any] | None = None,
        turn_id: str | None = None,
        now: float | None = None,
    ) -> GatewayResult:
        base_fp, perm_complete = self._base_subject_fp(auth_context, scope)
        try:
            authorizer(tool_name, params, base_fp)
        except Exception:
            self.auth_denials += 1
            raise

        if layer not in self.config.policies:
            self._record_skip("policy_rejected", f"unknown_layer:{layer}", True)
            return GatewayResult(loader(), "policy_rejected", None, 1, f"unknown_layer:{layer}")
        lp = self.config.policies[layer]
        if not self.config.layer_enabled(layer, tool_name):
            return GatewayResult(loader(), "disabled", None, 1)

        key, token, snapshot_bound, skip = self._prepare_plan(
            layer=layer, lp=lp, tool_name=tool_name, params=params,
            base_fp=base_fp, perm_complete=perm_complete, snapshot_version=snapshot_version,
            code_contract=code_contract, datasets=datasets, cross_subject=cross_subject,
            defaults=defaults, input_schema=input_schema, turn_id=turn_id,
        )
        if skip is not None:
            status, reason, is_policy = skip
            self._record_skip(status, reason, is_policy)
            return GatewayResult(loader(), status, None, 1, reason)

        assert key is not None
        try:
            hit, cached = self.store.get(key, self.clock, now=now)
        except Exception:
            self.cache_faults += 1
            return GatewayResult(loader(), "cache_fault_passthrough", None, 1, "backend_get_exception")

        scope_for_proj = scope or base_fp
        if hit:
            out = field_policy_fn(cached, scope_for_proj) if field_policy_fn else cached
            return GatewayResult(out, "hit", key.key, 0)

        value = loader()
        decision: CacheabilityDecision = check_cacheability(
            layer, tool_name, value, policy=lp, snapshot_bound=snapshot_bound,
        )
        if not decision.cacheable:
            with self.store._lock:
                self.store.stats.put_rejected += 1
            return GatewayResult(value, "miss_uncacheable", key.key, 1, decision.reason)
        try:
            ok_write = self.store.put_if_fresh(
                token, key, value, lp.effective_ttl(), clock=self.clock, now=now
            )
        except Exception:
            self.cache_faults += 1
            return GatewayResult(value, "cache_fault_passthrough", key.key, 1, "backend_put_exception")
        status = "miss_filled" if ok_write else "miss_stale_dropped"
        out = field_policy_fn(value, scope_for_proj) if field_policy_fn else value
        return GatewayResult(out, status, key.key, 1, None if ok_write else "stale_generation_dropped")

    async def execute_async(
        self,
        *,
        layer: str,
        tool_name: str,
        params: Mapping[str, Any] | None,
        loader_async: Callable[[], Awaitable[Any]],
        authorizer: Callable[[str, Mapping[str, Any] | None, PermissionScopeFingerprint], None],
        scope: PermissionScopeFingerprint | None = None,
        auth_context: ServerAuthContext | None = None,
        snapshot_version: Mapping[str, Any] | None = None,
        code_contract: Mapping[str, Any] | None = None,
        datasets: Sequence[str] | None = None,
        field_policy_fn: Callable[[Any, PermissionScopeFingerprint], Any] | None = None,
        cross_subject: bool | None = None,
        defaults: Mapping[str, Any] | None = None,
        input_schema: Mapping[str, Any] | None = None,
        turn_id: str | None = None,
        now: float | None = None,
        singleflight: SingleFlight | None = None,
        singleflight_timeout: float | None = None,
    ) -> GatewayResult:
        """异步网关：仅在缓存未命中且提供 SingleFlight 时，以完整含权限/轮次/代际的 CacheKey 合并在途上游。

        同一合并组内只有发起者（leader）执行缓存写入，异常对所有等待者传播且无人写缓存；
        不同权限主体或不同 turn_id 因完整 CacheKey 不同而绝不合并。
        """
        base_fp, perm_complete = self._base_subject_fp(auth_context, scope)
        try:
            authorizer(tool_name, params, base_fp)
        except Exception:
            self.auth_denials += 1
            raise
        if layer not in self.config.policies:
            self._record_skip("policy_rejected", f"unknown_layer:{layer}", True)
            return GatewayResult(await loader_async(), "policy_rejected", None, 1, f"unknown_layer:{layer}")
        lp = self.config.policies[layer]
        if not self.config.layer_enabled(layer, tool_name):
            return GatewayResult(await loader_async(), "disabled", None, 1)

        key, token, snapshot_bound, skip = self._prepare_plan(
            layer=layer, lp=lp, tool_name=tool_name, params=params,
            base_fp=base_fp, perm_complete=perm_complete, snapshot_version=snapshot_version,
            code_contract=code_contract, datasets=datasets, cross_subject=cross_subject,
            defaults=defaults, input_schema=input_schema, turn_id=turn_id,
        )
        if skip is not None:
            status, reason, is_policy = skip
            self._record_skip(status, reason, is_policy)
            return GatewayResult(await loader_async(), status, None, 1, reason)

        assert key is not None
        try:
            hit, cached = self.store.get(key, self.clock, now=now)
        except Exception:
            self.cache_faults += 1
            return GatewayResult(await loader_async(), "cache_fault_passthrough", None, 1, "backend_get_exception")
        scope_for_proj = scope or base_fp
        if hit:
            out = field_policy_fn(cached, scope_for_proj) if field_policy_fn else cached
            return GatewayResult(out, "hit", key.key, 0)

        if singleflight is not None:
            value, is_leader = await singleflight.do_for_key_with_leader(
                key, loader_async, timeout=singleflight_timeout,
            )
        else:
            value, is_leader = await loader_async(), True

        decision = check_cacheability(layer, tool_name, value, policy=lp, snapshot_bound=snapshot_bound)
        if not decision.cacheable:
            with self.store._lock:
                self.store.stats.put_rejected += 1
            return GatewayResult(value, "miss_uncacheable", key.key, 1, decision.reason)
        if is_leader:
            try:
                ok_write = self.store.put_if_fresh(
                    token, key, value, lp.effective_ttl(), clock=self.clock, now=now
                )
            except Exception:
                self.cache_faults += 1
                return GatewayResult(value, "cache_fault_passthrough", key.key, 1, "backend_put_exception")
            st = "miss_filled" if ok_write else "miss_stale_dropped"
            return GatewayResult(value, st, key.key, 1, None if ok_write else "stale_generation_dropped")
        return GatewayResult(value, "miss_inflight_shared", key.key, 0, "singleflight_merged_no_extra_write")
