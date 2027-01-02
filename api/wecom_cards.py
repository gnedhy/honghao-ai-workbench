"""主页上的企业微信卡片：查日程、找会议纪要、约会议，还有搭子里的任务顺带在企业微信建一条。

查的直接查；约会议和建待办都是本人在卡片上点了才做，同一张卡只做一次。
"""
import json
import logging
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from api.database import _actor
from api.postgres import transaction
from api.wecom_cli import CliError
from api.work_management_arrange import _calls

HERE = ZoneInfo('Asia/Shanghai')
DAYS, NOTE_MEETINGS, PICKS, LATE = 62, 30, 3, '及时'
TEXT = {'type': 'string'}
PROMPT = '''- kind 还可以填 "wecom"：看用户自己某天或某段时间有哪些会和日程，找开过的会的纪要，或者约人开会。例如“我明天有哪些会”“帮我找上周的会议纪要”“约小周和小高下周碰一下灯光”。让你总结、比较、出主意、写纪要的不是 "wecom"；让某人去做事、给自己记一条待办或日程提醒的也不是。
kind 是 "wecom" 时填 wecom，否则里面都留空：
- what："agenda" 看会和日程；"notes" 找纪要；"meet" 约会议。
- begin、end：从哪天到哪天，写成 YYYY-MM-DD，只说一天就填同一天；没说就都留空。今天是 {today}，{weekday}，一周从星期一开始。
- part：看会和日程时说了上午、下午或晚上才填，没说就留空。
- title：约会议时是会议的名字，12 字以内，不带人名和时间；找纪要时是说到的那场会的关键词，没说就留空。
- people：约会议要请的人，照原话写称呼，不含用户自己。
- time：说了几点开始才填，24 小时制 HH:MM；minutes：说了开多久才填分钟数，没说填 0；place：说了地点才填。
'''
SCHEMA = {'what': {'type': 'string', 'enum': ['', 'agenda', 'notes', 'meet']}, 'begin': TEXT, 'end': TEXT, 'part': {'type': 'string', 'enum': ['', '上午', '下午', '晚上']}, 'title': TEXT,
          'people': {'type': 'array', 'items': TEXT}, 'time': TEXT, 'minutes': {'type': 'integer'}, 'place': TEXT}


def _day(value):
    try:
        return date.fromisoformat(str(value).strip())
    except ValueError:
        return None


def tidy(found):
    """AI 认出来的几项收拾干净；看不出要做什么就返回空，当提问处理。"""
    if not isinstance(found, dict) or found.get('what') not in ('agenda', 'notes', 'meet'):
        return None
    text = {key: found[key].strip() if isinstance(found.get(key), str) else '' for key in ('title', 'time', 'place')}
    begin, end, today = _day(found.get('begin')), _day(found.get('end')), datetime.now(HERE).date()
    begin, end = begin or end, end or begin
    if begin and end < begin:
        begin, end = end, begin
    if not begin and found['what'] != 'meet':
        begin, end = (today, today) if found['what'] == 'agenda' else (today - timedelta(6), today)
    if begin:
        end = min(end, begin + timedelta(DAYS - 1))
    people = [value.strip()[:40] for value in found.get('people') or [] if isinstance(value, str) and value.strip()] if isinstance(found.get('people'), list) else []
    minutes = found.get('minutes')
    return {'what': found['what'], 'begin': begin.isoformat() if begin else '', 'end': end.isoformat() if end else '', 'title': text['title'][:80],
            'part': found['part'] if found['what'] == 'agenda' and found.get('part') in ('上午', '下午', '晚上') else '',
            'people': list(dict.fromkeys(people))[:20], 'time': text['time'] if re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d', text['time']) else '',
            'minutes': minutes if isinstance(minutes, int) and 10 <= minutes <= 480 else 60, 'place': text['place'][:40]}


def _ask(cli, actor, command, params):
    try:
        value = json.loads(cli.call(actor, command, params))
    except ValueError:
        value = None
    if not isinstance(value, dict):
        raise CliError('企业微信返回的内容看不懂，稍后再试。')
    return value


def _rows(value):
    return [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []


def _word(value):
    return value.strip() if isinstance(value, str) else ''


def _together(*jobs):
    """几样同时查；有一样查到就算数，全都没查到才说原因。"""
    with ThreadPoolExecutor(len(jobs)) as pool:
        waits, found, wrong = [pool.submit(job) for job in jobs], [], []
        for wait in waits:
            try:
                found.append(wait.result())
            except CliError as error:
                found.append(None)
                wrong.append(error)
    if len(wrong) == len(jobs):
        raise wrong[0]
    return found, bool(wrong)


def _span(begin, end):
    return {'begin_time': f'{begin} 00:00:00', 'end_time': f'{end} 23:59:59'}


def _meetings(cli, actor, begin, end):
    found = _ask(cli, actor, 'meeting list', {**_span(begin, end), 'limit': 100})
    return [*_rows(found.get('created_meetings')), *_rows(found.get('attended_meetings'))]


def agenda(cli, actor, begin, end):
    (plans, meetings), partly = _together(lambda: _rows(_ask(cli, actor, 'calendar schedules list', _span(begin, end)).get('schedule_list')),
                                          lambda: _meetings(cli, actor, begin, end))
    rows, seen = [], {}
    for row in [*(plans or []), *(meetings or [])]:
        room = row.get('meeting_room')
        place = _word(row.get('location')) or _word(room.get('meeting_room_name') if isinstance(room, dict) else room)
        item = {'title': _word(row.get('subject')) or '没写标题', 'begin': _word(row.get('begin_time')), 'end': _word(row.get('end_time')), 'place': place, 'all_day': row.get('is_all_day') is True}
        key = (item['begin'], item['title'])
        if not item['begin']:
            continue
        if key in seen:  # 同一场会在日程和会议里各有一条
            seen[key]['place'] = seen[key]['place'] or place
            continue
        seen[key] = item
        rows.append(item)
    return {'items': sorted(rows, key=lambda item: (item['begin'][:10], not item['all_day'], item['begin'])), 'partly': partly}


def notes(cli, actor, begin, end, words):
    now = datetime.now(HERE).strftime('%Y-%m-%d %H:%M:%S')
    rows, seen = [], set()
    for row in _meetings(cli, actor, begin, end):
        key = (_word(row.get('meeting_id')), _word(row.get('sub_meeting_id')))
        if key[0] and key not in seen and _word(row.get('begin_time')) < now and words.casefold() in _word(row.get('subject')).casefold():
            seen.add(key)
            rows.append((key, row))
    rows = sorted(rows, key=lambda item: _word(item[1].get('begin_time')))[-NOTE_MEETINGS:]
    details, partly = {}, False
    if rows:
        groups = [[{'meeting_id': key[0], **({'sub_meeting_id': key[1]} if key[1] else {})} for key, _ in rows[at:at + 10]] for at in range(0, len(rows), 10)]
        found, partly = _together(*[lambda ids=ids: _rows(_ask(cli, actor, 'meeting get', {'meeting_ids': ids}).get('meetings')) for ids in groups])
        details = {(_word(row.get('meeting_id')), _word(row.get('sub_meeting_id'))): row for group in found for row in group or []}
    items = []
    for key, row in rows:
        detail = details.get(key) or details.get((key[0], '')) or {}
        links = [_word(detail.get('note_url')), *(_word(link) for link in detail.get('voice_note_urls') or [])]
        link = next((link for link in links if link.startswith('https://')), '')
        locked = bool(link) and detail.get('has_note_permission') is False
        items.append({'title': _word(row.get('subject')) or '没写标题', 'begin': _word(row.get('begin_time')), 'end': _word(row.get('end_time')), 'url': '' if locked else link,
                      'why': '你没有权限看' if locked else '' if link else '没有纪要' if detail else '没有读到'})
    return {'items': sorted(items, key=lambda item: (not item['url'], item['begin'])), 'partly': partly}


def _match(said, rows):
    """这个称呼是谁：写全名的优先，几位都像就都给出来让人选。"""
    people = {_word(row.get('userid')): {'id': _word(row.get('userid')), 'name': _word(row.get('name')), 'department': next((_word(item) for item in row.get('departments') or [] if _word(item)), '')}
              for row in rows if _word(row.get('userid')) and _word(row.get('name'))}
    exact = [person for person in people.values() if person['name'] == said]
    return exact or [person for person in people.values() if said in _calls(person['name']) or said in person['name']]


def find(cli, actor, said):
    rows = _rows(_ask(cli, actor, 'contact users search', {'keywords': [said], 'search_mode': 'list'}).get('users'))
    found = _match(said, rows)
    bare = re.sub(r'^[小老阿]|(经理|主管|总监|组长|老师|哥|姐|总|工)$', '', said)
    if not found and bare and bare != said:
        found = _match(said, _rows(_ask(cli, actor, 'contact users search', {'keywords': [bare], 'search_mode': 'list'}).get('users')))
    return found[:8]


def _clock(value):
    try:
        return datetime.strptime(_word(value)[:16], '%Y-%m-%d %H:%M')
    except ValueError:
        return None


def free(cli, actor, people, begin, end, minutes, time):
    """大家都有空的时间挑几个；说了几点就先看那个时间行不行。"""
    now = datetime.now(HERE).replace(tzinfo=None, second=0, microsecond=0)
    first, last = _day(begin) or now.date(), _day(end) or now.date() + timedelta(9)
    first, last = max(first, now.date()), max(last, first, now.date())
    start, stop = max(datetime.combine(first, datetime.min.time()), now), datetime.combine(last, datetime.max.time()).replace(microsecond=0)
    found = _rows(_ask(cli, actor, 'calendar schedules free list', {'userids': [{'userid': person} for person in people], 'begin_time': f'{start:%Y-%m-%d %H:%M:%S}', 'end_time': f'{stop:%Y-%m-%d %H:%M:%S}',
                                                                  'min_duration_minutes': minutes, 'limit': 100}).get('slots'))
    length = timedelta(minutes=minutes)
    spans = [(_clock(row.get('begin_time')), _clock(row.get('end_time')), [_word(one.get('name')) for one in _rows(row.get('busy_users'))]) for row in found]
    open_ = []
    for left, right in sorted((left, right) for left, right, busy in spans if left and right and not busy):
        if open_ and left <= open_[-1][1]:
            open_[-1][1] = max(open_[-1][1], right)
        else:
            open_.append([left, right])
    fits = lambda at: at > now and any(left <= at and at + length <= right for left, right in open_)
    picks, wanted = [], None
    days = [first + timedelta(step) for step in range((last - first).days + 1)]
    if time:
        hour, minute = map(int, time.split(':'))
        for day in days:
            at = datetime(day.year, day.month, day.day, hour, minute)
            if at > now and (len(days) == 1 or day.weekday() < 5):
                busy = list(dict.fromkeys(name for left, right, names in spans if left and right and left < at + length and right > at for name in names))
                wanted = wanted or {'begin': f'{at:%Y-%m-%d %H:%M}', 'free': fits(at), 'busy': busy}
                if fits(at):
                    picks.append(at)
    for day in days:
        for hours in ((10, 9.5, 9, 10.5, 11), (15, 14, 14.5, 13.5, 15.5, 16, 16.5, 17)):
            at = next((at for hour in hours if fits(at := datetime.combine(day, datetime.min.time()) + timedelta(hours=hour))
                       and (at + length).time() <= (datetime.min + timedelta(hours=12 if hour < 12 and minutes <= 120 else 18)).time()), None)
            if at and len(picks) < PICKS and at not in picks and (len(days) == 1 or day.weekday() < 5):
                picks.append(at)
    return {'slots': [f'{at:%Y-%m-%d %H:%M}' for at in sorted(picks[:PICKS])], 'wanted': wanted}


def _claim(db, actor, key, kind):
    """占住这一件：还没做过、或上次明确没做成的，才轮到这次做。"""
    return db.execute("""INSERT INTO wecom_made(key,owner_id,kind,state,created_at) VALUES(%s,%s,%s,'running',%s)
        ON CONFLICT(key) DO UPDATE SET state='running',message='' WHERE wecom_made.owner_id=excluded.owner_id AND wecom_made.state='failed' RETURNING key""",
                      (key, actor, kind, datetime.now(UTC).isoformat())).fetchone()


def _make(cli, url, actor, key, kind, command, params, remote):
    """做一件并记下结果。返回 done、failed 或 unknown（说不准有没有做成）。"""
    with transaction(url, write=True) as db:
        _actor(db, actor)
        if not _claim(db, actor, key, kind):
            row = db.execute('SELECT state,message FROM wecom_made WHERE key=%s AND owner_id=%s', (key, actor)).fetchone()
            if row is None:
                raise HTTPException(409, '这件事刚才已经处理过了')
            return {'state': 'done' if row[0] in ('done', 'finished') else 'unknown', 'message': row[1]}
    made = ''
    try:
        made, state, message = remote(_ask(cli, actor, command, params)), 'done', ''
    except CliError as error:
        state, message = ('unknown', '企业微信没有及时回应，去企业微信里看一下有没有办好') if LATE in str(error) or '看不懂' in str(error) else ('failed', str(error).removeprefix('企业微信没有办成：'))
    except Exception:
        logging.getLogger(__name__).exception('WeCom card failed')
        state, message = 'unknown', '中途断开了，去企业微信里看一下有没有办好'
    with transaction(url, write=True) as db:
        db.execute('UPDATE wecom_made SET state=%s,message=%s,remote_id=%s WHERE key=%s', (state, message[:400], made, key))
    return {'state': state, 'message': message[:400]}


def finish(cli, url, owners):
    """搭子里的任务通过以后，企业微信里那条也完成。上次没连上的，这次一起补。"""
    with transaction(url) as db:
        rows = db.execute("""SELECT made.key,made.owner_id,made.remote_id FROM wecom_made made JOIN work_management_tasks task ON made.key='todo:'||task.id
            WHERE made.kind='todo' AND made.state='done' AND made.remote_id<>'' AND task.stage='已完成' AND made.owner_id=ANY(%s)""", (list(owners),)).fetchall()
    for key, owner, todo in rows:
        try:
            _ask(cli, owner, 'todo finish', {'items': [{'todo_id': todo, 'finished_all': True}]})
            state, message = 'finished', ''
        except CliError as error:
            if '没有办成：' not in str(error):
                continue  # 断网或还没连，下次再补
            state, message = 'failed', str(error).removeprefix('企业微信没有办成：')
        with transaction(url, write=True) as db:
            db.execute('UPDATE wecom_made SET state=%s,message=%s WHERE key=%s', (state, message[:400], key))


def finisher(cli, url):
    def quietly(owners):
        try:
            finish(cli, url, owners)
        except Exception:
            logging.getLogger(__name__).exception('WeCom todo was not finished')
    # 企业微信慢或出错都不影响保存任务
    return lambda owners: cli.command and threading.Thread(target=quietly, args=(owners,), daemon=True, name='wecom-finish').start()


Day = Annotated[str, StringConstraints(pattern=r'^\d{4}-\d{2}-\d{2}$')]
Maybe = Annotated[str, StringConstraints(pattern=r'^(\d{4}-\d{2}-\d{2})?$')]
Person = Annotated[str, StringConstraints(min_length=1, max_length=128)]


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Look(Strict):
    what: Literal['agenda', 'notes']
    begin: Day
    end: Day
    title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ''


class Who(Strict):
    me: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = ''
    people: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]] = Field(max_length=20)


class Free(Strict):
    people: list[Person] = Field(min_length=1, max_length=21)
    begin: Maybe = ''
    end: Maybe = ''
    minutes: Annotated[int, Field(ge=10, le=480)] = 60
    time: Annotated[str, StringConstraints(pattern=r'^(([01]\d|2[0-3]):[0-5]\d)?$')] = ''


class Meeting(Strict):
    key: UUID
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    begin: Annotated[str, StringConstraints(pattern=r'^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$')]
    minutes: Annotated[int, Field(ge=10, le=480)]
    people: list[Person] = Field(max_length=20)
    place: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] = ''


class Todo(Strict):
    task_id: Annotated[str, StringConstraints(min_length=1, max_length=200)]


def create_router(cli, url, current_user, require_feature):
    router = APIRouter()

    def allow(request):
        user = current_user(request)
        require_feature('mcp', user)
        return user

    def said(action, *values):
        try:
            return action(*values)
        except CliError as error:
            raise HTTPException(409, str(error)) from None

    @router.post('/api/wecom/look')
    def look(body: Look, request: Request):
        actor = allow(request)['id']
        begin, end = _day(body.begin), _day(body.end)
        if not begin or not end or end < begin or (end - begin).days >= DAYS:
            raise HTTPException(422, '日期不对，换一段时间再查。')
        return said(agenda, cli, actor, begin, end) if body.what == 'agenda' else said(notes, cli, actor, begin, end, body.title)

    @router.post('/api/wecom/people')
    def people(body: Who, request: Request):
        user = allow(request)
        names = [*body.people, user['display_name']]
        found, partly = said(_together, *[lambda name=name: find(cli, user['id'], name) for name in names])
        mine = [person for person in found[-1] or [] if person['name'] == user['display_name']]
        return {'people': [{'said': name, 'picks': picks or [], 'failed': picks is None} for name, picks in zip(body.people, found)], 'me': mine[0]['id'] if len(mine) == 1 else '', 'partly': partly}

    @router.post('/api/wecom/free')
    def free_times(body: Free, request: Request):
        return said(free, cli, allow(request)['id'], list(dict.fromkeys(body.people)), body.begin, body.end, body.minutes, body.time)

    @router.post('/api/wecom/meetings')
    def meet(body: Meeting, request: Request):
        actor = allow(request)['id']
        begin = _clock(body.begin)
        if begin is None or begin <= datetime.now(HERE).replace(tzinfo=None):
            raise HTTPException(422, '这个时间已经过了，换一个。')
        params = {'subject': body.title, 'begin_time': f'{begin:%Y-%m-%d %H:%M:%S}', 'end_time': f'{begin + timedelta(minutes=body.minutes):%Y-%m-%d %H:%M:%S}',
                  'attendees': [{'userid': person} for person in dict.fromkeys(body.people)], **({'location': body.place} if body.place else {})}
        if not cli.connected(actor):
            raise HTTPException(409, '企业微信断开了，重新连一次。')
        return _make(cli, url, actor, f'meeting:{body.key}', 'meeting', 'meeting create', params, lambda found: _word(found.get('meeting_id')))

    @router.post('/api/wecom/todos')
    def todo(body: Todo, request: Request):
        actor = allow(request)['id']
        with transaction(url) as db:
            task = db.execute('SELECT title,note,due_date FROM work_management_tasks WHERE id=%s AND owner_user_id=%s', (body.task_id, actor)).fetchone()
        if task is None:
            raise HTTPException(404, '没有找到这件任务')
        if not cli.connected(actor):
            raise HTTPException(409, '企业微信断开了，重新连一次。')
        item = {'title': task[0], **({'description': task[1]} if task[1] else {}), **({'deadline': {'type': 'date', 'value': str(task[2])}} if task[2] else {})}
        return _make(cli, url, actor, f'todo:{body.task_id}', 'todo', 'todo create', {'items': [item]}, lambda found: next((_word(row.get('todo_id')) for row in _rows(found.get('items'))), ''))

    return router
