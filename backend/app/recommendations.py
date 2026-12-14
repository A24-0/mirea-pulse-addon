import os

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text

from .db import connection
from .events import columns
from .roles import student

router = APIRouter()
base = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")


def ask(path, **body):
    response = httpx.post(f"{base}/api/{path}", json=body, timeout=60)
    response.raise_for_status()
    return response.json()


def vector(content):
    return str(ask("embed", model="bge-m3", input=content)["embeddings"][0])


def explain(profile, item):
    prompt = f"""Напиши одно короткое предложение по-русски студенту. Объясни связь профиля
    с описанием мероприятия. Не добавляй даты, условия, обещания и неизвестные факты.
    Профиль: {profile}. Описание: {item["description"]}"""
    return ask(
        "generate",
        model="qwen2.5:3b",
        prompt=prompt,
        stream=False,
        options={"temperature": 0, "num_predict": 120},
    )["response"].strip()


@router.get("/me/recommendations")
def recommend(
    direction: str = Query(min_length=2, max_length=150),
    subjects: list[str] = Query(),
    user=Depends(student),
    db=Depends(connection),
):
    profile = ", ".join([direction, *subjects])
    try:
        missing = (
            db.execute(
                text("""SELECT id,title,description,subjects FROM events
            WHERE embedding IS NULL AND ends_at>now()""")
            )
            .mappings()
            .all()
        )
        for row in missing:
            content = " ".join([row["title"], row["description"], *row["subjects"]])
            db.execute(
                text("""UPDATE events SET embedding=CAST(:v AS vector)
                WHERE id=:id AND description=:description AND embedding IS NULL"""),
                dict(v=vector(content), id=row["id"], description=row["description"]),
            )
        if not db.scalar(text("SELECT EXISTS(SELECT FROM events WHERE ends_at>now())")):
            return []
        rows = (
            db.execute(
                text(f"""
            SELECT {columns}, 1-(embedding <=> CAST(:v AS vector)) AS score FROM events
            WHERE ends_at>now() AND (embedding <=> CAST(:v AS vector))<=0.5
            ORDER BY score DESC,id LIMIT 3
        """),
                dict(v=vector(profile)),
            )
            .mappings()
            .all()
        )
        return [{**row, "reason": explain(profile, row)} for row in rows]
    except (httpx.HTTPError, KeyError, ValueError, IndexError) as exc:
        raise HTTPException(503, "Рекомендации временно недоступны. Откройте каталог.") from exc
