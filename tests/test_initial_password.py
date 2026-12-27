
import pytest
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from api.cli import main as cli
from api.identity import IdentityStore, LoginRefused, _hash_password
from api.main import create_app
from api.postgres import transaction
from api.settings import Settings
from tests.helpers import TEST_ADMIN_PASSWORD, authenticated_client


def test_initial_password_defaults_and_reset(tmp_path):
    settings = Settings.from_data_dir(tmp_path)
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        admin = client.get('/api/me').json()
        for name, fields in [('default', {}), ('explicit', {'password': '123456'})]:
            response = client.post('/api/users', json={'username': name, 'display_name': name, **fields})
            assert response.status_code == 201
            with pytest.raises(LoginRefused, match='new_password'):
                store.login(name, '123456', 3600)
        assert client.post('/api/users', json={'username': 'bad', 'display_name': 'bad', 'password': '654321'}).status_code == 422
        user = store.create_user(username='reset', display_name='Reset', department='采购部', password='Old-Password-2026', scope_levels={'airesults': 3})
        store.login('reset', 'Old-Password-2026', 3600)
        before = store.get_user(user['id'])
        with transaction(settings.database_url) as db:
            admin_before = db.execute('SELECT * FROM identity_users WHERE id=%s', (admin['id'],)).fetchone()
            sessions = db.execute('SELECT * FROM identity_sessions WHERE user_id=%s', (admin['id'],)).fetchall()
        with pytest.raises(ValueError):
            store.reset_initial_passwords(actor_id=admin['id'], user_ids=[user['id'], 'missing'])
        assert store.login('reset', 'Old-Password-2026', 3600)
        with pytest.raises(ValueError):
            store.reset_initial_passwords(actor_id=admin['id'], user_ids=[admin['id']])
        with pytest.raises(PermissionError):
            store.reset_initial_passwords(actor_id=user['id'], user_ids=[admin['id']])
        assert store.reset_initial_passwords(actor_id=admin['id'], user_ids=[user['id']]) == 1
        assert store.get_user(user['id']) == before
        with transaction(settings.database_url) as db:
            assert db.execute('SELECT * FROM identity_users WHERE id=%s', (admin['id'],)).fetchone() == admin_before
            assert db.execute('SELECT * FROM identity_sessions WHERE user_id=%s', (admin['id'],)).fetchall() == sessions
            assert not db.execute('SELECT * FROM identity_sessions WHERE user_id=%s', (user['id'],)).fetchall()
            salt, hashed = db.execute('SELECT password_salt,password_hash FROM identity_users WHERE id=%s', (user['id'],)).fetchone()
            assert _hash_password('123456', salt) == hashed
        assert client.get('/api/me').status_code == 200
        assert store.change_password(user['id'], '', '123456', '', '') == 'invalid'


def test_temporary_password_only_sets_a_new_one(tmp_path):
    settings = Settings.from_data_dir(tmp_path)
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        assert client.post('/api/users', json={'username': 'fresh', 'display_name': '新同事'}).status_code == 201
        client.post('/api/logout')
        send = lambda **extra: client.post('/api/login', json={'username': 'fresh', 'password': '123456', **extra})
        # 没设新密码之前不建立会话。
        assert send().status_code == 428
        assert client.get('/api/me').status_code == 401
        assert send(new_password='short').status_code == 422
        assert client.get('/api/me').status_code == 401
        assert send(new_password='Fresh-Password-2026').status_code == 200
        assert client.get('/api/me').json()['username'] == 'fresh'
        assert send().status_code == 401
        assert store.login('fresh', 'Fresh-Password-2026', 300)
        # 平时登录不能顺带改密码。
        assert client.post('/api/login', json={'username': 'fresh', 'password': 'Fresh-Password-2026', 'new_password': 'Another-Password-2026'}).status_code == 422


def test_repeated_wrong_passwords_pause_password_login(tmp_path):
    settings = Settings.from_data_dir(tmp_path)
    with authenticated_client(settings) as client:
        store = IdentityStore(settings.database_url)
        user = store.create_user(username='guess', display_name='同事', department=None, password='Right-Password-2026')
        send = lambda password: client.post('/api/login', json={'username': 'guess', 'password': password}).status_code
        assert [send(f'wrong-{n}') for n in range(4)] == [401] * 4
        assert send('Right-Password-2026') == 200
        assert send('wrong-4') == 401
        assert send('Right-Password-2026') == 429
        assert send('wrong') == 429
        # 不影响从企业微信建立的会话，也不影响别人。
        assert store.create_session(user['id'], 300)
        assert store.login('test-admin', TEST_ADMIN_PASSWORD, 300)
        with transaction(settings.database_url, write=True) as db:
            db.execute('UPDATE identity_password_failures SET attempted_at=%s WHERE user_id=%s', ((datetime.now(UTC) - timedelta(minutes=16)).isoformat(), user['id']))
        assert send('Right-Password-2026') == 200
        assert client.get('/openapi.json').headers['content-type'].split(';')[0] != 'application/json' or client.get('/openapi.json').status_code == 404


def test_owner_issues_a_temporary_password(tmp_path):
    settings = Settings.from_data_dir(tmp_path)
    with authenticated_client(settings) as owner, TestClient(create_app(settings)) as other:
        store = IdentityStore(settings.database_url)
        password = 'Second-Admin-Password-2026'
        me = owner.get('/api/me').json()
        second = store.create_user(username='second', display_name='管理员乙', department=None, password=password, is_system_admin=True)
        issue = lambda client, user: client.post(f"/api/users/{user['id']}/temporary-password")
        login = lambda value, **extra: other.post('/api/login', json={'username': 'second', 'password': value, **extra}).status_code
        assert login(password) == 200
        # 其他管理员不能重设任何人的密码，主管理员也不在这里重设自己的。
        assert issue(other, me).status_code == issue(other, second).status_code == 403
        assert issue(owner, me).status_code == 422
        for n in range(5):
            login(f'wrong-{n}')
        response = issue(owner, second)
        assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
        temporary = response.json()['temporary_password']
        assert other.get('/api/me').status_code == 401  # 已有的登录退出
        assert login(password) == 401
        assert login(temporary) == 428  # 之前输错的次数一并清掉
        with transaction(settings.database_url, write=True) as db:
            db.execute('UPDATE identity_users SET temporary_password_expires_at=%s WHERE id=%s', ((datetime.now(UTC) - timedelta(minutes=1)).isoformat(), second['id']))
        assert login(temporary) == login(temporary, new_password='Renewed-Password-2026') == 403
        temporary = issue(owner, second).json()['temporary_password']
        assert login(temporary, new_password='Renewed-Password-2026') == 200
        assert login('Renewed-Password-2026') == 200
        assert owner.patch(f"/api/users/{second['id']}", json={'is_active': False}).status_code == 200
        assert issue(owner, second).status_code == 409


def test_reset_password_command(tmp_path, capsys):
    settings = Settings.from_data_dir(tmp_path)
    with authenticated_client(settings) as client:
        assert cli(['reset-password', 'nobody'], settings=settings) == 1
        assert cli(['reset-password', 'test-admin'], settings=settings) == 0
        temporary = capsys.readouterr().out.split('临时密码：')[1].split()[0]
        assert client.get('/api/me').status_code == 401
        assert client.post('/api/login', json={'username': 'test-admin', 'password': temporary}).status_code == 428
