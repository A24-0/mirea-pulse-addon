import json
import os

import httpx
from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import text

from .inference import Pending, inference
from .db import connection
from .events import columns
from .roles import student

router = APIRouter()
base = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
timeout = float(os.getenv("MODEL_TIMEOUT", "240"))
model_errors = (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError)


def ask(path, **body):
    if os.getenv("PULSE_CPU_ONLY", "1") == "1":
        body.setdefault("options", {}).update(num_gpu=0, num_thread=3)
    body["keep_alive"] = "20m"
    response = httpx.post(f"{base}/api/{path}", json=body, timeout=httpx.Timeout(timeout, connect=2), trust_env=False)
    response.raise_for_status()
    return response.json()


@inference
def vector(content):
    batch = isinstance(content, tuple)
    values = ask("embed", model="bge-m3", input=content)["embeddings"]
    if len(values) != (len(content) if batch else 1) or any(len(v) != 1024 for v in values):
        raise ValueError("Неверная размерность")
    encoded = [json.dumps(v, allow_nan=False) for v in values]
    return encoded if batch else encoded[0]


@inference
def select_evidence(profile, choices):
    if not choices:
        return []
    keys = [f"event{i}" for i in range(len(choices))]
    evidence_map = {key: dict(enumerate(items)) for key, items in zip(keys, choices)}
    prompt = (
        "Для каждого события выбери вариант объяснения, лучше всего отражающий интересы "
        "студента. Используй только номера вариантов из объекта соответствующего события. "
        f"Профиль: {profile}. Сведения: {json.dumps(evidence_map, ensure_ascii=False)}"
    )
    response = ask(
        "generate",
        model="qwen2.5:3b",
        prompt=prompt,
        stream=False,
        format={
            "type": "object",
            "properties": {
                key: {"type": "integer", "enum": list(range(len(items)))}
                for key, items in zip(keys, choices)
            },
            "required": keys,
            "additionalProperties": False,
        },
        options={"temperature": 0, "num_predict": 80},
    )
    result = json.loads(response["response"])
    if isinstance(result, dict) and set(result) == set(keys):
        result = [result[key] for key in keys]
    if (
        not isinstance(result, list)
        or len(result) != len(choices)
        or any(
            type(i) is not int or not 0 <= i < len(options) for i, options in zip(result, choices)
        )
    ):
        raise ValueError("Неизвестный вариант")
    return result


def evidence(row, subjects, interests):
    topic = " ".join([row["title"], row["description"], *row["subjects"]]).casefold()
    matches = [s for s in row["subjects"] if s.casefold() in subjects]
    options = []
    for interest in interests:
        if interest.casefold() in topic:
            options.append(f"В описании или дисциплинах есть выбранная тема «{interest}».")
    options.extend(f"Мероприятие связано с вашей дисциплиной «{s}»." for s in matches)
    return tuple(options)


@router.get("/me/recommendations")
def recommend(
    response: Response,
    direction: str = Query(default="", max_length=150),
    subjects: list[str] = Query(default=[]),
    interests: list[str] = Query(default=[]),
    models: bool = True,
    user=Depends(student),
    db=Depends(connection),
):
    profile = ", ".join(filter(None, [direction.strip(), *interests, *subjects]))
    if not profile:
        return []
    names = {s.casefold() for s in subjects}
    rows = (
        db.execute(text(f"SELECT {columns} FROM events WHERE ends_at>now() ORDER BY ends_at,id"))
        .mappings()
        .all()
    )
    if not rows:
        return []
    scores = {}
    mode = "subjects"
    if models:
        try:
            missing = (
                db.execute(
                    text(
                        "SELECT id,title,description,subjects FROM events WHERE embedding IS NULL AND ends_at>now() ORDER BY id"
                    )
                )
                .mappings()
                .all()
            )
            texts = tuple(" ".join([r["title"], r["description"], *r["subjects"]]) for r in missing)
            vectors = []
            for start in range(0, len(texts), 8):
                batch = texts[start:start + 8]
                vectors.extend([vector(batch[0])] if len(batch) == 1 else vector(batch))
            query = vector(profile)
            for row, value in zip(missing, vectors):
                db.execute(
                    text(
                        "UPDATE events SET embedding=CAST(:v AS vector) WHERE id=:id AND description=:description AND title=:title AND subjects=:subjects AND embedding IS NULL"
                    ),
                    dict(v=value, title=row["title"], subjects=row["subjects"], id=row["id"], description=row["description"]),
                )
            scores = dict(
                db.execute(
                    text(
                        "SELECT id,1-(embedding <=> CAST(:v AS vector)) FROM events WHERE ends_at>now() AND embedding IS NOT NULL"
                    ),
                    dict(v=query),
                ).all()
            )
            mode = "vector"
        except Pending:
            response.headers["X-RAG-Status"] = "pending"
        except model_errors:
            pass
    ranked = []
    for row in rows:
        options = evidence(row, names, interests)
        if not options and row["id"].startswith("tb27-"):
            terms = {
                "tb27-vr": ("трехмерн", "3d", "график", "моделир"),
                "tb27-art": ("график", "дизайн", "нейросет", "искусственн"),
                "tb27-linux": ("девопс", "devops", "операционн", "баз данных", "linux"),
            }.get(row["id"], ())
            for item in [*subjects, *interests, direction]:
                if any(term in item.casefold().replace("ё", "е") for term in terms):
                    options = (f"Тематическая связь с профилем «{item}».",)
                    break
        if options and row["id"].startswith("tb27-"):
            options += (options[0] + " " + row["description"].split(" Возраст")[0],)
        score = scores.get(row["id"], 0)
        if not options and score < 0.5:
            continue
        rank = (
            score
            + 0.3 * int(row["id"].startswith("tb27-"))
            + int(bool(options))
            + 2
            * int(
                any(i.casefold() in options[0].casefold() for i in interests) if options else False
            )
        )
        ranked.append((rank, row, options or (f"По описанию связано с вашим профилем. Тематика — {', '.join(row['subjects'][:2])}.",)))
    best = sorted(ranked, key=lambda r: -r[0])[:3]
    indices = [0] * len(best)
    if mode == "vector" and best:
        try:
            indices = select_evidence(profile, tuple(r[2] for r in best))
            mode = "rag"
        except Pending:
            response.headers["X-RAG-Status"] = "pending"
        except model_errors:
            pass
    return [
        {**row, "score": scores.get(row["id"]), "mode": mode, "reason": options[index]}
        for (_, row, options), index in zip(best, indices)
    ]
