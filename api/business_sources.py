"""Business provenance follows runs and selected artifacts; revocation never deletes data."""
import re

from api.authorization import AuthorizationStore, can_use_mcp_service
from api.identity import AI_SCOPES
from api.research_access import ResearchAccess


def access(db, actor, scope):
    return _accesses(db,actor,(scope,))[scope]


def _accesses(db,actor,scopes):
    from api.database import WorkspaceAccessError
    row=db.execute('SELECT is_active,access_level,(ai_enabled=1 OR (access_level=5 AND NOT admin_ai_customized)),disabled_workbenches,admin_ai_customized FROM identity_users WHERE id=%s',(actor,)).fetchone()
    levels=dict(db.execute('SELECT scope_id,access_level FROM identity_user_scopes WHERE user_id=%s',(actor,)))
    if row and row[1] == 5 and not row[4]:
        levels.update(dict.fromkeys(AI_SCOPES, 2))
    def granted(scope):
        if scope in ('crm', 'mes'):
            return can_use_mcp_service(levels, scope)
        return AuthorizationStore.can_access_workbench(row[1]==5, levels, scope, row[3])
    if not row or not row[0] or not row[2] or not all(granted(scope) for scope in scopes):
        raise WorkspaceAccessError('业务来源权限已失效，相关历史回答与报告暂不可访问')
    research=ResearchAccess(db,actor) if 'research' in scopes else None
    # AI成果共享 reads only the public submitter view, so its evidence depends on workbench access alone.
    return {scope:{'admin':row[1]==5 and scope!='airesults','departments':sorted(research.departments) if scope=='research' and research and not research.admin else []} for scope in scopes}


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


def copy_reply_sources(db, source, destination):
    """Bind the work draft to the source permissions before any task run exists."""
    run = source['run_id']
    if run and not db.execute("SELECT 1 FROM task_runs WHERE id=%s AND status='completed'", (run,)).fetchone():
        from api.database import WorkspaceConflictError
        raise WorkspaceConflictError('请选择已完成的聊天回复')
    conversation = source['conversation_id']
    rows = db.execute("""SELECT m.role,m.content,COALESCE(m.run_id,r.id)
        FROM conversation_messages m LEFT JOIN task_runs r ON r.input_message_id=m.id AND r.context_id IS NOT NULL
        WHERE m.conversation_id=%s AND m._order<=%s AND m.role IN ('user','assistant')
        ORDER BY m._order""", (conversation, source['_order'])).fetchall()
    sections = []
    runs = set()
    for role, content, run_id in rows:
        if run_id:
            runs.add(run_id)
        if role == 'user':
            content = re.sub(r'^当前工作台：(原料价格管理|产品成本计算|产品报价管理) / [^\r\n]+\r?\n\r?\n(?=\S)', '', content)
        sections.append(('## 用户' if role == 'user' else '## 助手') + '\n\n' + content)
    from api.reply_handoff import current_summary, needs_preparation
    summary = current_summary(source)
    if not summary and needs_preparation(sum(len(content.encode()) for _, content, _ in rows)):
        from api.database import WorkspaceConflictError
        raise WorkspaceConflictError('请先完成来源对话压缩')
    if summary:
        # Same turn boundary as Database.reply_history, including orphan replies.
        turns = sum(role == 'user' or i == 0 or rows[i-1][0] != 'user'
                    for i, (role, _, _) in enumerate(rows))
        summary = f'来源范围：截至第 {turns} 轮所选回复。\n\n{summary}'
    db.execute("INSERT INTO ai_reply_work_contexts(conversation_id,markdown,summary) VALUES (%s,%s,%s)",
               (destination, '\n\n'.join(sections), summary))
    db.execute("""INSERT INTO ai_reply_work_sources(conversation_id,query_id)
        SELECT %s,query_id FROM ai_business_sources WHERE run_id=ANY(%s)
        UNION SELECT %s,query_id FROM ai_reply_work_sources WHERE conversation_id=%s AND query_id IS NOT NULL""",
        (destination,list(runs),destination,conversation))
    db.execute("""INSERT INTO ai_reply_work_sources(conversation_id)
        SELECT %s WHERE EXISTS(SELECT 1 FROM task_runs WHERE id=ANY(%s)
            AND (native_sources ? 'files' OR jsonb_array_length(file_snapshot)>0))
        OR EXISTS(SELECT 1 FROM ai_reply_work_sources WHERE conversation_id=%s AND query_id IS NULL)""",
        (destination,list(runs),conversation))


def visible_conversations(db,actor,ids):
    rows=db.execute('''SELECT DISTINCT r.conversation_id,q.scope,q.access FROM ai_business_sources s
        JOIN ai_business_queries q ON q.id=s.query_id JOIN task_runs r ON r.id=s.run_id
        WHERE r.conversation_id=ANY(%s) AND r.owner_id=%s
        UNION SELECT s.conversation_id,q.scope,q.access FROM ai_reply_work_sources s
        JOIN ai_business_queries q ON q.id=s.query_id WHERE s.conversation_id=ANY(%s) AND q.owner_id=%s''',(list(ids),actor,list(ids),actor)).fetchall()
    grouped={}
    for conversation,scope,required in rows: grouped.setdefault(conversation,[]).append((scope,required))
    hidden = set()
    layout = db.execute("SELECT DISTINCT conversation_id FROM task_runs WHERE owner_id=%s AND conversation_id=ANY(%s) AND native_sources ? 'files' UNION SELECT conversation_id FROM ai_reply_work_sources WHERE conversation_id=ANY(%s) AND query_id IS NULL",(actor,list(ids),list(ids))).fetchall()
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
        UNION SELECT %s,query_id FROM ai_reply_work_sources WHERE conversation_id=%s AND query_id IS NOT NULL
        UNION SELECT %s,s.query_id FROM ai_business_file_sources s JOIN workspace_files f ON f.id=s.file_id
        WHERE f.owner_id=%s AND f.id=ANY(%s) ON CONFLICT DO NOTHING''',
        (run,actor,conversation,run,conversation,run,actor,list(file_ids)))
    require_run(db,actor,run)


def has_sources(db,run):
    return bool(db.execute('SELECT 1 FROM ai_business_sources WHERE run_id=%s LIMIT 1',(run,)).fetchone())
