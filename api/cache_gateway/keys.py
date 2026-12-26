"""CACHE07 缓存键与权限范围指纹：域隔离 HMAC、参数规范化、跨主体共享白名单约束。"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timezone, timedelta
from typing import Any, Mapping, Sequence

BEIJING_TZ = timezone(timedelta(hours=8))
KEY_SCHEMA_VERSION = "ckv1"

DATE_KEYS = frozenset({
    "date_from", "date_to", "period_from", "period_to", "compare_base_from",
    "compare_base_to", "start_date", "end_date", "month", "period",
})
# 只把已知的枚举参数做大小写/空白归一；自由文本绝不 casefold（品名/客户名大小写可能有语义）。
ENUM_KEYS = frozenset({
    "compare", "compare_granularity", "granularity", "period_type", "mode",
})
SET_VALUE_KEYS = frozenset({"departments", "org_ids"})
PAGINATION_KEYS = frozenset({
    "limit", "offset", "page", "page_size", "cursor", "next_offset", "next_cursor",
})
ENUM_ALIASES: dict[str, dict[str, str]] = {
    "compare": {"both": "both", "yoy": "yoy", "mom": "mom", "custom": "custom", "none": "none"},
}

_SAFE_DOMAIN = re.compile(r"^[a-z][a-z0-9_]{0,63}$")


def canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _hmac_hex(key: bytes, domain: str, value: Any) -> str:
    if not _SAFE_DOMAIN.fullmatch(domain):
        raise ValueError(f"invalid hash domain: {domain!r}")
    if not isinstance(key, bytes) or len(key) < 16:
        raise ValueError("hmac key must be at least 16 bytes")
    msg = domain.encode("utf-8") + b"\x00" + canonical_json(value).encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()


def _norm_date(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    s = value.strip()
    if not s:
        return value
    for sep in ("-", "/"):
        parts = s.split(sep)
        if len(parts) == 3 and all(p.isdigit() for p in parts) and len(parts[0]) == 4:
            try:
                return date(int(parts[0]), int(parts[1]), int(parts[2])).isoformat()
            except ValueError:
                return value
    # 带时区的 ISO 时间戳：按北京业务日归一（与上游 date_col 北京时间业务日口径一致）。
    if "T" in s and len(s) >= 19:
        try:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return value
        if dt.tzinfo is not None:
            return dt.astimezone(BEIJING_TZ).date().isoformat()
    return value


def _norm_value(key: str, value: Any) -> Any:
    if isinstance(value, dict):
        return {str(k): _norm_value(str(k), value[k]) for k in sorted(value, key=str)}
    if isinstance(value, (list, tuple)):
        items = [_norm_value(key, v) for v in value]
        if key in SET_VALUE_KEYS:
            return sorted(items, key=lambda x: canonical_json(x))
        return items
    if key in DATE_KEYS:
        return _norm_date(value)
    if key in ENUM_KEYS and isinstance(value, str):
        s = value.strip().lower()
        return ENUM_ALIASES.get(key, {}).get(s, s)
    if key in PAGINATION_KEYS:
        # 分页键不做缺省值合并、不做类型转换（1 与 "1" 或 True 必须可区分，且 limit 不同绝不同键）。
        if type(value) is int:
            return value
        return value
    if isinstance(value, str):
        return value.strip()
    return value


def canonicalize_params(
    params: Mapping[str, Any] | None,
    *,
    defaults: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """规范化参数生成可哈希结构。

    规则：
    1. 键递归排序；2. 显式声明的工具默认值（来自 input_schema.default）补齐缺省参数；
    3. 日期归一 YYYY-MM-DD（带时区时间戳转北京业务日）；4. 已知枚举参数归一小写；
    5. 集合语义参数（departments/org_ids）排序；6. 分页/游标参数严格保留原值，limit 不同键不同。
    注意：None 与显式传入空串仅在 defaults 中声明了等价缺省值时合并，其余保持可区分。
    """
    raw = dict(params or {})
    if defaults:
        for k, v in defaults.items():
            if k not in raw:
                raw[k] = v
    return {str(k): _norm_value(str(k), raw[k]) for k in sorted(raw, key=str)}


@dataclass(frozen=True)
class PermissionScopeFingerprint:
    """权限范围指纹。

    默认 share_mode="subject"：绑定身份主体 principal_id（含其角色/可见工具/可见视图/行级范围/字段策略）。
    share_mode="role_domain"：仅用于经证明与具体身份无关的共享对象（如按角色过滤的工具目录、
    非角色定制的 Wiki 专题文本），去掉 principal_id 但保留 role + allowed_tools + allowed_views +
    row_scope + field_policy_hash，防止把高权限角色的目录/内容发给低权限角色。
    """

    role: str
    principal_id: str
    allowed_tools: tuple[str, ...] = ()
    allowed_views: tuple[str, ...] = ()
    row_scope: Any = field(default_factory=dict)
    field_policy_hash: str = ""
    tenant: str = "default"
    env: str = "prod"
    permission_revision: str = "0"
    share_mode: str = "subject"

    def material(self) -> dict[str, Any]:
        if self.share_mode not in ("subject", "role_domain"):
            raise ValueError("share_mode must be subject or role_domain")
        base: dict[str, Any] = {
            "tenant": self.tenant,
            "env": self.env,
            "share_mode": self.share_mode,
            "role": self.role,
            "allowed_tools_sha": hashlib.sha256(
                canonical_json(sorted(set(self.allowed_tools))).encode("utf-8")
            ).hexdigest(),
            "allowed_views_sha": hashlib.sha256(
                canonical_json(sorted(set(self.allowed_views))).encode("utf-8")
            ).hexdigest(),
            "row_scope": self.row_scope,
            "field_policy_hash": self.field_policy_hash,
            "permission_revision": self.permission_revision,
        }
        if self.share_mode == "subject":
            base["principal_sha"] = hashlib.sha256(
                self.principal_id.encode("utf-8")
            ).hexdigest()
        return base

    def fingerprint(self, hmac_key: bytes) -> str:
        return _hmac_hex(hmac_key, "perm_scope", self.material())


@dataclass(frozen=True)
class CacheKey:
    layer: str
    tool_name: str
    namespace: str
    digest: str
    factors: dict[str, Any]
    key_material: dict[str, Any]

    @property
    def key(self) -> str:
        return f"{self.namespace}:{self.digest}"


class CacheKeyBuilder:
    """构造包含五类必备因子的分层缓存键，并强制跨主体共享白名单。"""

    # 允许按 role_domain 跨主体共享的工具（键仍含角色+可见工具/视图指纹+行级范围+代码契约版本）。
    ROLE_DOMAIN_SHARED_TOOLS = frozenset({
        "tools/list",
        "crm_read_topic",
        # 仅公开全局字典（与身份无关的全局常量字典）可在此登记；
        # crm_resolve_product / mes_resolve_item / 业务查询结果一律不得默认加入。
    })

    # 层 -> 必须具备的 code_contract 字段
    REQUIRED_CONTRACT_FIELDS = {
        "CACHE01": ("server_build", "policy_hash"),
        "CACHE02": ("topic_file_sha",),
        "CACHE03": ("server_build",),
        "CACHE04": ("server_build", "registry_version"),
        "CACHE05": ("server_build",),
        "CACHE06": ("server_build", "registry_version"),
    }

    def __init__(self, hmac_key: bytes, key_version: str = "kv1", canon_version: str = KEY_SCHEMA_VERSION) -> None:
        if not isinstance(hmac_key, bytes) or len(hmac_key) < 16:
            raise ValueError("hmac_key too short")
        self._hmac_key = hmac_key
        self.key_version = key_version
        self.canon_version = canon_version

    def build(
        self,
        *,
        layer: str,
        tool_name: str,
        params: Mapping[str, Any] | None,
        scope: PermissionScopeFingerprint,
        snapshot_version: Mapping[str, Any],
        code_contract: Mapping[str, Any],
        defaults: Mapping[str, Any] | None = None,
        cross_subject: bool = False,
        tenant_env: Mapping[str, Any] | None = None,
    ) -> CacheKey:
        if layer not in self.REQUIRED_CONTRACT_FIELDS:
            raise ValueError(f"unknown cache layer {layer!r}")
        for req in self.REQUIRED_CONTRACT_FIELDS[layer]:
            if not code_contract.get(req):
                raise ValueError(f"{layer} code_contract missing {req!r}")
        if not snapshot_version:
            raise ValueError("snapshot_version must be non-empty (e.g. dataset_generation)")
        if cross_subject or scope.share_mode == "role_domain":
            if tool_name not in self.ROLE_DOMAIN_SHARED_TOOLS:
                raise PermissionError(
                    f"cross-subject sharing forbidden for tool {tool_name!r}; "
                    "business/product/org results default to subject isolation"
                )
            if scope.share_mode != "role_domain":
                scope = PermissionScopeFingerprint(
                    role=scope.role,
                    principal_id=scope.principal_id,
                    allowed_tools=scope.allowed_tools,
                    allowed_views=scope.allowed_views,
                    row_scope=scope.row_scope,
                    field_policy_hash=scope.field_policy_hash,
                    tenant=scope.tenant,
                    env=scope.env,
                    permission_revision=scope.permission_revision,
                    share_mode="role_domain",
                )
        canon_params = canonicalize_params(params, defaults=defaults)
        params_hash = _hmac_hex(self._hmac_key, "params_" + layer.lower(), {
            "canon_version": self.canon_version,
            "params": canon_params,
        })
        scope_hash = scope.fingerprint(self._hmac_key)
        te = {
            "tenant": scope.tenant,
            "env": scope.env,
            **(dict(tenant_env) if tenant_env else {}),
        }
        material = {
            "kv": self.key_version,
            "ckv": self.canon_version,
            "layer": layer,
            "tenant_env": te,
            "tool_name": tool_name,
            "canonical_params_hash": params_hash,
            "permission_scope_hash": scope_hash,
            "snapshot_version": dict(snapshot_version),
            "code_contract_version": dict(code_contract),
        }
        digest = _hmac_hex(self._hmac_key, "cache_key", material)
        # 前缀 namespace 供手动按工具/层/权限域清理；不包含任何原始参数值。
        share_tag = "shared_role" if scope.share_mode == "role_domain" else "subject"
        namespace = f"mcpc1:{layer}:{te['tenant']}:{te['env']}:{tool_name}:{share_tag}:{scope_hash[:16]}"
        return CacheKey(
            layer=layer,
            tool_name=tool_name,
            namespace=namespace,
            digest=digest,
            factors={k: material[k] for k in (
                "tenant_env", "tool_name", "canonical_params_hash",
                "permission_scope_hash", "snapshot_version", "code_contract_version",
            )},
            key_material=material,
        )
