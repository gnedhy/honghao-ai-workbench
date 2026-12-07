from datetime import datetime
from zoneinfo import ZoneInfo

from api.meetings_reads import PILOT
from api.postgres import transaction


def scan_notifications(url: str, at: datetime | None = None):
    """Process all open tasks at one Shanghai wall-clock instant."""
    if at is not None and at.tzinfo is not None:
        at = at.astimezone(ZoneInfo("Asia/Shanghai")).replace(tzinfo=None)
    with transaction(url, write=True) as db:
        return db.execute("""
            WITH clock AS (SELECT coalesce(%s::timestamp, now() AT TIME ZONE 'Asia/Shanghai') AS at),
            pending AS (
                SELECT t.id,t.title,t.owner_id,t.due,notice.kind
                FROM meeting_task t JOIN meeting m ON m.id=t.meeting_id CROSS JOIN clock
                LEFT JOIN meeting_eligible_recipient owner ON owner.id=t.owner_id
                CROSS JOIN LATERAL (VALUES
                    (CASE WHEN owner.id IS NULL THEN 'owner_unavailable'
                          WHEN t.due <= clock.at THEN 'overdue'
                          WHEN t.due <= clock.at + interval '24 hours' THEN 'due_soon' END),
                    (CASE WHEN owner.id IS NOT NULL AND t.due <= clock.at - interval '24 hours'
                          THEN 'overdue_escalate' END)
                ) AS notice(kind)
                WHERE m.project_id=%s AND m.deleted_at IS NULL AND t.deleted_at IS NULL
                    AND t.status NOT IN ('draft','done')
            )
            INSERT INTO meeting_notification(project_id,recipient_id,kind,task_id,title,body,dedupe_key)
            SELECT %s,r.id,p.kind,p.id,p.title,CASE p.kind
                WHEN 'owner_unavailable' THEN '负责人不可用，请重新分工'
                WHEN 'overdue_escalate' THEN '已逾期满 24 小时'
                WHEN 'overdue' THEN '事项已到期' ELSE '事项将在 24 小时内到期' END,
                concat_ws('/',p.id,p.due,coalesce((SELECT max(e.id) FROM meeting_task_event e
                    WHERE e.task_id=p.id AND e.kind IN ('dispatch','reassign','approve','reschedule')),0))
            FROM pending p JOIN meeting_eligible_recipient r ON
                CASE WHEN p.kind IN ('owner_unavailable','overdue_escalate')
                     THEN r.access_level>=3 ELSE r.id=p.owner_id END
            WHERE p.kind IS NOT NULL ON CONFLICT DO NOTHING""", (at,PILOT,PILOT)).rowcount


def notify_transition(cur, tid, event_id, action, status):
    kind = {"dispatch":"assigned", "reassign":"assigned", "adjust":"adjust_request", "reschedule":"rescheduled", "return":"returned",
            "blocked":"help", "correct_blocked":"help"}.get(action)
    if action == "complete" and status == "acceptance":
        kind = "review"
    if not kind:
        return
    message = {"assigned":"事项已派发给你", "adjust_request":"待审批期限调整", "rescheduled":"截止时间已调整，已生效", "returned":"请补充验收材料",
               "help":"事项需要协助", "review":"事项待验收"}[kind]
    cur.execute("""
        INSERT INTO meeting_notification(project_id,recipient_id,kind,task_id,title,body,dedupe_key)
        SELECT m.project_id,r.id,%s,t.id,t.title,%s,%s
        FROM meeting_task t JOIN meeting m ON m.id=t.meeting_id JOIN meeting_eligible_recipient r ON
            CASE %s WHEN 'adjust_request' THEN r.access_level>=3 AND r.id<>t.owner_id
                    WHEN 'rescheduled' THEN r.access_level>=3 AND r.id<>t.owner_id
                    WHEN 'help' THEN r.id=t.helper_id OR (t.helper_id IS NULL AND r.access_level>=3 AND r.id<>t.owner_id)
                    WHEN 'review' THEN r.id=t.reviewer_id ELSE r.id=t.owner_id END
        WHERE t.id=%s AND m.project_id=%s AND m.deleted_at IS NULL AND t.deleted_at IS NULL
            AND t.status NOT IN ('draft','done') ON CONFLICT DO NOTHING""",
        (kind,message,"event/"+str(event_id),kind,tid,PILOT))


def inbox(cur, actor, level):
    rows = cur.execute("""
        SELECT n.id,n.kind,n.task_id,n.briefing_id,n.title,n.body,n.created_at,n.read_at
        FROM meeting_notification n LEFT JOIN meeting_briefing_visibility b ON b.id=n.briefing_id
        WHERE n.project_id=%s AND n.recipient_id=%s
          AND (%s>=2 OR EXISTS (SELECT 1 FROM meeting_task t JOIN meeting m ON m.id=t.meeting_id
            WHERE t.id=n.task_id AND t.owner_id=n.recipient_id AND m.project_id=n.project_id
              AND m.deleted_at IS NULL AND t.deleted_at IS NULL AND t.status<>'draft'))
          AND (n.briefing_id IS NULL OR (b.status='published' AND NOT b.withdrawn) OR %s>=3)
        ORDER BY n.id DESC""",(PILOT,actor,level,level)).fetchall()
    return {"notifications":rows,"unread":sum(n["read_at"] is None for n in rows)}
