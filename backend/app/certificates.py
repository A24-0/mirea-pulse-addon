from fastapi import APIRouter, Depends, HTTPException, UploadFile
from sqlalchemy import text

from .community import member
from .db import connection
from .roles import student

router = APIRouter()
limit = 5 * 1024 * 1024
formats = {
    "application/pdf": b"%PDF-",
    "image/png": b"\x89PNG\r\n\x1a\n",
    "image/jpeg": b"\xff\xd8\xff",
}


@router.post("/events/{event_id}/certificates", status_code=201)
def upload(event_id: str, file: UploadFile, user=Depends(member), db=Depends(connection)):
    p = dict(user=user, id=event_id)
    ended = db.scalar(
        text("""SELECT e.ends_at<=now() FROM participation p
        JOIN events e ON p.event_id=e.id WHERE student=:user AND event_id=:id"""),
        p,
    )
    if ended is None:
        raise HTTPException(403, "Нужно участие в мероприятии")
    if not ended:
        raise HTTPException(409, "Мероприятие ещё идёт")
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, "Допустимо до 5 МиБ")
    if file.content_type not in formats or not data.startswith(formats[file.content_type]):
        raise HTTPException(415, "Нужен PDF, PNG или JPEG")
    key = db.scalar(
        text("""INSERT INTO certificates(student,event_id,content,mime)
        VALUES (:user,:id,:content,:mime) ON CONFLICT DO NOTHING RETURNING id"""),
        {**p, "content": data, "mime": file.content_type},
    )
    if not key:
        raise HTTPException(409, "Сертификат уже передан")
    return {"id": key, "status": "pending"}


summary = """SELECT c.id,c.event_id AS "eventId",e.title,e.subjects,c.student,c.status,
           c.submitted_at AS "submittedAt",c.result,c.points,c.reviewed_at AS "reviewedAt"
           FROM certificates c JOIN events e ON e.id=c.event_id """


@router.get("/me/certificates")
def mine(user=Depends(student), db=Depends(connection)):
    return (
        db.execute(text(summary + "WHERE c.student=:user ORDER BY c.id DESC"), dict(user=user))
        .mappings()
        .all()
    )
