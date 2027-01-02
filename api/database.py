from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from api.postgres import transaction

SCHEMA_VERSION = 18

CONVERSATION_MODE_SQL = "CASE WHEN EXISTS (SELECT 1 FROM conversation_messages m WHERE m.conversation_id=c.id AND m.role='user' AND m.mode='work') THEN 'work' ELSE 'chat' END"
# 最后一条消息的时间，没有消息时为空。列表里用一次分组算出全部会话，不逐个会话查。
CONVERSATION_LAST_MESSAGE_SQL = '(SELECT max(m.created_at) FROM conversation_messages m WHERE m.conversation_id=c.id)'
CONVERSATIONS_LAST_MESSAGE_JOIN = 'LEFT JOIN (SELECT m.conversation_id,max(m.created_at) AS last_message_at FROM conversation_messages m GROUP BY m.conversation_id) last ON last.conversation_id=c.id'
CONVERSATION_RUNNING_SQL = "EXISTS (SELECT 1 FROM task_runs r WHERE r.conversation_id=c.id AND r.status IN ('queued','running'))"
CONVERSATION_NEEDS_INPUT_SQL = "EXISTS (SELECT 1 FROM task_runs r WHERE r.conversation_id=c.id AND r.status='waiting' AND r.waiting_reason='user_input' AND r.stop_requested=0)"
# 从哪段聊天交出去的；不是从聊天里来的为空。
ORIGIN_SQL = '(SELECT w.conversation_id FROM chat_work w WHERE w.work_conversation_id={}) AS origin_conversation_id'
# 从聊天里交出去的事，名字是用户在卡片上定的
TASK_TITLE_SQL = "COALESCE((SELECT named.title FROM chat_work w JOIN conversations named ON named.id=w.work_conversation_id WHERE w.work_conversation_id=t.conversation_id),(SELECT COALESCE(e.payload->>'task_title',e.payload->'conversation'->>'title') FROM ai_run_events e JOIN task_runs r ON r.id=e.run_id WHERE r.task_id=t.id AND NOT e.payload ? 'title_requested' AND (e.payload ? 'task_title' OR (e.payload ? 'conversation' AND t.message_id=(SELECT id FROM conversation_messages WHERE conversation_id=t.conversation_id AND role='user' ORDER BY _order LIMIT 1))) ORDER BY r._order,e.seq LIMIT 1))"


class SubmissionConflictError(Exception):
    pass


class WorkspaceAccessError(Exception):
    pass


class WorkspaceNotFoundError(Exception):
    pass


class WorkspaceConflictError(Exception):
    pass


def _one(db, query, args=()):
    with db.cursor(row_factory=dict_row) as cursor:
        return cursor.execute(query, args).fetchone()


def _rows(db, query, args=()):
    with db.cursor(row_factory=dict_row) as cursor:
        return cursor.execute(query, args).fetchall()


def _actor(db, actor_id):
    row = db.execute('SELECT is_active,access_level,(ai_enabled=1 OR (access_level=5 AND NOT admin_ai_customized)) FROM identity_users WHERE id=%s', (actor_id,)).fetchone()
    if row is None or not row[0] or not row[2]:
        raise WorkspaceAccessError('AI access required')
    return row[1] == 5


def _resource(db, table, resource_id, actor_id, *, write=False):
    # table is an internal constant; requests cannot supply SQL identifiers.
    admin = _actor(db, actor_id)
    row = _one(db, f'SELECT * FROM {table} WHERE id=%s AND (owner_id=%s OR (%s AND owner_id IS NULL))', (resource_id, actor_id, admin))
    if row is None:
        raise WorkspaceNotFoundError({'projects': 'Project', 'conversations': 'Conversation', 'tasks': 'Task', 'conversation_messages': 'Message'}[table] + ' not found')
    if table in ('conversations','tasks','conversation_messages'):
        from api.business_sources import require_conversation
        require_conversation(db,actor_id,row['id'] if table=='conversations' else row['conversation_id'])
    if write and row['owner_id'] is None:
        raise WorkspaceAccessError('Unowned history is read-only')
    return row


def _revision(row, revision):
    if row['revision'] != revision:
        raise WorkspaceConflictError('Version changed; refresh before saving')


# 连续的同类动作算一步，分类与 src/chat/runSteps.ts 一致；查询前后由程序写的说明不计入，也不隔开前后动作
RUN_STEPS = """SELECT count(*) FROM (
    SELECT step,lag(step) OVER (ORDER BY seq) AS previous FROM (
        SELECT min(e.seq) AS seq,CASE
            WHEN p.kind='message' THEN 'message:' || p.id
            WHEN p.kind='status' THEN COALESCE('status:' || p.id,e.seq::text)
            WHEN p.text IN ('已查询业务数据','业务查询未完成') THEN 'business'
            WHEN p.text IN ('已搜索网页','已读取网页','网页工具未完成') THEN 'web'
            WHEN p.text='已搜索图片' THEN 'image'
            WHEN p.text IN ('已执行命令','命令执行失败') THEN 'command'
            WHEN p.text IN ('已修改文件','文件修改未完成') THEN 'file'
            ELSE e.seq::text END AS step
        FROM ai_run_events e CROSS JOIN LATERAL (SELECT e.payload->'progress'->>'kind' AS kind,
            e.payload->'progress'->>'id' AS id,e.payload->'progress'->>'text' AS text) p
        WHERE e.run_id=r.id AND e.payload ? 'progress' AND COALESCE(p.id,'') !~ '^(query|note)-'
        GROUP BY 2,CASE WHEN p.kind='message' THEN p.id ELSE e.seq::text END
    ) rows
) steps WHERE step IS DISTINCT FROM previous"""
TASK_LATEST_JOIN = """LEFT JOIN LATERAL (
    SELECT id,_order,status,phase,waiting_reason,stop_reason,started_at,queued_at,ended_at,model_config_snapshot->>'execution_mode' AS mode FROM task_runs WHERE task_id=t.id ORDER BY _order DESC LIMIT 1
) recent ON true"""
TASK_LATEST_COLUMNS = """recent.id AS latest_run,
    CASE WHEN t.status IN ('running','waiting') THEN COALESCE((
        SELECT e.payload->'progress'->>'text' FROM ai_run_events e
        WHERE e.run_id=recent.id AND e.payload->'progress'->>'text' IN
            ('已查询业务数据','业务查询未完成','已搜索网页','已读取网页')
        ORDER BY e.seq DESC LIMIT 1
    ), CASE recent.phase WHEN 'starting' THEN '正在准备执行' WHEN 'generating' THEN '正在处理请求' END)
    END AS progress_label,
    (t.status='waiting' AND recent.waiting_reason='user_input') IS TRUE AS needs_input,
    CASE WHEN t.status='waiting' THEN (SELECT e.payload->'question'->'questions'->0->>'question' FROM ai_run_events e WHERE e.run_id=recent.id AND e.payload->'question' ? 'questions' ORDER BY e.seq DESC LIMIT 1) END AS question,
    COALESCE(recent.ended_at,CASE WHEN t.status='waiting' THEN (SELECT max(e.payload->>'at') FROM ai_run_events e WHERE e.run_id=recent.id AND e.payload ? 'question') END,recent.started_at,recent.queued_at) AS moved_at,
    CASE WHEN t.status='queued' THEN (SELECT count(*) FROM task_runs q WHERE q.status='queued' AND q._order<recent._order) END AS ahead,
    CASE WHEN t.status IN ('stopped','failed','blocked') THEN recent.stop_reason END AS stop_reason,
    CASE WHEN t.status IN ('review','completed') THEN (SELECT jsonb_agg(f.path ORDER BY f.path) FROM workspace_files f WHERE f.run_id=recent.id AND f.kind='artifact' AND f.removed_at IS NULL) END AS files,
    (t.status='review' AND recent.mode='plan' AND EXISTS(SELECT 1 FROM ai_run_events e WHERE e.run_id=recent.id AND e.payload ? 'plan')) IS TRUE AS plan_ready"""


def _task(db, row):
    if row is not None:
        metadata = _one(db, f'SELECT {TASK_LATEST_COLUMNS},{TASK_TITLE_SQL} AS title,{ORIGIN_SQL.format("t.conversation_id")} FROM tasks t {TASK_LATEST_JOIN} WHERE t.id=%s', (row['id'],))
        row = {**row, **metadata}
    return row


def _conversation(db, row):
    if row is not None:
        row = {**row, **_one(db, f'SELECT {CONVERSATION_MODE_SQL} AS mode,{CONVERSATION_NEEDS_INPUT_SQL} AS needs_input,{CONVERSATION_RUNNING_SQL} AS is_running,{CONVERSATION_LAST_MESSAGE_SQL} AS last_message_at,{ORIGIN_SQL.format("c.id")} FROM conversations c WHERE c.id=%s', (row['id'],))}
    return row


class Database:
    def __init__(self, url: str) -> None:
        self.url = url

    def schema_version(self) -> int:
        with transaction(self.url) as db:
            row = db.execute("SELECT value FROM schema_metadata WHERE key='schema_version'").fetchone()
        if row is None:
            raise RuntimeError('Database schema is not initialized')
        return int(row[0])

    def ai_usage(self, *, actor_id, days=30):
        # Usage is private account metadata, including archived conversations.
        owned = """WITH owned AS (
            SELECT r.*,CASE WHEN EXISTS(SELECT 1 FROM ai_request_usage u WHERE u.run_id=r.id AND u.status!='void') THEN 0 ELSE r.model_tokens END AS billing_tokens,m.mode,(r.started_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date AS day,
                (r.accepted_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date AS accepted_day
            FROM task_runs r JOIN conversation_messages m ON m.id=r.input_message_id
            WHERE r.owner_id=%s AND m.owner_id=%s) """
        with transaction(self.url) as db:
            today = db.execute("SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date").fetchone()[0]
            since = today-timedelta(days=days-1) if days else None
            summary = _one(db, owned+"""SELECT count(*) AS executions,
                count(*) FILTER (WHERE mode='chat') AS chats,
                count(*) FILTER (WHERE mode='work') AS work,
                COALESCE(sum(billing_tokens),0) AS tokens,count(DISTINCT day) AS active_days,
                count(*) FILTER (WHERE status='completed') AS successful,
                count(*) FILTER (WHERE status IN ('failed','blocked')) AS failed,
                count(*) FILTER (WHERE status='stopped') AS stopped
                FROM owned WHERE (%s::date IS NULL OR day>=%s) AND day<=%s""",
                (actor_id,actor_id,since,since,today))
            summary['tokens'] += db.execute('''SELECT COALESCE(sum(model_tokens),0) FROM memory_extractions
                WHERE owner_id=%s AND (%s::date IS NULL OR (created_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date>=%s)
                AND NOT EXISTS(SELECT 1 FROM ai_request_usage u WHERE u.run_id=memory_extractions.run_id AND u.status!='void')
                AND (created_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date<=%s''',(actor_id,since,since,today)).fetchone()[0]
            charges = _one(db, '''SELECT COALESCE(sum(COALESCE(input_tokens+output_tokens,reported_total_tokens)),0)::bigint AS tokens,
                COALESCE(sum(cost_cny) FILTER(WHERE status='completed'),0)::text AS cost_cny,
                COALESCE(sum(cost_cny) FILTER(WHERE status='pending'),0)::text AS pending_cny,
                min(created_at)::text AS accounting_since FROM ai_request_usage WHERE owner_id=%s
                AND status!='void' AND (%s::date IS NULL OR (created_at AT TIME ZONE 'Asia/Shanghai')::date>=%s)
                AND (created_at AT TIME ZONE 'Asia/Shanghai')::date<=%s''', (actor_id,since,since,today))
            summary['tokens'] += charges.pop('tokens')
            summary.update(charges)
            summary['accepted_tasks'] = db.execute("""SELECT count(DISTINCT task_id) FROM task_runs
                WHERE owner_id=%s AND accepted_at IS NOT NULL
                AND (%s::date IS NULL OR (accepted_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date>=%s)
                AND (accepted_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date<=%s""",
                (actor_id,since,since,today)).fetchone()[0]
            activity = _rows(db, owned+"""SELECT day::text AS date,count(*) AS runs,
                COALESCE(sum(billing_tokens),0) AS tokens FROM owned
                WHERE day BETWEEN %s AND %s GROUP BY day ORDER BY day""",
                (actor_id,actor_id,today-timedelta(days=364),today))
            memory_activity = _rows(db, '''SELECT (created_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date::text AS date,
                sum(model_tokens) AS tokens FROM memory_extractions WHERE owner_id=%s
                AND NOT EXISTS(SELECT 1 FROM ai_request_usage u WHERE u.run_id=memory_extractions.run_id AND u.status!='void')
                AND (created_at::timestamptz AT TIME ZONE 'Asia/Shanghai')::date BETWEEN %s AND %s GROUP BY 1''',
                (actor_id,today-timedelta(days=364),today))
            by_date = {item['date']:item for item in activity}
            for item in memory_activity:
                by_date.setdefault(item['date'], {'date':item['date'],'runs':0,'tokens':0})['tokens'] += item['tokens']
            ledger_activity = _rows(db, '''SELECT (created_at AT TIME ZONE 'Asia/Shanghai')::date::text AS date,
                COALESCE(sum(COALESCE(input_tokens+output_tokens,reported_total_tokens)),0)::bigint AS tokens FROM ai_request_usage WHERE owner_id=%s AND status!='void'
                AND (created_at AT TIME ZONE 'Asia/Shanghai')::date BETWEEN %s AND %s GROUP BY 1''', (actor_id,today-timedelta(days=364),today))
            for item in ledger_activity:
                by_date.setdefault(item['date'], {'date':item['date'],'runs':0,'tokens':0})['tokens'] += item['tokens']
            activity = sorted(by_date.values(),key=lambda item:item['date'])
        return {**summary,'today':today.isoformat(),'activity':activity}

    def create_project(self, title, *, actor_id, submission_key=None, icon='folder', color='blue', instructions_digest=None):
        with transaction(self.url, write=True) as db:
            _actor(db, actor_id)
            if submission_key:
                existing = _one(db, 'SELECT * FROM projects WHERE owner_id=%s AND creation_key=%s', (actor_id, submission_key))
                if existing:
                    if (existing['creation_title'], existing['creation_icon'], existing['creation_color'], existing['creation_instructions_sha256']) != (title, icon, color, instructions_digest):
                        raise WorkspaceConflictError('Creation request differs from accepted request')
                    return existing | {'created_now': False}
            return _one(db, '''INSERT INTO projects(id,title,owner_id,creation_key,creation_title,icon,color,creation_icon,creation_color,creation_instructions_sha256)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *,true AS created_now''',
                (str(uuid4()), title, actor_id, submission_key, title if submission_key else None, icon, color, icon if submission_key else None, color if submission_key else None, instructions_digest))

    def team_project(self, team_id, title, *, actor_id):
        """本人在一个团队项目下的聊天归处，没有就建；团队项目改了名字就跟着改。"""
        with transaction(self.url, write=True) as db:
            _actor(db, actor_id)
            row = _one(db, '''INSERT INTO projects(id,title,owner_id,team_id) VALUES(%s,%s,%s,%s)
                ON CONFLICT(owner_id,team_id) WHERE team_id IS NOT NULL DO NOTHING RETURNING *''', (str(uuid4()), title, actor_id, team_id))
            if row:
                return row | {'changed': True}
            row = _one(db, 'SELECT * FROM projects WHERE owner_id=%s AND team_id=%s FOR UPDATE', (actor_id, team_id))
            if row['title'] == title and not row['removed']:
                return row | {'changed': False}
            return _one(db, 'UPDATE projects SET title=%s,removed=false,revision=revision+1 WHERE id=%s RETURNING *', (title, row['id'])) | {'changed': True}

    def list_projects(self, *, actor_id):
        with transaction(self.url) as db:
            admin = _actor(db, actor_id)
            return _rows(db, 'SELECT * FROM projects WHERE owner_id=%s OR (%s AND owner_id IS NULL) ORDER BY _order', (actor_id, admin))

    def rename_project(self, project_id, title, revision, *, actor_id, icon=None, color=None, removed=None):
        with transaction(self.url, write=True) as db:
            project = _resource(db, 'projects', project_id, actor_id, write=True)
            _revision(project, revision)
            if removed is not None:
                if project['removed'] == removed:
                    raise WorkspaceConflictError('Project already removed' if removed else 'Project is active')
                if title != project['title'] or icon is not None or color is not None:
                    raise WorkspaceConflictError('Removal must preserve saved settings')
                return _one(db, 'UPDATE projects SET removed=%s,revision=revision+1 WHERE id=%s RETURNING *', (removed, project_id))
            if project['removed']:
                raise WorkspaceConflictError('Project already removed')
            return _one(db, 'UPDATE projects SET title=%s,icon=COALESCE(%s,icon),color=COALESCE(%s,color),revision=revision+1 WHERE id=%s RETURNING *', (title, icon, color, project_id))

    def create_conversation(self, title, project_id=None, *, actor_id):
        with transaction(self.url, write=True) as db:
            _actor(db, actor_id)
            if project_id is not None:
                if _resource(db, 'projects', project_id, actor_id, write=True)['removed']:
                    raise WorkspaceConflictError('Project removed; choose an active project')
            return _conversation(db, _one(db, 'INSERT INTO conversations(id,title,project_id,owner_id) VALUES(%s,%s,%s,%s) RETURNING *', (str(uuid4()), title, project_id, actor_id)))

    def list_conversations(self, project_id=None, *, actor_id):
        with transaction(self.url) as db:
            admin = _actor(db, actor_id)
            if project_id is not None:
                _resource(db, 'projects', project_id, actor_id)
            rows=_rows(db, f"SELECT c.*,{CONVERSATION_MODE_SQL} AS mode,{CONVERSATION_NEEDS_INPUT_SQL} AS needs_input,{CONVERSATION_RUNNING_SQL} AS is_running,last.last_message_at,{ORIGIN_SQL.format('c.id')} FROM conversations c {CONVERSATIONS_LAST_MESSAGE_JOIN} WHERE (c.owner_id=%s OR (%s AND c.owner_id IS NULL)) AND (%s::text IS NULL OR c.project_id=%s) ORDER BY c._order", (actor_id, admin, project_id, project_id))
            from api.business_sources import visible_conversations
            visible=visible_conversations(db,actor_id,[r['id'] for r in rows])
            return [r for r in rows if r['id'] in visible]

    def get_conversation(self, conversation_id, *, actor_id):
        with transaction(self.url) as db:
            return _conversation(db, _resource(db, 'conversations', conversation_id, actor_id))

    def set_conversation_project(self, conversation_id, project_id, revision, *, actor_id):
        return self.update_conversation(conversation_id, {'project_id': project_id}, revision, actor_id=actor_id)

    def update_conversation(self, conversation_id, changes, revision, *, actor_id):
        assert changes and changes.keys() <= {'title', 'project_id', 'pinned', 'archived'}
        with transaction(self.url, write=True) as db:
            row = _resource(db, 'conversations', conversation_id, actor_id, write=True)
            _revision(row, revision)
            if changes.get('project_id') is not None:
                project = _resource(db, 'projects', changes['project_id'], actor_id, write=True)
                if project['removed'] and changes['project_id'] != row['project_id']:
                    raise WorkspaceConflictError('Project removed; choose an active project')
            assignments = ','.join(name+'=%s' for name in changes)
            return _conversation(db, _one(db, 'UPDATE conversations SET '+assignments+',revision=revision+1 WHERE id=%s RETURNING *', (*changes.values(), conversation_id)))

    def delete_conversation(self, conversation_id, revision, *, actor_id, before_delete=None):
        with transaction(self.url, write=True) as db:
            row = _resource(db, 'conversations', conversation_id, actor_id, write=True)
            _revision(row, revision)
            if db.execute("SELECT 1 FROM task_runs WHERE conversation_id=%s AND status IN ('queued','running','waiting')", (conversation_id,)).fetchone():
                raise WorkspaceConflictError('Stop the active run before deleting the conversation')
            if before_delete:
                before_delete(db.execute('SELECT id,thread_id FROM ai_contexts WHERE conversation_id=%s AND thread_id IS NOT NULL',(conversation_id,)).fetchall())
            db.execute('UPDATE conversation_messages SET run_id=NULL WHERE conversation_id=%s', (conversation_id,))
            # AI 做的成果留在资料库，只是找不到当时的聊天
            db.execute('DELETE FROM ai_run_events WHERE run_id IN (SELECT id FROM task_runs WHERE conversation_id=%s)', (conversation_id,))
            # The message -> task reference is already deferred; delete the graph in one transaction.
            for table in ('task_runs', 'ai_contexts', 'tasks', 'conversation_messages'):
                db.execute(f'DELETE FROM {table} WHERE conversation_id=%s', (conversation_id,))
            db.execute('DELETE FROM conversations WHERE id=%s', (conversation_id,))
            db.execute('''DELETE FROM ai_business_queries q WHERE owner_id=%s AND run_id IS NULL
                AND NOT EXISTS(SELECT 1 FROM ai_business_sources s WHERE s.query_id=q.id)
                AND NOT EXISTS(SELECT 1 FROM ai_reply_work_sources s WHERE s.query_id=q.id)
                AND NOT EXISTS(SELECT 1 FROM ai_business_file_sources s WHERE s.query_id=q.id)''',(actor_id,))

    def _replay(self, db, actor_id, submission_key, intent):
        row = _one(db, 'SELECT conversation_id,task_id,submission_request,submission_receipt FROM conversation_messages WHERE owner_id=%s AND submission_key=%s', (actor_id, submission_key))
        if row is None:
            return None
        _resource(db, 'conversations', row['conversation_id'], actor_id, write=True)
        if row['task_id'] is not None:
            _resource(db, 'tasks', row['task_id'], actor_id, write=True)
        if row['submission_request'] != intent:
            raise SubmissionConflictError
        return row['submission_receipt']

    def create_conversation_submission(self, title, project_id, mode, content, submission_key, *, actor_id, file_ids=(), execution_mode="default", skill_ids=(), source_answer_id=None):
        intent = dict(title=title, project_id=project_id, mode=mode, content=content)
        if source_answer_id:
            if mode != 'work': raise WorkspaceConflictError('Work mode required')
            intent['source_answer_id'] = source_answer_id
        if file_ids: intent['file_ids']=list(file_ids)
        if skill_ids:
            if mode!='work': raise WorkspaceConflictError('Work mode required')
            intent['skill_ids']=list(skill_ids)
        if execution_mode != 'default':
            if mode != 'work' or execution_mode not in ('plan','goal'): raise WorkspaceConflictError('Work mode required')
            intent['execution_mode']=execution_mode
        with transaction(self.url, write=True) as db:
            _actor(db, actor_id)
            result = self._replay(db, actor_id, submission_key, intent)
            if result is not None:
                return result
            conversation = self.create_conversation(title, project_id, actor_id=actor_id)
            if source_answer_id:
                from api.business_sources import copy_reply_sources
                source = _resource(db, 'conversation_messages', source_answer_id, actor_id, write=True)
                if source['role'] != 'assistant' or source['mode'] != 'chat':
                    raise WorkspaceConflictError('请选择聊天回复')
                copy_reply_sources(db, source, conversation['id'])
            return self._insert_submission(db, conversation, mode, content, submission_key, intent, None, initial=True)

    def submit_conversation(self, conversation_id, mode, content, submission_key, task_id=None, *, actor_id, file_ids=(), execution_mode="default", skill_ids=()):
        intent = dict(conversation_id=conversation_id, mode=mode, content=content, task_id=task_id)
        if file_ids: intent['file_ids']=list(file_ids)
        if skill_ids:
            if mode!='work': raise WorkspaceConflictError('Work mode required')
            intent['skill_ids']=list(skill_ids)
        if execution_mode != 'default':
            if mode != 'work' or execution_mode not in ('plan','goal'): raise WorkspaceConflictError('Work mode required')
            intent['execution_mode']=execution_mode
        with transaction(self.url, write=True) as db:
            conversation = _resource(db, 'conversations', conversation_id, actor_id, write=True)
            result = self._replay(db, actor_id, submission_key, intent)
            if result is not None:
                return result
            if db.execute("SELECT 1 FROM task_runs WHERE conversation_id=%s AND status IN ('queued','running','waiting')", (conversation_id,)).fetchone():
                raise WorkspaceConflictError('Conversation already has an active run')
            task = None
            if task_id is not None:
                task = _resource(db, 'tasks', task_id, actor_id, write=True)
                if mode != 'work' or task['conversation_id'] != conversation_id:
                    raise WorkspaceNotFoundError('Task does not belong to this work conversation')
            elif mode == 'work':
                tasks = _rows(db, 'SELECT * FROM tasks WHERE conversation_id=%s ORDER BY _order', (conversation_id,))
                if len(tasks) > 1:
                    raise WorkspaceConflictError('Select a task to continue')
                task = tasks[0] if tasks else None
            if task and db.execute("SELECT 1 FROM task_runs WHERE task_id=%s AND status IN ('queued','running','waiting')", (task['id'],)).fetchone():
                raise WorkspaceConflictError('Task already has an active run')
            return self._insert_submission(db, conversation, mode, content, submission_key, intent, task)

    def _insert_submission(self, db, conversation, mode, content, key, intent, task, *, initial=False):
        owner = conversation['owner_id']
        if intent.get('skill_ids'):
            from api.workspace_skills import SkillStore
            SkillStore(self.url).freeze(db,owner,task['project_id'] if task else conversation['project_id'],intent['skill_ids'],mode)
        now = datetime.now(UTC).isoformat()
        message = _one(db, 'INSERT INTO conversation_messages(id,conversation_id,mode,content,created_at,submission_key,owner_id) VALUES(%s,%s,%s,%s,%s,%s,%s) RETURNING *', (str(uuid4()), conversation['id'], mode, content, now, key, owner))
        if mode == 'work' and task is None:
            task = _one(db, "INSERT INTO tasks(id,conversation_id,objective,project_id,status,created_at,message_id,owner_id) VALUES(%s,%s,%s,%s,'created',%s,%s,%s) RETURNING *", (str(uuid4()), conversation['id'], content, conversation['project_id'], now, message['id'], owner))
        if task:
            message['task_id'] = task['id']
            db.execute('UPDATE conversation_messages SET task_id=%s WHERE id=%s', (task['id'], message['id']))
        file_ids=intent.get('file_ids',[])
        for file_id in file_ids:
            if not db.execute('SELECT 1 FROM workspace_files WHERE id=%s AND owner_id=%s AND removed_at IS NULL',(file_id,owner)).fetchone():
                raise WorkspaceNotFoundError('Selected file not found')
        if file_ids:
            db.execute('UPDATE conversation_messages SET file_ids=%s WHERE id=%s',(Jsonb(file_ids),message['id']))
        message['file_ids']=file_ids
        message['skill_ids']=intent.get('skill_ids',[])
        message['execution_mode']=intent.get('execution_mode','default')
        message['task_status'] = task['status'] if task else None
        # Persist public acceptance fields only, without recursive request/receipt columns.
        message = {k: v for k, v in message.items() if k not in ('_order', 'submission_key', 'submission_request', 'submission_receipt')}
        task = _task(db, task)
        if task:
            task = {k: v for k, v in task.items() if k not in ('_order', 'message_id')}
        result = {'message': message, 'task': task}
        if initial:
            conversation = _conversation(db, conversation)
            result['conversation'] = {k: v for k, v in conversation.items() if k != '_order'}
        db.execute('UPDATE conversation_messages SET submission_request=%s,submission_receipt=%s WHERE id=%s', (Jsonb(intent), Jsonb(result), message['id']))
        return result

    def reply_history(self, conversation_id, answer, *, actor_id, end=None, turn=None, excerpt=False):
        """Number just the visible prefix. Join message bodies only for the requested window."""
        with transaction(self.url) as db:
            _resource(db, 'conversations', conversation_id, actor_id, write=True)
            cutoff = db.execute("""SELECT _order FROM conversation_messages WHERE conversation_id=%s
                AND id=%s AND role='assistant' AND mode='chat'""", (conversation_id, answer)).fetchone()
            if not cutoff:
                raise WorkspaceNotFoundError('Reply not found')
            rows = _rows(db, """WITH prefix AS (
                SELECT id,role,_order,lag(role) OVER (ORDER BY _order) AS previous
                FROM conversation_messages WHERE conversation_id=%(conversation)s AND _order<=%(cutoff)s AND role IN ('user','assistant')
            ), numbered AS (
                SELECT id,_order,sum(CASE WHEN role='user' OR previous IS DISTINCT FROM 'user'
                    THEN 1 ELSE 0 END) OVER (ORDER BY _order) AS n FROM prefix
            ), bounds AS (
                SELECT max(n) AS total FROM numbered
            )
            SELECT n.n,n.id,m.role,b.total,
                CASE WHEN %(full)s THEN m.content WHEN n.n=b.total OR %(turn)s::bigint IS NOT NULL THEN left(m.content,2400)
                    ELSE left(m.content,160) END AS content
            FROM numbered n JOIN conversation_messages m ON m.id=n.id CROSS JOIN bounds b
            WHERE CASE WHEN %(turn)s::bigint IS NOT NULL THEN n.n=%(turn)s
                WHEN %(end)s::bigint IS NULL THEN n.n>=b.total-5
                ELSE n.n BETWEEN least(%(end)s,b.total-1)-4 AND least(%(end)s,b.total-1) END
            ORDER BY n._order""",
                dict(conversation=conversation_id, cutoff=cutoff[0], full=turn is not None and not excerpt, turn=turn, end=end))
            if not rows:
                raise WorkspaceNotFoundError('Turn not found')
            turns = {}
            for row in rows:
                item = turns.setdefault(row['n'], {'n': row['n']})
                item[row['role']] = {'id': row['id'], 'text': row['content']}
            return {'total': rows[0]['total'], 'turns': list(turns.values())}

    def list_messages(self, conversation_id, *, actor_id):
        with transaction(self.url) as db:
            _resource(db, 'conversations', conversation_id, actor_id)
            return _rows(db, "SELECT m.id,m.conversation_id,m.owner_id,m.role,m.mode,m.content,m.created_at,m.task_id,m.run_id,(m.role<>'user' OR m.submission_receipt IS NOT NULL) AS accepted,r.id AS execution_run_id,m.file_ids,(EXISTS(SELECT 1 FROM ai_business_sources s WHERE s.run_id=m.run_id) OR EXISTS(SELECT 1 FROM task_runs nr WHERE nr.id=m.run_id AND (COALESCE(jsonb_array_length(nr.native_sources->'web'),0)>0 OR nr.native_sources ? 'files')) OR EXISTS(SELECT 1 FROM ai_run_events ev WHERE ev.run_id=m.run_id AND (ev.payload->>'business_trace_complete'='true' OR ev.payload->'progress'->>'text'='业务查询未完成'))) AS business_evidence,(SELECT jsonb_build_object('vote',f.vote,'reason',f.reason,'note',f.note) FROM answer_feedback f WHERE f.message_id=m.id AND f.owner_id=m.owner_id) AS answer_rating,COALESCE(m.submission_request->'skill_ids','[]'::jsonb) AS skill_ids,COALESCE(m.submission_request->>'execution_mode','default') AS execution_mode,CASE WHEN m.role='assistant' THEN (SELECT pe.payload->>'plan' FROM ai_run_events pe WHERE pe.run_id=m.run_id AND pe.payload ? 'plan' ORDER BY pe.seq DESC LIMIT 1) END AS plan,CASE WHEN m.role='assistant' THEN (SELECT jsonb_agg(me.payload->'memory' ORDER BY me.seq) FROM ai_run_events me WHERE me.run_id=m.run_id AND me.payload ? 'memory') END AS memories,CASE WHEN m.role='assistant' THEN (SELECT jsonb_agg(DISTINCT c) FROM ai_run_events e,jsonb_array_elements(e.payload->'chats') c WHERE e.run_id=m.run_id AND e.payload ? 'chats') END AS chats,t.status AS task_status,r.status AS execution_status,r.started_at AS execution_started_at,r.ended_at AS execution_ended_at,(" + RUN_STEPS + ") AS execution_steps FROM conversation_messages m LEFT JOIN tasks t ON t.id=m.task_id LEFT JOIN task_runs r ON r.input_message_id=m.id AND r.context_id IS NOT NULL WHERE m.conversation_id=%s ORDER BY m._order", (conversation_id,))

    def list_tasks(self, *, actor_id):
        with transaction(self.url) as db:
            admin = _actor(db, actor_id)
            rows=_rows(db, f'SELECT t.*, {TASK_LATEST_COLUMNS},{TASK_TITLE_SQL} AS title,{ORIGIN_SQL.format("t.conversation_id")} FROM tasks t {TASK_LATEST_JOIN} JOIN conversations c ON c.id=t.conversation_id WHERE NOT c.archived AND (t.owner_id=%s OR (%s AND t.owner_id IS NULL)) ORDER BY t._order', (actor_id, admin))
            from api.business_sources import visible_conversations
            visible=visible_conversations(db,actor_id,[r['conversation_id'] for r in rows])
            return [r for r in rows if r['conversation_id'] in visible]

    def get_task(self, task_id, *, actor_id):
        with transaction(self.url) as db:
            return _task(db, _resource(db, 'tasks', task_id, actor_id))

    def list_runs(self, task_id, *, actor_id):
        with transaction(self.url) as db:
            _resource(db, 'tasks', task_id, actor_id)
            return _rows(db, "SELECT *,model_config_snapshot->>'model' AS model,model_config_snapshot->>'effort' AS effort,(model_config_snapshot->>'revision')::int AS model_config_revision FROM task_runs WHERE task_id=%s ORDER BY _order", (task_id,))

    def accept_task(self, task_id, revision, run_id, *, actor_id):
        with transaction(self.url, write=True) as db:
            task = _resource(db, 'tasks', task_id, actor_id, write=True)
            _revision(task, revision)
            conversation = _resource(db, 'conversations', task['conversation_id'], actor_id, write=True)
            latest = _one(db, 'SELECT * FROM task_runs WHERE task_id=%s ORDER BY _order DESC LIMIT 1', (task_id,))
            if conversation['archived'] or task['status'] != 'review' or latest is None or latest['id'] != run_id or latest['status'] != 'completed' or latest['phase'] != 'ended':
                raise WorkspaceConflictError('Only the latest successful result awaiting review can be accepted')
            if _task(db, task)['plan_ready']:
                raise WorkspaceConflictError('Confirm and execute the plan before accepting a result')
            if db.execute("SELECT 1 FROM task_runs WHERE conversation_id=%s AND status IN ('queued','running','waiting')", (task['conversation_id'],)).fetchone():
                raise WorkspaceConflictError('Conversation already has an active run')
            if db.execute("SELECT 1 FROM conversation_messages m WHERE m.task_id=%s AND m.role='user' AND m.submission_receipt IS NOT NULL AND NOT EXISTS (SELECT 1 FROM task_runs r WHERE r.input_message_id=m.id AND r.context_id IS NOT NULL)", (task_id,)).fetchone():
                raise WorkspaceConflictError('Execute pending accepted input before accepting a result')
            db.execute('UPDATE task_runs SET accepted_at=%s,accepted_by=%s WHERE id=%s', (datetime.now(UTC).isoformat(), actor_id, run_id))
            saved = _one(db, "UPDATE tasks SET status='completed',revision=revision+1 WHERE id=%s RETURNING *", (task_id,))
            return _task(db, saved)

    def undo_acceptance(self, task_id, revision, *, actor_id):
        """刚通过又反悔：放回待验收。之后又交代过新的事就不能撤了。"""
        with transaction(self.url, write=True) as db:
            task = _resource(db, 'tasks', task_id, actor_id, write=True)
            _revision(task, revision)
            latest = _one(db, 'SELECT * FROM task_runs WHERE task_id=%s ORDER BY _order DESC LIMIT 1', (task_id,))
            if task['status'] != 'completed' or latest is None or not latest['accepted_at']:
                raise WorkspaceConflictError('Only an accepted result can be put back')
            db.execute('UPDATE task_runs SET accepted_at=NULL,accepted_by=NULL WHERE id=%s', (latest['id'],))
            return _task(db, _one(db, "UPDATE tasks SET status='review',revision=revision+1 WHERE id=%s RETURNING *", (task_id,)))

    def create_run(self, task_id, input_message_id, runtime_version, *, actor_id):
        """Trusted runtime controller entry; intentionally has no HTTP write route."""
        with transaction(self.url, write=True) as db:
            _resource(db, 'tasks', task_id, actor_id, write=True)
            message = _resource(db, 'conversation_messages', input_message_id, actor_id, write=True)
            if message['task_id'] != task_id or message['mode'] != 'work':
                raise WorkspaceNotFoundError('Input does not belong to this task')
            if db.execute("SELECT 1 FROM task_runs WHERE task_id=%s AND status IN ('queued','running','waiting')", (task_id,)).fetchone():
                raise WorkspaceConflictError('Task already has an active run')
            run = _one(db, "INSERT INTO task_runs(id,task_id,owner_id,input_message_id,conversation_id,status,started_at,runtime_version) VALUES(%s,%s,%s,%s,%s,'running',%s,%s) RETURNING *", (str(uuid4()), task_id, actor_id, input_message_id, message['conversation_id'], datetime.now(UTC).isoformat(), runtime_version))
            db.execute("UPDATE tasks SET status='running',revision=revision+1 WHERE id=%s", (task_id,))
            return run
