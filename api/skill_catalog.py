"""Pinned OpenAI packages plus our own document skills; runtime discovery still belongs to Codex."""
import base64
import hashlib
import json
from functools import lru_cache
from pathlib import Path
from uuid import UUID, uuid5

ROOT=Path(__file__).with_name('bundled_skills')
ADAPTED=Path(__file__).with_name('adapted_skills')
# 名字、一句说明、什么时候用、会做什么、要提醒的
METADATA={
    'documents':('文档技能','写 Word，按要求排版和改格式','要写、改 Word 文件的时候。','按你的要求排版，改格式，留修改记录。',''),
    'presentations':('演示文稿','做 PPT，改版式和讲稿','要做、改 PPT 的时候。','按内容分页，做版式、图表和讲稿。',''),
    'pdf':('PDF 文件','读、合并、拆开和填写 PDF','要读、合并、拆开或填写 PDF 的时候。','读出文字和表格，合并、拆页、填表。','扫描的 PDF 识别文字会慢一些'),
    'skill-creator':('做技能','把你的做法变成 AI 会用的技能','有一套固定做法，想让 AI 以后都照着做。','问清用途、要给它什么、要出什么，再写成技能。',''),
}

def _facts(slug):
    title,description,when,does,note=METADATA[slug]
    return dict(slug=slug,title=title,description=description,requirements=note,about=f'## 什么时候用\n\n{when}\n\n## 会做什么\n\n{does}')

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
        result.append(dict(_facts(slug),source=source['source'],files=files,sha256=digest(files),adapted=False))
    for slug in ('documents','presentations'):
        paths={'create.py':ADAPTED/slug/'create.py','assets/plugin-icon.png':ADAPTED/slug/'plugin-icon.png','SKILL.md':ADAPTED/slug/'SKILL.md',
               'render.py':ADAPTED/'render.py','convert.py':ADAPTED/'convert.py'}
        files={name:base64.b64encode(path.read_bytes()).decode() for name,path in paths.items()}
        result.append(dict(_facts(slug),source=None,files=files,sha256=digest(files),adapted=True))
    return sorted(result,key=lambda row:list(METADATA).index(row['slug']))

def catalog(actor):
    return [dict(row,id=str(uuid5(UUID(actor),('adapted/' if row['adapted'] else 'openai/')+row['slug'])),project_id=None,revision=1,enabled=True,official=not row['adapted'],builtin=True) for row in packages()]
