"""回复里的销售看板和图片卡片：模型只写要看什么，数据和图片在回答完成后由这里按提问人的权限取。"""
import asyncio
import http.client
import json
import logging
import ssl
from datetime import UTC, date, datetime, timedelta
from io import BytesIO
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Query, Request
from fastapi.responses import Response
from PIL import Image
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from api import answer_evidence, business_sources, mcp_business, web_tools
from api.postgres import transaction

log = logging.getLogger(__name__)
BEIJING = ZoneInfo('Asia/Shanghai')
Period = Literal['month', 'last_month', 'quarter', 'year']
SEARCH_HOST, IMAGE_HOST = 'api.deepseek.com', 'search-image.deepseeksvc.com'
IMAGE_TYPES = {'JPEG': 'image/jpeg', 'PNG': 'image/png', 'WEBP': 'image/webp'}
IMAGE_BYTES = 8 * 1024 * 1024
# 搜索给的相关度：指名的地点和型号对不上时在 2.7 以下，只要参考图时放宽
NAMED_SCORE, LOOSE_SCORE = 2.9, 1.9


# ---- 销售看板 ----

def _month(day, back=0):
    index = day.year * 12 + day.month - 1 - back
    return date(index // 12, index % 12 + 1, 1)


def _same_day(first, day):
    """first 所在月的同一天；没有这一天时取月末。"""
    last = _month(first, -1) - timedelta(1)
    return min(first + timedelta(day.day - 1), last)


def span(period: Period, today: date) -> dict:
    """这个时段和拿来比的时段，都含首尾。未结束的只和对方同样长的一段比。"""
    if period == 'last_month':
        start, end = _month(today, 1), _month(today) - timedelta(1)
        base = _month(today, 2), start - timedelta(1)
        title, against = f'{start.month} 月', '前一个月'
    elif period == 'quarter':
        start, end = _month(today, (today.month - 1) % 3), today
        first = _month(start, 3)
        base = first, min(first + (today - start), start - timedelta(1))
        title, against = f'第{"一二三四"[(today.month - 1) // 3]}季度', '上季同期'
    elif period == 'year':
        start, end = date(today.year, 1, 1), today
        base = date(today.year - 1, 1, 1), _same_day(date(today.year - 1, today.month, 1), today)
        title, against = f'{today.year} 年', '去年同期'
    else:
        start, end = _month(today), today
        base = _month(today, 1), _same_day(_month(today, 1), today)
        title, against = f'{today.month} 月', '上月同期'
    return {'start': start, 'end': end, 'base_start': base[0], 'base_end': base[1], 'title': title, 'against': against}


def buckets(period: Period, start: date, end: date) -> list[tuple[date, date]]:
    """月按天、季按周（周一到周日，头尾截到季度内）、年按月。"""
    found = []
    while start <= end:
        last = (start + timedelta(6 - start.weekday()) if period == 'quarter' else
                _month(start, -1) - timedelta(1) if period == 'year' else start)
        found.append((start, min(last, end)))
        start = last + timedelta(1)
    return found


def _query(start, end, department):
    return {'date_from': start.isoformat(), 'date_to': end.isoformat(), 'group_by': 'department',
            **({'department': department, 'include_subdepartments': 'yes'} if department else {})}


def _number(value):
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _totals(data):
    stats = data.get('scope_statistics') or {}
    people = stats.get('active_person_count') if isinstance(stats, dict) else None
    return {'total': _number(data.get('scope_total_amount')), 'orders': _number(data.get('scope_total_orders')), 'people': _number(people)}


def _departments(data):
    return {row.get('department_id') or row.get('department_name'): (str(row.get('department_name') or '未分部门'), _number(row.get('amount')) or 0.0)
            for row in data.get('data') or [] if isinstance(row, dict)}


def summary(period, today, department, now, before) -> dict:
    when, current, base = span(period, today), _departments(now), _departments(before)
    names = {**{key: name for key, (name, _) in base.items()}, **{key: name for key, (name, _) in current.items()}}
    rows = [{'name': name, 'value': current.get(key, ('', 0.0))[1], 'base': base.get(key, ('', 0.0))[1]} for key, name in names.items()]
    permission = now.get('assessment_permission') if isinstance(now, dict) else None
    allowed = not (isinstance(permission, dict) and permission.get('compare_allowed') is False)
    reason = str(permission.get('reason') or '')[:300] if isinstance(permission, dict) and permission.get('reason') else ''
    return {'period': period, 'title': when['title'], 'against': when['against'], 'scope': department or '全公司',
            **{key: when[key].isoformat() for key in ('start', 'end', 'base_start', 'base_end')}, 'open': period != 'last_month',
            'as_of': now.get('data_as_of'), **_totals(now), 'base': _totals(before),
            'compare_allowed': allowed, 'compare_reason': reason,
            'departments': sorted(rows, key=lambda row: -row['value'])}


def _receipt(cursor, run, wanted):
    """回答时已经查过同一时段的，用当时的结果，文字和看板才是同一个数。"""
    for parameters, _, _, receipt in answer_evidence._query_receipts(cursor, run):
        given = parameters.get('arguments') or {}
        if (receipt and parameters.get('scope') == 'crm' and parameters.get('resource') == 'query_performance'
                and all(given.get(key) == wanted.get(key) for key in ('date_from', 'date_to', 'group_by', 'department'))
                and (receipt.get('coverage') or {}).get('status') == 'complete'):
            return receipt['data']
    return None


# ---- 图片 ----

def _https(host, method, path, body=None, headers=None, limit=IMAGE_BYTES):
    connection = http.client.HTTPSConnection(host, timeout=12, context=ssl.create_default_context())
    try:
        connection.request(method, path, body, headers or {})
        response = connection.getresponse()
        data = response.read(limit + 1)
        if response.status != 200 or len(data) > limit:
            raise OSError(f'HTTP {response.status}')
        return data
    finally:
        connection.close()


def _alike(query, title):
    pairs = {query[i:i + 2] for i in range(len(query) - 1)}
    return sum(pair in title for pair in pairs)


def picture_rows(found, query, loose):
    """只留搜索服务自己存的缩略图；标题里写着这个名称的排前面。"""
    rows = []
    for row in found.get('results') or []:
        thumb, score = (row.get('image') or {}).get('thumbnail_url') or '', _number(row.get('rerank_score'))
        link = urlsplit(thumb)
        if link.scheme != 'https' or link.netloc != IMAGE_HOST or score is None or score < (LOOSE_SCORE if loose else NAMED_SCORE):
            continue
        page = str(row.get('url') or '')
        rows.append({'thumb': thumb, 'title': str(row.get('title') or '')[:120],
                     'page': page if urlsplit(page).scheme in ('http', 'https') and len(page) < 2000 else ''})
    return sorted(rows, key=lambda row: -_alike(query, row['title']))


def search_pictures(key, query, loose):
    body = json.dumps({'type': 'text_to_image', 'query': query, 'count': 6})
    return picture_rows(json.loads(_https(SEARCH_HOST, 'POST', '/v1/tools/search', body,
                        {'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}, 1024 * 1024)), query, loose)


def fetch_picture(thumb):
    link = urlsplit(thumb)
    if link.scheme != 'https' or link.netloc != IMAGE_HOST:
        raise ValueError('unexpected image host')
    data = _https(IMAGE_HOST, 'GET', link.path + ('?' + link.query if link.query else ''))
    with Image.open(BytesIO(data), formats=list(IMAGE_TYPES)) as image:
        image.verify()
        return data, IMAGE_TYPES[image.format]


def register_reply_panels(router, runtime, current_user):
    url = runtime.url

    def owned(db, message_id, user):
        row = db.execute('''SELECT m.run_id,m.conversation_id,m.content,r.started_at,r.native_sources->'panels' AS panels
            FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id JOIN task_runs r ON r.id=m.run_id
            WHERE m.id=%s AND m.owner_id=%s AND c.owner_id=%s AND m.role='assistant' ''', (message_id, user['id'], user['id'])).fetchone()
        if not row:
            raise HTTPException(404, '回答不存在')
        answer_evidence.require_access(db.connection, user['id'], row['conversation_id'], user['id'])
        return {**row, 'panels': row['panels'] or {}}

    def keep(run, name, value):
        """存进这条回答，以后再打开数字不变；同时查出两份时留先存的。"""
        with transaction(url, write=True) as db:
            return db.execute('''UPDATE task_runs SET native_sources=native_sources||jsonb_build_object('panels',
                jsonb_build_object(%s::text,%s::jsonb)||COALESCE(native_sources->'panels','{}'::jsonb))
                WHERE id=%s RETURNING native_sources->'panels'->%s''', (name, Jsonb(value), run, name)).fetchone()[0]

    @router.get('/answers/{message_id}/board')
    def board(message_id: str, request: Request, period: Period, part: Literal['summary', 'series'] = 'summary',
              department: Annotated[str, Query(max_length=100)] = ''):
        user, department = current_user(request), department.strip()
        name = '|'.join(('board', part, period, department))
        with transaction(url) as connection, connection.cursor(row_factory=dict_row) as db:
            row = owned(db, message_id, user)
            business_sources.access(connection, user['id'], 'crm')
            if name in row['panels']:
                return row['panels'][name]
            if not mcp_business.enabled(runtime.settings):
                raise HTTPException(503, 'CRM 查询没有开启')
            # 看板只跟着查过 CRM 的回答走
            if not db.execute('''SELECT 1 FROM ai_business_sources s JOIN ai_business_queries q ON q.id=s.query_id
                    WHERE s.run_id=%s AND q.scope='crm' LIMIT 1''', (row['run_id'],)).fetchone():
                raise HTTPException(409, '这条回答没有查过 CRM')
            started = datetime.fromisoformat(str(row['started_at']))
            today = (started if started.tzinfo else started.replace(tzinfo=UTC)).astimezone(BEIJING).date()
            when = span(period, today)
            wanted = _query(when['start'], when['end'], department)
            with connection.cursor() as plain:
                said = _receipt(plain, row['run_id'], wanted) if part == 'summary' else None
        try:
            if part == 'summary':
                now, before = asyncio.run(mcp_business.performance([
                    {**query, 'scope_stats': 'yes'} for query in (wanted, _query(when['base_start'], when['base_end'], department))]))
                if said and said.get('scope_total_amount') != now.get('scope_total_amount'):
                    now = said
                value = summary(period, today, department, now, before)
                if value['total'] is None or value['base']['total'] is None:
                    raise mcp_business.McpReadError('CRM 没有返回合计。')
            else:
                parts = buckets(period, when['start'], when['end'])
                found = asyncio.run(mcp_business.performance([{**_query(a, b, department), 'limit': 1} for a, b in parts]))
                value = {'items': [{'start': a.isoformat(), 'end': b.isoformat(), 'value': _totals(data)['total']} for (a, b), data in zip(parts, found)]}
                if any(item['value'] is None for item in value['items']):
                    raise mcp_business.McpReadError('CRM 没有返回合计。')
        except mcp_business.McpReadError as error:
            raise HTTPException(502, str(error)) from error
        with transaction(url) as connection:
            business_sources.access(connection, user['id'], 'crm')
        return keep(row['run_id'], name, value)

    def pictures_of(message_id, user, query, loose, refresh=False):
        name = 'pictures|' + query
        with transaction(url) as connection, connection.cursor(row_factory=dict_row) as db:
            row = owned(db, message_id, user)
            if name in row['panels'] and not refresh:
                return row['panels'][name]
            # 只搜这条回答里写着的词；这一轮读过企业内部数据的，不再联网
            if query not in row['content']:
                raise HTTPException(404, '这条回答没有这张图')
            if db.execute('SELECT 1 FROM ai_business_queries WHERE run_id=%s LIMIT 1', (row['run_id'],)).fetchone():
                raise HTTPException(409, '这条回答读过企业内部数据，不再联网找图')
        config = runtime.web_configuration()
        if not config:
            raise HTTPException(503, '当前没有开启联网')
        usage = str(uuid4())
        with transaction(url, write=True) as db:
            db.execute('''INSERT INTO ai_request_usage(id,owner_id,display_name,department,run_id,model,purpose,prices,input_upper,output_upper,cost_cny)
                SELECT %s,id,display_name,COALESCE(department,'未分配部门'),%s,%s,'web_image_search',%s,0,0,%s FROM identity_users WHERE id=%s''',
                       (usage, row['run_id'], 'deepseek-flash', Jsonb({'per_request_cny': str(web_tools.PRICE)}), web_tools.PRICE, user['id']))
        try:
            rows = search_pictures(runtime.control.read_key(fallback=config['key_file']), query, loose)
        except (OSError, ValueError, http.client.HTTPException) as error:
            log.warning('Picture search failed: %s', type(error).__name__)
            runtime.control.mark_unknown(usage)
            raise HTTPException(502, '没有搜到图片') from error
        with transaction(url, write=True) as db:
            db.execute("UPDATE ai_request_usage SET status='completed',input_tokens=0,cached_tokens=0,output_tokens=0,settled_at=now() WHERE id=%s", (usage,))
            if refresh:
                db.execute("UPDATE task_runs SET native_sources=native_sources #- ARRAY['panels',%s] WHERE id=%s", (name, row['run_id']))
        return keep(row['run_id'], name, rows)

    Words = Annotated[str, Query(min_length=2, max_length=60)]

    @router.get('/answers/{message_id}/pictures')
    def pictures(message_id: str, request: Request, q: Words, loose: bool = False):
        return [{'title': row['title'], 'page': row['page']} for row in pictures_of(message_id, current_user(request), q, loose)]

    @router.get('/answers/{message_id}/pictures/{index}')
    def picture(message_id: str, index: int, request: Request, q: Words, loose: bool = False):
        user = current_user(request)
        # 缩略图地址会过期，打不开时重新搜一次
        for refresh in (False, True):
            rows = pictures_of(message_id, user, q, loose, refresh)
            if not 0 <= index < len(rows):
                break
            try:
                data, kind = fetch_picture(rows[index]['thumb'])
            except (OSError, ValueError, SyntaxError, http.client.HTTPException) as error:
                log.warning('Picture fetch failed: %s', type(error).__name__)
                continue
            return Response(data, media_type=kind, headers={'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff'})
        raise HTTPException(404, '图片暂时打不开')
