import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

url = os.environ["TEST_DATABASE_URL"]
if not make_url(url).database.endswith("_test"):
    raise RuntimeError("Нужна отдельная БД с суффиксом _test")
os.environ["DATABASE_URL"] = url


@pytest.fixture
def client(monkeypatch, tmp_path):
    from app.db import connection, engine
    from app.main import app

    monkeypatch.setenv("PULSE_DEMO", "1")
    monkeypatch.setenv("FILE_ROOT", str(tmp_path))
    with engine.connect() as conn, conn.begin() as tx:
        app.dependency_overrides[connection] = lambda: conn
        try:
            with TestClient(app) as c:
                yield c
        finally:
            app.dependency_overrides.clear()
            tx.rollback()
