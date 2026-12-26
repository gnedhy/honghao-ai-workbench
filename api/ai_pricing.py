"""Read the provider's public price page. It has no pricing API, so any doubt is a failure and the last price stays."""
from decimal import Decimal, InvalidOperation
from html.parser import HTMLParser
import http.client
import re
import ssl

HOST = 'api-docs.deepseek.com'
PATH = '/zh-cn/quick_start/pricing/'
SOURCE = f'https://{HOST}{PATH}'
_LIMIT = 2_000_000


class PriceSourceError(Exception):
    """The page could not be read or no longer has the expected shape."""


class _Page(HTMLParser):
    """Collect plain text and every table as a grid with row and column spans filled in."""

    def __init__(self):
        super().__init__()
        self.text, self.tables = [], []
        self.cell = None
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag in ('script', 'style'):
            self.hidden += 1
        elif tag == 'table':
            self.tables.append([])
        elif tag == 'tr' and self.tables:
            self.tables[-1].append([])
        elif tag in ('td', 'th') and self.tables and self.tables[-1]:
            spans = [int(values.get(name) or 1) for name in ('rowspan', 'colspan')]
            self.cell = [*(max(1, min(span, 50)) for span in spans), '']

    def handle_endtag(self, tag):
        if tag in ('script', 'style'):
            self.hidden = max(0, self.hidden - 1)
        elif tag in ('td', 'th') and self.cell:
            self.tables[-1][-1].append(self.cell)
            self.cell = None

    def handle_data(self, data):
        if self.hidden:
            return
        self.text.append(data)
        if self.cell:
            self.cell[2] += data

    def grids(self):
        for table in self.tables:
            grid = [[] for _ in table]
            for index, cells in enumerate(table):
                column = 0
                for rows, columns, text in cells:
                    while column < len(grid[index]) and grid[index][column] is not None:
                        column += 1
                    for row in grid[index:index + rows]:
                        row.extend([None] * (column + columns - len(row)))
                        row[column:column + columns] = [re.sub(r'\s+', '', text)] * columns
            yield grid


def _amount(text):
    match = re.fullmatch(r'([\d.]+)元', text or '')
    try:
        value = Decimal(match.group(1)) if match else Decimal(0)
    except InvalidOperation:
        value = Decimal(0)
    if not 0 < value <= 10000:
        raise PriceSourceError('price')
    return value


def _plain(value):
    return format(value.normalize(), 'f')


def _periods(text):
    match = re.search(r'周一至周五（不含中国法定节假日）((?:\d{1,2}:\d{2}-\d{1,2}:\d{2}、?)+)为高峰时段', re.sub(r'\s+', '', text))
    if not match:
        raise PriceSourceError('periods')
    minutes = [int(hour) * 60 + int(minute) for hour, minute in re.findall(r'(\d{1,2}):(\d{2})', match.group(1))]
    if minutes != sorted(set(minutes)) or minutes[-1] > 1440:
        raise PriceSourceError('periods')
    return [minutes[index:index + 2] for index in range(0, len(minutes), 2)]


def parse(html, models):
    """Return {model: {input, cache, output, idle_ratio, periods}}; peak prices, or one all-day price without periods."""
    page = _Page()
    try:
        page.feed(html)
    except ValueError:
        raise PriceSourceError('page') from None
    for grid in page.grids():
        columns = {name: column for column, text in enumerate(grid[0] if grid else [])
                   for name in models if re.fullmatch(re.escape(name) + r'(\(\d+\))?', text or '')}
        if set(columns) != set(models):
            continue
        result = {}
        for model, column in columns.items():
            found = {}
            for row in grid:
                label = ''.join(dict.fromkeys(text or '' for text in row[:min(columns.values())]))
                kind = 'cache' if '缓存命中' in label else 'input' if '缓存未命中' in label else 'output' if '百万tokens输出' in label else None
                if kind and column < len(row):
                    phase = 'idle' if '空闲' in label else 'peak' if '高峰' in label else 'all'
                    if (kind, phase) in found:
                        raise PriceSourceError('duplicate')
                    found[kind, phase] = _amount(row[column])
            phases = {phase for _, phase in found}
            if len(found) != 3 * len(phases) or phases not in ({'all'}, {'idle', 'peak'}):
                raise PriceSourceError('rows')
            main = 'all' if phases == {'all'} else 'peak'
            ratios = {found[kind, 'idle'] / found[kind, 'peak'] for kind in ('input', 'cache', 'output')} if main == 'peak' else {Decimal(1)}
            if len(ratios) != 1 or not 0 < min(ratios) <= 1:
                raise PriceSourceError('ratio')
            result[model] = {**{kind: _plain(found[kind, main]) for kind in ('input', 'cache', 'output')},
                             'idle_ratio': _plain(ratios.pop()), 'periods': _periods(''.join(page.text)) if main == 'peak' else []}
        return result
    raise PriceSourceError('table')


def fetch(models):
    connection = http.client.HTTPSConnection(HOST, timeout=15, context=ssl.create_default_context())
    try:
        connection.request('GET', PATH, headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'text/html'})
        response = connection.getresponse()
        body = response.read(_LIMIT + 1)
        if response.status != 200 or len(body) > _LIMIT:
            raise PriceSourceError('http')
        return parse(body.decode('utf-8'), models)
    except (OSError, http.client.HTTPException, UnicodeDecodeError):
        raise PriceSourceError('network') from None
    finally:
        connection.close()
