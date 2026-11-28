import base64
import importlib.util
import io
from pathlib import Path
from uuid import uuid4
from zipfile import ZipFile

import pytest

from api.skill_catalog import catalog
from api.workspace_files import FileValidationError, inspect_content, stored_file
from api.codex_runtime import _configuration


def deck(*, target='slides/slide1.xml', body='Synthetic slide', macro=False):
    output=io.BytesIO()
    with ZipFile(output,'w') as z:
        content='application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'
        if macro: content='application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml'
        z.writestr('[Content_Types].xml',f'<Types><Override PartName="/ppt/presentation.xml" ContentType="{content}"/></Types>')
        z.writestr('_rels/.rels','<Relationships><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>')
        z.writestr('ppt/presentation.xml','<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId r:id="rId1"/></p:sldIdLst></p:presentation>')
        z.writestr('ppt/_rels/presentation.xml.rels',f'<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="{target}"/></Relationships>')
        z.writestr('ppt/slides/slide1.xml',f'<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:t>{body}</a:t></p:sld>')
    return output.getvalue()


def test_pptx_validation_and_storage(tmp_path):
    assert inspect_content('deck.pptx',deck())==('Synthetic slide',{'format':'pptx','slides':1})
    owner=uuid4()
    name=f'controlled-work/workspace-files/{owner.hex}/{uuid4().hex}/content.pptx'
    assert stored_file(tmp_path,name,str(owner))==tmp_path/name


@pytest.mark.parametrize('kwargs',[{'target':'../outside.xml'},{'target':'https://example.com/slide.xml'},
    {'body':''},{'body':'<!DOCTYPE x [<!ENTITY x "bad">]>'},{'macro':True}])
def test_pptx_rejects_unsafe_or_empty_packages(kwargs):
    with pytest.raises(FileValidationError): inspect_content('deck.pptx',deck(**kwargs))


def test_adapted_catalog_is_separate_and_contains_real_workflow():
    rows=catalog(str(uuid4()))
    for slug,module in [('documents','docx'),('presentations','pptx')]:
        row=next(r for r in rows if r['slug']==slug)
        assert row['adapted'] and row['builtin'] and not row['official'] and not row['enabled']
        skill=base64.b64decode(row['files']['SKILL.md']).decode()
        assert module in skill and 'render.py' in skill and 'outputs/' in skill
        assert set(row['files'])=={'SKILL.md','create.py','render.py','convert.py','assets/plugin-icon.png'}


def test_renderer_stays_inside_work_and_uses_existing_tools(tmp_path,monkeypatch,capsys):
    module_path=Path(__file__).parents[1]/'api/adapted_skills/render.py'
    spec=importlib.util.spec_from_file_location('artifact_render',module_path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    monkeypatch.chdir(tmp_path);(tmp_path/'work').mkdir()
    source=tmp_path/'sample.docx';source.write_bytes(b'fixture')
    with pytest.raises(ValueError): module.render(source,tmp_path/'outside')
    calls=[]
    def run(args,**kwargs):
        calls.append(args)
        assert kwargs['check'] and kwargs['timeout']<=60
        if Path(args[1]).name=='convert.py':
            (tmp_path/'work/preview/sample.pdf').write_bytes(b'%PDF synthetic')
        if Path(args[0]).name=='pdftotext': Path(args[-1]).write_text('Verified text',encoding='utf-8')
    monkeypatch.setattr(module.subprocess,'run',run)
    module.render(source,tmp_path/'work/preview')
    assert 'Verified text' in capsys.readouterr().out
    assert Path(calls[0][1]).name=='convert.py'
    assert [Path(c[0]).name for c in calls[1:]]==['pdfinfo','pdftotext','pdftoppm']
    with pytest.raises(FileExistsError): module.render(source,tmp_path/'work/preview')


def test_artifact_runtime_is_readonly_and_plan_keeps_outputs_readonly(tmp_path):
    import tomllib
    config={'binary':tmp_path/'bin/codex','catalog':tmp_path/'models.json','key_file':tmp_path/'key','file_work':True,'execution_mode':'plan'}
    parsed=tomllib.loads(_configuration(config,tmp_path/'home',tmp_path/'cwd',1234,None))
    permissions=parsed['permissions']['honghao']
    assert permissions['filesystem']['/opt/h07-artifacts']=='read'
    assert permissions['filesystem'][str(tmp_path/'cwd/outputs')]=='read'
    assert permissions['network']['enabled'] is False
