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
