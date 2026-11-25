"""Readable text for self-contained HTML report files; preview isolation is set by the HTTP response."""
from html.parser import HTMLParser


class ReportText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.document = False
        self.in_style = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag in ('html', 'body', 'main', 'article', 'section', 'table', 'svg'):
            self.document = True
        if tag in ('script', 'iframe', 'frame', 'object', 'embed', 'base', 'form', 'link') or (
            tag == 'meta' and any(key == 'http-equiv' for key, _ in attrs)
        ):
            raise ValueError('HTML 报告请使用单文件静态页面，图表使用内联 CSS 或 SVG。')
        for key, value in attrs:
            if key.startswith('on') or (key in ('href', 'xlink:href') and value and not value.startswith('#')):
                raise ValueError('HTML 报告仅支持页内链接和无需脚本的交互。')
        if tag == 'style':
            self.in_style = True
        if tag == 'img' and attributes.get('alt'):
            self.parts.append(attributes['alt'])

    def handle_endtag(self, tag):
        if tag == 'style':
            self.in_style = False

    def handle_data(self, data):
        if not self.in_style and data.strip():
            self.parts.append(data.strip())


def extract_report_text(document):
    parser = ReportText()
    parser.feed(document)
    parser.close()
    if not parser.document:
        raise ValueError('需要包含页面结构的 HTML 报告。')
    return '\n'.join(parser.parts)
