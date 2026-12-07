import io
import json
import logging
import re
import wave
from datetime import UTC, date, datetime, timedelta
from typing import Annotated
from uuid import uuid4

import psycopg
from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import Field, TypeAdapter, ValidationError

from api import meetings_briefings as briefs
from api.meetings_analytics import read_report
from api.meetings_notifications import inbox
from api.meetings_reads import PILOT, access, history, invalid, meeting, personal_tasks, read_workspace, task
from api.meetings_tasks import (BatchDrafts, Dispatch, EditDraft, NewDraft, Payload, Title, Transition, Version,
                                available_actions, check_version, create_draft, transition, update, validate_people)


class ReadNotifications(Payload):
    ids: list[Annotated[int, Field(gt=0)]] = Field(min_length=1, max_length=200)


class Publish(Version):
    expected_current_version: int = Field(ge=0, strict=True)


class Cue(Payload):
    speaker_label: Title
    words: str = Field(min_length=1,max_length=8000)
    t_start: float | None = Field(default=None, ge=0, allow_inf_nan=False)


def local_time(cur):
    # Deadlines are Shanghai wall-clock timestamps without a UTC offset.
    return cur.execute("SELECT now() AT TIME ZONE 'Asia/Shanghai' AS local_time").fetchone()["local_time"]


def create_meetings_router(url, authorization):
    router = APIRouter(prefix="/api/workbenches/meetings")

    @router.get("")
    def workspace(request: Request):
        with access(url,request) as (cur,_,level):
            return read_workspace(cur,level)

    @router.get("/mine")
    def mine(request: Request):
        with access(url,request,minimum=1) as (cur,actor,_):
            return {"tasks":personal_tasks(cur,actor)}

    @router.get("/overview")
    def overview(request: Request):
        with access(url,request) as (cur,actor,level):
            workspace = read_workspace(cur,level)
            now = local_time(cur)
            risks, mine = [], {}
            closed = issued = 0
            groups = {"pending": "accept", "acceptance": "pass", "adjustment": "approve", "draft": "dispatch"}
            for row in workspace["tasks"]:
                status, due, tid = row["status"], row["due"], row["id"]
                issued += status != "draft"
                closed += status == "done"
                if status == "done":
                    continue
                overdue = status != "draft" and due <= now
                if status == "blocked" or overdue:
                    risks.append(tid)
                reasons = []
                action = groups.get(status)
                if action and action in available_actions(row,actor,level):
                    reasons.append(action)
                if status == "blocked" and (row["helper_id"] == actor or
                        not row["helper_id"] and level >= 3 and row["owner_id"] != actor):
                    reasons.append("help")
                owner_can_act = row["owner_id"] == actor and status in ("pending","active","blocked")
                if owner_can_act and now < due <= now + timedelta(days=1):
                    reasons.append("due_soon")
                if overdue and owner_can_act:
                    reasons.append("overdue")
                if reasons:
                    mine[tid] = reasons
            pointer = briefs.project_pointer(cur)
            current = briefs.briefing(cur,pointer["current_briefing_id"],level) if pointer["current_briefing_id"] else None
            return {**workspace, **pointer, "briefing":current, **inbox(cur,actor,level), "issued": issued, "closed": closed, "risks": risks, "mine": mine,
                    "as_of": now, "recent": [m["id"] for m in workspace["meetings"][:5]]}

    def analytics(kind, minimum):
        def report(request: Request, start: Annotated[date | None, Query(alias="from")] = None,
                   to: date | None = None):
            with access(url, request, minimum=minimum) as (cur, actor, level):
                return read_report(cur, actor, level, kind, start, to)
        return report

    router.add_api_route("/analytics/tasks", analytics("tasks", 2), methods=["GET"])
    router.add_api_route("/analytics/tasks/people", analytics("people", 3), methods=["GET"])
    router.add_api_route("/analytics/meetings", analytics("meetings", 2), methods=["GET"])

    @router.post("")
    def import_meeting(request: Request, title: Annotated[Title,Form()], date: Annotated[date,Form()],
                       transcript: Annotated[UploadFile,File()], audio: Annotated[UploadFile|None,File()]=None):
        with access(url,request,write=True,minimum=3) as (cur,actor,__):
            raw = transcript.file.read(1024*1024+1)
            if len(raw)>1024*1024:
                invalid("逐字稿不能超过 1 MiB")
            try:
                source = raw.decode("utf-8-sig")
                if (transcript.filename or "").lower().endswith(".txt"):
                    rows = [{"speaker_label":"发言人","words":line.strip()} for line in source.splitlines() if line.strip()]
                else:
                    rows = json.loads(source)
                cues = TypeAdapter(Annotated[list[Cue],Field(min_length=1,max_length=2000)]).validate_python(rows)
            except (UnicodeError,ValueError,ValidationError):
                invalid("请导入 UTF-8 文本或包含 speaker_label、words、t_start 的 JSON 数组")
            media = duration = None
            if audio:
                media = audio.file.read(16*1024*1024+1)
                if len(media)>16*1024*1024:
                    invalid("录音不能超过 16 MiB")
                try:
                    with wave.open(io.BytesIO(media)) as wav:
                        frames = wav.getnframes()
                        duration = frames / wav.getframerate()
                        if frames<=0 or not wav.getsampwidth() or len(wav.readframes(frames))!=frames*wav.getnchannels()*wav.getsampwidth():
                            invalid("录音不完整")
                except (EOFError,wave.Error,ZeroDivisionError):
                    invalid("请上传 PCM WAV 录音")
            last = -1
            for cue in cues:
                if not cue.words.strip() or media and cue.t_start is None:
                    invalid("请为录音的每句原话填写文字和时间戳")
                if cue.t_start is not None:
                    if cue.t_start < last or duration is not None and cue.t_start >= duration:
                        invalid("发言时间戳须按顺序且在录音内")
                    last = cue.t_start
            mid = str(uuid4())
            cur.execute("INSERT INTO meeting(id,project_id,title,date,source,media_ref,duration) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                        (mid,PILOT,title,date,"audio" if media else "text",media,duration))
            cur.executemany("INSERT INTO meeting_cue(meeting_id,seq,speaker_label,t_start,words) VALUES (%s,%s,%s,%s,%s)",
                            [(mid,i,c.speaker_label,c.t_start,c.words.strip()) for i,c in enumerate(cues,1)])
            try:
                with cur.connection.transaction():
                    suggestion = briefs.generate(cur,actor)
            except (psycopg.Error, ValueError, RuntimeError):
                logging.getLogger(__name__).exception("会议导入后的简报生成失败")
                suggestion = {"generated":False,"message":"简报生成失败，可以重新生成"}
            return {"id":mid,"briefing":suggestion}

    @router.get("/records/{mid}")
    def detail(mid: str, request: Request):
        with access(url,request) as (cur,_,__):
            row = meeting(cur,mid)
            row["cues"] = cur.execute("SELECT seq,speaker_label,t_start,words FROM meeting_cue WHERE meeting_id=%s ORDER BY seq",(mid,)).fetchall()
            return row

    @router.get("/records/{mid}/audio")
    def audio(mid: str, request: Request):
        with access(url,request) as (cur,_,__):
            if not meeting(cur,mid)["has_audio"]:
                raise HTTPException(404,"本场没有录音")
            data = cur.execute("SELECT media_ref FROM meeting WHERE id=%s",(mid,)).fetchone()["media_ref"]
            headers = {"Cache-Control":"private, no-store","Accept-Ranges":"bytes"}
            requested = request.headers.get("range")
            if requested:
                match = re.fullmatch(r"bytes=(\d{0,18})-(\d{0,18})",requested)
                if not match or not any(match.groups()):
                    return Response(status_code=416,headers={"Content-Range":f"bytes */{len(data)}"})
                first,last = match.groups()
                start = int(first) if first else max(0,len(data)-int(last))
                end = min(int(last),len(data)-1) if first and last else len(data)-1
                if start>end:
                    return Response(status_code=416,headers={"Content-Range":f"bytes */{len(data)}"})
                headers["Content-Range"] = f"bytes {start}-{end}/{len(data)}"
                return Response(data[start:end+1],status_code=206,media_type="audio/wav",headers=headers)
            return Response(data,media_type="audio/wav",headers=headers)

    @router.delete("/records/{mid}")
    def remove_meeting(mid: str, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,_):
            meeting(cur,mid)
            if cur.execute("SELECT 1 FROM meeting_task WHERE meeting_id=%s AND status<>'draft' LIMIT 1",(mid,)).fetchone():
                invalid("已有派发事项，不能删除会议")
            cur.execute("UPDATE meeting SET deleted_at=now() WHERE id=%s",(mid,))
            authorization.audit("meetings.deleted", actor_user_id=actor, target_type="meeting",
                                target_id=mid, connection=cur.connection)
            return {"id":mid}

    @router.post("/records/{mid}/drafts")
    def new_draft(mid: str, data: NewDraft, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,_):
            return create_draft(cur,meeting(cur,mid),actor,data)

    @router.post("/records/{mid}/drafts/batch")
    def batch_drafts(mid: str, data: BatchDrafts, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,_):
            record = meeting(cur,mid)
            results = []
            for line, item in enumerate(data.items, 1):
                try:
                    results.append(create_draft(cur,record,actor,item))
                except HTTPException as exc:
                    raise HTTPException(exc.status_code,f"第 {line} 行：{exc.detail}") from exc
            return {"items":results}

    @router.put("/drafts/{tid}")
    def edit(tid: str, data: EditDraft, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,level):
            row = task(cur,tid,level,version=data.version)
            check_version(row,data.version)
            if row["status"] != "draft":
                invalid("只能修改草稿")
            validate_people(cur,data.owner_id,data.reviewer_id)
            return update(cur,row,actor,data.version,"edit",data.model_dump(exclude={"version"}),data.model_dump(mode="json"))

    @router.delete("/drafts/{tid}")
    def remove(tid: str, data: Version, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,level):
            row = task(cur,tid,level,version=data.version)
            check_version(row,data.version)
            if row["status"] != "draft":
                invalid("已派发事项不能删除")
            return update(cur,row,actor,data.version,"delete",{"deleted_at":datetime.now(UTC)},{})

    @router.post("/drafts/dispatch")
    def dispatch(data: Dispatch, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,level):
            for item in data.items:
                row = task(cur,item.id,level,version=item.version)
                transition(cur,row,actor,level,Transition(action="dispatch",version=item.version))
            return {"count":len(data.items)}

    @router.get("/tasks/{tid}")
    def read_task(tid: str, request: Request):
        with access(url,request,minimum=1) as (cur,actor,level):
            row = task(cur,tid,level,actor=actor)
            if level == 1:
                items = personal_tasks(cur,actor,tid)
                if not items:
                    raise HTTPException(403,"事项已重新分配")
                item = items[0]
                return {**item,"actions":available_actions(row,actor,level)}
            row["actions"] = available_actions(row,actor,level)
            row["history"] = history(cur,tid)
            return row

    @router.post("/tasks/{tid}/transition")
    def change(tid: str,data: Transition,request: Request):
        with access(url,request,write=True,minimum=1) as (cur,actor,level):
            return transition(cur,task(cur,tid,level,actor=actor,version=data.version),actor,level,data)

    @router.get("/notifications")
    def notifications(request: Request):
        with access(url,request,minimum=1) as (cur,actor,level):
            return inbox(cur,actor,level)

    @router.post("/notifications/read")
    def mark_read(data: ReadNotifications, request: Request):
        with access(url,request,write=True,minimum=1) as (cur,actor,level):
            ids = set(data.ids)
            changed = cur.execute("""UPDATE meeting_notification n SET read_at=coalesce(read_at,now())
                WHERE project_id=%s AND recipient_id=%s AND id=ANY(%s)
                AND (%s>=2 OR EXISTS (SELECT 1 FROM meeting_task t JOIN meeting m ON m.id=t.meeting_id
                    WHERE t.id=n.task_id AND t.owner_id=n.recipient_id AND m.project_id=n.project_id AND
                    m.deleted_at IS NULL AND t.deleted_at IS NULL AND t.status<>'draft'))
                AND (briefing_id IS NULL OR %s>=3 OR EXISTS (SELECT 1 FROM meeting_briefing_visibility b
                    WHERE b.id=n.briefing_id AND b.project_id=n.project_id AND b.status='published' AND NOT b.withdrawn))
                RETURNING id""",(PILOT,actor,list(ids),level,level)).fetchall()
            if len(changed) != len(ids):
                raise HTTPException(403,"只能标记本人可见的提醒")
            return {"ids":sorted(ids)}

    @router.get("/briefings")
    def briefings(request: Request):
        with access(url,request) as (cur,_,level):
            rows = cur.execute("""SELECT id,version,CASE WHEN withdrawn THEN 'withdrawn' ELSE status END AS status,
                window_from,window_to,generated_at,decided_at
                FROM meeting_briefing_visibility WHERE project_id=%s AND (%s>=3 OR (status='published' AND NOT withdrawn))
                ORDER BY version DESC""",(PILOT,level)).fetchall()
            return {**briefs.project_pointer(cur),"briefings":rows}

    @router.post("/briefings/generate")
    def generate_briefing(request: Request, start: Annotated[date | None,Query(alias="from")]=None,
                          to: date | None=None):
        with access(url,request,write=True,minimum=3) as (cur,actor,__):
            try:
                return briefs.generate(cur,actor,start,to)
            except (psycopg.Error, ValueError, RuntimeError) as exc:
                logging.getLogger(__name__).exception("重新生成简报失败")
                raise HTTPException(503,"简报生成失败，可以重新生成") from exc

    @router.get("/briefings/{bid}")
    def get_briefing(bid: str, request: Request):
        with access(url,request) as (cur,_,level):
            return briefs.briefing(cur,bid,level)

    @router.get("/briefings/{bid}/evidence/{index}")
    def get_evidence(bid: str, index: int, request: Request):
        with access(url,request) as (cur,_,level):
            row = briefs.briefing(cur,bid,level)
            if not 0 <= index < len(row["evidence"]):
                raise HTTPException(404,"出处不存在")
            refs = briefs.sources(cur,{"evidence":[row["evidence"][index]]})
            if not refs:
                raise HTTPException(404,"出处不存在")
            return refs[0]

    @router.post("/briefings/{bid}/publish")
    def publish(bid: str, data: Publish, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,_):
            return briefs.decide(cur,bid,actor,data.version,data.expected_current_version)

    @router.post("/briefings/{bid}/withdraw")
    def withdraw_briefing(bid: str, data: Publish, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,_):
            return briefs.withdraw(cur,bid,actor,data.expected_current_version)

    @router.post("/briefings/{bid}/discard")
    def discard(bid: str, data: Version, request: Request):
        with access(url,request,write=True,minimum=3) as (cur,actor,_):
            return briefs.decide(cur,bid,actor,data.version)

    return router
