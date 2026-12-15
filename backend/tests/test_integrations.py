import httpx
import pytest
from sqlalchemy import text

from app.points_export import approved
from app.sources import load_feed, sync


def test_feed(catalog, monkeypatch):
    url = "https://org.test/events"
    item = dict(id="one", title="Тур", organizer="Вуз", description="Тест", subjects=["SQL"],
                ends_at="2027-01-03T00:00:00Z", source=url,
                stages=[dict(id="final", title="Финал", due_at="2027-01-01T12:00:00Z")])
    data = [item]
    def stream(*args, **kwargs):
        return httpx.Client(transport=httpx.MockTransport(
            lambda req: httpx.Response(200, json=data))).stream(*args, **kwargs)
    monkeypatch.setattr(httpx, "stream", stream)
    for day in (1, 2):
        item["stages"][0]["due_at"] = f"2027-01-0{day}T12:00:00Z"
        sync(catalog, load_feed("uni", url)[0])
    assert catalog.execute(text("select due_at from stages where event_id='feed-uni-one'")).one()[0].day == 2
    data.append(item)
    with pytest.raises(ValueError):
        load_feed("uni", url)


def test_points_export(catalog):
    catalog.execute(text("insert into participation values('s','e',now())"))
    catalog.execute(text("insert into community_profiles values('s','A','demo:x')"))
    catalog.execute(text("""insert into certificates(student,event_id,content,mime,status,points,reviewed_at)
        values('s','e','x','application/pdf','approved',5,now())"""))
    assert not list(approved(catalog))
    catalog.execute(text("update events set source='https://org.test/e' where id='e'"))
    assert not list(approved(catalog))
    catalog.execute(text("update community_profiles set cohort='live:x' where student='s'"))
    rows = list(approved(catalog))
    assert rows == list(approved(catalog)) and rows[0]["points"] == 5
    catalog.execute(text("update certificates set status='rejected' where student='s'"))
    assert not list(approved(catalog))
