"""Fixed synthetic load on the fixture-owned database; no production connection or business writes."""
from contextvars import ContextVar
import json
from pathlib import Path
from statistics import median
from time import perf_counter

import psycopg
from PIL import Image

from api.airesults import AiResultsStore
from api.identity import IdentityStore
from api.modules import default_module_modes
from api.settings import Settings
from api.workbenches import default_workbench_modes
from tests.helpers import authenticated_client


def seed_case_library(store, folder, count):
    """一期已发布的案例库：count 项成果，每项一张佐证截图。"""
    folder.mkdir()
    Image.new('RGB', (8, 8), 'white').save(folder / 'shot.png', 'PNG')
    kinds = ('skill', 'automation', 'app', 'knowledge', 'agent')
    cases = [dict(seq=index + 1, owner_name=f'合成提报人{index % 40}', department=f'合成部门{index % 12}', department_path=f'合成中心 / 合成部门{index % 12}',
                  name=f'合成成果 C{index:05d}', main_kind=kinds[index % 5], sub_kinds=[kinds[(index + 1) % 5]], rank=index + 1, score=90 - index / 10,
                  tier=index % 10 + 1 if index % 10 < 3 else None, recommended=index % 7 == 0, reuse_scope='department',
                  problem='原来手工整理，每次半小时。', usage='上传原表后自动生成。', effect='节省时间、提升效率',
                  before_text='手工整理', after_text='自动生成', effect_text='每周省两小时', method_text='固定步骤', rubric=['实际成效 30/35'],
                  review_comment='合成评语', pictures=[dict(src='shot.png', label=f'运行截图 {index}.png')]) for index in range(count)]
    period = dict(id='2026-11', opens_at='2026-11-01T00:00', closes_at='2026-11-20T23:59', review_started_at='2026-11-24T09:00', published_at='2026-11-27T11:00')
    assert store.import_period(dict(period=period, cases=cases), folder, apply=True)['cases'] == count


def test_critical_store_performance(monkeypatch, tmp_path):
    policy = json.loads(Path('scripts/performance-budgets.json').read_text(encoding='utf-8'))
    fixture, limits = policy['fixture'], policy['limits']
    assert fixture['apiSamples'] == 9 and fixture['airesultsCases'] == 200
    module_modes = dict(default_module_modes(), workbench='active')
    settings = Settings.from_data_dir(tmp_path / 'data', module_modes=module_modes, workbench_modes=dict(default_workbench_modes(), airesults='active'))
    with authenticated_client(settings) as client:
        reviewer = dict(IdentityStore(settings.database_url).get_user(client.get('/api/me').json()['id']), disabled_workbenches=[])
    airesults_store = AiResultsStore(settings.database_url, settings.data_dir)
    seed_case_library(airesults_store, tmp_path / 'airesults-pictures', fixture['airesultsCases'])

    counter = ContextVar('performance_sql_count', default=None)
    original = psycopg.Cursor.execute
    original_many = psycopg.Cursor.executemany
    def execute(cursor, *args, **kwargs):
        active = counter.get()
        if active is not None:
            active['count'] += 1
        return original(cursor, *args, **kwargs)
    def executemany(cursor, query, params_seq, *args, **kwargs):
        active = counter.get()
        if active is not None:
            params_seq = list(params_seq)
            active['count'] += len(params_seq)
        return original_many(cursor, query, params_seq, *args, **kwargs)
    monkeypatch.setattr(psycopg.Cursor, 'execute', execute)
    monkeypatch.setattr(psycopg.Cursor, 'executemany', executemany)
    operations = {
        # 案例库页面一次读回全部成果和详情，与前端 loadAir 的请求一致。
        'airesultsCases': lambda: airesults_store.cases(reviewer, None, True),
    }
    metrics, samples = {}, {}
    with authenticated_client(settings) as client:
        # 工作管理是纯前端工作台，后端面只有工作台状态读取。
        operations['workmanagementStatus'] = lambda: client.get('/api/workbenches')
        for name, operation in operations.items():
            durations, statements = [], []
            for _ in range(fixture['apiSamples']):
                count = {'count': 0}; token = counter.set(count); started = perf_counter()
                try:
                    result = operation()
                finally:
                    duration = (perf_counter() - started) * 1000
                    counter.reset(token)
                # Check the real result in every sample, not only timing or an empty success response.
                if name == 'airesultsCases':
                    assert len(result['items']) == fixture['airesultsCases'] and result['periods'][0]['cases'] == fixture['airesultsCases']
                    assert result['items'][0]['code'] == '2026-11-001' and result['items'][0]['score'] == 90.0
                    assert all(len(row['pictures']) == 1 and row['usage'] and row['rubric'] for row in result['items'])
                else:
                    assert result.status_code == 200 and [row['id'] for row in result.json()] == ['airesults', 'workmanagement']
                durations.append(duration); statements.append(count['count'])
            assert len(durations) == fixture['apiSamples'] and min(statements) > 0
            metrics.update({f'api.{name}.medianMs': median(durations), f'api.{name}.maxMs': max(durations), f'api.{name}.sqlCalls': max(statements)})
            samples[name] = {'milliseconds': durations, 'sqlCalls': statements}
    output = Path('.scratch/performance-budget/api.json'); output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps({'schema': 1, 'kind': 'api', 'fixture': fixture, 'metrics': metrics, 'samples': samples}, indent=2) + '\n', encoding='utf-8')
    assert set(metrics) == {key for key in limits if key.startswith('api.')}, 'Incomplete API performance measurements'
    for key, value in metrics.items():
        assert value <= limits[key], f'{key}: {value:.2f} exceeds {limits[key]}'
