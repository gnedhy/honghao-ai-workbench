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
    r'产品报价管理 / (?:销售看板|产品报价|测算工具|报价历史))\r?\n\r?\n'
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


def public_tools(question):
    if PRIVATE_OR_OFFLINE.search(question):
        return []
    urls = re.findall(r'https?://[^\s<>「」]+', question, re.I)
    tools = ['deepseek_web_search'] if WEB_REQUEST.search(question) or current_news(question) else []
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


def search_input(question):
    if not current_news(question):
        return question
    today = datetime.now(timezone(timedelta(hours=8))).date()
    return f'{question}\n当前北京时间日期为 {today}。请搜索公开来源，核对报道日期和事件日期；若所问时段内缺少可核验的新闻，请说明。'


def citations(response):
    links = []
    for item in response.get('output', []):
        for part in item.get('content', []) if item.get('type') == 'message' else []:
            text = part.get('text', '')
            for a in part.get('annotations', []) or []:
                if a.get('type') != 'url_citation':
                    continue
                url = a.get('url', '')
                try:
                    parsed = urlsplit(url)
                    if parsed.scheme not in ('https', 'http') or not parsed.hostname or parsed.username or parsed.password:
                        continue
                except ValueError:
                    continue
                if len(url) > 2048 or '\\' in url or any(ord(c) <= 32 for c in url):
                    continue
                start, end = a.get('start_index'), a.get('end_index')
                excerpt = text[start:end] if type(start) is int and type(end) is int and 0 <= start < end <= len(text) else ''
                links.append({'url': url, 'title': (a.get('title') or parsed.hostname)[:300], 'excerpt': excerpt, 'end': end})
    return links[:64]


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
