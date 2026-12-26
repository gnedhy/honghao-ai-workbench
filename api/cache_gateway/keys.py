"""CACHE07 缓存键与权限范围指纹：域隔离 HMAC、保守参数规范化、权限与业务参数结构分离。"""
from __future__ import annotations

import hashlib
import hmac
import json
import math
import re
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Any, Mapping, Sequence

KEY_SCHEMA_VERSION = "ckv2"

# 上游严格 YYYY-MM-DD 日期参数（month/period 可能允许 YYYY-MM，另行保留原值处理）
DATE_KEYS = frozenset({
    "date_from", "date_to", "period_from", "period_to", "compare_base_from",
    "compare_base_to", "start_date", "end_date", "month", "period",
})
ISO_DATE_PARAM_KEYS = frozenset({
    "date_from", "date_to", "period_from", "period_to", "compare_base_from",
    "compare_base_to", "start_date", "end_date",
})

# 仅对上游已核实同样 strip/lower 的枚举键做归一；compare 上游为 value.strip().lower()
STRIP_LOWER_ENUM_KEYS = frozenset({"compare"})
# 上游已核实同样做 .strip() 的字符串参数（item_kw / item_exact / like_pattern）
UPSTREAM_STRIP_STRING_KEYS = frozenset({"item_kw", "item_exact", "like_pattern"})

SET_VALUE_KEYS = frozenset({"departments", "org_ids"})
PAGINATION_KEYS = frozenset({
    "limit", "offset", "page", "page_size", "cursor", "next_offset", "next_cursor",
})
ENUM_ALIASES: dict[str, dict[str, str]] = {
    "compare": {"both": "both", "yoy": "yoy", "mom": "mom", "custom": "custom", "none": "none"},
}

_PUBLIC_PRINCIPAL_PLACEHOLDERS = frozenset({
    "", "public", "anonymous", "null", "none", "*", "__public__", "all_users",
})

_SAFE_DOMAIN = re.compile(r"^[a-z][a-z0-9_]{0,63}$")


def canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _hmac_hex(key: bytes, domain: str, value: Any) -> str:
    if not _SAFE_DOMAIN.fullmatch(domain):
        raise ValueError(f"invalid hash domain: {domain!r}")
    if not isinstance(key, bytes) or len(key) < 16:
        raise ValueError("hmac key must be at least 16 bytes")
    msg = domain.encode("utf-8") + b"\x00" + canonical_json(value).encode("utf-8")
    return hmac.new(key, msg, hashlib.sha256).hexdigest()


def is_strict_iso_date(value: Any) -> bool:
    """与上游 is_iso_date 等价：长度恰 10、位置 4/7 为 '-' 的真实公历日期。"""
    if not isinstance(value, str) or len(value) != 10 or value[4] != "-" or value[7] != "-":
        return False
    if not value.isascii():
        return False
    y, m, d = value[:4], value[5:7], value[8:10]
    if not (y.isdigit() and m.isdigit() and d.isdigit()):
        return False
    try:
        dt = date(int(y), int(m), int(d))
    except ValueError:
        return False
    return dt.isoformat() == value


def _norm_date(value: Any) -> Any:
    """日期参数一律保留原字符串：绝不把斜杠/时间戳/尾空格改写成合法日期而宽于上游等价类。"""
    return value


def _norm_value(key: str, value: Any) -> Any:
    if isinstance(value, dict):
        for k in value:
            if not isinstance(k, str):
                raise ValueError(f"canonical params require string object keys, got {type(k).__name__}")
        return {k: _norm_value(k, value[k]) for k in sorted(value)}
    if isinstance(value, (list, tuple)):
        items = [_norm_value(key, v) for v in value]
        if key in SET_VALUE_KEYS:
            return sorted(items, key=lambda x: canonical_json(x))
        return items
    if key in DATE_KEYS:
        return _norm_date(value)
    if key in PAGINATION_KEYS:
        # 分页/游标键严格保留原类型与原值（1 / True / "1" / " c " 均不混同）
        return value
    if key in STRIP_LOWER_ENUM_KEYS and isinstance(value, str):
        s = value.strip().lower()
        return ENUM_ALIASES.get(key, {}).get(s, s)
    if key in UPSTREAM_STRIP_STRING_KEYS and isinstance(value, str):
        return value.strip()
    # 其余字符串（含编码、品名、topic、自由文本、cursor）一律保留原值，不做 strip/casefold/全半角转换
    return value


def _check_json_types(value: Any, path: str = "params") -> None:
    if isinstance(value, dict):
        for k, v in value.items():
            if not isinstance(k, str):
                raise ValueError(f"{path} has non-string key {k!r}")
            _check_json_types(v, f"{path}.{k}")
    elif isinstance(value, (list, tuple)):
        for i, v in enumerate(value):
            _check_json_types(v, f"{path}[{i}]")
    elif isinstance(value, float) and not math.isfinite(value):
        raise ValueError(f"{path} contains non-finite float")


def _schema_type_matches(value: Any, declared: Any) -> bool:
    types = declared if isinstance(declared, list) else ([declared] if isinstance(declared, str) else [])
    for t in types:
        if t == "null" and value is None:
            return True
        if t == "boolean" and type(value) is bool:
            return True
        if t == "integer" and type(value) is int:
            return True
        if t == "number" and (type(value) is int or type(value) is float):
            return True
        if t == "string" and isinstance(value, str):
            return True
        if t == "array" and isinstance(value, (list, tuple)):
            return True
        if t == "object" and isinstance(value, Mapping):
            return True
    return False


def defaults_from_input_schema(input_schema: Mapping[str, Any] | None) -> dict[str, Any]:
    """只从可信工具 input_schema.properties.*.default 提取默认值，并校验声明类型。"""
    if input_schema is None:
        return {}
    if not isinstance(input_schema, Mapping):
        raise ValueError("input_schema must be a mapping")
    props = input_schema.get("properties") or {}
    if not isinstance(props, Mapping):
        raise ValueError("input_schema.properties must be a mapping")
    out: dict[str, Any] = {}
    for k, spec in props.items():
        if not isinstance(k, str) or not isinstance(spec, Mapping) or "default" not in spec:
            continue
        v = spec["default"]
        if "type" in spec and not _schema_type_matches(v, spec["type"]):
            raise ValueError(f"input_schema default type mismatch for {k!r}")
        _check_json_types(v, f"input_schema.default.{k}")
        out[k] = v
    return out


def canonicalize_params(
    params: Mapping[str, Any] | None,
    *,
    defaults: Mapping[str, Any] | None = None,
    input_schema: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """保守规范化参数：键排序、可信 schema 默认值补齐、有限白名单归一；绝不宽于上游等价类。

    1. 参数字典键必须全部为 str；2. defaults 与 input_schema 二选一，input_schema 提取时做类型核对；
    3. 日期保留原值（严格 YYYY-MM-DD 即其自身，其余格式原样保留绝不改写）；4. 仅 compare 做 strip().lower()；
    5. 仅 item_kw/item_exact/like_pattern 做 strip()；6. departments/org_ids 排序；7. 分页与自由文本保留原值。
    """
    if defaults is not None and input_schema is not None:
        raise ValueError("pass either defaults or input_schema, not both")
    if params is not None and not isinstance(params, Mapping):
        raise ValueError("params must be a mapping")
    raw = dict(params or {})
    _check_json_types(raw)
    schema_defaults = defaults_from_input_schema(input_schema) if input_schema is not None else (dict(defaults) if defaults else {})
    _check_json_types(schema_defaults, "defaults")
    for k, v in schema_defaults.items():
        if k not in raw:
            raw[k] = v
    return {k: _norm_value(k, raw[k]) for k in sorted(raw)}


def normalize_scope_mode(mode: str | None) -> str:
    """把 LayerPolicy.scope_mode 归一到 turn | principal | public_shared。"""
    aliases = {"subject": "principal", "role_domain": "public_shared"}
    m = aliases.get(mode or "", mode or "")
    if m not in ("turn", "principal", "public_shared"):
        raise ValueError(f"invalid scope_mode {mode!r}")
    return m


@dataclass(frozen=True)
class ServerAuthContext:
    """服务端认证与授权快照上下文（由网关认证中间件从服务端会话/权限存储构造，绝不来自业务 params）。

    关键维度用 None 表示「未配置/未知」，与显式空集（如 row_scope=[]、allowed_tools=()）严格区分。
    """

    principal_id: str
    role: str
    allowed_tools: tuple[str, ...] | Sequence[str] | None = None
    row_scope: Any = None
    field_policy_hash: str | None = None
    permission_revision: str | int | None = None
    allowed_views: tuple[str, ...] | Sequence[str] | None = None
    tenant: str = "default"
    env: str = "prod"

    def to_fingerprint(self, share_mode: str = "subject") -> "PermissionScopeFingerprint":
        return PermissionScopeFingerprint(
            role=self.role,
            principal_id=self.principal_id,
            allowed_tools=tuple(self.allowed_tools) if self.allowed_tools is not None else None,
            allowed_views=tuple(self.allowed_views) if self.allowed_views is not None else None,
            row_scope=self.row_scope,
            field_policy_hash=self.field_policy_hash,
            tenant=self.tenant,
            env=self.env,
            permission_revision=self.permission_revision,
            share_mode=share_mode,
        ).require_complete()


@dataclass(frozen=True)
class PermissionScopeFingerprint:
    """权限范围指纹：所有关键权限维度必填；None/空占位拒绝构造（调用方应拒绝缓存直通）。"""

    role: str
    principal_id: str
    allowed_tools: tuple[str, ...] | Sequence[str] | None = None
    allowed_views: tuple[str, ...] | Sequence[str] | None = None
    row_scope: Any = None
    field_policy_hash: str | None = None
    tenant: str = "default"
    env: str = "prod"
    permission_revision: str | int | None = None
    share_mode: str = "subject"

    def require_complete(self) -> "PermissionScopeFingerprint":
        if self.share_mode not in ("subject", "role_domain"):
            raise ValueError("share_mode must be subject or role_domain")
        if not isinstance(self.role, str) or not self.role.strip():
            raise ValueError("role must be non-empty")
        if not isinstance(self.tenant, str) or not self.tenant.strip() or not isinstance(self.env, str) or not self.env.strip():
            raise ValueError("tenant/env must be non-empty")
        if self.share_mode == "subject":
            pid = self.principal_id if isinstance(self.principal_id, str) else ""
            if not pid.strip() or pid.strip().lower() in _PUBLIC_PRINCIPAL_PLACEHOLDERS:
                raise ValueError("principal_id must be a non-empty non-public identity in subject mode")
        if self.allowed_tools is None or isinstance(self.allowed_tools, (str, bytes)) or not all(isinstance(x, str) for x in self.allowed_tools):
            raise ValueError("allowed_tools must be explicitly provided (tuple/list of str; None means unknown)")
        if self.allowed_views is None or isinstance(self.allowed_views, (str, bytes)) or not all(isinstance(x, str) for x in self.allowed_views):
            raise ValueError("allowed_views must be explicitly provided (tuple/list of str; None means unknown)")
        if self.row_scope is None:
            raise ValueError("row_scope must be explicitly provided ([] = no rows; None = unknown)")
        if isinstance(self.row_scope, Mapping) and len(self.row_scope) == 0:
            raise ValueError("row_scope={} is ambiguous; use [] or an explicit marker such as {'unrestricted': True}")
        _check_json_types(self.row_scope, "row_scope")
        if not isinstance(self.field_policy_hash, str) or not self.field_policy_hash:
            raise ValueError("field_policy_hash must be an explicit non-empty string")
        if self.permission_revision is None or (isinstance(self.permission_revision, str) and not self.permission_revision):
            raise ValueError("permission_revision must be explicitly provided")
        return self

    def material(self) -> dict[str, Any]:
        self.require_complete()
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
            "permission_revision": str(self.permission_revision),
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
    """构造含权限/参数/快照/代码契约/作用域（含 turn_id）因子的缓存键，并强制共享白名单。"""

    ROLE_DOMAIN_SHARED_TOOLS = frozenset({
        "tools/list",
        "crm_read_topic",
    })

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
        input_schema: Mapping[str, Any] | None = None,
        cross_subject: bool = False,
        scope_mode: str | None = None,
        turn_id: str | None = None,
        tenant_env: Mapping[str, Any] | None = None,
    ) -> CacheKey:
        if layer not in self.REQUIRED_CONTRACT_FIELDS:
            raise ValueError(f"unknown cache layer {layer!r}")
        for req in self.REQUIRED_CONTRACT_FIELDS[layer]:
            if not code_contract.get(req):
                raise ValueError(f"{layer} code_contract missing {req!r}")
        if not snapshot_version or not isinstance(snapshot_version, Mapping):
            raise ValueError("snapshot_version must be non-empty mapping")

        # 先验证原始主体指纹完整（即使后续转 role_domain，也必须先有完整授权快照）
        scope.require_complete()
        mode = normalize_scope_mode(scope_mode) if scope_mode is not None else (
            "public_shared" if (cross_subject or scope.share_mode == "role_domain") else "principal"
        )
        effective_cross = bool(cross_subject or mode == "public_shared")
        if mode == "turn" and effective_cross:
            raise PermissionError("turn-scoped cache cannot be shared across subjects")
        if mode == "principal" and cross_subject:
            raise PermissionError("principal-scoped cache cannot set cross_subject=True")

        if effective_cross:
            if tool_name not in self.ROLE_DOMAIN_SHARED_TOOLS:
                raise PermissionError(
                    f"cross-subject sharing forbidden for tool {tool_name!r}; "
                    "business/product/org results default to subject isolation"
                )
            eff_scope = replace(scope, share_mode="role_domain")
        else:
            if scope.share_mode == "role_domain" and mode != "public_shared":
                raise ValueError("role_domain fingerprint cannot be used in non-shared scope_mode")
            eff_scope = replace(scope, share_mode="subject")

        material_turn: str | None = None
        if mode == "turn":
            if not isinstance(turn_id, str) or not turn_id.strip():
                raise ValueError("turn_id must be non-empty for scope_mode=turn")
            material_turn = turn_id

        canon_params = canonicalize_params(params, defaults=defaults, input_schema=input_schema)
        params_hash = _hmac_hex(self._hmac_key, "params_" + layer.lower(), {
            "canon_version": self.canon_version,
            "params": canon_params,
        })
        scope_hash = eff_scope.fingerprint(self._hmac_key)
        te = {
            "tenant": eff_scope.tenant,
            "env": eff_scope.env,
            **(dict(tenant_env) if tenant_env else {}),
        }
        material = {
            "kv": self.key_version,
            "ckv": self.canon_version,
            "layer": layer,
            "scope_mode": mode,
            "tenant_env": te,
            "tool_name": tool_name,
            "canonical_params_hash": params_hash,
            "permission_scope_hash": scope_hash,
            "snapshot_version": dict(snapshot_version),
            "code_contract_version": dict(code_contract),
        }
        if material_turn is not None:
            material["turn_id"] = material_turn
        digest = _hmac_hex(self._hmac_key, "cache_key", material)
        share_tag = "shared_role" if eff_scope.share_mode == "role_domain" else mode
        namespace = f"mcpc1:{layer}:{te['tenant']}:{te['env']}:{tool_name}:{share_tag}:{scope_hash[:16]}"
        return CacheKey(
            layer=layer,
            tool_name=tool_name,
            namespace=namespace,
            digest=digest,
            factors={k: material[k] for k in (
                "scope_mode", "tenant_env", "tool_name", "canonical_params_hash",
                "permission_scope_hash", "snapshot_version", "code_contract_version",
            )} | ({"turn_id": material_turn} if material_turn is not None else {}),
            key_material=material,
        )
