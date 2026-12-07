"""Meeting-date cohorts, evaluated at the end of the selected Shanghai reporting period."""
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from api.meetings_reads import PILOT, invalid

SHANGHAI = ZoneInfo("Asia/Shanghai")


def report_window(start, end, now):
    today = now.astimezone(SHANGHAI).date()
    end = end or today
    start = start or date.fromordinal(max(1, end.toordinal() - 29))
    if end < start or (end - start).days >= 366 or end > today:
        invalid("请选择不超过 366 天且不晚于今天的统计周期")
    cutoff = now if end == today else datetime.combine(end + timedelta(days=1), time.min, SHANGHAI)
    return start, end, cutoff


def task_history(row, events, cutoff):
    """Reconstruct state in event id order; credit interval and action metrics to their owner then."""
    status, owner, due, proposed = "draft", None, None, None
    dispatched = accepted = closed = blocked = None
    title = row["title"]
    by_owner = defaultdict(Counter)
    for e in events:
        kind, data, at = e["kind"], e["payload"], e["at"]
        if kind in ("create", "edit"):
            title, owner = data.get("title", title), data.get("owner_id")
            due = data.get("due")
            continue
        if blocked and kind in ("progress", "complete", "reassign"):
            by_owner[owner]["blocked_seconds"] += (at - blocked).total_seconds()
            blocked = None
        if kind == "dispatch":
            dispatched = at
            owner, due = row["initial_owner_id"] or owner, row["initial_due"] or due
        elif kind == "reassign":
            by_owner[owner]["reassignments"] += 1
            owner, due = data["owner_id"], data.get("due") or due
        elif kind == "reschedule":
            due = data["due"]
        elif kind == "adjust":
            by_owner[owner]["adjustments"] += 1
            proposed = data.get("due")
        elif kind == "approve":
            by_owner[owner]["approvals"] += 1
            due = proposed
        elif kind == "return":
            by_owner[owner]["returns"] += 1
        elif kind in ("correct_blocked", "blocked"):
            blocked = at
        elif kind == "accept" and accepted is None:
            accepted = at
        status = data.get("status", status)
        closed = at if status == "done" and kind in ("pass","complete") else None
    if blocked:
        by_owner[owner]["blocked_seconds"] += (cutoff - blocked).total_seconds()
    if isinstance(due, str):
        due = datetime.fromisoformat(due)
    initial = row["initial_due"]
    on_time = closed <= initial.replace(tzinfo=SHANGHAI) if closed and initial else None
    return dict(id=row["id"], title=title, owner=owner, status=status, due=due,
                initial_due=initial, on_time=on_time, events=by_owner,
                response_seconds=(accepted-dispatched).total_seconds() if accepted and dispatched else None)


def summaries():
    return dict(issued=0, closed=0, on_time=0, eligible=0, missing=0, overdue=0, blocked=0,
                returns=0, adjustments=0, approvals=0, reassignments=0, blocked_seconds=0,
                first_pass=0, reviewed=0, statuses=Counter(), deadlines=[0,0,0,0])


def add_state(stats, task, now, reviewed, returns):
    status = task["status"]
    stats["issued"] += 1
    stats["statuses"][status] += 1
    stats["blocked"] += status == "blocked"
    if status == "done":
        stats["closed"] += 1
        if task["on_time"] is not None:
            stats["eligible"] += 1
            stats["on_time"] += task["on_time"]
        if reviewed:
            stats["reviewed"] += 1
            stats["first_pass"] += returns == 0
    elif task["due"]:
        due = task["due"]
        days_to_sunday = 6 - now.weekday()
        bucket = (0 if due <= now else 1 if due <= now + timedelta(days=1) else
                  2 if due.date() <= now.date() + timedelta(days=days_to_sunday) else 3)
        stats["deadlines"][bucket] += 1
        stats["overdue"] += bucket == 0
    stats["missing"] += task["initial_due"] is None


def read_report(cur, actor, level, kind, start: date | None, end: date | None):
    now = cur.execute("SELECT now() AS at").fetchone()["at"]
    start, end, cutoff = report_window(start, end, now)
    local = cutoff.astimezone(SHANGHAI).replace(tzinfo=None)
    meetings = cur.execute("""SELECT id,title,date,source FROM meeting WHERE project_id=%s
        AND deleted_at IS NULL AND date BETWEEN %s AND %s ORDER BY date,id""", (PILOT,start,end)).fetchall()
    previous = None
    if kind == "meetings" and meetings:
        latest = meetings[-1]
        previous = cur.execute("""SELECT id,title,date,source FROM meeting WHERE project_id=%s AND deleted_at IS NULL
            AND (date,id)<(%s,%s) ORDER BY date DESC,id DESC LIMIT 1""",(PILOT,latest["date"],latest["id"])).fetchone()
    ids = [m["id"] for m in meetings]
    if previous and previous["id"] not in ids:
        ids.append(previous["id"])
    tasks = cur.execute("""SELECT t.id,t.meeting_id,t.title,t.initial_due,t.initial_owner_id,t.reviewer_id
        FROM meeting_task t JOIN meeting m ON m.id=t.meeting_id
        WHERE m.project_id=%s AND m.id=ANY(%s) AND (t.deleted_at IS NULL OR t.deleted_at>=%s)
        ORDER BY t.id""", (PILOT,ids,cutoff)).fetchall()
    history = defaultdict(list)
    for e in cur.execute("""SELECT e.task_id,e.kind,e.payload,e.at FROM meeting_task_event e
        JOIN meeting_task t ON t.id=e.task_id JOIN meeting m ON m.id=t.meeting_id
        WHERE m.project_id=%s AND m.id=ANY(%s) AND e.at<%s
        AND (t.deleted_at IS NULL OR t.deleted_at>=%s) ORDER BY e.task_id,e.id""",(PILOT,ids,cutoff,cutoff)):
        history[e["task_id"]].append(e)
    project = summaries()
    people = defaultdict(summaries)
    per_meeting = {mid:{**summaries(),"output":0,"responses":0,"response_seconds":0} for mid in ids}
    mine, followup = [], []
    for row in tasks:
        events = history[row["id"]]
        if not events:
            continue
        t = task_history(row, events, cutoff)
        meeting = per_meeting[row["meeting_id"]]
        if level >= 3 or t["status"] != "draft":
            meeting["output"] += 1
        if t["status"] == "draft":
            continue
        person = people[t["owner"]]
        returns = sum(counts["returns"] for counts in t["events"].values())
        for stats in (project, person, meeting):
            add_state(stats,t,local,bool(row["reviewer_id"]),returns)
        for owner, counts in t["events"].items():
            for key, value in counts.items():
                for stats in (project,people[owner],meeting):
                    stats[key] += value
        if t["response_seconds"] is not None:
            meeting["responses"] += 1
            meeting["response_seconds"] += t["response_seconds"]
        if t["owner"] == actor and kind == "tasks":
            mine.append({k:t[k] for k in ("id","title","due","initial_due","on_time","status")} |
                        dict(t["events"][actor]))
        if previous and previous["id"] == row["meeting_id"]:
            followup.append({k:t[k] for k in ("id","title","due","status")})
    window = {"from":start,"to":end,"as_of":cutoff}
    if kind == "meetings":
        return {**window,"meetings":[{**m,**per_meeting[m["id"]]} for m in reversed(meetings)],
                "previous":{**previous,**per_meeting[previous["id"]],"tasks":followup} if previous else None}
    if kind == "people":
        names = {r["id"]:r["display_name"] for r in cur.execute(
            "SELECT id,display_name FROM identity_users WHERE id=ANY(%s)",([k for k in people if k],))}
        return {**window,"people":[{"id":k,"name":names[k],**v} for k,v in people.items() if k in names]}
    return {**window,"project":project,"me":people[actor],"tasks":mine}
