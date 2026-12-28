"""Pinned OpenAI packages plus our own document skills; runtime discovery still belongs to Codex."""
import base64
import hashlib
import json
from functools import lru_cache
from pathlib import Path
from uuid import UUID, uuid5

ROOT=Path(__file__).with_name('bundled_skills')
ADAPTED=Path(__file__).with_name('adapted_skills')
METADATA={
    'documents':('Documents','创建、编辑和检查 Word 文档。','使用 python-docx、LibreOffice 和 Poppler；参考 Codex 流程，采用开源生成引擎。','assets/plugin-icon.png'),
    'presentations':('Presentations','创建、编辑和检查演示文稿。','使用 python-pptx、LibreOffice 和 Poppler；参考 Codex 流程，采用开源生成引擎。','assets/plugin-icon.png'),
    'skill-creator':('Skill Creator','通过对话创建和完善可重复使用的技能。','说明文件可直接生成；脚本校验需要 PyYAML。',None),
    'pdf':('PDF','读取、生成和检查 PDF，关注页面排版与渲染效果。','需要受控 PDF 运行库、页面渲染工具和可嵌入的中文字体。','assets/pdf.png'),
}

def digest(files):
    """Stable package digest used by both saved and release-provided skills."""
    return hashlib.sha256(json.dumps(files,sort_keys=True,separators=(',',':')).encode()).hexdigest()

@lru_cache
def packages():
    result=[]
    for slug,source in json.loads((ROOT/'sources.json').read_text()).items():
        files={}
        for name,expected in source['files'].items():
            raw=(ROOT/slug/name).read_bytes()
            if hashlib.sha256(raw).hexdigest()!=expected: raise ValueError('Official skill package changed')
            files[name]=base64.b64encode(raw).decode()
        title,description,requirements,icon=METADATA[slug]
        result.append(dict(slug=slug,title=title,description=description,requirements=requirements,icon=icon,source=source['source'],files=files,sha256=digest(files),adapted=False))
    for slug in ('documents','presentations'):
        title,description,requirements,icon=METADATA[slug]
        paths={'create.py':ADAPTED/slug/'create.py',icon:ADAPTED/slug/'plugin-icon.png','SKILL.md':ADAPTED/slug/'SKILL.md',
               'render.py':ADAPTED/'render.py','convert.py':ADAPTED/'convert.py'}
        files={name:base64.b64encode(path.read_bytes()).decode() for name,path in paths.items()}
        result.append(dict(slug=slug,title=title,description=description,requirements=requirements,icon=icon,source=None,files=files,sha256=digest(files),adapted=True))
    return result

def catalog(actor):
    return [dict(row,id=str(uuid5(UUID(actor),('adapted/' if row['adapted'] else 'openai/')+row['slug'])),project_id=None,revision=1,enabled=True,official=not row['adapted'],builtin=True) for row in packages()]
