from datetime import datetime, time, timedelta
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from api.meetings_notifications import notify_transition
from api.meetings_reads import invalid, members, require

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Mode = Literal["direct", "confirm"]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Version(Payload):
    version: int = Field(gt=0, strict=True)


class Selected(Version):
    id: str = Field(min_length=1, max_length=64)


class Dispatch(Payload):
    items: list[Selected] = Field(min_length=1, max_length=200)


class Fields(Payload):
    due: datetime | None = None

    @field_validator("due")
    @classmethod
    def hour_only(cls, value):
        if value and (value.minute or value.second or value.microsecond or value.tzinfo is not None):
            raise ValueError("请选择本地日期和整点")
        return value


class Draft(Fields):
    title: Title
    owner_id: str | None = None
    reviewer_id: str | None = None
    mode: Mode = "confirm"


class NewDraft(Draft):
    mode: Mode = "direct"
    cue_seq: int | None = Field(default=None, ge=1)


class BatchDrafts(Payload):
    items: list[NewDraft] = Field(min_length=1, max_length=200)

    @field_validator("items", mode="wrap")
    @classmethod
    def report_line(cls, value, validate):
        from pydantic import ValidationError
        try:
            return validate(value)
        except ValidationError as exc:
            first=exc.errors()[0]
            if first["loc"] and isinstance(first["loc"][0],int):
                raise ValueError(f"第 {first['loc'][0]+1} 行：{first['msg']}") from exc
            raise


class EditDraft(Draft, Version):
    pass


class Transition(Version, Fields):
    action: Literal["dispatch","accept","adjust","reschedule","approve","retain","blocked","progress","complete",
                    "reassign","pass","return","correct_progress","correct_blocked","reopen"]
    reason: str = Field(default="",max_length=1500)
    owner_id: str | None = None
    helper_id: str | None = None


def check_version(row, version):
    if row["version"] != version:
        raise HTTPException(409, "已被他人修改，请重新加载后再编辑")


def validate_people(cur, owner, reviewer, helper=None):
    require(not owner or owner != reviewer, "负责人不能验收自己的事项")
    levels = {m["id"]: m["access_level"] for m in members(cur)}
    if (owner and owner not in levels) or any(person and levels.get(person,0)<2 for person in (reviewer,helper)):
        invalid("所选成员已不可用，请重新选择")


def event(cur, task_id, kind, actor, payload):
    return cur.execute("INSERT INTO meeting_task_event(task_id,kind,actor_id,payload) VALUES (%s,%s,%s,%s) RETURNING id",
                       (task_id,kind,actor,Jsonb(payload))).fetchone()["id"]


def create_draft(cur, record, actor, data):
    meeting_id = record["id"]
    if "due" not in data.model_fields_set:
        data.due = datetime.combine(record["date"] + timedelta(days=7), time(18))
    validate_people(cur,data.owner_id,data.reviewer_id)
    if data.cue_seq is not None and not cur.execute("SELECT 1 FROM meeting_cue WHERE meeting_id=%s AND seq=%s",
                       (meeting_id,data.cue_seq)).fetchone():
        invalid("请选择本场会议中的发言")
    task_id = str(uuid4())
    cur.execute("""INSERT INTO meeting_task(id,meeting_id,title,owner_id,due,mode,reviewer_id,status,cue_meeting_id,cue_seq)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,'draft',%s,%s)""",
                (task_id,meeting_id,data.title,data.owner_id,data.due,data.mode,data.reviewer_id,meeting_id if data.cue_seq is not None else None,data.cue_seq))
    event(cur,task_id,"create",actor,data.model_dump(mode="json"))
    return {"id":task_id,"version":1}


def update(cur, row, actor, version, kind, values, payload):
    from psycopg import sql
    check_version(row,version)
    assignments = sql.SQL(",").join(sql.SQL("{}=%s").format(sql.Identifier(key)) for key in values)
    result = cur.execute(sql.SQL("UPDATE meeting_task SET {}, version=version+1 WHERE id=%s AND version=%s RETURNING version")
                         .format(assignments), (*values.values(),row["id"],version)).fetchone()
    if not result:
        raise HTTPException(409,"已被他人修改，请重新加载")
    event_id = event(cur,row["id"],kind,actor,payload)
    notify_transition(cur,row["id"],event_id,kind,values.get("status"))
    return result


# Each entry defines the permitted source states, the acting relationship and the destination.
RULES = {
    "dispatch": (("draft",),"organizer","active"),
    "accept": (("pending",),"owner","active"),
    "adjust": (("pending","active","blocked"),"owner","adjustment"),
    "reschedule": (("pending","active","blocked"),"owner",None),
    "approve": (("adjustment",),"adjustment_reviewer","active"),
    "retain": (("adjustment",),"adjustment_reviewer","pending"),
    "blocked": (("active",),"owner","blocked"),
    "progress": (("active","blocked"),"owner","active"),
    "complete": (("active","blocked"),"owner","done"),
    "reassign": (("pending","active","blocked"),"organizer","active"),
    "pass": (("acceptance",),"reviewer","done"),
    "return": (("acceptance",),"reviewer","active"),
    "correct_progress": (("done",),"owner","active"),
    "correct_blocked": (("done",),"owner","blocked"),
    "reopen": (("done",),"manager","active"),
}


def actor_roles(row, actor, level):
    return {"organizer": level >= 3, "manager": level >= 4, "owner": actor == row["owner_id"],
            "adjustment_reviewer": level >= 3 and actor != row["owner_id"],
            "reviewer": actor == row["reviewer_id"] and actor != row["owner_id"]}


def available_actions(row, actor, level):
    roles = actor_roles(row,actor,level)
    return [action for action,(states,role,_) in RULES.items()
            if row["status"] in states and roles[role]
            and not (action.startswith("correct_") and row["reviewer_id"] or action == "reopen" and not row["reviewer_id"])]


def transition(cur, row, actor, level, data):
    action = data.action
    states,role,destination = RULES[action]
    require(actor_roles(row,actor,level)[role])
    check_version(row,data.version)
    if row["status"] not in states:
        invalid("当前状态不支持此操作")
    reason = data.reason.strip()
    needs_reason = action in {"return","reopen","adjust","reschedule","retain","blocked","correct_progress","correct_blocked"}
    if (needs_reason or action == "complete" and row["reviewer_id"]) and not reason:
        invalid("请填写说明")
    changes = {}
    if action in {"dispatch","reassign"}:
        owner = data.owner_id if action == "reassign" else row["owner_id"]
        if not owner or not (row["due"] or action == "reassign" and data.due):
            invalid("请先明确负责人和截止时间")
        if action == "reassign" and owner == row["owner_id"]:
            invalid("请选择新的负责人")
        validate_people(cur,owner,row["reviewer_id"])
        changes["owner_id"] = owner
        if action == "dispatch":
            changes.update(initial_due=row["due"], initial_owner_id=owner)
        else:
            changes.update(helper_id=None,due=data.due or row["due"])
        destination = "pending" if row["mode"] == "confirm" else "active"
    elif action in {"reschedule","adjust"}:
        if not data.due:
            invalid("请选择建议截止时间")
        if data.due == row["due"]:
            invalid("请选择不同的截止时间")
        if row["initial_due"] and abs(data.due-row["initial_due"]) <= timedelta(hours=72):
            action = "reschedule"
            destination = row["status"]
            changes["due"] = data.due
        else:
            action = "adjust"
            destination = "adjustment"
            changes.update(proposed_due=data.due,adjustment_from=row["status"])
    elif action in {"approve","retain"}:
        destination = row["adjustment_from"] or ("active" if action == "approve" else "pending")
        changes.update(proposed_due=None,adjustment_from=None)
        if action == "approve":
            changes["due"] = row["proposed_due"]
    elif action == "complete":
        destination = "acceptance" if row["reviewer_id"] else "done"
    elif action.startswith("correct_") and row["reviewer_id"] or action == "reopen" and not row["reviewer_id"]:
        invalid("此类完成事项不支持此操作")
    if data.helper_id:
        if action not in {"blocked","correct_blocked"}:
            invalid("受阻反馈可请求协助")
        validate_people(cur,None,None,data.helper_id)
    if action in {"blocked","progress","complete","correct_progress","correct_blocked"}:
        changes["helper_id"] = data.helper_id
    changes["status"] = destination
    return update(cur,row,actor,data.version,action,changes,
                  {**data.model_dump(mode="json",exclude_none=True),"action":action,"status":destination})
