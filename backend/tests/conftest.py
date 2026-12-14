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


@pytest.fixture
def catalog(client):
    from sqlalchemy import text

    from app.db import connection
    from app.main import app

    db = app.dependency_overrides[connection]()
    db.execute(
        text(
            """INSERT INTO events VALUES ('e','Код','Проект','Вуз','https://example.org',NULL,now()+interval '1 day',ARRAY['SQL'],NULL)"""
        )
    )
    db.execute(text("""INSERT INTO stages VALUES ('e','1','Сдача',now()),('e','2','Финал',NULL)"""))
    return db
