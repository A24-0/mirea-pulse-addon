from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text

from .db import connection

router = APIRouter()
columns = 'id,title,description,organizer,source,registration,ends_at AS "endsAt",subjects'


@router.get("/events")
def events(
    subject: str | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db=Depends(connection),
):
    sql = f"""SELECT {columns} FROM events
    WHERE CAST(:subject AS text) IS NULL OR :subject=ANY(subjects)
    ORDER BY ends_at DESC,id LIMIT :limit OFFSET :offset"""
    return db.execute(text(sql), dict(subject=subject, limit=limit, offset=offset)).mappings().all()


@router.get("/events/{event_id}")
def detail(event_id: str, db=Depends(connection)):
    params = {"id": event_id}
    event = (
        db.execute(text(f"SELECT {columns} FROM events WHERE id=:id"), params).mappings().first()
    )
    if not event:
        raise HTTPException(404, "Мероприятие не найдено")
    stages = db.execute(
        text('SELECT id,title,due_at AS "dueAt" FROM stages WHERE event_id=:id ORDER BY due_at,id'),
        params,
    )
    return {**event, "stages": stages.mappings().all()}
