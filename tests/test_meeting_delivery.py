from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from time import monotonic, sleep
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
import psycopg
import pytest

from api import main
from api.identity import IdentityStore
from api.meetings_notifications import scan_notifications
from api.modules import default_module_modes
from api.postgres import transaction
from api.settings import Settings
from api.workbenches import default_workbench_modes
from tests.test_meetings import BASE, advance, assert_denied, draft, pilot

ZONE = ZoneInfo("Asia/Shanghai")


def get(p, role, path):
    response = p.clients[role].get(BASE+path)
    assert response.is_success, response.text
    return response.json()


def notifications(p, role, tid):
    return [n for n in get(p,role,"/notifications")["notifications"] if n["task_id"]==tid]


def test_deadline_rounds_and_recipients(pilot):
    p = pilot
    due = datetime(2030,12,8,17,tzinfo=ZONE)
    tid = draft(p,due=due.replace(tzinfo=None).isoformat())
    advance(p,"org",tid,"dispatch","pending")

    def parallel_scan(at):
        with ThreadPoolExecutor(2) as pool:
            return sorted(pool.map(lambda _:scan_notifications(p.url,at),range(2)))
    assert parallel_scan(due-timedelta(days=1,microseconds=1))==[0,0]
    assert parallel_scan(due-timedelta(days=1))==[0,1]
    assert parallel_scan(due)==[0,1]
    assert parallel_scan(due+timedelta(days=1))==[0,3]
    assert sorted(n["kind"] for n in notifications(p,"owner",tid))==["assigned","due_soon","overdue"]
    for role in ("org","second","manager"):
        assert [n["kind"] for n in notifications(p,role,tid)]==["overdue_escalate"]

    new_due = due+timedelta(days=4)
    advance(p,"owner",tid,"adjust","adjustment",due=new_due.replace(tzinfo=None).isoformat(),reason="调整")
    advance(p,"org",tid,"approve","pending")
    assert parallel_scan(new_due-timedelta(days=1))==[0,1]
    advance(p,"org",tid,"reassign","pending",owner_id=p.ids["second"])
    assert parallel_scan(new_due)==[0,1]
    assert [n["kind"] for n in notifications(p,"second",tid)].count("overdue")==1
    advance(p,"org",tid,"reassign","pending",owner_id=p.ids["owner"])
    assert parallel_scan(new_due)==[0,1]
    advance(p,"owner",tid,"accept","active")
    advance(p,"owner",tid,"complete","acceptance",reason="提交")
    advance(p,"review",tid,"pass","done")
    saved = notifications(p,"owner",tid)
    assert parallel_scan(new_due+timedelta(days=2))==[0,0]
    assert notifications(p,"owner",tid)==saved


def test_first_scan_after_escalation_and_reassignment(pilot):
    p = pilot
    deadline = datetime(2030, 12, 8, 17, tzinfo=ZONE)
    tid = draft(p, due=deadline.replace(tzinfo=None).isoformat())
    advance(p, "org", tid, "dispatch", "pending")
    late = deadline + timedelta(hours=25)

    def scan_and_read():
        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(lambda _: scan_notifications(p.url, late), range(2))) == [0, 4]
        assert scan_notifications(p.url, late) == 0
        with transaction(p.url) as db:
            return db.execute("""SELECT u.username,n.kind FROM meeting_notification n
                JOIN identity_users u ON u.id=n.recipient_id WHERE n.task_id=%s AND n.kind<>'assigned'
                ORDER BY u.username,n.kind""", (tid,)).fetchall()

    escalations = [(name, "overdue_escalate") for name in ("pilot-manager", "pilot-org", "pilot-second")]
    first_round = [("pilot-owner", "overdue"), *escalations]
    assert scan_and_read() == sorted(first_round)
    advance(p, "org", tid, "reassign", "pending", owner_id=p.ids["second"])
    assert scan_and_read() == sorted(first_round + [("pilot-second", "overdue"), *escalations])


def test_help_without_assistant_routes_to_eligible_organizers(pilot):
    p = pilot
    tid = draft(p, mode="direct", review=False, owner_id=p.ids["org"])
    advance(p, "org", tid, "dispatch", "active")
    advance(p, "org", tid, "blocked", "blocked", reason="未指定协助人")
    advance(p, "org", tid, "complete", "done", reason="暂时解决")
    with transaction(p.url, write=True) as db:
        db.execute("UPDATE identity_users SET disabled_workbenches=ARRAY['meetings'] WHERE id=%s", (p.ids["second"],))
    advance(p, "org", tid, "correct_blocked", "blocked", reason="仍受阻")
    with transaction(p.url) as db:
        rows = db.execute("""SELECT e.kind,u.username FROM meeting_notification n JOIN identity_users u
            ON u.id=n.recipient_id JOIN meeting_task_event e ON n.dedupe_key='event/'||e.id AND e.task_id=n.task_id
            WHERE n.task_id=%s AND n.kind='help' ORDER BY e.id,u.username""", (tid,)).fetchall()
    assert rows == [("blocked", "pilot-manager"), ("blocked", "pilot-second"), ("correct_blocked", "pilot-manager")]


def test_event_notifications_and_atomic_read(pilot, monkeypatch):
    from api import meetings_tasks
    p = pilot
    tid = draft(p)
    advance(p,"org",tid,"dispatch","pending")
    advance(p,"owner",tid,"adjust","adjustment",due="2030-01-01T08:00",reason="调整")
    advance(p,"org",tid,"approve","pending")
    advance(p,"owner",tid,"accept","active")
    advance(p,"owner",tid,"blocked","blocked",helper_id=p.ids["observer"],reason="求助")
    advance(p,"owner",tid,"complete","acceptance",reason="提交")
    advance(p,"review",tid,"return","active",reason="补充")
    for role, kinds in {"owner":["returned","assigned"],"review":["review"],"observer":["help"],
                        "org":["adjust_request"],"manager":["adjust_request"],"second":["adjust_request"]}.items():
        assert [n["kind"] for n in notifications(p,role,tid)]==kinds
    mine = notifications(p,"owner",tid)[0]["id"]
    other = notifications(p,"review",tid)[0]["id"]
    assert_denied(p,"owner","POST",BASE+"/notifications/read",json={"ids":[mine,other]})
    assert notifications(p,"owner",tid)[0]["read_at"] is None
    for _ in range(2):
        assert p.clients["owner"].post(BASE+"/notifications/read",json={"ids":[mine]}).is_success
        stamp = notifications(p,"owner",tid)[0]["read_at"]
        assert stamp
        if _==0:
            original=stamp
        else:
            assert stamp==original
    snapshot=get(p,"org","/tasks/"+tid)
    def fail_after_insert(*args):
        notify(*args)
        raise RuntimeError("合成写入故障")
    notify=meetings_tasks.notify_transition
    with monkeypatch.context() as patch:
        patch.setattr(meetings_tasks,"notify_transition",fail_after_insert)
        with pytest.raises(RuntimeError,match="合成写入故障"):
            p.clients["owner"].post(BASE+"/tasks/"+tid+"/transition",json={"version":snapshot["version"],"action":"complete","reason":"提交"})
    assert get(p,"org","/tasks/"+tid)==snapshot
    assert len(notifications(p,"review",tid))==1


def test_scan_unavailable_closed_deleted_and_outside(pilot):
    p=pilot
    when=datetime(2031,1,1,8,tzinfo=ZONE)
    tid=draft(p,due="2031-01-01T08:00",mode="direct",review=False)
    advance(p,"org",tid,"dispatch","active")
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE identity_users SET disabled_workbenches=ARRAY['meetings'] WHERE id=%s",(p.ids["owner"],))
        db.execute("UPDATE identity_users SET is_active=0 WHERE id=%s",(p.ids["second"],))
        db.execute("UPDATE identity_user_scopes SET access_level=2 WHERE user_id=%s AND scope_id='meetings'",(p.ids["manager"],))
    assert scan_notifications(p.url,when)==1
    assert [n["kind"] for n in notifications(p,"org",tid)]==["owner_unavailable"]
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE identity_users SET disabled_workbenches='{}',is_active=0 WHERE id=%s",(p.ids["owner"],))
    assert scan_notifications(p.url,when)==0
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE identity_users SET is_active=1 WHERE id=%s",(p.ids["owner"],))
        db.execute("UPDATE meeting SET deleted_at=now() WHERE id=%s",(p.mid,))
    assert scan_notifications(p.url,when)==0
    with transaction(p.url,write=True) as db:
        db.execute("INSERT INTO meeting_project(id,name) VALUES ('outside','合成隔离项目')")
        db.execute("UPDATE meeting SET deleted_at=NULL,project_id='outside' WHERE id=%s",(p.mid,))
    assert scan_notifications(p.url,when)==0


def test_startup_sweep_and_shutdown(pg_targets,tmp_path,monkeypatch):
    url,_=pg_targets
    settings=Settings.from_data_dir(tmp_path/"data",{**default_workbench_modes(),"meetings":"active"},
                                    {**default_module_modes("test"),"workbench":"active"})
    uid=IdentityStore(url).create_user(username="restarted",display_name="合成",department=None,password=str(uuid4()),
                                       scope_levels={"meetings":3})["id"]
    with transaction(url,write=True) as db:
        db.execute("INSERT INTO meeting(id,project_id,title,date,source) VALUES ('m','pilot','补扫',current_date,'text')")
        db.execute("INSERT INTO meeting_cue(meeting_id,seq,speaker_label,words) VALUES ('m',1,'甲','补扫')")
        db.execute("""INSERT INTO meeting_task(id,meeting_id,title,owner_id,due,mode,status,cue_meeting_id,cue_seq)
            VALUES ('t','m','补扫',%s,date_trunc('hour',now() AT TIME ZONE 'Asia/Shanghai')-interval '2 days','direct','active','m',1)""",(uid,))
    calls=[]
    def observed(target):
        calls.append(scan_notifications(target))
    monkeypatch.setattr(main,"scan_notifications",observed)
    assert main.MEETING_SCAN_INTERVAL==300
    monkeypatch.setattr(main,"MEETING_SCAN_INTERVAL",.05)
    for _ in range(2):
        with TestClient(main.create_app(settings)) as client:
            assert client.get("/api/readiness").json()["checks"]["meeting_scheduler"]=="ok"
            n=len(calls);limit=monotonic()+2
            while len(calls)==n and monotonic()<limit:
                sleep(.02)
            assert len(calls)>n
        count=len(calls);sleep(.12);assert len(calls)==count
    assert calls[0]==2 and not any(calls[1:])
    with transaction(url) as db:
        assert db.execute("SELECT recipient_id,kind FROM meeting_notification ORDER BY kind").fetchall()==[
            (uid,"overdue"),(uid,"overdue_escalate")]


def test_exact_analytics_deadline(pilot,monkeypatch):
    from api import meetings_analytics
    p=pilot
    at=datetime.now(ZONE).replace(minute=0,second=0,microsecond=0)+timedelta(hours=1)
    tid=draft(p,due=at.replace(tzinfo=None).isoformat(),mode="direct",review=False)
    advance(p,"org",tid,"dispatch","active")
    for micros,buckets in [(-1,[0,1,0,0]),(0,[1,0,0,0]),(1,[1,0,0,0])]:
        monkeypatch.setattr(meetings_analytics,"report_window",lambda *_:(at.date()-timedelta(days=1),at.date(),at+timedelta(microseconds=micros)))
        with transaction(p.url,write=True) as db:
            db.execute("UPDATE meeting SET date=%s WHERE id=%s",(at.date(),p.mid))
        s=get(p,"owner","/analytics/tasks")["project"]
        assert (s["deadlines"],s["overdue"])==(buckets,buckets[0])


def add_meeting(p, title):
    response = p.clients["org"].post(BASE,data={"title":title,"date":"2026-11-29"},
        files={"transcript":("meeting.txt",("合成原话"+title).encode())})
    assert response.is_success, response.text
    return response.json()


def legacy_suggestion(p, source):
    with transaction(p.url,write=True) as db:
        bid=str(uuid4())
        version=db.execute("""INSERT INTO meeting_briefing(id,project_id,version,window_from,window_to,sections,evidence,source_hash)
          SELECT %s,project_id,(SELECT max(version)+1 FROM meeting_briefing),window_from,window_to,sections,evidence,%s
          FROM meeting_briefing WHERE id=%s RETURNING version""",(bid,bid,source["id"])).fetchone()[0]
        return {"id":bid,"version":version}


def publish(p, role, proposal, expected):
    return p.clients[role].post(BASE+"/briefings/"+proposal["id"]+"/publish",
        json={"version":proposal["version"],"expected_current_version":expected})


def test_briefing_sources_history_and_permissions(pilot):
    p = pilot
    first, = get(p,"org","/briefings")["briefings"]
    assert first["version"] == 1 and first["status"] == "published"
    assert get(p,"owner","/briefings")["briefings"] == [first]
    for role in ("org","second","manager","owner"):
        assert [n["briefing_id"] for n in get(p,role,"/notifications")["notifications"]] == [first["id"]]
    endpoint = BASE+"/briefings/"+first["id"]
    assert p.clients["owner"].get(endpoint+"/evidence/0").is_success
    assert_denied(p,"owner","POST",endpoint+"/discard",json={"version":1})
    assert_denied(p,"owner","POST",endpoint+"/publish",json={"version":1,"expected_current_version":0})
    assert_denied(p,"owner","POST",BASE+"/briefings/generate")
    assert get(p,"other","/notifications") == {"notifications":[],"unread":0}
    def generate(params=None):
        r = p.clients["org"].post(BASE+"/briefings/generate",params=params)
        assert r.is_success, r.text
        return r.json()
    assert not generate({"from":"1991-01-01","to":"1991-01-31"})["generated"]
    tid = draft(p,mode="direct",review=False,title="合成资料复核")
    assert not generate()["generated"]
    advance(p,"org",tid,"dispatch","active")
    advance(p,"owner",tid,"blocked","blocked",reason="待补资料")
    updated = generate()
    assert updated["version"] == 2 and not generate()["generated"]
    assert publish(p,"org",updated,0).status_code == 409
    current = get(p,"owner","/briefings")
    assert (current["current_briefing_id"],current["current_briefing_version"]) == (updated["id"],2)
    assert [b["version"] for b in current["briefings"]] == [2,1]
    path = "/briefings/"+updated["id"]
    detail = get(p,"owner",path)
    assert set(detail["sections"]) == {"conclusions","progress","risks","actions"}
    for section, items in detail["sections"].items():
        assert items
        for item in items:
            ref = get(p,"owner",path+"/evidence/"+str(item["evidence"]))
            assert ref["meeting_id"] == p.mid and not ref["archived"]
            if section == "conclusions":
                cue, = [c for c in get(p,"owner","/records/"+p.mid)["cues"] if c["seq"]==ref["seq"]]
                assert cue["words"] == ref["words"] == "落实交付"
                assert ref["words"] in item["text"]
            else:
                assert ref["task_id"] == tid and ref["title"] == get(p,"owner","/tasks/"+tid)["title"]
                assert ref["title"] in item["text"]
    assert p.clients["owner"].get(BASE+path+"/evidence/100").status_code == 404


def test_briefing_concurrent_publish_and_immutable_history(pilot):
    p = pilot
    initial, = get(p,"org","/briefings")["briefings"]
    a,b = (legacy_suggestion(p,initial) for _ in range(2))
    with ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(lambda pair:publish(p,*pair,1),[("org",a),("second",b)]))
    assert sorted(r.status_code for r in responses) == [200,409]
    winner, loser = (a,b) if responses[0].is_success else (b,a)
    assert get(p,"owner","/briefings")["current_briefing_id"] == winner["id"]
    assert publish(p,"manager",loser,2).is_success
    assert [b["version"] for b in get(p,"owner","/briefings")["briefings"]] == [3,2,1]
    assert get(p,"owner","/briefings/"+winner["id"])["status"] == "published"
    c = legacy_suggestion(p,initial)
    assert p.clients["second"].post(BASE+"/briefings/"+c["id"]+"/discard",json={"version":c["version"]}).is_success
    assert_denied(p,"owner","GET",BASE+"/briefings/"+c["id"])
    assert get(p,"org","/briefings/"+c["id"])["status"] == "discarded"
    for bid in (winner["id"],c["id"]):
        for sql in ("UPDATE meeting_briefing SET sections='{}' WHERE id=%s","DELETE FROM meeting_briefing WHERE id=%s"):
            with pytest.raises(psycopg.Error,match="immutable|不可|append.only|仅允许"):
                with transaction(p.url,write=True) as db:
                    db.execute(sql,(bid,))


def test_briefing_generation_failure_and_source_isolation(pilot,monkeypatch):
    from api import meetings_briefings
    from psycopg.types.json import Jsonb
    p = pilot
    first, = get(p,"org","/briefings")["briefings"]
    assert first["status"]=="published"
    def failed(*args):
        raise RuntimeError("合成汇总故障")
    with monkeypatch.context() as patch:
        patch.setattr(meetings_briefings,"generate",failed)
        added = add_meeting(p,"失败后重试")
        assert not added["briefing"]["generated"]
        assert p.clients["org"].post(BASE+"/briefings/generate").status_code == 503
    assert get(p,"org","/records/"+added["id"])["title"] == "失败后重试"
    assert get(p,"owner","/briefings")["current_briefing_id"] == first["id"]
    with transaction(p.url,write=True) as db:
        db.execute("INSERT INTO meeting_project(id,name) VALUES ('outside','项目乙')")
        db.execute("INSERT INTO meeting(id,project_id,title,date,source) VALUES ('foreign','outside','仅乙可见',current_date,'text')")
        db.execute("INSERT INTO meeting_cue(meeting_id,seq,speaker_label,words) VALUES ('foreign',1,'乙','仅乙可见')")
        db.execute("""INSERT INTO meeting_briefing(id,project_id,version,window_from,window_to,sections,evidence,source_hash)
            VALUES ('foreign-brief','outside',1,current_date,current_date,'{}','[]','other')""")
    assert p.clients["manager"].get(BASE+"/briefings/foreign-brief").status_code == 404
    retried = p.clients["org"].post(BASE+"/briefings/generate").json()
    assert retried["generated"]
    retried=legacy_suggestion(p,retried)
    draft_path = "/briefings/"+retried["id"]
    draft_view = get(p,"org",draft_path)
    assert "仅乙可见" not in str(draft_view)
    assert {r["meeting_id"] for r in draft_view["evidence"]} == {p.mid,added["id"]}
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE meeting_briefing SET evidence=%s WHERE id=%s",
                   (Jsonb([{"kind":"cue","meeting_id":"foreign","seq":1}]),retried["id"]))
    assert p.clients["org"].get(BASE+draft_path+"/evidence/0").status_code == 404
    assert publish(p,"org",retried,first["version"]).status_code == 409
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE meeting_briefing SET evidence=%s WHERE id=%s",(Jsonb(draft_view["evidence"]),retried["id"]))
    assert p.clients["org"].delete(BASE+"/records/"+p.mid).is_success
    assert publish(p,"org",retried,first["version"]).status_code == 409
    archived = get(p,"owner","/briefings/"+first["id"]+"/evidence/0")
    assert (archived["words"],archived["archived"]) == ("落实交付",True)


def test_automatic_notices_and_actionable_work(pilot):
    p=pilot
    tid=draft(p,mode="direct",review=False,due="2030-01-01T18:00")
    advance(p,"org",tid,"dispatch","active")
    advance(p,"owner",tid,"reschedule","active",due="2030-01-04T18:00")
    view=get(p,"org","/overview")
    assert tid not in view["mine"]
    kinds={n["kind"] for n in view["notifications"] if not n["read_at"]}
    assert {"rescheduled","briefing_ready"}<=kinds
    assert view["unread"]==len([n for n in view["notifications"] if not n["read_at"]])
    from tests.test_meetings import act
    assert act(p,"owner",tid,"reschedule",due="2030-01-04T19:00").status_code == 422
    assert act(p,"owner",tid,"reschedule",due="2030-01-04T19:00",reason="累计超过三天").is_success
    assert "approve" in get(p,"org","/overview")["mine"][tid]


def test_reschedule_notifies_other_organizers_only(pilot):
    p=pilot
    tid=draft(p,mode="direct",review=False,owner_id=p.ids["org"],due="2030-01-01T18:00")
    advance(p,"manager",tid,"dispatch","active")
    advance(p,"org",tid,"reschedule","active",due="2030-01-02T18:00")
    for role in ("org","manager","second"):
        notices=get(p,role,"/notifications")["notifications"]
        assert sum(n["kind"]=="rescheduled" and n["task_id"]==tid for n in notices)==int(role!="org")


def test_withdraw_races_and_hidden_history(pilot):
    p=pilot
    first,=get(p,"org","/briefings")["briefings"]
    second=add_meeting(p,"另一场会议")["briefing"]
    def withdraw(role,item,revision):
        return p.clients[role].post(BASE+"/briefings/"+item["id"]+"/withdraw",
            json={"version":item["version"],"expected_current_version":revision})
    with ThreadPoolExecutor(2) as pool:
        replies=list(pool.map(lambda role:withdraw(role,second,2),("manager","org")))
    assert sorted(r.status_code for r in replies)==[200,409]
    assert get(p,"owner","/briefings")["current_briefing_id"]==first["id"]
    assert_denied(p,"owner","GET",BASE+"/briefings/"+second["id"])
    assert withdraw("org",first,1).status_code==409
    assert withdraw("org",first,3).is_success
    assert get(p,"owner","/briefings")["current_briefing_id"] is None
    assert get(p,"owner","/notifications")["notifications"]==[]
