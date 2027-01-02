"""Readable text for self-contained HTML files. 不按写法拒收：脚本只在预览的隔离环境里跑（见 file_preview），外部资源一律加载不了。"""
import re
from html.parser import HTMLParser


class ReportText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.document = False
        self.in_style = self.in_script = False
        self.parts, self.scripts = [], []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag in ('html', 'body', 'main', 'article', 'section', 'table', 'svg'):
            self.document = True
        if tag == 'style':
            self.in_style = True
        if tag == 'script':
            self.in_script = True
        if tag == 'img' and attributes.get('alt'):
            self.parts.append(attributes['alt'])

    def handle_endtag(self, tag):
        if tag == 'style':
            self.in_style = False
        if tag == 'script':
            self.in_script = False

    def handle_data(self, data):
        if self.in_script:
            self.scripts.append(data)
        elif not self.in_style and data.strip():
            self.parts.append(data.strip())


def extract_report_text(document):
    parser = ReportText()
    parser.feed(document)
    parser.close()
    if not parser.document:
        raise ValueError('这份 HTML 里没有页面内容，可能没存完整。')
    # 内容写在脚本里的页面，脚本也要留给 AI 读；内嵌的图片和字体没有文字，去掉。
    scripts = re.sub(r'data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+', '', '\n'.join(parser.scripts)).strip()
    # 聊天一次最多带 128 KiB 文字，脚本太长时只留前面的，不让整份文件用不了。
    scripts = scripts.encode()[:100_000].decode(errors='ignore')
    return '\n'.join(parser.parts + ([scripts] if scripts else []))
