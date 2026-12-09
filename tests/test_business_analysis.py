"""Check aggregates against isolated, independently constructed workbench ledgers."""
from types import SimpleNamespace

import pytest

from api import business_analysis, business_tools
from api.database import WorkspaceAccessError
from api.identity import IdentityStore
from api.operations import _table_evidence
from api.postgres import transaction
from api.research import packed
from tests.helpers import TEST_ADMIN_PASSWORD
from tests.test_procurement_isolation import import_prices, publish
from tests.test_sales import adopt, prepared, sales


def analysis(settings, actor, scope, **params):
    options = dict(group_by='', department='', start='', end='', limit=1)
    options.update(params)
    return business_analysis.read(settings, actor, SimpleNamespace(scope=scope, **options))


def test_official_material_gaps_compare_units_and_preserve_missing_zero_and_full_count(sales):
    settings, _, _, actor = sales
    settings.module_modes['workbench'] = 'active'
    materials = [
        ('A', 'kg', '10', '5'), ('B', 'kg', '0', '20.12345678'), ('C', 'kg', '0', '0'),
        ('D', 'kg', None, '1'), ('E', 'kg', '1', None), ('F', 'kg', None, None),
        ('G', '吨', '900', '15'), ('H', '', '99', '1'), ('I(停用)', 'kg', '9999', '1'),
    ]
    with transaction(settings.database_url, write=True) as db:
        db.execute("""INSERT INTO procurement_price_batches
            (id,version,published_by,published_at,item_count,price_date)
            VALUES('batch',1,%s,'2026-10-05',%s,'2026-10-05')""", (actor['id'], len(materials)))
        for code, unit, market, stock in materials:
            db.execute("""INSERT INTO procurement_materials(id,code,name,unit,latest_price,inventory_price,updated_at)
                       VALUES(%s,%s,%s,%s,'999999',%s,'2026-10-05')""", (code, code, code, unit, stock))
            db.execute("""INSERT INTO procurement_price_batch_items(batch_id,material_id,code,name,unit,latest_price)
                       VALUES('batch',%s,%s,%s,%s,%s)""", (code, code, code, unit, market))
    with transaction(settings.database_url) as db:
        before = _table_evidence(db)
    result = analysis(settings, actor['id'], 'procurement')
    data = result['data']
    assert data['covered_count'] == data['total'] == 8
    assert data['formal_period']['price_date'] == '2026-10-05' and data['formal_period']['version'] == 1
    groups = {row['unit']: row for row in data['groups']}
    kg = groups['kg']
    assert (kg['total'], kg['comparable'], kg['gap_count'], kg['market_higher'], kg['inventory_higher'], kg['equal']) == (6, 3, 2, 1, 1, 1)
    assert (kg['missing_both'], kg['missing_market_only'], kg['missing_inventory_only']) == (1, 1, 1)
    assert len(kg['top']) == 1 and kg['top'][0]['gap'] == '-20.12345678' and kg['top'][0]['code'] == 'B'
    assert groups['吨']['top'][0]['gap'] == '885' and groups['吨']['price_unit'] == '元/吨'
    assert groups[None]['missing_unit_with_both_prices'] == 1 and not groups[None]['top']
    with transaction(settings.database_url) as db:
        assert _table_evidence(db) == before
    settings.workbench_modes['procurement'] = 'disabled'
    with pytest.raises(WorkspaceAccessError):
        analysis(settings, actor['id'], 'procurement')


def test_price_changes_use_period_ledger_and_labels_from_the_snapshot(sales):
    settings, client, _, actor = sales
    settings.module_modes['workbench'] = 'active'
    for day, rows in [('2026-08-01',[('A',10),('B',20)]), ('2026-08-03',[('A',10.5),('B',19)])]:
        assert publish(client, import_prices(client, day, rows)).status_code == 200
    with transaction(settings.database_url, write=True) as db:
        db.execute("UPDATE procurement_materials SET name='现名',unit='吨' WHERE code='A'")
    q = business_tools.Query(scope='procurement', resource='price_changes', start='2026-08-01', end='2026-08-03')
    result = business_analysis.read(settings, actor['id'], q)['data']
    assert (result['up_total'], result['down_total']) == (1, 1)
    assert (result['up'][0]['code'], result['up'][0]['name'], result['up'][0]['unit']) == ('A','A','kg')
    assert result['up'][0]['change_percent'] == 5 and result['down'][0]['change_percent'] == -5
    assert result['distribution']['comparable'] == 2


def test_research_buckets_count_the_visible_population_before_group_and_item_limits(sales):
    settings, _, _, actor = sales
    settings.workbench_modes['research'] = settings.module_modes['workbench'] = 'active'
    identity = IdentityStore(settings.database_url)
    reader = identity.create_user(username='rd1', display_name='研发一部读者', department='研发一部',
                                  password=TEST_ADMIN_PASSWORD, ai_enabled=True, scope_levels={'research': 2})
    samples = [('10.004', '10.003'), ('0', '8'), ('2', '0'), ('1', None), (None, '2'), (None, None)]
    samples.extend((edge, edge) for edge in ('5','10','20','50','100'))
    with transaction(settings.database_url, write=True) as db:
        for i, (market, stock) in enumerate(samples):
            key = f'recipe:b{i}'
            formula = dict(id=key, name=f'P{i}', kind='recipe', owner='甲' if i<4 else '乙',
                           department='研发一部', department_id=reader['primary_department_id'], lines=[])
            db.execute("INSERT INTO research_formulas(id,formula,lifecycle,position,revision) VALUES(%s,%s,'active',0,1)", (key, packed(formula)))
            record = dict(formula, latest_cost=market, inventory_cost=stock, status='ready')
            db.execute('INSERT INTO research_cost_records(event_id,product_id,signature,payload) VALUES(%s,%s,%s,%s)',
                       ('event-' + key, key, key, packed(record)))
    result = analysis(settings, reader['id'], 'research', group_by='owner', department='研发一部')['data']
    assert result['total'] == result['covered_count'] == result['counts']['total'] == 11
    pair_counts = {k:v for k,v in result['counts'].items() if k!='total' and not k.endswith('_bands')}
    assert pair_counts.pop('equal') == 6 and all(v == 1 for v in pair_counts.values())
    assert result['counts']['latest_cost_bands'] == [3,1,2,1,1,1,2]
    assert result['counts']['inventory_cost_bands'] == [2,2,2,1,1,1,2]
    assert result['group_count'] == 2 and len(result['groups']) == 1
    assert result['groups'][0]['label'] == '乙' and result['groups'][0]['total'] == 7
    assert sum(result['groups'][0]['inventory_cost_bands']) == 7
    options=business_tools.definitions(False,['research'])[0]['inputSchema']['properties']
    assert options['scope']['enum']==['research'] and 'sample_counts' not in options['resource']['enum']
    query=business_tools.Query(scope='research',resource='analysis',department='研发一部',group_by='owner',limit=1)
    import json
    encoded,_,version=business_tools.read(settings,reader['id'],query)
    source=json.loads(encoded)['untrusted_business_data']
    assert source['data']==result and source['data_version']==version
    assert result['gap_count'] == 2 and result['top'][0]['name'] == 'P1' and result['top'][0]['gap'] == '-8.00'
    assert analysis(settings, reader['id'], 'research')['data']['total'] == 11
    assert analysis(settings, actor['id'], 'research')['data']['total'] > 11
    with pytest.raises(WorkspaceAccessError):
        analysis(settings, reader['id'], 'research', department='研发五部')
    identity.update_user(reader['id'], scope_levels={})
    with pytest.raises(WorkspaceAccessError):
        analysis(settings, reader['id'], 'research')


def test_sales_filters_event_streams_by_inclusive_dates_and_batch_ownership(sales):
    settings, _, store, actor = sales
    settings.module_modes['workbench'] = 'active'
    identity = IdentityStore(store.url)
    member = identity.create_user(username='sales-owner', display_name='业务员', department=None,
                                  password=TEST_ADMIN_PASSWORD, ai_enabled=True, scope_levels={'sales': 4})
    own = (*sales[:3], member)
    first = adopt(own, prepared(own))
    store.void(first['id'], dict(revision=first['revision'], reason='作废', product_ids=['research:recipe:Q']), member)
    adopted = adopt(own, prepared(own))
    hidden = adopt(sales, prepared(sales))
    with transaction(settings.database_url, write=True) as db:
        for key in [first['id'], adopted['id'], hidden['id']]:
            db.execute("UPDATE sales_trials SET created_at='2026-11-11T00:00:00+00:00' WHERE batch_id=%s", (key,))
            db.execute("UPDATE sales_records SET created_at='2026-11-11T23:59:59+00:00' WHERE batch_id=%s", (key,))
        db.execute("UPDATE sales_trials SET created_at='2026-11-10T23:59:59+00:00' WHERE batch_id=%s", (first['id'],))
    period = dict(start='2026-11-11', end='2026-11-11')
    result = analysis(settings, member['id'], 'sales', **period)
    data = result['data']
    assert data['covered_count'] == data['products'] == 1 and data['scope'] == 'own_batches'
    assert (data['trials'], data['trial_items'], data['adoption_records']) == (1, 1, 2)
    assert (data['active_records'], data['superseded_records'], data['void_records']) == (1, 0, 1)
    assert data['top'][0]['code'] == 'Q' and data['top'][0]['trial_batches'] == 1
    assert data['top'][0]['adoption_records'] == 2 and len(result['sources']) == 2
    admin = analysis(settings, actor['id'], 'sales', **period)['data']
    assert (admin['trials'], admin['adoption_records']) == (2, 3)
    empty = analysis(settings, member['id'], 'sales', start='2050-01-01')['data']
    assert not empty['top'] and empty['total'] == empty['trials'] == empty['adoption_records'] == 0
