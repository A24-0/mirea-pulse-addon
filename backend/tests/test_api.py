def test_health(client):
    assert client.get("/health").json() == {"ok": True}


def test_catalog(client, catalog):
    assert client.get("/api/events?subject=SQL").json()[0]["id"] == "e"
    assert client.get("/api/events?subject=Other").json() == []
    assert client.get("/api/events/e").json()["stages"][1]["dueAt"] is None
    assert client.get("/api/events/unknown").status_code == 404
