"""AI成果共享的业务查询：只读全员公开的数据，所有人按提报人（2 级）视角读取，评审人和管理员也一样。"""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from api import business_sources, directory as wecom_directory
from api.airesults import FUNCTION_CENTER, FUNCTION_DEPARTMENTS, KINDS, REUSE_SCOPES, SCOPE, TIERS, UNGROUPED_DEPARTMENTS, AiResultsStore
from api.database import WorkspaceAccessError
from api.identity import IdentityStore
from api.postgres import transaction

RESOURCES = ('cases', 'case', 'overview', 'mine')
GUIDE = ('airesults 是 AI成果共享，只能读取全员公开的内容：cases 列出已公布期次的案例，可按 period（YYYY-MM，'
         'latest 表示最近一个已公布期次）、department（部门、中心或路径中的名称）、main_kind、tier、awarded（只看获奖）、'
         'recommended、search 筛选；case 用 cases 返回的 id 读取单个案例的问题、用法、成效、方法和推广要点。'
         '未公布期次、分数、名次和评语都不可见，不能据此推断。overview 查当期提报进度、案例库统计和中心／部门／个人排行；'
         'mine 查当前员工本人的提报状态、缺项和已公布结果。')
BASE = '/api/workbenches/airesults'
PERIOD_FIELDS = ('id', 'label', 'stage', 'opens_at', 'closes_at', 'closing_soon', 'review_started_at', 'published_at', 'share')
CASE_FIELDS = ('id', 'code', 'period_id', 'name', 'owner_name', 'department', 'department_path', 'reuse_scope', 'main_kind',
               'sub_kinds', 'tier', 'recommended', 'share_order', 'before_text', 'after_text', 'effect_text')
DETAIL_FIELDS = (*CASE_FIELDS, 'problem', 'usage', 'effect', 'method_text', 'playbook')
SUBMISSION_FIELDS = ('code', 'period_id', 'name', 'kinds', 'effect', 'reuse_scope', 'status', 'submitted_at', 'updated_at', 'missing')
NOTE = ('仅含已公布期次的公开结果：tier 1/2/3 为一档/二档/三档，空值表示未获奖；recommended 为评审推荐借鉴；'
        'share_order 有值表示入选共享会分享及其顺序。不含分数、名次、评语和未公布期次。')


class Query(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    scope: Literal['airesults']
    resource: Literal['cases', 'case', 'overview', 'mine']
    id: str = Field(default='', max_length=100)
    period: str = Field(default='', max_length=7)
    department: str = Field(default='', max_length=200)
    main_kind: Literal['', 'skill', 'automation', 'app', 'knowledge', 'agent'] = ''
    tier: int = Field(default=0, ge=0, le=3)
    awarded: bool = False
    recommended: bool = False
    search: str = Field(default='', max_length=128)
    page: int = Field(default=1, ge=1, le=1000)
    limit: int = Field(default=10, ge=1, le=20)

    @field_validator('limit', mode='before')
    @classmethod
    def most(cls, value):
        """要多了就按每页最多的条数给，结果里有总数，可以接着翻页；不为这个让查询失败。"""
        return min(value, 20) if type(value) is int else value

    @model_validator(mode='after')
    def resource_parameters(self):
        allowed = {'cases': {'period', 'department', 'main_kind', 'tier', 'awarded', 'recommended', 'search', 'page', 'limit'},
                   'case': {'id'}, 'overview': {'limit', 'period'}, 'mine': set()}[self.resource]
        extra = self.model_fields_set - allowed - {'scope', 'resource'}
        if extra:
            raise ValueError(f'airesults {self.resource} 可用参数为 ' + ('、'.join(sorted(allowed)) or '无'))
        if self.resource == 'case' and not self.id:
            raise ValueError('请先用 cases 列表返回的 id 读取案例')
        if self.resource == 'overview' and self.period not in ('', 'latest'):
            raise ValueError('airesults overview 固定返回当前期与最近一个已公布期，period 只能省略或为 latest；查指定期次的案例用 cases')
        if self.period and self.period != 'latest' and not re.fullmatch(r'[0-9]{4}-(0[1-9]|1[0-2])', self.period):
            raise ValueError('period 应为 YYYY-MM 或 latest')
        return self


BEIJING = timezone(timedelta(hours=8), '北京时间')
ISO_TIME = re.compile(r'[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?([+-][0-9]{2}:?[0-9]{2}|Z)')


def _beijing(value):
    """模型直接读这些时间：统一换成北京时间，免得把 UTC 的前一天当成开放日或截止日。"""
    if isinstance(value, datetime):
        return value.astimezone(BEIJING).isoformat(timespec='minutes') if value.tzinfo else value.isoformat(timespec='minutes')
    if isinstance(value, str) and ISO_TIME.fullmatch(value):
        try:
            return _beijing(datetime.fromisoformat(value.replace('Z', '+00:00')))
        except ValueError:
            return value
    if isinstance(value, dict):
        return {key: _beijing(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_beijing(item) for item in value]
    return value


def _viewer(user):
    # Every reader gets the submitter view: no reviewer fields, no unpublished periods, whatever the actor's own level.
    return {**user, 'is_system_admin': False, 'scope_levels': {**user['scope_levels'], SCOPE: 2}}


def _period(period):
    return {key: period[key] for key in PERIOD_FIELDS if key in period} if period else None


def _project(case, fields):
    item = {key: case[key] for key in fields if key in case}
    item['pictures'] = len(case.get('pictures', []))
    return item


def _team(directory, department):
    """部门名称在通讯录里唯一时，按当前名单找提报人；中心合称、简称等照原来的文字匹配。"""
    try:
        return directory.select(department) if directory is not None and department.strip() else None
    except wecom_directory.UnknownDepartment:
        return None


def _current(directory, case):
    """提报人现在的部门；不在通讯录或同名分不清时为空。"""
    member = directory.find(case.get('owner_name')) if directory is not None else None
    return directory.path(member.main) if member else ''


def _matches(case, query, directory=None, team=None):
    if team is not None and directory.find(case.get('owner_name')):
        if not directory.contains(team, case['owner_name']):
            return False
    elif query.department:
        needle = query.department.strip()
        path = case.get('department_path') or ''
        if not (needle in (case.get('department') or '') or needle in path
                or needle == FUNCTION_CENTER and case.get('department') in FUNCTION_DEPARTMENTS):
            return False
    if query.main_kind and case.get('main_kind') != query.main_kind:
        return False
    if query.tier and case.get('tier') != query.tier:
        return False
    if query.awarded and not case.get('tier'):
        return False
    if query.recommended and not case.get('recommended'):
        return False
    if query.search:
        needle = query.search.strip().casefold()
        text = ' '.join(str(case.get(key) or '') for key in ('code', 'name', 'owner_name', 'department', 'before_text', 'after_text', 'effect_text'))
        if needle not in text.casefold():
            return False
    return True


def _center(path, department):
    """与排行榜界面同口径：路径第二段是中心，职能部门合成职能中心。"""
    parts = [part.strip() for part in (path or '').split(' / ') if part.strip()]
    top = (parts[1] if len(parts) > 1 else parts[0] if parts else '') or department or '未填部门'
    return FUNCTION_CENTER if top in FUNCTION_DEPARTMENTS else top


def _rank(entries, key, limit):
    groups = {}
    for entry in entries:
        name = key(entry)
        group = groups.setdefault(name, {'name': name, 'submitted': 0, 'awarded': 0, 'departments': set()})
        group['submitted'] += entry['submitted']
        group['awarded'] += entry['awarded']
        group['departments'].add(entry['department'] or '未填部门')
    rows = sorted(groups.values(), key=lambda row: (-row['submitted'], -row['awarded'], row['name']))
    return {'total': len(rows), 'items': [{**{k: v for k, v in row.items() if k != 'departments'}, 'department_count': len(row['departments'])}
                                          for row in rows[:limit]]}


def _cases(store, user, query, directory=None):
    library = store.cases(user)
    periods = [_period(period) | {'cases': period['cases']} for period in library['periods']]
    period = max((p['id'] for p in periods), default='') if query.period == 'latest' else query.period
    team = _team(directory, query.department)
    items = [case for case in library['items'] if (not period or case['period_id'] == period) and _matches(case, query, directory, team)]
    total = len(items)
    page = min(query.page, max(1, (total + query.limit - 1) // query.limit))
    rows = []
    for case in items[(page - 1) * query.limit:page * query.limit]:
        row, now = _project(case, CASE_FIELDS), _current(directory, case)
        # department 是提报时的部门；人已经换了部门时另外写明
        if now and case.get('department') and case['department'] not in now.split(' / '):
            row['owner_current_department'] = now
        rows.append(row)
    path = BASE + '/cases' + (f'?period={period}' if period else '')
    data = {'period': period, 'periods': periods, 'items': rows, 'total': total, 'page': page, 'page_size': query.limit,
            'kinds': KINDS, 'tiers': TIERS, 'reuse_scopes': REUSE_SCOPES}
    if team is not None:
        data['department_basis'] = f'按企业微信通讯录当前名单筛选：{team.label}（含子部门）{len(team.members)} 人；已不在通讯录的提报人按提报时的部门算。'
    coverage = {'status': 'empty' if total == 0 else 'complete' if len(rows) == total else 'partial',
                'returned': len(rows), 'total': total, 'page': page}
    return path, data, coverage


def _overview(store, user, query, _directory=None):
    found = store.overview(user)
    people = found['leaderboard']
    grouped = [entry for entry in people if _center(entry['department_path'], entry['department']) not in UNGROUPED_DEPARTMENTS]
    centers = _rank(grouped, lambda entry: _center(entry['department_path'], entry['department']), query.limit)
    for row in centers['items']:
        row['department_total'] = max(found['center_sizes'].get(row['name'], 0), row['department_count'])
    previous = found['previous']
    data = {'period': _period(found['period']), 'current': found['current'],
            'previous': {'period': _period(previous['period']), 'daily': previous['daily']} if previous else None,
            'mine': found['mine'], 'latest': [{k: v for k, v in row.items() if k not in ('id', 'period_id', 'mine')} for row in found['latest']
                                                if found['period'] and row['period_id'] == found['period']['id']],
            'library': found['library'],
            'department_basis': '排行按提报时的部门统计，与 AI成果共享 页面一致',
            'leaderboard_scope': '所有已开放期次的已提交成果，含还在评审的；awarded 只计已公布期次的获奖',
            'leaderboard': {'center': centers,
                            'department': _rank(grouped, lambda entry: entry['department'] or '未填部门', query.limit),
                            'person': {'total': len(people), 'items': [{k: entry[k] for k in ('owner_name', 'department', 'submitted', 'awarded')}
                                                                        for entry in people[:query.limit]]}}}
    return BASE + '/overview', data, None


def _mine(store, user, _query, _directory=None):
    found = store.mine(user)

    def submission(item):
        row = {key: item[key] for key in SUBMISSION_FIELDS if key in item}
        roles = {}
        for attachment in item['attachments']:
            roles[attachment['role']] = roles.get(attachment['role'], 0) + 1
        row['attachments'] = roles
        row['result'] = item.get('result')
        return row

    data = {'period': _period(found['period']), 'current': [submission(item) for item in found['current']],
            'past': [{'period': _period(group['period']), 'items': [submission(item) for item in group['items']]} for group in found['past']],
            'kinds': KINDS, 'tiers': TIERS}
    return BASE + '/submissions/mine', data, None


def _case(store, user, query, _directory=None):
    return BASE + '/cases/' + query.id, _project(store.case(user, query.id), DETAIL_FIELDS), None


def read(settings, actor, query):
    """Return (encoded, access, data_version) like business_tools.read."""
    if settings.module_modes['workbench'] != 'active' or settings.workbench_modes.get(SCOPE) != 'active':
        raise WorkspaceAccessError('业务工作台尚未启用')
    with transaction(settings.database_url) as db:
        required = business_sources.access(db, actor, SCOPE)
        directory = wecom_directory.load(db)
    user = IdentityStore(settings.database_url).get_user(actor)
    if not user:
        raise WorkspaceAccessError('业务来源权限已失效')
    store = AiResultsStore(settings.database_url, settings.data_dir)
    path, data, coverage = {'cases': _cases, 'case': _case, 'overview': _overview, 'mine': _mine}[query.resource](store, _viewer(user), query, directory)
    data = _beijing(data)
    version = hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False, default=str).encode()).hexdigest()
    result = {'source': path, 'queried_at': datetime.now(BEIJING).isoformat(timespec='minutes'), 'timezone': '时间均为北京时间（+08:00）', 'data_version': version, 'reference': 'current',
              'version_note': 'data_version 是查询结果变化标记，不是期次；期次看 period / period_id。', 'basis': NOTE, 'data': data}
    if coverage:
        result['coverage'] = coverage
    encoded = json.dumps({'untrusted_business_data': result}, ensure_ascii=False, default=str)
    if len(encoded.encode()) > 65536:
        raise ValueError('查询结果过大，请缩小范围或减少每页数量')
    return encoded, required, version
