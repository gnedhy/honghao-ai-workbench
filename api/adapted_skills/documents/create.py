"""Readable editable reports using python-docx's styles and table primitives."""
import json
import sys
from pathlib import Path
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH


def create(spec,target):
    target=Path(target).resolve()
    if target.suffix!='.docx' or not target.is_relative_to((Path.cwd()/'outputs').resolve()):
        raise ValueError('Save DOCX inside outputs/')
    if target.exists(): raise FileExistsError(target)
    doc=Document();page=doc.sections[0]
    page.page_width,page.page_height=Cm(21),Cm(29.7)
    page.top_margin=page.bottom_margin=Cm(2.2);page.left_margin=page.right_margin=Cm(2.3)
    for name,size in [('Normal',11),('Title',25),('Subtitle',9),('Heading 1',12)]:
        style=doc.styles[name];style.font.name='Noto Sans CJK SC';style.font.size=Pt(size);style.font.color.rgb=RGBColor(0,0,0)
        style.element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'),'Noto Sans CJK SC')
    for style in doc.styles:
        for border in list(style.element.iter(qn('w:pBdr'))): border.getparent().remove(border)
    doc.styles['Subtitle'].font.italic=False
    doc.styles['Subtitle'].paragraph_format.space_after=Pt(18)
    doc.styles['Title'].paragraph_format.space_after=Pt(8)
    normal=doc.styles['Normal'].paragraph_format;normal.line_spacing=1.45;normal.space_after=Pt(9)
    heading=doc.styles['Heading 1'].paragraph_format;heading.space_before=Pt(21);heading.space_after=Pt(9);heading.keep_with_next=True
    doc.add_paragraph(spec['title'],'Title')
    if spec.get('subtitle'): doc.add_paragraph(spec['subtitle'],'Subtitle')
    if spec.get('summary'): doc.add_paragraph(spec['summary'])
    for section in spec['sections']:
        if section.get('heading'): doc.add_heading(section['heading'],1)
        for value in section.get('paragraphs',[]): doc.add_paragraph(value)
        rows=section.get('table')
        if rows:
            if not rows[0] or not all(len(row)==len(rows[0]) for row in rows): raise ValueError('Unequal table rows')
            widths=section.get('widths',[1]*len(rows[0]))
            if len(widths)!=len(rows[0]) or not all(isinstance(w,(int,float)) and 0<w<100 for w in widths): raise ValueError('Table widths must be positive matching weights')
            table=doc.add_table(rows=0,cols=len(rows[0]));table.autofit=False
            margins=OxmlElement('w:tblCellMar')
            for side in ('left','right'):
                edge=OxmlElement('w:'+side);edge.set(qn('w:w'),'0');edge.set(qn('w:type'),'dxa');margins.append(edge)
            table._tbl.tblPr.append(margins)
            for column,width in zip(table.columns,widths): column.width=Cm(16.4*width/sum(widths))
            for i,row in enumerate(rows):
                cells=table.add_row().cells
                trpr=table.rows[-1]._tr.get_or_add_trPr();trpr.append(OxmlElement('w:cantSplit'))
                if i==0: trpr.append(OxmlElement('w:tblHeader'))
                for j,(cell,value) in enumerate(zip(cells,row)):
                    cell.width=Cm(16.4*widths[j]/sum(widths));cell.text=str(value)
                    shade=OxmlElement('w:shd');shade.set(qn('w:fill'),'EDF2F3' if i==0 else 'FFFFFF');cell._tc.get_or_add_tcPr().append(shade)
                    for p in cell.paragraphs:
                        p.paragraph_format.space_before=Pt(8);p.paragraph_format.space_after=Pt(8)
                        p.paragraph_format.line_spacing=1.15
                        if j in section.get('numeric_columns',[]): p.alignment=WD_ALIGN_PARAGRAPH.RIGHT
                        for run in p.runs: run.bold=i==0

    footer=page.footer.paragraphs[0];footer.text=spec.get('footer','')
    footer.paragraph_format.space_before=Pt(4)
    for run in footer.runs: run.font.size=Pt(8);run.font.color.rgb=RGBColor.from_string('617780')
    target.parent.mkdir(parents=True,exist_ok=True)
    with target.open('xb') as stream: doc.save(stream)
    check=Document(target)
    print('Saved:',target.name,'paragraphs:',len(check.paragraphs),'tables:',len(check.tables))


if __name__=='__main__':
    create(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')),sys.argv[2])
