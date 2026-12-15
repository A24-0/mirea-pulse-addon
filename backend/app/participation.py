from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text

from .community import member
from .db import connection
from .roles import staff, student

router = APIRouter()


@router.post("/events/{event_id}/participation")
def join(event_id: str, user=Depends(member), db=Depends(connection)):
    p = dict(id=event_id, user=user)
    active = db.scalar(text("SELECT ends_at>now() FROM events WHERE id=:id"), p)
    if active is None:
        raise HTTPException(404, "Мероприятие не найдено")
    if not active:
        raise HTTPException(409, "Мероприятие завершено")
    new = db.scalar(
        text("""INSERT INTO participation(student,event_id)
        VALUES (:user,:id) ON CONFLICT DO NOTHING RETURNING true"""),
        p,
    )
    if new:
        db.execute(text("INSERT INTO notifications(student,event_id) VALUES (:user,:id)"), p)
    return {"eventId": event_id, "created": bool(new)}


@router.get("/staff/notifications")
def notifications(user=Depends(staff), db=Depends(connection)):
    return (
        db.execute(
            text("""
        SELECT n.id::text, n.unread, e.title, n.student || ' участвует в мероприятии' AS body,
        to_char(p.joined_at AT TIME ZONE 'Europe/Moscow','DD.MM.YYYY') AS "dateGroup",
        to_char(p.joined_at AT TIME ZONE 'Europe/Moscow','HH24:MI') AS time,
        '/events/' || e.id AS "targetPath"
        FROM notifications n JOIN participation p USING(student,event_id)
        JOIN events e ON e.id=n.event_id ORDER BY n.id DESC
    """)
        )
        .mappings()
        .all()
    )


@router.get("/me/milestones")
def milestones(user=Depends(student), db=Depends(connection)):
    return (
        db.execute(
            text("""
        SELECT s.event_id AS "eventId", s.id AS "stageId", s.title, s.due_at AS "dueAt",
               e.title AS "eventTitle", '/events/' || e.id AS "eventUrl"
        FROM stages s JOIN participation p USING(event_id) JOIN events e ON e.id=s.event_id
        WHERE p.student=:user AND s.due_at IS NOT NULL ORDER BY s.due_at,s.event_id,s.id
    """),
            {"user": user},
        )
        .mappings()
        .all()
    )


@router.get("/me/participations")
def participation(user=Depends(student), db=Depends(connection)):
    return db.scalars(
        text("SELECT event_id FROM participation WHERE student=:student ORDER BY event_id"),
        {"student": user},
    ).all()
