from contextlib import contextmanager
from fastapi import HTTPException, Request
from psycopg.rows import dict_row
from api.postgres import transaction

PILOT = "pilot"


def require(condition, detail="无权执行此操作"):
    if not condition:
        raise HTTPException(403, detail)


def invalid(detail):
    raise HTTPException(422, detail)


@contextmanager
def access(url: str, request: Request, *, write=False, minimum=2):
    actor = request.state.current_user["id"]
    with transaction(url, write=write) as connection, connection.cursor(row_factory=dict_row) as cur:
        user = cur.execute("""
            SELECT u.is_active,u.disabled_workbenches,s.access_level FROM identity_users u
            LEFT JOIN identity_user_scopes s ON s.user_id=u.id AND s.scope_id='meetings'
            WHERE u.id=%s""", (actor,)).fetchone()
        if not user or not user["is_active"]:
            raise HTTPException(401, "账号已停用")
        level = user["access_level"] or 0
        require("meetings" not in user["disabled_workbenches"] and level >= minimum)
        yield cur, actor, level


def meeting(cur, meeting_id):
    row = cur.execute("""
        SELECT id,project_id,title,date,source,status,duration,media_ref IS NOT NULL AS has_audio
        FROM meeting WHERE id=%s AND deleted_at IS NULL""", (meeting_id,)).fetchone()
    if not row:
        raise HTTPException(404, "会议不存在")
    require(row["project_id"] == PILOT)
    return row


def members(cur):
    return cur.execute("""
        SELECT u.id,u.display_name FROM identity_users u JOIN identity_user_scopes s ON u.id=s.user_id
        WHERE s.scope_id='meetings' AND s.access_level>=2 AND u.is_active=1
          AND NOT ('meetings'=ANY(u.disabled_workbenches)) ORDER BY u._order""").fetchall()


def task(cur, task_id, level, *, version=None):
    row = cur.execute("""
        SELECT t.*,m.project_id FROM meeting_task t JOIN meeting m ON m.id=t.meeting_id
        WHERE t.id=%s AND m.deleted_at IS NULL""", (task_id,)).fetchone()
    if not row:
        raise HTTPException(404, "事项不存在")
    require(row["project_id"] == PILOT and (row["status"] != "draft" or level >= 3))
    if row["deleted_at"] is not None:
        if version is not None and version != row["version"]:
            raise HTTPException(409, "草稿已删除，请重新加载")
        raise HTTPException(404, "事项不存在")
    return row


def history(cur, task_id):
    return cur.execute("""
        SELECT e.kind,e.payload,e.at,u.display_name AS actor FROM meeting_task_event e
        JOIN identity_users u ON u.id=e.actor_id WHERE task_id=%s ORDER BY e.id""", (task_id,)).fetchall()


def read_workspace(cur, level):
    meetings = cur.execute("""
        SELECT id,title,date,duration,media_ref IS NOT NULL AS has_audio,
               (SELECT count(*) FROM meeting_cue WHERE meeting_id=meeting.id) AS cue_count FROM meeting
        WHERE project_id=%s AND deleted_at IS NULL ORDER BY date DESC,id""", (PILOT,)).fetchall()
    tasks = cur.execute("""
        SELECT t.*,o.display_name AS owner,r.display_name AS reviewer FROM meeting_task t
        JOIN meeting m ON m.id=t.meeting_id LEFT JOIN identity_users o ON o.id=t.owner_id
        LEFT JOIN identity_users r ON r.id=t.reviewer_id
        WHERE m.project_id=%s AND m.deleted_at IS NULL AND t.deleted_at IS NULL
          AND (t.status<>'draft' OR %s>=3) ORDER BY m.date DESC,t.id""", (PILOT,level)).fetchall()
    return {"meetings": meetings, "tasks": tasks, "members": members(cur)}
