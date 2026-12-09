"""Verify composed exploratory questions on the isolated, permission-scoped database."""
from dataclasses import replace
from decimal import Decimal
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from api import business_explore, business_tools
from api.database import WorkspaceAccessError
from api.identity import IdentityStore
from api.operations import _table_evidence
from api.postgres import transaction
from api.research import packed
from tests.helpers import TEST_ADMIN_PASSWORD
from tests.test_sales import adopt, prepared, sales


def read(settings, actor, scope, **options):
    query = business_explore.Query.model_validate({'scope': scope, **options})
    assert query.resource == 'explore'
    return business_explore.read(settings, actor['id'], query)


def test_discovery_and_recovery_describe_nested_exploration_only_for_opted_in_workbenches(monkeypatch):
    tool, = business_tools.definitions(False, ['research'], explore=True)
    arguments = tool['inputSchema']['properties']['arguments']
    assert arguments['additionalProperties'] is False
    assert arguments['properties']['group_by']['type'] == 'array'
    assert arguments['properties']['filters']['items']['required'] == ['field', 'op']
    assert 'catalog_source' not in tool['description'] and 'product_code' not in tool['description']
    mixed, = business_tools.definitions(True, ['research','crm'], explore=True)
    assert 'additionalProperties' not in mixed['inputSchema']['properties']['arguments']
    for scopes in (['research'], ['research','crm'], ['crm']):
        standard, = business_tools.definitions(True, scopes)
        assert 'explore' not in str(standard) and '隔离探索' not in str(standard)
    monkeypatch.setenv('HONGHAO_BUSINESS_EXPLORE', '1')
    request = {'scope':'research','resource':'analysis','aggregate':'avg','measure':'lines'}
    config = {'business_explore':True, 'business_scopes':['research']}
    for env, expects_help in [('test',True),('production',False)]:
        settings = SimpleNamespace(environment=env, database_environment='test')
        ok, message = business_tools.execute(SimpleNamespace(settings=settings), {}, config, 'business_query', request, 0)
        assert not ok and ('resource="explore"' in message) == expects_help
    unavailable = {'scope':'research', 'resource':'explore', 'arguments':{}}
    production = SimpleNamespace(settings=SimpleNamespace(environment='production', database_environment='production'))
    ok, message = business_tools.execute(production, {}, config, 'business_query', unavailable, 0)
    assert not ok and 'explore' not in message and '探索' not in message


def test_exploration_requires_opt_in_and_matching_test_database_and_rejects_unknown_fields(sales, monkeypatch):
    settings, _, _, admin = sales
    settings.module_modes['workbench'] = 'active'
    monkeypatch.delenv('HONGHAO_BUSINESS_EXPLORE', raising=False)
    assert not business_explore.enabled(settings)
    with pytest.raises(WorkspaceAccessError):
        read(settings, admin, 'sales')
    monkeypatch.setenv('HONGHAO_BUSINESS_EXPLORE', '1')
    assert business_explore.enabled(settings)
    for blocked in [replace(settings, environment='production'), replace(settings, database_environment='production'),
                    replace(settings, database_environment='acceptance')]:
        with pytest.raises(WorkspaceAccessError):
            read(blocked, admin, 'sales')
    settings.workbench_modes['sales'] = 'disabled'
    with pytest.raises(WorkspaceAccessError):
        read(settings, admin, 'sales')
    invalid = [
        {'scope': 'crm'}, {'scope': 'sales', 'sql': 'select 1'}, {'scope': 'research', 'actor': admin['id']},
        {'scope': 'research', 'group_by': ['formula']}, {'scope': 'research', 'group_by': ['owner', 'owner']},
        {'scope': 'procurement', 'aggregate': 'avg', 'measure': 'published_price'},
        {'scope': 'sales', 'limit': 21}, {'scope': 'sales', 'aggregate': 'min', 'measure': 'mode'},
        {'scope': 'sales', 'filters': [{'field': 'day', 'op': 'gte', 'value': '2026-02-30'}]},
        {'scope': 'research', 'filters': [{'field': 'owner', 'op': 'lte', 'value': '丙'}]},
        {'scope': 'research', 'filters': [{'field': 'status', 'op': 'eq', 'value': '在用'}]},
        {'scope': 'research', 'filters': [{'field': 'lines', 'op': 'eq', 'value': 'Infinity'}]},
    ]
    for args in invalid:
        with pytest.raises(ValidationError):
            business_explore.Query.model_validate(args)


def test_research_composes_numeric_threshold_and_owner_grouping_before_limit_and_revocation(sales, monkeypatch):
    settings, _, _, admin = sales
    monkeypatch.setenv('HONGHAO_BUSINESS_EXPLORE', '1')
    settings.module_modes['workbench'] = settings.workbench_modes['research'] = 'active'
    identities = IdentityStore(settings.database_url)
    reader = identities.create_user(username='explorer', display_name='研发读者', department='研发一部',
                                    password=TEST_ADMIN_PASSWORD, ai_enabled=True, scope_levels={'research': 2})
    with transaction(settings.database_url, write=True) as db:
        for i, (owner, lines) in enumerate([('甲', 3), ('甲', 5), ('乙', 4), ('乙', 1)]):
            key = f'recipe:explore{i}'
            row = dict(id=key, kind='recipe', name=f'产品{i}', department_id=reader['primary_department_id'],
                       department='研发一部', owner=owner, lines=[{}] * lines)
            db.execute("INSERT INTO research_formulas(id,formula,lifecycle,position,revision) VALUES(%s,%s,'active',0,1)",
                       (key, packed(row)))
    options = dict(group_by=['owner'], filters=[{'field': 'lines', 'op': 'gte', 'value': 3}], limit=1)
    first = read(settings, reader, 'research', **options)
    assert first['source'].endswith('/research/pages/products')
    data = first['data']
    assert data['classification'] == 'exploratory'
    assert (data['total'], data['covered_count'], data['group_count']) == (3, 3, 2)
    assert data['groups'] == [dict(dimensions={'owner': '甲'}, matched_count=2, contributing_count=2, value=2)]
    assert first['data_version'] == read(settings, reader, 'research', **options)['data_version']
    assert read(settings, reader, 'research')['data']['covered_count'] == 4
    assert read(settings, admin, 'research')['data']['covered_count'] > 4
    with pytest.raises(WorkspaceAccessError):
        read(settings, reader, 'research', filters=[{'field': 'department', 'op': 'eq', 'value': '研发五部'}])
    with pytest.raises(WorkspaceAccessError):
        read(settings, reader, 'sales')
    identities.update_user(reader['id'], scope_levels={})
    with pytest.raises(WorkspaceAccessError):
        read(settings, reader, 'research', **options)


def test_procurement_average_uses_formal_prices_one_unit_and_counts_null_inputs(sales, monkeypatch):
    settings, _, _, admin = sales
    monkeypatch.setenv('HONGHAO_BUSINESS_EXPLORE', '1')
    settings.module_modes['workbench'] = 'active'
    rows = [('A', 'kg', '0'), ('B', 'kg', '4.125'), ('C', 'kg', None), ('D', '箱', '999'), ('E(停用)', 'kg', '100')]
    with transaction(settings.database_url, write=True) as db:
        db.execute("""INSERT INTO procurement_price_batches(id,version,published_by,published_at,item_count,price_date)
                   VALUES('v1',1,%s,'2026-10-05',%s,'2026-10-05')""", (admin['id'], len(rows)))
        for key, unit, formal in rows:
            db.execute("""INSERT INTO procurement_materials(id,code,name,unit,latest_price,inventory_price,updated_at)
                       VALUES(%s,%s,%s,%s,'1234','1','2026-10-05')""", (key, key, key, unit))
            db.execute("""INSERT INTO procurement_price_batch_items(batch_id,material_id,code,name,unit,latest_price)
                       VALUES('v1',%s,%s,%s,%s,%s)""", (key, key, key, unit, formal))
    with transaction(settings.database_url) as db:
        before = _table_evidence(db)
    result = read(settings, admin, 'procurement', group_by=['catalog_source'], aggregate='avg',
                  measure='published_price', filters=[{'field': 'unit', 'op': 'eq', 'value': 'kg'},
                                                     {'field': 'inventory_price', 'op': 'is_present'}])['data']
    assert result['covered_count'] == 3 and result['formal_period']['version'] == 1
    group, = result['groups']
    assert (group['matched_count'], group['contributing_count']) == (3, 2)
    assert Decimal(group['value']) == Decimal('2.0625')
    with transaction(settings.database_url) as db:
        assert _table_evidence(db) == before


def test_sales_filters_visible_versions_by_date_and_groups_by_month_and_mode(sales, monkeypatch):
    settings, _, _, admin = sales
    settings.module_modes['workbench'] = 'active'
    monkeypatch.setenv('HONGHAO_BUSINESS_EXPLORE', '1')
    member = IdentityStore(settings.database_url).create_user(
        username='quote-owner', display_name='业务员', department=None, password=TEST_ADMIN_PASSWORD,
        ai_enabled=True, scope_levels={'sales': 4})
    own = (*sales[:3], member)
    first = adopt(own, prepared(own))
    older = adopt(own, prepared(own))
    other = adopt(sales, prepared(sales))
    with transaction(settings.database_url, write=True) as db:
        for key, day in [(first['id'], '2026-11-11'), (older['id'], '2026-10-31'), (other['id'], '2026-11-11')]:
            db.execute('UPDATE sales_records SET created_at=%s WHERE batch_id=%s', (day + 'T23:59:59+00:00', key))
    options = dict(group_by=['month', 'mode'], filters=[{'field': 'day', 'op': 'gte', 'value': '2026-11-11'},
                                                        {'field': 'day', 'op': 'lte', 'value': '2026-11-11'}])
    data = read(settings, member, 'sales', **options)['data']
    assert data['visibility'] == 'own_batches' and data['covered_count'] == 1
    assert data['groups'][0]['dimensions'] == {'month': '2026-11', 'mode': 'domestic_direct'}
    assert read(settings, admin, 'sales', **options)['data']['covered_count'] == 2
    assert read(settings, member, 'sales', group_by=['day'], **{'filters': options['filters']})[
        'data']['groups'][0]['dimensions']['day'] == '2026-11-11'
    empty = read(settings, member, 'sales', group_by=['status'],
                 filters=[{'field': 'product_code', 'op': 'eq', 'value': "客户的'原样值"}])['data']
    assert (empty['covered_count'], empty['group_count'], empty['groups']) == (0, 0, [])
