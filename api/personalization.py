"""Account-owned instructions and memories; runtime writes use epoch fencing."""
from uuid import UUID, uuid4
from pathlib import Path
import os
import re
from datetime import UTC, datetime
from hashlib import sha256
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from api.database import _actor, _one, _revision, WorkspaceAccessError, WorkspaceNotFoundError, WorkspaceConflictError
from api.postgres import transaction


# Exact empty documents observed in Harness 0.160.0; never infer emptiness from keywords in real memories.
_EMPTY_NATIVE_DOCUMENTS = {
    'memory_summary.md': 'ffc5737a4e8d67beb69672023126d4760489b54f50e35b7ffb797d1fba1879bd',
    'MEMORY.md': '554b84ec62c5adbdeb783fc576d02b92cafd5d1db00c770f85c89f0a6b724eab',
}


def native_memory_directory(owner):
    # Match native fresh-profile selection; never silently replace existing v1 memory.
    legacy = owner / 'memories'
    return legacy if legacy.exists() or legacy.is_symlink() else owner / 'memories_v2'


# 没有填写个人指令的账号都用这一份，大家的回复方式才一致；自己填写后以自己的为准
DEFAULT_INSTRUCTIONS = Path(__file__).with_name('default_instructions.md').read_bytes().decode('utf-8')

# 用户明确要求记住的内容，按 Harness 的约定存成一条一个文件的小笔记，之后由原生整理并入汇总
NOTE_ID = re.compile(r'\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(note|forget)-[0-9a-f]{12}')


def instruction_file(data_dir, relative, digest, actor_id, scope):
    """Resolve only immutable files inside the account's own instruction namespace."""
    root=Path(data_dir).resolve()
    parts=Path(relative).parts
    if len(parts)!=6 or parts[:2]!=('controlled-work','instructions') or parts[2]!=UUID(actor_id).hex or parts[3]!=('personal' if scope=='personal' else UUID(scope).hex) or parts[5]!='AGENTS.md':
        raise ValueError('Instruction path does not match its owner and scope')
    if UUID(parts[2]).hex!=parts[2] or UUID(parts[4]).hex!=parts[4]:
        raise ValueError('Invalid instruction namespace')
    path=root.joinpath(*parts)
    for item in (path,*path.parents):
        if item==root.parent: break
        if item.is_symlink() or item.is_junction(): raise ValueError('Instruction links are forbidden')
    if not path.resolve().is_relative_to(root): raise ValueError('Instruction path escapes data directory')
    raw=path.read_bytes()
    if len(raw)>64000 or sha256(raw).hexdigest()!=digest: raise ValueError('Instruction file hash mismatch')
    return raw.decode('utf-8')


class PersonalizationStore:
    def __init__(self, url, data_dir):
        self.url = url
        self.data_dir = Path(data_dir)
        self.team_instructions = None  # 团队项目的说明从团队工作取，启动时接上

    def native_directory(self, actor_id, *, create=False):
        directory = self.data_dir.resolve()
        for part in ('controlled-work', 'native', UUID(actor_id).hex):
            directory = directory / part
            if directory.is_symlink() or directory.is_junction():
                raise WorkspaceConflictError('Native memory links are forbidden')
            if create:
                directory.mkdir(mode=0o700, exist_ok=True)
        return directory

    def _read(self, relative, digest, actor_id, scope):
        if relative is None: return ''
        try:
            return instruction_file(self.data_dir,relative,digest,actor_id,scope)
        except (OSError,ValueError) as error:
            raise WorkspaceConflictError('指令文件缺失或校验失败，请检查受控存储后重试') from error

    def _personal(self, row, actor_id):
        """实际生效的个人指令、受控文件路径和校验值；没填或留空时用默认的一份，没有受控文件。"""
        text = self._read(row['instructions_path'],row['instructions_sha256'],actor_id,'personal')
        if text.strip(): return text,row['instructions_path'],row['instructions_sha256']
        return DEFAULT_INSTRUCTIONS,None,sha256(DEFAULT_INSTRUCTIONS.encode()).hexdigest()

    def _write(self, actor_id, scope, content):
        if len(content)>16000: raise WorkspaceConflictError('Instructions exceed 16000 characters')
        actor_id=UUID(actor_id).hex;scope='personal' if scope=='personal' else UUID(scope).hex
        relative=f'controlled-work/instructions/{actor_id}/{scope}/{uuid4().hex}/AGENTS.md'
        root=self.data_dir.resolve()
        path=root/relative
        directory=root
        for part in Path(relative).parts[:-1]:
            directory=directory/part
            if directory.is_symlink() or directory.is_junction(): raise WorkspaceConflictError('Instruction links are forbidden')
            directory.mkdir(mode=0o700,exist_ok=True)
        raw=content.encode('utf-8')
        # Immutable revision first; a rolled-back DB write can only leave an unreferenced file.
        with path.open('xb') as stream:
            if os.name!='nt': os.chmod(path,0o600)
            stream.write(raw);stream.flush();os.fsync(stream.fileno())
        return relative,sha256(raw).hexdigest()

    def _settings(self, db, actor_id):
        _actor(db, actor_id)
        db.execute('INSERT INTO personalizations(owner_id,memory_since) SELECT id,created_at::timestamptz FROM identity_users WHERE id=%s ON CONFLICT DO NOTHING', (actor_id,))
        return _one(db, 'SELECT * FROM personalizations WHERE owner_id=%s FOR UPDATE', (actor_id,))

    def _bump(self, db, actor_id):
        db.execute('UPDATE personalizations SET memory_epoch=memory_epoch+1 WHERE owner_id=%s', (actor_id,))
        db.execute("UPDATE memory_extractions SET status='discarded' WHERE owner_id=%s AND status='pending'", (actor_id,))

    def get(self, actor_id):
        with transaction(self.url, write=True) as db:
            row = self._settings(db, actor_id)
            legacy_count = db.execute('SELECT count(*) FROM personal_memories WHERE owner_id=%s', (actor_id,)).fetchone()[0]
            signals = db.execute('SELECT count(*) FROM card_signals WHERE owner_id=%s', (actor_id,)).fetchone()[0]
            try: count=len(self.memories(actor_id)['items'])
            except WorkspaceConflictError: count=1  # Keep the switch and reset accessible when an optional memory file needs repair.
            instructions, path, _ = self._personal(row,actor_id)
            return {key: row[key] for key in ('revision','memory_enabled','memory_use','history_search','updated_at')} | {'memory_count':count,'legacy_memory_count':legacy_count,'card_signal_count':signals,'instructions':instructions,'instructions_default':path is None}

    def update(self, actor_id, revision, changes):
        with transaction(self.url, write=True) as db:
            row = self._settings(db, actor_id)
            _revision(row, revision)
            if not changes or not changes.keys() <= {'memory_enabled','memory_use','history_search','instructions'}:
                raise WorkspaceConflictError('No valid changes supplied')
            if 'memory_enabled' in changes and changes['memory_enabled'] != row['memory_enabled']:
                self._bump(db, actor_id)
                db.execute('UPDATE personalizations SET memory_since=now() WHERE owner_id=%s', (actor_id,))
            changes=changes.copy()
            if 'instructions' in changes:
                changes['instructions_path'],changes['instructions_sha256']=self._write(actor_id,'personal',changes.pop('instructions'))
            db.execute('UPDATE personalizations SET '+','.join(key+'=%s' for key in changes)+',revision=revision+1,updated_at=now() WHERE owner_id=%s', (*changes.values(),actor_id))
            return self.get(actor_id)

    def _project(self, db, actor_id, project_id, write=False):
        _actor(db, actor_id)
        row = _one(db,'SELECT * FROM projects WHERE id=%s AND owner_id=%s',(project_id,actor_id))
        if not row:
            raise WorkspaceNotFoundError('Project not found')
        if write and row['removed']:
            raise WorkspaceAccessError('Removed project is read-only')
        return row

    def project(self, actor_id, project_id, connection=None):
        with transaction(self.url, write=True, connection=connection) as db:
            self._project(db,actor_id,project_id)
            settings = self._settings(db,actor_id)
            row = _one(db,'SELECT revision,content_path,content_sha256,updated_at FROM project_instructions WHERE project_id=%s',(project_id,)) or {'revision':0,'content_path':None,'content_sha256':None,'updated_at':None}
            content=self._read(row['content_path'],row['content_sha256'],actor_id,project_id) if row['content_path'] is not None else None
            return {'revision':row['revision'],'updated_at':row['updated_at'],'content':content,'source':'project' if content is not None else 'personal',
                'effective_content':content if content is not None else self._personal(settings,actor_id)[0]}

    def sync_team(self, db, actor_id, project):
        """团队项目的说明是大家共用的一份，运行前换成最新的；内容没变就不动，接着聊不会断开。"""
        text=self.team_instructions(db,actor_id,project['team_id'],project['title'])
        digest=sha256(text.encode('utf-8')).hexdigest()
        row=_one(db,'SELECT content_sha256 FROM project_instructions WHERE project_id=%s',(project['id'],))
        if row and row['content_sha256']==digest: return
        relative,digest=self._write(actor_id,project['id'],text)
        db.execute('INSERT INTO project_instructions(project_id,content_path,content_sha256) VALUES(%s,%s,%s) ON CONFLICT(project_id) DO UPDATE SET content_path=EXCLUDED.content_path,content_sha256=EXCLUDED.content_sha256,revision=project_instructions.revision+1,updated_at=now()', (project['id'],relative,digest))

    def save_project(self, actor_id, project_id, revision, content):
        with transaction(self.url, write=True) as db:
            self._settings(db,actor_id)
            if self._project(db,actor_id,project_id,write=True)['team_id']: raise WorkspaceAccessError('Team project instructions are shared')
            row = _one(db,'SELECT revision FROM project_instructions WHERE project_id=%s',(project_id,)) or {'revision':0}
            _revision(row,revision)
            if content is not None and not content.strip(): raise WorkspaceConflictError('Project instructions must not be empty')
            relative,digest=self._write(actor_id,project_id,content) if content is not None else (None,None)
            db.execute('INSERT INTO project_instructions(project_id,content_path,content_sha256) VALUES(%s,%s,%s) ON CONFLICT(project_id) DO UPDATE SET content_path=EXCLUDED.content_path,content_sha256=EXCLUDED.content_sha256,revision=project_instructions.revision+1,updated_at=now()', (project_id,relative,digest))
            return self.project(actor_id,project_id)

    def memories(self, actor_id):
        with transaction(self.url) as db:
            _actor(db,actor_id)
        root = native_memory_directory(self.native_directory(actor_id))
        if root.is_symlink() or root.is_junction():
            raise WorkspaceConflictError('Native memory links are forbidden')
        items = [{'id':note['id'],'content':note['text'],'revision':0,'updated_at':datetime.fromtimestamp(note['saved'],UTC).isoformat(),
                  'source_conversation_id':None,'source_title':None} for note in reversed(self.notes(actor_id)) if note['kind'] == 'note']
        for name in ('memory_summary.md', 'MEMORY.md'):
            path = root / name
            if path.is_symlink() or path.is_junction():
                raise WorkspaceConflictError('Native memory links are forbidden')
            if not path.exists():
                continue
            try:
                fd=os.open(path,os.O_RDONLY|getattr(os,'O_NOFOLLOW',0)|getattr(os,'O_BINARY',0))
                with os.fdopen(fd,'rb') as stream:
                    raw=stream.read(1048577)
                    updated=os.fstat(stream.fileno()).st_mtime
                content=raw.decode('utf-8')
            except (OSError,UnicodeError) as error:
                raise WorkspaceConflictError('原生记忆暂时无法读取，请稍后重试') from error
            if len(raw) > 1048576:
                raise WorkspaceConflictError('原生记忆文件过大，暂时无法显示')
            if content.strip() and sha256(' '.join(content.split()).encode()).hexdigest() != _EMPTY_NATIVE_DOCUMENTS[name]:
                items.append({'id':name,'content':content,'revision':0,'updated_at':datetime.fromtimestamp(updated,UTC).isoformat(),
                              'source_conversation_id':None,'source_title':None})
        return {'items':items}

    def _notes_directory(self, actor_id, *, create=False):
        directory = native_memory_directory(self.native_directory(actor_id, create=create))
        for part in (None, 'extensions', 'ad_hoc', 'notes'):
            directory = directory / part if part else directory
            if directory.is_symlink() or directory.is_junction():
                raise WorkspaceConflictError('Native memory links are forbidden')
            if create:
                directory.mkdir(mode=0o700, exist_ok=True)
        return directory

    def _summary_time(self, actor_id):
        path = native_memory_directory(self.native_directory(actor_id)) / 'memory_summary.md'
        return path.stat().st_mtime if path.is_file() and not path.is_symlink() else 0

    def notes(self, actor_id):
        """用户要求记住的内容，从早到晚。每次对话都直接带上，不等原生整理。"""
        directory = self._notes_directory(actor_id)
        rows = []
        for path in sorted(directory.glob('*.md')) if directory.is_dir() else ():
            match = NOTE_ID.fullmatch(path.stem)
            if not match or path.is_symlink() or not path.is_file():
                continue
            try:
                text, saved = path.read_text(encoding='utf-8').strip(), path.stat().st_mtime
            except (OSError, UnicodeError):
                continue
            rows.append({'id':path.stem, 'text':text, 'kind':match[1], 'saved':saved})
        return rows

    def note_lines(self, actor_id):
        """带进对话的内容：仍有效的笔记；撤销说明只在汇总重新整理之前需要。"""
        summary = self._summary_time(actor_id)
        return [row for row in self.notes(actor_id) if row['kind'] == 'note' or row['saved'] >= summary]

    def _write_note(self, actor_id, kind, text):
        note = f"{datetime.now(UTC):%Y-%m-%dT%H-%M-%S}-{kind}-{uuid4().hex[:12]}"
        path = self._notes_directory(actor_id, create=True) / (note + '.md')
        with path.open('x', encoding='utf-8', newline='\n') as stream:
            if os.name != 'nt': os.chmod(path, 0o600)
            stream.write(text + '\n'); stream.flush(); os.fsync(stream.fileno())
        return note

    def add_note(self, actor_id, text, epoch, connection=None):
        """写入一条笔记；记忆已关闭或已清除（代次变化）时不写，返回 None。"""
        with transaction(self.url, write=True, connection=connection) as db:
            row = self._settings(db, actor_id)
            if not row['memory_enabled'] or row['memory_epoch'] != epoch:
                return None
            return self._write_note(actor_id, 'note', text)

    def remove_note(self, actor_id, note, connection=None):
        """撤销一条笔记，返回它的内容；已不存在时返回 None。"""
        with transaction(self.url, write=True, connection=connection) as db:
            self._settings(db, actor_id)
            row = next((row for row in self.notes(actor_id) if row['id'] == note and row['kind'] == 'note'), None)
            if row is None:
                return None
            if row['saved'] < self._summary_time(actor_id):
                # 可能已并入汇总：留一条撤销说明，让原生整理时一并去掉
                self._write_note(actor_id, 'forget', '用户已撤销下面这条记忆，请从所有记忆文件中删除，不再采用：\n' + row['text'])
            (self._notes_directory(actor_id) / (note + '.md')).unlink(missing_ok=True)
            return row['text']

    def clear_notes(self, actor_id):
        directory = self._notes_directory(actor_id)
        for row in self.notes(actor_id):
            (directory / (row['id'] + '.md')).unlink(missing_ok=True)

    def mark_notes(self, actor_id, rows):
        """给每条记忆标明现在是否还在用。"""
        if any(row.get('memories') for row in rows):
            kept = {note['id'] for note in self.notes(actor_id)}
            for row in rows:
                for memory in row.get('memories') or []:
                    memory['active'] = memory['id'] in kept
        return rows

    def snapshot(self, *, actor_id, mode, project_id=None, connection=None):
        with transaction(self.url, write=True, connection=connection) as db:
            row=self._settings(db,actor_id)
            instructions, revision, source = '',0,'none'
            relative,digest,scope=None,None,'personal'
            if mode in ('chat', 'work'):
                own,relative,digest=self._personal(row,actor_id)
                instructions,revision,source=own,row['revision'],'personal'
                if project_id:
                    place=self._project(db,actor_id,project_id)
                    if place['team_id'] and self.team_instructions: self.sync_team(db,actor_id,place)
                    project=_one(db,'SELECT * FROM project_instructions WHERE project_id=%s',(project_id,))
                    if project and project['content_path'] is not None:
                        relative,digest,revision,source,scope=project['content_path'],project['content_sha256'],project['revision'],'project',project_id
                        instructions=self._read(relative,digest,actor_id,scope)
            # 项目指令叠加在个人指令之上：两份各自冻结，由 Harness 按全局、项目两级读取
            personal={}
            if source=='project':
                text,path,sha=self._personal(row,actor_id)
                personal={'personal_instructions':text,'personal_instruction_path':path,'personal_instruction_sha256':sha}
            try: refs=[{'file':item['id'],'sha256':sha256(item['content'].encode()).hexdigest()} for item in self.memories(actor_id)['items']] if row['memory_use'] else []
            except WorkspaceConflictError: refs=[]
            return {'instruction_source':source,'instruction_revision':revision,'instructions':instructions,'instruction_path':relative,'instruction_sha256':digest,'instruction_scope':scope,'memory_refs':refs,'memory_epoch':row['memory_epoch'],'memory_enabled':row['memory_enabled'],'memory_use':row['memory_use'],'history_search':row['history_search'],**personal}



class SettingsUpdate(BaseModel):
    model_config=ConfigDict(extra='forbid')
    revision:int=Field(ge=1)
    memory_enabled:bool|None=None
    memory_use:bool|None=None
    history_search:bool|None=None
    instructions:str|None=Field(default=None,max_length=16000)

class InstructionsUpdate(BaseModel):
    model_config=ConfigDict(extra='forbid')
    revision:int=Field(ge=0)
    content:str|None=Field(max_length=16000)
    @field_validator('content')
    @classmethod
    def nonblank(cls,value):
        if value is not None and not value.strip(): raise ValueError('Instructions must not be empty; use null to restore personal instructions')
        return value


def create_personalization_router(store,current_user,reset_memory):
    router=APIRouter()
    @router.get('/api/personalization')
    def get(request:Request): return store.get(current_user(request)['id'])
    @router.patch('/api/personalization')
    def update(request:Request,body:SettingsUpdate):
        values=body.model_dump(exclude={'revision'},exclude_unset=True)
        if not values or any(value is None for value in values.values()): raise HTTPException(422,'Invalid empty settings')
        return store.update(current_user(request)['id'],body.revision,values)
    @router.get('/api/projects/{project_id}/instructions')
    def project(request:Request,project_id:str): return store.project(current_user(request)['id'],project_id)
    @router.put('/api/projects/{project_id}/instructions')
    def project_update(request:Request,project_id:str,body:InstructionsUpdate): return store.save_project(current_user(request)['id'],project_id,body.revision,body.content)
    @router.get('/api/personalization/memories')
    def memories(request:Request): return store.memories(current_user(request)['id'])
    @router.delete('/api/personalization/memories',status_code=204)
    def clear(request:Request):
        reset_memory(current_user(request)['id'])
        return Response(status_code=204)
    @router.delete('/api/personalization/memories/{note_id}',status_code=204)
    def forget(request:Request,note_id:str):
        # 只有用户要求记住的内容能单条撤销，原生整理出的汇总文件不能单独删
        if store.remove_note(current_user(request)['id'],note_id) is None: raise HTTPException(404,'这条记忆已不存在')
        return Response(status_code=204)
    return router
