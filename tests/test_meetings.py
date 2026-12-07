import secrets
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace

import psycopg
import pytest
from fastapi.testclient import TestClient

from api.modules import default_module_modes
from api.workbenches import default_workbench_modes
from api.identity import IdentityStore
from api.main import create_app
from api.postgres import transaction
from api.settings import Settings

BASE = "/api/workbenches/meetings"
SAMPLE = Path(__file__).parent/"fixtures"/"meeting-pilot"
ROLES = {"org":3,"second":3,"owner":2,"review":2,"observer":2,"manager":4,"other":0}


@pytest.fixture
def pilot(tmp_path,pg_targets):
    url,_ = pg_targets
    settings = Settings.from_data_dir(tmp_path/"data",{**default_workbench_modes(),"meetings":"active"},
                                      {**default_module_modes("test"),"workbench":"active"})
    store = IdentityStore(url)
    dist=Path(".scratch/verify/all/dist")
    app = create_app(settings,static_dir=dist if (dist/"index.html").exists() else Path(".scratch/development-dist"))
    password = secrets.token_urlsafe(22)
    with ExitStack() as resources:
        resources.enter_context(TestClient(app))
        users, sessions = {}, {}
        for name,level in ROLES.items():
            users[name] = store.create_user(username="pilot-"+name,display_name="试点"+name,
                                           department=None,password=password,scope_levels={"meetings":level} if level else {"sales":3})["id"]
            client = TestClient(app)
            resources.callback(client.close)
            assert client.post("/api/login",json={"username":"pilot-"+name,"password":password}).is_success
            sessions[name] = client
        result = sessions["org"].post(BASE,data={"title":"合成会议","date":"2026-11-29"},files={"transcript":("meeting.txt","落实交付\n复核结果".encode())})
        assert result.is_success,result.text
        yield SimpleNamespace(app=app,settings=settings,store=store,url=url,ids=users,clients=sessions,mid=result.json()["id"],password=password)


def draft(p,mode="confirm",review=True,**changes):
    fields={"title":"合成任务","owner_id":p.ids["owner"],"reviewer_id":p.ids["review"] if review else None,
            "mode":mode,"due":"2026-12-08T17:00","cue_seq":1,**changes}
    response=p.clients["org"].post(BASE+"/records/"+p.mid+"/drafts",json=fields)
    assert response.is_success,response.text
    return response.json()["id"]


def act(p,actor,tid,action,**data):
    row=p.clients["org"].get(BASE+"/tasks/"+tid).json()
    return p.clients[actor].post(BASE+"/tasks/"+tid+"/transition",json={"version":row["version"],"action":action,**data})


def advance(p,actor,tid,action,dest,**data):
    before=p.clients["org"].get(BASE+"/tasks/"+tid).json()
    response=act(p,actor,tid,action,**data)
    assert response.is_success,response.text
    after=p.clients["org"].get(BASE+"/tasks/"+tid).json()
    assert (after["status"],after["version"],len(after["history"]))==(dest,before["version"]+1,len(before["history"])+1)
    assert after["history"][-1]["kind"]==action
    return after


def test_meeting_overview_visible_work(pilot, monkeypatch):
    p = pilot
    pending, adjustment, blocked, acceptance, closed, shared = [draft(p) for _ in range(6)]
    for tid in (pending, adjustment, blocked, acceptance, closed):
        advance(p, "org", tid, "dispatch", "pending")
    advance(p, "owner", adjustment, "adjust", "adjustment", due="2026-12-15T10:00", reason="合成调整")
    for tid in (blocked, acceptance, closed):
        advance(p, "owner", tid, "accept", "active")
    advance(p, "owner", blocked, "blocked", "blocked", reason="待补资料", helper_id=p.ids["review"])
    for tid in (acceptance, closed):
        advance(p, "owner", tid, "complete", "acceptance", reason="已提交")
    advance(p, "review", closed, "pass", "done")
    with transaction(p.url,write=True) as connection:
        connection.execute("UPDATE meeting_task SET due = date_trunc('hour', now() AT TIME ZONE 'Asia/Shanghai') "
                           "+ CASE WHEN id=%s THEN interval '2 hours' ELSE interval '-1 day' END", (pending,))
    for actor, expected in {
        "org": {adjustment: ["approve"], shared: ["dispatch"]},
        "manager": {adjustment: ["approve"], shared: ["dispatch"]},
        "owner": {pending: ["accept", "due_soon"], blocked: ["overdue"]},
        "review": {blocked: ["help"], acceptance: ["pass"]},
    }.items():
        view = p.clients[actor].get(BASE+"/overview").json()
        ledger = p.clients[actor].get(BASE).json()
        assert view["tasks"] == ledger["tasks"]
        if actor in ("org", "manager"):
            assert shared in [t["id"] for t in view["tasks"]]
        else:
            assert shared not in str(view)
        assert (view["issued"], view["closed"], set(view["risks"])) == (5, 1, {blocked, acceptance, adjustment})
        assert view["mine"] == expected
        assert view["recent"] == [p.mid] and view["meetings"][0]["cue_count"] == 2
    assert_denied(p,"other","GET",BASE+"/overview")
    from datetime import datetime, timedelta
    cutoff = datetime(2026, 12, 2, 16, 0)
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE meeting_task SET due=%s WHERE id=%s",(cutoff,pending))
    for delta, reason in [(-1, "due_soon"), (0, "overdue"), (1, "overdue")]:
        instant = cutoff + timedelta(microseconds=delta)
        monkeypatch.setattr("api.meetings.local_time", lambda cur: instant)
        view = p.clients["owner"].get(BASE+"/overview").json()
        assert view["as_of"] == instant.isoformat()
        assert (pending in view["risks"]) == (delta >= 0)
        assert view["mine"][pending] == ["accept", reason]


def test_meeting_output_counts_only_visible_tasks(pilot):
    p=pilot
    from datetime import date
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE meeting SET date=%s WHERE id=%s",(date.today(),p.mid))
    tid=draft(p,mode="direct",review=False)
    advance(p,"org",tid,"dispatch","active")
    def reports():
        return {role:p.clients[role].get(BASE+"/analytics/meetings").json()["meetings"]
                for role in ("owner","org","manager")}
    before=reports()
    draft(p,title="只新增这一条草稿")
    after=reports()
    assert after["owner"]==before["owner"]
    for role in before:
        row,=before[role]
        assert (row["issued"],row["output"])==(1,1)
        assert after[role]==[{**row,"output":1 if role=="owner" else 2}]


def test_meeting_state_matrix(pilot):
    p=pilot
    tid=draft(p)
    advance(p,"org",tid,"dispatch","pending")
    assert p.clients["org"].delete(BASE+"/records/"+p.mid).status_code==422
    advance(p,"owner",tid,"adjust","adjustment",due="2026-12-14T11:00",reason="需要复核")
    advance(p,"org",tid,"retain","pending",reason="保留原期")
    advance(p,"owner",tid,"adjust","adjustment",due="2026-12-14T11:00",reason="需要复核")
    assert advance(p,"org",tid,"approve","pending")["due"].startswith("2026-12-14T11:00")
    advance(p,"owner",tid,"accept","active")
    assert act(p,"owner",tid,"accept").status_code==422
    advance(p,"owner",tid,"blocked","blocked",reason="待资料",helper_id=p.ids["observer"])
    advance(p,"owner",tid,"progress","active",reason="已收到")
    advance(p,"owner",tid,"progress","active",reason="复核中")
    advance(p,"owner",tid,"complete","acceptance",reason="提交")
    assert act(p,"review",tid,"return",reason=" ").status_code==422
    advance(p,"review",tid,"return","active",reason="补充依据")
    advance(p,"owner",tid,"blocked","blocked",reason="待复核")
    advance(p,"owner",tid,"complete","acceptance",reason="复核完毕")
    advance(p,"review",tid,"pass","done")
    assert act(p,"manager",tid,"reopen").status_code==422
    advance(p,"manager",tid,"reopen","active",reason="发现新问题")
    other=draft(p,"direct",False)
    advance(p,"org",other,"dispatch","active")
    advance(p,"owner",other,"complete","done",reason="完成")
    advance(p,"owner",other,"correct_blocked","blocked",reason="更正")
    advance(p,"owner",other,"complete","done",reason="完成")
    advance(p,"owner",other,"correct_progress","active",reason="补录")
    advance(p,"org",other,"reassign","active",owner_id=p.ids["second"])
    pending=draft(p)
    advance(p,"org",pending,"dispatch","pending")
    advance(p,"org",pending,"reassign","pending",owner_id=p.ids["org"])
    advance(p,"org",pending,"accept","active")
    advance(p,"org",pending,"blocked","blocked",reason="资料不全")
    advance(p,"second",pending,"reassign","pending",owner_id=p.ids["owner"])


def assert_denied(p,actor,method,path,**kwargs):
    with transaction(p.url) as c:
        before=c.execute("SELECT count(*) FROM authorization_audit_events WHERE action='meetings.denied'").fetchone()[0]
    response=p.clients[actor].request(method,path,**kwargs)
    assert response.status_code==403,(actor,method,path,response.text)
    with transaction(p.url) as c:
        assert c.execute("SELECT count(*) FROM authorization_audit_events WHERE action='meetings.denied'").fetchone()[0]==before+1
        assert c.execute("SELECT actor_user_id,target_id FROM authorization_audit_events WHERE action='meetings.denied' ORDER BY _order DESC LIMIT 1").fetchone()==(p.ids[actor],path)


def test_meeting_authorization_and_audit(pilot):
    p=pilot
    org=p.clients["org"]
    tid=draft(p)
    endpoint=BASE+"/tasks/"+tid
    fields={"title":"越权","version":1}
    for actor in ["owner","review","observer"]:
        assert_denied(p,actor,"GET",endpoint)
        assert_denied(p,actor,"PUT",BASE+"/drafts/"+tid,json=fields)
        assert_denied(p,actor,"DELETE",BASE+"/drafts/"+tid,json={"version":1})
        assert_denied(p,actor,"POST",BASE+"/records/"+p.mid+"/drafts",json={"title":"越权","cue_seq":1})
        assert_denied(p,actor,"POST",BASE+"/drafts/dispatch",json={"items":[{"id":tid,"version":1}]})
    assert_denied(p,"other","GET",BASE)
    assert_denied(p,"other","POST",BASE+"/drafts/dispatch",json={"items":[{"id":tid,"version":1}]})
    assert_denied(p,"org","PUT",BASE+"/drafts/"+tid,json={**fields,"owner_id":p.ids["owner"],"reviewer_id":p.ids["owner"]})
    advance(p,"org",tid,"dispatch","pending")
    for actor in ["org","review","manager","observer"]:
        for action in ["accept","adjust","progress","blocked","complete"]:
            assert_denied(p,actor,"POST",endpoint+"/transition",json={"version":2,"action":action})
    for actor in ["owner","review","observer"]:
        for action in ["approve","retain","reassign"]:
            assert_denied(p,actor,"POST",endpoint+"/transition",json={"version":2,"action":action})
    advance(p,"owner",tid,"accept","active")
    advance(p,"owner",tid,"complete","acceptance",reason="就绪")
    for actor in ["org","owner","observer","manager"]:
        for action in ["pass","return"]:
            assert_denied(p,actor,"POST",endpoint+"/transition",json={"version":4,"action":action})
    for actor in ["review","owner"]:
        p.store.update_user(p.ids[actor],disabled_workbenches=["meetings"])
        assert p.clients[actor].post("/api/login",json={"username":"pilot-"+actor,"password":p.password}).is_success
        assert "meetings" not in [i["id"] for i in p.clients[actor].get("/api/workbenches").json()]
        assert_denied(p,actor,"GET",endpoint)
        assert_denied(p,actor,"POST",endpoint+"/transition",json={"version":4,"action":"pass"})
        p.store.update_user(p.ids[actor],disabled_workbenches=[])
        assert p.clients[actor].post("/api/login",json={"username":"pilot-"+actor,"password":p.password}).is_success
        assert p.clients[actor].get("/api/me").json()["scope_levels"]["meetings"]==2
    advance(p,"review",tid,"pass","done")
    for actor in ["org","owner","review","observer"]:
        assert_denied(p,actor,"POST",endpoint+"/transition",json={"version":5,"action":"reopen","reason":"更正"})
    with transaction(p.url,write=True) as c:
        c.execute("INSERT INTO meeting_project VALUES ('other','第二合成项目')")
        c.execute("UPDATE meeting SET project_id='other' WHERE id=%s",(p.mid,))
    assert_denied(p,"org","GET",BASE+"/records/"+p.mid)
    assert_denied(p,"manager","POST",endpoint+"/transition",json={"version":5,"action":"reopen","reason":"越界"})
    p.store.update_user(p.ids["owner"],is_active=False)
    assert p.clients["owner"].get(endpoint).status_code==401
    admin_id=p.store.create_user(username="pilot-admin",display_name="合成管理员",password=p.password,
                                 department=None,is_system_admin=True,scope_levels={"meetings":2})["id"]
    admin=p.clients["other"]
    assert admin.post("/api/login",json={"username":"pilot-admin","password":p.password}).is_success
    assert admin.patch("/api/users/"+admin_id,json={"scope_levels":{"meetings":4}}).status_code==422
    saved = admin.patch("/api/users/"+admin_id, json={"scope_levels":{"library":2}})
    assert saved.is_success, saved.text
    assert saved.json()["scope_levels"]["meetings"] == 2


@pytest.mark.parametrize("owner", ["org", "manager"])
def test_adjustment_requires_another_organizer(pilot, owner):
    p = pilot
    tid = draft(p)
    endpoint = BASE + "/tasks/" + tid
    advance(p, "org", tid, "dispatch", "pending")
    advance(p, owner, tid, "reassign", "pending", owner_id=p.ids[owner])
    proposed = "2026-12-14T11:00"
    for decision, destination in [("retain", "pending"), ("approve", "pending")]:
        advance(p, owner, tid, "adjust", "adjustment", due=proposed, reason="调整截止时间")
        before = p.clients[owner].get(endpoint).json()
        assert {"approve", "retain"}.isdisjoint(before["actions"])
        for action in ("approve", "retain"):
            assert_denied(p, owner, "POST", endpoint + "/transition",
                          json={"action":action, "version":before["version"], "reason":"负责人自审"})
            assert p.clients[owner].get(endpoint).json() == before
        assert {"approve", "retain"} <= set(p.clients["second"].get(endpoint).json()["actions"])
        after = advance(p, "second", tid, decision, destination, reason="独立复核")
        assert after["due"] == (before["due"] if decision == "retain" else before["proposed_due"])
        assert after["proposed_due"] is None
    advance(p, owner, tid, "accept", "active")
    advance(p, owner, tid, "progress", "active", reason="继续执行")


@pytest.mark.parametrize("with_draft", [False, True])
def test_meeting_deletion_records_one_actor(pilot, with_draft):
    p = pilot
    if with_draft:
        draft(p)
    endpoint = BASE + "/records/" + p.mid
    assert_denied(p, "observer", "DELETE", endpoint)
    assert p.clients["observer"].get(endpoint).is_success
    assert p.clients["second"].delete(endpoint).is_success
    assert p.clients["org"].delete(endpoint).status_code == 404
    with transaction(p.url) as db:
        assert db.execute("SELECT deleted_at IS NOT NULL FROM meeting WHERE id=%s", (p.mid,)).fetchone() == (True,)
        assert db.execute("""SELECT actor_user_id FROM authorization_audit_events
            WHERE action='meetings.deleted' AND target_type='meeting' AND target_id=%s""",
            (p.mid,)).fetchall() == [(p.ids["second"],)]


def test_meeting_deletion_rolls_back_with_audit(pilot, monkeypatch):
    from api.authorization import AuthorizationStore

    audit = AuthorizationStore.audit
    def fail_after_audit(store, action, **kwargs):
        audit(store, action, **kwargs)
        if action == "meetings.deleted":
            raise RuntimeError("synthetic deletion failure")

    monkeypatch.setattr(AuthorizationStore, "audit", fail_after_audit)
    endpoint = BASE + "/records/" + pilot.mid
    with pytest.raises(RuntimeError, match="synthetic deletion failure"):
        pilot.clients["org"].delete(endpoint)
    assert pilot.clients["org"].get(endpoint).is_success
    with transaction(pilot.url) as db:
        assert db.execute("""SELECT count(*) FROM authorization_audit_events
            WHERE action='meetings.deleted' AND target_type='meeting' AND target_id=%s""", (pilot.mid,)).fetchone() == (0,)


def test_meeting_dispatch_rollback_and_soft_delete(pilot):
    p=pilot
    client=p.clients["org"]
    a,b=draft(p),draft(p)
    edit=client.put(BASE+"/drafts/"+b,json={"version":1,"title":"先存","owner_id":p.ids["owner"],"due":"2026-12-09T17:00"})
    assert edit.is_success
    result=client.post(BASE+"/drafts/dispatch",json={"items":[{"id":a,"version":1},{"id":b,"version":1}]})
    assert result.status_code==409
    for tid,version in ((a,1),(b,2)):
        row=client.get(BASE+"/tasks/"+tid).json()
        assert row["version"]==version and row["status"]=="draft" and all(e["kind"]!="dispatch" for e in row["history"])
    assert client.get(BASE+"/tasks/"+b).json()["title"]=="先存"
    assert client.request("DELETE",BASE+"/drafts/"+b,json={"version":1}).status_code==409
    assert client.request("DELETE",BASE+"/drafts/"+b,json={"version":2}).is_success
    assert client.post(BASE+"/drafts/dispatch",json={"items":[{"id":a,"version":1},{"id":b,"version":2}]}).status_code==409
    assert client.get(BASE+"/tasks/"+a).json()["version"]==1
    assert b not in [item["id"] for item in client.get(BASE).json()["tasks"]]
    assert client.get(BASE+"/records/"+p.mid+"/audio").status_code==404
    assert client.get(BASE+"/records/"+p.mid).json()["cues"][1]["words"]=="复核结果"
    with transaction(p.url) as conn:
        from api.operations import _table_evidence
        assert _table_evidence(conn)["meeting_task_event"]["count"]==4
    assert client.delete(BASE+"/records/"+p.mid).is_success
    assert client.get(BASE+"/records/"+p.mid).status_code==404
    with transaction(p.url) as conn:
        assert conn.execute("SELECT kind FROM meeting_task_event WHERE task_id=%s ORDER BY id DESC LIMIT 1",(b,)).fetchone()[0]=="delete"
    for sql in ("UPDATE meeting_task_event SET kind='edit'","DELETE FROM meeting_task_event"):
        with pytest.raises(psycopg.Error),transaction(p.url,write=True) as conn:
            conn.execute(sql)


def test_browser_meeting_actual_consumers(pilot):
    import os
    import socket
    import subprocess
    from threading import Thread
    from time import monotonic, sleep
    import uvicorn
    with socket.socket() as listener:
        listener.bind(("127.0.0.1",0)); listener.listen()
        server=uvicorn.Server(uvicorn.Config(pilot.app,log_level="error",lifespan="off"))
        thread=Thread(target=lambda:server.run(sockets=[listener]),daemon=True)
        thread.start()
        try:
            deadline=monotonic()+10
            while not server.started and thread.is_alive() and monotonic()<deadline:
                sleep(.02)
            assert server.started
            subprocess.run(["node","scripts/check-meetings.mjs"],check=True,timeout=150,env={**os.environ,
                "MEETING_TEST_ORIGIN":f"http://127.0.0.1:{listener.getsockname()[1]}",
                "MEETING_TEST_PASSWORD":pilot.password})
        finally:
            server.should_exit=True
            thread.join(10)


def seed_analytics_cases(url, ids, day):
    """Six synthetic timelines in Shanghai wall time; all changes happen after the meetings."""
    from datetime import datetime, time, timedelta
    from zoneinfo import ZoneInfo
    from psycopg.types.json import Jsonb
    zone = ZoneInfo("Asia/Shanghai")
    morning = datetime.combine(day, time(8), zone)
    due = morning.replace(hour=17, tzinfo=None)
    owner, second, reviewer = (ids[key] for key in ("owner","second","review"))
    # Sequence, local hour, resulting status. At 17:00 local the first case is exactly on time.
    scenarios = [
        ("直接派发", "a", False, [("dispatch",9,"active"),("complete",17,"done")]),
        ("批准改期", "a", False, [("dispatch",8,"pending"),("adjust",9,"adjustment"),("approve",10,"active"),("complete",18,"done")]),
        ("退回再关闭", "b", True, [("dispatch",8,"pending"),("accept",10,"active"),("complete",11,"acceptance"),("return",12,"active"),("complete",17,"acceptance"),("pass",18,"done")]),
        ("改派截断", "b", True, [("dispatch",8,"active"),("complete",9,"acceptance"),("return",10,"active"),("blocked",11,"blocked"),("reassign",14,"active"),("complete",15,"acceptance"),("pass",16,"done")]),
        ("更正受阻", "c", False, [("dispatch",8,"active"),("complete",10,"done"),("correct_blocked",11,"blocked"),("progress",13,"active"),("complete",16,"done")]),
        ("缺基准", "c", False, [("dispatch",9,"active"),("complete",12,"done")]),
    ]
    with transaction(url,write=True) as db:
        for i,(suffix,title) in enumerate([("a","需求澄清会"),("b","交付评审会"),("c","验收复盘会")]):
            mid="b2-"+suffix
            db.execute("INSERT INTO meeting(id,project_id,title,date,source) VALUES (%s,'pilot',%s,%s,'text')",
                       (mid,title+"（合成）",day-timedelta(days=2-i)))
            db.execute("INSERT INTO meeting_cue(meeting_id,seq,speaker_label,words) VALUES (%s,1,'合成成员','逐项核对里程碑')",(mid,))
        for name,suffix,review,steps in scenarios:
            mid,tid="b2-"+suffix, "b2-"+name
            adjusted=name=="批准改期"
            current=second if name=="改派截断" else owner
            db.execute("""INSERT INTO meeting_task(id,meeting_id,title,owner_id,due,mode,reviewer_id,status,cue_meeting_id,cue_seq,initial_due,initial_owner_id)
                VALUES(%s,%s,%s,%s,%s,%s,%s,'done',%s,1,%s,%s)""",
                (tid,mid,name,current,due+timedelta(hours=3) if adjusted else due,
                 "confirm" if steps[0][2]=="pending" else "direct",reviewer if review else None,mid,None if name=="缺基准" else due,owner))
            if name!="缺基准":
                db.execute("INSERT INTO meeting_task_event(task_id,actor_id,kind,at,payload) VALUES(%s,%s,'create',%s,%s)",
                           (tid,ids["org"],morning-timedelta(hours=1),Jsonb({"owner_id":owner,"due":due.isoformat(),"title":name})))
            actor_owner=owner
            for kind,hour,status in steps:
                payload={"status":status}
                actor=actor_owner
                if kind=="adjust":payload["due"]=(due+timedelta(hours=3)).isoformat()
                if kind=="reassign":
                    actor_owner=second
                    payload["owner_id"]=second
                if kind in ("approve","reassign","dispatch"):actor=ids["org"]
                if kind in ("pass","return"):actor=reviewer
                db.execute("INSERT INTO meeting_task_event(task_id,actor_id,kind,at,payload) VALUES(%s,%s,%s,%s,%s)",
                           (tid,actor,kind,morning.replace(hour=hour),Jsonb(payload)))


def test_meeting_analytics_six_histories(pilot):
    from datetime import date,timedelta
    p=pilot
    day=date.today()-timedelta(days=8)
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE meeting SET date=%s WHERE id=%s",(day-timedelta(days=30),p.mid))
    seed_analytics_cases(p.url,p.ids,day)
    q={"from":str(day-timedelta(days=2)),"to":str(day)}
    base=BASE+"/analytics/"
    def get(role,route,params=q):
        response=p.clients[role].get(base+route,params=params)
        assert response.is_success,response.text
        return response.json()
    project=get("owner","tasks")
    result=project["project"]
    assert (result["issued"],result["closed"],result["eligible"],result["on_time"],result["missing"])==(6,6,5,3,1)
    assert (result["returns"],result["adjustments"],result["approvals"],result["reassignments"],result["blocked_seconds"])==(2,1,1,1,5*3600)
    assert (result["first_pass"],result["reviewed"])==(0,2)
    rows={r["title"]:r for r in project["tasks"]}
    assert {k:v["on_time"] for k,v in rows.items()}=={"直接派发":True,"批准改期":False,"退回再关闭":False,"更正受阻":True,"缺基准":None}
    assert rows["批准改期"]["initial_due"]<rows["批准改期"]["due"]
    assert project["me"]["returns"]==2 and project["me"]["blocked_seconds"]==5*3600
    assert all(k not in str(project) for k in (p.ids["review"],p.ids["second"],"改派截断"))
    for role in ("org","manager"):
        people={r["id"]:r for r in get(role,"tasks/people")["people"]}
        assert people[p.ids["owner"]]["returns"]==2
        assert people[p.ids["second"]]["returns"]==people[p.ids["second"]]["blocked_seconds"]==0
    assert_denied(p,"owner","GET",base+"tasks/people")
    assert_denied(p,"other","GET",base+"meetings")
    meetings=get("owner","meetings")
    assert meetings["previous"]["id"]=="b2-b"
    assert get("owner","meetings",{"from":day,"to":day})["previous"]["id"]=="b2-b"
    by_id={m["id"]:m for m in meetings["meetings"]}
    assert by_id["b2-b"]["response_seconds"]==7200 and by_id["b2-b"]["responses"]==1
    assert (by_id["b2-a"]["on_time"],by_id["b2-b"]["on_time"],by_id["b2-c"]["on_time"])==(1,1,1)
    assert get("owner","tasks",{"from":day-timedelta(days=20),"to":day-timedelta(days=19)})["project"]["issued"]==0
    for route in ("tasks","tasks/people","meetings"):
        for start,end in ((day,day-timedelta(days=1)),(day-timedelta(days=366),day)):
            assert p.clients["org"].get(base+route,params={"from":start,"to":end}).status_code==422
    tid=draft(p,mode="direct",review=False)
    advance(p,"org",tid,"dispatch","active")
    advance(p,"org",tid,"reassign","active",owner_id=p.ids["second"],due="2026-12-20T08:00")
    task=p.clients["org"].get(BASE+"/tasks/"+tid).json()
    assert task["initial_due"]=="2026-12-08T17:00:00" and task["initial_owner_id"]==p.ids["owner"]



def test_meeting_legacy_dispatch_snapshot(pg_targets):
    script=(Path(__file__).parents[1]/"api/migrations/postgresql/0058_meeting_dispatch_baseline.sql").read_text(encoding="utf-8")
    with transaction(pg_targets[1],write=True) as db:
        # Shadow all three relations to execute the unmodified upgrade against pre-0056 shapes.
        db.execute("CREATE TEMP TABLE identity_users (id text PRIMARY KEY)")
        db.execute("CREATE TEMP TABLE meeting_task (id text PRIMARY KEY, due timestamp)")
        db.execute("CREATE TEMP TABLE meeting_task_event (id bigint, task_id text, kind text, payload jsonb)")
        db.execute("INSERT INTO identity_users VALUES ('first'),('last')")
        db.execute("""INSERT INTO meeting_task VALUES ('edited','2030-01-01'),('direct','2030-01-01'),('missing','2030-01-01'),('draft','2030-01-01')""")
        db.execute("""INSERT INTO meeting_task_event VALUES
          (4,'edited','dispatch','{}'),(1,'edited','create','{"due":"2026-01-01","owner_id":"first"}'),
          (3,'edited','edit','{"due":"2026-01-03","owner_id":"last"}'),(2,'edited','edit','{"due":"2026-01-02","owner_id":"first"}'),
          (5,'edited','reassign','{"due":"2028-01-01","owner_id":"first"}'),
          (6,'direct','create','{"due":"2026-02-01","owner_id":"first"}'),(7,'direct','dispatch','{}'),
          (8,'missing','dispatch','{}'),(9,'draft','create','{"due":"2026-03-01","owner_id":"last"}')""")
        db.execute(script)
        assert db.execute("SELECT id,initial_due::date::text,initial_owner_id FROM meeting_task ORDER BY id").fetchall()==[
            ("direct","2026-02-01","first"),("draft",None,None),("edited","2026-01-03","last"),("missing",None,None)]



def test_meeting_analytics_project_boundary_and_reopened_clock(pilot):
    from datetime import date, datetime, time, timedelta
    from zoneinfo import ZoneInfo
    from psycopg.types.json import Jsonb
    p=pilot
    day=date.today()-timedelta(days=12)
    zone=ZoneInfo("Asia/Shanghai")
    start=datetime.combine(day,time(10),zone)
    with transaction(p.url,write=True) as db:
        db.execute("INSERT INTO meeting_project VALUES ('outside','其他合成项目')")
        for project in ("pilot","outside"):
            db.execute("INSERT INTO meeting(id,project_id,title,date,source) VALUES (%s,%s,%s,%s,'text')",
                       (project,project,project,day))
            db.execute("INSERT INTO meeting_cue(meeting_id,seq,speaker_label,words) VALUES(%s,1,'测试','样本')",(project,))
            db.execute("""INSERT INTO meeting_task(id,meeting_id,title,owner_id,due,mode,status,cue_meeting_id,cue_seq,
                initial_due,initial_owner_id) VALUES(%s,%s,%s,%s,%s,'direct','blocked',%s,1,%s,%s)""",
                       (project,project,project,p.ids["owner"],start.replace(tzinfo=None),project,start.replace(tzinfo=None),p.ids["owner"]))
            for i,(kind,status) in enumerate([("dispatch","active"),("complete","done"),("correct_blocked","blocked")]):
                db.execute("INSERT INTO meeting_task_event(task_id,actor_id,kind,payload,at) VALUES(%s,%s,%s,%s,%s)",
                           (project,p.ids["owner"],kind,Jsonb({"status":status}),start+timedelta(hours=i)))
    for route in ("tasks","tasks/people","meetings"):
        resp=p.clients["org"].get(BASE+"/analytics/"+route,params={"from":day,"to":day})
        assert resp.is_success and "outside" not in resp.text
        if route=="tasks":
            s=resp.json()["project"]
            assert (s["issued"],s["closed"],s["eligible"],s["blocked"],s["blocked_seconds"])==(1,0,0,1,12*3600)


def test_participant_scope_and_optional_sources(pilot):
    p=pilot
    org=p.clients["org"]
    actor=p.clients["other"]
    path=BASE+"/records/"+p.mid+"/drafts/batch"
    items=[{"title":"准备清单","owner_id":p.ids["other"],"cue_seq":1},{"title":"登记反馈","owner_id":p.ids["other"]}]
    before=len(org.get(BASE).json()["tasks"])
    bad=org.post(path,json={"items":[items[0],{**items[1],"cue_seq":999}]})
    assert bad.status_code==422 and "第 2 行" in bad.text
    assert len(org.get(BASE).json()["tasks"])==before
    response=org.post(path,json={"items":items})
    assert response.is_success,response.text
    ids=[r["id"] for r in response.json()["items"]]
    assert actor.get(BASE+"/mine").json()["tasks"]==[]
    assert org.post(BASE+"/drafts/dispatch",json=response.json()).is_success
    mine=actor.get(BASE+"/mine").json()["tasks"]
    assert {r["quote"] for r in mine}=={"落实交付",None}
    row=actor.get(BASE+"/tasks/"+ids[0]).json()
    assert row["due"]=="2026-12-06T18:00:00" and row["mode"]=="direct"
    assert not {"meeting_id","history","owner_id","reviewer_id"} & row.keys()
    for path in ("","/overview","/records/"+p.mid,"/records/"+p.mid+"/audio","/analytics/tasks","/analytics/tasks/people","/analytics/meetings","/briefings"):
        assert_denied(p,"other","GET",BASE+path)
    bid=org.get(BASE+"/briefings").json()["current_briefing_id"]
    assert_denied(p,"other","GET",BASE+"/briefings/"+bid+"/evidence/0")
    foreign=draft(p,mode="direct")
    advance(p,"org",foreign,"dispatch","active")
    assert_denied(p,"other","GET",BASE+"/tasks/"+foreign)
    assert act(p,"other",ids[0],"complete").is_success
    assert act(p,"other",ids[0],"correct_blocked",reason="需协助").is_success
    assert act(p,"other",ids[0],"reschedule",due="2026-12-11T18:00",reason="待补资料").is_success
    restored=advance(p,"org",ids[0],"approve","blocked")
    assert restored["initial_due"]=="2026-12-06T18:00:00"
    advance(p,"org",ids[0],"reassign","active",owner_id=p.ids["owner"])
    assert_denied(p,"other","GET",BASE+"/tasks/"+ids[0])
    assert all(n["task_id"]==ids[1] for n in actor.get(BASE+"/notifications").json()["notifications"])
    with transaction(p.url,write=True) as db:
        db.execute("UPDATE identity_users SET disabled_workbenches=ARRAY['sales'] WHERE id=%s",(p.ids["other"],))
    assert_denied(p,"other","GET",BASE+"/mine")
