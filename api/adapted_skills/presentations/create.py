"""Editable content-led slides built with python-pptx."""
import json
import math
import sys
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_TICK_MARK
from pptx.chart.data import CategoryChartData
from pptx.oxml.xmlchemy import OxmlElement

INK='18343D'
TEAL='087F8C'
MUTED='617780'
FONT='Noto Sans CJK SC'


def create(spec,target):
    target=Path(target).resolve()
    if target.suffix!='.pptx' or not target.is_relative_to((Path.cwd()/'outputs').resolve()):
        raise ValueError('Save PPTX inside outputs/')
    if target.exists(): raise FileExistsError(target)
    prs=Presentation();prs.slide_width=Inches(13.333);prs.slide_height=Inches(7.5)
    for item in spec['slides']:
        slide=prs.slides.add_slide(prs.slide_layouts[6])
        def rect(x,y,w,h,color):
            shape=slide.shapes.add_shape(MSO_SHAPE.RECTANGLE,Inches(x),Inches(y),Inches(w),Inches(h))
            shape.fill.solid();shape.fill.fore_color.rgb=RGBColor.from_string(color);shape.line.fill.background()
            shape._element.spPr.append(OxmlElement("a:effectLst"))
            for effect in shape._element.xpath(".//a:effectRef"): effect.set("idx","0")
        def text(value,x,y,w,h,size=22,color=INK,bold=False):
            frame=slide.shapes.add_textbox(Inches(x),Inches(y),Inches(w),Inches(h)).text_frame
            frame.word_wrap=True;frame.margin_left=frame.margin_right=0;frame.margin_top=frame.margin_bottom=0
            frame.text=str(value)
            for p in frame.paragraphs:
                p.font.name=FONT;p.font.size=Pt(size);p.font.bold=bold;p.font.color.rgb=RGBColor.from_string(color)
                p.space_after=Pt(10)
            return frame
        layout=item.get('layout','body')
        if layout not in ('body','metric','chart','steps'): raise ValueError('Unknown slide layout')
        dark=layout=='metric'
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb=RGBColor.from_string('123E48' if dark else 'F4F3EE')
        if dark:
            rect(7.0,0,6.333,7.5,'184C55')
            for x,y,w,h in [(9.7,.3,2.9,.06),(10.6,.3,.06,1.15),(11.6,.3,.06,1.15),(9.7,1.4,2.9,.06)]: rect(x,y,w,h,'2B626A')
            rect(.8,1.55,1.0,.06,'D8BA79')
        else:
            rect(0,0,.18,7.5,TEAL)
            rect(11.3,0,2.033,.18,'D8BA79')
            rect(.8,1.55,11.7,.012,'CCD8D7')
            rect(.8,1.55,.85,.045,TEAL)
        text(item['title'],.8,.65,11.7,.8,28,'FFFFFF' if dark else INK,True)
        if layout=='metric':
            text(item['label'],.8,2.1,5.7,.5,18,'B8D3D4')
            text(item['value'],.72,2.85,6.2,1.6,88,'FFFFFF',True)
            text(item.get('unit',''),.85,4.65,5.5,.4,18,'D8BA79')
            rect(.8,5.7,5.6,.015,'477078')
            for i,value in enumerate(item.get('paragraphs',[])):
                rect(7.55,2.35+i*1.15,.07,.45,'D8BA79')
                text(value,7.85,2.25+i*1.15,4.55,.95,21,'FFFFFF')
        elif layout=='chart':
            data=item['chart'];values=data['values'];categories=data['categories']
            if not 1<=len(values)<=8 or len(values)!=len(categories) or not all(isinstance(v,(float,int)) and math.isfinite(v) and v>=0 for v in values):
                raise ValueError('Chart requires 1-8 matching categories and finite nonnegative values')
            rect(.8,1.85,11.7,3.9,'FFFFFF')
            chart_data=CategoryChartData();chart_data.categories=categories;chart_data.add_series(data.get('label','金额'),values)
            chart=slide.shapes.add_chart(XL_CHART_TYPE.BAR_CLUSTERED,Inches(.8),Inches(2.05),Inches(10.9),Inches(3.5),chart_data).chart
            chart.has_legend=False;chart.chart_style=10;chart.has_title=False
            chart.value_axis.has_major_gridlines=False
            chart.value_axis.visible=False
            chart.category_axis.format.line.fill.background()
            chart.category_axis.major_tick_mark=XL_TICK_MARK.NONE
            area=OxmlElement('c:spPr');line=OxmlElement('a:ln');line.append(OxmlElement('a:noFill'));area.append(line);chart._chartSpace.append(area)
            chart.category_axis.tick_labels.font.name=FONT;chart.category_axis.tick_labels.font.size=Pt(17)
            chart.value_axis.minimum_scale=0;chart.value_axis.tick_labels.font.size=Pt(12)
            chart.value_axis.major_tick_mark=XL_TICK_MARK.NONE
            plot=chart.plots[0];plot.gap_width=100;plot.has_data_labels=True;plot.data_labels.position=XL_LABEL_POSITION.OUTSIDE_END
            plot.data_labels.number_format='0.00';plot.data_labels.font.size=Pt(18);plot.data_labels.font.name=FONT
            plot.series[0].format.fill.solid();plot.series[0].format.fill.fore_color.rgb=RGBColor.from_string(TEAL)
            for i,point in enumerate(plot.series[0].points):
                point.format.fill.solid();point.format.fill.fore_color.rgb=RGBColor.from_string(TEAL if i%2==0 else 'D0AE69')
            rect(.85,6.0,.06,.42,TEAL)
            text(data.get('label',''),.85,1.8,7,.35,13,MUTED)
            text('  ·  '.join(item.get('paragraphs',[])),1.1,5.9,11.35,.7,18,MUTED)
        elif layout=='steps':
            steps=item['steps']
            if not 1<=len(steps)<=3: raise ValueError('Use 1-3 steps per slide')
            rect(.8,1.95,1.02,4.45,INK)
            for i,step in enumerate(steps):
                y=2+i*1.38
                text(f'{i+1:02}',.94,y+.05,.8,.8,30,'D8BA79',True)
                text(step['title'],2.2,y,9.6,.55,23,bold=True)
                text(step['body'],2.2,y+.65,9.6,.6,18,MUTED)
                rect(2.2,y+1.14,10.2,.012,'CCD8D7')
        elif item.get('table'):
            rows=item['table']
            if not rows[0] or not all(len(row)==len(rows[0]) for row in rows): raise ValueError('Unequal table rows')
            table=slide.shapes.add_table(len(rows),len(rows[0]),Inches(.85),Inches(2.05),Inches(11.55),Inches(min(4.2,len(rows)*.67))).table
            for i,row in enumerate(rows):
                for j,value in enumerate(row):
                    cell=table.cell(i,j);cell.text=str(value);cell.fill.solid()
                    cell.fill.fore_color.rgb=RGBColor.from_string(INK if i==0 else ('E2EBE9' if i==len(rows)-1 else 'FFFFFF'))
                    cell.margin_left=Inches(.15);cell.margin_top=Inches(.12)
                    for p in cell.text_frame.paragraphs:
                        p.alignment=PP_ALIGN.LEFT if j==0 else PP_ALIGN.RIGHT
                        p.font.name=FONT;p.font.size=Pt(19);p.font.bold=i==0 or i==len(rows)-1;p.font.color.rgb=RGBColor.from_string('FFFFFF' if i==0 else INK)
        else:
            text('\n\n'.join(item.get('paragraphs',[])),.85,1.85,11.65,4.6)
        rect(.8,6.65,11.7,.012,'477078' if dark else 'CCD8D7')
        text(spec.get('footer',''),.8,6.95,11,.3,10,'B8D3D4' if dark else MUTED)
        text(f'{len(prs.slides):02}',12,6.95,.55,.3,10,'D8BA79' if dark else MUTED)
    if not prs.slides: raise ValueError('At least one slide is required')
    target.parent.mkdir(parents=True,exist_ok=True)
    with target.open('xb') as stream: prs.save(stream)
    check=Presentation(target)
    assert all(s.left>=0 and s.top>=0 and s.left+s.width<=check.slide_width and s.top+s.height<=check.slide_height for page in check.slides for s in page.shapes)
    print('Saved:',target.name,'slides:',len(check.slides),'shape bounds: OK')


if __name__=='__main__':
    create(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')),sys.argv[2])
