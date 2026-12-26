"""本目录为纯内存/本地 mock HTTP 原型测试，不触碰根 conftest 的 PostgreSQL 隔离库夹具。"""
import pytest


@pytest.fixture(autouse=True)
def isolated_postgres():
    yield
