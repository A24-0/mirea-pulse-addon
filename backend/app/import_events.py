import sys
from pathlib import Path

from pydantic import AwareDatetime, BaseModel, Field, HttpUrl, TypeAdapter
from sqlalchemy import text

from .db import engine


class Stage(BaseModel):
    id: str
    title: str
    due_at: AwareDatetime | None = None


class Event(BaseModel):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]+$")
    title: str
    description: str
    organizer: str
    source: HttpUrl
    registration: HttpUrl | None = None
    ends_at: AwareDatetime
    subjects: list[str]
    stages: list[Stage]


def sync(db, event):
    data = event.model_dump(exclude={"stages"})
    data.update(
        source=str(event.source),
        registration=str(event.registration) if event.registration else None,
    )
    db.execute(
        text("""
        INSERT INTO events(id,title,description,organizer,source,registration,ends_at,subjects)
        VALUES (:id,:title,:description,:organizer,:source,:registration,:ends_at,:subjects)
        ON CONFLICT(id) DO UPDATE SET title=:title,description=:description,organizer=:organizer,
        source=:source, registration=:registration, ends_at=:ends_at,subjects=:subjects, embedding=NULL
    """),
        data,
    )
    db.execute(text("DELETE FROM stages WHERE event_id=:id"), data)
    for stage in event.stages:
        db.execute(
            text("INSERT INTO stages VALUES (:event,:id,:title,:due_at)"),
            dict(event=event.id, **stage.model_dump()),
        )


if __name__ == "__main__":
    items = TypeAdapter(list[Event]).validate_json(Path(sys.argv[1]).read_bytes())
    with engine.begin() as conn:
        for item in items:
            sync(conn, item)
