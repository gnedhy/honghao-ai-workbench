"""AI成果共享：期次、提报、附件、案例库。业务说明见 docs/business/AI成果共享.md。"""
from __future__ import annotations

import hashlib
import io
import mimetypes
import shutil
import tempfile
import threading
import zipfile
from datetime import UTC, datetime, time, timedelta, timezone
from pathlib import Path, PurePosixPath
from typing import Any, Literal
from uuid import UUID, uuid4

import psycopg
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from api import airesults_card, airesults_check, airesults_final, airesults_news, airesults_review
from api.authorization import AuthorizationStore
from api.identity import wecom_avatar
from api.postgres import transaction
from api.raster_images import FORMATS as IMAGE_FORMATS
from api.wecom import WeComClient, WeComError, _path
from api.workspace_files import FileValidationError, inspect_content, relative_path

SCOPE = "airesults"
KINDS = {"skill": "技能", "automation": "自动化／工作流", "app": "应用／系统", "knowledge": "知识库", "agent": "智能体"}
REUSE_SCOPES = {"self": "仅本人使用", "department": "部门内其他同事使用", "center": "同一中心的其他部门使用",
                "cross_center": "其他中心的部门使用", "company": "面向全体员工使用"}
# 成效可多选，选项与企业微信智能表格的原申报表一致；多个选项用「、」连成一段存。改这里即可，前端从接口取。
EFFECTS = ("办公提效", "管理效率", "决策支持与风险提醒", "业务发展", "跨部门协同")
TIERS = {1: "一档", 2: "二档", 3: "三档"}
ROLES = {"file": "成果文件", "proof": "佐证材料", "deck": "分享 PPT"}
FILE_LIMIT = 20_000_000
FILES_PER_ROLE = 10
DOCUMENT_TYPES = (".pdf", ".docx", ".xlsx", ".pptx", ".html", ".txt", ".md", ".csv")
EXTENSIONS = (*IMAGE_FORMATS, *DOCUMENT_TYPES, ".zip")
DECK_EXTENSIONS = (".pptx", ".pdf")
# 界面上的时间都按公司所在时区填写和显示。
LOCAL = timezone(timedelta(hours=8))
NOTICES = ("open", "remind", "publish")
# 期次的企业微信通知：卡片标题和内容可以编辑，里面的 {期次} {截止时间} {剩余天数} 发送时换成实际值。
NOTICE_KINDS = ("open", "nudge", "remind", "publish")
NOTICE_DEFAULTS = {
    "open": ("AI成果共享 · {期次}开始征集", "{截止时间} 截止，点开直接进入申报表。"),
    "nudge": ("AI成果共享 · {期次}提报提醒", "距离截止还有 {剩余天数} 天（{截止时间}）。把你用 AI 做成的工具、方法和成果提报上来，点开直接进入申报表。"),
    "remind": ("AI成果共享 · {期次}即将截止", "将于 {截止时间} 截止。你还有没提交的草稿，或成果文件、佐证材料、说明没补齐的提报，请在截止前补充并提交。"),
    "publish": ("AI成果共享 · {期次}评审结果已发布", "可以到「搭子」的「AI成果共享」查看。"),
}
NOTICE_BUTTONS = {"open": "去提报", "nudge": "去提报", "remind": "去补充", "publish": "查看", "final": "查看结果", "confirmed": "去查看", "judge": "去评审"}  # final 是锁定时发给审核人的，内容见 airesults_review.py；confirmed 是终审确定后发给管理员的
# 这三条的发送范围可以设：全员（默认），或指定部门和成员；截止前补充提醒发给要补充的提报人，范围固定。
SCOPED_NOTICES = ("open", "nudge", "publish")
EVERYONE = {"everyone": True, "department_ids": [], "userids": []}
# 待跟进只看这四样，按这个顺序列出；值是催报里的说法。待跟进、「刚补好」、催报和截止前提醒都用 _lacking 这一套判定。
FOLLOWUPS = {"草稿": "草稿未提交", "附件": "没传成果文件", "佐证": "没传佐证材料", "说明": "说明不满 50 字"}
Stage = Literal["upcoming", "collecting", "closed", "reviewing", "published"]

# 终审够不够人确定，按 (airesults_periods p JOIN airesults_final_reviews f) GROUP BY p.id 算。
FINAL_DONE = "(CASE p.final_rule WHEN 'all' THEN bool_and(f.confirmed_at IS NOT NULL) ELSE bool_or(f.confirmed_at IS NOT NULL) END)"
PERIOD_COLUMNS = ("id,opens_at,closes_at,soon_days,closed_tip,review_started_at,published_at,"
                  "notify_open,notify_remind,notify_publish,share_at,share_place,"
                  "notify_open_sent_at,notify_remind_sent_at,notify_publish_sent_at,notice_texts,locked_at")
SUBMISSION_COLUMNS = ("s.id,s.period_id,s.code,s.owner_user_id,s.owner_name,s.owner_department,s.owner_department_path,"
                      "s.name,s.kinds,s.problem,s.usage,s.effect,s.reuse_scope,s.scope_note,s.status,s.submitted_at,s.created_at,s.updated_at")
RESULT_COLUMNS = ("r.main_kind,r.sub_kinds,r.legacy_forms,r.rank,r.score,r.tier,r.standing,r.recommended,r.share_order,"
                  "r.before_text,r.after_text,r.effect_text,r.method_text,r.playbook,r.rubric,r.review_comment,r.review_ask,r.review_compare")


# 公司下面直接挂、不属于任何中心的这几个部门，排行和部门覆盖里合成「职能中心」。
FUNCTION_CENTER = "职能中心"
# 不算进部门覆盖和排行榜中心／部门榜的顶级部门：「其他」放未分配人员，宏昊生物不参加本活动的部门统计；成员的提报照常收录。
UNGROUPED_DEPARTMENTS = ("其他", "宏昊生物")
FUNCTION_DEPARTMENTS = ("总经办", "财务部", "人事行政部", "采购部", "IT部")


def _center_groups(listed: list[tuple[str, str, str | None]]) -> tuple[dict[str, tuple[str, str | None]], dict[str | None, list[str]], list[tuple[str, str | None, list[str]]]]:
    """通讯录部门分到中心：返回 (names, children, [(中心名, 中心部门 id 或 None, 下属部门 id)])。

    只有一个顶级部门时它是公司，下一级是中心；职能部门合成职能中心；其余直接挂在公司下的部门各算一个中心。
    """
    names = {key: (name, parent) for key, name, parent in listed}
    children: dict[str | None, list[str]] = {}
    for key, _, parent in listed:
        children.setdefault(parent if parent in names else None, []).append(key)
    roots = children.get(None, [])
    company = roots[0] if len(roots) == 1 and children.get(roots[0]) else None
    groups: list[tuple[str, str | None, list[str]]] = []
    functional: list[str] = []
    for key in children[company] if company else roots:
        if names[key][0] in UNGROUPED_DEPARTMENTS:
            continue
        if company and names[key][0] in FUNCTION_DEPARTMENTS:
            functional.append(key)
        else:
            groups.append((names[key][0], key, children.get(key) or [key]))
    if functional:
        functional.sort(key=lambda key: FUNCTION_DEPARTMENTS.index(names[key][0]))
        groups.append((FUNCTION_CENTER, None, functional))
    return names, children, groups


class Closed(RuntimeError):
    """本期不在征集中，或这一步已经不能再做。"""


def _now() -> datetime:
    return datetime.now(UTC)


def _text(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="seconds")


def _instant(value: str) -> str:
    """把界面填的时间统一成 UTC 文本存库；没写时区的按公司所在时区。"""
    try:
        moment = datetime.fromisoformat(value)
    except (TypeError, ValueError) as error:
        raise ValueError("时间格式不对") from error
    return _text(moment if moment.tzinfo else moment.replace(tzinfo=LOCAL))


def period_stage(period: dict[str, Any], now: datetime | None = None) -> Stage:
    moment = _text(now or _now())
    if period["published_at"]:
        return "published"
    if period["review_started_at"]:
        return "reviewing"
    if moment < period["opens_at"]:
        return "upcoming"
    return "collecting" if moment < period["closes_at"] else "closed"


def _period(row: tuple, now: datetime | None = None) -> dict[str, Any]:
    period = dict(zip(PERIOD_COLUMNS.split(","), row))
    now = now or _now()
    stage = period_stage(period, now)
    year, month = period["id"].split("-")
    closes = datetime.fromisoformat(period["closes_at"])
    return {
        "id": period["id"], "label": f"{int(month)} 月期", "year": int(year), "stage": stage,
        "opens_at": period["opens_at"], "closes_at": period["closes_at"],
        "soon_days": period["soon_days"], "closed_tip": period["closed_tip"],
        "closing_soon": stage == "collecting" and closes - now <= timedelta(days=period["soon_days"]),
        "review_started_at": period["review_started_at"], "published_at": period["published_at"], "locked_at": period["locked_at"],
        "notify": {"open": period["notify_open"], "remind": period["notify_remind"], "publish": period["notify_publish"]},
        "notify_sent": {key: period[f"notify_{key}_sent_at"] for key in NOTICES},
        "notices": {kind: {**dict(zip(("title", "text"), _notice_text(period["notice_texts"], kind))),
                           **({"scope": (period["notice_texts"] or {}).get(kind, {}).get("scope") or EVERYONE} if kind in SCOPED_NOTICES else {})}
                    for kind in NOTICE_KINDS},
        "nudges": [], "final_waiting": False,
        "share": {"at": period["share_at"], "place": period["share_place"],
                  "done": bool(period["share_at"]) and period["share_at"] <= _text(now)},
    }


def _deadline(period: dict[str, Any]) -> str:
    closes = datetime.fromisoformat(period["closes_at"]).astimezone(LOCAL)
    return f"{closes.month} 月 {closes.day} 日 {closes:%H:%M}"


def _notice_text(saved: dict[str, Any] | None, kind: str) -> tuple[str, str]:
    title, text = NOTICE_DEFAULTS[kind]
    custom = (saved or {}).get(kind) or {}
    return custom.get("title") or title, custom.get("text") or text


def _render(template: str, period: dict[str, Any], now: datetime | None = None) -> str:
    closes = datetime.fromisoformat(period["closes_at"]).astimezone(LOCAL)
    days = max(0, (closes.date() - (now or _now()).astimezone(LOCAL).date()).days)
    return template.replace("{期次}", period["label"]).replace("{截止时间}", _deadline(period)).replace("{剩余天数}", str(days))


def _notice_due(period: dict[str, Any], kind: str, now: datetime) -> bool:
    """这条通知现在该不该发：开放通知和截止前提醒只在征集中发，过了就不补。"""
    if kind == "publish":
        return period["stage"] == "published"
    if period["stage"] != "collecting":
        return False
    day = datetime.fromisoformat(period["closes_at"]).astimezone(LOCAL).date() - timedelta(days=period["soon_days"])
    return kind == "open" or now >= datetime.combine(day, time(9), LOCAL)


def _lacking(submission: dict[str, Any]) -> list[str]:
    """这项提报现在还缺哪几样，见 FOLLOWUPS。"""
    roles = {attachment["role"] for attachment in submission["attachments"]}
    checks = (submission["status"] == "draft", "file" not in roles, "proof" not in roles, min(len(submission["problem"]), len(submission["usage"])) < 50)
    return [label for label, hit in zip(FOLLOWUPS, checks) if hit]


def _missing(submission: dict[str, Any], roles: dict[str, int]) -> list[str]:
    """提交前还差哪些必填项，按申报表的顺序。"""
    checks = (("成果名称", submission["name"].strip()), ("AI成果类型", submission["kinds"]),
              ("成果解决了什么工作问题", submission["problem"].strip()), ("成果如何使用", submission["usage"].strip()),
              ("成果取得了哪些效果", submission["effect"]), ("成果目前的复用范围", submission["reuse_scope"]),
              ("成果文件", roles.get("file")), ("成果佐证材料", roles.get("proof")))
    return [label for label, filled in checks if not filled]


def _safe_filename(name: str, extensions: tuple[str, ...]) -> str:
    base = PurePosixPath(str(name or "").replace("\\", "/")).name.strip()
    try:
        return relative_path(base, extensions)
    except FileValidationError:
        if PurePosixPath(base).suffix.lower() in extensions:
            raise FileValidationError("文件名不能用，请改名后再上传") from None
        raise FileValidationError("支持的文件格式：" + "、".join(ext[1:].upper() for ext in extensions)) from None


def inspect_upload(filename: str, raw: bytes, role: str) -> tuple[str, str]:
    """检查上传的附件，返回可用的文件名和内容类型。压缩包只保存、只供下载，不解析里面的内容。"""
    name = _safe_filename(filename, DECK_EXTENSIONS if role == "deck" else EXTENSIONS)
    if not 0 < len(raw) <= FILE_LIMIT:
        raise FileValidationError("文件为空或超过 20 MB")
    suffix = PurePosixPath(name).suffix.lower()
    if suffix == ".zip":
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                if any(item.flag_bits & 1 for item in archive.infolist()):
                    raise FileValidationError("不能上传加密的压缩包")
        except zipfile.BadZipFile:
            raise FileValidationError("压缩包已损坏") from None
        return name, "application/zip"
    inspect_content(name, raw)
    if suffix in IMAGE_FORMATS:
        # 不靠系统的扩展名表：WebP 等在部分系统上查不到，会被当成普通文件、不进截图。
        return name, "image/" + IMAGE_FORMATS[suffix].lower()
    return name, mimetypes.types_map.get(suffix, "application/octet-stream") if suffix != ".md" else "text/markdown"


async def receive_file(request: Request) -> bytes:
    """边收边量大小，超过上限就停。"""
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > FILE_LIMIT:
            raise HTTPException(422, "单个文件不能超过 20 MB")
        raw.extend(chunk)
    return bytes(raw)


def send_file(found: dict[str, Any], path: Path, download: bool) -> FileResponse:
    """图片直接显示，其他文件只供下载。"""
    inline = found["content_type"].startswith("image/") and not download
    return FileResponse(path, filename=found["filename"], media_type=found["content_type"] if inline else "application/octet-stream",
                        content_disposition_type="inline" if inline else "attachment",
                        headers={"Cache-Control": "private, max-age=3600" if inline else "no-store", "X-Content-Type-Options": "nosniff"})


class AiResultsStore:
    def __init__(self, url: str, data_dir: Path, wecom: WeComClient | None = None) -> None:
        self.url = url
        self.root = data_dir / "ai-results"
        # 企业微信没配置时为空：通知和催报都不发。
        self.wecom = wecom
        self._notify_lock = threading.Lock()

    # ---- 权限 ----

    @staticmethod
    def level(user: dict[str, Any]) -> int:
        """2 提报人，3 评审人，4 管理员；系统管理员视同管理员。"""
        return 4 if user["is_system_admin"] else int(user["scope_levels"].get(SCOPE, 0))

    def require(self, user: dict[str, Any], minimum: int = 2) -> int:
        level = self.level(user)
        if level < minimum or SCOPE in user["disabled_workbenches"]:
            raise PermissionError("没有这项权限")
        return level

    # ---- 期次 ----

    def _periods(self, db, now: datetime | None = None) -> list[dict[str, Any]]:
        return self._with_nudges(db, [_period(row, now) for row in db.execute(f"SELECT {PERIOD_COLUMNS} FROM airesults_periods ORDER BY id DESC")])

    def _period(self, db, period_id: str, *, lock: bool = False) -> dict[str, Any]:
        row = db.execute(f"SELECT {PERIOD_COLUMNS} FROM airesults_periods WHERE id=%s" + (" FOR UPDATE" if lock else ""), (period_id,)).fetchone()
        if row is None:
            raise KeyError("没有这个期次")
        return self._with_nudges(db, [_period(row)])[0]

    @staticmethod
    def _with_nudges(db, periods: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """带上每期的提报提醒（定时的和手动发过的，按时间排），以及是不是还在等终审确定。"""
        by_id = {period["id"]: period for period in periods}
        for period_id, send_at, sent_at, manual in db.execute(
                "SELECT period_id,send_at,sent_at,manual FROM airesults_nudges WHERE period_id = ANY(%s) ORDER BY send_at,_order", (list(by_id),)):
            by_id[period_id]["nudges"].append({"at": send_at, "sent_at": sent_at, "manual": manual})
        # 已送审，还没按规则确定够人：这时不能发布。
        for period_id, in db.execute(f"SELECT p.id FROM airesults_periods p JOIN airesults_final_reviews f ON f.period_id=p.id "
                                     f"WHERE p.id = ANY(%s) AND p.locked_at IS NOT NULL GROUP BY p.id HAVING NOT {FINAL_DONE}", (list(by_id),)):
            by_id[period_id]["final_waiting"] = True
        return periods

    @staticmethod
    def _current(periods: list[dict[str, Any]]) -> dict[str, Any] | None:
        """当前期次：已开放的里面最新的一期；都没开放时是最早要开放的一期。"""
        opened = [period for period in periods if period["stage"] != "upcoming"]
        return opened[0] if opened else (periods[-1] if periods else None)

    def periods(self, user: dict[str, Any]) -> list[dict[str, Any]]:
        self.require(user)
        with transaction(self.url) as db:
            return self._periods(db)

    def create_next_period(self, user: dict[str, Any]) -> dict[str, Any]:
        self.require(user, 4)
        with transaction(self.url, write=True) as db:
            periods = self._periods(db)
            if any(period["stage"] == "upcoming" for period in periods):
                raise Closed("已有未开放的期次，等它开放后再建下一期")
            if periods:
                year, month = map(int, periods[0]["id"].split("-"))
                year, month = (year + 1, 1) if month == 12 else (year, month + 1)
            else:
                today = _now().astimezone(LOCAL)
                year, month = today.year, today.month
            period_id = f"{year:04d}-{month:02d}"
            latest = periods[0] if periods else {"soon_days": 3, "closed_tip": "", "notify": {"open": True, "remind": True, "publish": True}}
            # 改过的通知内容沿用到下一期；没改过的仍用默认内容。
            texts = db.execute("SELECT notice_texts FROM airesults_periods WHERE id=%s", (periods[0]["id"],)).fetchone()[0] if periods else {}
            now = _text(_now())
            db.execute("INSERT INTO airesults_periods (id,opens_at,closes_at,soon_days,closed_tip,notify_open,notify_remind,notify_publish,notice_texts,created_at,updated_at) "
                       "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                       (period_id, _text(datetime(year, month, 1, tzinfo=LOCAL)), _text(datetime(year, month, 20, 23, 59, tzinfo=LOCAL)),
                        latest["soon_days"], latest["closed_tip"], latest["notify"]["open"], latest["notify"]["remind"], latest["notify"]["publish"],
                        Jsonb(texts or {}), now, now))
            self._audit(db, "airesults.period.created", user, "period", period_id)
            return self._period(db, period_id)

    def update_period(self, user: dict[str, Any], period_id: str, changes: dict[str, Any]) -> dict[str, Any]:
        self.require(user, 4)
        with transaction(self.url, write=True) as db:
            period = self._period(db, period_id, lock=True)
            stage = period["stage"]
            if stage == "published":
                raise Closed("已发布的期次不能再改")
            values: dict[str, Any] = {}
            if "opens_at" in changes:
                if stage != "upcoming":
                    raise Closed("期次开放后不能再改开放时间")
                values["opens_at"] = _instant(changes["opens_at"])
            if "closes_at" in changes or "soon_days" in changes:
                if stage not in ("upcoming", "collecting"):
                    raise Closed("截止后不能再改征集设置")
                if "closes_at" in changes:
                    values["closes_at"] = _instant(changes["closes_at"])
                    if values["closes_at"] <= _text(_now()):
                        raise ValueError("截止时间要晚于现在")
                if "soon_days" in changes:
                    values["soon_days"] = changes["soon_days"]
            if "closed_tip" in changes:
                values["closed_tip"] = changes["closed_tip"].strip()
            for key in ("open", "remind", "publish"):
                if key in (changes.get("notify") or {}):
                    values[f"notify_{key}"] = bool(changes["notify"][key])
            if changes.get("notices"):
                saved = dict(db.execute("SELECT notice_texts FROM airesults_periods WHERE id=%s", (period_id,)).fetchone()[0] or {})
                for kind, value in changes["notices"].items():
                    title, text = (value.get("title") or "").strip(), (value.get("text") or "").strip()
                    # 和默认内容一样（或清空）时不单独存，以后默认内容调整了也跟着变。
                    custom = {key: item for key, item, default in zip(("title", "text"), (title, text), NOTICE_DEFAULTS[kind]) if item and item != default}
                    scope = value.get("scope") or (saved.get(kind) or {}).get("scope")
                    if kind in SCOPED_NOTICES and scope and not scope.get("everyone"):
                        self._resolve(db, scope.get("department_ids") or [], scope.get("userids") or [])  # 收件人要在通讯录里
                        custom["scope"] = {"everyone": False, "department_ids": list(scope.get("department_ids") or []), "userids": list(scope.get("userids") or [])}
                    saved.pop(kind, None)
                    if custom:
                        saved[kind] = custom
                values["notice_texts"] = Jsonb(saved)
            if values.get("opens_at", period["opens_at"]) >= values.get("closes_at", period["closes_at"]):
                raise ValueError("截止时间要晚于开放时间")
            nudges = changes.get("nudges")
            if nudges is not None:
                if stage not in ("upcoming", "collecting"):
                    raise Closed("截止后不能再设提报提醒")
                moments = sorted({_instant(value) for value in nudges})
                if any(moment <= _text(_now()) for moment in moments):
                    raise ValueError("提报提醒的时间要晚于现在")
                if any(moment >= values.get("closes_at", period["closes_at"]) for moment in moments):
                    raise ValueError("提报提醒的时间要早于截止时间")
                # 只换掉还没发的定时提醒；发过的留作记录。
                db.execute("DELETE FROM airesults_nudges WHERE period_id=%s AND sent_at IS NULL AND NOT manual", (period_id,))
                for moment in moments:
                    db.execute("INSERT INTO airesults_nudges (period_id,send_at,created_by) VALUES (%s,%s,%s)", (period_id, moment, user["id"]))
            if values or nudges is not None:
                assignments = "".join(f"{column}=%s," for column in values)
                db.execute(f"UPDATE airesults_periods SET {assignments}updated_at=%s WHERE id=%s", (*values.values(), _text(_now()), period_id))
                self._audit(db, "airesults.period.updated", user, "period", period_id)
            return self._period(db, period_id)

    def start_review(self, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        self.require(user, 3)
        with transaction(self.url, write=True) as db:
            if self._period(db, period_id, lock=True)["stage"] != "closed":
                raise Closed("本期截止后才能开始评审")
            db.execute("UPDATE airesults_periods SET review_started_at=%s,review_started_by=%s,updated_at=%s WHERE id=%s",
                       (_text(_now()), user["id"], _text(_now()), period_id))
            self._audit(db, "airesults.period.review_started", user, "period", period_id)
            return self._period(db, period_id)

    def publish(self, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        self.require(user, 4)
        with transaction(self.url, write=True) as db:
            period = self._period(db, period_id, lock=True)
            if period["stage"] != "reviewing":
                raise Closed("本期在评审中才能发布结果")
            if not period["locked_at"]:
                raise Closed("先在成果评审里锁定结果，再发布")
            if period["final_waiting"]:
                raise Closed("审核人还没有确定结果，确定后才能发布")
            airesults_review.write_results(db, period_id)
            db.execute("UPDATE airesults_periods SET published_at=%s,published_by=%s,updated_at=%s WHERE id=%s",
                       (_text(_now()), user["id"], _text(_now()), period_id))
            self._audit(db, "airesults.period.published", user, "period", period_id)
            return self._period(db, period_id)

    def set_share(self, user: dict[str, Any], period_id: str, share_at: str | None, place: str, order: list[str]) -> dict[str, Any]:
        """共享会的时间、地点和上台顺序。上台名单由管理员另外挑，不等于获奖名单。"""
        self.require(user, 4)
        with transaction(self.url, write=True) as db:
            period = self._period(db, period_id, lock=True)
            if period["stage"] != "published":
                raise Closed("结果发布后才能安排共享会")
            if period["share"]["done"]:
                raise Closed("共享会已经举行，名单和顺序不能再改")
            known = {row[0] for row in db.execute("SELECT r.submission_id FROM airesults_results r JOIN airesults_submissions s ON s.id=r.submission_id WHERE s.period_id=%s", (period_id,))}
            if len(set(order)) != len(order) or any(item not in known for item in order):
                raise ValueError("上台名单里有不属于本期的成果")
            db.execute("UPDATE airesults_periods SET share_at=%s,share_place=%s,updated_at=%s WHERE id=%s",
                       (_instant(share_at) if share_at else None, place.strip(), _text(_now()), period_id))
            db.execute("UPDATE airesults_results SET share_order=NULL WHERE submission_id = ANY(%s)", (list(known),))
            for position, submission_id in enumerate(order, 1):
                db.execute("UPDATE airesults_results SET share_order=%s WHERE submission_id=%s", (position, submission_id))
            self._audit(db, "airesults.period.share_updated", user, "period", period_id)
            return self._period(db, period_id)

    # ---- 提报 ----

    def _attachments(self, db, submission_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
        found: dict[str, list[dict[str, Any]]] = {submission_id: [] for submission_id in submission_ids}
        if submission_ids:
            for row in db.execute("SELECT id,submission_id,role,filename,content_type,size,created_at FROM airesults_attachments "
                                  "WHERE submission_id = ANY(%s) ORDER BY _order", (submission_ids,)):
                found[row[1]].append({"id": row[0], "role": row[2], "filename": row[3], "content_type": row[4], "size": row[5],
                                      "image": row[4].startswith("image/"), "created_at": row[6]})
        return found

    def _submissions(self, db, where: str, params: tuple, *, order: str = "s._order DESC") -> list[dict[str, Any]]:
        rows = db.execute(f"SELECT {SUBMISSION_COLUMNS} FROM airesults_submissions s WHERE {where} ORDER BY {order}", params).fetchall()
        keys = [column.removeprefix("s.") for column in SUBMISSION_COLUMNS.split(",")]
        submissions = [dict(zip(keys, row)) for row in rows]
        attachments = self._attachments(db, [submission["id"] for submission in submissions])
        for submission in submissions:
            submission["attachments"] = attachments[submission["id"]]
            roles: dict[str, int] = {}
            for attachment in submission["attachments"]:
                roles[attachment["role"]] = roles.get(attachment["role"], 0) + 1
            submission["missing"] = _missing(submission, roles)
        if submissions:
            # 提报人头像：有账号用账号现在的头像（本人换了这里跟着换；提报还没归到账号时按企业微信成员 ID 找账号）；
            # 还没开账号的按成员 ID 固定算一个，开账号时给的也是这一个。
            found = {row[0]: row[1:] for row in db.execute(
                "SELECT s.id,COALESCE(u.avatar_id,w.avatar_id),s.owner_wecom_userid,"
                "(SELECT json_agg(json_build_object('id',m.id,'name',m.display_name) ORDER BY p._order) "
                "FROM airesults_partners p JOIN identity_users m ON m.id=p.user_id WHERE p.submission_id=s.id) FROM airesults_submissions s "
                "LEFT JOIN identity_users u ON u.id=s.owner_user_id "
                "LEFT JOIN identity_users w ON s.owner_user_id IS NULL AND w.wecom_userid=s.owner_wecom_userid "
                "WHERE s.id = ANY(%s)", ([submission["id"] for submission in submissions],))}
            for submission in submissions:
                avatar, member, partners = found.get(submission["id"], (None, None, None))
                submission["owner_avatar_id"] = avatar or (wecom_avatar(member) if member else None)
                submission["partners"] = partners or []
        return submissions

    def _submission(self, db, submission_id: str, *, lock: bool = False) -> dict[str, Any]:
        if lock:
            db.execute("SELECT 1 FROM airesults_submissions WHERE id=%s FOR UPDATE", (submission_id,))
        found = self._submissions(db, "s.id=%s", (submission_id,))
        if not found:
            raise KeyError("没有这项提报")
        return found[0]

    @staticmethod
    def _shares(submission: dict[str, Any], user: dict[str, Any]) -> bool:
        """一起做的人：提交以后才看得到。"""
        return submission["status"] == "submitted" and any(person["id"] == user["id"] for person in submission["partners"])

    def _owned(self, db, user: dict[str, Any], submission_id: str, *, lead: bool = False) -> tuple[dict[str, Any], dict[str, Any]]:
        """征集期内，提报人和一起做的人能改；撤回、删除和改一起做的人只有提报人可以（lead）。"""
        submission = self._submission(db, submission_id, lock=True)
        if submission["owner_user_id"] != user["id"] and (lead or not self._shares(submission, user)):
            raise KeyError("没有这项提报")
        period = self._period(db, submission["period_id"])
        if period["stage"] != "collecting":
            raise Closed("本期提报已结束，不能再修改")
        return submission, period

    def _owner(self, db, user: dict[str, Any]) -> tuple[str, str, str, str | None]:
        departments = {row[0]: (row[1], row[2]) for row in db.execute("SELECT id,name,parent_id FROM organization_departments")}
        names: list[str] = []
        key, seen = user.get("primary_department_id"), set()
        while key and key in departments and key not in seen:
            seen.add(key)
            names.insert(0, departments[key][0])
            key = departments[key][1]
        return user["display_name"], user.get("department") or (names[-1] if names else ""), " / ".join(names), user.get("wecom_userid")

    @staticmethod
    def _fields(body: dict[str, Any]) -> dict[str, Any]:
        values: dict[str, Any] = {}
        for key in ("name", "problem", "usage"):
            if key in body:
                values[key] = body[key].strip()
        if "kinds" in body:
            if any(kind not in KINDS for kind in body["kinds"]):
                raise ValueError("成果类型不对")
            values["kinds"] = [kind for kind in KINDS if kind in body["kinds"]]
        if "effect" in body:
            chosen = [part.strip() for part in body["effect"].split("、") if part.strip()]
            if any(part not in EFFECTS for part in chosen):
                raise ValueError("效果选项不对")
            values["effect"] = "、".join(effect for effect in EFFECTS if effect in chosen)
        if "reuse_scope" in body:
            if body["reuse_scope"] and body["reuse_scope"] not in REUSE_SCOPES:
                raise ValueError("复用范围不对")
            values["reuse_scope"] = body["reuse_scope"]
        if "scope_note" in body:
            values["scope_note"] = body["scope_note"].strip()
        return values

    @staticmethod
    def _set_partners(db, user: dict[str, Any], submission_id: str, chosen: list[str], owner: str) -> str:
        """换成这几位一起做的人，返回写进提报的姓名：提报人在前，其他人用顿号接在后面。"""
        chosen = [key for key in dict.fromkeys(chosen) if key != user["id"]]
        found = dict(db.execute("SELECT id,display_name FROM identity_users WHERE id = ANY(%s) AND is_active=1", (chosen,)).fetchall())
        if set(chosen) - set(found):
            raise ValueError("有一起做的同事已经找不到了，请重新选")
        db.execute("DELETE FROM airesults_partners WHERE submission_id=%s AND NOT (user_id = ANY(%s))", (submission_id, chosen))
        for key in chosen:
            db.execute("INSERT INTO airesults_partners (submission_id,user_id) VALUES (%s,%s) ON CONFLICT DO NOTHING", (submission_id, key))
        return "、".join([owner, *(found[key] for key in chosen)])

    def colleagues(self, user: dict[str, Any], find: str) -> list[dict[str, Any]]:
        """选一起做的人：没搜时先列同部门的，搜的时候按姓名和部门找。"""
        self.require(user)
        text = find.strip()
        with transaction(self.url) as db:
            where, params = ("(strpos(lower(display_name),lower(%s))>0 OR strpos(lower(coalesce(department,'')),lower(%s))>0)", (text, text)) if text \
                else ("department=%s", (user.get("department") or "",))
            return [{"id": key, "name": name, "department": department or ""} for key, name, department in db.execute(
                f"SELECT id,display_name,department FROM identity_users WHERE is_active=1 AND NOT is_ai AND id<>%s AND {where} ORDER BY _order LIMIT 12", (user["id"], *params))]

    def create_submission(self, user: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
        self.require(user)
        values, partners = self._fields(body), body.get("partners")
        with transaction(self.url, write=True) as db:
            period = self._current(self._periods(db))
            if period is None or period["stage"] != "collecting":
                raise Closed("本期提报已结束" if period and period["stage"] != "upcoming" else "本期提报还没有开放")
            submission_id, now = str(uuid4()), _text(_now())
            name, department, path, wecom_userid = self._owner(db, user)
            values = {"id": submission_id, "period_id": period["id"], "owner_user_id": user["id"], "owner_wecom_userid": wecom_userid,
                      "owner_name": name, "owner_department": department, "owner_department_path": path,
                      "status": "draft", "created_at": now, "updated_at": now, **values}
            db.execute(f"INSERT INTO airesults_submissions ({','.join(values)}) VALUES ({','.join(['%s'] * len(values))})", tuple(values.values()))
            if partners:
                db.execute("UPDATE airesults_submissions SET owner_name=%s WHERE id=%s", (self._set_partners(db, user, submission_id, partners, name), submission_id))
            return self._submission(db, submission_id)

    def update_submission(self, user: dict[str, Any], submission_id: str, body: dict[str, Any]) -> dict[str, Any]:
        self.require(user)
        values = self._fields(body)
        with transaction(self.url, write=True) as db:
            submission, _ = self._owned(db, user, submission_id)
            airesults_news.recall(db, submission)
            if body.get("partners") is not None and [person["id"] for person in submission["partners"]] != body["partners"]:
                if submission["owner_user_id"] != user["id"]:
                    raise PermissionError("一起做的人由提报人来改")
                values["owner_name"] = self._set_partners(db, user, submission_id, body["partners"], user["display_name"])
            if values:
                assignments = ",".join(f"{column}=%s" for column in values)
                db.execute(f"UPDATE airesults_submissions SET {assignments},updated_at=%s WHERE id=%s", (*values.values(), _text(_now()), submission_id))
            updated = self._submission(db, submission_id)
            # 已提交的不能把填好的项清空；导入时本来就缺的项可以先改别的，之后再补。
            emptied = [label for label in updated["missing"] if label not in submission["missing"]]
            if submission["status"] == "submitted" and emptied:
                raise ValueError("已提交的提报不能留空：" + "、".join(emptied))
            return airesults_news.settle(db, updated)

    def submit(self, user: dict[str, Any], submission_id: str) -> dict[str, Any]:
        self.require(user)
        with transaction(self.url, write=True) as db:
            submission, period = self._owned(db, user, submission_id, lead=True)
            if submission["missing"]:
                raise ValueError("还差必填项：" + "、".join(submission["missing"]))
            if submission["status"] == "draft":
                code = submission["code"]
                if code is None:
                    sequence = db.execute("UPDATE airesults_periods SET last_seq=last_seq+1 WHERE id=%s RETURNING last_seq", (period["id"],)).fetchone()[0]
                    code = f"{period['id']}-{sequence:03d}"
                # 提交时再记一次姓名和部门：草稿期间调过部门的以提交时为准。
                name, department, path, wecom_userid = self._owner(db, user)
                name = "、".join([name, *(person["name"] for person in submission["partners"])])
                now = _text(_now())
                db.execute("UPDATE airesults_submissions SET status='submitted',code=%s,submitted_at=%s,updated_at=%s,owner_name=%s,owner_department=%s,"
                           "owner_department_path=%s,owner_wecom_userid=%s WHERE id=%s", (code, now, now, name, department, path, wecom_userid, submission_id))
                self._audit(db, "airesults.submission.submitted", user, "submission", submission_id)
            return airesults_news.settle(db, self._submission(db, submission_id))

    def withdraw(self, user: dict[str, Any], submission_id: str) -> dict[str, Any]:
        """撤回后变回草稿，编号保留，再次提交沿用。"""
        self.require(user)
        with transaction(self.url, write=True) as db:
            submission, _ = self._owned(db, user, submission_id, lead=True)
            if submission["status"] == "submitted":
                db.execute("UPDATE airesults_submissions SET status='draft',submitted_at=NULL,updated_at=%s WHERE id=%s", (_text(_now()), submission_id))
                self._audit(db, "airesults.submission.withdrawn", user, "submission", submission_id)
            return airesults_news.settle(db, self._submission(db, submission_id))

    def delete_submission(self, user: dict[str, Any], submission_id: str) -> None:
        self.require(user)
        with transaction(self.url, write=True) as db:
            submission, _ = self._owned(db, user, submission_id, lead=True)
            if submission["status"] != "draft":
                raise Closed("已提交的提报要先撤回才能删除")
            db.execute("DELETE FROM airesults_submissions WHERE id=%s", (submission_id,))
        shutil.rmtree(self.root / submission_id, ignore_errors=True)

    def submission(self, user: dict[str, Any], submission_id: str) -> dict[str, Any]:
        level = self.require(user)
        with transaction(self.url) as db:
            submission = self._submission(db, submission_id)
            if submission["owner_user_id"] != user["id"] and level < 3 and not self._shares(submission, user):
                raise KeyError("没有这项提报")
            return submission

    def claim(self, user: dict[str, Any]) -> None:
        """导入的提报只记了企业微信成员号；本人开通账号后，把这些还没挂账号的提报归到他名下。"""
        if not user.get("wecom_userid"):
            return
        with transaction(self.url) as db:
            pending = db.execute("SELECT 1 FROM airesults_submissions WHERE owner_user_id IS NULL AND owner_wecom_userid=%s LIMIT 1", (user["wecom_userid"],)).fetchone()
        if pending:
            with transaction(self.url, write=True) as db:
                db.execute("UPDATE airesults_submissions SET owner_user_id=%s WHERE owner_user_id IS NULL AND owner_wecom_userid=%s", (user["id"], user["wecom_userid"]))

    def mine(self, user: dict[str, Any]) -> dict[str, Any]:
        """我的提报：本期的全部，往期的按期次分组并带上已发布的评审结果。"""
        self.require(user)
        self.claim(user)
        with transaction(self.url) as db:
            periods = self._periods(db)
            current = self._current(periods)
            by_id = {period["id"]: period for period in periods}
            submissions = self._submissions(db, "s.owner_user_id=%s OR s.status='submitted' AND EXISTS (SELECT 1 FROM airesults_partners p WHERE p.submission_id=s.id AND p.user_id=%s)",
                                            (user["id"], user["id"]))
            for submission in submissions:
                submission["lead"] = submission["owner_user_id"] == user["id"]
            results = self._public_results(db, [s["id"] for s in submissions if by_id[s["period_id"]]["stage"] == "published"])
            # 没获奖的原因类别只告诉提报人本人；分数、评语和破例说明都不给。
            outcomes = airesults_review.reasons(db, list(results))
            past: dict[str, list[dict[str, Any]]] = {}
            for submission in submissions:
                submission["result"] = results.get(submission["id"])
                if submission["result"] and submission["id"] in outcomes:
                    submission["result"]["outcome"] = outcomes[submission["id"]]
                if (current is None or submission["period_id"] != current["id"]) and submission["status"] == "submitted":
                    past.setdefault(submission["period_id"], []).append(submission)
            return {"period": current,
                    "current": [s for s in submissions if current is not None and s["period_id"] == current["id"]],
                    "past": [{"period": by_id[period_id], "items": items} for period_id, items in sorted(past.items(), reverse=True)]}

    # ---- 附件 ----

    def add_attachment(self, user: dict[str, Any], submission_id: str, role: str, filename: str, raw: bytes) -> dict[str, Any]:
        level = self.require(user)
        if role not in ROLES:
            raise ValueError("附件类别不对")
        name, content_type = inspect_upload(filename, raw, role)
        attachment_id = str(uuid4())
        with transaction(self.url, write=True) as db:
            if role == "deck":
                # 分享 PPT 在结果发布后由分享人或评审人补传。
                submission = self._submission(db, submission_id, lock=True)
                if submission["owner_user_id"] != user["id"] and level < 3 and not self._shares(submission, user):
                    raise KeyError("没有这项提报")
                shared = db.execute("SELECT share_order FROM airesults_results WHERE submission_id=%s", (submission_id,)).fetchone()
                if self._period(db, submission["period_id"])["stage"] != "published" or shared is None or shared[0] is None:
                    raise Closed("只有上台分享的成果可以上传分享 PPT")
            else:
                submission, _ = self._owned(db, user, submission_id)
            if sum(1 for attachment in submission["attachments"] if attachment["role"] == role) >= FILES_PER_ROLE:
                raise ValueError(f"{ROLES[role]}最多 {FILES_PER_ROLE} 个")
            folder = self.root / submission_id
            folder.mkdir(parents=True, exist_ok=True)
            (folder / attachment_id).write_bytes(raw)
            now = _text(_now())
            db.execute("INSERT INTO airesults_attachments (id,submission_id,role,filename,content_type,size,sha256,uploaded_by,created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                       (attachment_id, submission_id, role, name, content_type, len(raw), hashlib.sha256(raw).hexdigest(), user["id"], now))
            db.execute("UPDATE airesults_submissions SET updated_at=%s WHERE id=%s", (now, submission_id))
            return next(a for a in airesults_news.settle(db, self._submission(db, submission_id))["attachments"] if a["id"] == attachment_id)

    def remove_attachment(self, user: dict[str, Any], submission_id: str, attachment_id: str) -> dict[str, Any]:
        self.require(user)
        with transaction(self.url, write=True) as db:
            submission, _ = self._owned(db, user, submission_id)
            target = next((a for a in submission["attachments"] if a["id"] == attachment_id and a["role"] != "deck"), None)
            if target is None:
                raise KeyError("没有这个附件")
            if submission["status"] == "submitted" and sum(1 for a in submission["attachments"] if a["role"] == target["role"]) == 1:
                raise Closed(f"已提交的提报至少保留一个{ROLES[target['role']]}，可以先上传新的再删")
            db.execute("DELETE FROM airesults_attachments WHERE id=%s", (attachment_id,))
            db.execute("UPDATE airesults_submissions SET updated_at=%s WHERE id=%s", (_text(_now()), submission_id))
            updated = airesults_news.settle(db, self._submission(db, submission_id))
        (self.root / submission_id / attachment_id).unlink(missing_ok=True)
        for pdf in (False, True):
            self.preview_store(attachment_id, pdf=pdf).unlink(missing_ok=True)
        return updated

    def open_attachment(self, user: dict[str, Any], attachment_id: str) -> tuple[dict[str, Any], Path]:
        """本人和评审人能取全部附件；结果发布后，其他人只能看截图和分享 PPT。"""
        level = self.require(user)
        with transaction(self.url) as db:
            row = db.execute("SELECT a.id,a.submission_id,a.role,a.filename,a.content_type,s.owner_user_id,s.period_id,"
                             "EXISTS (SELECT 1 FROM airesults_results r WHERE r.submission_id=s.id) FROM airesults_attachments a "
                             "JOIN airesults_submissions s ON s.id=a.submission_id WHERE a.id=%s", (attachment_id,)).fetchone()
            if row is None:
                raise KeyError("没有这个附件")
            attachment = dict(zip(("id", "submission_id", "role", "filename", "content_type"), row))
            if row[5] != user["id"] and level < 3 and not db.execute("SELECT 1 FROM airesults_partners p JOIN airesults_submissions s ON s.id=p.submission_id "
                                                                     "WHERE p.submission_id=%s AND p.user_id=%s AND s.status='submitted'", (row[1], user["id"])).fetchone():
                public = row[7] and self._period(db, row[6])["stage"] == "published"
                if not public or not (attachment["content_type"].startswith("image/") or attachment["role"] == "deck"):
                    raise KeyError("没有这个附件")
        path = self.root / attachment["submission_id"] / attachment["id"]
        if not path.is_file():
            raise KeyError("附件文件不在了")
        return attachment, path

    # ---- 提报管理 ----

    def period_submissions(self, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        self.require(user, 3)
        with transaction(self.url) as db:
            period = self._period(db, period_id)
            submissions = self._submissions(db, "s.period_id=%s", (period_id,), order="s.code NULLS LAST, s._order")
            results = self._results(db, [s["id"] for s in submissions])
            return {"period": period, "items": [{**s, "result": results.get(s["id"])} for s in submissions]}

    def export_workbook(self, user: dict[str, Any], period_id: str) -> bytes:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font

        listing = self.period_submissions(user, period_id)
        awards = self._awards(user, period_id, listing)
        extra = (["获奖结果", "总分"] + (["每项奖金（元）"] if self.level(user) >= 4 else [])) if awards else []
        book = Workbook()
        sheet = book.active
        sheet.title = "提报"
        headers = ("提报编号", "状态", "提报人", "所属部门", "部门全称", "成果名称", "AI成果类型", *extra, "成果解决了什么工作问题", "成果如何使用",
                   "成果取得了哪些效果", "复用范围", "谁在用", "成果文件", "佐证材料", "提交时间", "最后修改")
        sheet.append(headers)
        for cell in sheet[1]:
            cell.font = Font(bold=True)
        for item in listing["items"]:
            names = {role: "\n".join(a["filename"] for a in item["attachments"] if a["role"] == role) for role in ("file", "proof")}
            sheet.append([item["code"] or "", "已提交" if item["status"] == "submitted" else "草稿", item["owner_name"], item["owner_department"],
                          item["owner_department_path"], item["name"], "、".join(KINDS[kind] for kind in item["kinds"]), *awards.get(item["id"], ("", "", ""))[:len(extra)], item["problem"], item["usage"],
                          item["effect"], REUSE_SCOPES.get(item["reuse_scope"], ""), item["scope_note"], names["file"], names["proof"],
                          _local(item["submitted_at"]), _local(item["updated_at"])])
        for column, width in enumerate((14, 8, 14, 14, 28, 28, 20, *(14,) * len(extra), 48, 48, 20, 20, 28, 28, 28, 18, 18), 1):
            sheet.column_dimensions[sheet.cell(1, column).column_letter].width = width
        for row in sheet.iter_rows(min_row=2):
            for cell in row:
                cell.alignment = Alignment(vertical="top", wrap_text=True)
        sheet.freeze_panes = "A2"
        output = io.BytesIO()
        book.save(output)
        return output.getvalue()

    def _awards(self, user: dict[str, Any], period_id: str, listing: dict[str, Any]) -> dict[str, tuple[Any, ...]]:
        """每一项的结果、总分和奖金；名单锁定或公布以后才有，没定之前不写。一项只有一份奖金，几个人一起做的平分。"""
        period, found = listing["period"], {}
        if period["stage"] == "published":
            for item in listing["items"]:
                if result := item["result"]:
                    found[item["id"]] = (result["tier"], TIERS.get(result["tier"]) or result["standing"] or "未入选", result["score"])
        elif period["locked_at"]:
            with transaction(self.url) as db:
                for row in airesults_review._reviews(db, "s.period_id=%s AND s.status='submitted'", (period_id,)):
                    final, outcome = airesults_review.draft_of(row), row["outcome"]
                    found[row["submission_id"]] = (int(outcome) if outcome in airesults_review.AWARDS else None,
                                                   airesults_review.OUTCOMES.get(outcome, ""), final["total"] if final else None)
        if not found:
            return {}
        with transaction(self.url) as db:
            rewards = (airesults_review.rewards(db) if self.level(user) >= 4 else None) or {}
        return {key: (name, score, rewards.get(str(tier), {}).get("money")) for key, (tier, name, score) in found.items()}

    def export_archive(self, user: dict[str, Any], period_id: str) -> Path:
        """本期已提交提报的全部附件，按「编号 成果名／类别」分目录打包。调用方负责删掉返回的临时文件。"""
        listing = self.period_submissions(user, period_id)
        self.root.mkdir(parents=True, exist_ok=True)
        handle = tempfile.NamedTemporaryFile(dir=self.root, prefix=".export-", suffix=".zip", delete=False)
        try:
            with handle, zipfile.ZipFile(handle, "w", zipfile.ZIP_STORED) as archive:
                for item in listing["items"]:
                    if item["status"] != "submitted":
                        continue
                    folder = _folder_name(f"{item['code']} {item['name']}")
                    used: set[str] = set()
                    for attachment in item["attachments"]:
                        source = self.root / item["id"] / attachment["id"]
                        if not source.is_file():
                            continue
                        name, stem, suffix, count = attachment["filename"], PurePosixPath(attachment["filename"]).stem, PurePosixPath(attachment["filename"]).suffix, 1
                        while f"{attachment['role']}/{name}".lower() in used:
                            count += 1
                            name = f"{stem} ({count}){suffix}"
                        used.add(f"{attachment['role']}/{name}".lower())
                        archive.write(source, f"{folder}/{ROLES[attachment['role']]}/{name}")
        except BaseException:
            Path(handle.name).unlink(missing_ok=True)
            raise
        return Path(handle.name)

    # ---- 企业微信通知 ----

    def _link(self, go: str = "submit") -> str:
        return f"{self.wecom.config.public_url}/?go=ai-results-{go}" if self.wecom else ""

    def _card(self, period: dict[str, Any], kind: str, title: str = "", text: str = "") -> dict[str, str]:
        """按期次的通知设置拼一张卡片；给了 title、text 时用给的（测试发送和手动发送用界面上正在改的内容）。"""
        notice = period["notices"].get(kind) or {"title": "", "text": ""}
        return {"title": _render(title.strip() or notice["title"], period), "text": _render(text.strip() or notice["text"], period),
                "url": self._link({"publish": "awards", "final": f"final&period={period['id']}", "confirmed": "review", "judge": "review"}.get(kind, "submit")), "button": NOTICE_BUTTONS[kind]}

    def _notice(self, db, period: dict[str, Any], kind: str) -> tuple[dict[str, Any] | None, dict[str, str]]:
        """一条期次通知发给谁、卡片写什么；{} 是全员，None 是没有要发的人。"""
        if kind in SCOPED_NOTICES:
            return self._scope_target(db, period["notices"][kind]["scope"]), self._card(period, kind)
        userids = sorted({owner["owner_wecom_userid"] for owner in self._followups(db, period) if owner["owner_wecom_userid"]})
        return ({"userids": userids} if userids else None), self._card(period, kind)

    @staticmethod
    def _resolve(db, department_ids: list[str], userids: list[str]) -> tuple[dict[str, Any], dict[Any, str]]:
        """选中的部门和成员换成企业微信的收件人；另返回 收件人 → 名字，用来说明没送达的是谁。"""
        departments = db.execute("SELECT id,wecom_id,name FROM organization_departments WHERE wecom_id IS NOT NULL AND id = ANY(%s)", (department_ids,)).fetchall()
        members = dict(db.execute("SELECT userid,name FROM wecom_members WHERE userid = ANY(%s)", (userids,)).fetchall())
        by_id = {key: wecom_id for key, wecom_id, _ in departments}
        if set(department_ids) - set(by_id) or set(userids) - set(members):
            raise ValueError("有收件人已不在通讯录里，请重新选择")
        if not by_id and not members:
            raise ValueError("请选择发送范围")
        target = {"userids": [value for value in dict.fromkeys(userids)], "departments": [by_id[key] for key in dict.fromkeys(department_ids)]}
        return target, {**members, **{f"party:{wecom_id}": name for _, wecom_id, name in departments}}

    def _scope_target(self, db, scope: dict[str, Any]) -> dict[str, Any] | None:
        """定时发送用的范围：已不在通讯录里的跳过；一个都不剩时不发。"""
        if scope.get("everyone", True):
            return {}
        try:
            return self._resolve(db, [key for key, in db.execute("SELECT id FROM organization_departments WHERE wecom_id IS NOT NULL AND id = ANY(%s)",
                                                                 (scope.get("department_ids") or [],))],
                                 [key for key, in db.execute("SELECT userid FROM wecom_members WHERE userid = ANY(%s)", (scope.get("userids") or [],))])[0]
        except ValueError:
            return None

    def _deliver(self, card: dict[str, str], target: dict[str, Any], names: dict[Any, str]) -> list[str]:
        """发卡片，返回没送达的名字；企业微信出错时说明原因。"""
        try:
            invalid = self._send(card, **target)
        except WeComError as error:
            raise Closed(str(error)) from error
        except ValueError as error:
            raise Closed("企业微信应用 AgentId 配置不对") from error
        return [names.get(value, value.removeprefix("party:")) for value in invalid]

    def test_notice(self, user: dict[str, Any], period_id: str, kind: str, title: str, text: str,
                    department_ids: list[str] | None = None, userids: list[str] | None = None) -> dict[str, Any]:
        """把一条通知按界面上正在改的内容试发给选中的人（不选时发给自己），看看卡片的样子；不受期次阶段限制，不记为已发送。"""
        self.require(user, 3)
        if self.wecom is None:
            raise Closed("还没有配置企业微信，不能测试发送")
        department_ids, userids = department_ids or [], userids or []
        if not department_ids and not userids:
            if not user.get("wecom_userid"):
                raise Closed("你的账号没有绑定企业微信成员，请选择要试发给谁")
            userids = [user["wecom_userid"]]
        with transaction(self.url) as db:
            period = self._period(db, period_id)
            target, names = self._resolve(db, department_ids, userids)
        card = self._card(period, kind, title, text)
        card["title"] = "【测试】" + card["title"]
        undelivered = self._deliver(card, target, names)
        with transaction(self.url, write=True) as db:
            self._audit(db, "airesults.notice.tested", user, "period", period_id)
        return {"departments": len(target["departments"]), "members": len(target["userids"]), "undelivered": undelivered}

    def _send(self, card: dict[str, str], **target: Any) -> list[str]:
        return self.wecom.send_card(card["title"], card["text"], card["url"], button=card["button"], **target)

    def preview_store(self, attachment_id: str, *, pdf: bool = False) -> Path:
        """分享 PPT 转好的逐页预览存在这里；附件不可变，按附件 id 存一份。"""
        return self.root / ".previews" / f"{attachment_id}{'-pdf' if pdf else ''}.html"

    def warm_deck_previews(self) -> None:
        """把还没转过的分享 PPT 提前转好，第一次打开不用等。可以反复调用，不向外抛错。"""
        from api.presentation_preview import warm

        try:
            with transaction(self.url) as db:
                decks = db.execute("SELECT id,submission_id,filename FROM airesults_attachments WHERE role='deck' ORDER BY created_at DESC").fetchall()
            for attachment_id, submission_id, filename in decks:
                path = self.root / submission_id / attachment_id
                pdf = filename.lower().endswith(".pdf")
                if path.is_file():
                    try:
                        warm(path, self.preview_store(attachment_id, pdf=pdf), pdf=pdf)
                    except Exception:  # 转换失败时打开预览会再试一次，这里不影响服务。
                        continue
        except (psycopg.Error, OSError):
            pass

    def send_due_notifications(self) -> None:
        """发到期的期次通知。可以反复调用：每条只发一次；发送失败不记时间，下次再试；不向外抛错。"""
        if self.wecom is None:
            return
        with self._notify_lock:
            try:
                now = _now()
                with transaction(self.url) as db:
                    due = [(period["id"], kind, *self._notice(db, period, kind)) for period in self._periods(db, now) for kind in NOTICES
                           if period["notify"][kind] and not period["notify_sent"][kind] and _notice_due(period, kind, now)]
                for period_id, kind, target, card in due:
                    try:
                        if target is not None:  # 没有要通知的人时也记为已处理，免得以后补发。
                            self._send(card, **target)
                    except (WeComError, ValueError):
                        continue
                    with transaction(self.url, write=True) as db:
                        db.execute(f"UPDATE airesults_periods SET notify_{kind}_sent_at=%s WHERE id=%s AND notify_{kind}_sent_at IS NULL", (_text(_now()), period_id))
                self._send_confirmed()
                self._tell_partners()
                # 定时的提报提醒：到点且本期还在征集中时发给全员；截止后没发的留着显示「未发送」。
                with transaction(self.url) as db:
                    periods = {period["id"]: period for period in self._periods(db, now)}
                    nudges = [(order, period_id, self._notice(db, periods[period_id], "nudge")[0])
                              for order, period_id in db.execute("SELECT _order,period_id FROM airesults_nudges WHERE sent_at IS NULL AND NOT manual "
                                                                 "AND send_at<=%s ORDER BY send_at", (_text(now),)).fetchall()]
                for order, period_id, target in nudges:
                    if periods[period_id]["stage"] != "collecting":
                        continue
                    try:
                        if target is not None:
                            self._send(self._card(periods[period_id], "nudge"), **target)
                    except (WeComError, ValueError):
                        continue
                    with transaction(self.url, write=True) as db:
                        db.execute("UPDATE airesults_nudges SET sent_at=%s WHERE _order=%s AND sent_at IS NULL", (_text(_now()), order))
            except (psycopg.Error, OSError, RuntimeError, ValueError, KeyError):
                pass

    def _tell_partners(self) -> None:
        """提交以后告诉一起做的人，每人每项只发一次；没绑定企业微信的记为已处理。"""
        with transaction(self.url) as db:
            due = [(*row, self._period(db, row[2])) for row in db.execute(
                "SELECT p.submission_id,p.user_id,s.period_id,s.name,u.wecom_userid,o.display_name FROM airesults_partners p JOIN airesults_submissions s ON s.id=p.submission_id "
                "JOIN identity_users u ON u.id=p.user_id JOIN identity_users o ON o.id=s.owner_user_id WHERE p.told_at IS NULL AND s.status='submitted' ORDER BY p._order").fetchall()]
        for submission_id, user_id, _, name, userid, owner, period in due:
            try:
                if userid and period["stage"] == "collecting":
                    self._send(self._card(period, "remind", "AI成果共享 · 你有一项一起做的成果", f"{owner}提报了《{name}》，写了和你一起做。你也能看、能改，{_deadline(period)} 截止。"), userids=[userid])
            except (WeComError, ValueError):
                continue
            with transaction(self.url, write=True) as db:
                db.execute("UPDATE airesults_partners SET told_at=%s WHERE submission_id=%s AND user_id=%s", (_text(_now()), submission_id, user_id))

    def _send_confirmed(self) -> None:
        """终审按规则确定以后，告诉管理员可以发布了；每次送审只发一次，没发成的下次再试。"""
        with transaction(self.url) as db:
            due = [(self._period(db, period_id), "、".join(names), count) for period_id, names, count in db.execute(
                "SELECT p.id,array_agg(f.name ORDER BY f.confirmed_at,f._order) FILTER (WHERE f.confirmed_at IS NOT NULL),"
                "sum((f.overall<>'')::int+(SELECT count(*) FROM jsonb_object_keys(f.comments))) FILTER (WHERE f.confirmed_at IS NOT NULL) "
                "FROM airesults_periods p JOIN airesults_final_reviews f ON f.period_id=p.id "
                f"WHERE p.locked_at IS NOT NULL AND p.published_at IS NULL AND p.final_notified_at IS NULL GROUP BY p.id HAVING {FINAL_DONE}").fetchall()]
            admins = [userid for userid, in db.execute(
                "SELECT u.wecom_userid FROM identity_users u LEFT JOIN identity_user_scopes s ON s.user_id=u.id AND s.scope_id=%s "
                "WHERE u.is_active=1 AND u.wecom_userid IS NOT NULL AND (u.access_level=5 OR s.access_level>=4) AND NOT (%s = ANY(u.disabled_workbenches)) ORDER BY u._order", (SCOPE, SCOPE))]
        for period, names, count in due:
            card = self._card(period, "confirmed", f"AI成果共享 · {period['label']}终审已确定", f"{names}已确定结果，" + (f"写了 {count} 条点评" if count else "没有写点评") + "。请查看后公布。")
            try:
                if admins:
                    self._send(card, userids=admins)
            except (WeComError, ValueError):
                continue
            with transaction(self.url, write=True) as db:
                db.execute("UPDATE airesults_periods SET final_notified_at=%s WHERE id=%s AND final_notified_at IS NULL", (_text(_now()), period["id"]))

    # ---- 待跟进与部门覆盖 ----

    def _followups(self, db, period: dict[str, Any]) -> list[dict[str, Any]]:
        """按提报人合并本期还要补充的提报。"""
        userids = dict(db.execute("SELECT id,owner_wecom_userid FROM airesults_submissions WHERE period_id=%s", (period["id"],)))
        lacked = dict(db.execute("SELECT id,lacked FROM airesults_submissions WHERE period_id=%s", (period["id"],)))
        reminded = dict(db.execute("SELECT owner_user_id,reminded_at FROM airesults_reminders WHERE period_id=%s", (period["id"],)))
        owners: dict[str, dict[str, Any]] = {}
        for submission in self._submissions(db, "s.period_id=%s", (period["id"],), order="s._order"):
            lacking = _lacking(submission)
            if lacking:
                owner = owners.setdefault(submission["owner_user_id"] or "name:" + submission["owner_name"], {
                    "owner_user_id": submission["owner_user_id"], "owner_name": submission["owner_name"].split("、")[0], "department": submission["owner_department"],
                    "owner_wecom_userid": None, "reminded_at": reminded.get(submission["owner_user_id"]), "message": "", "items": []})
                owner["owner_wecom_userid"] = owner["owner_wecom_userid"] or userids[submission["id"]]
                owner["items"].append({"id": submission["id"], "code": submission["code"], "name": submission["name"],
                                       "status": submission["status"], "lacking": lacking,
                                       "filled": [label for label in FOLLOWUPS if label in lacked[submission["id"]] and label not in lacking]})
        for owner in owners.values():
            lines = "\n".join(f"《{item['name'] or '未命名'}》：{'、'.join(FOLLOWUPS[label] for label in item['lacking'])}" for item in owner["items"])
            owner["message"] = (f"{owner['owner_name']}你好，「AI成果共享」{period['label']}将于 {_deadline(period)} 截止，你的提报还要补充：\n{lines}\n"
                                "请在截止前补充并提交。")
        return list(owners.values())

    def followups(self, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        self.require(user, 3)
        with transaction(self.url) as db:
            period = self._period(db, period_id)
            owners = self._followups(db, period)
        return {"period": period, "can_remind": self.wecom is not None and period["stage"] == "collecting", "reasons": FOLLOWUPS,
                "total": sum(len(owner["items"]) for owner in owners), "owners": owners}

    def remind_followups(self, user: dict[str, Any], period_id: str, items: list[dict[str, Any]]) -> dict[str, Any]:
        """给待跟进的提报人发企业微信提醒；没绑定成员或发送失败的跳过并说明原因。"""
        self.require(user, 3)
        if self.wecom is None:
            raise Closed("还没有配置企业微信，不能发提醒")
        with transaction(self.url) as db:
            period = self._period(db, period_id)
            if period["stage"] != "collecting":
                raise Closed("本期不在征集中，不能再发提醒")
            owners = {owner["owner_user_id"]: owner for owner in self._followups(db, period) if owner["owner_user_id"]}
            lacking = [submission for submission in self._submissions(db, "s.period_id=%s", (period_id,)) if _lacking(submission)]
        sent: list[str] = []
        skipped: list[dict[str, Any]] = []
        for owner_id, message in {item["owner_user_id"]: item.get("message", "") for item in items}.items():
            owner = owners.get(owner_id)
            reason = "没有待跟进的提报" if owner is None else "" if owner["owner_wecom_userid"] else "账号没有绑定企业微信成员"
            if not reason:
                try:
                    # 卡片自带入口，提醒内容里不再放链接；以前改过的内容里带着链接的去掉。
                    text = message.replace(self._link(), "").strip() or owner["message"]
                    card = {"title": f"AI成果共享 · {period['label']}提报待补充", "text": text, "url": self._link(), "button": "去补充"}
                    if self._send(card, userids=[owner["owner_wecom_userid"]]):
                        reason = "企业微信没能送达，可能不在应用可见范围内"
                except WeComError as error:
                    reason = str(error)
                except ValueError:
                    reason = "企业微信应用 AgentId 配置不对"
            if reason:
                skipped.append({"owner_user_id": owner_id, "owner_name": owner["owner_name"] if owner else "", "reason": reason})
            else:
                sent.append(owner_id)
        if sent:
            with transaction(self.url, write=True) as db:
                for owner_id in sent:
                    db.execute("INSERT INTO airesults_reminders (period_id,owner_user_id,reminded_at,reminded_by) VALUES (%s,%s,%s,%s) "
                               "ON CONFLICT (period_id,owner_user_id) DO UPDATE SET reminded_at=EXCLUDED.reminded_at,reminded_by=EXCLUDED.reminded_by",
                               (period_id, owner_id, _text(_now()), user["id"]))
                # 记下催的时候缺什么；发送这一会儿工夫已经补上或删掉的，按现在的算。
                now = {submission["id"]: submission for submission in self._submissions(db, "s.period_id=%s", (period_id,))}
                for submission in lacking:
                    if submission["owner_user_id"] in sent and submission["id"] in now:
                        airesults_news.chase(db, submission)
                        airesults_news.settle(db, now[submission["id"]])
                self._audit(db, "airesults.followup.reminded", user, "period", period_id)
        return {**self.followups(user, period_id), "sent": sent, "skipped": skipped}

    # ---- 手动发提报提醒 ----

    def recipients(self, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        """发送范围、测试和立即发送可选的收件人：通讯录里的部门（含下级部门的人数）和成员；me 是自己绑定的成员。"""
        self.require(user, 3)
        with transaction(self.url) as db:
            period = self._period(db, period_id)
            listed = db.execute("SELECT id,name,parent_id,wecom_id FROM organization_departments WHERE wecom_id IS NOT NULL ORDER BY _order").fetchall()
            members = db.execute("SELECT userid,name,department_ids,main_department_id FROM wecom_members ORDER BY _order").fetchall()
        names = {key: (name, parent) for key, name, parent, _ in listed}
        by_wecom = {wecom_id: key for key, _, _, wecom_id in listed}
        counts: dict[str, int] = {}
        for _, _, department_ids, _ in members:
            within: set[str] = set()
            for wecom_id in department_ids or []:
                key = by_wecom.get(wecom_id)
                while key in names and key not in within:
                    within.add(key)
                    key = names[key][1]
            for key in within:
                counts[key] = counts.get(key, 0) + 1
        return {"can_send": self.wecom is not None, "me": user.get("wecom_userid"),
                "departments": [{"id": key, "name": name, "path": _path(names, key), "members": counts.get(key, 0)} for key, name, _, _ in listed],
                "members": [{"userid": userid, "name": name, "department": _path(names, by_wecom.get(main))} for userid, name, _, main in members]}

    def send_nudge(self, user: dict[str, Any], period_id: str, *, everyone: bool, department_ids: list[str], userids: list[str],
                   title: str = "", text: str = "") -> dict[str, Any]:
        """马上把提报提醒发给选中的部门和成员，或应用可见范围内的全员；卡片按「提报提醒」的内容（或界面上正在改的内容）。"""
        self.require(user, 3)
        if self.wecom is None:
            raise Closed("还没有配置企业微信，不能发提报提醒")
        with transaction(self.url) as db:
            period = self._period(db, period_id)
            if period["stage"] != "collecting":
                raise Closed("本期不在征集中，不能发提报提醒")
            target, names = ({}, {}) if everyone else self._resolve(db, department_ids, userids)
        undelivered = self._deliver(self._card(period, "nudge", title, text), target, names)
        with transaction(self.url, write=True) as db:
            now = _text(_now())
            db.execute("INSERT INTO airesults_nudges (period_id,send_at,sent_at,manual,created_by) VALUES (%s,%s,%s,true,%s)", (period_id, now, now, user["id"]))
            self._audit(db, "airesults.nudge.sent", user, "period", period_id)
        return {"everyone": everyone, "departments": len(target.get("departments", [])), "members": len(target.get("userids", [])), "undelivered": undelivered}

    def coverage(self, user: dict[str, Any], period_id: str) -> dict[str, Any]:
        """部门覆盖：通讯录里各中心下的部门，本期有没有提报；另带已提交提报的类型分布。"""
        self.require(user, 3)
        with transaction(self.url) as db:
            period = self._period(db, period_id)
            listed = db.execute("SELECT id,name,parent_id FROM organization_departments WHERE wecom_id IS NOT NULL ORDER BY _order").fetchall()
            rows = db.execute("SELECT s.status,s.owner_department_path,s.kinds,s.id,r.tier FROM airesults_submissions s LEFT JOIN airesults_results r ON r.submission_id=s.id "
                              "WHERE s.period_id=%s", (period_id,)).fetchall()
        names, children, groups = _center_groups(listed)
        roots = children.get(None, [])
        company = roots[0] if len(roots) == 1 and children.get(roots[0]) else None
        matched: set[int] = set()
        places: dict[str, str] = {}

        def department(key: str, center: str) -> dict[str, Any]:
            # 提报里记的路径可能带公司名（系统内提报），也可能不带（线下导入），两种都认。
            full = _path(names, key)
            paths = {full, full.split(" / ", 1)[1]} if company and key != company else {full}
            counts = {"submitted": 0, "draft": 0, "awarded": 0}
            for index, (status, path, _, submission_id, tier) in enumerate(rows):
                if any(path == prefix or path.startswith(prefix + " / ") for prefix in paths):
                    counts[status] += 1
                    counts["awarded"] += 1 if period["stage"] == "published" and tier else 0
                    matched.add(index)
                    places[submission_id] = center
            return {"id": key, "name": names[key][0], **counts,
                    "status": "submitted" if counts["submitted"] else "draft" if counts["draft"] else "none"}

        centers = []
        for name, key, members in groups:
            departments = sorted((department(child, name) for child in members), key=lambda item: ("submitted", "draft", "none").index(item["status"]))
            centers.append({"id": key or FUNCTION_CENTER, "name": name, "total": len(departments),
                            "submitted": sum(1 for item in departments if item["status"] == "submitted"), "departments": departments})
        everyone = [item for center in centers for item in center["departments"]]
        first_kinds = [kinds[0] for status, _, kinds, _, _ in rows if status == "submitted" and kinds]
        return {"period": period,
                "totals": {"departments": len(everyone), **{status: sum(1 for item in everyone if item["status"] == status) for status in ("submitted", "draft", "none")}},
                "centers": centers, "missing": [item["name"] for item in everyone if item["status"] != "submitted"],
                # 已提交、但提报人直接挂在公司或中心下，对不上任何部门的项数；草稿不算。
                "unmatched": sum(1 for index, row in enumerate(rows) if row[0] == "submitted" and index not in matched), "places": places,
                "kinds": [{"kind": kind, "label": label, "count": first_kinds.count(kind)} for kind, label in KINDS.items()]}

    # ---- 案例库 ----

    def _results(self, db, submission_ids: list[str]) -> dict[str, dict[str, Any]]:
        if not submission_ids:
            return {}
        keys = [column.removeprefix("r.") for column in RESULT_COLUMNS.split(",")]
        found = {}
        for row in db.execute(f"SELECT r.submission_id,{RESULT_COLUMNS},r.story_edited_at,u.display_name FROM airesults_results r "
                              "LEFT JOIN identity_users u ON u.id=r.story_edited_by WHERE r.submission_id = ANY(%s)", (submission_ids,)):
            result = dict(zip((*keys, "story_edited_at", "story_edited_by"), row[1:]))
            result["score"] = float(result["score"]) if result["score"] is not None else None
            found[row[0]] = result
        return found

    def _public_results(self, db, submission_ids: list[str]) -> dict[str, dict[str, Any]]:
        return {key: _public_result(value) for key, value in self._results(db, submission_ids).items()}

    def cases(self, user: dict[str, Any], period_id: str | None = None, detail: bool = False) -> dict[str, Any]:
        """案例库：结果已发布的期次对全员公开；评审人还能看到未发布期次的结果和评审信息。"""
        level = self.require(user)
        with transaction(self.url) as db:
            periods = self._periods(db)
            visible = [p for p in periods if p["stage"] == "published" or level >= 3]
            listed = [p["id"] for p in visible if period_id in (None, p["id"])]
            submissions = self._submissions(db, "s.period_id = ANY(%s) AND EXISTS (SELECT 1 FROM airesults_results r WHERE r.submission_id=s.id)",
                                            (listed,), order="s.period_id DESC, s.code")
            results = self._results(db, [s["id"] for s in submissions])
            counts = dict(db.execute("SELECT s.period_id,count(*) FROM airesults_results r JOIN airesults_submissions s ON s.id=r.submission_id GROUP BY 1"))
        items = [_case(s, results[s["id"]], reviewer=level >= 3, detail=detail) for s in submissions]
        items.sort(key=lambda item: (item["period_id"], -(item["rank"] or 10**6)) if level >= 3 else (item["period_id"],), reverse=True)
        return {"periods": [{**p, "cases": counts.get(p["id"], 0)} for p in visible if counts.get(p["id"])], "items": items,
                "kinds": KINDS, "tiers": TIERS}

    def case(self, user: dict[str, Any], submission_id: str) -> dict[str, Any]:
        level = self.require(user)
        with transaction(self.url) as db:
            submission = self._submission(db, submission_id)
            result = self._results(db, [submission_id]).get(submission_id)
            if result is None or (level < 3 and self._period(db, submission["period_id"])["stage"] != "published"):
                raise KeyError("没有这项成果")
        return _case(submission, result, reviewer=level >= 3, detail=True)

    def set_recommended(self, user: dict[str, Any], submission_id: str, value: bool) -> dict[str, Any]:
        """推荐：方法值得借鉴的成果，获奖与否都可以推荐。"""
        self.require(user, 3)
        with transaction(self.url, write=True) as db:
            updated = db.execute("UPDATE airesults_results SET recommended=%s,recommended_by=%s,recommended_at=%s,updated_at=%s WHERE submission_id=%s",
                                 (value, user["id"] if value else None, _text(_now()) if value else None, _text(_now()), submission_id)).rowcount
            if not updated:
                raise KeyError("没有这项成果")
            self._audit(db, "airesults.case.recommended" if value else "airesults.case.unrecommended", user, "submission", submission_id)
        return self.case(user, submission_id)

    # ---- 概览 ----

    def overview(self, user: dict[str, Any]) -> dict[str, Any]:
        level = self.require(user)
        with transaction(self.url) as db:
            periods = self._periods(db)
            current = self._current(periods)
            submitted = db.execute("SELECT s.id,s.period_id,s.code,s.name,s.owner_name,s.owner_department,s.owner_department_path,s.kinds,s.submitted_at,"
                                   "s.owner_user_id,r.tier,r.main_kind,r.recommended,CASE WHEN EXISTS (SELECT 1 FROM airesults_partners p WHERE p.submission_id=s.id) "
                                   "THEN split_part(s.owner_name,'、',1) ELSE s.owner_name END FROM airesults_submissions s LEFT JOIN airesults_results r ON r.submission_id=s.id "
                                   "WHERE s.status='submitted' ORDER BY s.submitted_at DESC").fetchall()
            listed = db.execute("SELECT id,name,parent_id FROM organization_departments WHERE wecom_id IS NOT NULL").fetchall()
            drafts = db.execute("SELECT count(*) FROM airesults_submissions WHERE owner_user_id=%s AND status='draft' AND period_id=%s",
                                (user["id"], current["id"] if current else "")).fetchone()[0]
            keys = ("id", "period_id", "code", "name", "owner_name", "owner_department", "owner_department_path", "kinds", "submitted_at", "owner_user_id", "tier", "main_kind", "recommended", "lead_name")
            rows = [dict(zip(keys, row)) for row in submitted]
            current_rows = [row for row in rows if current and row["period_id"] == current["id"]]
            card = airesults_card.card(db, self, user, level, periods, current, rows)
        published = {p["id"] for p in periods if p["stage"] == "published"}
        library = [row for row in rows if row["period_id"] in published and row["main_kind"]]
        latest_published = max(published, default=None)

        def daily(period: dict[str, Any] | None) -> list[int]:
            """从开放日起每天累计的已提交数，到截止日或今天为止。"""
            if period is None:
                return []
            start = datetime.fromisoformat(period["opens_at"]).astimezone(LOCAL).date()
            end = min(datetime.fromisoformat(period["closes_at"]).astimezone(LOCAL).date(), _now().astimezone(LOCAL).date())
            days = [datetime.fromisoformat(row["submitted_at"]).astimezone(LOCAL).date() for row in rows if row["period_id"] == period["id"]]
            return [sum(1 for day in days if day <= start + timedelta(days=offset)) for offset in range(max((end - start).days + 1, 0))]

        previous = next((p for p in periods if current and p["id"] < current["id"]), None)

        def board(of: list[dict[str, Any]]) -> list[dict[str, Any]]:
            """谁提报了几项。没公布的期次只数提报，不带获奖。"""
            entries: dict[tuple[str, str], dict[str, Any]] = {}
            for row in of:
                entry = entries.setdefault((row["lead_name"], row["owner_department"]), {
                    "owner_name": row["lead_name"], "department": row["owner_department"], "department_path": row["owner_department_path"], "submitted": 0, "awarded": 0})
                entry["submitted"] += 1
                entry["awarded"] += 1 if row["period_id"] in published and row["tier"] else 0
            return sorted(entries.values(), key=lambda entry: (-entry["submitted"], -entry["awarded"], entry["owner_name"]))

        # 每一期的数：新一期开放以后，还在评审的上一期照样算在里面。
        history = []
        for period in reversed([p for p in periods if p["stage"] != "upcoming"]):
            own = [row for row in rows if row["period_id"] == period["id"]]
            history.append({"id": period["id"], "published": period["id"] in published, "submitted": len(own), "awarded": sum(1 for r in own if r["tier"]) if period["id"] in published else None,
                            "submitters": len({(r["lead_name"], r["owner_department"]) for r in own}), "daily": daily(period), "leaderboard": board(own)})
        running = {period["id"] for period in periods if period["stage"] in ("collecting", "closed", "reviewing")} or ({current["id"]} if current else set())
        latest = [row for row in rows if row["period_id"] in running][:10]
        # 排行榜「参与部门 x/y」的 y：通讯录里每个中心下有几个部门
        center_sizes = {name: len(keys) for name, _, keys in _center_groups(listed)[2]}
        return {
            "period": current, "level": level, "center_sizes": center_sizes, "card": card,
            "current": {"submitted": len(current_rows), "submitters": len({(r["lead_name"], r["owner_department"]) for r in current_rows}),
                        "departments": len({r["owner_department"] for r in current_rows if r["owner_department"]}), "daily": daily(current)},
            "previous": {"period": previous, "daily": daily(previous)} if previous else None,
            "mine": {"submitted": sum(1 for r in current_rows if r["owner_user_id"] == user["id"]), "drafts": drafts},
            # 提报内容评审后才公开：这里只有名称、提报人和类型。
            "latest": [{"id": r["id"], "name": r["name"], "owner_name": r["owner_name"], "department": r["owner_department"], "kinds": r["kinds"],
                        "submitted_at": r["submitted_at"], "period_id": r["period_id"], "mine": r["owner_user_id"] == user["id"]} for r in latest],
            "library": {"total": len(library), "awarded": sum(1 for r in library if r["tier"]),
                        "recommended": sum(1 for r in library if r["recommended"]), "latest_period": latest_published,
                        "latest_added": sum(1 for r in library if r["period_id"] == latest_published)},
            "leaderboard": board([row for row in rows if any(row["period_id"] == period["id"] for period in history)]), "history": history,
        }

    def state(self, user: dict[str, Any]) -> dict[str, Any]:
        """进入工作台和扫码落地时要的最少信息。"""
        level = self.require(user)
        with transaction(self.url) as db:
            periods = self._periods(db)
        return {"level": level, "period": self._current(periods), "kinds": KINDS, "effects": EFFECTS, "reuse_scopes": REUSE_SCOPES,
                "limits": {"file_bytes": FILE_LIMIT, "files_per_role": FILES_PER_ROLE, "extensions": EXTENSIONS, "deck_extensions": DECK_EXTENSIONS},
                # 提报链接和二维码用服务器配置的公网地址；没配置企业微信时为空，界面退回当前打开的地址。
                "submit_link": self._link()}

    # ---- 导入 ----

    def import_period(self, package: dict[str, Any], pictures: Path, *, apply: bool) -> dict[str, Any]:
        """把线下评审完的一期（期次、提报、截图、评审结果）整期导入。期次已存在时拒绝，避免重复导入。"""
        period = package["period"]
        cases = package["cases"]
        missing = [picture["src"] for case in cases for picture in case.get("pictures", []) if not (pictures / picture["src"]).is_file()]
        if missing:
            raise ValueError("缺少截图文件：" + "、".join(missing[:5]))
        for case in cases:
            for picture in case.get("pictures", []):
                inspect_upload(PurePosixPath(picture["src"]).name, (pictures / picture["src"]).read_bytes(), "proof")
        summary = {"period": period["id"], "cases": len(cases), "pictures": sum(len(case.get("pictures", [])) for case in cases),
                   "awarded": sum(1 for case in cases if case.get("tier")), "shared": sum(1 for case in cases if case.get("share_order")), "applied": apply}
        written: list[Path] = []
        try:
            with transaction(self.url, write=True) as db:
                if db.execute("SELECT 1 FROM airesults_periods WHERE id=%s", (period["id"],)).fetchone():
                    raise Closed(f"期次 {period['id']} 已经存在，不能重复导入")
                # 按姓名对上通讯录成员和账号；重名或对不上的留空，只记姓名。
                members: dict[str, list[str]] = {}
                for userid, name in db.execute("SELECT userid,name FROM wecom_members"):
                    members.setdefault(name, []).append(userid)
                accounts = dict(db.execute("SELECT wecom_userid,id FROM identity_users WHERE wecom_userid IS NOT NULL"))
                named: dict[str, list[str]] = {}
                for account_id, name in db.execute("SELECT id,display_name FROM identity_users"):
                    named.setdefault(name, []).append(account_id)
                # 部门也按名称对上组织架构，补出「公司 / 中心 / 部门」路径；重名或对不上的留空。
                listed = {row[0]: (row[1], row[2]) for row in db.execute("SELECT id,name,parent_id FROM organization_departments")}
                by_name: dict[str, list[str]] = {}
                for key, (name, _parent) in listed.items():
                    by_name.setdefault(name, []).append(key)

                def department_path(name: str) -> str:
                    keys = by_name.get(name, [])
                    if len(keys) != 1:
                        return ""
                    names: list[str] = []
                    key, seen = keys[0], set()
                    while key and key in listed and key not in seen:
                        seen.add(key)
                        names.insert(0, listed[key][0])
                        key = listed[key][1]
                    return " / ".join(names)

                now = _text(_now())
                # 导入的是已经办完的期次，三条通知都关掉，不补发。
                db.execute("INSERT INTO airesults_periods (id,opens_at,closes_at,review_started_at,published_at,share_at,share_place,last_seq,created_at,updated_at,"
                           "notify_open,notify_remind,notify_publish) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,false,false,false)",
                           (period["id"], _instant(period["opens_at"]), _instant(period["closes_at"]), _instant(period["review_started_at"]),
                            _instant(period["published_at"]), _instant(period["share_at"]) if period.get("share_at") else None,
                            period.get("share_place", ""), max(case["seq"] for case in cases), now, now))
                matched = 0
                for case in cases:
                    submission_id = str(uuid4())
                    userids = members.get(case["owner_name"], [])
                    wecom_userid = userids[0] if len(userids) == 1 else None
                    same_name = named.get(case["owner_name"], [])
                    account_id = accounts.get(wecom_userid) or (same_name[0] if len(same_name) == 1 else None)
                    matched += wecom_userid is not None or account_id is not None
                    submitted_at = _instant(case.get("submitted_at") or period["closes_at"])
                    db.execute("INSERT INTO airesults_submissions (id,period_id,code,owner_user_id,owner_wecom_userid,owner_name,owner_department,owner_department_path,"
                               "name,kinds,problem,usage,effect,reuse_scope,status,submitted_at,created_at,updated_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'submitted',%s,%s,%s)",
                               (submission_id, period["id"], f"{period['id']}-{case['seq']:03d}", account_id, wecom_userid, case["owner_name"],
                                case["department"], case.get("department_path") or department_path(case["department"]), case["name"], [case["main_kind"], *case.get("sub_kinds", [])],
                                case.get("problem", ""), case.get("usage", ""), case.get("effect", ""), case.get("reuse_scope", ""), submitted_at, submitted_at, now))
                    db.execute("INSERT INTO airesults_results (submission_id,main_kind,sub_kinds,legacy_forms,rank,score,tier,standing,recommended,share_order,before_text,"
                               "after_text,effect_text,method_text,playbook,rubric,review_comment,review_ask,review_compare,updated_at) "
                               "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                               (submission_id, case["main_kind"], case.get("sub_kinds", []), case.get("legacy_forms", ""), case.get("rank"), case.get("score"),
                                case.get("tier"), case.get("standing", ""), bool(case.get("recommended")), case.get("share_order"), case.get("before_text", ""),
                                case.get("after_text", ""), case.get("effect_text", ""), case.get("method_text", ""),
                                Jsonb(case["playbook"]) if case.get("playbook") else None, Jsonb(case.get("rubric", [])),
                                case.get("review_comment", ""), case.get("review_ask", ""), case.get("review_compare", ""), now))
                    for picture in case.get("pictures", []):
                        raw = (pictures / picture["src"]).read_bytes()
                        suffix = PurePosixPath(picture["src"]).suffix.lower()
                        label = PurePosixPath(str(picture.get("label") or picture["src"]).replace("\\", "/").replace("/", "-")).stem
                        name, content_type = inspect_upload(f"{label[:90].strip(' .') or 'picture'}{suffix}".replace(":", "-"), raw, "proof")
                        attachment_id = str(uuid4())
                        if apply:
                            folder = self.root / submission_id
                            folder.mkdir(parents=True, exist_ok=True)
                            (folder / attachment_id).write_bytes(raw)
                            written.append(folder)
                        db.execute("INSERT INTO airesults_attachments (id,submission_id,role,filename,content_type,size,sha256,created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                                   (attachment_id, submission_id, picture.get("role", "proof"), name, content_type, len(raw), hashlib.sha256(raw).hexdigest(), now))
                summary["matched_members"] = matched
                if not apply:
                    raise _DryRun()
                AuthorizationStore(self.url).audit("airesults.period.imported", actor_user_id=None, target_type="period", target_id=period["id"], connection=db)
        except _DryRun:
            pass
        except BaseException:
            for folder in set(written):
                shutil.rmtree(folder, ignore_errors=True)
            raise
        return summary

    def import_submissions(self, package: dict[str, Any], files: Path, *, apply: bool) -> dict[str, Any]:
        """把还在征集中的一期在别处（如企业微信智能表格）收到的提报导进来，按已提交记，编号接着本期往后排。
        同一期里同一人同名的成果已存在就跳过，可重复执行。缺的必填项照样导入，列在结果里，由本人在截止前补。"""
        period_id, items = package["period"], package["items"]
        for item in items:
            for attachment in item.get("attachments", []):
                path = files / attachment["src"]
                if not path.is_file():
                    raise ValueError(f"缺少附件文件：{attachment['src']}")
                inspect_upload(PurePosixPath(attachment.get("name") or attachment["src"]).name, path.read_bytes(), attachment.get("role", "proof"))
            self._fields({key: item[key] for key in ("name", "problem", "usage", "kinds", "effect", "reuse_scope") if key in item})
        summary: dict[str, Any] = {"period": period_id, "items": len(items), "applied": apply,
                                   "imported": [], "skipped": [], "unmatched": [], "incomplete": []}
        written: list[Path] = []
        try:
            with transaction(self.url, write=True) as db:
                try:
                    period = self._period(db, period_id, lock=True)
                except KeyError:
                    raise Closed(f"没有期次 {period_id}，请先在提报管理里新建") from None
                if period["stage"] != "collecting":
                    raise Closed(f"期次 {period_id} 不在征集中，不能导入提报")
                members: dict[str, list[str]] = {}
                for userid, name in db.execute("SELECT userid,name FROM wecom_members"):
                    members.setdefault(name, []).append(userid)
                accounts = dict(db.execute("SELECT wecom_userid,id FROM identity_users WHERE wecom_userid IS NOT NULL"))
                named: dict[str, list[str]] = {}
                for account, display_name in db.execute("SELECT id,display_name FROM identity_users"):
                    named.setdefault(display_name, []).append(account)
                # 部门取通讯录里的主部门，补出「公司 / 中心 / 部门」路径。
                member_departments = dict(db.execute("SELECT m.userid,d.id FROM wecom_members m JOIN organization_departments d ON d.wecom_id=m.main_department_id"))
                listed = {row[0]: (row[1], row[2]) for row in db.execute("SELECT id,name,parent_id FROM organization_departments")}

                def path_of(key: str | None) -> list[str]:
                    names: list[str] = []
                    seen: set[str] = set()
                    while key and key in listed and key not in seen:
                        seen.add(key)
                        names.insert(0, listed[key][0])
                        key = listed[key][1]
                    return names

                existing = {(row[0], row[1]) for row in db.execute("SELECT owner_name,name FROM airesults_submissions WHERE period_id=%s", (period_id,))}
                now = _text(_now())
                for item in items:
                    owner, title = item["owner_name"].strip(), item["name"].strip()
                    if (owner, title) in existing:
                        summary["skipped"].append(f"{owner}：{title}")
                        continue
                    existing.add((owner, title))
                    userids = members.get(owner, [])
                    wecom_userid = userids[0] if len(userids) == 1 else None
                    same_name = named.get(owner, [])
                    account_id = (accounts.get(wecom_userid) if wecom_userid else None) or (same_name[0] if len(same_name) == 1 else None)
                    if wecom_userid is None and account_id is None:
                        summary["unmatched"].append(owner)
                    names = path_of(member_departments.get(wecom_userid) if wecom_userid else None)
                    department = item.get("department") or (names[-1] if names else "")
                    sequence = db.execute("UPDATE airesults_periods SET last_seq=last_seq+1 WHERE id=%s RETURNING last_seq", (period_id,)).fetchone()[0]
                    code = f"{period_id}-{sequence:03d}"
                    submitted_at = _instant(item["submitted_at"]) if item.get("submitted_at") else now
                    fields = self._fields({key: item[key] for key in ("problem", "usage", "kinds", "effect", "reuse_scope") if key in item})
                    submission_id = str(uuid4())
                    db.execute("INSERT INTO airesults_submissions (id,period_id,code,owner_user_id,owner_wecom_userid,owner_name,owner_department,owner_department_path,"
                               "name,kinds,problem,usage,effect,reuse_scope,status,submitted_at,created_at,updated_at) "
                               "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'submitted',%s,%s,%s)",
                               (submission_id, period_id, code, account_id, wecom_userid, owner, department, " / ".join(names), title,
                                fields.get("kinds", []), fields.get("problem", ""), fields.get("usage", ""), fields.get("effect", ""),
                                fields.get("reuse_scope", ""), submitted_at, submitted_at, now))
                    for attachment in item.get("attachments", []):
                        raw = (files / attachment["src"]).read_bytes()
                        role = attachment.get("role", "proof")
                        name, content_type = inspect_upload(PurePosixPath(attachment.get("name") or attachment["src"]).name, raw, role)
                        attachment_id = str(uuid4())
                        if apply:
                            folder = self.root / submission_id
                            folder.mkdir(parents=True, exist_ok=True)
                            (folder / attachment_id).write_bytes(raw)
                            written.append(folder)
                        db.execute("INSERT INTO airesults_attachments (id,submission_id,role,filename,content_type,size,sha256,created_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
                                   (attachment_id, submission_id, role, name, content_type, len(raw), hashlib.sha256(raw).hexdigest(), now))
                    missing = self._submission(db, submission_id)["missing"]
                    if missing:
                        summary["incomplete"].append(f"{code} {owner}：缺" + "、".join(missing))
                    summary["imported"].append(f"{code} {owner}：{title}")
                if not apply:
                    raise _DryRun()
                AuthorizationStore(self.url).audit("airesults.submissions.imported", actor_user_id=None, target_type="period", target_id=period_id, connection=db)
        except _DryRun:
            pass
        except BaseException:
            for folder in set(written):
                shutil.rmtree(folder, ignore_errors=True)
            raise
        return summary

    def _audit(self, db, action: str, user: dict[str, Any], target_type: str, target_id: str) -> None:
        AuthorizationStore(self.url).audit(action, actor_user_id=user["id"], target_type=target_type, target_id=target_id, connection=db)


class _DryRun(Exception):
    pass


def _local(value: str | None) -> str:
    return datetime.fromisoformat(value).astimezone(LOCAL).strftime("%Y-%m-%d %H:%M") if value else ""


def _folder_name(value: str) -> str:
    cleaned = "".join("_" if char in '<>:"/\\|?*' or ord(char) < 32 else char for char in value).strip(" .")
    return cleaned[:80] or "提报"


def _public_result(result: dict[str, Any]) -> dict[str, Any]:
    """对全员公开的评审结果：档位、推荐和是否上台，不含分数、评语和候补等内部状态。"""
    return {"main_kind": result["main_kind"], "sub_kinds": result["sub_kinds"], "tier": result["tier"],
            "recommended": result["recommended"], "share_order": result["share_order"]}


def _case(submission: dict[str, Any], result: dict[str, Any], *, reviewer: bool, detail: bool = False) -> dict[str, Any]:
    attachments = submission["attachments"]
    case = {
        "id": submission["id"], "code": submission["code"], "period_id": submission["period_id"], "name": submission["name"],
        "owner_name": submission["owner_name"], "owner_avatar_id": submission.get("owner_avatar_id"),
        "department": submission["owner_department"], "department_path": submission["owner_department_path"],
        "reuse_scope": submission["reuse_scope"], **_public_result(result),
        "before_text": result["before_text"], "after_text": result["after_text"], "effect_text": result["effect_text"],
        "pictures": [{"id": a["id"], "label": PurePosixPath(a["filename"]).stem} for a in attachments if a["image"] and a["role"] != "deck"],
        "decks": [{"id": a["id"], "filename": a["filename"], "size": a["size"]} for a in attachments if a["role"] == "deck"],
        "rank": None,
    }
    if detail:
        case.update(problem=submission["problem"], usage=submission["usage"], effect=submission["effect"],
                    method_text=result["method_text"], playbook=result["playbook"])
    if reviewer:
        case.update(rank=result["rank"], score=result["score"], standing=result["standing"], legacy_forms=result["legacy_forms"])
        if detail:
            case.update(rubric=result["rubric"], review_comment=result["review_comment"], review_ask=result["review_ask"],
                        review_compare=result["review_compare"],
                        story_edited_at=result["story_edited_at"], story_edited_by=result["story_edited_by"] or "",
                        files=[a for a in attachments if not a["image"] and a["role"] != "deck"])
    return case


class SubmissionBody(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    kinds: list[str] | None = Field(default=None, max_length=5)
    problem: str | None = Field(default=None, max_length=5000)
    usage: str | None = Field(default=None, max_length=5000)
    effect: str | None = Field(default=None, max_length=100)
    reuse_scope: str | None = Field(default=None, max_length=20)
    scope_note: str | None = Field(default=None, max_length=200)
    partners: list[str] | None = Field(default=None, max_length=10)


class NotifyBody(BaseModel):
    open: bool | None = None
    remind: bool | None = None
    publish: bool | None = None


class NoticeScope(BaseModel):
    everyone: bool = True
    department_ids: list[str] = Field(default_factory=list, max_length=500)
    userids: list[str] = Field(default_factory=list, max_length=5000)


class NoticeText(BaseModel):
    title: str = Field(default="", max_length=128)
    text: str = Field(default="", max_length=512)


class NoticeSetting(NoticeText):
    scope: NoticeScope | None = None


class PeriodBody(BaseModel):
    opens_at: str | None = Field(default=None, max_length=40)
    closes_at: str | None = Field(default=None, max_length=40)
    soon_days: int | None = Field(default=None, ge=1, le=7)
    closed_tip: str | None = Field(default=None, max_length=300)
    notify: NotifyBody | None = None
    notices: dict[Literal["open", "nudge", "remind", "publish"], NoticeSetting] | None = None
    nudges: list[str] | None = Field(default=None, max_length=60)


class NoticeTestBody(NoticeText):
    kind: Literal["open", "nudge", "remind", "publish", "final"]
    department_ids: list[str] = Field(default_factory=list, max_length=500)
    userids: list[str] = Field(default_factory=list, max_length=5000)


class ShareBody(BaseModel):
    at: str | None = Field(default=None, max_length=40)
    place: str = Field(default="", max_length=100)
    order: list[UUID] = Field(default_factory=list, max_length=30)


class RecommendBody(BaseModel):
    value: bool


class RemindItem(BaseModel):
    owner_user_id: str = Field(max_length=64)
    message: str = Field(default="", max_length=600)


class RemindBody(BaseModel):
    items: list[RemindItem] = Field(min_length=1, max_length=300)


class NudgeBody(NoticeText):
    everyone: bool = False
    department_ids: list[str] = Field(default_factory=list, max_length=500)
    userids: list[str] = Field(default_factory=list, max_length=5000)


def create_airesults_router(store: AiResultsStore, settings, desk: airesults_review.ReviewDesk) -> APIRouter:
    router = APIRouter(prefix="/api/workbenches/airesults", tags=["airesults"])

    def actor(request: Request) -> dict[str, Any]:
        if settings.workbench_modes[SCOPE] != "active":
            raise HTTPException(404, "AI成果共享未启用")
        user = getattr(request.state, "current_user", None)
        if not user:
            raise HTTPException(401, "请登录")
        return user

    def run(fn, *args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except PermissionError as error:
            raise HTTPException(403, str(error)) from error
        except KeyError as error:
            raise HTTPException(404, error.args[0] if error.args else "没有找到") from error
        except Closed as error:
            raise HTTPException(409, str(error)) from error
        except ValueError as error:  # 含 FileValidationError
            raise HTTPException(422, str(error)) from error

    def filled(body: BaseModel) -> dict[str, Any]:
        return body.model_dump(exclude_unset=True, exclude_none=True)

    @router.get("/state")
    def state(request: Request):
        return run(store.state, actor(request))

    @router.get("/overview")
    def overview(request: Request):
        return run(store.overview, actor(request))

    @router.get("/periods")
    def periods(request: Request):
        return run(store.periods, actor(request))

    @router.post("/periods", status_code=201)
    def create_period(request: Request, background: BackgroundTasks):
        background.add_task(store.send_due_notifications)
        return run(store.create_next_period, actor(request))

    @router.patch("/periods/{period_id}")
    def update_period(request: Request, period_id: str, body: PeriodBody):
        return run(store.update_period, actor(request), period_id, filled(body))

    @router.post("/periods/{period_id}/review")
    def start_review(request: Request, period_id: str):
        return run(store.start_review, actor(request), period_id)

    @router.post("/periods/{period_id}/publish")
    def publish(request: Request, period_id: str, background: BackgroundTasks):
        # 发布后马上通知提报人；没发成的由后台定时再试。
        background.add_task(store.send_due_notifications)
        return run(store.publish, actor(request), period_id)

    @router.put("/periods/{period_id}/share")
    def share(request: Request, period_id: str, body: ShareBody):
        return run(store.set_share, actor(request), period_id, body.at, body.place, [str(item) for item in body.order])

    @router.get("/periods/{period_id}/submissions")
    def period_submissions(request: Request, period_id: str):
        return run(store.period_submissions, actor(request), period_id)

    @router.get("/periods/{period_id}/followups")
    def followups(request: Request, period_id: str):
        return run(store.followups, actor(request), period_id)

    @router.post("/periods/{period_id}/followups/remind")
    def remind_followups(request: Request, period_id: str, body: RemindBody):
        return run(store.remind_followups, actor(request), period_id, [item.model_dump() for item in body.items])

    @router.get("/periods/{period_id}/recipients")
    def recipients(request: Request, period_id: str):
        return run(store.recipients, actor(request), period_id)

    @router.post("/periods/{period_id}/nudge")
    def send_nudge(request: Request, period_id: str, body: NudgeBody):
        return run(store.send_nudge, actor(request), period_id, everyone=body.everyone, department_ids=body.department_ids,
                   userids=body.userids, title=body.title, text=body.text)

    @router.post("/periods/{period_id}/notices/test")
    def test_notice(request: Request, period_id: str, body: NoticeTestBody):
        return run(store.test_notice, actor(request), period_id, body.kind, body.title, body.text, body.department_ids, body.userids)

    @router.get("/periods/{period_id}/coverage")
    def coverage(request: Request, period_id: str):
        return run(store.coverage, actor(request), period_id)

    @router.get("/periods/{period_id}/export.xlsx")
    def export_workbook(request: Request, period_id: str):
        content = run(store.export_workbook, actor(request), period_id)
        return Response(content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="ai-results-{period_id}.xlsx"', "Cache-Control": "no-store"})

    @router.get("/periods/{period_id}/attachments.zip")
    def export_archive(request: Request, period_id: str):
        path = run(store.export_archive, actor(request), period_id)
        return FileResponse(path, filename=f"ai-results-{period_id}.zip", media_type="application/zip", headers={"Cache-Control": "no-store"},
                            background=BackgroundTask(path.unlink, missing_ok=True))

    @router.get("/submissions/mine")
    def mine(request: Request):
        return run(store.mine, actor(request))

    @router.post("/submissions", status_code=201)
    def create_submission(request: Request, body: SubmissionBody):
        return run(store.create_submission, actor(request), filled(body))

    @router.get("/colleagues")
    def colleagues(request: Request, q: str = Query(default="", max_length=40)):
        return run(store.colleagues, actor(request), q)

    @router.get("/submissions/{submission_id}")
    def submission(request: Request, submission_id: UUID):
        return run(store.submission, actor(request), str(submission_id))

    @router.patch("/submissions/{submission_id}")
    def update_submission(request: Request, submission_id: UUID, body: SubmissionBody, background: BackgroundTasks):
        if body.partners:
            background.add_task(store.send_due_notifications)
        return run(store.update_submission, actor(request), str(submission_id), filled(body))

    @router.post("/submissions/{submission_id}/submit")
    def submit(request: Request, submission_id: UUID, background: BackgroundTasks):
        background.add_task(store.send_due_notifications)  # 告诉一起做的人
        return run(store.submit, actor(request), str(submission_id))

    @router.post("/submissions/{submission_id}/withdraw")
    def withdraw(request: Request, submission_id: UUID):
        return run(store.withdraw, actor(request), str(submission_id))

    @router.delete("/submissions/{submission_id}", status_code=204)
    def delete_submission(request: Request, submission_id: UUID):
        run(store.delete_submission, actor(request), str(submission_id))

    @router.put("/submissions/{submission_id}/attachments/{role}", status_code=201)
    async def add_attachment(request: Request, submission_id: UUID, role: Literal["file", "proof", "deck"], filename: str, background: BackgroundTasks):
        import asyncio

        user = actor(request)
        added = await asyncio.to_thread(run, store.add_attachment, user, str(submission_id), role, filename, await receive_file(request))
        if role == "deck":
            background.add_task(store.warm_deck_previews)  # 传完马上在后台转好，第一次打开不用等
        return added

    @router.delete("/submissions/{submission_id}/attachments/{attachment_id}")
    def remove_attachment(request: Request, submission_id: UUID, attachment_id: UUID):
        return run(store.remove_attachment, actor(request), str(submission_id), str(attachment_id))

    @router.get("/attachments/{attachment_id}")
    def attachment(request: Request, attachment_id: UUID, download: bool = False):
        return send_file(*run(store.open_attachment, actor(request), str(attachment_id)), download)

    @router.get("/attachments/{attachment_id}/preview")
    def preview_attachment(request: Request, attachment_id: UUID, reader: Literal["native", "pages"] | None = None):
        """和资料空间同一套只读预览：PPT 和 reader=pages 的 PDF 转成逐页图片，谁能看跟下载附件一样。"""
        from api.file_preview import render_preview

        found, path = run(store.open_attachment, actor(request), str(attachment_id))
        if reader is None and request.headers.get("sec-fetch-dest") in ("iframe", "document") and "Chromium" in request.headers.get("sec-ch-ua", ""):
            reader = "auto"
        pdf = found["filename"].lower().endswith(".pdf") and reader == "pages"
        cached = store.preview_store(found["id"], pdf=pdf) if found["role"] == "deck" else None
        return run(render_preview, {"path": found["filename"], "version": 1}, path, embedded=True, reader=reader, store=cached)

    @router.get("/cases")
    def cases(request: Request, period: str | None = None, detail: bool = False):
        return run(store.cases, actor(request), period, detail)

    @router.get("/cases/{submission_id}")
    def case(request: Request, submission_id: UUID):
        return run(store.case, actor(request), str(submission_id))

    @router.put("/cases/{submission_id}/recommended")
    def recommend(request: Request, submission_id: UUID, body: RecommendBody):
        return run(store.set_recommended, actor(request), str(submission_id), body.value)

    airesults_review.add_review_routes(router, desk, actor, run)
    airesults_check.add_check_routes(router, desk, actor, run)
    airesults_final.add_final_routes(router, store, actor, run)
    airesults_news.add_news_routes(router, store, actor, run)

    return router
