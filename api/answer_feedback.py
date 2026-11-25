"""Answer ratings live under the feedback module; only owners write and admins review."""
from datetime import UTC, datetime
from typing import Annotated, Literal
from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, StringConstraints
from psycopg.rows import dict_row
from api.postgres import transaction
from api import answer_evidence
from api.database import WorkspaceAccessError
from psycopg.types.json import Jsonb


class AnswerRating(BaseModel):
    model_config = ConfigDict(extra='forbid')
    vote: Literal['up', 'down'] | None
    reason: Literal['', '内容不准确', '没有完成要求', '文件或排版问题', '其他'] = ''
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] = ''


class EvaluationCase(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


def register_answer_feedback(router, store, current_user, writer):
    def owned(db, message_id, user):
        row = db.execute('''SELECT m.id,m.run_id,m.conversation_id FROM conversation_messages m
            JOIN conversations c ON c.id=m.conversation_id
            WHERE m.id=%s AND m.owner_id=%s AND c.owner_id=%s AND m.role='assistant' ''',
            (message_id, user['id'], user['id'])).fetchone()
        if not row:
            raise HTTPException(404, '回答不存在或不可评价')
        answer_evidence.require_access(db.connection,user['id'],row['conversation_id'],user['id'])
        return row

    def admin(request):
        user = current_user(request)
        if not user['is_system_admin']:
            raise HTTPException(403, '仅管理员可查看回答反馈')
        return user

    @router.get('/answers')
    def listing(request: Request, offset: int = 0, limit: int = 50, vote: Literal['all','up','down'] = 'all'):
        user=admin(request)
        if not 1 <= limit <= 100 or not 0 <= offset <= 10000:
            raise HTTPException(422, '分页参数无效')
        with transaction(store.database_url) as connection, connection.cursor(row_factory=dict_row) as db:
            rows = db.execute('''SELECT f.*,u.display_name AS owner_name,c.title,
                m.conversation_id,left(m.content,120) AS answer_excerpt FROM answer_feedback f
                JOIN identity_users u ON u.id=f.owner_id
                JOIN conversation_messages m ON m.id=f.message_id
                JOIN conversations c ON c.id=m.conversation_id
                WHERE (%s='all' OR f.vote=%s) ORDER BY f.updated_at DESC,f.message_id LIMIT %s OFFSET %s''',
                (vote,vote,limit,offset)).fetchall()
            visible=[]
            for r in rows:
                conversation=r['conversation_id']
                try: answer_evidence.require_access(connection,r['owner_id'],conversation,user['id'])
                except WorkspaceAccessError:
                    r.update(title='相关业务来源权限已失效',reason='',note='',answer_excerpt='',evaluation=None)
                visible.append(r)
            return [{**r,'id':r['message_id'],'kind':'有帮助' if r['vote']=='up' else '需改进',
                'text':r['reason']+(' · ' if r['reason'] and r['note'] else '')+r['note'] or r['title'],
                'context':r['title'],'version':'','created_at':r['updated_at'],'status':'','result':'',
                'result_at':None,'revision':1,'unread':False,'has_image':False} for r in visible]

    @router.get('/answers/{message_id}/detail')
    def detail(message_id: str, request: Request):
        user=admin(request)
        with transaction(store.database_url) as connection, connection.cursor(row_factory=dict_row) as db:
            row = db.execute('''SELECT f.*,u.display_name AS owner_name,c.title,
                m.content AS answer,m.conversation_id,m.run_id,i.content AS question
                FROM answer_feedback f JOIN conversation_messages m ON m.id=f.message_id
                JOIN identity_users u ON u.id=f.owner_id JOIN conversations c ON c.id=m.conversation_id
                LEFT JOIN task_runs r ON r.id=m.run_id
                LEFT JOIN conversation_messages i ON i.id=r.input_message_id
                WHERE f.message_id=%s''',(message_id,)).fetchone()
            if not row:
                raise HTTPException(404, '反馈已撤销或回答已删除')
            answer_evidence.require_access(connection,row['owner_id'],row['conversation_id'],user['id'])
            row['evidence']=answer_evidence.for_run(connection,row['run_id'])
            # File metadata only: feedback does not grant access to another user's downloads.
            row['files'] = db.execute("SELECT id,path FROM workspace_files WHERE run_id=%s AND owner_id=%s",(row['run_id'],row['owner_id'])).fetchall() if row['run_id'] else []
            return row

    @router.get('/answers/{message_id}/evidence')
    def evidence(message_id: str, request: Request):
        user=current_user(request)
        with transaction(store.database_url) as connection, connection.cursor(row_factory=dict_row) as db:
            row=owned(db,message_id,user)
            return answer_evidence.for_run(connection,row['run_id'])

    @router.put('/answers/{message_id}/evaluation')
    def include(message_id: str, payload: EvaluationCase, request: Request):
        user=admin(request)
        writer(request)
        with transaction(store.database_url,write=True) as connection, connection.cursor(row_factory=dict_row) as db:
            row=db.execute('''SELECT f.owner_id,m.conversation_id,m.run_id FROM answer_feedback f
                JOIN conversation_messages m ON m.id=f.message_id WHERE f.message_id=%s FOR UPDATE OF f''',(message_id,)).fetchone()
            if not row: raise HTTPException(404,'反馈已撤销或回答已删除')
            answer_evidence.require_access(connection,row['owner_id'],row['conversation_id'],user['id'])
            # Keep the case with its original feedback/run, not a copy of private answers.
            value={'expected':payload.expected,'reviewer':user['id'],'included_at':datetime.now(UTC).isoformat()}
            db.execute('UPDATE answer_feedback SET evaluation=%s WHERE message_id=%s',(Jsonb(value),message_id))
            return value

    @router.get('/answers/{message_id}')
    def rating(message_id: str, request: Request):
        user = current_user(request)
        with transaction(store.database_url) as connection, connection.cursor(row_factory=dict_row) as db:
            owned(db,message_id,user)
            return db.execute('SELECT vote,reason,note FROM answer_feedback WHERE message_id=%s AND owner_id=%s',(message_id,user['id'])).fetchone() or {'vote':None,'reason':'','note':''}

    @router.put('/answers/{message_id}')
    def save(message_id: str, payload: AnswerRating, request: Request):
        with transaction(store.database_url,write=True) as connection, connection.cursor(row_factory=dict_row) as db:
            user = writer(request)
            owned(db,message_id,user)
            if payload.vote is None:
                db.execute('DELETE FROM answer_feedback WHERE message_id=%s AND owner_id=%s',(message_id,user['id']))
                return {'vote':None,'reason':'','note':''}
            reason,note = (payload.reason,payload.note) if payload.vote=='down' else ('','')
            db.execute('''INSERT INTO answer_feedback(message_id,owner_id,vote,reason,note,updated_at)
                VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT(message_id) DO UPDATE SET
                vote=excluded.vote,reason=excluded.reason,note=excluded.note,updated_at=excluded.updated_at''',
                (message_id,user['id'],payload.vote,reason,note,datetime.now(UTC).isoformat()))
            return {'vote':payload.vote,'reason':reason,'note':note}
