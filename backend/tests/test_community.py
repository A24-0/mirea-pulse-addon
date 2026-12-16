from datetime import datetime, timedelta, timezone

from sqlalchemy import text

from app import community

one = {"X-API-Key": "demo-student"}
two = {"X-API-Key": "two"}
three = {"X-API-Key": "three"}
path = "/api/community/e/room"
join = "/api/events/e/participation"


def test_workspace(client, catalog, monkeypatch):
    monkeypatch.setenv("PULSE_USERS", "student:two:two,student:three:three")
    assert client.get(path, headers=one).status_code == 403
    for headers in (one, two, three):
        assert client.post(join, headers=headers).status_code == 200

    def send(headers, action, **kw):
        return client.post(path, headers=headers, json=dict(action=action, **kw))

    def read(headers):
        return client.get(path, headers=headers).json()

    assert send(one, "create", title="Сборная").is_success
    assert send(one, "message", body="Всем").is_success
    assert send(one, "message", body="Команде", private=True).is_success
    assert [r["body"] for r in read(two)["messages"]] == ["Всем"]
    assert send(two, "join", target=read(one)["team"]).is_success
    assert len(read(two)["messages"]) == 2
    due = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
    args = dict(title="План", stage="1", due=due)
    assert send(one, "task", assignee="two", **args).status_code == 422
    catalog.execute(text("UPDATE stages SET due_at=now()+interval '12 hours' WHERE id='1'"))
    assert send(one, "task", assignee="three", **args).status_code == 422
    assert send(one, "task", assignee="two", **args).is_success
    item = read(two)["tasks"][0]["id"]
    mine = "/api/community/my-tasks"
    assert client.get(mine, headers=two).json()[0]["id"] == item
    assert client.get(mine, headers=one).json() == []
    assert send(three, "create", title="Другие").is_success
    assert not read(three)["tasks"]
    assert send(three, "remove", target=item).status_code == 404
    assert send(two, "toggle", target=item, done=True).is_success
    assert read(one)["tasks"][0]["done"]
    assert client.get(mine, headers=two).json() == []
    assert client.delete(join, headers=two).is_success
    assert client.get(path, headers=two).status_code == 403
    assert len(read(one)["members"]) == 1
    assert send(one, "task", target=item, assignee="demo-student", **args).is_success
    assert read(one)["tasks"][0]["assignee"] == "demo-student"
    assert send(one, "leave").is_success
    assert not read(one)["team"]


def test_cohort(client, catalog, monkeypatch):
    def profile(token, *args, **kw):
        return dict(id=token, displayName=token, groupTitle={
            "demo-student":"ЭФБО-13-24", "two":"ЭФБО-17-24", "three":"ЭФБО-13-23"
        }[token], authSource="mirea")

    monkeypatch.setattr(community, "identity", profile)
    for headers in (one, two, three):
        assert client.post(join, headers=headers).is_success
    catalog.execute(text("""INSERT INTO certificates(student,event_id,content,mime,status,points)
        SELECT student,event_id,'x','application/pdf','approved',5 FROM participation"""))
    def results():
        return client.get("/api/community/rating", headers=one).json()["rows"]
    assert [r["place"] for r in results()] == [1,1]
    catalog.execute(text("UPDATE certificates SET status='pending' WHERE student='two'"))
    assert [r["score"] for r in results()] == [5]


def test_demo_board(client, catalog, monkeypatch):
    monkeypatch.setattr(community, "identity", lambda *a, **k: dict(
        id="demo", groupTitle="ЭФБО-13-24", authSource="demo"))
    data = client.get("/api/community/rating", headers=one).json()
    assert data["demo"]
    assert [r["place"] for r in data["rows"]] == [1, 2, 3, 3, 5]
    assert data["rows"][0]["results"] == 3


def test_files_and_event_task(client, catalog, monkeypatch):
    monkeypatch.setenv("PULSE_USERS", "student:two:two")
    for h in [one, two]:
        assert client.post(join, headers=h).is_success
    assert client.post(path, headers=one, json=dict(action="create", title="Тест")).is_success
    due = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    assert client.post(path, headers=one, json=dict(action="task", title="Проверка", due=due,
                                                    assignee="demo-student")).is_success
    url = path + "/files"
    for private in [True, False]:
        r = client.post(url, headers=one, data={"private": str(private)},
                        files={"file": ("отчёт.txt", b"test")})
        assert r.status_code == 201
        key = url + "/" + str(r.json()["id"])
        assert client.get(key, headers=one).content == b"test"
        assert client.get(key, headers=two).status_code == (404 if private else 200)
    assert client.get(path, headers=one).json()["tasks"][0]["stage"] == "Всё мероприятие"
