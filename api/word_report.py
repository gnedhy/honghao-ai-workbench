"""Create a basic, editable Word report inside a work sandbox using plain Python."""
import json
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile


WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
ET.register_namespace('w', WORD)


def element(parent, tag, **attrs):
    return ET.SubElement(parent, f'{{{WORD}}}{tag}', {f'{{{WORD}}}{k}': str(v) for k, v in attrs.items()})


def paragraph(parent, text, size=22, bold=False):
    p = element(parent, 'p')
    element(element(p, 'pPr'), 'spacing', after=90)
    run = element(p, 'r')
    style = element(run, 'rPr')
    element(style, 'rFonts', ascii='Calibri', eastAsia='等线')
    if bold:
        element(style, 'b')
    element(style, 'sz', val=size)
    node = element(run, 't')
    node.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
    node.text = str(text)


def create(spec, target):
    target = Path(target).resolve()
    if target.suffix.lower() != '.docx' or not target.is_relative_to((Path.cwd() / 'outputs').resolve()):
        raise ValueError('Save the report inside outputs/ as .docx')
    document = ET.Element(f'{{{WORD}}}document')
    body = element(document, 'body')
    paragraph(body, spec['title'], 34, True)
    for key in ('subtitle', 'summary'):
        if spec.get(key):
            paragraph(body, spec[key])
    for section in spec['sections']:
        if section.get('heading'):
            paragraph(body, section['heading'], 26, True)
        for text in section.get('paragraphs', []):
            paragraph(body, text)
        rows = section.get('table')
        if rows:
            count = len(rows[0])
            if not count or any(len(row) != count for row in rows):
                raise ValueError('Expected a rectangular table')
            table = element(body, 'tbl')
            borders = element(element(table, 'tblPr'), 'tblBorders')
            for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
                element(borders, edge, val='single', sz=4, color='D8DEE3')
            grid = element(table, 'tblGrid')
            for _ in range(count):
                element(grid, 'gridCol', w=9250 // count)
            for i, row in enumerate(rows):
                tr = element(table, 'tr')
                for value in row:
                    cell = element(tr, 'tc')
                    element(element(cell, 'tcPr'), 'tcW', w=9250 // count, type='dxa')
                    paragraph(cell, value, bold=i == 0)
    if spec.get('footer'):
        paragraph(body, spec['footer'], 18)
    page = element(body, 'sectPr')
    element(page, 'pgSz', w=11906, h=16838)
    element(page, 'pgMar', top=1200, right=1328, bottom=1200, left=1328)
    doc = ET.tostring(document, encoding='utf-8', xml_declaration=True)
    ET.fromstring(doc)
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, 'x', compression=ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml',
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        archive.writestr('_rels/.rels',
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        archive.writestr('word/document.xml', doc)
    with ZipFile(target) as archive:
        if archive.testzip() is not None or archive.read('word/document.xml') != doc:
            raise ValueError('Word report verification failed')
    print(f'Verified DOCX: {target.name} ({target.stat().st_size} bytes)')


if __name__ == '__main__':
    create(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')), sys.argv[2])
