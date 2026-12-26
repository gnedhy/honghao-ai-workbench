"""LOG07 脱敏、HMAC 域隔离哈希与参数白名单摘要（仅标准库）。"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
from typing import Any, Mapping

PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
ID_CARD_RE = re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")
BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{3,}")
JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")
API_KEY_RE = re.compile(r"\b(?:sk|ak|rk)-[A-Za-z0-9]{16,}\b")
SECRET_ASSIGN_RE = re.compile(r"(?i)\b(?:token|api[_-]?key|secret|password|passwd)\s*[:=]\s*[^\s,;，。]+")
LONG_HEX_SECRET_RE = re.compile(r"(?<![0-9a-fA-F])[0-9a-fA-F]{40,}(?![0-9a-fA-F])")

SAFE_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
SAFE_TOKEN_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
VIEW_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")

# 明文白名单：仅限枚举/标识符、严格日期格式、整数分页与非敏感布尔开关。
PLAIN_SCALAR_KEYS = frozenset({
    "metric_id", "compare", "compare_granularity", "granularity", "group_by",
    "item_exact", "summary", "include_subdepartments", "limit", "offset", "page",
    "page_size", "period_type",
})
DATE_KEYS = frozenset({
    "date_from", "date_to", "period_from", "period_to", "compare_base_from",
    "compare_base_to", "start_date", "end_date", "month", "period",
})
VIEW_KEYS = frozenset({"view", "view_name", "resource"})
ENUM_INTENT_KEYS = frozenset({"scene"})  # 仅命中已知业务枚举才明文，否则 HMAC

# 需要保留同值可归并性但不明文落值的业务标识/组织/对象筛选值：HMAC。
HMAC_VALUE_KEYS = frozenset({
    "department", "departments", "org_id", "org_ids", "user_id", "person",
    "product_id", "product_code", "item_code", "item", "item_kw", "product",
    "customer", "customer_id", "customer_name", "search", "keyword", "machine_no",
    "workshop", "big_customer", "account_id",
})
# 自由文本/SQL/备注/过滤器全文：只记长度和整体 HMAC（用于去重相等性），绝不记原文。
TEXT_META_KEYS = frozenset({
    "sql", "query", "filters", "options", "note", "remark", "content", "messages",
    "prompt", "question", "text", "body", "url", "filename", "file_path",
})

SAFE_SCENES = frozenset({
    "销售业绩", "实销", "业绩达成", "产品分析", "产品产销", "出库追踪", "订单金额",
    "客诉", "客诉统计", "来样", "寄样", "取样", "样品统计", "生产进度", "质检",
    "交叉产销", "客户分析", "大客户", "收款", "销退",
})


def canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


class Redactor:
    """HMAC-SHA256 带域隔离与 key_version；密钥只从内存/环境注入，不写日志。"""

    def __init__(self, key: bytes, key_version: str = "kv1") -> None:
        if not isinstance(key, bytes) or len(key) < 32:
            raise ValueError("HMAC key must be bytes of at least 32 bytes")
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,32}", key_version):
            raise ValueError("invalid key_version")
        self._key = key
        self.key_version = key_version

    @classmethod
    def from_env(cls, env_name: str = "MCP_LOG_HMAC_KEY") -> "Redactor":
        raw = os.environ.get(env_name, "")
        if not raw:
            raise ValueError(f"missing {env_name}")
        version = os.environ.get(env_name + "_VERSION", "kv1")
        return cls(raw.encode("utf-8"), version)

    def digest(self, domain: str, value: Any, *, length: int = 32) -> str:
        if not SAFE_TOKEN_RE.fullmatch(domain.replace("_", "a")):
            raise ValueError("invalid hash domain")
        payload = domain.encode("utf-8") + b"\x00" + canonical_json(value).encode("utf-8")
        hex_digest = hmac.new(self._key, payload, hashlib.sha256).hexdigest()
        return f"{self.key_version}:{domain}:{hex_digest[:length]}"


def text_meta(value: Any, redactor: Redactor, domain: str = "text") -> dict[str, Any]:
    s = "" if value is None else str(value)
    return {
        "char_count": len(s),
        "utf8_bytes": len(s.encode("utf-8")),
        "value_hmac": redactor.digest(domain, s),
    }


def redact_inline_text(value: Any) -> str:
    """防御性内联脱敏（仅用于确需短文本诊断的非自由文本字段，不用于参数原文）。"""
    s = "" if value is None else str(value)
    s = BEARER_RE.sub("Bearer <REDACTED>", s)
    s = SECRET_ASSIGN_RE.sub("secret=<REDACTED>", s)
    s = JWT_RE.sub("<JWT_REDACTED>", s)
    s = API_KEY_RE.sub("<APIKEY_REDACTED>", s)
    s = ID_CARD_RE.sub("<IDCARD_REDACTED>", s)
    s = PHONE_RE.sub("<PHONE_REDACTED>", s)
    s = LONG_HEX_SECRET_RE.sub("<HEX_REDACTED>", s)
    return s


def _safe_plain(key: str, value: Any) -> Any:
    if key in DATE_KEYS:
        if isinstance(value, str) and (DATE_RE.fullmatch(value) or MONTH_RE.fullmatch(value)):
            return value
        raise ValueError("unsafe date")
    if key in VIEW_KEYS:
        if isinstance(value, str) and VIEW_NAME_RE.fullmatch(value):
            return value
        raise ValueError("unsafe view")
    if isinstance(value, bool):
        return value
    if type(value) is int and -10**9 <= value <= 10**9:
        return value
    if isinstance(value, str) and SAFE_TOKEN_RE.fullmatch(value):
        return value
    raise ValueError("unsafe scalar")


def sanitize_params(params: Mapping[str, Any] | None, redactor: Redactor) -> dict[str, Any]:
    """输出安全参数摘要与用于同参去重的规范化摘要哈希；原始敏感值绝不入返回字典。"""
    params = params or {}
    fields: dict[str, Any] = {}
    omitted_keys: list[str] = []
    hidden_for_digest: dict[str, Any] = {}

    def remember_hidden(key: str, value: Any) -> None:
        # 仅把整体 HMAC 放入返回结果，同时所有原文只参与 HMAC 计算后释放。
        hidden_for_digest[key] = value

    for raw_key in sorted(params, key=lambda k: str(k)):
        key = str(raw_key)
        value = params[raw_key]
        if not SAFE_NAME_RE.fullmatch(key):
            omitted_keys.append("other_nonidentifier_key")
            remember_hidden("nonidentifier_key_hmac", redactor.digest("key", key))
            continue
        if value is None or value == "":
            continue
        try:
            if key in PLAIN_SCALAR_KEYS:
                if isinstance(value, (list, tuple, dict)):
                    raise ValueError("non-scalar")
                fields[key] = _safe_plain(key, value)
            elif key in DATE_KEYS:
                fields[key] = _safe_plain(key, value)
            elif key in VIEW_KEYS:
                fields[key] = _safe_plain(key, value)
            elif key in ENUM_INTENT_KEYS:
                if isinstance(value, str) and value in SAFE_SCENES:
                    fields[key] = value
                else:
                    fields["scene_hmac"] = redactor.digest("scene", value)
            elif key in HMAC_VALUE_KEYS:
                # 部门集合按集合语义排序使哈希稳定；其余列表保留顺序并逐项 HMAC。
                if isinstance(value, (list, tuple)):
                    vals = sorted(value, key=str) if key in ("departments", "org_ids") else list(value)
                    fields[key + "_hmac"] = [redactor.digest("param_" + key, v) for v in vals]
                else:
                    fields[key + "_hmac"] = redactor.digest("param_" + key, value)
            elif key in TEXT_META_KEYS or isinstance(value, (dict, list)):
                meta = text_meta(canonical_json(value) if isinstance(value, (dict, list)) else value, redactor, "param_" + key)
                fields[key + "_meta"] = meta
                remember_hidden(key, value)
            else:
                omitted_keys.append(key)
                remember_hidden(key, value)
        except (ValueError, TypeError):
            # 白名单字段若混入手机号/token/长文本等异常形态，降级为 HMAC，绝不明文回退。
            fields[key + "_hmac"] = redactor.digest("param_" + key, value)
            omitted_keys.append(key + "(coerced_hmac)")

    omitted_hash = redactor.digest("omitted_params", hidden_for_digest) if hidden_for_digest else None
    canonical_material = {"fields": fields, "omitted_values_hmac": omitted_hash}
    digest_plain = hashlib.sha256(canonical_json(canonical_material).encode("utf-8")).hexdigest()
    return {
        "fields": fields,
        "omitted_keys": sorted(set(omitted_keys)),
        "omitted_values_hmac": omitted_hash,
        "params_digest": digest_plain,
    }
