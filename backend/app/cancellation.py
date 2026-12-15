from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text

from app.db import connection
from app.roles import student

router = APIRouter()


@router.delete("/events/{event_id}/participation")
def cancel(event_id: str, user=Depends(student), db=Depends(connection)):
    params = {"event": event_id, "student": user}
    active = db.scalar(text("SELECT ends_at > now() FROM events WHERE id=:event FOR UPDATE"), params)
    if active is None:
        raise HTTPException(404, "Мероприятие не найдено")
    if not active:
        raise HTTPException(409, "Нельзя отменить участие в завершённом мероприятии")
    joined = db.scalar(
        text("""
        SELECT true FROM participation WHERE event_id=:event AND student=:student FOR UPDATE
    """),
        params,
    )
    if joined:
        db.execute(
            text("DELETE FROM notifications WHERE event_id=:event AND student=:student"), params
        )
        db.execute(
            text("DELETE FROM participation WHERE event_id=:event AND student=:student"), params
        )
        db.execute(text("""DELETE FROM teams t WHERE event_id=:event AND NOT EXISTS
            (SELECT 1 FROM team_members m WHERE m.team=t.id)"""), params)
    return {"eventId": event_id, "cancelled": bool(joined)}
