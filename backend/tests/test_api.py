def test_health(client):
    assert client.get("/health").json() == {"ok": True}


def test_catalog(client, catalog):
    assert client.get("/api/events?subject=SQL").json()[0]["id"] == "e"
    assert client.get("/api/events?subject=Other").json() == []
    assert client.get("/api/events/e").json()["stages"][1]["dueAt"] is None
    assert client.get("/api/events/unknown").status_code == 404


student = {"X-API-Key": "demo-student"}
staff = {"X-API-Key": "demo-staff"}
join = "/api/events/e/participation"


def test_join(client, catalog):
    assert client.post(join, headers=staff).status_code == 403
    for created in [True, False]:
        assert client.post(join, headers=student).json()["created"] is created
    url = "/api/staff/notifications"
    assert client.get(url, headers=student).status_code == 403
    assert len(client.get(url, headers=staff).json()) == 1


def test_reschedule(client, catalog):
    from sqlalchemy import text

    def calendar():
        return client.get("/api/me/milestones", headers=student).json()

    assert calendar() == []
    client.post(join, headers=student)
    (before,) = calendar()
    catalog.execute(text("UPDATE stages SET due_at=due_at+interval '1 day'"))
    (after,) = calendar()
    assert after["dueAt"] != before["dueAt"]
    assert after == {**before, "dueAt": after["dueAt"]}
    catalog.execute(text("UPDATE stages SET due_at=NULL"))
    assert calendar() == []


def test_import(client, catalog):
    import json
    from pathlib import Path

    from app.import_events import Event, sync

    item = Event.model_validate(json.loads(Path("demo.json").read_text())[0])
    sync(catalog, item)
    item.stages[0].title = "Новый срок"
    sync(catalog, item)
    stages = client.get("/api/events/data-lab").json()["stages"]
    assert len(stages) == 2 and stages[0]["title"] == "Новый срок"


def test_recommendations(client, catalog, monkeypatch):
    import httpx

    from app import recommendations as rec

    url = "/api/me/recommendations?direction=IT&subjects=SQL"
    monkeypatch.setattr(rec, "vector", lambda s: str([1] + [0] * 1023))
    monkeypatch.setattr(rec, "explain", lambda p, r: p + " " + r["title"])
    result = client.get(url, headers=student).json()
    assert result[0]["reason"] == "IT, SQL Код"
    monkeypatch.setattr(rec, "vector", lambda s: str([-1] + [0] * 1023))
    assert client.get(url, headers=student).json() == []

    def offline(s):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(rec, "vector", offline)
    assert client.get(url, headers=student).status_code == 503


def upload(client, data=b"%PDF-1.4"):
    return client.post(
        "/api/events/e/certificates",
        headers=student,
        files={"file": ("cert.pdf", data, "application/pdf")},
    )


def finish(client, catalog):
    from sqlalchemy import text

    client.post(join, headers=student)
    catalog.execute(text("UPDATE events SET ends_at=now() WHERE id='e'"))


def test_upload(client, catalog):
    assert upload(client).status_code == 403
    client.post(join, headers=student)
    assert upload(client).status_code == 409
    finish(client, catalog)
    assert upload(client, b"bad").status_code == 415
    assert upload(client, b"x" * 5242881).status_code == 413
    assert upload(client).status_code == 201
    assert upload(client).status_code == 409
    assert client.get("/api/me/certificates", headers=student).json()[0]["status"] == "pending"


def test_review(client, catalog, monkeypatch):
    finish(client, catalog)
    key = upload(client).json()["id"]
    url = "/api/staff/certificates"
    assert client.get(url, headers=staff).json()[0]["subjects"] == ["SQL"]
    item = f"{url}/{key}"
    assert client.get(item + "/file", headers=student).status_code == 403
    assert client.get(item + "/file", headers=staff).content == b"%PDF-1.4"
    monkeypatch.setenv("PULSE_DEFAULT_POINTS", "5")
    response = {"status": "approved", "result": "Зачтено"}
    for status in [200, 409]:
        assert client.post(item + "/decision", headers=staff, json=response).status_code == status
    assert client.get(url, headers=staff).json() == []
    assert client.get("/api/me/certificates", headers=student).json()[0]["points"] == 5
    monkeypatch.setenv("PULSE_USERS", "student:other:abc")
    assert client.get("/api/me/certificates", headers={"X-API-Key": "abc"}).json() == []


def test_rejection(client, catalog):
    finish(client, catalog)
    key = upload(client).json()["id"]
    url = f"/api/staff/certificates/{key}/decision"
    data = {"status": "rejected", "result": "Нет подписи"}
    assert client.post(url, headers=staff, json={**data, "points": 1}).status_code == 422
    assert client.post(url, headers=staff, json=data).json()["points"] == 0
    assert client.get("/api/me/certificates", headers=student).json()[0]["result"] == "Нет подписи"
