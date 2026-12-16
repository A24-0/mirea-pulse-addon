from threading import Event

from app import recommendations as rec

headers = {"X-API-Key": "demo-student"}
url = "/api/me/recommendations?subjects=SQL"


def test_pending_then_rag(client, catalog, monkeypatch):
    release = Event()
    calls = []

    def ask(path, **body):
        calls.append(path)
        if path == "embed":
            assert release.wait(5)
            return {"embeddings": [[1] + [0] * 1023]}
        return {"response": '{"event0":0}'}

    monkeypatch.setattr(rec, "ask", ask)
    rec.vector.cache_clear()
    rec.select_evidence.cache_clear()
    try:
        for _ in range(2):
            res = client.get(url, headers=headers)
            assert res.status_code == 200
            assert res.headers["X-RAG-Status"] == "pending"
            assert res.json()[0]["mode"] == "subjects"
        assert calls == ["embed"]
        release.set()
        for _ in range(2):
            res = client.get(url, headers=headers)
            assert "X-RAG-Status" not in res.headers
            assert res.json()[0]["mode"] == "rag"
        assert calls == ["embed", "embed", "generate"]
    finally:
        release.set()
        rec.vector.cache_clear()
        rec.select_evidence.cache_clear()


def test_batch_and_profile_change(client, catalog, monkeypatch):
    batches = []

    def ask(path, **body):
        if path == "generate":
            return {"response": '{"event0":0,"event1":0}'}
        inputs = body["input"]
        batches.append(inputs)
        size = len(inputs) if isinstance(inputs, tuple) else 1
        return {"embeddings": [[1] + [0] * 1023] * size}

    from sqlalchemy import text

    catalog.execute(text("INSERT INTO events SELECT 'other','Данные',description,organizer,source,registration,ends_at,subjects,NULL FROM events WHERE id='e'"))
    monkeypatch.setattr(rec, "ask", ask)
    rec.vector.cache_clear()
    rec.select_evidence.cache_clear()
    try:
        for interest in ("A", "B"):
            rows = client.get(url + "&interests=" + interest, headers=headers).json()
            assert len(rows) == 2 and all(r["mode"] == "rag" for r in rows)
        assert len(batches[0]) == 2
        assert batches[1:] == ["A, SQL", "B, SQL"]
    finally:
        rec.vector.cache_clear()
        rec.select_evidence.cache_clear()
