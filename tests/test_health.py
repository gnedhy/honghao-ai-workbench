import os
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient

from api.main import JsonCompression, create_app
from api.postgres import transaction
from api.settings import Settings


def test_health_reports_database_schema_after_repeated_startup(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as first_client:
        first_response = first_client.get("/api/health")

    with TestClient(create_app(settings)) as restarted_client:
        restarted_response = restarted_client.get("/api/health")

    expected = {
        "status": "ok",
        "service": "honghao-ai-api",
        "api_version": "1.1.0",
        "environment": "test",
    }
    assert first_response.status_code == 200
    assert first_response.json() == expected
    assert restarted_response.status_code == 200
    assert restarted_response.json() == expected


def test_readiness_ignores_tables_dropped_by_later_migrations(tmp_path: Path) -> None:
    # 0058 建的 wecom_avatars 被 0062 删掉，不能再算作缺表；仍在用的表缺了照样未就绪。
    settings = Settings.from_data_dir(tmp_path / "data")
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/readiness").json()["checks"]["schema_versions"] == "ok"
        with transaction(os.environ["HONGHAO_TEST_MIGRATION_URL"], write=True) as connection:
            assert connection.execute("SELECT to_regclass('wecom_avatars')").fetchone()[0] is None
            connection.execute("DROP TABLE wecom_sync_runs")
        assert client.get("/api/readiness").json()["checks"]["schema_versions"] == "failed"


def test_readiness_reports_runtime_dependencies_and_detects_missing_database(
    tmp_path: Path,
) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")

    with TestClient(create_app(settings)) as client:
        ready = client.get("/api/readiness")
        with transaction(settings.database_url, write=True) as connection:
            connection.execute(
                "UPDATE schema_metadata SET value = 999 WHERE key = 'schema_version'"
            )
        unavailable = client.get("/api/readiness")
        alive = client.get("/api/health")

    assert ready.status_code == 200
    assert ready.json() == {
        "status": "ready",
        "checks": {
            "data_directory": "ok",
            "database": "ok",
            "database_environment": "ok",
            "application_role": "ok",
            "module_configuration": "ok",
            "runtime_startup": "ok",
            "schema_versions": "ok",
        },
    }
    assert unavailable.status_code == 503
    assert unavailable.json()["status"] == "not_ready"
    assert unavailable.json()["checks"]["database"] == "ok"
    assert unavailable.json()["checks"]["schema_versions"] == "failed"
    assert alive.status_code == 200
    assert alive.json() == {
        "status": "ok",
        "service": "honghao-ai-api",
        "api_version": "1.1.0",
        "environment": "test",
    }


def test_migration_mismatch_starts_degraded_and_reports_not_ready(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with TestClient(create_app(settings)):
        pass
    with transaction(settings.database_url, write=True) as connection:
        connection.execute(
            "UPDATE schema_metadata SET value = 999 WHERE key = 'schema_version'"
        )

    with TestClient(create_app(settings)) as client:
        health = client.get("/api/health")
        readiness = client.get("/api/readiness")
        protected = client.get("/api/modules")

    assert health.status_code == 200
    assert readiness.status_code == 503
    assert readiness.json()["checks"]["schema_versions"] == "failed"
    assert protected.status_code == 503


def test_missing_knowledge_view_blocks_startup_without_implicit_repair(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "missing-view")
    with transaction(os.environ["HONGHAO_TEST_MIGRATION_URL"], write=True) as connection:
        connection.execute("DROP VIEW knowledge_derived_index")
    with TestClient(create_app(settings)) as client:
        assert client.get("/api/readiness").status_code == 503
        assert client.get("/api/modules").status_code == 503
    with transaction(settings.database_url) as connection:
        assert connection.execute("SELECT to_regclass('public.knowledge_derived_index')").fetchone() == (None,)


def test_startup_failure_cannot_report_ready(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    with TestClient(create_app(settings)):
        pass

    marker = settings.data_dir / ".service.pid"
    marker.write_text(f"service:{os.getpid()}", encoding="ascii")
    try:
        with TestClient(create_app(settings)) as client:
            health = client.get("/api/health")
            readiness = client.get("/api/readiness")
            protected = client.get("/api/modules")
    finally:
        marker.unlink(missing_ok=True)

    assert health.status_code == 200
    assert readiness.status_code == 503
    assert readiness.json()["checks"]["runtime_startup"] == "failed"
    assert protected.status_code == 503


def test_static_files_are_compressed_and_kept_by_the_browser(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<main>AI小组</main>", encoding="utf-8")
    script = "window.ready = true;" * 500
    (dist / "assets" / "index-58xh28-o.js").write_text(script, encoding="utf-8")
    (dist / "assets" / "font-BkH0uJ1o.woff2").write_bytes(b"font")

    with TestClient(create_app(settings, static_dir=dist)) as client:
        asset = client.get("/assets/index-58xh28-o.js")
        plain = client.get("/assets/index-58xh28-o.js", headers={"Accept-Encoding": "identity"})
        font = client.get("/assets/font-BkH0uJ1o.woff2")
        home = client.get("/")
        unchanged = client.get("/", headers={"If-None-Match": home.headers["etag"]})
        stale = client.get("/assets/index-00000000.js")
        missing_style = client.get("/assets/index-00000000.css")
        (dist / "index.html").write_text("<main>AI小组 新版</main>", encoding="utf-8")
        updated = client.get("/", headers={"If-None-Match": home.headers["etag"]})

    assert asset.text == plain.text == script
    assert asset.headers["content-encoding"] == "gzip"
    assert int(asset.headers["content-length"]) < len(script) / 10
    assert "content-encoding" not in plain.headers
    assert asset.headers["etag"] != plain.headers["etag"]
    assert "immutable" in asset.headers["cache-control"] and "immutable" in font.headers["cache-control"]
    assert "content-encoding" not in font.headers
    # The page itself is checked every time, so nobody stays on an old release.
    assert home.headers["cache-control"] == "no-cache"
    # A page from an earlier release gets a script that refreshes it, never the HTML page in place of a script.
    assert stale.headers["content-type"].startswith("text/javascript") and "location.reload()" in stale.text
    assert stale.headers["cache-control"] == "no-store"
    assert missing_style.status_code == 404
    assert (unchanged.status_code, unchanged.content) == (304, b"")
    assert updated.status_code == 200 and "新版" in updated.text


def test_only_large_json_is_compressed() -> None:
    app = FastAPI()
    app.add_middleware(JsonCompression, minimum_size=1000)
    rows = [{"title": "示例会话"}] * 500

    @app.get("/rows")
    def large() -> list[dict]:
        return rows

    @app.get("/one")
    def small() -> dict:
        return rows[0]

    @app.get("/live")
    def live() -> StreamingResponse:
        return StreamingResponse(iter(["data: 1\n\n" * 500]), media_type="text/event-stream")

    with TestClient(app) as client:
        assert client.get("/rows").headers["content-encoding"] == "gzip"
        assert client.get("/rows").json() == rows
        for path in ("/one", "/live"):
            assert "content-encoding" not in client.get(path).headers
        assert "content-encoding" not in client.get("/rows", headers={"Accept-Encoding": "identity"}).headers


def test_production_app_serves_static_assets_and_spa_routes(tmp_path: Path) -> None:
    settings = Settings.from_data_dir(tmp_path / "data")
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<main>AI小组</main>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("window.ready = true", encoding="utf-8")

    with TestClient(create_app(settings, static_dir=dist)) as client:
        home = client.get("/")
        nested = client.get("/workbenches/procurement")
        asset = client.get("/assets/app.js")
        missing_api = client.get("/api/not-found")

    assert home.status_code == 200
    assert "AI小组" in home.text
    assert nested.status_code == 200
    assert "AI小组" in nested.text
    assert asset.text == "window.ready = true"
    assert missing_api.status_code == 401
