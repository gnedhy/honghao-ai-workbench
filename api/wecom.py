"""企业微信：网页授权登录、通讯录同步，以及账号与成员的绑定。

通讯录是人员和部门的唯一来源：同步只带来名单，成员第一次从企业微信进入时才建账号。
应用 Secret 只从环境变量读取，不写入数据库、日志或接口响应。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import threading
from concurrent.futures import ThreadPoolExecutor
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote
from uuid import uuid4

import httpx
import psycopg

from api import organization
from api.authorization import AuthorizationStore
from api.identity import IdentityStore, _hash_password, wecom_avatar
from api.postgres import transaction

API_BASE = "https://qyapi.weixin.qq.com"
AUTHORIZE_URL = "https://open.weixin.qq.com/connect/oauth2/authorize"
STATE_TTL_SECONDS = 10 * 60
STATE_COOKIE_NAME = "honghao_wecom_state"
AUTO_SYNC_AFTER = timedelta(hours=24)
AUTO_RETRY_AFTER = timedelta(hours=1)
# 一次同步要停用的账号超过这个数量和比例时，先让管理员确认：可见范围配错会让大批成员“消失”。
CONFIRM_DISABLE_MIN = 3
CONFIRM_DISABLE_RATIO = 0.2
# 测试用：替换 HTTP 传输层，不发真实请求。
TRANSPORT: httpx.BaseTransport | None = None

_TOKEN_EXPIRED = {40014, 42001}
# 文本卡片：标题最多 128 字、描述最多 512 字（含换行标签），超出时企业微信自己截断；这里先收好，截断处补省略号。
CARD_TITLE_LIMIT = 128
CARD_TEXT_LIMIT = 512


def card_description(text: str) -> str:
    """把纯文本转成卡片描述：转义 HTML，换行改成 <br>，超长时从尾部截掉并补「…」。"""
    def render(value: str) -> str:
        return "<br>".join(html.escape(line, quote=False) for line in value.strip().split("\n"))

    value = text.strip()
    rendered = render(value)
    while len(rendered) > CARD_TEXT_LIMIT and value:
        value = value[:-max(1, len(rendered) - CARD_TEXT_LIMIT)].rstrip()
        rendered = render(value + "…")
    return rendered


class WeComError(Exception):
    """企业微信接口调用失败；message 可以直接给管理员看，不含凭据。"""

    def __init__(self, message: str, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code


class SyncNeedsConfirmation(Exception):
    def __init__(self, names: list[str]) -> None:
        super().__init__("本次同步会停用较多账号，需要确认")
        self.names = names


class LoginDenied(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class WeComConfig:
    corp_id: str
    agent_id: str
    secret: str = field(repr=False)
    public_url: str
    api_base: str = API_BASE

    @classmethod
    def from_environment(cls, environ: dict[str, str] | None = None) -> "WeComConfig | None":
        env = os.environ if environ is None else environ
        values = {name: env.get(name, "").strip() for name in (
            "HONGHAO_WECOM_CORP_ID", "HONGHAO_WECOM_AGENT_ID", "HONGHAO_WECOM_SECRET", "HONGHAO_PUBLIC_URL")}
        if not any(values[name] for name in ("HONGHAO_WECOM_CORP_ID", "HONGHAO_WECOM_AGENT_ID", "HONGHAO_WECOM_SECRET")):
            return None
        missing = [name for name, value in values.items() if not value]
        if missing:
            raise ValueError("企业微信配置不完整，缺少：" + "、".join(missing))
        public_url = values["HONGHAO_PUBLIC_URL"].rstrip("/")
        if not re.fullmatch(r"https?://[^/\s?#]+", public_url):
            raise ValueError("HONGHAO_PUBLIC_URL 须为不带路径的访问地址，例如 https://ai.example.com")
        return cls(values["HONGHAO_WECOM_CORP_ID"], values["HONGHAO_WECOM_AGENT_ID"], values["HONGHAO_WECOM_SECRET"],
                   public_url, env.get("HONGHAO_WECOM_API_BASE", "").strip().rstrip("/") or API_BASE)

    @property
    def callback_url(self) -> str:
        return self.public_url + "/api/auth/wecom/callback"

    @property
    def secure_cookies(self) -> bool:
        return self.public_url.startswith("https://")

    def authorize_url(self, state: str) -> str:
        """一律静默授权，只换成员 userid，不取头像等个人信息。"""
        return (f"{AUTHORIZE_URL}?appid={quote(self.corp_id, safe='')}&redirect_uri={quote(self.callback_url, safe='')}"
                f"&response_type=code&scope=snsapi_base&state={quote(state, safe='')}&agentid={quote(self.agent_id, safe='')}#wechat_redirect")

    def _state_key(self) -> bytes:
        return hashlib.sha256(b"honghao-wecom-state:" + self.secret.encode("utf-8")).digest()

    def sign_state(self, next_path: str, nonce: str, *, now: float | None = None) -> str:
        """生成登录流程 Cookie 的值；授权链接里的 state 只放 nonce（企业微信只接受字母数字）。"""
        payload = json.dumps({"n": nonce, "p": safe_next(next_path), "x": int((time.time() if now is None else now) + STATE_TTL_SECONDS)},
                             separators=(",", ":")).encode("utf-8")
        body = base64.urlsafe_b64encode(payload).rstrip(b"=").decode("ascii")
        signature = hmac.new(self._state_key(), body.encode("ascii"), hashlib.sha256).hexdigest()
        return body + "." + signature

    def read_state(self, cookie: str | None, nonce: str | None, *, now: float | None = None) -> str | None:
        """校验 Cookie 签名、有效期及与回跳 state 的对应，返回登录后要去的站内路径。"""
        body, _, signature = (cookie or "").partition(".")
        expected = hmac.new(self._state_key(), body.encode("ascii", "ignore"), hashlib.sha256).hexdigest()
        if not nonce or not hmac.compare_digest(signature, expected):
            return None
        try:
            payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
            if not hmac.compare_digest(str(payload["n"]), nonce) or int(payload["x"]) < (time.time() if now is None else now):
                return None
            return safe_next(str(payload["p"]))
        except (ValueError, KeyError, TypeError):
            return None


def safe_next(path: str) -> str:
    """只接受站内路径，避免登录后被带去别的站点。"""
    if not path.startswith("/") or path.startswith("//") or "\\" in path or any(ord(c) < 32 for c in path) or path.startswith("/api/"):
        return "/"
    return path[:500]


class WeComClient:
    def __init__(self, config: WeComConfig) -> None:
        self.config = config
        self._lock = threading.Lock()
        self._token: str | None = None
        self._token_expires = 0.0

    def _request(self, method: str, path: str, params: dict[str, Any], body: dict[str, Any] | None = None) -> dict[str, Any]:
        try:
            with httpx.Client(base_url=self.config.api_base, timeout=10, transport=TRANSPORT) as http:
                response = http.request(method, path, params=params, json=body)
                response.raise_for_status()
                data = response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise WeComError("连不上企业微信接口，请稍后重试") from error
        if not isinstance(data, dict):
            raise WeComError("企业微信接口返回了无法识别的内容")
        code = int(data.get("errcode") or 0)
        if code:
            raise WeComError(_error_message(code), code)
        return data

    def _access_token(self, *, refresh: bool = False) -> str:
        with self._lock:
            if refresh or not self._token or time.time() >= self._token_expires:
                data = self._request("GET", "/cgi-bin/gettoken", {"corpid": self.config.corp_id, "corpsecret": self.config.secret})
                self._token = str(data["access_token"])
                self._token_expires = time.time() + max(60, int(data.get("expires_in", 7200)) - 300)
            return self._token

    def call(self, method: str, path: str, params: dict[str, Any] | None = None, body: dict[str, Any] | None = None) -> dict[str, Any]:
        try:
            return self._request(method, path, {**(params or {}), "access_token": self._access_token()}, body)
        except WeComError as error:
            if error.code not in _TOKEN_EXPIRED:
                raise
        return self._request(method, path, {**(params or {}), "access_token": self._access_token(refresh=True)}, body)

    def userid_for_code(self, code: str) -> str | None:
        """网页授权 code 换成员 userid；不是本企业成员时为 None。"""
        data = self.call("GET", "/cgi-bin/auth/getuserinfo", {"code": code})
        userid = data.get("userid") or data.get("UserId")
        return str(userid) if userid else None

    def send_card(self, title: str, text: str, url: str, *, button: str = "详情", userids: list[str] | None = None,
                  departments: list[int] | None = None) -> list[str]:
        """发应用文本卡片消息，点开后在企业微信里打开 url（应用内免登录）。

        userids 和 departments 都为 None 时发给应用可见范围内的全员。返回企业微信没能送达的成员 userid 和部门（"party:<id>"）。
        """
        users, parties = list(userids or []), [str(value) for value in departments or []]
        # 官方每次最多 1000 个成员、100 个部门；超出时分几次发。
        rounds = max(-(-len(users) // 1000), -(-len(parties) // 100)) if userids is not None or departments is not None else 1
        invalid: list[str] = []
        for index in range(rounds):
            batch_users, batch_parties = users[index * 1000:(index + 1) * 1000], parties[index * 100:(index + 1) * 100]
            target = ({"touser": "@all"} if userids is None and departments is None else
                      {key: "|".join(values) for key, values in (("touser", batch_users), ("toparty", batch_parties)) if values})
            data = self.call("POST", "/cgi-bin/message/send", body={
                **target, "msgtype": "textcard", "agentid": int(self.config.agent_id),
                "textcard": {"title": title[:CARD_TITLE_LIMIT], "description": card_description(text), "url": url, "btntxt": button[:4]}})
            invalid += [value for value in str(data.get("invaliduser") or "").split("|") if value]
            invalid += ["party:" + value for value in str(data.get("invalidparty") or "").split("|") if value]
        return invalid

    def member(self, userid: str) -> dict[str, Any]:
        return _member(self.call("GET", "/cgi-bin/user/get", {"userid": userid}))

    def departments(self) -> list[dict[str, Any]]:
        rows = self.call("GET", "/cgi-bin/department/list").get("department") or []
        return [{"id": int(row["id"]), "name": str(row.get("name") or row["id"]).strip() or str(row["id"]),
                 "parent_id": int(row["parentid"]) if row.get("parentid") else None, "order": int(row.get("order") or 0)} for row in rows]

    def members(self, department_ids: list[int]) -> list[dict[str, Any]]:
        """逐个部门读取成员：官方接口不保证递归返回子部门成员。"""
        found: dict[str, dict[str, Any]] = {}
        if department_ids:
            self._access_token()
        # 并行读取：部门多时逐个请求要半分钟以上。结果仍按部门顺序合并，保证同一成员取到的记录稳定。
        with ThreadPoolExecutor(max_workers=8) as pool:
            pages = list(pool.map(lambda value: self.call("GET", "/cgi-bin/user/list", {"department_id": value}).get("userlist") or [], department_ids))
        for rows in pages:
            for row in rows:
                member = _member(row)
                found.setdefault(member["userid"], member)
        return list(found.values())


def _member(row: dict[str, Any]) -> dict[str, Any]:
    departments = [int(value) for value in row.get("department") or []]
    main = row.get("main_department")
    return {"userid": str(row["userid"]), "name": str(row.get("name") or row["userid"]).strip() or str(row["userid"]),
            "department_ids": departments, "main_department_id": int(main) if main else (departments[0] if departments else None),
            "job_title": str(row.get("position") or "").strip()[:100] or None,
            # 与 department 一一对应，1 表示是该部门负责人；接口不返回时为空。
            "leader_department_ids": [d for d, lead in zip(departments, row.get("is_leader_in_dept") or []) if str(lead) == "1"],
            "direct_leader_userids": [str(value) for value in row.get("direct_leader") or []],
            # 1 已激活，2 已禁用，4 未激活，5 退出企业；接口不返回时按在职处理。
            "active": int(row.get("status") or 1) not in (2, 5)}


def _error_message(code: int) -> str:
    known = {
        40001: "应用 Secret 不正确，请检查服务器上的企业微信配置",
        40013: "企业 ID 不正确，请检查服务器上的企业微信配置",
        40029: "登录凭证已失效，请重新从企业微信打开",
        40056: "应用 AgentId 不正确，请检查服务器上的企业微信配置",
        48002: "应用没有调用这个接口的权限，请在企业微信后台检查应用权限",
        60011: "应用的可见范围不包含这些部门或成员，请在企业微信后台调整可见范围",
        60020: "服务器 IP 不在应用的企业可信 IP 里，请在企业微信后台添加",
        60111: "企业微信里找不到这名成员",
    }
    return known.get(code, f"企业微信接口返回错误（{code}）")


def _now() -> str:
    return datetime.now(UTC).isoformat()


def department_key(wecom_id: int) -> str:
    return f"wecom-{wecom_id}"


class DirectoryStore:
    def __init__(self, url: str, config: WeComConfig | None, identities: IdentityStore) -> None:
        self.url = url
        self.config = config
        self.identities = identities
        self.client = WeComClient(config) if config is not None else None
        self._sync_lock = threading.Lock()

    # ---- 状态 ----

    def managed(self) -> bool:
        """部门和人员归属是否已交给通讯录；是则不再接受手工修改。"""
        if self.config is not None:
            return True
        with transaction(self.url) as db:
            return db.execute("SELECT 1 FROM organization_departments WHERE wecom_id IS NOT NULL LIMIT 1").fetchone() is not None

    def status(self) -> dict[str, Any]:
        with transaction(self.url) as db:
            last = db.execute("SELECT status,finished_at,trigger,error,department_count,member_count,disabled_count,restored_count FROM wecom_sync_runs ORDER BY _order DESC LIMIT 1").fetchone()
            success = db.execute("SELECT finished_at FROM wecom_sync_runs WHERE status='succeeded' ORDER BY _order DESC LIMIT 1").fetchone()
            departments = {row[0]: (row[1], row[2]) for row in db.execute("SELECT wecom_id,name,parent_id FROM organization_departments WHERE wecom_id IS NOT NULL")}
            by_key = {department_key(wecom_id): value for wecom_id, value in departments.items()}
            accounts = {row[0]: (row[1], row[2], bool(row[3])) for row in db.execute("SELECT wecom_userid,id,display_name,is_active FROM identity_users WHERE wecom_userid IS NOT NULL")}
            members = [{"userid": userid, "name": name, "department": _path(by_key, department_key(main)) if main else "",
                        "job_title": job_title, "account_id": accounts.get(userid, (None,))[0]}
                       for userid, name, main, job_title in db.execute("SELECT userid,name,main_department_id,job_title FROM wecom_members ORDER BY _order")]
            unbound = db.execute("SELECT id,display_name FROM identity_users WHERE wecom_userid IS NULL AND is_active=1").fetchall()
        free: dict[str, list[str]] = {}
        for member in members:
            if member["account_id"] is None:
                free.setdefault(member["name"], []).append(member["userid"])
        return {
            "configured": self.config is not None,
            "managed": self.config is not None or bool(departments),
            "department_count": len(departments),
            "member_count": len(members),
            "opened_count": sum(1 for member in members if member["account_id"]),
            "last_run": None if last is None else dict(zip(("status", "finished_at", "trigger", "error", "department_count", "member_count", "disabled_count", "restored_count"), last)),
            "last_success_at": success[0] if success else None,
            "members": members,
            "suggestions": {account_id: free[name] for account_id, name in unbound if name in free},
        }

    def auto_sync_due(self) -> bool:
        if self.config is None:
            return False
        with transaction(self.url) as db:
            success = db.execute("SELECT finished_at FROM wecom_sync_runs WHERE status='succeeded' ORDER BY _order DESC LIMIT 1").fetchone()
            attempt = db.execute("SELECT finished_at FROM wecom_sync_runs ORDER BY _order DESC LIMIT 1").fetchone()
        now = datetime.now(UTC)
        if success and now - datetime.fromisoformat(success[0]) < AUTO_SYNC_AFTER:
            return False
        return attempt is None or now - datetime.fromisoformat(attempt[0]) >= AUTO_RETRY_AFTER

    # ---- 同步 ----

    def sync(self, *, trigger: str, actor_id: str | None = None, confirm: bool = False) -> dict[str, Any]:
        if self.client is None:
            raise WeComError("还没有配置企业微信")
        with self._sync_lock:
            started = _now()
            try:
                departments = self.client.departments()
                members = [member for member in self.client.members([row["id"] for row in departments]) if member["active"]]
                if not departments or not members:
                    # 空名单多半是可见范围或权限出了问题，保留上一份。
                    raise WeComError("企业微信返回的部门或成员为空，已保留上一次的名单")
            except WeComError as error:
                self._record(started, trigger, actor_id, "failed", error=str(error))
                raise
            try:
                counts = self._apply(departments, members, confirm=confirm)
            except SyncNeedsConfirmation as pending:
                self._record(started, trigger, actor_id, "needs_confirmation", departments=len(departments), members=len(members),
                             disabled=len(pending.names), error=f"会停用 {len(pending.names)} 个账号，等待管理员确认")
                raise
            self._record(started, trigger, actor_id, "succeeded", departments=len(departments), members=len(members), **counts)
            return self.status()

    def _record(self, started: str, trigger: str, actor_id: str | None, status: str, *, departments: int = 0, members: int = 0,
                disabled: int = 0, restored: int = 0, error: str | None = None) -> None:
        with transaction(self.url, write=True) as db:
            db.execute("INSERT INTO wecom_sync_runs (started_at,finished_at,trigger,actor_user_id,status,department_count,member_count,disabled_count,restored_count,error) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                       (started, _now(), trigger, actor_id, status, departments, members, disabled, restored, error))
            if status == "succeeded" and trigger == "manual":
                AuthorizationStore(self.url).audit("directory.synced", actor_user_id=actor_id, target_type="directory", target_id="wecom", connection=db)

    def _apply(self, departments: list[dict[str, Any]], members: list[dict[str, Any]], *, confirm: bool) -> dict[str, int]:
        by_userid = {member["userid"]: member for member in members}
        ids = {row["id"] for row in departments}
        with transaction(self.url, write=True) as db:
            bound = db.execute("SELECT id,wecom_userid,display_name,is_active,wecom_disabled_at FROM identity_users WHERE wecom_userid IS NOT NULL").fetchall()
            leaving = [row for row in bound if row[1] not in by_userid and row[3]]
            active_bound = sum(1 for row in bound if row[3])
            if not confirm and len(leaving) >= CONFIRM_DISABLE_MIN and len(leaving) > active_bound * CONFIRM_DISABLE_RATIO:
                raise SyncNeedsConfirmation([row[2] for row in leaving])
            # AI 账号的部门由管理员指定，同步后放回原处；部门已撤销的不放回。
            ai_homes = db.execute("SELECT m.user_id,m.department_id FROM organization_memberships m JOIN identity_users u ON u.id=m.user_id WHERE u.is_ai AND m.is_primary=1").fetchall()
            # 整表替换：部门只是描述信息，不带业务授权。
            db.execute("DELETE FROM organization_memberships")
            db.execute("DELETE FROM organization_departments")
            taken: set[tuple[str | None, str]] = set()
            ordered, pending = [], sorted(departments, key=lambda row: (-row["order"], row["id"]))  # 企业微信里 order 大的排在前面
            placed: set[int] = set()
            while pending:
                ready = [row for row in pending if row["parent_id"] not in ids or row["parent_id"] in placed]
                if not ready:  # 环形的上下级关系不应出现；出现时当作顶级部门，不丢数据。
                    ready = pending[:1]
                    ready[0]["parent_id"] = None
                ordered += ready
                placed.update(row["id"] for row in ready)
                pending = [row for row in pending if row["id"] not in placed]
            for row in ordered:
                parent = department_key(row["parent_id"]) if row["parent_id"] in ids else None
                name = row["name"][:100]
                if (parent, name.lower()) in taken:  # 可见范围外的上级被折叠后可能重名。
                    name = f"{name[:80]}（{row['id']}）"
                taken.add((parent, name.lower()))
                db.execute("INSERT INTO organization_departments (id,name,parent_id,wecom_id) VALUES (%s,%s,%s,%s)", (department_key(row["id"]), name, parent, row["id"]))
            db.execute("DELETE FROM wecom_members")
            db.cursor().executemany("INSERT INTO wecom_members (userid,name,department_ids,main_department_id,job_title,leader_department_ids,direct_leader_userids) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                                    [(m["userid"], m["name"][:100], m["department_ids"], m["main_department_id"], m["job_title"], m["leader_department_ids"], m["direct_leader_userids"]) for m in members])
            db.execute("UPDATE identity_users SET department=NULL WHERE wecom_userid IS NULL AND department IS NOT NULL")
            kept = {department_key(row["id"]) for row in departments}
            for account_id, department_id in ai_homes:
                if department_id in kept:
                    organization.assign(db, account_id, department_id, [])
            restored = 0
            for account_id, userid, _, is_active, disabled_at in bound:
                member = by_userid.get(userid)
                if member is None:
                    organization.assign(db, account_id, None, [])
                    continue
                self._place(db, account_id, member, ids)
                if not is_active and disabled_at:
                    self.identities.update_user(account_id, is_active=True)
                    db.execute("UPDATE identity_users SET wecom_disabled_at=NULL WHERE id=%s", (account_id,))
                    restored += 1
            for account_id, *_ in leaving:
                self.identities.update_user(account_id, is_active=False)
                db.execute("UPDATE identity_users SET wecom_disabled_at=%s WHERE id=%s", (_now(), account_id))
                AuthorizationStore(self.url).audit("user.wecom.left", actor_user_id=None, target_type="account", target_id=account_id, connection=db)
        return {"disabled": len(leaving), "restored": restored}

    def _place(self, db: psycopg.Connection, account_id: str, member: dict[str, Any], known: set[int] | None = None) -> None:
        """按通讯录设置账号的姓名和部门。"""
        if known is None:
            known = {row[0] for row in db.execute("SELECT wecom_id FROM organization_departments WHERE wecom_id IS NOT NULL")}
        departments = [value for value in dict.fromkeys(member["department_ids"]) if value in known]
        primary = member["main_department_id"] if member["main_department_id"] in departments else (departments[0] if departments else None)
        # 只记主部门；成员在企业微信里挂的其他部门不带进来。
        organization.assign(db, account_id, department_key(primary) if primary else None, [])
        db.execute("UPDATE identity_users SET display_name=%s WHERE id=%s", (member["name"][:100], account_id))

    # ---- 绑定 ----

    def bind(self, account_id: str, userid: str | None, *, actor_id: str) -> dict[str, Any] | None:
        with transaction(self.url, write=True) as db:
            organization.require_admin(db, actor_id)
            row = db.execute("SELECT source,wecom_userid,access_level FROM identity_users WHERE id=%s FOR UPDATE", (account_id,)).fetchone()
            if row is None:
                return None
            # 换绑等于把这个管理员账号交给别人登录。
            if row[2] == 5 and account_id != actor_id and not db.execute("SELECT is_owner FROM identity_users WHERE id=%s", (actor_id,)).fetchone()[0]:
                raise PermissionError("只有主管理员能调整其他管理员账号的企业微信绑定")
            if userid is None:
                if row[0] == "wecom":
                    raise ValueError("从企业微信开通的账号不能解除绑定，不再使用时请停用")
                db.execute("UPDATE identity_users SET wecom_userid=NULL,wecom_disabled_at=NULL WHERE id=%s", (account_id,))
                organization.assign(db, account_id, None, [])
                action = "user.wecom.unbound"
            else:
                if db.execute("SELECT is_ai FROM identity_users WHERE id=%s", (account_id,)).fetchone()[0]:
                    raise ValueError("AI 账号不能绑定企业微信成员")
                member = db.execute("SELECT userid,name,department_ids,main_department_id FROM wecom_members WHERE userid=%s", (userid,)).fetchone()
                if member is None:
                    raise ValueError("通讯录里没有这名成员，请先同步通讯录")
                if db.execute("SELECT 1 FROM identity_users WHERE wecom_userid=%s AND id<>%s", (userid, account_id)).fetchone():
                    raise LookupError("这名成员已经绑定了别的账号")
                db.execute("UPDATE identity_users SET wecom_userid=%s,wecom_disabled_at=NULL WHERE id=%s", (userid, account_id))
                self._place(db, account_id, dict(zip(("userid", "name", "department_ids", "main_department_id"), member)))
                action = "user.wecom.bound"
            AuthorizationStore(self.url).audit(action, actor_user_id=actor_id, target_type="account", target_id=account_id, connection=db)
        return self.identities.get_user(account_id)

    # ---- 登录 ----

    def account_for_login(self, userid: str) -> dict[str, Any]:
        """成员登录对应的账号；第一次进入时自动开通，带通讯录里的姓名和部门，只有 AI成果共享 的提报人权限。"""
        if self.client is None:
            raise WeComError("还没有配置企业微信")
        with transaction(self.url) as db:
            row = db.execute("SELECT id,is_active FROM identity_users WHERE wecom_userid=%s", (userid,)).fetchone()
            listed = db.execute("SELECT userid,name,department_ids,main_department_id FROM wecom_members WHERE userid=%s", (userid,)).fetchone()
        if row is not None:
            if not row[1]:
                raise LoginDenied("disabled")
            return self.identities.get_user(row[0])
        if listed is not None:
            member = dict(zip(("userid", "name", "department_ids", "main_department_id"), listed))
        else:
            # 上次同步之后才加入的成员：向企业微信确认后放行，名单等下次同步补齐。
            try:
                member = self.client.member(userid)
            except WeComError as error:
                if error.code in (60011, 60111):
                    raise LoginDenied("not_member") from error
                raise
            if not member["active"]:
                raise LoginDenied("not_member")
        with transaction(self.url) as db:
            # 已有同名的在用账号还没绑定成员：多半就是本人原来的账号，先由管理员绑定，避免再开一个空账号。
            if db.execute("SELECT 1 FROM identity_users WHERE display_name=%s AND wecom_userid IS NULL AND source='local' AND is_active=1",
                          (member["name"][:100],)).fetchone():
                raise LoginDenied("needs_binding")
        salt = os.urandom(16)
        account_id = str(uuid4())
        try:
            with transaction(self.url, write=True) as db:
                base = re.sub(r"[^A-Za-z0-9._-]", "_", userid)[:80] or "member"
                username, suffix = base, 1
                while db.execute("SELECT 1 FROM identity_users WHERE lower(username)=lower(%s)", (username,)).fetchone():
                    suffix += 1
                    username = f"{base}-{suffix}"
                # 随机密码不告诉任何人：这类账号只能从企业微信进入。
                db.execute("INSERT INTO identity_users (id, username, display_name, department, password_salt, password_hash, is_active, access_level, created_at, ai_enabled, admin_ai_customized, disabled_workbenches, wecom_userid, source, avatar_id) VALUES (%s,%s,%s,NULL,%s,%s,1,1,%s,0,false,%s,%s,'wecom',%s)",
                           (account_id, username, member["name"][:100], salt, _hash_password(secrets.token_urlsafe(32), salt), _now(), [], userid, wecom_avatar(userid)))
                if listed is None:
                    db.execute("INSERT INTO wecom_members (userid,name,department_ids,main_department_id,job_title,leader_department_ids,direct_leader_userids) VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (userid) DO NOTHING",
                               (userid, member["name"][:100], member["department_ids"], member["main_department_id"], member["job_title"], member["leader_department_ids"], member["direct_leader_userids"]))
                self._place(db, account_id, member)
                # 新成员默认只有 AI成果共享 的提报人权限，其余由管理员另外授予（2026-12-15 确认）。
                db.execute("INSERT INTO identity_user_scopes (user_id, scope_id, access_level) VALUES (%s, 'airesults', 2)", (account_id,))
                AuthorizationStore(self.url).audit("user.wecom.created", actor_user_id=account_id, target_type="account", target_id=account_id, connection=db)
        except psycopg.errors.UniqueViolation:
            # 同一成员同时打开两个页面：另一个请求已经建好账号。
            with transaction(self.url) as db:
                row = db.execute("SELECT id FROM identity_users WHERE wecom_userid=%s", (userid,)).fetchone()
            if row is None:
                raise
            account_id = row[0]
        return self.identities.get_user(account_id)

    def open_account(self, userid: str, *, actor_id: str) -> dict[str, Any]:
        """管理员提前为通讯录成员开通账号，便于在其第一次进入前设好授权。"""
        with transaction(self.url) as db:
            if db.execute("SELECT 1 FROM wecom_members WHERE userid=%s", (userid,)).fetchone() is None:
                raise LookupError("通讯录里没有这名成员，请先同步")
            if db.execute("SELECT 1 FROM identity_users WHERE wecom_userid=%s", (userid,)).fetchone() is not None:
                raise LookupError("这名成员已经有账号")
        try:
            user = self.account_for_login(userid)
        except LoginDenied as denied:
            raise LookupError("已有同名的未绑定账号，请在该账号上绑定这名成员" if denied.reason == "needs_binding" else "这名成员现在不能开通账号") from denied
        AuthorizationStore(self.url).audit("user.wecom.opened", actor_user_id=actor_id, target_type="account", target_id=user["id"])
        return user

    # ---- 清理 ----

    def retain_only(self, keep: list[str], *, apply: bool) -> dict[str, Any]:
        """只保留指定账号：其余账号停用（数据保留，可再启用），手工维护的部门清空，通讯录同步来的部门不动。默认只预检。"""
        with transaction(self.url, write=True) as db:
            accounts = db.execute("SELECT id,username,display_name,is_active,access_level FROM identity_users ORDER BY _order").fetchall()
            kept: dict[str, tuple] = {}
            for name in keep:
                matches = [row for row in accounts if name in (row[1], row[2])]
                if len(matches) != 1:
                    raise ValueError(f"“{name}”对应 {len(matches)} 个账号，须恰好一个")
                kept[matches[0][0]] = matches[0]
            if not any(row[3] and row[4] == 5 for row in kept.values()):
                raise ValueError("保留的账号里至少要有一个在用的系统管理员")
            others = [row for row in accounts if row[0] not in kept]
            departments = db.execute("SELECT count(*) FROM organization_departments WHERE wecom_id IS NULL").fetchone()[0]
            summary = {"applied": apply, "kept": [row[2] for row in kept.values()],
                       "disabled": [row[2] for row in others if row[3]], "already_disabled": sum(1 for row in others if not row[3]),
                       "departments_removed": departments}
            if not apply:
                return summary
            for row in others:
                if row[3]:
                    self.identities.update_user(row[0], is_active=False)
            db.execute("DELETE FROM organization_memberships WHERE department_id IN (SELECT id FROM organization_departments WHERE wecom_id IS NULL)")
            db.execute("DELETE FROM organization_departments WHERE wecom_id IS NULL")
            db.execute("UPDATE identity_users u SET department=NULL WHERE department IS NOT NULL AND NOT EXISTS "
                       "(SELECT 1 FROM organization_memberships m WHERE m.user_id=u.id AND m.is_primary=1)")
            AuthorizationStore(self.url).audit("directory.retained", actor_user_id=None, target_type="directory", target_id="accounts", connection=db)
        return summary


def _path(departments: dict[str, tuple[str, str | None]], key: str | None) -> str:
    names: list[str] = []
    seen: set[str] = set()
    while key and key in departments and key not in seen:
        seen.add(key)
        names.insert(0, departments[key][0])
        key = departments[key][1]
    return " / ".join(names)
