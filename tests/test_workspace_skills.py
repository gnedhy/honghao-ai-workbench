import base64
from pathlib import Path
import io
from zipfile import ZipFile, ZipInfo
import pytest
from api.workspace_skills import digest, package, SkillStore
from api.native_skills import prepare,configure
from api.postgres import transaction
from tests.test_ai_workspace import workspace,login,submit

RAW=b'---\nname: demo\ndescription: Inspect synthetic records\n---\nUse scripts/check.py.\n'

def archive(entries):
    output=io.BytesIO()
    with ZipFile(output,'w') as zip:
        for name,data in entries: zip.writestr(name,data)
    return output.getvalue()

def test_package_boundaries():
    files=package(archive([('demo/SKILL.md',RAW),('demo/scripts/check.py',b'print(42)')]),'demo.zip')
    assert set(files)=={'SKILL.md','scripts/check.py'}
    for entries in [[('../SKILL.md',RAW)],[('a/SKILL.md',RAW),('b/SKILL.md',RAW)],[('SKILL.md',RAW),('skill.md',RAW)],[('SKILL.md',RAW),('x',b'a'*1048576)],[('SKILL.md',RAW),('C:/x',b'x')]]:
        with pytest.raises(ValueError): package(archive(entries),'bad.zip')
    link=ZipInfo('link');link.external_attr=0o120777<<16
    with pytest.raises(ValueError): package(archive([('SKILL.md',RAW),(link,b'/etc/passwd')]),'bad.zip')

def test_owned_skills_and_frozen_selection(workspace,tmp_path):
    settings,client,users=workspace;login(client,'alice');actor=users[0]['id']
    created=client.post('/api/skills?title=Demo&filename=SKILL.md',content=RAW)
    assert created.status_code==201
    id=created.json()['id'];path='/api/skills/'+id
    assert client.get(path).json()['enabled'] is True
    store=SkillStore(settings.database_url)
    assert client.patch(path,json={'revision':1,'enabled':False}).status_code==204
    assert client.patch(path,json={'revision':1,'enabled':True}).status_code==409
    with transaction(settings.database_url) as db:
        assert id not in {r['id'] for r in store.freeze(db,actor,None,[],'work')}
    assert client.patch(path,json={'revision':2,'enabled':True}).status_code==204
    with transaction(settings.database_url) as db:
        snapshot=store.freeze(db,actor,None,[id],'work')
        assert store.freeze(db,actor,None,[],'chat')==[]
    paths=prepare(snapshot,tmp_path/'cwd')
    explicit_path, = (path for path,skill in paths.items() if skill['explicit'])
    class Rpc:
        def __init__(self): self.disabled=[]
        def call(self,method,params,deadline):
            if method=='skills/list':
                found=[{'path':path,'name':'demo','enabled':True} for path in paths]
                return {'data':[{'skills':[*found,{'path':'/host/SKILL.md','name':'host','enabled':True}],'errors':[]}]}
            self.disabled.append(params)
    rpc=Rpc();inputs=configure(rpc,tmp_path/'cwd',paths,0)
    assert inputs==[{'type':'skill','name':'demo','path':explicit_path}]
    assert rpc.disabled==[{'path':'/host/SKILL.md','enabled':False}]
    for username in ('bob','test-admin'):
        login(client,username)
        assert not [s for s in client.get('/api/skills').json() if not s.get('builtin')]
        assert client.get(path).status_code==404
        assert client.patch(path,json={'revision':2,'enabled':True}).status_code==404
    login(client,'alice')
    assert client.patch(path,json={'revision':3,'enabled':None}).status_code==204
    with transaction(settings.database_url) as db:
        with pytest.raises(Exception,match='所选技能'): store.freeze(db,actor,None,[id],'work')
    # A removed package cannot change a previously frozen audit record.
    assert base64.b64decode(paths[explicit_path]['files']['SKILL.md'])==RAW

def test_owner_downloads_a_package_that_can_be_added_again(workspace):
    _,client,_=workspace;login(client,'alice')
    raw=archive([('demo/SKILL.md',RAW),('demo/scripts/check.py',b'print(42)')])
    id=client.post('/api/skills?title=示例&filename=demo.zip',content=raw).json()['id']
    saved=client.get(f'/api/skills/{id}/download')
    assert saved.status_code==200
    assert package(saved.content,'demo.zip')==package(raw,'demo.zip')
    assert client.post('/api/skills?title=示例&filename=demo.zip',content=saved.content).status_code==201
    builtin=next(s['id'] for s in client.get('/api/skills').json() if s.get('builtin'))
    assert client.get(f'/api/skills/{builtin}/download').status_code==404
    login(client,'bob')
    assert client.get(f'/api/skills/{id}/download').status_code==404

def test_project_scope_and_submission(workspace):
    settings,client,users=workspace;login(client,'alice')
    project=client.post('/api/projects',json={'title':'技能项目'}).json()
    id=client.post('/api/skills?title=Project&filename=SKILL.md&project_id='+project['id'],content=RAW).json()['id']
    assert not [s for s in client.get('/api/skills').json() if not s.get('builtin')]
    assert len([s for s in client.get('/api/skills?project_id='+project['id']).json() if not s.get('builtin')])==1
    from uuid import uuid4
    body={'title':'测试','mode':'work','content':'测试技能','submission_key':str(uuid4()),'skill_ids':[id]}
    assert client.post('/api/conversation-submissions',json=body).status_code==409
    body['project_id']=project['id']
    receipt=client.post('/api/conversation-submissions',json=body)
    assert receipt.status_code==201
    assert receipt.json()['message']['skill_ids']==[id]
    assert client.get('/api/conversations/'+receipt.json()['conversation']['id']+'/messages').json()[0]['skill_ids']==[id]
    body['mode']='chat';body['submission_key']=str(uuid4())
    assert client.post('/api/conversation-submissions',json=body).status_code==409


from tests.test_ai_runtime import controlled,endpoint,ended

def test_controller_uses_native_skill_input(controlled):
    settings,client,users,_=controlled
    id=client.post('/api/skills?title=Demo&filename=SKILL.md',content=RAW).json()['id']
    from uuid import uuid4
    body={'title':'技能链路','mode':'work','content':'H07_SKILL','submission_key':str(uuid4()),'skill_ids':[id]}
    receipt=client.post('/api/conversation-submissions',json=body)
    assert receipt.status_code==201
    path=endpoint(receipt.json())
    assert client.post(path,json={}).status_code==200
    run=ended(client,path)
    assert run['status']=='completed',run
    assert any(p.get('text')=='已准备技能' for p in run['progress'])
    with transaction(settings.database_url) as db:
        skills=db.execute("SELECT personalization_snapshot->'skills' FROM task_runs WHERE id=%s",(run['id'],)).fetchone()[0]
    assert {s['title'] for s in skills if not s['explicit']}=={'做技能','PDF 文件','文档技能','演示文稿'}
    assert [s['id'] for s in skills if s['explicit']]==[id]


def test_official_catalog_is_owned_and_pinned(workspace):
    settings,client,users=workspace;login(client,'alice')
    rows=client.get('/api/skills').json()
    assert {r['slug']: r['title'] for r in rows if r.get('builtin')} == {
        'skill-creator': '做技能', 'pdf': 'PDF 文件',
        'documents': '文档技能', 'presentations': '演示文稿',
    }
    creator=next(r for r in rows if r.get('slug')=='skill-creator')
    pdf=next(r for r in rows if r.get('slug')=='pdf')
    assert creator['enabled'] and creator['official']
    for slug in ('documents','presentations'):
        item=next(r for r in rows if r.get('slug')==slug)
        assert item['adapted'] and item['builtin'] and not item['official'] and item['enabled']
        detail=client.get('/api/skills/'+item['id']).json()
        assert set(detail['files'])=={'SKILL.md','create.py','render.py','convert.py','assets/plugin-icon.png'}
        assert '什么时候用' in detail['content']

    path='/api/skills/'+creator['id']
    assert 'LICENSE.txt' in client.get(path).json()['files']
    assert client.patch(path,json={'revision':1,'enabled':True}).status_code==204
    assert client.get(path).json()['enabled']
    assert client.patch(path,json={'revision':1,'enabled':False}).status_code==409
    assert client.patch(path,json={'revision':1,'enabled':None}).status_code==409
    with transaction(settings.database_url) as db:
        assert not db.execute('SELECT 1 FROM workspace_skills WHERE owner_id=%s',(users[0]['id'],)).fetchone()
    login(client,'bob')
    assert client.get(path).status_code==404
    assert all(r['enabled'] for r in client.get('/api/skills').json())
    with transaction(settings.database_url) as db:
        assert not SkillStore(settings.database_url).available_versions(db,users[1]['id'],None,[creator['id']])


def test_builtin_refresh_preserves_frozen_run(workspace,monkeypatch):
    from api import workspace_skills
    settings,client,users=workspace;login(client,'alice')
    row=next(r for r in client.get('/api/skills').json() if r.get('slug')=='documents')
    path='/api/skills/'+row['id']
    store=SkillStore(settings.database_url)
    with transaction(settings.database_url) as db:
        frozen=next(s for s in store.freeze(db,users[0]['id'],None,[row['id']],'work') if s['id']==row['id'])
    original=workspace_skills.catalog
    def revised(actor):
        rows=original(actor)
        for r in rows:
            if r['slug']=='documents':
                files=r['files']|{'notes.txt':base64.b64encode(b'Updated reference').decode()}
                r.update(files=files,sha256=digest(files))
        return rows
    monkeypatch.setattr(workspace_skills,'catalog',revised)
    assert 'notes.txt' in client.get(path).json()['files']
    assert 'notes.txt' not in frozen['files'] and digest(frozen['files'])==frozen['sha256']
    with transaction(settings.database_url) as db:
        current=store.available_versions(db,users[0]['id'],None,[row['id']])
    assert current[row['id']][1]!=frozen['sha256']


def test_saved_builtin_titles_follow_catalog_without_renaming_uploaded_skills(workspace):
    from psycopg.types.json import Jsonb
    settings, client, users = workspace
    login(client, 'alice')
    actor = users[0]['id']
    builtin = {r['slug']: r['id'] for r in client.get('/api/skills').json() if r.get('builtin')}
    old_title = 'Documents（适配版）'
    uploaded = client.post('/api/skills', params={'title': old_title, 'filename': 'SKILL.md'}, content=RAW)
    assert uploaded.status_code == 201
    custom_id = uploaded.json()['id']
    titles = {builtin['documents']: '文档技能', builtin['presentations']: '演示文稿', custom_id: old_title}
    legacy_files=package(RAW,'SKILL.md')
    with transaction(settings.database_url, write=True) as db:
        for slug in ('documents', 'presentations'):
            db.execute('INSERT INTO workspace_skills(id,owner_id,title,enabled,revision,files,sha256) VALUES(%s,%s,%s,false,2,%s,%s)',
                       (builtin[slug], actor, titles[builtin[slug]]+'（适配版）',Jsonb(legacy_files),digest(legacy_files)))

    listed = {r['id']: r for r in client.get('/api/skills').json()}
    with transaction(settings.database_url) as db:
        frozen = {r['id']: r for r in SkillStore(settings.database_url).freeze(db, actor, None, [builtin['documents']], 'work')}
    for skill_id, title in titles.items():
        detail = client.get('/api/skills/'+skill_id).json()
        for row in (listed[skill_id], detail):
            assert (row['title'], row['enabled'], row['revision']) == (title, True, 1)
        assert (frozen[skill_id]['title'], frozen[skill_id]['revision']) == (title, 1)
        assert frozen[skill_id]['explicit'] == (skill_id == builtin['documents'])
        assert (frozen[skill_id]['files']==legacy_files) == (skill_id==custom_id)
    with transaction(settings.database_url,write=True) as db:
        assert db.execute('SELECT count(*) FROM workspace_skills WHERE owner_id=%s AND NOT enabled AND revision=2',(actor,)).fetchone()[0]==2
        db.execute("""INSERT INTO workspace_skills(id,owner_id,title,files,sha256)
                      SELECT gen_random_uuid()::text,%s,'draft',%s,%s FROM generate_series(1,18)""",
                   (actor,Jsonb(legacy_files),digest(legacy_files)))
    assert client.post('/api/skills?title=Twentieth&filename=SKILL.md',content=RAW).status_code==201
    assert client.post('/api/skills?title=OverLimit&filename=SKILL.md',content=RAW).status_code==409


def test_generated_skill_save_is_owned_complete_and_idempotent(controlled,tmp_path):
    from api.workspace_files import WorkspaceFiles
    settings,client,users,_=controlled
    receipt=submit(client);url=endpoint(receipt);client.post(url,json={});run=ended(client,url)
    output=next((settings.data_dir/'controlled-work/native').rglob('outputs'))
    folder=output/'record-review';folder.mkdir()
    (folder/'SKILL.md').write_bytes(RAW)
    (folder/'reference.md').write_text('Synthetic reference',encoding='utf-8')
    (folder/'scripts').mkdir();(folder/'assets').mkdir()
    (folder/'scripts/check.py').write_text('from pathlib import Path\nimport hashlib\nprint(hashlib.sha256((Path(__file__).resolve().parents[1]/"assets/icon.png").read_bytes()).hexdigest())',encoding='utf-8')
    image=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aH2kAAAAASUVORK5CYII=')
    (folder/'assets/icon.png').write_bytes(image)
    (output/'note.md').write_text('Other document',encoding='utf-8')
    with transaction(settings.database_url,write=True) as db:
        db.execute("UPDATE task_runs SET status='running',phase='generating',ended_at=NULL WHERE id=%s",(run['id'],))
    rows=WorkspaceFiles(settings.database_url,settings.data_dir).publish({**run,'owner_id':users[0]['id']},output.parent)
    file=next(r for r in rows if r['path'].endswith('.skill.zip'))
    assert file['validation']=={'format':'skill','files':4}
    url='/api/skills/from-file/'+file['id']
    first=client.post(url);assert first.status_code==201,first.text
    assert client.post(url).json()==first.json()
    saved=client.get('/api/skills/'+first.json()['id']).json()
    assert saved['enabled'] is True and saved['title']=='record-review'
    assert set(saved['files'])=={'SKILL.md','reference.md','scripts/check.py','assets/icon.png'}
    store=SkillStore(settings.database_url)
    with transaction(settings.database_url) as db: snapshot=store.freeze(db,users[0]['id'],None,[saved['id']],'work')
    cwd=tmp_path/'native';cwd.mkdir()
    paths=prepare(snapshot,cwd);root=Path(next(path for path,item in paths.items() if item['explicit'])).parent
    assert (root/'assets/icon.png').read_bytes()==image
    import subprocess,sys,hashlib
    result=subprocess.run([sys.executable,str(root/'scripts/check.py')],cwd=cwd,text=True,capture_output=True,check=True)
    assert result.stdout.strip()==hashlib.sha256(image).hexdigest()
    other=next(r for r in rows if r['id']!=file['id'])
    assert client.post('/api/skills/from-file/'+other['id']).status_code==422
    login(client,'bob');assert client.post(url).status_code==404


def test_generated_package_rejects_partial_unsafe_and_oversized_outputs(tmp_path):
    from api.workspace_files import WorkspaceFiles,FileValidationError
    store=WorkspaceFiles(None,tmp_path);output=tmp_path/'outputs';output.mkdir()
    loose=output/'loose.py';loose.write_text('print(1)')
    with pytest.raises(FileValidationError): store.validate_outputs(tmp_path)
    loose.unlink();root=output/'demo';root.mkdir();(root/'SKILL.md').write_bytes(RAW)
    (root/'data.bin').write_bytes(b'x'*1048576)
    with pytest.raises(FileValidationError): store.validate_outputs(tmp_path)
    (root/'data.bin').unlink();nested=root/'nested';nested.mkdir();(nested/'SKILL.md').write_bytes(RAW)
    with pytest.raises(FileValidationError): store.validate_outputs(tmp_path)
    (nested/'SKILL.md').unlink();nested.rmdir()
    import os
    os.link(root/'SKILL.md',root/'linked.md')
    with pytest.raises(FileValidationError): store.validate_outputs(tmp_path)
