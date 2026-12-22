"""Real PostgreSQL tests. Only the explicit local test database may be reset."""
import os
import re
from contextlib import ExitStack
from urllib.parse import quote, urlsplit, urlunsplit
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict

from api import postgres


@pytest.fixture
def tmp_path(tmp_path_factory):
    # Keep nested native contexts and snapshot copies below Windows MAX_PATH inside the project.
    return tmp_path_factory.mktemp('t')


@pytest.fixture(autouse=True)
def no_title_request(monkeypatch):
    # 标题在后台另发请求；只有标题用例恢复它，其余用例按固定的正文请求次数核对
    from api import codex_runtime
    monkeypatch.setattr(codex_runtime.CodexRuntime, '_title_request', lambda *args: None)


def redact_test_credentials(text):
    for variable in ('HONGHAO_TEST_DATABASE_URL', 'HONGHAO_TEST_MIGRATION_URL', 'HONGHAO_TEST_CLUSTER_URL'):
        try:
            password = conninfo_to_dict(os.environ.get(variable, '')).get('password')
        except psycopg.Error:
            continue
        if password:
            text = text.replace(password, '[redacted]').replace(quote(password, safe=''), '[redacted]')
    return re.sub(r"(?i)(honghao_session=)[^\s'\";]+", r'\1[redacted]', text)


class TestDatabaseURL(str):
    def __repr__(self):
        # Redact before pytest truncates long fixture representations mid-password.
        return repr(redact_test_credentials(str(self)))


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    report = outcome.get_result()
    if report.longrepr:
        report.longrepr = redact_test_credentials(str(report.longrepr))
    report.sections = [(name, redact_test_credentials(text)) for name, text in report.sections]


def _test_target(variable, user):
    value = os.environ.get(variable, "")
    try:
        parts = conninfo_to_dict(postgres.database_url(value))
        assert parts.get("host") == "127.0.0.1" and parts.get("dbname") == "honghao_test"
        assert parts.get("user") == user
    except (AssertionError, ValueError, psycopg.Error):
        raise pytest.UsageError(f"{variable} must explicitly select the dedicated local test account") from None
    return TestDatabaseURL(value)


def _grant_app(connection):
    connection.execute("GRANT USAGE ON SCHEMA public, honghao_meta TO honghao_test_app")
    connection.execute("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO honghao_test_app")
    connection.execute("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO honghao_test_app")
    connection.execute("GRANT SELECT ON ALL TABLES IN SCHEMA honghao_meta TO honghao_test_app")
    connection.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO honghao_test_app")
    connection.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO honghao_test_app")
    connection.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")


@pytest.fixture(scope="session")
def pg_targets():
    app = _test_target("HONGHAO_TEST_DATABASE_URL", "honghao_test_app")
    migration = _test_target("HONGHAO_TEST_MIGRATION_URL", "honghao_test_migration")
    # Serialize complete test runs: independent pytest processes must not reset each other's data.
    with postgres.connect(migration) as run_lock:
        run_lock.execute("SELECT pg_advisory_lock(%s)", (postgres.WRITE_LOCK + 1,))
        postgres.migrate(migration, "test")
        yield app, migration


@pytest.fixture(autouse=True)
def isolated_postgres(pg_targets, pg_setup_pools, monkeypatch):
    app, migration = pg_targets
    for url, pool in pg_setup_pools.items():
        monkeypatch.setitem(postgres._POOLS, url, pool)
    with postgres.transaction(migration, write=True) as connection:
        postgres._check_environment(connection, "test")
        connection.execute("DROP SCHEMA public CASCADE")
        connection.execute("CREATE SCHEMA public")
        connection.execute("DELETE FROM honghao_meta.read_versions WHERE table_name IN ('research_event_revisions','procurement_batch_revisions')")
        for _, _, _, content in postgres._migration_files()[1:]:
            connection.execute(content)
        _grant_app(connection)
    monkeypatch.setenv("HONGHAO_DATABASE_URL", app)
    monkeypatch.setenv("HONGHAO_DATABASE_ENVIRONMENT", "test")
    yield


@pytest.fixture(scope='session')
def pg_setup_pools(pg_targets):
    # Fixture setup runs before the service pool exists; bound these connections too on Windows.
    with ExitStack() as stack:
        pools = {url: stack.enter_context(postgres.ConnectionPool(
            url, kwargs={**postgres._CONNECTION_OPTIONS, 'prepare_threshold': None},
            min_size=0, max_size=2, timeout=5, open=False, reset=postgres._reset_connection,
        )) for url in pg_targets}
        yield pools


@pytest.fixture
def second_pg(pg_targets):
    """A generated database for restore/isolation tests; never an existing database."""
    admin = os.environ.get("HONGHAO_TEST_CLUSTER_URL", "")
    try:
        parts = conninfo_to_dict(postgres.database_url(admin))
        assert parts.get("host") == "127.0.0.1" and parts.get("dbname") == "postgres"
        assert parts.get("user") == "honghao_cluster_admin"
    except (ValueError, AssertionError, psycopg.Error):
        raise pytest.UsageError("Restore tests need an explicitly supplied local test database creator") from None
    name = "honghao_test_restore_" + uuid4().hex
    def target(url):
        parts = urlsplit(url)
        return TestDatabaseURL(urlunsplit(parts._replace(path="/" + name)))
    app, migration = map(target, pg_targets)
    # Administrative CREATE/DROP can wait for a checkpoint. Keep the business
    # connection's 30-second deadline on runtime queries, not test maintenance.
    with psycopg.connect(admin, autocommit=True, connect_timeout=5,
                         options="-c statement_timeout=0 -c lock_timeout=10000") as connection:
        connection.execute(sql.SQL("CREATE DATABASE {} OWNER honghao_test_migration TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'").format(sql.Identifier(name)))
        connection.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(sql.Identifier(name)))
        connection.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO honghao_test_app").format(sql.Identifier(name)))
    try:
        postgres.migrate(migration, "test")
        with postgres.transaction(migration, write=True) as connection:
            _grant_app(connection)
        yield {"url": app, "migration_url": migration, "environment": "test"}
    finally:
        # name is generated here; no user-controlled or pre-existing database can reach DROP.
        with psycopg.connect(admin, autocommit=True, connect_timeout=5,
                             options="-c statement_timeout=0 -c lock_timeout=10000") as connection:
            # Native DROP waits for closed test connections and stops autovacuum;
            # FORCE adds unnecessary cross-role signal checks and hides leaked clients.
            connection.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))
