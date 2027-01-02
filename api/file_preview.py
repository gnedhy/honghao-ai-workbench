"""Read-only local previews of the exact file version selected by the employee."""
from html import escape
from io import BytesIO
from pathlib import Path, PurePosixPath
from secrets import token_urlsafe
import subprocess
import sys

from openpyxl import load_workbook

from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse

from api.raster_images import FORMATS as IMAGE_FORMATS
from api.workspace_files import UPLOADS, FileValidationError, inspect_content

HEADERS = {
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
}

STYLE = """
*{box-sizing:border-box}
html{color:#262f36;background:#ebeff1;font:16px/1.8 system-ui,sans-serif;color-scheme:light}
body{margin:0;padding:clamp(12px,3vw,32px)}
header,main{max-width:49rem;margin-inline:auto}
header{padding:0 0 1rem}
header small{color:#52646f}header h1{font-size:1.1rem;margin:.15rem 0;overflow-wrap:anywhere}
:target body>header{display:none}
main{background:#fff;padding:clamp(22px,5.8vw,65px);min-height:65vh;border:1px solid #d8dfe2;box-shadow:0 3px 12px #2336420c}
p,pre,h2,td{overflow-wrap:anywhere;white-space:pre-wrap}
p,pre{margin:.7em 0}pre{font:inherit}
h2{font-size:1.16rem;line-height:1.5;margin:1.8em 0 .6em;color:#1e3945}
main>:first-child{margin-top:0}
.word>h2:first-child{font:650 clamp(24px,3.5vw,36px)/1.4 Georgia,"Songti SC","SimSun",serif;letter-spacing:.015em;color:#172f3b;padding-bottom:.7em;border-bottom:2px solid #335362}
.scroll{overflow:auto;margin:1.2em 0;overscroll-behavior-x:contain}
table{width:100%;border-collapse:collapse;font-size:.87rem;line-height:1.55;font-variant-numeric:tabular-nums}
td{padding:.65em .8em;border-bottom:1px solid #dee5e8;min-width:4.2em;vertical-align:top}
tr:nth-child(even){background:#f5f8f9}
.sheet table{width:max-content;min-width:100%}
.sheet td{max-width:20em;overflow-wrap:break-word}
.sheet td.span{max-width:none}.sheet td.span>div{max-width:min(40em,calc(100vw - 64px))}
.word tr:first-child{background:#e7eff2;color:#233f4e;font-weight:650;border-top:1px solid #90a7b2}
@media(max-width:520px){html{font-size:15px}body{padding:10px 7px}main{padding:24px 15px}td{padding:.55em .6em}}
@media print{html{background:white}body{padding:0}header{display:none}main{border:0;box-shadow:none;padding:0;max-width:none}.scroll{overflow:visible}tr,h2{break-inside:avoid}h2{break-after:avoid}}
"""


def table_row(values):
    return '<tr>' + ''.join(f'<td>{escape(value)}</td>' for value in values) + '</tr>'


def sheet_row(values):
    # 只有首格有字的行多半是标题或说明（原表里是合并单元格），横跨整行显示，不把第一列撑宽。
    if len(values) > 1 and values[0] and not any(values[1:]):
        return f'<tr><td class="span" colspan="{len(values)}"><div>{escape(values[0])}</div></td></tr>'
    return table_row(values)


def cell_text(value):
    if value is None:
        return ''
    # 算出来的小数会带一长串误差（0.1+0.2），按 15 位有效数字显示，和 Excel 一致。
    return format(value, '.15g') if isinstance(value, float) else str(value)


def open_workbook(path):
    """打开算好结果的表格；算不出来时退回显示公式。返回 (表格, 是否有结果)。"""
    from api.presentation_preview import PreviewBusy
    from api.workbook_values import calculated, missing_results
    source, ready = path, True
    if missing_results(path):
        try:
            source = BytesIO(calculated(path))
        except (OSError, KeyError, ValueError, PreviewBusy, subprocess.SubprocessError):
            ready = False
    return load_workbook(source, read_only=True, data_only=ready, keep_links=False), ready


def workbook_chunks(path, prefix):
    # Uploaded and generated workbooks are validated on ingestion. download() verified
    # these exact immutable bytes before opening the preview.
    workbook, ready = open_workbook(path)
    try:
        parts = [prefix]
        if not ready:
            parts.append('<p>公式暂时没有算出结果，下面显示的是公式。下载后用 Excel 打开可以看到结果。</p>')
        chunk_size = 40
        for sheet in workbook:
            parts.append(f'<h2>{escape(sheet.title)}</h2><div class="scroll sheet"><table>')
            count = 0
            for row in sheet.values:
                values = [cell_text(value) for value in row]
                if any(values):
                    parts.append(sheet_row(values))
                    count += 1
                    if count == chunk_size:
                        yield ''.join(parts)
                        parts = []
                        count = 0
                        chunk_size = 256
            parts.append('</table></div>')
        yield ''.join(parts) + '</main></html>'
    finally:
        workbook.close()


def render_preview(row, path, *, embedded=False, reader=None, store=None):
    name = PurePosixPath(row['path']).name
    suffix = PurePosixPath(name).suffix.lower()
    if suffix not in UPLOADS:
        raise FileValidationError('此文件类型暂不支持预览')
    if suffix in IMAGE_FORMATS:
        return FileResponse(path, media_type='image/'+IMAGE_FORMATS[suffix].lower(), filename=name,
                            content_disposition_type='inline', headers={**HEADERS, 'Content-Security-Policy': HEADERS['Content-Security-Policy'] + "; img-src 'self'"})
    if suffix == '.html':
        # 当成别的网站来跑：拿不到搭子的登录和数据（没有 allow-same-origin），也连不了外网。
        policy = HEADERS['Content-Security-Policy'] + "; sandbox allow-scripts allow-downloads allow-modals; script-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:"
        return FileResponse(path, media_type='text/html; charset=utf-8',
                            headers={**HEADERS, 'Content-Security-Policy': policy})
    if suffix == '.pdf':
        if reader == 'auto' and sys.platform == 'linux':
            nonce = token_urlsafe(18)
            template = Path(__file__).with_name('pdf_reader.html').read_text(encoding='utf-8')
            policy = HEADERS['Content-Security-Policy'] + f"; object-src 'self'; frame-src 'self'; script-src 'nonce-{nonce}'"
            return HTMLResponse(template.replace('@nonce@', nonce).replace('@title@', escape(name)),
                                headers={**HEADERS, 'Content-Security-Policy': policy})
        if reader == 'pages':
            from api.presentation_preview import presentation_preview
            return presentation_preview(path, name, HEADERS, pdf=True, store=store)
        return FileResponse(path, media_type='application/pdf', filename=name,
                            content_disposition_type='inline', headers=HEADERS)
    if suffix == '.pptx':
        from api.presentation_preview import presentation_preview
        return presentation_preview(path, name, HEADERS, store=store)
    title = escape(name)
    document_class = 'word' if suffix == '.docx' else ''
    heading = '' if embedded else f'<header><small>内容预览 · v{int(row["version"])}</small><h1>{title}</h1></header>'
    prefix = (f'<!doctype html><html lang="zh-CN" id="embedded"><meta charset="utf-8">'
              f'<meta name="viewport" content="width=device-width,initial-scale=1">'
              f'<title>{title} · 文件预览</title><style>{STYLE}</style>'
              f'{heading}<main class="{document_class}">')
    if suffix == '.xlsx':
        return StreamingResponse(workbook_chunks(path, prefix), media_type='text/html', headers=HEADERS)
    blocks = []

    def add(kind, value):
        if kind == 'table':
            cells = ''.join(table_row(r) for r in value)
            blocks.append(f'<div class="scroll"><table>{cells}</table></div>')
        elif value.strip():
            tag = {'text': 'pre', 'heading': 'h2', 'p': 'p'}[kind]
            blocks.append(f'<{tag}>{escape(value)}</{tag}>')

    inspect_content(name, path.read_bytes(), preview=add)
    return HTMLResponse(prefix + ''.join(blocks) + '</main></html>', headers=HEADERS)
