"""Group-shared SDO Study Hub API with bge-m3 RAG, SM-2 review, and per-student XP ledger."""

from __future__ import annotations

import json
import threading
import os
from datetime import datetime, timezone
from typing import Any
from urllib.parse import unquote
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import text

from .db import connection, engine
from .roles import identity, staff as require_staff
from .study_engine import (
    QUESTION_TYPE_LABELS,
    build_study_pack,
    chunk_material,
    course_lock,
    embed_texts_bge_m3,
    extract_query_stems,
    format_locator,
    normalize_difficulty,
    sanitize_material_text,
    score_chunk_lexical,
    sha256_short,
    slugify_chapter,
    sm2_update,
    synthesize_rag_answer,
    tokenize_stems,
)

router = APIRouter(prefix="/study", tags=["study"])

MSK_TZ = ZoneInfo("Europe/Moscow")

XP_CHAPTER_PASS = 15
XP_CHAPTER_MASTERED = 20
XP_DAILY_REVIEW = 10
XP_COURSE_MASTERED = 50


class StudentContext(BaseModel):
    user_id: str
    student_key: str  # Unique student identifier: student_code if set, else user_id
    group_title: str
    display_name: str = ""
    auth_source: str = "demo"
    authorization: str = ""
    pulse_session: str | None = None


class AnswerSubmission(BaseModel):
    questionId: int
    selectedId: str
    usedHint: bool = False


class SubmitQuizRequest(BaseModel):
    chapterId: int | None = None
    mode: str = Field(default="chapter_quiz", pattern="^(chapter_quiz|diagnostic|weak_drill|daily_review)$")
    answers: list[AnswerSubmission] = Field(min_length=1, max_length=30)
    idempotencyKey: str | None = Field(default=None, max_length=120)


class AskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=600)
    chapterId: int | None = None


class IngestMaterialInput(BaseModel):
    modId: str = ""
    kind: str = "html"
    title: str
    topic: str = ""
    url: str = ""
    text: str = ""
    contentHash: str = ""


class ManualIngestRequest(BaseModel):
    subjectName: str = ""
    demo: bool = False
    items: list[IngestMaterialInput] = Field(default_factory=list)


def get_student_context(
    x_api_key: str = Header(""),
    authorization: str = Header(""),
    x_demo_student: str = Header(""),
    x_demo_group: str = Header(""),
    pulse_session: str | None = Cookie(None),
) -> StudentContext:
    res = identity(x_api_key, "student", authorization, pulse_session, profile=True)
    if isinstance(res, dict):
        uid = str(res.get("id") or "")
        code = str(res.get("studentCode") or "").strip()
        group = str(res.get("groupTitle") or "").strip() or "ЭФБО-13-24"
        return StudentContext(
            user_id=uid,
            student_key=code or uid,
            group_title=group,
            display_name=str(res.get("displayName") or ""),
            auth_source=str(res.get("authSource") or "demo"),
            authorization=authorization,
            pulse_session=pulse_session,
        )
    # Local pytest / PULSE_DEMO fallback when PULSE_AUTH_ORIGIN is unset
    uid = unquote(x_demo_student).strip() or str(res)
    group = unquote(x_demo_group).strip() or "ЭФБО-13-24"
    return StudentContext(
        user_id=uid,
        student_key=uid,
        group_title=group,
        display_name=uid,
        auth_source="demo",
        authorization=authorization,
        pulse_session=pulse_session,
    )


def _fetch_sdo_materials_from_go(course_id: int, ctx: StudentContext) -> dict[str, Any]:
    origin = (os.getenv("PULSE_AUTH_ORIGIN") or "").rstrip("/")
    if not origin:
        raise HTTPException(
            503,
            "Источник СДО не настроен. Подключите СДО или передайте материалы через /ingest.",
        )
    headers: dict[str, str] = {}
    if ctx.authorization:
        headers["Authorization"] = ctx.authorization
    cookies = {"pulse_session": ctx.pulse_session} if ctx.pulse_session else None
    try:
        resp = httpx.get(
            f"{origin}/api/subjects/study",
            params={"course": course_id},
            headers=headers,
            cookies=cookies,
            timeout=httpx.Timeout(55.0, connect=3.0),
            trust_env=False,
        )
    except httpx.HTTPError:
        raise HTTPException(502, "Не удалось связаться с сервисом СДО. Попробуйте позже.")

    if resp.status_code in (401, 403):
        raise HTTPException(401, "Войдите в Пульс для загрузки материалов СДО.")
    if resp.status_code == 409:
        raise HTTPException(409, "Подключите СДО МИРЭА для первичной выгрузки материалов группы.")
    if resp.status_code >= 400:
        msg = "Не удалось получить материалы курса из СДО."
        try:
            body = resp.json()
            msg = body.get("message") or body.get("detail") or msg
        except Exception:
            pass
        raise HTTPException(502, msg)
    return resp.json()


def _match_existing_chapters(
    new_chapters: list[dict[str, Any]],
    existing_rows: list[dict[str, Any]],
) -> dict[int, int]:
    """Match new chapter index -> existing chapter.id to preserve group progress across refresh."""
    matched: dict[int, int] = {}
    used_old_ids: set[int] = set()

    # Pass 1: exact normalized title slug match
    by_slug: dict[str, list[dict[str, Any]]] = {}
    for row in existing_rows:
        by_slug.setdefault(slugify_chapter(row["title"]), []).append(row)

    for idx, ch in enumerate(new_chapters):
        sl = slugify_chapter(ch["title"])
        for cand in by_slug.get(sl, []):
            if cand["id"] not in used_old_ids:
                matched[idx] = int(cand["id"])
                used_old_ids.add(int(cand["id"]))
                break

    # Pass 2: same position fallback when title was slightly refined (shares >=1 stem)
    by_pos = {int(row["position"]): row for row in existing_rows}
    for idx, ch in enumerate(new_chapters):
        if idx in matched:
            continue
        cand = by_pos.get(int(ch["position"]))
        if cand is None or int(cand["id"]) in used_old_ids:
            continue
        old_stems = set(tokenize_stems(cand["title"], drop_stop=True))
        new_stems = set(tokenize_stems(ch["title"], drop_stop=True))
        if old_stems and new_stems and (old_stems & new_stems):
            matched[idx] = int(cand["id"])
            used_old_ids.add(int(cand["id"]))

    return matched


def _persist_course_pack(
    db,
    course_id: int,
    group_title: str,
    subject_name: str,
    is_demo: bool,
    raw_items: list[dict[str, Any]],
) -> None:
    """Persist group-shared course sources, bge-m3 chunks, chapters, and server-side questions."""
    # Cross-worker PostgreSQL transactional lock (P2-3)
    db.execute(text("SELECT pg_advisory_xact_lock(:cid)"), {"cid": course_id})

    normalized_items: list[dict[str, Any]] = []
    hash_parts: list[str] = []
    used_mod_ids: set[str] = set()
    for i, item in enumerate(raw_items):
        base_mod_id = str(item.get("modId") or f"item-{i + 1}").strip() or f"item-{i + 1}"
        mod_id = base_mod_id
        suffix = 2
        while mod_id in used_mod_ids:
            mod_id = f"{base_mod_id}-{suffix}"
            suffix += 1
        used_mod_ids.add(mod_id)

        title = str(item.get("title") or item.get("topic") or f"Материал {i + 1}").strip()
        topic = str(item.get("topic") or title).strip()
        url = str(item.get("url") or "").strip()
        kind = str(item.get("kind") or "html").strip()
        raw_text = str(item.get("text") or "")
        clean_text = sanitize_material_text(raw_text)
        if title.lower().startswith("варианты для групп"):
            clean_text = ""
        base_hash = str(item.get("contentHash") or "").strip()
        chash = (
            sha256_short(f"{base_hash}\n{clean_text}")
            if base_hash
            else sha256_short(f"{mod_id}\n{title}\n{topic}\n{clean_text}")
        )
        hash_parts.append(f"{mod_id}:{chash}")
        normalized_items.append(
            {
                "modId": mod_id,
                "kind": kind,
                "title": title,
                "topic": topic,
                "url": url,
                "text": clean_text,
                "contentHash": chash,
            }
        )

    course_hash = sha256_short("study-v5|" + "|".join(sorted(hash_parts)))
    existing = db.execute(
        text("SELECT content_hash, status, is_demo FROM study_courses WHERE moodle_course_id = :cid"),
        {"cid": course_id},
    ).mappings().first()

    resolved_subject = subject_name.strip() or (
        normalized_items[0]["topic"] if normalized_items else f"Курс СДО #{course_id}"
    )

    if (
        existing and existing["status"] == "ready" and existing["content_hash"] == course_hash
        and existing["is_demo"] == is_demo
    ):
        db.execute(
            text(
                """
                INSERT INTO study_group_courses (group_title, moodle_course_id)
                VALUES (:grp, :cid)
                ON CONFLICT (group_title, moodle_course_id) DO NOTHING
                """
            ),
            {"grp": group_title, "cid": course_id},
        )
        return

    pack = build_study_pack(course_id, resolved_subject, normalized_items)

    db.execute(
        text(
            """
            INSERT INTO study_courses (
                moodle_course_id, subject_name, status, progress_pct, stage_message,
                content_hash, source_count, quick_ref_md, exam_traps_json, warning_text,
                is_demo, last_synced_at, updated_at
            )
            VALUES (
                :cid, :subject, 'ready', 100, 'Материалы готовы',
                :chash, :scount, :qref, CAST(:traps AS jsonb), :warn,
                :demo, now(), now()
            )
            ON CONFLICT (moodle_course_id) DO UPDATE SET
                subject_name = EXCLUDED.subject_name,
                status = 'ready',
                progress_pct = 100,
                stage_message = 'Материалы готовы',
                content_hash = EXCLUDED.content_hash,
                source_count = EXCLUDED.source_count,
                quick_ref_md = EXCLUDED.quick_ref_md,
                exam_traps_json = EXCLUDED.exam_traps_json,
                warning_text = EXCLUDED.warning_text,
                is_demo = EXCLUDED.is_demo,
                last_synced_at = now(),
                updated_at = now()
            """
        ),
        {
            "cid": course_id,
            "subject": pack["subject_name"],
            "chash": course_hash,
            "scount": len(normalized_items),
            "qref": pack["quick_ref_md"],
            "traps": json.dumps(pack["exam_traps"], ensure_ascii=False),
            "warn": pack["warning_text"],
            "demo": is_demo,
        },
    )

    db.execute(
        text(
            """
            INSERT INTO study_group_courses (group_title, moodle_course_id)
            VALUES (:grp, :cid)
            ON CONFLICT (group_title, moodle_course_id) DO NOTHING
            """
        ),
        {"grp": group_title, "cid": course_id},
    )

    # Rebuild sources & chunks (cascades cleanly)
    db.execute(
        text("DELETE FROM study_sources WHERE moodle_course_id = :cid"),
        {"cid": course_id},
    )
    all_chunks_to_embed: list[tuple[int, int, dict[str, Any], str]] = []
    for item in normalized_items:
        src_id = db.execute(
            text(
                """
                INSERT INTO study_sources (
                    moodle_course_id, moodle_mod_id, section_name, title,
                    source_kind, sdo_url, content_hash, char_count, parse_status
                )
                VALUES (:cid, :mod_id, :sec, :title, :kind, :url, :chash, :cc, :pst)
                RETURNING id
                """
            ),
            {
                "cid": course_id,
                "mod_id": item["modId"],
                "sec": item["topic"],
                "title": item["title"],
                "kind": item["kind"],
                "url": item["url"],
                "chash": item["contentHash"],
                "cc": len(item["text"]),
                "pst": "ok" if item["text"] else "empty_scan",
            },
        ).scalar_one()

        for c_idx, ch in enumerate(chunk_material(item)):
            all_chunks_to_embed.append((src_id, c_idx, ch["locator"], ch["text"]))

    for src_id, c_idx, loc, c_text in all_chunks_to_embed:
        db.execute(
            text(
                """
                INSERT INTO study_chunks (
                    moodle_course_id, source_id, chunk_index, locator_json, chunk_text
                )
                VALUES (:cid, :sid, :cidx, CAST(:loc AS jsonb), :ctext)
                """
            ),
            {
                "cid": course_id,
                "sid": src_id,
                "cidx": c_idx,
                "loc": json.dumps(loc, ensure_ascii=False),
                "ctext": c_text,
            },
        )

    # Update chapters IN-PLACE by stable title slug/position to preserve classmates' progress!
    existing_chapters = [
        dict(r)
        for r in db.execute(
            text(
                """
                SELECT id, position, title
                FROM study_chapters
                WHERE moodle_course_id = :cid
                ORDER BY position
                """
            ),
            {"cid": course_id},
        ).mappings().all()
    ]
    matched_map = _match_existing_chapters(pack["chapters"], existing_chapters)
    kept_old_ids = set(matched_map.values())
    drop_old_ids = [int(r["id"]) for r in existing_chapters if int(r["id"]) not in kept_old_ids]

    # Temporarily shift positions to negative -id to avoid UNIQUE(moodle_course_id, position) collisions
    if existing_chapters:
        db.execute(
            text("UPDATE study_chapters SET position = -id WHERE moodle_course_id = :cid"),
            {"cid": course_id},
        )
    if drop_old_ids:
        db.execute(
            text(
                """
                DELETE FROM study_chapters
                WHERE moodle_course_id = :cid AND id = ANY(:drop_ids)
                """
            ),
            {"cid": course_id, "drop_ids": drop_old_ids},
        )

    for idx, ch in enumerate(pack["chapters"]):
        existing_id = matched_map.get(idx)
        params = {
            "cid": course_id,
            "pos": ch["position"],
            "title": ch["title"],
            "ov": ch["overview"],
            "mins": ch["est_minutes"],
            "lmd": ch["lesson_md"],
            "smd": ch["summary_md"],
            "fc": json.dumps(ch["flashcards"], ensure_ascii=False),
            "cit": json.dumps(ch["citations"], ensure_ascii=False),
        }
        if existing_id is not None:
            db.execute(
                text(
                    """
                    UPDATE study_chapters
                    SET position = :pos,
                        title = :title,
                        overview = :ov,
                        est_minutes = :mins,
                        lesson_md = :lmd,
                        summary_md = :smd,
                        flashcards_json = CAST(:fc AS jsonb),
                        citations_json = CAST(:cit AS jsonb)
                    WHERE id = :chid
                    """
                ),
                {**params, "chid": existing_id},
            )
            ch_id = existing_id
            db.execute(
                text("DELETE FROM study_questions WHERE chapter_id = :chid"),
                {"chid": ch_id},
            )
        else:
            ch_id = db.execute(
                text(
                    """
                    INSERT INTO study_chapters (
                        moodle_course_id, position, title, overview, est_minutes,
                        lesson_md, summary_md, flashcards_json, citations_json
                    )
                    VALUES (
                        :cid, :pos, :title, :ov, :mins,
                        :lmd, :smd, CAST(:fc AS jsonb), CAST(:cit AS jsonb)
                    )
                    RETURNING id
                    """
                ),
                params,
            ).scalar_one()

        for q in ch["questions"]:
            db.execute(
                text(
                    """
                    INSERT INTO study_questions (
                        chapter_id, concept_key, concept_title, question_type, difficulty,
                        stem, options_json, correct_id, hint, explanation,
                        verified_quote, source_title, source_url, locator_json
                    )
                    VALUES (
                        :chid, :ckey, :ctitle, :qtype, :diff,
                        :stem, CAST(:opts AS jsonb), :corr, :hint, :expl,
                        :quote, :stitle, :surl, CAST(:loc AS jsonb)
                    )
                    """
                ),
                {
                    "chid": ch_id,
                    "ckey": q["concept_key"],
                    "ctitle": q["concept_title"],
                    "qtype": q["question_type"],
                    "diff": q["difficulty"],
                    "stem": q["stem"],
                    "opts": json.dumps(q["options"], ensure_ascii=False),
                    "corr": q["correct_id"],
                    "hint": q["hint"],
                    "expl": q["explanation"],
                    "quote": q["verified_quote"],
                    "stitle": q["source_title"],
                    "surl": q["source_url"],
                    "loc": json.dumps(q["locator"], ensure_ascii=False),
                },
            )


def _student_xp_total(db, student_key: str) -> int:
    val = db.execute(
        text("SELECT COALESCE(SUM(amount), 0) FROM student_study_xp WHERE student_key = :sk"),
        {"sk": student_key},
    ).scalar_one()
    return int(val or 0)


def _load_course_overview(db, course_id: int, ctx: StudentContext, from_cache: bool) -> dict[str, Any]:
    course = db.execute(
        text(
            """
            SELECT moodle_course_id, subject_name, status, progress_pct, stage_message,
                   content_hash, source_count, quick_ref_md, exam_traps_json, warning_text,
                   is_demo, last_synced_at
            FROM study_courses
            WHERE moodle_course_id = :cid
            """
        ),
        {"cid": course_id},
    ).mappings().first()
    if not course:
        raise HTTPException(404, "Курс не найден")

    chapters = db.execute(
        text(
            """
            SELECT
                c.id, c.position, c.title, c.overview, c.est_minutes,
                c.summary_md,
                jsonb_array_length(c.flashcards_json) AS flashcards_count,
                (SELECT COUNT(*) FROM study_questions q WHERE q.chapter_id = c.id) AS questions_count,
                COALESCE(p.status, 'unlocked') AS progress_status,
                COALESCE(p.best_score_pct, 0) AS best_score_pct,
                COALESCE(p.attempts_count, 0) AS attempts_count,
                COALESCE(p.distinct_pass_days, '[]'::jsonb) AS distinct_pass_days
            FROM study_chapters c
            LEFT JOIN student_chapter_progress p
              ON p.chapter_id = c.id AND p.student_key = :sk
            WHERE c.moodle_course_id = :cid
            ORDER BY c.position
            """
        ),
        {"cid": course_id, "sk": ctx.student_key},
    ).mappings().all()

    sources = db.execute(
        text(
            """
            SELECT id, moodle_mod_id, section_name, title, source_kind, sdo_url, char_count, parse_status
            FROM study_sources
            WHERE moodle_course_id = :cid
            ORDER BY id
            """
        ),
        {"cid": course_id},
    ).mappings().all()

    concepts = db.execute(
        text(
            """
            SELECT concept_key, concept_title, attempts, correct_count, status, error_note, due_at
            FROM student_concept_state
            WHERE student_key = :sk AND moodle_course_id = :cid
            ORDER BY CASE status WHEN 'weak' THEN 0 WHEN 'fair' THEN 1 WHEN 'good' THEN 2 ELSE 3 END,
                     due_at ASC NULLS LAST
            """
        ),
        {"sk": ctx.student_key, "cid": course_id},
    ).mappings().all()

    now_utc = datetime.now(timezone.utc)
    weak_count = sum(1 for c in concepts if c["status"] == "weak")
    due_review_count = sum(
        1 for c in concepts
        if c["status"] == "weak" or (c["due_at"] is not None and c["due_at"] <= now_utc)
    )
    passed_chapters = sum(1 for ch in chapters if ch["progress_status"] in ("passed", "mastered"))
    mastered_chapters = sum(1 for ch in chapters if ch["progress_status"] == "mastered")

    return {
        "courseId": course["moodle_course_id"],
        "subjectName": course["subject_name"],
        "groupTitle": ctx.group_title,
        "studentKey": ctx.student_key,
        "demo": bool(course["is_demo"]),
        "cachedForGroup": from_cache,
        "status": course["status"],
        "sourceCount": course["source_count"],
        "warning": "" if course["warning_text"].startswith("Часть файлов СДО (") else course["warning_text"],
        "quickRefMd": course["quick_ref_md"],
        "examTraps": course["exam_traps_json"] or [],
        "lastSyncedAt": course["last_synced_at"].isoformat() if course["last_synced_at"] else None,
        "stats": {
            "totalChapters": len(chapters),
            "passedChapters": passed_chapters,
            "masteredChapters": mastered_chapters,
            "weakConcepts": weak_count,
            "dueReviews": due_review_count,
            "studyXp": _student_xp_total(db, ctx.student_key),
        },
        "chapters": [
            {
                "id": ch["id"],
                "position": ch["position"],
                "title": ch["title"],
                "overview": ch["overview"],
                "estMinutes": ch["est_minutes"],
                "summaryMd": ch["summary_md"],
                "flashcardsCount": int(ch["flashcards_count"] or 0),
                "questionsCount": int(ch["questions_count"] or 0),
                "status": ch["progress_status"],  # Always unlocked (free access to all chapters!)
                "bestScorePct": ch["best_score_pct"],
                "attemptsCount": ch["attempts_count"],
                "passDaysCount": len(ch["distinct_pass_days"] or []),
            }
            for ch in chapters
        ],
        "sources": [
            {
                "id": s["id"],
                "modId": s["moodle_mod_id"],
                "section": s["section_name"],
                "title": s["title"],
                "kind": s["source_kind"],
                "url": s["sdo_url"],
                "charCount": s["char_count"],
                "parseStatus": s["parse_status"],
            }
            for s in sources
        ],
        "weakConceptsList": [
            {
                "conceptKey": c["concept_key"],
                "conceptTitle": c["concept_title"],
                "status": c["status"],
                "attempts": c["attempts"],
                "correctCount": c["correct_count"],
                "errorNote": c["error_note"],
                "dueAt": c["due_at"].isoformat() if c["due_at"] else None,
            }
            for c in concepts
            if c["status"] in ("weak", "fair")
        ][:12],
    }


@router.get("/group-courses")
def list_group_courses(ctx: StudentContext = Depends(get_student_context), db=Depends(connection)):
    rows = db.execute(
        text(
            """
            SELECT
                c.moodle_course_id, c.subject_name, c.status, c.source_count, c.is_demo, c.last_synced_at,
                (SELECT COUNT(*) FROM study_chapters ch WHERE ch.moodle_course_id = c.moodle_course_id) AS total_chapters,
                (
                    SELECT COUNT(*)
                    FROM study_chapters ch
                    JOIN student_chapter_progress p
                      ON p.chapter_id = ch.id AND p.student_key = :sk
                    WHERE ch.moodle_course_id = c.moodle_course_id
                      AND p.status IN ('passed', 'mastered')
                ) AS passed_chapters
            FROM study_group_courses g
            JOIN study_courses c ON c.moodle_course_id = g.moodle_course_id
            WHERE g.group_title = :grp
            ORDER BY c.subject_name
            """
        ),
        {"grp": ctx.group_title, "sk": ctx.student_key},
    ).mappings().all()

    return {
        "groupTitle": ctx.group_title,
        "studentKey": ctx.student_key,
        "studyXp": _student_xp_total(db, ctx.student_key),
        "courses": [
            {
                "courseId": r["moodle_course_id"],
                "subjectName": r["subject_name"],
                "status": r["status"],
                "sourceCount": r["source_count"],
                "demo": bool(r["is_demo"]),
                "totalChapters": int(r["total_chapters"] or 0),
                "passedChapters": int(r["passed_chapters"] or 0),
                "lastSyncedAt": r["last_synced_at"].isoformat() if r["last_synced_at"] else None,
            }
            for r in rows
        ],
    }


@router.get("/xp")
def get_study_xp(ctx: StudentContext = Depends(get_student_context), db=Depends(connection)):
    total_xp = _student_xp_total(db, ctx.student_key)
    reward_count = int(
        db.execute(
            text("SELECT COUNT(*) FROM student_study_xp WHERE student_key = :sk"),
            {"sk": ctx.student_key},
        ).scalar_one()
        or 0
    )
    mastered_chapters = int(
        db.execute(
            text(
                "SELECT COUNT(*) FROM student_chapter_progress WHERE student_key = :sk AND status = 'mastered'"
            ),
            {"sk": ctx.student_key},
        ).scalar_one()
        or 0
    )
    due_reviews = int(
        db.execute(
            text(
                """
                SELECT COUNT(*) FROM student_concept_state
                WHERE student_key = :sk AND (status = 'weak' OR (due_at IS NOT NULL AND due_at <= now()))
                """
            ),
            {"sk": ctx.student_key},
        ).scalar_one()
        or 0
    )
    return {
        "studentKey": ctx.student_key,
        "userId": ctx.user_id,
        "groupTitle": ctx.group_title,
        "studyXp": total_xp,
        "rewardCount": reward_count,
        "masteredChapters": mastered_chapters,
        "dueReviews": due_reviews,
    }


_index_lock = threading.Lock()
_indexing: set[int] = set()


def _index_course(course_id: int):
    if os.getenv("STUDY_DISABLE_OLLAMA") == "1":
        return
    with _index_lock:
        if course_id in _indexing:
            return
        _indexing.add(course_id)
    try:
        while True:
            with engine.connect() as conn:
                batch = conn.execute(text("""
                    SELECT id, chunk_text FROM study_chunks
                    WHERE moodle_course_id=:cid AND embedding IS NULL ORDER BY id LIMIT 8
                """), {"cid": course_id}).all()
            if not batch:
                return
            vectors = embed_texts_bge_m3([row.chunk_text for row in batch])
            if not vectors or any(v is None for v in vectors):
                return
            with engine.begin() as conn:
                conn.execute(text("""
                    UPDATE study_chunks SET embedding=CAST(:value AS vector)
                    WHERE id=:id AND embedding IS NULL
                """), [{"id": row.id, "value": json.dumps(vector)}
                        for row, vector in zip(batch, vectors)])
    finally:
        with _index_lock:
            _indexing.discard(course_id)


def _ensure_course_access(db, course_id: int, ctx: StudentContext) -> None:
    """Prevent IDOR: block access to non-demo courses linked exclusively to another group."""
    row = db.execute(
        text("SELECT is_demo FROM study_courses WHERE moodle_course_id = :cid"),
        {"cid": course_id},
    ).mappings().first()
    if not row or row["is_demo"]:
        return
    groups = [
        str(r[0])
        for r in db.execute(
            text("SELECT group_title FROM study_group_courses WHERE moodle_course_id = :cid"),
            {"cid": course_id},
        ).all()
    ]
    if groups and ctx.group_title not in groups:
        raise HTTPException(403, "Нет доступа к учебным материалам другой группы")


@router.post("/courses/{course_id}/ingest")
def ingest_course_materials(
    course_id: int,
    background: BackgroundTasks,
    payload: ManualIngestRequest,
    _staff: str = Depends(require_staff),
    x_demo_group: str = Header("ЭФБО-13-24"),
    db=Depends(connection, scope="function"),
):
    background.add_task(_index_course, course_id)
    if course_id < 1:
        raise HTTPException(400, "Некорректный ID курса")
    group_title = unquote(x_demo_group).strip() or "ЭФБО-13-24"
    staff_ctx = StudentContext(
        user_id=_staff,
        student_key=f"staff:{_staff}",
        group_title=group_title,
        display_name="Сотрудник УО",
        auth_source="demo",
    )
    with course_lock(course_id):
        raw_items = [item.model_dump() for item in payload.items]
        _persist_course_pack(
            db,
            course_id=course_id,
            group_title=group_title,
            subject_name=payload.subjectName,
            is_demo=payload.demo,
            raw_items=raw_items,
        )
    return _load_course_overview(db, course_id, staff_ctx, from_cache=False)


@router.get("/courses/{course_id}")
def get_or_build_course(
    course_id: int,
    background: BackgroundTasks,
    subject: str = Query(""),
    refresh: bool = Query(False),
    ctx: StudentContext = Depends(get_student_context),
    db=Depends(connection, scope="function"),
):
    background.add_task(_index_course, course_id)
    if course_id < 1:
        raise HTTPException(400, "Выберите предмет")
    _ensure_course_access(db, course_id, ctx)

    # Fast path: course already built and cached for this group/course!
    # If cached pack is demo-only and a real MIREA student arrives, refresh with real SDO materials.
    if not refresh:
        existing = db.execute(
            text("SELECT status, is_demo FROM study_courses WHERE moodle_course_id = :cid"),
            {"cid": course_id},
        ).mappings().first()
        if existing and existing["status"] == "ready" and not (
            existing["is_demo"] and ctx.auth_source != "demo"
        ):
            _ensure_course_access(db, course_id, ctx)
            if existing["is_demo"]:
                db.execute(
                    text(
                        """
                        INSERT INTO study_group_courses (group_title, moodle_course_id)
                        VALUES (:grp, :cid)
                        ON CONFLICT (group_title, moodle_course_id) DO NOTHING
                        """
                    ),
                    {"grp": ctx.group_title, "cid": course_id},
                )
            return _load_course_overview(db, course_id, ctx, from_cache=True)

    # SingleFlight lock: only 1 student in the group fetches & builds the course pack
    with course_lock(course_id):
        if not refresh:
            existing = db.execute(
                text("SELECT status, is_demo FROM study_courses WHERE moodle_course_id = :cid"),
                {"cid": course_id},
            ).mappings().first()
            if existing and existing["status"] == "ready" and not (
                existing["is_demo"] and ctx.auth_source != "demo"
            ):
                _ensure_course_access(db, course_id, ctx)
                if existing["is_demo"]:
                    db.execute(
                        text(
                            """
                            INSERT INTO study_group_courses (group_title, moodle_course_id)
                            VALUES (:grp, :cid)
                            ON CONFLICT (group_title, moodle_course_id) DO NOTHING
                            """
                        ),
                        {"grp": ctx.group_title, "cid": course_id},
                    )
                return _load_course_overview(db, course_id, ctx, from_cache=True)

        fetched = _fetch_sdo_materials_from_go(course_id, ctx)
        if ctx.auth_source != "demo" and fetched.get("demo") is not False:
            raise HTTPException(502, "Не удалось подтвердить загрузку материалов из СДО.")
        raw_items = fetched.get("items") or []
        if ctx.auth_source != "demo":
            previous = db.execute(text("""
                SELECT src.moodle_mod_id, src.char_count FROM study_sources src
                JOIN study_courses course USING(moodle_course_id)
                WHERE src.moodle_course_id=:cid AND NOT course.is_demo AND src.char_count>500
            """), {"cid":course_id}).all()
            incoming = {str(item.get("modId")): len(sanitize_material_text(item.get("text") or ""))
                        for item in raw_items}
            if previous and (not raw_items or any(
                key in incoming and incoming[key] < min(size // 10, 300) for key, size in previous
            )):
                raise HTTPException(502, "Часть материалов не загрузилась. Сохранена предыдущая версия курса.")
        subject_name = subject.strip() or str(fetched.get("subjectName") or "")
        _persist_course_pack(
            db,
            course_id=course_id,
            group_title=ctx.group_title,
            subject_name=subject_name,
            is_demo=bool(fetched.get("demo")),
            raw_items=raw_items,
        )
    return _load_course_overview(db, course_id, ctx, from_cache=False)


def _serialize_public_question(row: dict[str, Any]) -> dict[str, Any]:
    """Serialize question for the browser WITHOUT answer spoilers (P0-1 anti-cheat)."""
    q_type = str(row["question_type"] or "understand")
    return {
        "id": row["id"],
        "chapterId": row["chapter_id"],
        "questionType": q_type,
        "questionTypeLabel": QUESTION_TYPE_LABELS.get(q_type, "Понимание"),
        "difficulty": normalize_difficulty(row["difficulty"]),
        "stem": row["stem"],
        "options": row["options_json"] or [],
        "hint": row["hint"],
        "locator": format_locator(row["locator_json"], safe_for_question=True),
    }


@router.get("/courses/{course_id}/chapters/{chapter_id}")
def get_chapter_detail(
    course_id: int,
    chapter_id: int,
    ctx: StudentContext = Depends(get_student_context),
    db=Depends(connection),
):
    _ensure_course_access(db, course_id, ctx)
    ch = db.execute(
        text(
            """
            SELECT
                c.id, c.moodle_course_id, c.position, c.title, c.overview, c.est_minutes,
                c.lesson_md, c.summary_md, c.flashcards_json, c.citations_json,
                COALESCE(p.status, 'unlocked') AS progress_status,
                COALESCE(p.best_score_pct, 0) AS best_score_pct,
                COALESCE(p.attempts_count, 0) AS attempts_count,
                COALESCE(p.distinct_pass_days, '[]'::jsonb) AS distinct_pass_days
            FROM study_chapters c
            LEFT JOIN student_chapter_progress p
              ON p.chapter_id = c.id AND p.student_key = :sk
            WHERE c.id = :chid AND c.moodle_course_id = :cid
            """
        ),
        {"chid": chapter_id, "cid": course_id, "sk": ctx.student_key},
    ).mappings().first()
    if not ch:
        raise HTTPException(404, "Глава не найдена")

    questions = db.execute(
        text(
            """
            SELECT id, chapter_id, question_type, difficulty,
                   stem, options_json, hint, locator_json
            FROM study_questions
            WHERE chapter_id = :chid
            ORDER BY id
            """
        ),
        {"chid": chapter_id},
    ).mappings().all()

    return {
        "id": ch["id"],
        "courseId": ch["moodle_course_id"],
        "position": ch["position"],
        "title": ch["title"],
        "overview": ch["overview"],
        "estMinutes": ch["est_minutes"],
        "lessonMd": ch["lesson_md"],
        "summaryMd": ch["summary_md"],
        "flashcards": ch["flashcards_json"] or [],
        "citations": ch["citations_json"] or [],
        "progress": {
            "status": ch["progress_status"],
            "bestScorePct": ch["best_score_pct"],
            "attemptsCount": ch["attempts_count"],
            "passDaysCount": len(ch["distinct_pass_days"] or []),
        },
        "questions": [_serialize_public_question(q) for q in questions],
    }


@router.get("/courses/{course_id}/practice")
def get_practice_set(
    course_id: int,
    mode: str = Query("diagnostic", pattern="^(diagnostic|weak_drill|daily_review)$"),
    limit: int = Query(8, ge=1, le=20),
    ctx: StudentContext = Depends(get_student_context),
    db=Depends(connection),
):
    _ensure_course_access(db, course_id, ctx)
    if mode in ("weak_drill", "daily_review"):
        rows = db.execute(
            text(
                """
                SELECT q.id, q.chapter_id, q.question_type, q.difficulty,
                       q.stem, q.options_json, q.hint, q.locator_json
                FROM study_questions q
                JOIN study_chapters c ON c.id = q.chapter_id
                JOIN student_concept_state s
                  ON s.student_key = :sk
                 AND s.moodle_course_id = c.moodle_course_id
                 AND s.concept_key = q.concept_key
                WHERE c.moodle_course_id = :cid
                  AND (s.status = 'weak' OR (s.due_at IS NOT NULL AND s.due_at <= now()))
                ORDER BY CASE s.status WHEN 'weak' THEN 0 ELSE 1 END, s.due_at ASC NULLS LAST, q.id
                LIMIT :lim
                """
            ),
            {"sk": ctx.student_key, "cid": course_id, "lim": limit},
        ).mappings().all()
    else:
        rows = db.execute(
            text(
                """
                SELECT q.id, q.chapter_id, q.question_type, q.difficulty,
                       q.stem, q.options_json, q.hint, q.locator_json
                FROM study_questions q
                JOIN study_chapters c ON c.id = q.chapter_id
                WHERE c.moodle_course_id = :cid
                ORDER BY c.position, q.id
                LIMIT :lim
                """
            ),
            {"cid": course_id, "lim": limit},
        ).mappings().all()

    return {
        "courseId": course_id,
        "mode": mode,
        "questions": [_serialize_public_question(r) for r in rows],
    }


def _award_study_xp(
    db,
    student_key: str,
    user_id: str,
    reward_kind: str,
    entity_id: str,
    amount: int,
) -> int:
    """Idempotently award XP once per (student_key, reward_kind, entity_id)."""
    res = db.execute(
        text(
            """
            INSERT INTO student_study_xp (student_key, user_id, reward_kind, entity_id, amount)
            VALUES (:sk, :uid, :kind, :eid, :amt)
            ON CONFLICT (student_key, reward_kind, entity_id) DO NOTHING
            RETURNING amount
            """
        ),
        {"sk": student_key, "uid": user_id, "kind": reward_kind, "eid": entity_id, "amt": amount},
    ).scalar_one_or_none()
    return int(res or 0)


def _restore_replay_results(db, course_id: int, stored_json: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Restore full results & rewards for idempotency replay (supports both new dict and legacy list)."""
    if isinstance(stored_json, dict) and isinstance(stored_json.get("results"), list):
        return stored_json["results"], stored_json.get("rewards") or []

    # Legacy fallback: reconstruct from stored answer list + study_questions
    ans_list = stored_json if isinstance(stored_json, list) else []
    q_ids = [int(a["questionId"]) for a in ans_list if isinstance(a, dict) and "questionId" in a]
    if not q_ids:
        return [], []
    q_rows = db.execute(
        text(
            """
            SELECT q.id, q.concept_key, q.concept_title, q.options_json, q.correct_id,
                   q.explanation, q.verified_quote, q.source_title, q.source_url, q.locator_json
            FROM study_questions q
            JOIN study_chapters c ON c.id = q.chapter_id
            WHERE c.moodle_course_id = :cid AND q.id = ANY(:qids)
            """
        ),
        {"cid": course_id, "qids": q_ids},
    ).mappings().all()
    by_id = {r["id"]: r for r in q_rows}
    restored: list[dict[str, Any]] = []
    for a in ans_list:
        q = by_id.get(int(a["questionId"]))
        if not q:
            continue
        sel = str(a.get("selectedId") or "").strip()
        corr = str(q["correct_id"]).strip()
        opts = {o["id"]: o["text"] for o in (q["options_json"] or [])}
        restored.append(
            {
                "questionId": q["id"],
                "conceptKey": q["concept_key"],
                "conceptTitle": q["concept_title"],
                "correct": sel == corr,
                "selectedId": sel,
                "selectedText": opts.get(sel, sel),
                "correctId": corr,
                "correctText": opts.get(corr, corr),
                "explanation": q["explanation"],
                "verifiedQuote": q["verified_quote"],
                "sourceTitle": q["source_title"],
                "sourceUrl": q["source_url"],
                "locator": format_locator(q["locator_json"]),
                "nextReviewDays": 1.0,
            }
        )
    return restored, []


@router.post("/courses/{course_id}/submit")
def submit_quiz(
    course_id: int,
    payload: SubmitQuizRequest,
    ctx: StudentContext = Depends(get_student_context),
    db=Depends(connection),
):
    _ensure_course_access(db, course_id, ctx)
    # Idempotency guard against double-click / network retry (restores full results!)
    if payload.idempotencyKey:
        prev = db.execute(
            text(
                """
                SELECT id, answers_json, correct_count, total_count, score_pct, xp_awarded
                FROM student_quiz_attempts
                WHERE idempotency_key = :ikey AND student_key = :sk
                """
            ),
            {"ikey": payload.idempotencyKey, "sk": ctx.student_key},
        ).mappings().first()
        if prev:
            replay_results, replay_rewards = _restore_replay_results(db, course_id, prev["answers_json"])
            return {
                "attemptId": prev["id"],
                "duplicate": True,
                "studentKey": ctx.student_key,
                "correctCount": prev["correct_count"],
                "totalCount": prev["total_count"],
                "scorePct": prev["score_pct"],
                "xpAwarded": prev["xp_awarded"],
                "totalStudyXp": _student_xp_total(db, ctx.student_key),
                "rewards": replay_rewards,
                "results": replay_results,
            }

    # Anti-exploit: reject duplicate questionId submissions
    q_ids = [a.questionId for a in payload.answers]
    if len(q_ids) != len(set(q_ids)):
        raise HTTPException(400, "Обнаружены повторяющиеся ответы на один вопрос")

    ch_row = None
    total_chapter_questions = 0
    if payload.mode == "chapter_quiz" and payload.chapterId is None:
        raise HTTPException(400, "Для проверки главы необходимо указать chapterId")

    if payload.chapterId is not None:
        ch_row = db.execute(
            text(
                """
                SELECT id, title
                FROM study_chapters
                WHERE id = :chid AND moodle_course_id = :cid
                """
            ),
            {"chid": payload.chapterId, "cid": course_id},
        ).mappings().first()
        if not ch_row:
            raise HTTPException(404, "Глава не найдена в этом курсе")
        total_chapter_questions = int(
            db.execute(
                text("SELECT COUNT(*) FROM study_questions WHERE chapter_id = :chid"),
                {"chid": payload.chapterId},
            ).scalar_one()
            or 0
        )

    q_rows = db.execute(
        text(
            """
            SELECT q.id, q.chapter_id, q.concept_key, q.concept_title, q.stem,
                   q.options_json, q.correct_id, q.explanation, q.verified_quote,
                   q.source_title, q.source_url, q.locator_json
            FROM study_questions q
            JOIN study_chapters c ON c.id = q.chapter_id
            WHERE c.moodle_course_id = :cid AND q.id = ANY(:qids)
            """
        ),
        {"cid": course_id, "qids": q_ids},
    ).mappings().all()
    by_id = {r["id"]: r for r in q_rows}
    if len(by_id) != len(q_ids):
        raise HTTPException(400, "Часть вопросов не найдена в этом курсе")

    if payload.mode == "chapter_quiz":
        if any(by_id[qid]["chapter_id"] != payload.chapterId for qid in q_ids):
            raise HTTPException(400, "Все вопросы должны принадлежать выбранной главе")

    now_utc = datetime.now(timezone.utc)
    today_msk = now_utc.astimezone(MSK_TZ).date().isoformat()
    results = []
    correct_count = 0
    any_hint_used = False

    for ans in payload.answers:
        q = by_id[ans.questionId]
        is_correct = ans.selectedId.strip() == str(q["correct_id"]).strip()
        if is_correct:
            correct_count += 1
        if ans.usedHint:
            any_hint_used = True

        opts = {o["id"]: o["text"] for o in (q["options_json"] or [])}
        chosen_text = opts.get(ans.selectedId, ans.selectedId)
        correct_text = opts.get(q["correct_id"], q["correct_id"])

        # Update SM-2 concept state + Error Notes (with 6h anti-spam & 'help does not count')
        prev_state = db.execute(
            text(
                """
                SELECT attempts, correct_count, status, interval_days, ease,
                       streak, lapses, error_note, last_review_at
                FROM student_concept_state
                WHERE student_key = :sk AND moodle_course_id = :cid AND concept_key = :ckey
                """
            ),
            {"sk": ctx.student_key, "cid": course_id, "ckey": q["concept_key"]},
        ).mappings().first()
        nxt = sm2_update(
            dict(prev_state) if prev_state else None,
            is_correct,
            now_utc,
            used_hint=ans.usedHint,
        )
        if not is_correct:
            err_note = f"Выбрано: «{chosen_text}». Верно: «{correct_text}»."
        elif nxt["status"] == "mastered":
            err_note = ""
        else:
            err_note = prev_state["error_note"] if prev_state else ""

        db.execute(
            text(
                """
                INSERT INTO student_concept_state (
                    student_key, moodle_course_id, concept_key, concept_title,
                    attempts, correct_count, status, error_note,
                    interval_days, ease, streak, lapses, due_at, last_review_at
                )
                VALUES (
                    :sk, :cid, :ckey, :ctitle,
                    :att, :corr, :st, :enote,
                    :ival, :ease, :streak, :lapses, :due, :lrev
                )
                ON CONFLICT (student_key, moodle_course_id, concept_key) DO UPDATE SET
                    attempts = EXCLUDED.attempts,
                    correct_count = EXCLUDED.correct_count,
                    status = EXCLUDED.status,
                    error_note = EXCLUDED.error_note,
                    interval_days = EXCLUDED.interval_days,
                    ease = EXCLUDED.ease,
                    streak = EXCLUDED.streak,
                    lapses = EXCLUDED.lapses,
                    due_at = EXCLUDED.due_at,
                    last_review_at = EXCLUDED.last_review_at
                """
            ),
            {
                "sk": ctx.student_key,
                "cid": course_id,
                "ckey": q["concept_key"],
                "ctitle": q["concept_title"],
                "att": nxt["attempts"],
                "corr": nxt["correct_count"],
                "st": nxt["status"],
                "enote": err_note,
                "ival": nxt["interval_days"],
                "ease": nxt["ease"],
                "streak": nxt["streak"],
                "lapses": nxt["lapses"],
                "due": nxt["due_at"],
                "lrev": nxt["last_review_at"],
            },
        )

        results.append(
            {
                "questionId": q["id"],
                "conceptKey": q["concept_key"],
                "conceptTitle": q["concept_title"],
                "correct": is_correct,
                "selectedId": ans.selectedId,
                "selectedText": chosen_text,
                "correctId": q["correct_id"],
                "correctText": correct_text,
                "explanation": q["explanation"],
                "verifiedQuote": q["verified_quote"],
                "sourceTitle": q["source_title"],
                "sourceUrl": q["source_url"],
                "locator": format_locator(q["locator_json"]),
                "nextReviewDays": nxt["interval_days"],
            }
        )

    # Anti-exploit scoring: chapter_quiz divides by TOTAL questions in the chapter
    if payload.mode == "chapter_quiz" and total_chapter_questions > 0:
        total_count = max(total_chapter_questions, len(results))
    else:
        total_count = len(results)
    score_pct = int(round((correct_count / total_count) * 100)) if total_count else 0

    rewards: list[dict[str, Any]] = []
    xp_awarded = 0

    # Update chapter progress & award chapter/course XP using stable chapter slug entity_id
    if payload.chapterId is not None and ch_row is not None:
        ch_entity_id = f"course:{course_id}:ch:{slugify_chapter(ch_row['title'])}"
        prev_ch = db.execute(
            text(
                """
                SELECT status, best_score_pct, attempts_count, distinct_pass_days
                FROM student_chapter_progress
                WHERE student_key = :sk AND chapter_id = :chid
                """
            ),
            {"sk": ctx.student_key, "chid": payload.chapterId},
        ).mappings().first()
        pass_days = list(prev_ch["distinct_pass_days"] or []) if prev_ch else []
        passed_now = score_pct >= 70
        if passed_now and not any_hint_used and today_msk not in pass_days:
            pass_days.append(today_msk)

        best_score = max(int(prev_ch["best_score_pct"]) if prev_ch else 0, score_pct)
        attempts_count = (int(prev_ch["attempts_count"]) if prev_ch else 0) + 1
        prev_status = prev_ch["status"] if prev_ch else "unlocked"
        if len(pass_days) >= 2:
            new_status = "mastered"
        elif passed_now or prev_status in ("passed", "mastered"):
            new_status = "mastered" if prev_status == "mastered" else "passed"
        else:
            new_status = "in_progress"

        db.execute(
            text(
                """
                INSERT INTO student_chapter_progress (
                    student_key, user_id, chapter_id, status, best_score_pct,
                    attempts_count, distinct_pass_days, last_attempt_at
                )
                VALUES (:sk, :uid, :chid, :st, :best, :att, CAST(:days AS jsonb), now())
                ON CONFLICT (student_key, chapter_id) DO UPDATE SET
                    status = EXCLUDED.status,
                    best_score_pct = EXCLUDED.best_score_pct,
                    attempts_count = EXCLUDED.attempts_count,
                    distinct_pass_days = EXCLUDED.distinct_pass_days,
                    last_attempt_at = now()
                """
            ),
            {
                "sk": ctx.student_key,
                "uid": ctx.user_id,
                "chid": payload.chapterId,
                "st": new_status,
                "best": best_score,
                "att": attempts_count,
                "days": json.dumps(pass_days),
            },
        )

        if passed_now:
            got = _award_study_xp(
                db, ctx.student_key, ctx.user_id, "chapter_pass", ch_entity_id, XP_CHAPTER_PASS
            )
            if got > 0:
                xp_awarded += got
                rewards.append({"kind": "chapter_pass", "label": "Глава пройдена", "amount": got})

        if new_status == "mastered":
            got = _award_study_xp(
                db, ctx.student_key, ctx.user_id, "chapter_mastered", ch_entity_id, XP_CHAPTER_MASTERED
            )
            if got > 0:
                xp_awarded += got
                rewards.append({"kind": "chapter_mastered", "label": "Глава освоена (2 разных дня)", "amount": got})

        # Check if ALL chapters with questions in this course are now passed/mastered
        remaining = int(
            db.execute(
                text(
                    """
                    SELECT COUNT(*)
                    FROM study_chapters c
                    LEFT JOIN student_chapter_progress p
                      ON p.chapter_id = c.id AND p.student_key = :sk
                    WHERE c.moodle_course_id = :cid
                      AND EXISTS (SELECT 1 FROM study_questions q WHERE q.chapter_id = c.id)
                      AND COALESCE(p.status, 'unlocked') NOT IN ('passed', 'mastered')
                    """
                ),
                {"sk": ctx.student_key, "cid": course_id},
            ).scalar_one()
            or 0
        )
        if remaining == 0:
            got = _award_study_xp(
                db, ctx.student_key, ctx.user_id, "course_mastered", f"course:{course_id}", XP_COURSE_MASTERED
            )
            if got > 0:
                xp_awarded += got
                rewards.append({"kind": "course_mastered", "label": "Весь курс пройден", "amount": got})

    # Daily SM-2 review bonus (max once per day per student)
    if payload.mode in ("weak_drill", "daily_review") and score_pct >= 70 and total_count >= 1:
        got = _award_study_xp(
            db, ctx.student_key, ctx.user_id, "daily_review", f"review:{today_msk}", XP_DAILY_REVIEW
        )
        if got > 0:
            xp_awarded += got
            rewards.append({"kind": "daily_review", "label": "Закрыто повторение ошибок", "amount": got})

    attempt_store = {
        "answers": [a.model_dump() for a in payload.answers],
        "results": results,
        "rewards": rewards,
    }
    attempt_id = db.execute(
        text(
            """
            INSERT INTO student_quiz_attempts (
                idempotency_key, student_key, user_id, moodle_course_id, chapter_id,
                mode, answers_json, correct_count, total_count, score_pct, xp_awarded
            )
            VALUES (
                :ikey, :sk, :uid, :cid, :chid,
                :mode, CAST(:ans AS jsonb), :corr, :tot, :pct, :xp
            )
            RETURNING id
            """
        ),
        {
            "ikey": payload.idempotencyKey,
            "sk": ctx.student_key,
            "uid": ctx.user_id,
            "cid": course_id,
            "chid": payload.chapterId,
            "mode": payload.mode,
            "ans": json.dumps(attempt_store, ensure_ascii=False),
            "corr": correct_count,
            "tot": total_count,
            "pct": score_pct,
            "xp": xp_awarded,
        },
    ).scalar_one()

    return {
        "attemptId": attempt_id,
        "duplicate": False,
        "studentKey": ctx.student_key,
        "correctCount": correct_count,
        "totalCount": total_count,
        "scorePct": score_pct,
        "xpAwarded": xp_awarded,
        "totalStudyXp": _student_xp_total(db, ctx.student_key),
        "rewards": rewards,
        "results": results,
    }


@router.post("/courses/{course_id}/ask")
def ask_course(
    course_id: int,
    payload: AskRequest,
    ctx: StudentContext = Depends(get_student_context),
    db=Depends(connection),
):
    _ensure_course_access(db, course_id, ctx)
    query_text = payload.question.strip()
    query_stems = extract_query_stems(query_text)

    # Optional chapter context boost
    active_chapter_slug = ""
    if payload.chapterId is not None:
        ch_title = db.execute(
            text(
                """
                SELECT title FROM study_chapters
                WHERE id = :chid AND moodle_course_id = :cid
                """
            ),
            {"chid": payload.chapterId, "cid": course_id},
        ).scalar_one_or_none()
        if ch_title:
            active_chapter_slug = slugify_chapter(str(ch_title))

    def _matches_active_chapter(section_name: str | None, locator: dict[str, Any] | None) -> bool:
        if not active_chapter_slug:
            return False
        sec = section_name or (locator.get("section") if isinstance(locator, dict) else "") or ""
        return bool(sec) and slugify_chapter(str(sec)) == active_chapter_slug

    # Load all course chunks (NO LIMIT 120!) for Russian-stemmed lexical scoring & hybrid RRF
    all_rows = db.execute(
        text(
            """
            SELECT c.id, c.chunk_text, c.locator_json,
                   s.title AS source_title, s.sdo_url AS source_url, s.section_name
            FROM study_chunks c
            JOIN study_sources s ON s.id = c.source_id
            WHERE c.moodle_course_id = :cid
            ORDER BY c.id
            """
        ),
        {"cid": course_id},
    ).mappings().all()

    lex_by_id: dict[int, float] = {}
    lex_ranked: list[tuple[float, dict[str, Any]]] = []
    for r in all_rows:
        sc = score_chunk_lexical(query_stems, r["chunk_text"] or "", r["source_title"] or "")
        if sc > 0.0:
            if _matches_active_chapter(r["section_name"], r["locator_json"]):
                sc = round(sc * 1.25, 4)
            lex_by_id[int(r["id"])] = sc
            lex_ranked.append((sc, dict(r)))
    lex_ranked.sort(key=lambda pair: pair[0], reverse=True)

    # 1. Semantic retrieval with bge-m3 + pgvector cosine similarity (threshold >= 0.45 or hybrid RRF)
    used_vector = False
    retrieved: list[dict[str, Any]] = []
    q_embs = embed_texts_bge_m3([query_text])
    q_vec = q_embs[0] if q_embs else None
    if q_vec is not None:
        vec_rows = db.execute(
            text(
                """
                SELECT c.id, c.chunk_text, c.locator_json,
                       s.title AS source_title, s.sdo_url AS source_url, s.section_name,
                       1 - (c.embedding <=> CAST(:v AS vector)) AS score
                FROM study_chunks c
                JOIN study_sources s ON s.id = c.source_id
                WHERE c.moodle_course_id = :cid AND c.embedding IS NOT NULL
                ORDER BY c.embedding <=> CAST(:v AS vector)
                LIMIT 12
                """
            ),
            {"cid": course_id, "v": json.dumps(q_vec)},
        ).mappings().all()

        vec_candidates: list[tuple[float, dict[str, Any]]] = []
        for r in vec_rows:
            cid_row = int(r["id"])
            sim = float(r["score"] or 0.0)
            if _matches_active_chapter(r["section_name"], r["locator_json"]):
                sim += 0.05
            has_lex = lex_by_id.get(cid_row, 0.0) > 0.0
            if sim >= 0.45 or (sim >= 0.35 and has_lex):
                vec_candidates.append((sim, dict(r)))

        if vec_candidates:
            used_vector = True
            # Hybrid RRF fusion when lexical signal is also present
            rrf_scores: dict[int, float] = {}
            rows_by_id: dict[int, dict[str, Any]] = {}
            for rank, (_, r) in enumerate(vec_candidates, start=1):
                rid = int(r["id"])
                rrf_scores[rid] = rrf_scores.get(rid, 0.0) + 1.0 / (60.0 + rank)
                rows_by_id[rid] = r
            for rank, (_, r) in enumerate(lex_ranked[:8], start=1):
                rid = int(r["id"])
                if rid in rows_by_id:
                    rrf_scores[rid] += 1.0 / (60.0 + rank)
            ordered_ids = sorted(rrf_scores.keys(), key=lambda rid: rrf_scores[rid], reverse=True)
            retrieved = [
                {
                    "chunk_text": rows_by_id[rid]["chunk_text"],
                    "locator": rows_by_id[rid]["locator_json"],
                    "source_title": rows_by_id[rid]["source_title"],
                    "source_url": rows_by_id[rid]["source_url"],
                    "score": float(rrf_scores[rid]),
                }
                for rid in ordered_ids[:4]
            ]

    # 2. Russian-stemmed lexical retrieval fallback when bge-m3 is offline or found no vector hits
    if not retrieved and lex_ranked:
        retrieved = [
            {
                "chunk_text": r["chunk_text"],
                "locator": r["locator_json"],
                "source_title": r["source_title"],
                "source_url": r["source_url"],
                "score": float(sc),
            }
            for sc, r in lex_ranked[:4]
        ]

    out = synthesize_rag_answer(query_text, retrieved)
    return {
        "courseId": course_id,
        "retrievalMode": "bge-m3" if used_vector else "keyword",
        **out,
    }
