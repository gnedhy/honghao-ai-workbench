"""Business provenance follows runs and selected artifacts; revocation never deletes data."""
from api.authorization import AuthorizationStore
from api.research_access import ResearchAccess


def access(db, actor, scope):
    return _accesses(db,actor,(scope,))[scope]


def _accesses(db,actor,scopes):
    from api.database import WorkspaceAccessError
    row=db.execute('SELECT is_active,access_level,(ai_enabled=1 OR (access_level=5 AND NOT admin_ai_customized)),disabled_workbenches FROM identity_users WHERE id=%s',(actor,)).fetchone()
    levels=dict(db.execute('SELECT scope_id,access_level FROM identity_user_scopes WHERE user_id=%s',(actor,)))
    if not row or not row[0] or not row[2] or any(not AuthorizationStore.can_access_workbench(row[1]==5,levels,scope,row[3]) for scope in scopes):
        raise WorkspaceAccessError('业务来源权限已失效，相关历史回答与报告暂不可访问')
    research=ResearchAccess(db,actor) if 'research' in scopes else None
    return {scope:{'admin':row[1]==5,'departments':sorted(research.departments) if scope=='research' and research and not research.admin else []} for scope in scopes}


def allowed(db,actor,rows):
    from api.database import WorkspaceAccessError
    if not rows:return True
    try:
        current=_accesses(db,actor,{scope for scope,_ in rows})
        for scope,required in rows:
            now=current[scope]
            if not now['admin'] and (required['admin'] or not set(required['departments'])<=set(now['departments'])):
                return False
    except WorkspaceAccessError:
        return False
    return True


def visible_conversations(db,actor,ids):
    rows=db.execute('''SELECT DISTINCT r.conversation_id,q.scope,q.access FROM ai_business_sources s
        JOIN ai_business_queries q ON q.id=s.query_id JOIN task_runs r ON r.id=s.run_id
        WHERE r.conversation_id=ANY(%s) AND r.owner_id=%s''',(list(ids),actor)).fetchall()
    grouped={}
    for conversation,scope,required in rows: grouped.setdefault(conversation,[]).append((scope,required))
    hidden = set()
    layout = db.execute("SELECT DISTINCT conversation_id FROM task_runs WHERE owner_id=%s AND conversation_id=ANY(%s) AND native_sources ? 'files'",(actor,list(ids))).fetchall()
    if layout and not library_authorized(db,actor):
        hidden.update(row[0] for row in layout)
    return {key for key in ids if key not in hidden and allowed(db,actor,grouped.get(key,[]))}


def library_authorized(db,actor):
    row=db.execute("""SELECT u.is_active=1 AND (u.access_level=5 AND NOT u.admin_ai_customized OR
        u.ai_enabled=1 AND EXISTS(SELECT 1 FROM identity_user_scopes s WHERE s.user_id=u.id AND s.scope_id='library' AND s.access_level>=2))
        FROM identity_users u WHERE u.id=%s""",(actor,)).fetchone()
    return bool(row and row[0])


def require_conversation(db,actor,conversation):
    from api.database import WorkspaceAccessError
    if conversation not in visible_conversations(db,actor,[conversation]):
        raise WorkspaceAccessError('业务来源权限已失效，相关历史回答与报告暂不可访问')


def require_run(db,actor,run):
    from api.database import WorkspaceAccessError
    rows=db.execute('''SELECT q.scope,q.access FROM ai_business_sources s
        JOIN ai_business_queries q ON q.id=s.query_id WHERE s.run_id=%s AND q.owner_id=%s''',(run,actor)).fetchall()
    if not allowed(db,actor,rows): raise WorkspaceAccessError('业务来源权限已失效，相关历史回答与报告暂不可访问')


def require_file(db,actor,file):
    from api.database import WorkspaceAccessError
    rows=db.execute('''SELECT q.scope,q.access FROM ai_business_file_sources s
        JOIN ai_business_queries q ON q.id=s.query_id WHERE s.file_id=%s AND q.owner_id=%s''',(file,actor)).fetchall()
    if not allowed(db,actor,rows): raise WorkspaceAccessError('业务来源权限已失效，相关历史回答与报告暂不可访问')


def inherit(db,actor,run,conversation,file_ids):
    db.execute('''INSERT INTO ai_business_sources(run_id,query_id)
        SELECT DISTINCT %s,s.query_id FROM ai_business_sources s JOIN task_runs r ON r.id=s.run_id
        WHERE r.owner_id=%s AND r.conversation_id=%s
        UNION SELECT %s,s.query_id FROM ai_business_file_sources s JOIN workspace_files f ON f.id=s.file_id
        WHERE f.owner_id=%s AND f.id=ANY(%s) ON CONFLICT DO NOTHING''',
        (run,actor,conversation,run,actor,list(file_ids)))
    require_run(db,actor,run)


def has_sources(db,run):
    return bool(db.execute('SELECT 1 FROM ai_business_sources WHERE run_id=%s LIMIT 1',(run,)).fetchone())
