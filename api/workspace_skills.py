"""Owned skill packages; discovery and SKILL.md interpretation belong to Codex."""
import base64
import io
import re
import stat
from pathlib import PurePosixPath
from urllib.parse import quote
from uuid import UUID, uuid4, uuid5
from zipfile import ZipFile, BadZipFile

from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import Response
from api.skill_catalog import catalog, digest
from pydantic import BaseModel, ConfigDict, Field
from psycopg.types.json import Jsonb
from api.database import _actor, _one, _rows, _resource, _revision, WorkspaceConflictError, WorkspaceNotFoundError, WorkspaceAccessError
from api.postgres import transaction

MAX_BYTES=1024*1024


def package(raw, filename):
    if not raw or len(raw)>MAX_BYTES: raise ValueError('技能包不能为空或超过 1 MB')
    if filename.lower().endswith('.md'):
        entries=[('SKILL.md',raw)]
    elif filename.lower().endswith('.zip'):
        with ZipFile(io.BytesIO(raw)) as archive:
            infos=archive.infolist()
            if len(infos)>100 or sum(i.file_size for i in infos)>MAX_BYTES: raise ValueError('技能包最多 100 个文件、解压后不超过 1 MB')
            entries=[]
            for item in infos:
                if item.flag_bits&1 or stat.S_IFMT(item.external_attr>>16) not in (0,stat.S_IFREG,stat.S_IFDIR): raise ValueError('不支持加密文件或链接')
                name=item.filename.rstrip('/') if item.is_dir() else item.filename
                parts=name.split('/')
                if len(parts)>6 or any(not p or p in ('.','..') or len(p)>80 or p[-1] in '. ' or re.search(r'[\\<>:"|?*\x00-\x1f]',p) or re.fullmatch(r'(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?',p) for p in parts): raise ValueError('技能包包含不安全路径')
                if not item.is_dir(): entries.append((name,archive.read(item)))
            roots=[name for name,_ in entries if name.endswith('/SKILL.md') or name=='SKILL.md']
            if len(roots)!=1: raise ValueError('一个技能包必须包含一个 SKILL.md')
            prefix=roots[0][:-len('SKILL.md')]
            if any(not name.startswith(prefix) for name,_ in entries): raise ValueError('所有文件必须位于技能目录内')
            entries=[(name[len(prefix):],data) for name,data in entries]
    else: raise ValueError('请选择 SKILL.md 或技能 ZIP 包')
    if len({name.casefold() for name,_ in entries})!=len(entries): raise ValueError('技能包包含重名文件')
    files={name:base64.b64encode(data).decode() for name,data in entries}
    text=base64.b64decode(files['SKILL.md']).decode('utf-8-sig')
    if not text.strip() or '\0' in text: raise ValueError('SKILL.md 必须是 UTF-8 文本')
    return files


def described(files):
    """技能自己写的一句说明，在 SKILL.md 开头的 description 里。"""
    head=re.match(r'---\r?\n(.*?)\r?\n---',base64.b64decode(files['SKILL.md']).decode('utf-8-sig'),re.S)
    line=head and re.search(r'^description:[ \t]*(?:[|>][-+]?[ \t]*\r?\n[ \t]+)?(.+?)[ \t]*$',head[1],re.M)
    return line[1].strip('"\'')[:200] if line else ''


class SkillStore:
    def __init__(self,url): self.url=url

    def _owned(self,db,actor,id,*,lock=False):
        _actor(db,actor)
        builtin=next((s for s in catalog(actor) if s['id']==id),None)
        if builtin: return builtin
        query='SELECT * FROM workspace_skills WHERE id=%s AND owner_id=%s'
        row=_one(db,query+(' FOR UPDATE' if lock else ''),(id,actor))
        if not row: raise WorkspaceNotFoundError('Skill not found')
        return row

    def _project(self,db,actor,id):
        row=_resource(db,'projects',id,actor,write=True)
        if row['removed']: raise WorkspaceAccessError('Removed project is read-only')

    def list(self,actor,project_id=None):
        with transaction(self.url) as db:
            _actor(db,actor)
            if project_id: _resource(db,'projects',project_id,actor)
            builtin=catalog(actor)
            rows=_rows(db,'SELECT id,title,project_id,revision,enabled,updated_at,files FROM workspace_skills WHERE owner_id=%s AND (project_id IS NULL OR project_id=%s) AND id<>ALL(%s) ORDER BY _order DESC',(actor,project_id,[s['id'] for s in builtin]))
            return [self._public(r|{'description':described(r['files'])}) for r in rows]+[self._public(r) for r in builtin]

    def add(self,actor,title,files,project_id=None,id=None):
        with transaction(self.url,write=True) as db:
            _actor(db,actor)
            if project_id: self._project(db,actor,project_id)
            db.execute('SELECT id FROM identity_users WHERE id=%s FOR UPDATE',(actor,))
            if id:
                existing=_one(db,'SELECT id FROM workspace_skills WHERE id=%s AND owner_id=%s',(id,actor))
                if existing: return existing
            builtin_ids=[s['id'] for s in catalog(actor)]
            if db.execute('SELECT count(*) FROM workspace_skills WHERE owner_id=%s AND id<>ALL(%s)',(actor,builtin_ids)).fetchone()[0]>=20: raise WorkspaceConflictError('最多保存 20 个技能，请先移除不用的技能')
            return _one(db,'INSERT INTO workspace_skills(id,owner_id,project_id,title,files,sha256,enabled) VALUES(%s,%s,%s,%s,%s,%s,true) RETURNING id',(id or str(uuid4()),actor,project_id,title,Jsonb(files),digest(files)))

    def _public(self,row):
        return {k:v for k,v in row.items() if k not in ('files','sha256','about')}

    def get(self,actor,id):
        with transaction(self.url) as db:
            row=self._owned(db,actor,id)
            public=row if row.get('builtin') else {k:row[k] for k in ('id','title','enabled','revision','project_id')}
            return self._public(public)|{'content':row.get('about') or base64.b64decode(row['files']['SKILL.md']).decode('utf-8-sig'),'files':list(row['files'])}

    def bundle(self,actor,id):
        """自己加的技能打包下载；传回来还是同一个技能。"""
        with transaction(self.url) as db:
            row=self._owned(db,actor,id)
            if row.get('builtin'): raise WorkspaceNotFoundError('Skill not found')
        output=io.BytesIO()
        with ZipFile(output,'w') as archive:
            for name,data in row['files'].items(): archive.writestr(name,base64.b64decode(data))
        return row['title'],output.getvalue()

    def change(self,actor,id,revision,enabled):
        with transaction(self.url,write=True) as db:
            row=self._owned(db,actor,id,lock=True)
            if row.get('builtin'):
                if enabled is not True: raise WorkspaceConflictError('内置技能始终启用，不能停用或移除')
                return
            _revision(row,revision)
            if row['project_id']: self._project(db,actor,row['project_id'])
            if enabled is None: db.execute('DELETE FROM workspace_skills WHERE id=%s',(id,))
            else: db.execute('UPDATE workspace_skills SET enabled=%s,revision=revision+1,updated_at=now() WHERE id=%s',(enabled,id))

    def freeze(self,db,actor,project_id,selected,mode):
        _actor(db,actor)
        if mode!='work':
            if selected: raise WorkspaceConflictError('技能只能用在交给 AI 做的事里')
            return []
        builtin=catalog(actor)
        rows=_rows(db,'SELECT id,title,revision,files,sha256 FROM workspace_skills WHERE owner_id=%s AND enabled AND (project_id IS NULL OR project_id=%s) AND id<>ALL(%s) ORDER BY _order',(actor,project_id,[s['id'] for s in builtin]))
        rows.extend({k:s[k] for k in ('id','title','revision','files','sha256','slug') if k in s} for s in builtin)
        selected=set(selected)
        if not selected<= {r['id'] for r in rows}: raise WorkspaceConflictError('所选技能已停用、移除或不属于当前项目，请重新选择')
        return [r|{'explicit':r['id'] in selected} for r in rows]

    def available_versions(self,db,actor,project_id,skill_ids):
        """Check a running snapshot without loading private package contents."""
        requested=set(skill_ids)
        versions={s['id']:(s['revision'],s['sha256']) for s in catalog(actor) if s['id'] in requested}
        private_ids=requested-versions.keys()
        if private_ids:
            rows=db.execute('SELECT id,revision,sha256 FROM workspace_skills WHERE owner_id=%s AND enabled AND (project_id IS NULL OR project_id=%s) AND id=ANY(%s)',(actor,project_id,list(private_ids)))
            versions.update((id,(revision,sha)) for id,revision,sha in rows)
        return versions


class SkillChange(BaseModel):
    model_config=ConfigDict(extra='forbid')
    revision:int=Field(gt=0)
    enabled:bool|None


def create_skills_router(store,current_user,artifacts):
    router=APIRouter()
    @router.get('/api/skills')
    def listing(request:Request,project_id:str|None=None): return store.list(current_user(request)['id'],project_id)
    @router.post('/api/skills/from-file/{file_id}',status_code=201)
    def save_artifact(request:Request,file_id:UUID):
        actor=current_user(request)['id']
        row,path=artifacts.download(actor,str(file_id))
        name=PurePosixPath(row['path'])
        if row['kind']!='artifact': raise HTTPException(422,'请选择生成的技能成果')
        if row['validation'].get('format')=='skill':
            try: files=package(path.read_bytes(),'skill.zip')
            except (ValueError,BadZipFile,UnicodeError,RuntimeError) as error: raise HTTPException(422,'技能包无效') from error
            return store.add(actor,name.name.removesuffix('.skill.zip')[:80],files,row['project_id'],str(uuid5(UUID(actor),'artifact/'+str(file_id))))
        if name.name!='SKILL.md': raise HTTPException(422,'请选择生成的 SKILL.md 成果')
        try:
            prefix=name.parent.as_posix()+'/' if name.parent.as_posix()!='.' else ''
            output=io.BytesIO()
            with ZipFile(output,'w') as archive:
                for item in artifacts.list_files(actor,run=row['run_id']):
                    if item['path'].startswith(prefix):
                        _,source=artifacts.download(actor,item['id'])
                        if output.tell()+source.stat().st_size>MAX_BYTES: raise ValueError('package_size')
                        archive.writestr(item['path'][len(prefix):],source.read_bytes())
            files=package(output.getvalue(),'skill.zip')
        except (ValueError,KeyError,UnicodeError) as error: raise HTTPException(422,'技能文件无效') from error
        return store.add(actor,(name.parent.name or '新技能')[:80],files,row['project_id'],str(uuid5(UUID(actor),'artifact/'+str(file_id))))
    @router.post('/api/skills',status_code=201)
    async def upload(request:Request,title:str,filename:str,project_id:str|None=None):
        actor=current_user(request)['id']
        if not 1<=len(title.strip())<=80: raise HTTPException(422,'技能名称须为 1–80 字符')
        raw=bytearray()
        async for chunk in request.stream():
            raw.extend(chunk)
            if len(raw)>MAX_BYTES: raise HTTPException(413,'技能包不能超过 1 MB')
        try: files=package(bytes(raw),filename)
        except (ValueError,KeyError,BadZipFile,UnicodeError,RuntimeError) as error: raise HTTPException(422,'技能文件无效，请检查格式、路径、编码和大小') from error
        return store.add(actor,title.strip(),files,project_id)
    @router.get('/api/skills/{id}')
    def get(request:Request,id:str): return store.get(current_user(request)['id'],id)
    @router.get('/api/skills/{id}/download')
    def download(request:Request,id:str):
        title,raw=store.bundle(current_user(request)['id'],id)
        return Response(raw,media_type='application/zip',headers={'Content-Disposition':"attachment; filename*=UTF-8''"+quote(title+'.zip',safe=''),'Cache-Control':'no-store'})
    @router.patch('/api/skills/{id}',status_code=204)
    def change(request:Request,id:str,body:SkillChange): store.change(current_user(request)['id'],id,body.revision,body.enabled)
    return router
