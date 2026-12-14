import httpx
from sqlalchemy import text

from app import recommendations as rec

student = {"X-API-Key": "demo-student"}
staff = {"X-API-Key": "demo-staff"}
url = "/api/events/e/participation"


def test_cancel_is_scoped(client, catalog, monkeypatch):
    monkeypatch.setenv("PULSE_USERS", "student:other:other")
    other = {"X-API-Key": "other"}
    for person in (student, other):
        assert client.post(url, headers=person).json()["created"]
    assert client.delete(url, headers=staff).status_code == 403
    for result in (True, False):
        assert client.delete(url, headers=student).json()["cancelled"] is result
    for path in ["/api/me/participations", "/api/me/milestones"]:
        assert not client.get(path, headers=student).json()
        assert len(client.get(path, headers=other).json()) == 1
    assert len(client.get("/api/staff/notifications", headers=staff).json()) == 1
    assert client.post(url, headers=student).json()["created"]
    catalog.execute(text("UPDATE events SET ends_at=now()"))
    assert client.delete(url, headers=student).status_code == 409


def test_generation_is_bounded(client, catalog, monkeypatch):
    monkeypatch.setattr(rec, "vector", lambda s: str([1] + [0] * 1023))
    for answer in ["Alibaba Cloud", "[900]", "[-1]", "[0]"]:
        rec.select_evidence.cache_clear()
        monkeypatch.setattr(rec, "ask", lambda *a, **kw: {"response": answer})
        result = client.get(
            "/api/me/recommendations?direction=IT&subjects=SQL", headers=student
        ).json()[0]
        assert result["reason"] == "Мероприятие связано с вашей дисциплиной «SQL»."
        assert result["mode"] == ("rag" if answer == "[0]" else "vector")
    rec.select_evidence.cache_clear()


def test_offline(client, catalog, monkeypatch):
    def offline(s):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr(rec, "vector", offline)
    path = "/api/me/recommendations?direction=IT"
    assert client.get(path, headers=student).json() == []
    assert client.get(path + "&subjects=SQL", headers=student).json()[0]["mode"] == "subjects"


def test_office_access(client, catalog):
    assert client.get("/api/staff/certificates", headers=student).status_code == 403
    assert client.get("/api/me/participations", headers=staff).status_code == 403
    assert client.post(url).status_code == 403


def test_shared_profile(client, catalog, monkeypatch):
    monkeypatch.setenv("PULSE_AUTH_ORIGIN", "http://profiles")
    profile = {"id": "first", "role": "student"}

    def get_profile(url, **kwargs):
        assert url == "http://profiles/api/auth/me"
        return httpx.Response(200, json={"user": profile}, request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", get_profile)
    headers = {"Authorization": "Bearer test"}
    assert client.get("/api/staff/certificates", headers=staff).status_code == 401
    assert client.post(url, headers=headers).json()["created"]
    assert client.get("/api/staff/certificates", headers=headers).status_code == 403
    profile.update(id="second", role="starosta")
    assert "e" not in client.get("/api/me/participations", headers=headers).json()
    profile.update(id="office", role="officer")
    assert client.get("/api/staff/certificates", headers=headers).status_code == 200
    assert client.post(url, headers=headers).status_code == 403
