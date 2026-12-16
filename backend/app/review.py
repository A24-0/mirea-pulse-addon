import os
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import text

from .certificates import summary
from .db import connection
from .roles import staff

router = APIRouter()


class Decision(BaseModel):
    status: Literal["approved", "rejected"]
    result: str = Field(min_length=1, max_length=1000)
    points: int | None = Field(default=None, ge=0, le=10000)


@router.get("/staff/certificates/policy")
def policy(user=Depends(staff)):
    value = os.getenv("PULSE_DEFAULT_POINTS", "")
    return {"points": int(value) if value.isdecimal() and len(value) <= 5 and int(value) <= 10000 else None}


@router.get("/staff/certificates")
def queue(user=Depends(staff), db=Depends(connection)):
    return db.execute(text(summary + "WHERE c.status='pending' ORDER BY c.id")).mappings().all()


@router.get("/staff/certificates/{key}/file")
def download(key: int, user=Depends(staff), db=Depends(connection)):
    row = db.execute(
        text("SELECT content,mime FROM certificates WHERE id=:key"), dict(key=key)
    ).first()
    if not row:
        raise HTTPException(404, "Файл не найден")
    return Response(
        bytes(row.content),
        media_type=row.mime,
        headers={"Content-Disposition": "attachment", "Cache-Control": "no-store"},
    )


@router.post("/staff/certificates/{key}/decision")
def decide(key: int, decision: Decision, user=Depends(staff), db=Depends(connection)):
    points = decision.points
    if decision.status == "rejected":
        if points:
            raise HTTPException(422, "При отказе баллы не начисляются")
        points = 0
    elif points is None:
        points = policy(user)["points"]
    updated = db.scalar(
        text("""UPDATE certificates SET status=:status, result=:result, points=:points,
        reviewer=:user, reviewed_at=now() WHERE id=:key AND status='pending' RETURNING id"""),
        {**decision.model_dump(), "points": points, "user": user, "key": key},
    )
    if not updated:
        if not db.scalar(text("SELECT id FROM certificates WHERE id=:key"), dict(key=key)):
            raise HTTPException(404, "Заявка не найдена")
        raise HTTPException(409, "Решение уже принято")
    return {"id": key, "status": decision.status, "points": points}
