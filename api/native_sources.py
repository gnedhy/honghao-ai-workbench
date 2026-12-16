"""DeepSeek public citations and version-bound PDF reading for the integrated runtime."""
import http.client
import json
import re
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from urllib.parse import quote, urlsplit
from uuid import uuid4

from psycopg.types.json import Jsonb
from api.database import _one, WorkspaceConflictError
from api.postgres import transaction
from api import business_sources

WEB_REQUEST = re.compile(r'联网(?:搜|查|核)|(?:深度|上网|网页|网上|公开资料)(?:搜|查)|搜(?:索|一下|一下子).{0,30}(?:官网|官方|公开)|查(?:一下|询)?.{0,12}(?:官网|官方公告)', re.I)
PRIVATE_OR_OFFLINE = re.compile(r'不.{0,3}联网|别联网|不要搜索|不搜索|台账|工作台|资料空间|内部|客户|销售报价|采购单|库存价|来样|寄样|工单|CRM|MES', re.I)
VISUAL = re.compile(r'图表|柱状图|条形图|折线图|趋势图|流程图|示意图|图[中上里示文]|读图|看图|扫描件|chart|diagram', re.I)
PAGE_PRICE = Decimal('0.0015')


# Only remove a UI-generated location. Keep the user's entire question for the privacy check.
WORKBENCH_LOCATION = re.compile(
    r'^当前工作台：(?:原料价格管理 / (?:采购看板|原料价格|数据分流|价格历史)|'
    r'产品成本计算 / (?:研发看板|原料价格|产品成本|配方管理|价格历史)|'
    r'产品报价管理 / (?:销售看板|产品报价|测算工具|报价历史)|'
    r'AI成果共享 / (?:概览|案例库|我的提报|提报管理|案例详情))\r?\n\r?\n'
)
READ_LINK = re.compile(r'阅读|读一下|读取|打开|总结|概括|解读|看一下|看看|read|summarize', re.I)


def public_question(prompt):
    return WORKBENCH_LOCATION.sub('', prompt, count=1)


# Only infer a public lookup from a self-contained request. Extra names, figures or
# pasted business text must not be copied into an automatically selected web search.
NEWS_SUBJECT = re.compile(r'新闻|要闻|热点|资讯|动态|新进展|大事')
NEWS_WORDS = re.compile(
    r'人工智能|大模型|半导体|机器人|新能源|化工|财经|科技|经济|国际|国内|全球|行业|领域|产业|AI|'
    r'新闻|要闻|热点|资讯|动态|新进展|大事|最新|最近|近期|今天|今日|昨天|昨日|这几天|这周|本周|'
    r'值得|留意|关注|重要|发生|有哪些|有什么|什么|哪些|怎么样|给我|帮我|请问|盘点|梳理|看看|'
    r'汇总|介绍|一下|几条|目前|现在|有|新|的|了|吗|呢|请|[，。？！、,.?!\s]+', re.I
)


def current_news(question):
    return bool(NEWS_SUBJECT.search(question) and not NEWS_WORDS.sub('', question))


PUBLIC_RELEASE = re.compile(
    r'(?:请|帮我)?(?:联网)?(?:搜一下|搜索|查一下|查询)?[ ]*(?P<family>GLM|GPT|DeepSeek|Claude|Gemini|Qwen)'
    r'[ -]?(?P<version>[0-9]+(?:[.-][0-9]+){0,2})[ ]*(?:是)?(?:什么时候|哪天|何时)发布(?:的)?[？?。]?', re.I)

def quick_query(prompt):
    question = public_question(prompt).strip()
    if not question or len(question)>96 or any(ord(c)<32 for c in question):
        return None
    if PUBLIC_RELEASE.fullmatch(question):
        return question
    if not current_news(question):
        return None
    if '今天' in question or '今日' in question:
        today = datetime.now(timezone(timedelta(hours=8))).date()
        query = f'{question} {today} after:{today-timedelta(days=1)} before:{today+timedelta(days=1)}'
        return query if len(query)<=128 else None
    return question


def matching_news_rows(question, rows):
    release = PUBLIC_RELEASE.fullmatch(question)
    if not release:
        return rows
    model = re.compile(re.escape(release['family']) + r'[ -]?' + re.escape(release['version']) + r'(?![.\d])', re.I)
    return [row for row in rows if model.search(' '.join(row.get(k,'') for k in ('title','snippet','summary')))]


def publication_date(value):
    if not value:
        return ''
    try:
        stamp = datetime.fromisoformat(value)
        if stamp.tzinfo:
            stamp = stamp.astimezone(timezone(timedelta(hours=8)))
        return stamp.date().isoformat()
    except ValueError:
        return ''


def display_sources(rows):
    from api.web_tools import validate
    sources = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        url = row.get('url')
        if not citation_host(url):
            continue
        try:
            validate('web_fetch', {'url':url})
        except (ValueError, UnicodeError):
            continue
        date = str(row.get('date') or row.get('published_at') or '')[:40]
        sources.setdefault(url, {'url':url,'title':str(row.get('title') or citation_host(url))[:180],
                                 'site':citation_host(url),'date':date})
        if len(sources)>=8:
            break
    return list(sources.values())


def public_tools(question):
    if PRIVATE_OR_OFFLINE.search(question):
        return []
    urls = re.findall(r'https?://[^\s<>「」]+', question, re.I)
    tools = ['deepseek_web_search'] if WEB_REQUEST.search(question) or current_news(question) or PUBLIC_RELEASE.fullmatch(question) else []
    if urls:
        from api.web_tools import validate
        try:
            for raw in urls:
                url = raw.rstrip('。，、！？；.,;!)）')
                validate('web_fetch', {'url':url})
                parsed = urlsplit(url)
                if parsed.query or parsed.fragment or '\\' in url or '%' in parsed.netloc:
                    return []
        except (ValueError, UnicodeError):
            return []
        if READ_LINK.search(question):
            tools.append('deepseek_read_url')
    return tools


def public_search(prompt):
    return bool(public_tools(public_question(prompt)))


PUBLIC_ANSWER_FORMAT = (
    '沿用用户、个人或项目明确指定的格式与详略。否则，单一事实用一两句话直接回答。'
    '对于“有什么值得留意”等新闻速览，按重要性精选三至五件事，直接从第一件开始。'
    '每件独立成段，使用“**具体事件短标题**　发生了什么。为何值得关注。”的结构，段间空一行。'
    '每条正文以四十至八十个汉字为宜，重要数字、日期与不确定性就近写，事实后紧跟对应引用。'
    '同类报道合并，不同事件分开；省去总览、重复小结、装饰性图标和追问。详尽的背景留给用户追问。'
)


# 问题带时间范围（最近、本周、今天……）或是新闻类时，把今天的日期和时间窗口一起给检索，
# 查询词里写上日期，只采用窗口内的报道，不够就少列，不拿旧闻凑数。
RECENT = re.compile(r'最近|近期|最新|近日|这几天|本周|这周|上周|一周|7\s*天|七天|今天|今日|昨天|昨日|本月|这个月|上个月|新闻|要闻|热点|资讯|动态')
WINDOWS = ((re.compile(r'今天|今日'), 0), (re.compile(r'昨天|昨日'), 1), (re.compile(r'这几天|近日'), 3),
           (re.compile(r'本周|这周|上周|一周|7\s*天|七天'), 7), (re.compile(r'本月|这个月|上个月|一个月|30\s*天'), 31))
RECENCY_ANSWER = ('题目限定了时间范围（如最近一周、今天、本月）时，先核对每条来源的报道日期和事件日期，'
                  '剔除不在范围内或日期不明的条目；符合的不够所要条数就少列，并说明只找到这些，不用旧闻凑数。')


def recency_window(question, today):
    if not RECENT.search(question):
        return None
    days = next((days for pattern, days in WINDOWS if pattern.search(question)), 7)
    return today - timedelta(days=days), today


def search_input(question, *, evidence_only=False):
    news = current_news(question)
    today = datetime.now(timezone(timedelta(hours=8))).date()
    window = recency_window(question, today) if news or public_search(question) else None
    if window:
        start, end = window
        question += (f'\n当前北京时间日期为 {today}，本题时间范围为 {start} 至 {end}。检索时在查询词里写上年月（如 {today:%Y年%m月}），'
                     '必要时用 after:/before: 限定日期；只采用报道日期在范围内的来源，核对报道日期和事件日期；'
                     '没有当期可靠来源时请说明，不用旧闻凑数。')
    elif news:
        question += f'\n当前北京时间日期为 {today}。请核对报道日期和事件日期；没有当期可靠来源时请说明。'
    if evidence_only:
        question += ('\n本轮仅为后续回答取证。每项一行：事实｜事件日期（报道日期不同则另列）｜原文引用。'
                     '优先一手来源，同一事实去重。缺少日期或仅为转述时注明；不写导语、分析、建议或结语。')
        if news:
            question += '精选三项，每项一句短事实，使用原生引用标注来源，避免重复抄写标题或长网址。'
    return question


def web_progress(event, calls):
    item = event.get('item') or {}
    if item.get('type') != 'web_search_call':
        return None
    index = event.get('output_index')
    before = next(reversed(calls.values()), None)
    if event.get('type') == 'response.output_item.added':
        action = (item.get('action') or {}).get('type')
        if action == 'search':
            calls[index] = '正在联网搜索'
        elif action in ('open_page', 'find_in_page'):
            calls[index] = '正在阅读网页'
    elif event.get('type') == 'response.output_item.done':
        calls.pop(index, None)
    after = next(reversed(calls.values()), None)
    if after != before:
        return after or '联网步骤已结束'
    return None


def citation_host(url):
    if not isinstance(url, str) or len(url) > 2048 or '\\' in url or any(ord(c) <= 32 for c in url):
        return None
    try:
        parsed = urlsplit(url)
        if parsed.scheme in ('https', 'http') and not parsed.username and not parsed.password:
            return parsed.hostname
    except ValueError:
        return None


def citations(response):
    links = []
    for item in response.get('output', []):
        for part in item.get('content', []) if item.get('type') == 'message' else []:
            text = part.get('text', '')
            for a in part.get('annotations', []) or []:
                if a.get('type') != 'url_citation':
                    continue
                url = a.get('url', '')
                host = citation_host(url)
                if not host:
                    continue
                start, end = a.get('start_index'), a.get('end_index')
                excerpt = text[start:end] if type(start) is int and type(end) is int and 0 <= start < end <= len(text) else ''
                links.append({'url': url, 'title': (a.get('title') or host)[:300], 'excerpt': excerpt, 'end': end})
    # A successful direct read can return the page only on the tool item, without text annotations.
    seen = {link['url'] for link in links}
    for item in response.get('output', []):
        if item.get('type') != 'web_search_call' or item.get('status') != 'completed' or item.get('kind') != 'read_link':
            continue
        action = item.get('action') or {}
        page = item.get('page') or action.get('page') or {}
        url = page.get('url') or (action.get('url') if item.get('signature') else None)
        host = citation_host(url)
        if host and url not in seen:
            links.append({'url':url, 'title':(page.get('title') or host)[:300], 'excerpt':'', 'end':None})
            seen.add(url)
    return links[:64]


def link_numbered_sources(text, sources):
    def link(match):
        index = int(match[1]) - 1
        if 0 <= index < len(sources):
            url = quote(sources[index]['url'], safe=":/?&=%+#@;,-._~")
            return f'[[{index + 1}]]({url})'
        return ''
    return re.sub(r'【来源([0-9]{1,2})】', link, text)


def annotate(text, links):
    numbers, positions = {}, {}
    for link in links:
        url = link['url']
        index = numbers.setdefault(url, len(numbers) + 1)
        excerpt, end = link['excerpt'], link['end']
        if not excerpt:
            continue
        if type(end) is not int or not text[:end].endswith(excerpt):
            if text.count(excerpt) != 1:
                continue
            end = text.index(excerpt) + len(excerpt)
        positions.setdefault(end, {})[index] = url
    for end, refs in sorted(positions.items(), reverse=True):
        marks = ''.join(' [[' + str(index) + ']](' + quote(url, safe=":/?&=%+#@;,-._~") + ')' for index, url in refs.items())
        text = text[:end] + marks + text[end:]
    return text


def visual_files(controller, run, prompt):
    """Only reuse files selected by this owner in this conversation."""
    if re.search(r'仅.{0,3}本地|只.{0,3}本地|(?:不要|禁止|不允许|不准|别)上传|不使用官方解析',prompt):
        return []
    with transaction(controller.url) as db:
        selected = [item['id'] for item in run.get('file_snapshot', [])]
        if not selected and not run['task_id']:
            prior = db.execute("""SELECT file_ids FROM conversation_messages WHERE conversation_id=%s AND owner_id=%s
                AND role='user' AND file_ids <> '[]'::jsonb AND _order<=(SELECT _order FROM conversation_messages WHERE id=%s) ORDER BY _order DESC LIMIT 1""",
                (run['conversation_id'], run['owner_id'],run['input_message_id'])).fetchone()
            selected = prior[0] if prior else []
        if not selected:
            return []
        previous = db.execute("""SELECT native_sources->'files' FROM task_runs WHERE conversation_id=%s AND owner_id=%s
            AND id<>%s AND status='completed' ORDER BY _order DESC LIMIT 1""",(run['conversation_id'],run['owner_id'],run['id'])).fetchone()
        continuing = previous and previous[0] and set(selected)==set(previous[0]) and not run.get('file_snapshot')
        if not continuing and not VISUAL.search(prompt):
            return []
        controller._check_run_features(db, run)
        rows = controller.files.selection(db, run['owner_id'], selected, 'work')
        return [row['id'] for row in rows if row['path'].lower().endswith('.pdf')]


def parsed_file(controller, run, config, file_id, key, deadline):
    owner = run['owner_id']
    # Selection and the immutable digest are rechecked even on a cache hit.
    row, path = controller.files.download(owner, file_id)
    pages = row['validation']['pages']
    if type(pages) is not int or not 1 <= pages <= 200:
        raise WorkspaceConflictError('无效 PDF 页数')
    charge = PAGE_PRICE * pages
    deadline = min(deadline, time.monotonic() + 125)
    while time.monotonic() < deadline:
        with transaction(controller.url, write=True) as db:
            current = controller._current(run)
            if current['stop_requested'] or 'library' not in controller._features(db, owner):
                raise WorkspaceConflictError('资料不可用')
            entry = _one(db, 'SELECT layout_usage_id,layout_provider_file FROM workspace_files WHERE id=%s AND owner_id=%s FOR UPDATE', (file_id, owner))
            business_sources.require_file(db, owner, file_id)
            if entry['layout_provider_file']:
                return entry['layout_provider_file']
            if not entry['layout_usage_id']:
                if not config.get('file_work') and current['model_requests'] >= config['requests'] - 1:
                    raise WorkspaceConflictError('本轮请求额度不足')
                from api.web_tools import reserve_charge
                usage = reserve_charge(db, run, config, 'document_parse', charge,
                                       {'pages':pages,'per_page_cny':str(PAGE_PRICE)})
                db.execute('UPDATE workspace_files SET layout_usage_id=%s WHERE id=%s', (usage, file_id))
                break
            state = db.execute('SELECT status FROM ai_request_usage WHERE id=%s',(entry['layout_usage_id'],)).fetchone()[0]
            if state != 'inflight':
                raise WorkspaceConflictError('文件解析用量待核对')
        time.sleep(.2)
    else:
        raise WorkspaceConflictError('文件解析超时')
    connection = http.client.HTTPSConnection('api.deepseek.com', timeout=max(1,min(125,deadline-time.monotonic())))
    sent = False
    try:
        boundary = uuid4().hex
        body = ('--'+boundary+'\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nrich_layout_recognition\r\n--'+boundary+
                '\r\nContent-Disposition: form-data; name="file"; filename="'+file_id+'.pdf"\r\nContent-Type: application/pdf\r\n\r\n').encode() + path.read_bytes() + ('\r\n--'+boundary+'--\r\n').encode()
        connection.connect()
        sent = True
        connection.request('POST','/files',body,{'Authorization':'Bearer '+key,'Content-Type':'multipart/form-data; boundary='+boundary})
        response = connection.getresponse()
        if response.status != 200:
            if 400 <= response.status < 500:
                sent = False
            raise WorkspaceConflictError('官方文件解析未完成')
        remote = json.loads(response.read(65536))['id']
        if not re.fullmatch(r'file-[A-Za-z0-9_-]{1,180}', remote):
            raise WorkspaceConflictError('无效文件引用')
        with transaction(controller.url,write=True) as db:
            db.execute("UPDATE ai_request_usage SET status='completed',input_tokens=0,cached_tokens=0,output_tokens=0,settled_at=now() WHERE id=%s",(usage,))
            db.execute('UPDATE workspace_files SET layout_provider_file=%s WHERE id=%s AND layout_usage_id=%s',(remote,file_id,usage))
        return remote
    except Exception:
        if sent:
            controller.control.mark_unknown(usage)
        else:
            with transaction(controller.url,write=True) as db:
                controller.control.void_request(usage)
                db.execute('UPDATE workspace_files SET layout_usage_id=NULL WHERE id=%s AND layout_usage_id=%s',(file_id,usage))
        raise
    finally:
        connection.close()
