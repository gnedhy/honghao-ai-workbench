from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import psycopg
from api.postgres import transaction
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from api.authorization import AuthorizationStore
from api import organization


IDENTITY_SCHEMA_VERSION = 7
SESSION_COOKIE_NAME = "honghao_session"
SYSTEM_ADMIN_ROLE_ID = "system-admin"
# Explicit deployment policy for new and administrator-reset credentials.
INITIAL_ACCOUNT_PASSWORD = "123456"
# 预设头像的数量，图片在 public/avatars/001.webp … 100.webp。
AVATAR_COUNT = 100


def random_avatar() -> int:
    return 1 + secrets.randbelow(AVATAR_COUNT)


def wecom_avatar(wecom_userid: str) -> int:
    """企业微信成员的预设头像：由成员 ID 算出，固定不变。还没开账号的成员在成果卡片上先显示它，开账号时也给这一个，两处一致。"""
    return 1 + int.from_bytes(hashlib.sha256(wecom_userid.encode()).digest()[:8], "big") % AVATAR_COUNT

SCOPE_ACCESS_LEVELS = (2, 3, 4)
AI_SCOPES = ("tasks", "library", "plugins", "skills", "mcp", "crm", "mes")
SCOPE_IDS = ("airesults", "workmanagement", "knowledge", *AI_SCOPES)
# 团队工作的层级，系统管理员也要选；含义见 api/work_management_access.py。
ADMIN_SCOPES = ("workmanagement", *AI_SCOPES)

SYSTEM_ROLES: tuple[tuple[str, str], ...] = (
    (SYSTEM_ADMIN_ROLE_ID, "系统管理员"),
    ("knowledge-admin", "知识管理员"),
    ("employee", "普通员工"),
)
# 采购、研发、销售与总经办工作台已退役；迁移仍会写入这些系统角色，列表中不再展示
RETIRED_ROLES: tuple[tuple[str, str], ...] = (
    ("procurement", "采购"),
    ("research", "研发"),
    ("sales", "销售"),
    ("management", "总经办"),
)

_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1


class DuplicateIdentityError(Exception):
    pass


class LoginRefused(Exception):
    """密码登录被拒绝，reason：limited 输错太多次，closed 这个账号不能用密码登录，new_password 须先设定新密码，expired 临时密码过期，invalid 新密码不合要求。"""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


PASSWORD_MIN_LENGTH = 12
PASSWORD_FAILURE_LIMIT = 5
PASSWORD_FAILURE_WINDOW = timedelta(minutes=15)
TEMPORARY_PASSWORD_TTL = timedelta(hours=24)
# 去掉容易看错的字符，便于口头或手工转告。
_TEMPORARY_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _recent_failures(connection: psycopg.Connection, user_id: str) -> int:
    since = (datetime.now(UTC) - PASSWORD_FAILURE_WINDOW).isoformat()
    return connection.execute("SELECT count(*) FROM identity_password_failures WHERE user_id=%s AND attempted_at>%s", (user_id, since)).fetchone()[0]


class IdentityStore:
    def __init__(self, url: str) -> None:
        self.url = url


    def create_user(
        self,
        *,
        username: str,
        display_name: str,
        department: str | None,
        password: str,
        is_system_admin: bool = False,
        ai_enabled: bool | None = None,
        scope_levels: dict[str, int] | None = None,
        disabled_workbenches: list[str] | None = None,
        primary_department_id: str | None = None,
        additional_department_ids: list[str] | None = None,
        must_change_password: bool = False,
    ) -> dict[str, Any]:
        normalized_scopes = _validate_scope_levels(scope_levels or {})
        customized = is_system_admin and (ai_enabled is not None or scope_levels is not None)
        if is_system_admin:
            normalized_scopes = {k: v for k, v in normalized_scopes.items() if k in ADMIN_SCOPES}
        salt = os.urandom(16)
        password_hash = _hash_password(password, salt)
        user_id = str(uuid4())
        created_at = datetime.now(UTC).isoformat()
        try:
            with transaction(self.url, write=True) as connection:

                connection.execute(
                    "INSERT INTO identity_users (id, username, display_name, department, password_salt, password_hash, is_active, access_level, created_at, ai_enabled, admin_ai_customized, disabled_workbenches, avatar_id, must_change_password, is_owner) VALUES (%s, %s, %s, %s, %s, %s, 1, %s, %s, %s, %s, %s, %s, %s, %s AND NOT EXISTS (SELECT 1 FROM identity_users WHERE is_owner))",
                    (user_id, username, display_name, department, salt, password_hash, 5 if is_system_admin else 1, created_at, int(bool(ai_enabled)), customized, sorted(set(disabled_workbenches or [])), random_avatar(), must_change_password, is_system_admin),
                )
                connection.cursor().executemany(
                    "INSERT INTO identity_user_scopes (user_id, scope_id, access_level) VALUES (%s, %s, %s)",
                    [(user_id, scope_id, level) for scope_id, level in normalized_scopes.items()],
                )
                primary = primary_department_id or (organization.legacy_department(connection, department) if department and department.strip() else None)
                organization.assign(connection, user_id, primary, additional_department_ids or [])
        except psycopg.IntegrityError as error:
            raise DuplicateIdentityError from error
        user = self.get_user(user_id)
        if user is None:
            raise RuntimeError("Created user is unavailable")
        return user

    def create_role(self, name: str) -> dict[str, Any]:
        role = {"id": str(uuid4()), "name": name, "system": False}
        try:
            with transaction(self.url, write=True) as connection:
                connection.execute(
                    "INSERT INTO identity_roles (id, name, system) VALUES (%s, %s, 0)",
                    (role["id"], role["name"]),
                )
        except psycopg.IntegrityError as error:
            raise DuplicateIdentityError from error
        return role

    def list_roles(self) -> list[dict[str, Any]]:
        with transaction(self.url) as connection:
            rows = connection.execute(
                "SELECT id, name, system FROM identity_roles ORDER BY _order"
            ).fetchall()
        return [
            {"id": str(row[0]), "name": str(row[1]), "system": bool(row[2])}
            for row in rows if str(row[0]) not in dict(RETIRED_ROLES)
        ]

    def login(self, username: str, password: str, ttl_seconds: int, *, staff_use_wecom: bool = False,
              new_password: str | None = None) -> tuple[dict[str, Any], str] | None:
        """staff_use_wecom：员工从企业微信进入时，只有系统管理员和 AI 账号能用密码登录。"""
        with transaction(self.url) as connection:
            row = connection.execute(
                "SELECT id, password_salt, password_hash, is_active, access_level=5 OR is_ai, must_change_password, temporary_password_expires_at FROM identity_users WHERE translate(username,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz') = translate(%s,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')",
                (username,),
            ).fetchone()
        if row is None:
            _hash_password(password, bytes(16))
            return None
        user_id = str(row[0])
        if not hmac.compare_digest(_hash_password(password, bytes(row[1])), bytes(row[2])):
            now = datetime.now(UTC)
            with transaction(self.url, write=True) as connection:
                connection.execute("DELETE FROM identity_password_failures WHERE user_id=%s AND attempted_at<=%s", (user_id, (now - PASSWORD_FAILURE_WINDOW).isoformat()))
                limited = _recent_failures(connection, user_id) >= PASSWORD_FAILURE_LIMIT
                if not limited:
                    connection.execute("INSERT INTO identity_password_failures (user_id,attempted_at) VALUES (%s,%s)", (user_id, now.isoformat()))
            if limited:
                raise LoginRefused("limited")
            return None
        if not bool(row[3]):
            return None
        with transaction(self.url) as connection:
            if _recent_failures(connection, user_id) >= PASSWORD_FAILURE_LIMIT:
                raise LoginRefused("limited")
        if staff_use_wecom and not row[4]:
            raise LoginRefused("closed")
        if row[5] and row[6] is not None and str(row[6]) <= datetime.now(UTC).isoformat():
            raise LoginRefused("expired")
        if bool(row[5]) != (new_password is not None):
            raise LoginRefused("new_password" if row[5] else "invalid")
        if new_password is not None and (not PASSWORD_MIN_LENGTH <= len(new_password) <= 1000 or new_password == password):
            raise LoginRefused("invalid")

        token = secrets.token_urlsafe(32)
        token_hash = _hash_session_token(token)
        created_at = datetime.now(UTC)
        expires_at = created_at + timedelta(seconds=ttl_seconds)
        with transaction(self.url, write=True) as connection:
            # Recheck credentials under the same write lock as session insertion:
            # a password change must not be followed by a late old-password session.

            valid = connection.execute(
                "SELECT 1 FROM identity_users WHERE id=%s AND password_hash=%s AND password_salt=%s AND is_active=1",
                (user_id, row[2], row[1]),
            ).fetchone()
            if valid is None:
                return None
            # 同时发来的多次猜测也按次数算，超过后猜对也不放行。
            if _recent_failures(connection, user_id) >= PASSWORD_FAILURE_LIMIT:
                raise LoginRefused("limited")
            if new_password is not None:
                salt = os.urandom(16)
                connection.execute("UPDATE identity_users SET password_salt=%s,password_hash=%s,must_change_password=false,temporary_password_expires_at=NULL WHERE id=%s", (salt, _hash_password(new_password, salt), user_id))
                connection.execute("DELETE FROM identity_sessions WHERE user_id=%s", (user_id,))
                AuthorizationStore(self.url).audit("password.changed", actor_user_id=user_id, target_type="account", target_id=user_id, connection=connection)
            connection.execute(
                "INSERT INTO identity_sessions (token_hash, user_id, created_at, expires_at) VALUES (%s, %s, %s, %s)",
                (token_hash, str(row[0]), created_at.isoformat(), expires_at.isoformat()),
            )
        user = self.get_user(str(row[0]))
        if user is None:
            return None
        return user, token

    def create_session(self, user_id: str, ttl_seconds: int, *, via_wecom: bool = False) -> str | None:
        """为已通过企业微信确认身份的在用账号建立会话。"""
        token = secrets.token_urlsafe(32)
        created_at = datetime.now(UTC)
        with transaction(self.url, write=True) as connection:
            if connection.execute("SELECT 1 FROM identity_users WHERE id=%s AND is_active=1", (user_id,)).fetchone() is None:
                return None
            connection.execute(
                "INSERT INTO identity_sessions (token_hash, user_id, created_at, expires_at, via_wecom) VALUES (%s, %s, %s, %s, %s)",
                (_hash_session_token(token), user_id, created_at.isoformat(), (created_at + timedelta(seconds=ttl_seconds)).isoformat(), via_wecom),
            )
        return token

    def session_via_wecom(self, token: str) -> bool:
        with transaction(self.url) as connection:
            row = connection.execute("SELECT via_wecom FROM identity_sessions WHERE token_hash=%s", (_hash_session_token(token),)).fetchone()
        return bool(row and row[0])

    def reset_own_password(self, user_id: str, token: str, new: str) -> bool:
        """从企业微信进入的本人不填原密码重设密码：留下当前登录，其余退出。"""
        if not PASSWORD_MIN_LENGTH <= len(new) <= 1000:
            raise ValueError("新密码长度不合要求")
        salt = os.urandom(16)
        with transaction(self.url, write=True) as connection:
            token_hash = _hash_session_token(token)
            if connection.execute("SELECT 1 FROM identity_sessions s JOIN identity_users u ON u.id=s.user_id WHERE s.token_hash=%s AND s.user_id=%s AND s.via_wecom AND s.expires_at>%s AND u.is_active=1",
                                  (token_hash, user_id, datetime.now(UTC).isoformat())).fetchone() is None:
                return False
            connection.execute("UPDATE identity_users SET password_salt=%s,password_hash=%s,must_change_password=false,temporary_password_expires_at=NULL WHERE id=%s", (salt, _hash_password(new, salt), user_id))
            connection.execute("DELETE FROM identity_sessions WHERE user_id=%s AND token_hash<>%s", (user_id, token_hash))
            connection.execute("DELETE FROM identity_password_failures WHERE user_id=%s", (user_id,))
            AuthorizationStore(self.url).audit("password.changed", actor_user_id=user_id, target_type="account", target_id=user_id, connection=connection)
        return True

    def issue_temporary_password(self, user_id: str, *, actor_id: str | None) -> tuple[str, str] | None:
        """生成临时密码并退出已有登录；密码只在返回值里出现一次，24 小时内有效，登录时必须换成新密码。"""
        temporary = "-".join("".join(secrets.choice(_TEMPORARY_ALPHABET) for _ in range(4)) for _ in range(4))
        expires_at = (datetime.now(UTC) + TEMPORARY_PASSWORD_TTL).isoformat()
        salt = os.urandom(16)
        with transaction(self.url, write=True) as connection:
            if connection.execute("UPDATE identity_users SET password_salt=%s,password_hash=%s,must_change_password=true,temporary_password_expires_at=%s WHERE id=%s AND is_active=1 RETURNING id",
                                  (salt, _hash_password(temporary, salt), expires_at, user_id)).fetchone() is None:
                return None
            connection.execute("DELETE FROM identity_sessions WHERE user_id=%s", (user_id,))
            connection.execute("DELETE FROM identity_password_failures WHERE user_id=%s", (user_id,))
            AuthorizationStore(self.url).audit("password.reset", actor_user_id=actor_id, target_type="account", target_id=user_id, connection=connection)
        return temporary, expires_at

    def change_password(self, user_id: str, token: str, current: str, new: str, confirm: str) -> str:
        if not PASSWORD_MIN_LENGTH <= len(new) <= 1000 or new != confirm:
            return "invalid"
        now = datetime.now(UTC)
        with transaction(self.url, write=True) as connection:
            # ponytail: The shared PostgreSQL write transaction serializes credentials; revisit
            # per-account locking only if multi-server authentication is introduced.

            row = connection.execute(
                "SELECT u.password_salt,u.password_hash FROM identity_users u JOIN identity_sessions s ON s.user_id=u.id "
                "WHERE u.id=%s AND u.is_active=1 AND s.token_hash=%s AND s.expires_at>%s",
                (user_id, _hash_session_token(token), now.isoformat()),
            ).fetchone()
            if row is None:
                return "expired"
            connection.execute("DELETE FROM identity_password_failures WHERE user_id=%s AND attempted_at<=%s", (user_id, (now-timedelta(minutes=15)).isoformat()))
            failures = connection.execute("SELECT count(*) FROM identity_password_failures WHERE user_id=%s", (user_id,)).fetchone()[0]
            result = "limited" if failures >= 5 else "wrong" if not hmac.compare_digest(_hash_password(current, bytes(row[0])), bytes(row[1])) else "same" if current == new else "changed"
            if result == "wrong":
                connection.execute("INSERT INTO identity_password_failures (user_id,attempted_at) VALUES (%s,%s)", (user_id, now.isoformat()))
            elif result in ("same", "changed"):
                connection.execute("DELETE FROM identity_password_failures WHERE user_id=%s", (user_id,))
            if result == "changed":
                salt = os.urandom(16)
                connection.execute("UPDATE identity_users SET password_salt=%s,password_hash=%s,must_change_password=false,temporary_password_expires_at=NULL WHERE id=%s", (salt, _hash_password(new, salt), user_id))
                connection.execute("DELETE FROM identity_sessions WHERE user_id=%s", (user_id,))
            AuthorizationStore(self.url).audit("password." + result, actor_user_id=user_id, target_type="account", target_id=user_id, connection=connection)
            return result

    def reset_initial_passwords(self, *, actor_id: str, user_ids: list[str]) -> int:
        if actor_id in user_ids or len(set(user_ids)) != len(user_ids):
            raise ValueError('不能重置当前管理员自身密码或重复选择账号')
        with transaction(self.url, write=True) as connection:

            organization.require_admin(connection, actor_id)
            for user_id in user_ids:
                found = connection.execute('SELECT source FROM identity_users WHERE id=%s', (user_id,)).fetchone()
                if not found:
                    raise ValueError('账号已不存在，未执行重置')
                if found[0] == 'wecom':
                    raise ValueError('从企业微信开通的账号只能从企业微信进入，不设密码')
            for user_id in user_ids:
                salt = os.urandom(16)
                connection.execute('UPDATE identity_users SET password_salt=%s,password_hash=%s,must_change_password=true,temporary_password_expires_at=NULL WHERE id=%s', (salt, _hash_password(INITIAL_ACCOUNT_PASSWORD, salt), user_id))
                connection.execute('DELETE FROM identity_sessions WHERE user_id=%s', (user_id,))
                connection.execute('DELETE FROM identity_password_failures WHERE user_id=%s', (user_id,))
                AuthorizationStore(self.url).audit('password.reset', actor_user_id=actor_id, target_type='account', target_id=user_id, connection=connection)
        return len(user_ids)

    def update_profile(self, user_id: str, *, actor_id: str, display_name: str | None = None, department: str | None = None, membership: dict | None = None, is_ai: bool | None = None) -> dict[str, Any] | None:
        with transaction(self.url, write=True) as connection:

            actor = connection.execute("SELECT 1 FROM identity_users WHERE id=%s AND is_active=1 AND (access_level=5 OR id=%s)", (actor_id, user_id)).fetchone()
            if actor is None:
                raise PermissionError("Active account owner or administrator required")
            existing = connection.execute('SELECT department FROM identity_users WHERE id=%s', (user_id,)).fetchone()
            if existing is None:
                return None
            if department is not None and department != existing[0]:
                raise ValueError('部门归属请由管理员通过部门选择调整')
            if is_ai is not None:
                organization.require_admin(connection, actor_id)
                connection.execute('UPDATE identity_users SET is_ai=%s WHERE id=%s', (is_ai, user_id))
                if not is_ai:
                    # 不再是 AI 账号就可能不能用密码登录，已有的登录一并退出。
                    connection.execute('DELETE FROM identity_sessions WHERE user_id=%s', (user_id,))
                AuthorizationStore(self.url).audit('user.ai_account.updated', actor_user_id=actor_id, target_type='account', target_id=user_id, connection=connection)
            if membership is not None:
                organization.require_admin(connection, actor_id)
                organization.assign(connection, user_id, membership['primary_department_id'], membership['additional_department_ids'])
                AuthorizationStore(self.url).audit('user.departments.updated', actor_user_id=actor_id, target_type='account', target_id=user_id, connection=connection)
            if display_name is not None:
                connection.execute('UPDATE identity_users SET display_name=%s WHERE id=%s', (display_name, user_id))
                AuthorizationStore(self.url).audit("user.profile.updated", actor_user_id=actor_id, target_type="account", target_id=user_id, connection=connection)
        return self.get_user(user_id)

    def user_for_session(self, token: str) -> dict[str, Any] | None:
        token_hash = _hash_session_token(token)
        now = datetime.now(UTC).isoformat()
        with transaction(self.url) as connection:
            row = connection.execute(
                "SELECT user_id, expires_at FROM identity_sessions WHERE token_hash = %s",
                (token_hash,),
            ).fetchone()
            if row is None:
                return None
            if str(row[1]) <= now:
                return None
            user = self.get_user(str(row[0]))
            return user if user is not None and user["is_active"] else None

    def logout(self, token: str) -> None:
        with transaction(self.url, write=True) as connection:
            connection.execute(
                "DELETE FROM identity_sessions WHERE token_hash = %s",
                (_hash_session_token(token),),
            )

    def get_user(self, user_id: str) -> dict[str, Any] | None:
        with transaction(self.url) as connection:
            row = connection.execute(
                "SELECT id, username, display_name, department, is_active, access_level, ai_enabled, admin_ai_customized, disabled_workbenches, source, wecom_userid, wecom_disabled_at, avatar_id, is_ai, is_owner FROM identity_users WHERE id = %s",
                (user_id,),
            ).fetchone()
            if row is None:
                return None
            scope_rows = connection.execute(
                "SELECT scope_id, access_level FROM identity_user_scopes WHERE user_id = %s",
                (user_id,),
            ).fetchall()
            memberships = connection.execute('SELECT m.department_id,d.name,m.is_primary FROM organization_memberships m JOIN organization_departments d ON d.id=m.department_id WHERE m.user_id=%s ORDER BY m.is_primary DESC,d._order', (user_id,)).fetchall()
        inherited = int(row[5]) == 5 and not row[7]
        levels = dict(scope_rows)
        if inherited:
            levels.update(dict.fromkeys(AI_SCOPES, 2))
        return {
            "id": str(row[0]),
            "username": str(row[1]),
            "display_name": str(row[2]),
            "department": str(row[3]) if row[3] is not None else None,
            "primary_department_id": next((d for d, _, primary in memberships if primary), None),
            "additional_department_ids": [d for d, _, primary in memberships if not primary],
            "departments": [{"id": d, "name": name, "is_primary": bool(primary)} for d, name, primary in memberships],
            "is_active": bool(row[4]),
            "is_system_admin": int(row[5]) == 5,
            "disabled_workbenches": row[8],
            "ai_enabled": inherited or bool(row[6]),
            "scope_levels": {scope: levels[scope] for scope in SCOPE_IDS if scope in levels},
            "source": str(row[9]),
            "wecom_userid": row[10],
            "left_directory": row[11] is not None,
            "avatar_id": row[12],
            "is_ai": row[13],
            "is_owner": row[14],
        }

    def set_avatar(self, user_id: str, avatar_id: int | None = None) -> dict[str, Any] | None:
        """换成指定的预设头像；avatar_id 为 None 时只给还没有头像的账号分配一个：企业微信成员按成员 ID 固定，其余随机。"""
        if avatar_id is not None and not 1 <= avatar_id <= AVATAR_COUNT:
            raise ValueError("头像编号超出范围")
        with transaction(self.url, write=True) as connection:
            if avatar_id is None:
                row = connection.execute("SELECT wecom_userid FROM identity_users WHERE id = %s", (user_id,)).fetchone()
                avatar = wecom_avatar(row[0]) if row and row[0] else random_avatar()
                connection.execute("UPDATE identity_users SET avatar_id = %s WHERE id = %s AND avatar_id IS NULL", (avatar, user_id))
            else:
                connection.execute("UPDATE identity_users SET avatar_id = %s WHERE id = %s", (avatar_id, user_id))
        return self.get_user(user_id)

    def list_users(self) -> list[dict[str, Any]]:
        # ponytail: account lists are small locally; replace with one joined query if volume grows.
        with transaction(self.url) as connection:
            user_ids = [
                str(row[0])
                for row in connection.execute("SELECT id FROM identity_users ORDER BY _order")
            ]
        return [user for user_id in user_ids if (user := self.get_user(user_id)) is not None]

    def update_user(
        self,
        user_id: str,
        *,
        is_active: bool | None = None,
        is_system_admin: bool | None = None,
        ai_enabled: bool | None = None,
        scope_levels: dict[str, int] | None = None,
        disabled_workbenches: list[str] | None = None,
        keep_session: str | None = None,
    ) -> dict[str, Any] | None:
        normalized_scopes = _validate_scope_levels(scope_levels) if scope_levels is not None else None
        with transaction(self.url, write=True) as connection:

            existing = connection.execute(
                "SELECT access_level, is_active, admin_ai_customized FROM identity_users WHERE id = %s FOR UPDATE", (user_id,)
            ).fetchone()
            if existing is None:
                return None
            target_is_admin = is_system_admin if is_system_admin is not None else int(existing[0]) == 5
            if is_system_admin is not None:
                connection.execute(
                    "UPDATE identity_users SET access_level = %s WHERE id = %s",
                    (5 if is_system_admin else 1, user_id),
                )
            role_changed = target_is_admin != (int(existing[0]) == 5)
            if target_is_admin and (normalized_scopes is not None or ai_enabled is not None):
                # Persist the complete effective policy on the first personal edit.
                if not existing[2]:
                    if normalized_scopes is None:
                        work = connection.execute("SELECT access_level FROM identity_user_scopes WHERE user_id=%s AND scope_id='workmanagement'", (user_id,)).fetchone()
                        normalized_scopes = {**dict.fromkeys(AI_SCOPES, 2), **({"workmanagement": work[0]} if work else {})}
                    if ai_enabled is None:
                        ai_enabled = True
                if normalized_scopes is not None:
                    normalized_scopes = {k: v for k, v in normalized_scopes.items() if k in ADMIN_SCOPES}
                connection.execute("UPDATE identity_users SET admin_ai_customized=true WHERE id=%s", (user_id,))
            elif role_changed:
                connection.execute("UPDATE identity_users SET admin_ai_customized=false WHERE id=%s", (user_id,))
                if normalized_scopes is None:
                    normalized_scopes = {}
                if ai_enabled is None:
                    ai_enabled = False
            if normalized_scopes is not None:
                connection.execute("DELETE FROM identity_user_scopes WHERE user_id = %s", (user_id,))
                connection.cursor().executemany(
                    "INSERT INTO identity_user_scopes (user_id, scope_id, access_level) VALUES (%s, %s, %s)",
                    [
                        (user_id, scope_id, level)
                        for scope_id, level in normalized_scopes.items()
                    ],
                )
            if is_active is not None:
                connection.execute(
                    # 离开通讯录的标记由同步另外写；手动停用的不带标记，同步时不会自动恢复。
                    "UPDATE identity_users SET is_active = %s, wecom_disabled_at = NULL WHERE id = %s",
                    (int(is_active), user_id),
                )
            if disabled_workbenches is not None:
                connection.execute("UPDATE identity_users SET disabled_workbenches=%s WHERE id=%s",
                                   (sorted(set(disabled_workbenches)), user_id))
            if ai_enabled is not None:
                connection.execute("UPDATE identity_users SET ai_enabled=%s WHERE id=%s", (int(ai_enabled), user_id))
            connection.execute("DELETE FROM identity_sessions WHERE user_id=%s AND token_hash IS DISTINCT FROM %s",
                               (user_id, _hash_session_token(keep_session) if keep_session else None))
            # A revoked then re-enabled account must not resume a cached native context.
            connection.execute('UPDATE ai_contexts SET reusable=0 WHERE owner_id=%s', (user_id,))
            connection.execute("UPDATE task_runs SET stop_requested=1,stop_reason='permission_changed' WHERE owner_id=%s AND status IN ('queued','running','waiting')", (user_id,))
        return self.get_user(user_id)

def _hash_password(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=32,
    )


def _hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _validate_scope_levels(scope_levels: dict[str, int]) -> dict[str, int]:
    if any(scope_id not in SCOPE_IDS for scope_id in scope_levels):
        raise ValueError("Unknown access scope")
    if any(level not in SCOPE_ACCESS_LEVELS for level in scope_levels.values()):
        raise ValueError("Scope permission must be view, edit, or manage")
    return {scope_id: scope_levels[scope_id] for scope_id in SCOPE_IDS if scope_id in scope_levels}
