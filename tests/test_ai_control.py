"""Request accounting, account isolation and key rotation on disposable PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from uuid import uuid4
import os

import pytest
from api.ai_control import AIControlStore, _off_peak
from api.database import WorkspaceAccessError, WorkspaceConflictError
from api.identity import IdentityStore
from api.postgres import transaction


@pytest.fixture
def control(tmp_path, monkeypatch):
    class TestClock(datetime):
        instant = datetime.fromisoformat('2026-11-25T10:00:00+08:00')

        @classmethod
        def now(cls, tz=None):
            return cls.instant.astimezone(tz)

    monkeypatch.setattr('api.ai_control.datetime', TestClock)
    url = os.environ['HONGHAO_DATABASE_URL']
    identity = IdentityStore(url)
    actors = [identity.create_user(username=name, display_name=name, department=None,
        password='Synthetic-Only-20261014!', is_system_admin=name == 'admin', ai_enabled=True)['id']
        for name in ('admin', 'alice', 'bob')]
    return AIControlStore(url, tmp_path), actors


def save(store, admin, section, **changes):
    row = store.config()[section]
    return store.save(section, row['revision'], {**row['value'], **changes}, admin)


def begin(store, actor, **changes):
    selection = store.selection(actor)
    return store.begin_request(actor=actor, run_id=str(uuid4()), model=selection['model'], purpose='foreground',
        price_snapshot=selection['prices'], input_upper=1048576, output_upper=4096, **changes)


def settle(store, request, input_tokens=1000, cached_tokens=0, output_tokens=1000):
    store.settle_request(request, {'input_tokens': input_tokens, 'input_tokens_details': {'cached_tokens': cached_tokens},
        'output_tokens': output_tokens, 'output_tokens_details': {'reasoning_tokens': output_tokens}})


def test_automatic_effort_respects_admin_default_and_allowed_choices(control):
    store, (admin, alice, _) = control
    assert store.selection(alice)['automatic_search'] is False
    with pytest.raises(WorkspaceConflictError):
        store.selection(alice, effort='auto')
    save(store, admin, 'models', allowed_efforts=['auto', 'high', 'max'], default_effort='auto')
    assert store.catalog(alice)['default_effort'] == 'auto'
    automatic = store.selection(alice)
    assert automatic['automatic_search'] and automatic['selected_effort'] == 'auto'
    assert automatic['effort'] == 'high'
    assert store.selection(alice, effort='max')['automatic_search'] is False
    save(store, admin, 'models', default_effort='max')
    assert store.selection(alice)['effort'] == 'max' and not store.selection(alice)['automatic_search']
    assert store.selection(alice, effort='auto')['effort'] == 'max'
    save(store, admin, 'models', allowed_efforts=['max'])
    with pytest.raises(WorkspaceConflictError):
        store.selection(alice, effort='auto')


def test_settings_authorization_conflicts_and_capacity(control):
    store, (admin, alice, _) = control
    original = store.config()['models']
    assert original['value']['default_effort'] == 'high'
    assert store.catalog(alice)['models'][0]['id'] == 'deepseek-flash'
    with pytest.raises(WorkspaceAccessError):
        store.save('models', original['revision'], original['value'], alice)
    save(store, admin, 'models', default_effort='max')
    with pytest.raises(WorkspaceConflictError):
        store.save('models', original['revision'], original['value'], admin)
    with pytest.raises(WorkspaceConflictError):
        save(store, admin, 'models', enabled_models=['deepseek-flash', 'deepseek-v4-pro'])
    pro_prices = original['value']['prices']['deepseek-v4-pro']
    with pytest.raises(WorkspaceAccessError):
        store.begin_request(alice, None, 'deepseek-v4-pro', 'test', pro_prices, 50, 32)
    connection_test = store.begin_request(admin, None, 'deepseek-v4-pro', 'test', pro_prices, 50, 32)
    store.void_request(connection_test)
    assert 'deepseek-v4-pro' not in store.config()['models']['value']['validated_models']
    with pytest.raises(WorkspaceConflictError):
        save(store, admin, 'models', validated_models=['deepseek-flash', 'deepseek-v4-pro'])
    store.mark_model_validated('deepseek-v4-pro')
    save(store, admin, 'models', enabled_models=['deepseek-flash', 'deepseek-v4-pro'])
    assert store.selection(alice, 'deepseek-v4-pro')['prices']['output'] == '27'
    with pytest.raises(WorkspaceConflictError):
        save(store, admin, 'concurrency', verified_capacity=4, max_running=4)
    with pytest.raises(WorkspaceConflictError):
        save(store, admin, 'concurrency', max_running=2)
    assert save(store, admin, 'concurrency', queue_timeout_seconds=420)['value'] == {'queue_timeout_seconds':420}


@pytest.mark.parametrize(('when', 'off'), [
    ('2026-11-25T08:59:59+08:00', True), ('2026-11-25T01:00:00+00:00', False),
    ('2026-11-25T12:00:00+08:00', True), ('2026-11-25T14:00:00+08:00', False),
    ('2026-11-25T18:00:00+08:00', True), ('2026-10-10T10:00:00+08:00', True),
    ('2026-06-19T10:00:00+08:00', True), ('2027-09-15T10:00:00+08:00', True),
])
def test_beijing_price_period(when, off):
    assert _off_peak(datetime.fromisoformat(when)) is off


def test_request_keeps_off_peak_rates_after_peak_begins(control, monkeypatch):
    from api import ai_control
    store, (_, employee, _) = control
    monkeypatch.setattr(ai_control.datetime, 'instant', datetime.fromisoformat('2026-11-25T08:59:00+08:00'))
    request = begin(store, employee)
    monkeypatch.setattr(ai_control.datetime, 'instant', datetime.fromisoformat('2026-11-25T09:01:00+08:00'))
    settle(store, request, cached_tokens=500)
    assert Decimal(store.usage(employee)['totals']['cost_cny']) == Decimal('0.00451')
    settle(store, begin(store, employee), cached_tokens=500)
    assert Decimal(store.usage(employee)['totals']['cost_cny']) == Decimal('0.01353')


def test_company_budget_warns_at_threshold_and_allows_new_requests(control):
    store, (admin, alice, bob) = control
    save(store, admin, 'budget', company_monthly_cny='0.01', user_monthly_cny='1')
    requests = [begin(store, alice), begin(store, bob)]
    assert not store.catalog(bob)['quota']['warning']
    settle(store, requests[0], cached_tokens=500)
    assert Decimal(store.usage(alice)['totals']['cost_cny']) == Decimal('0.00902')
    assert store.usage(alice)['totals']['total_tokens'] == 2000
    quota = store.catalog(bob)['quota']
    assert quota['warning'] and not quota['reached'] and not quota['blocked']
    save(store, admin, 'budget', company_monthly_cny='0.00902')
    quota = store.catalog(bob)['quota']
    assert quota['warning'] and quota['company_exhausted'] and quota['reached'] and not quota['blocked']
    after_threshold = begin(store, bob)
    settle(store, requests[1], input_tokens=10, output_tokens=10)
    settle(store, after_threshold, input_tokens=10, output_tokens=10)
    assert Decimal(store.usage()['totals']['cost_cny']) > Decimal('0.00902')
    store.void_request(begin(store, alice))
    assert store.usage()['totals']['requests'] == 3
    # Idempotent terminal processing must not charge twice or change historic amounts.
    settle(store, requests[0], input_tokens=5000)
    assert Decimal(store.usage(alice)['totals']['cost_cny']) == Decimal('0.00902')


def test_pending_usage_and_user_overrides_are_isolated(control):
    store, (admin, alice, bob) = control
    save(store, admin, 'budget', user_monthly_cny='1', user_overrides={alice: '0.001'})
    request = begin(store, alice)
    store.settle_request(request, {'total_tokens': 400})
    assert Decimal(store.usage(alice)['totals']['pending_cny']) == Decimal('0.0032')
    assert store.usage(alice)['totals']['total_tokens']==400
    quota = store.catalog(alice)['quota']
    assert quota['reached'] and quota['warning'] and not quota['blocked']
    assert not store.catalog(bob)['quota']['warning']
    store.void_request(begin(store, alice))
    other = begin(store, bob)
    store.void_request(other)
    assert store.usage(bob)['totals']['requests'] == 0
    assert store.usage(alice)['departments'] == []
    assert {row['owner_id'] for row in store.usage(alice)['users']} == {alice}
    settle(store, request, input_tokens=10, output_tokens=10)
    assert store.usage(alice)['totals']['pending_cny'] == '0'
    assert not store.catalog(alice)['quota']['warning']
    assert begin(store, alice)


def test_billing_ledger_survives_deleted_owner_and_price_changes(control):
    store, (admin, alice, _) = control
    request = begin(store, alice)
    prices = store.config()['models']['value']['prices']
    prices['deepseek-flash']['output'] = '100'
    save(store, admin, 'models', prices=prices)
    settle(store, request)
    assert Decimal(store.usage(alice)['totals']['cost_cny']) == Decimal('0.01')
    with transaction(store.url, write=True) as db:
        db.execute('DELETE FROM identity_users WHERE id=%s', (alice,))
    assert Decimal(store.usage()['totals']['cost_cny']) == Decimal('0.01')
    with pytest.raises(WorkspaceAccessError):
        store.usage(alice)


def test_beijing_month_boundaries_and_recovery(control):
    store, (_, alice, _) = control
    request = begin(store, alice)
    store.recover_inflight()
    assert Decimal(store.usage(alice)['totals']['pending_cny']) > 2
    settle(store, request)
    month, since, until = store._month()
    assert month == since.strftime('%Y-%m') and until.day == 1 and until.hour == 0
    with transaction(store.url, write=True) as db:
        db.execute('UPDATE ai_request_usage SET created_at=%s WHERE id=%s', (until, request))
    assert store.usage(alice)['totals']['requests'] == 0
    with transaction(store.url, write=True) as db:
        db.execute("UPDATE ai_request_usage SET created_at=%s::timestamptz-interval '1 microsecond' WHERE id=%s", (until, request))
    assert store.usage(alice)['totals']['requests'] == 1


def test_boundary_validation_and_parallel_settlement(control):
    store, (admin, alice, bob) = control
    for value in (float('nan'), float('inf'), True, '-1', {}, '1e100'):
        with pytest.raises(WorkspaceConflictError):
            save(store, admin, 'budget', company_monthly_cny=value)
    with pytest.raises(WorkspaceConflictError):
        save(store, admin, 'models', allowed_efforts=[{}])
    request = begin(store, alice)
    with pytest.raises(WorkspaceConflictError):
        settle(store, request, input_tokens=20, cached_tokens=21)
    store.mark_unknown(request)
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda _: settle(store, request), range(2)))
    assert Decimal(store.usage()['totals']['cost_cny']) == Decimal('0.01')
    with transaction(store.url, write=True) as db:
        db.execute('UPDATE identity_users SET is_active=0 WHERE id=%s', (bob,))
    with pytest.raises(WorkspaceAccessError):
        begin(store, bob)


def test_private_versioned_keys_legacy_fallback_and_link_rejection(control, tmp_path):
    store, (admin, alice, _) = control
    key = 'sk-' + 'SyntheticOnly' * 4
    legacy = tmp_path / 'legacy.txt'
    legacy.write_text('api_key = "' + key + '"', encoding='utf-8-sig')
    assert store.read_key(fallback=legacy) == key
    assert store.key_status(legacy)['configured']
    with pytest.raises(WorkspaceAccessError):
        store.replace_key(key, alice)
    first = store.replace_key(key, admin)
    second = store.replace_key(key + 'Rotation', admin)
    assert key not in str(first) and key not in str(store.key_status())
    assert store.read_key(first['version']) == key
    assert store.read_key() == key + 'Rotation'
    assert store.read_key(fallback=legacy) == key
    assert store.selection(alice)['key_version'] == second['version']
    request = begin(store, alice)
    settle(store, request)
    from api.operations import _references, _table_evidence
    with transaction(store.url) as db:
        referenced, _ = _references(db, store.data_dir)
        evidence = _table_evidence(db)
    assert evidence['ai_credentials']['count'] == 2
    assert evidence['ai_request_usage']['count'] == 1
    assert len([path for path in referenced if path.startswith('private-ai-credentials/')]) == 2
    path = store.key_path(first['version'])
    if os.name != 'nt':
        assert path.stat().st_mode & 0o777 == 0o600
        assert path.parent.stat().st_mode & 0o777 == 0o700
        path.unlink()
        path.symlink_to(legacy)
        with pytest.raises(WorkspaceConflictError):
            store.read_key(first['version'])
    with pytest.raises(ValueError):
        store.key_path('../../outside')
    with pytest.raises(WorkspaceConflictError):
        store.replace_key('sk-secret\nnew-line', admin)


OFFICIAL = {'deepseek-flash': {'input': '2', 'cache': '0.04', 'output': '8', 'idle_ratio': '0.5', 'periods': [[540, 720], [840, 1080]]},
            'deepseek-v4-pro': {'input': '9', 'cache': '0.3', 'output': '27', 'idle_ratio': '0.5', 'periods': [[540, 720], [840, 1080]]}}


def test_official_prices_follow_the_page_and_keep_the_last_price_on_failure(control, monkeypatch):
    from api import ai_control, ai_pricing
    store, (admin, alice, _) = control
    clock = lambda at: monkeypatch.setattr(ai_control.datetime, 'instant', datetime.fromisoformat(at))
    with pytest.raises(WorkspaceAccessError):
        store.sync_prices(alice, fetch=lambda _: OFFICIAL)
    assert store.price_sync_due()
    first = store.sync_prices(fetch=lambda _: OFFICIAL)
    rule = first['value']['pricing']['deepseek-flash']
    assert first['synced'] and rule['auto'] and rule['synced_at'] and not store.price_sync_due()
    revision = store.config()['models']['revision']
    # An unchanged page must not invalidate an administrator's open draft.
    assert not store.sync_prices(fetch=lambda _: OFFICIAL)['changed'] and store.config()['models']['revision'] == revision
    clock('2026-11-26T07:59:00+08:00')
    assert not store.price_sync_due()
    clock('2026-11-26T08:00:00+08:00')
    assert store.price_sync_due()

    def broken(_):
        raise ai_pricing.PriceSourceError('network')
    failed = store.sync_prices(fetch=broken)
    assert not failed['synced'] and not failed['changed'] and not store.price_sync_due()
    assert failed['value']['prices']['deepseek-flash']['output'] == '8' and failed['value']['pricing']['deepseek-flash']['failed_at']
    clock('2026-11-26T09:00:00+08:00')
    assert store.price_sync_due()
    dearer = {**OFFICIAL, 'deepseek-flash': {**OFFICIAL['deepseek-flash'], 'output': '10', 'periods': []}}
    assert store.sync_prices(admin, fetch=lambda _: dearer)['changed']
    settle(store, begin(store, alice), input_tokens=0, output_tokens=1000)
    assert Decimal(store.usage(alice)['totals']['cost_cny']) == Decimal('0.01')


def test_manual_prices_and_peak_periods_are_kept_apart_from_the_official_ones(control, monkeypatch):
    from api import ai_control
    store, (admin, alice, _) = control
    value = store.config()['models']['value']
    prices = {**value['prices'], 'deepseek-flash': {'input': '3', 'cache': '1', 'output': '6'}}
    save(store, admin, 'models', prices=prices)
    synced = store.sync_prices(fetch=lambda _: OFFICIAL)['value']
    assert not synced['pricing']['deepseek-flash']['auto'] and synced['prices']['deepseek-flash']['input'] == '3'
    assert synced['pricing']['deepseek-v4-pro']['auto']
    rules = synced['pricing']
    flash = rules['deepseek-flash']
    for periods in ([[720, 540]], [[540, 720], [700, 800]], [[0, 1441]], [[1]], 'all'):
        with pytest.raises(WorkspaceConflictError):
            save(store, admin, 'models', pricing={**rules, 'deepseek-flash': {**flash, 'periods': periods}})
    # Sync results are the server's; a submitted copy is ignored.
    forged = {**flash, 'periods': [], 'official': None, 'synced_at': None}
    saved = save(store, admin, 'models', pricing={**rules, 'deepseek-flash': forged})['value']['pricing']['deepseek-flash']
    assert saved['periods'] == [] and saved['official'] and saved['synced_at']
    monkeypatch.setattr(ai_control.datetime, 'instant', datetime.fromisoformat('2026-11-28T10:00:00+08:00'))
    settle(store, begin(store, alice), input_tokens=0, output_tokens=1000)
    assert Decimal(store.usage(alice)['totals']['cost_cny']) == Decimal('0.006')
    automatic = save(store, admin, 'models', pricing={**store.config()['models']['value']['pricing'], 'deepseek-flash': {**saved, 'auto': True}})['value']
    assert automatic['prices']['deepseek-flash'] == {'input': '2', 'cache': '0.04', 'output': '8'}
    assert automatic['pricing']['deepseek-flash']['periods'] == [[540, 720], [840, 1080]]


def test_official_page_is_parsed_strictly():
    from api.ai_pricing import PriceSourceError, parse
    rate = lambda name, idle, peak: f'<tr><td rowspan="2">{name}</td><td>空闲时段</td>{idle}</tr><tr><td>高峰时段</td>{peak}</tr>'
    cells = lambda *amounts: ''.join(f'<td>{amount}元</td>' for amount in amounts)
    head = '<tr><td colspan="3">模型</td><td>deepseek-flash<sup>(1)</sup></td><td>deepseek-v4-pro</td></tr><tr><td colspan="3">上下文长度</td><td colspan="2">1M</td></tr>'
    rows = (rate('百万tokens输入<br>（缓存命中）', cells('0.02', '0.15'), cells('0.04', '0.30')).replace('<tr>', '<tr><td rowspan="6">价格<sup>(2)</sup></td>', 1)
            + rate('百万tokens输入<br>（缓存未命中）', cells('1', '4.5'), cells('2', '9.0')) + rate('百万tokens输出', cells('4', '13.5'), cells('8', '27.0')))
    note = '<p>北京时间周一至周五（不含中国法定节假日）9:00 - 12:00、14:00 - 18:00 为高峰时段；其余时段均为空闲时段。</p>'
    models = tuple(OFFICIAL)
    assert parse(f'<table>{head}{rows}</table>{note}', models) == OFFICIAL
    flat = head + ''.join(f'<tr><td colspan="3">百万tokens{name}</td>{cells(price, price)}</tr>' for name, price in (('输入（缓存命中）', '0.1'), ('输入（缓存未命中）', '1'), ('输出', '2')))
    assert parse(f'<table>{flat}</table>', models)['deepseek-flash'] == {'input': '1', 'cache': '0.1', 'output': '2', 'idle_ratio': '1', 'periods': []}
    for broken in (f'<table>{head}{rows}</table>', f'<table>{head}</table>{note}', f'<table>{head}{rows.replace("4元", "五元")}</table>{note}',
                   f'<table>{head}{rows.replace("<td>1元", "<td>1.5元")}</table>{note}', '<p>维护中</p>'):
        with pytest.raises(PriceSourceError):
            parse(broken, models)


def test_admin_usage_is_grouped_by_day_and_model(control, monkeypatch):
    from api import ai_control
    store, (_, alice, bob) = control
    monkeypatch.setattr(ai_control.datetime, 'instant', datetime.fromisoformat('2026-11-23T23:59:00+08:00'))
    settle(store, begin(store, alice), cached_tokens=0)
    monkeypatch.setattr(ai_control.datetime, 'instant', datetime.fromisoformat('2026-11-25T00:01:00+08:00'))
    settle(store, begin(store, bob), cached_tokens=0)
    usage = store.usage()
    assert usage['today'] == '2026-11-25' and [row['day'] for row in usage['days']] == [23, 25]
    assert sum(Decimal(row['cost_cny']) for row in usage['days']) == Decimal(usage['totals']['cost_cny'])
    assert [(row['model'], row['requests'], row['total_tokens']) for row in usage['models']] == [('deepseek-flash', 2, 4000)]
    assert store.usage(alice)['days'] == []
