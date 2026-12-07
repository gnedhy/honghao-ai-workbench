"""Synchronous project briefings built exclusively from meeting records and dispatched tasks."""
from collections import defaultdict
from datetime import date, datetime, time, timedelta
import hashlib
import json
from uuid import uuid4

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from api.meetings_analytics import SHANGHAI, task_history
from api.meetings_reads import PILOT, invalid, require


def project_pointer(cur):
    return cur.execute("""SELECT current_briefing_id,current_briefing_version,briefing_revision
        FROM meeting_project WHERE id=%s""",(PILOT,)).fetchone()


def briefing(cur, bid, level):
    row = cur.execute("SELECT * FROM meeting_briefing_visibility WHERE project_id=%s AND id=%s",(PILOT,bid)).fetchone()
    if not row:
        raise HTTPException(404,"简报不存在")
    if row.pop("withdrawn"):
        row["status"] = "withdrawn"
    require(level >= 3 or row["status"] == "published")
    row.pop("source_hash")
    return row


def generate(cur, actor, start: date | None = None, end: date | None = None):
    project = cur.execute("SELECT briefing_revision FROM meeting_project WHERE id=%s FOR NO KEY UPDATE",(PILOT,)).fetchone()
    bounds = cur.execute("""SELECT min(date) AS first,max(date) AS last,now() AS now
        FROM meeting WHERE project_id=%s AND deleted_at IS NULL""",(PILOT,)).fetchone()
    now = bounds["now"].astimezone(SHANGHAI)
    start = start or min(bounds["first"] or now.date(), end or now.date())
    end = end or max(bounds["last"] or now.date(),now.date())
    if start > end:
        invalid("简报开始日期不可晚于结束日期")
    cutoff = now if end >= now.date() else datetime.combine(end+timedelta(days=1),time.min,SHANGHAI)
    start_at = datetime.combine(start,time.min,SHANGHAI)
    sections = {k:[] for k in ("conclusions","progress","risks","actions")}
    evidence, revisions = [], []
    for m in cur.execute("""SELECT m.id,m.title,c.seq,c.words FROM meeting m
            JOIN LATERAL (SELECT seq,words FROM meeting_cue WHERE meeting_id=m.id ORDER BY seq LIMIT 1) c ON true
            WHERE m.project_id=%s AND m.deleted_at IS NULL AND m.date BETWEEN %s AND %s ORDER BY m.date,m.id""",
            (PILOT,start,end)).fetchall():
        sections["conclusions"].append({"text":f"《{m['title']}》原话：{m['words'][:240]}","evidence":len(evidence)})
        evidence.append({"kind":"cue","meeting_id":m["id"],"seq":m["seq"]})

    tasks = cur.execute("""SELECT t.id,t.title,t.meeting_id,t.initial_due,t.initial_owner_id
        FROM meeting_task t JOIN meeting m ON m.id=t.meeting_id
        WHERE m.project_id=%s AND m.deleted_at IS NULL AND t.deleted_at IS NULL
          AND (m.date BETWEEN %s AND %s OR EXISTS (SELECT 1 FROM meeting_task_event e WHERE e.task_id=t.id
              AND e.at >= %s AND e.at < %s)) ORDER BY t.id""",(PILOT,start,end,start_at,cutoff)).fetchall()
    history = defaultdict(list)
    for e in cur.execute("""SELECT id,kind,at,payload,task_id FROM meeting_task_event
            WHERE task_id=ANY(%s) AND at < %s ORDER BY task_id,id""",([t["id"] for t in tasks],cutoff)):
        history[e["task_id"]].append(e)
    labels = {"pending":"待承接","active":"推进中","adjustment":"待审批调整","acceptance":"待验收",
              "blocked":"受阻","done":"已关闭"}
    for row in tasks:
        events = history[row["id"]]
        if not events:
            continue
        t = task_history(row,events,cutoff)
        if t["status"] == "draft":
            continue
        index = len(evidence)
        evidence.append({"kind":"task","meeting_id":row["meeting_id"],"task_id":t["id"]})
        revisions.append(events[-1]["id"])
        text = f"《{t['title']}》{labels[t['status']]}"
        reason = events[-1]["payload"].get("reason")
        sections["progress"].append({"text":text+(f"：{reason}" if reason else ""),"evidence":index})
        late = t["status"] != "done" and t["due"] and t["due"] <= cutoff.replace(tzinfo=None)
        if t["status"] == "blocked" or late:
            sections["risks"].append({"text":text+("，已到截止时间" if late else ""),"evidence":index})
            sections["actions"].append({"text":f"建议跟进《{t['title']}》的"+("受阻原因" if t["status"]=="blocked" else "逾期进展"),
                                        "evidence":index})
    # Only a new meeting or task event starts a new revision; the clock alone cannot create one.
    digest = hashlib.sha256(json.dumps([evidence,revisions],sort_keys=True).encode()).hexdigest()
    if not evidence or cur.execute("SELECT 1 FROM meeting_briefing WHERE project_id=%s AND source_hash=%s",
                                   (PILOT,digest)).fetchone():
        return {"generated":False,"message":"没有新会议或新进展"}
    row = cur.execute("""INSERT INTO meeting_briefing(id,project_id,version,window_from,window_to,sections,evidence,source_hash)
        SELECT %s,%s,coalesce(max(version),0)+1,%s,%s,%s,%s,%s FROM meeting_briefing WHERE project_id=%s
        RETURNING id,version""",(str(uuid4()),PILOT,start,end,Jsonb(sections),Jsonb(evidence),digest,PILOT)).fetchone()
    decide(cur,row["id"],actor,row["version"],project["briefing_revision"])
    cur.execute("""INSERT INTO meeting_notification(project_id,recipient_id,kind,briefing_id,title,body,dedupe_key)
        SELECT %s,id,'briefing_ready',%s,'简报已自动更新','查看最新项目简报',%s
        FROM meeting_eligible_recipient WHERE access_level >= 2 ON CONFLICT DO NOTHING""",
        (PILOT,row["id"],"briefing/"+row["id"]))
    return {"generated":True,**row}


def sources(cur, row):
    """Keep the exact cue or task resolvable in published history, including soft-deleted records."""
    return cur.execute("""SELECT e.kind,e.meeting_id,e.seq,e.task_id,c.words,t.title,
            (m.deleted_at IS NOT NULL OR t.deleted_at IS NOT NULL) AS archived
        FROM jsonb_array_elements(%s) WITH ORDINALITY a(item,ord)
        CROSS JOIN LATERAL jsonb_to_record(a.item) e(kind text,meeting_id text,seq int,task_id text)
        JOIN meeting m ON m.id=e.meeting_id AND m.project_id=%s
        LEFT JOIN meeting_cue c ON e.kind='cue' AND c.meeting_id=m.id AND c.seq=e.seq
        LEFT JOIN meeting_task t ON e.kind='task' AND t.id=e.task_id AND t.meeting_id=m.id AND t.status<>'draft'
        WHERE c.seq IS NOT NULL OR t.id IS NOT NULL ORDER BY a.ord""",(Jsonb(row["evidence"]),PILOT)).fetchall()


def decide(cur, bid, actor, version, expected_current=None):
    cur.execute("SELECT id FROM meeting_project WHERE id=%s FOR NO KEY UPDATE",(PILOT,))
    row = briefing(cur,bid,3)
    if row["version"] != version or row["status"] != "suggested":
        raise HTTPException(409,"建议版本已变更")
    status = "discarded"
    if expected_current is not None:
        refs = sources(cur,row)
        indexes = [item.get("evidence") for items in row["sections"].values() for item in items]
        if (not indexes or any(type(i) is not int or not 0 <= i < len(refs) for i in indexes)
                or len(refs) != len(row["evidence"]) or any(r["archived"] for r in refs)):
            raise HTTPException(409,"出处已变更，请重新生成简报")
        if not cur.execute("""UPDATE meeting_project SET current_briefing_id=%s,current_briefing_version=%s,briefing_revision=briefing_revision+1
                WHERE id=%s AND briefing_revision=%s RETURNING id""",
                (bid,version,PILOT,expected_current)).fetchone():
            raise HTTPException(409,"当前生效版本已变更，请重新加载")
        status = "published"
    return cur.execute("""UPDATE meeting_briefing SET status=%s,decided_by=%s,decided_at=now()
        WHERE id=%s AND project_id=%s RETURNING id,version,status""",(status,actor,bid,PILOT)).fetchone()


def withdraw(cur, bid, actor, expected_revision):
    project = cur.execute("""SELECT current_briefing_id,briefing_revision FROM meeting_project
        WHERE id=%s FOR NO KEY UPDATE""",(PILOT,)).fetchone()
    if project["current_briefing_id"] != bid or project["briefing_revision"] != expected_revision:
        raise HTTPException(409,"生效简报已变化，请重新加载")
    cur.execute("INSERT INTO meeting_briefing_withdrawal(briefing_id,actor_id) VALUES (%s,%s)",(bid,actor))
    previous = cur.execute("""SELECT id,version FROM meeting_briefing_visibility
        WHERE project_id=%s AND status='published' AND NOT withdrawn
        ORDER BY decided_at DESC,version DESC LIMIT 1""",(PILOT,)).fetchone()
    cur.execute("""UPDATE meeting_project SET current_briefing_id=%s,current_briefing_version=%s,
        briefing_revision=briefing_revision+1 WHERE id=%s""",
        (previous["id"] if previous else None,previous["version"] if previous else 0,PILOT))
    return project_pointer(cur)
