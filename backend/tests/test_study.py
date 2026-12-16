from datetime import datetime, timedelta, timezone
from urllib.parse import quote

import pytest
from sqlalchemy import text as sql_text

from app import study_engine
from app.study_engine import (
    chunk_material,
    locate_quote,
    ru_stem,
    sanitize_material_text,
    sm2_update,
    synthesize_rag_answer,
)


SAMPLE_MATERIALS = {
    "subjectName": "Инструменты девопс",
    "demo": True,
    "items": [
        {
            "modId": "resource-101",
            "kind": "pdf",
            "title": "Лекция 1. Git и контейнеризация",
            "topic": "Git и Docker",
            "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=101",
            "text": (
                "[Стр. 1]\n"
                "Репозиторий — хранилище истории проекта и всех его версий.\n"
                "Коммит — зафиксированное состояние файлов с сообщением об изменениях.\n"
                "[Стр. 2]\n"
                "Контейнер — изолированный экземпляр приложения, запущенный из образа.\n"
                "Образ — неизменяемый шаблон с файлами и зависимостями приложения.\n"
            ),
        },
        {
            "modId": "resource-102",
            "kind": "pptx",
            "title": "Лекция 2. CI/CD пайплайны",
            "topic": "CI/CD и автоматизация",
            "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=102",
            "text": (
                "[Слайд 1]\n"
                "Пайплайн — последовательность автоматических этапов сборки, тестирования и доставки.\n"
                "Артефакт — сохранённый результат выполнения этапа сборки.\n"
                "[Слайд 2]\n"
                "Раннер — агент-исполнитель, который запускает задачи из конфигурации пайплайна.\n"
            ),
        },
    ],
}


def _headers(student_code: str, group: str = "ЭФБО-13-24") -> dict[str, str]:
    return {
        "x-api-key": "demo-student",
        "X-Demo-Student": quote(student_code),
        "X-Demo-Group": quote(group),
    }


def _staff_headers(group: str = "ЭФБО-13-24") -> dict[str, str]:
    return {
        "x-api-key": "demo-staff",
        "X-Demo-Group": quote(group),
    }


def _get_answer_map(client, course_id: int) -> dict[int, str]:
    """Read server-only correct_id directly from test DB (since public API never leaks it!)."""
    from app.db import connection
    from app.main import app

    db = app.dependency_overrides[connection]()
    rows = db.execute(
        sql_text(
            """
            SELECT q.id, q.correct_id
            FROM study_questions q
            JOIN study_chapters c ON c.id = q.chapter_id
            WHERE c.moodle_course_id = :cid
            """
        ),
        {"cid": course_id},
    ).mappings().all()
    return {int(r["id"]): str(r["correct_id"]) for r in rows}


def _assert_public_question_no_leak(q: dict, correct_id: str | None = None) -> None:
    forbidden = {"correctId", "correct_id", "conceptTitle", "conceptKey", "explanation", "verifiedQuote"}
    assert forbidden.isdisjoint(q.keys()), f"Leaked private keys: {forbidden & set(q.keys())}"
    assert q["questionTypeLabel"] in {
        "Определение",
        "Понимание",
        "Сравнение",
        "Последовательность",
        "Применение",
    }
    assert q["difficulty"] in {"basic", "medium", "hard"}
    assert 3 <= len(q["options"]) <= 4
    fake_placeholders = {"внешний интерфейс", "недостаточно данных в лекции", "вспомогательный параметр"}
    opt_texts = [o["text"] for o in q["options"]]
    for t in opt_texts:
        assert t.strip().lower() not in fake_placeholders
    # Check no duplicate options by Russian stem
    opt_sigs = [tuple(ru_stem(w) for w in t.lower().split()) for t in opt_texts]
    assert len(opt_sigs) == len(set(opt_sigs)), f"Morphological duplicate options: {opt_texts}"

    if correct_id is not None:
        ans_text = next(o["text"] for o in q["options"] if o["id"] == correct_id)
        if q["questionType"] == "definition":
            assert not study_engine._leaks_answer(ans_text, q["stem"]), (
                f"Answer '{ans_text}' leaked in stem: {q['stem']}"
            )
        assert not study_engine._leaks_answer(ans_text, q["hint"]), (
            f"Answer '{ans_text}' leaked in hint: {q['hint']}"
        )


def test_group_shared_cache_contracts_and_individual_xp(client, monkeypatch):
    monkeypatch.setenv("STUDY_DISABLE_OLLAMA", "1")
    course_id = 77101

    # 1. Staff ingests course materials once for ЭФБО-13-24
    r1 = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json=SAMPLE_MATERIALS,
        headers=_staff_headers("ЭФБО-13-24"),
    )
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["cachedForGroup"] is False
    assert d1["sourceCount"] == 2
    assert len(d1["chapters"]) == 2
    assert all(ch["status"] == "unlocked" for ch in d1["chapters"])
    assert len(d1["examTraps"]) >= 1
    assert "Шпаргалка" in d1["quickRefMd"]

    # P0-2 strict contract for examTraps (must have warning, explanation, locator!)
    for trap in d1["examTraps"]:
        assert {"id", "topic", "title", "warning", "explanation", "sourceTitle", "sourceUrl", "locator"} <= set(
            trap.keys()
        )
        assert trap["warning"]
        assert trap["explanation"]
        assert trap["locator"]

    # 2. Student 2 from the SAME group gets instant cached Study Pack without hitting SDO
    r2 = client.get(
        f"/api/study/courses/{course_id}",
        headers=_headers("00Д0003", "ЭФБО-13-24"),
    )
    assert r2.status_code == 200, r2.text
    d2 = r2.json()
    assert d2["cachedForGroup"] is True
    assert d2["studentKey"] == "00Д0003"
    assert len(d2["chapters"]) == 2

    gc = client.get("/api/study/group-courses", headers=_headers("00Д0003", "ЭФБО-13-24"))
    assert gc.status_code == 200
    assert any(c["courseId"] == course_id for c in gc.json()["courses"])

    # 3. Anti-cheat & strict P0-1/P0-2 contracts on GET chapter
    ch1_id = d1["chapters"][0]["id"]
    ch_resp = client.get(
        f"/api/study/courses/{course_id}/chapters/{ch1_id}",
        headers=_headers("00Д0001"),
    )
    assert ch_resp.status_code == 200
    ch_data = ch_resp.json()
    assert len(ch_data["questions"]) >= 3
    assert len(ch_data["flashcards"]) >= 3
    assert len(ch_data["citations"]) >= 2

    # Strict P0-2 Flashcards contract: {id, term, definition, sourceTitle, sourceUrl, locator}
    for fc in ch_data["flashcards"]:
        assert set(fc.keys()) == {"id", "term", "definition", "sourceTitle", "sourceUrl", "locator"}
        assert fc["term"] and fc["definition"]

    # Strict P0-2 Chapter Citations contract: {sourceTitle, sourceUrl, locator, quote}
    for cit in ch_data["citations"]:
        assert set(cit.keys()) == {"sourceTitle", "sourceUrl", "locator", "quote"}
        assert cit["sourceTitle"] and cit["quote"]

    ans_map = _get_answer_map(client, course_id)
    q_types = set()
    for q in ch_data["questions"]:
        _assert_public_question_no_leak(q, ans_map[q["id"]])
        q_types.add(q["questionType"])
    assert len(q_types) >= 2, f"Expected diverse question types, got {q_types}"

    # 4. Student 1 submits all questions in chapter 1 correctly -> earns chapter_pass XP
    answers_s1 = [{"questionId": q["id"], "selectedId": ans_map[q["id"]]} for q in ch_data["questions"]]
    sub1 = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={
            "chapterId": ch1_id,
            "mode": "chapter_quiz",
            "answers": answers_s1,
            "idempotencyKey": "s1-ch1-attempt-1",
        },
        headers=_headers("00Д0001"),
    )
    assert sub1.status_code == 200, sub1.text
    s1_res = sub1.json()
    assert s1_res["scorePct"] == 100
    assert s1_res["xpAwarded"] == 15
    assert s1_res["totalStudyXp"] == 15
    assert len(s1_res["results"]) == len(ch_data["questions"])
    for item in s1_res["results"]:
        assert item["conceptTitle"]
        assert item["conceptKey"]
        assert item["verifiedQuote"]
        assert item["explanation"] != item["verifiedQuote"]

    # Idempotency replay restores FULL results & rewards (never empty results!)
    replay = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={
            "chapterId": ch1_id,
            "mode": "chapter_quiz",
            "answers": answers_s1,
            "idempotencyKey": "s1-ch1-attempt-1",
        },
        headers=_headers("00Д0001"),
    )
    assert replay.status_code == 200
    rep_data = replay.json()
    assert rep_data["duplicate"] is True
    assert len(rep_data["results"]) == len(ch_data["questions"])
    assert len(rep_data["rewards"]) == 1

    # Re-submitting same chapter with NEW idempotency key does NOT double-award chapter_pass XP
    sub1_repeat = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={
            "chapterId": ch1_id,
            "mode": "chapter_quiz",
            "answers": answers_s1,
            "idempotencyKey": "s1-ch1-attempt-2",
        },
        headers=_headers("00Д0001"),
    )
    assert sub1_repeat.status_code == 200
    assert sub1_repeat.json()["xpAwarded"] == 0
    assert sub1_repeat.json()["totalStudyXp"] == 15

    # Student 2 still has 0 XP and independent progress!
    xp_s2 = client.get("/api/study/xp", headers=_headers("00Д0003"))
    assert xp_s2.status_code == 200
    assert xp_s2.json()["studyXp"] == 0

    # 5. Student 2 answers WRONG -> enters SM-2 weak queue -> passes weak drill -> earns daily_review XP
    wrong_answers = []
    for q in ch_data["questions"]:
        corr = ans_map[q["id"]]
        wrong_opt = next(o["id"] for o in q["options"] if o["id"] != corr)
        wrong_answers.append({"questionId": q["id"], "selectedId": wrong_opt})

    sub2_wrong = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={"chapterId": ch1_id, "mode": "chapter_quiz", "answers": wrong_answers},
        headers=_headers("00Д0003"),
    )
    assert sub2_wrong.status_code == 200
    assert sub2_wrong.json()["scorePct"] == 0
    assert sub2_wrong.json()["xpAwarded"] == 0

    weak_set = client.get(
        f"/api/study/courses/{course_id}/practice?mode=weak_drill",
        headers=_headers("00Д0003"),
    )
    assert weak_set.status_code == 200
    weak_qs = weak_set.json()["questions"]
    assert len(weak_qs) >= 2
    for q in weak_qs:
        _assert_public_question_no_leak(q, ans_map[q["id"]])

    drill_answers = [{"questionId": q["id"], "selectedId": ans_map[q["id"]]} for q in weak_qs]
    sub2_drill = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={"mode": "weak_drill", "answers": drill_answers},
        headers=_headers("00Д0003"),
    )
    assert sub2_drill.status_code == 200
    assert sub2_drill.json()["xpAwarded"] == 10
    assert sub2_drill.json()["totalStudyXp"] == 10

    # 6. RAG Q&A grounded strictly in SDO chunks with P0-2 citations contract
    ask_ok = client.post(
        f"/api/study/courses/{course_id}/ask",
        json={"question": "Зачем нужны контейнеры и образы?"},
        headers=_headers("00Д0003"),
    )
    assert ask_ok.status_code == 200
    ask_data = ask_ok.json()
    assert ask_data["grounded"] is True
    assert ask_data["retrievalMode"] == "keyword"
    assert len(ask_data["citations"]) >= 1
    for c in ask_data["citations"]:
        assert set(c.keys()) == {"sourceTitle", "sourceUrl", "locator", "excerpt"}
        assert c["sourceTitle"] and c["excerpt"]
    assert any("стр. 2" in c["locator"] for c in ask_data["citations"])

    ask_ooc = client.post(
        f"/api/study/courses/{course_id}/ask",
        json={"question": "Кто написал роман Война и мир?"},
        headers=_headers("00Д0003"),
    )
    assert ask_ooc.status_code == 200
    assert ask_ooc.json()["grounded"] is False
    assert ask_ooc.json()["citations"] == []


def test_five_real_mirea_sdo_materials_and_zero_leak(client, monkeypatch):
    """End-to-end verification across all 5 real MIREA SDO lecture/lab/slide/book/dirty-PDF formats."""
    monkeypatch.setenv("STUDY_DISABLE_OLLAMA", "1")
    course_id = 77205

    real_mirea_payload = {
        "subjectName": "Операционные системы и облачные технологии",
        "demo": False,
        "items": [
            # 1. Russian academic prose WITHOUT em-dashes + garbage figure/table/note lines
            {
                "modId": "pdf-os-prose",
                "kind": "pdf",
                "title": "Лекция 1. Процессы и планирование ОС",
                "topic": "1. Процессы и синхронизация",
                "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=201",
                "text": (
                    "[Стр. 1]\n"
                    "Введение — краткий обзор курса операционных систем.\n"
                    "Под процессом понимается выполняющаяся программа вместе с выделенными ей ресурсами и адресным пространством.\n"
                    "Потоком называется минимальная единица исполнения внутри процесса, разделяющая его адресное пространство.\n"
                    "Рисунок 1 — Диаграмма состояний жизненного цикла задачи.\n"
                    "[Стр. 2]\n"
                    "Планировщик представляет собой подсистему ядра, распределяющую процессорное время между готовыми задачами.\n"
                    "Дедлок является ситуацией, при которой два или более потока бесконечно ждут освобождения ресурсов.\n"
                    "Определение: мьютекс — это примитив синхронизации, обеспечивающий взаимное исключение для критической секции.\n"
                    "Кэширование определяется как сохранение часто запрашиваемых данных в быстрой памяти для ускорения доступа.\n"
                    "Таблица 2 — Сравнение алгоритмов планирования (т. е. FIFO, SJF и др.).\n"
                    "Пример — настройка приоритетов системной службы.\n"
                    "Примечание — параметры зависят от версии ядра.\n"
                    "Список литературы — Таненбаум Э. Современные операционные системы.\n"
                ),
            },
            # 2. PPTX slides with headings + short & long bullets
            {
                "modId": "pptx-acid-docker",
                "kind": "pptx",
                "title": "Презентация 2. Транзакции и Docker",
                "topic": "2. Транзакции и архитектура Docker",
                "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=202",
                "text": (
                    "[Слайд 1]\n"
                    "Свойства ACID\n"
                    "- Атомарность\n"
                    "- Согласованность\n"
                    "- Изолированность\n"
                    "- Долговечность\n"
                    "[Слайд 2]\n"
                    "Компоненты Docker\n"
                    "- Демон dockerd — фоновая служба, управляющая сборкой образов и запуском окружений\n"
                    "- Реестр образов — централизованное хранилище версий упакованных приложений\n"
                    "- Клиент CLI — консольный интерфейс разработчика для управления сервисами\n"
                    "- Том хранения — постоянная область файловой системы вне жизненного цикла сервиса\n"
                ),
            },
            # 3. DOCX lab manual with pipe table, numbered algorithm (4 steps), and code block
            {
                "modId": "docx-lab-docker",
                "kind": "docx",
                "title": "Практикум 3. Сборка Dockerfile и деплой",
                "topic": "3. Практикум по Dockerfile",
                "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=203",
                "text": (
                    "Инструкции Dockerfile\n"
                    "Директива | Назначение\n"
                    "FROM | Задаёт базовый родительский шаблон для сборки\n"
                    "WORKDIR | Устанавливает рабочую директорию внутри сборочной среды\n"
                    "COPY | Переносит локальные файлы проекта в файловую систему сборки\n"
                    "ENTRYPOINT | Назначает главную исполняемую команду при старте сервиса\n\n"
                    "Алгоритм выкладки релиза:\n"
                    "1. Подготовить конфигурацию окружения и зафиксировать версии библиотек\n"
                    "2. Выполнить сборку неизменяемого артефакта по спецификации\n"
                    "3. Прогнать автоматические тесты в изолированном стенде\n"
                    "4. Опубликовать проверенный релиз в корпоративный реестр\n\n"
                    "FROM python:3.12-slim\n"
                    "WORKDIR /app\n"
                    "COPY requirements.txt .\n"
                    "RUN pip install -r requirements.txt\n"
                    "CMD [\"python\", \"main.py\"]\n"
                ),
            },
            # 4. Multi-chapter Moodle Book with [Глава: ...] markers
            {
                "modId": "book-sql-norm",
                "kind": "book",
                "title": "Электронный учебник по СУБД",
                "topic": "4. Реляционные БД и нормализация",
                "url": "https://online-edu.mirea.ru/mod/book/view.php?id=204",
                "text": (
                    "[Глава: 1. Реляционная модель]\n"
                    "Первичный ключ — уникальный идентификатор каждой записи в отношении.\n"
                    "Внешний ключ — атрибут, ссылающийся на идентификатор записи в другой таблице.\n"
                    "Кортеж — упорядоченный набор значений атрибутов, образующий одну строку.\n"
                    "[Глава: 2. Нормализация]\n"
                    "Нормализация — пошаговое устранение избыточности и аномалий обновления данных.\n"
                    "Индекс — вспомогательная структура поиска, ускоряющая выборку записей по ключу.\n"
                ),
            },
            # 5a. Dirty PDF with repeating MIREA headers, bare page numbers, and hyphenated word breaks
            {
                "modId": "pdf-dirty-cloud",
                "kind": "pdf",
                "title": "Лекция 5. Облачная инфраструктура",
                "topic": "5. Облачные вычисления",
                "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=205",
                "text": (
                    "[Стр. 1]\n"
                    "РТУ МИРЭА | Институт информационных технологий\n"
                    "В современной разработке контей-\n"
                    "неризация представляет собой метод изоляции приложений на уровне ядра ОС.\n"
                    "- 1 -\n"
                    "[Стр. 2]\n"
                    "РТУ МИРЭА | Институт информационных технологий\n"
                    "Под орке-\n"
                    "страцией понимается автоматическое управление жизненным циклом и масштабированием узлов.\n"
                    "Стр. 2\n"
                    "[Стр. 3]\n"
                    "РТУ МИРЭА | Институт информационных технологий\n"
                    "Балансировщик — сетевой компонент, распределяющий входящий трафик между серверами.\n"
                    "Микросервис — автономный программный модуль, разворачиваемый и масштабируемый независимо.\n"
                    "3\n"
                ),
            },
            # 5b. Empty scan PDF (ONLY repeating MIREA headers and bare page numbers -> empty_scan!)
            {
                "modId": "pdf-empty-scan",
                "kind": "pdf",
                "title": "Скан методички 1998 года",
                "topic": "6. Сканированный архив",
                "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=206",
                "text": (
                    "[Стр. 1]\n"
                    "РТУ МИРЭА | Институт информационных технологий\n"
                    "- 1 -\n"
                    "[Стр. 2]\n"
                    "РТУ МИРЭА | Институт информационных технологий\n"
                    "Стр. 2\n"
                    "[Стр. 3]\n"
                    "РТУ МИРЭА | Институт информационных технологий\n"
                    "3\n"
                ),
            },
        ],
    }

    resp = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json=real_mirea_payload,
        headers=_staff_headers("ЭФБО-13-24"),
    )
    assert resp.status_code == 200, resp.text
    overview = resp.json()

    # Empty scan MUST NOT create a garbage chapter; only 5 real chapters exist!
    assert len(overview["chapters"]) == 5
    chapter_titles = [c["title"] for c in overview["chapters"]]
    assert "6. Сканированный архив" not in chapter_titles
    assert overview["warning"] == ""

    # Empty scan IS visible in sources with parseStatus == 'empty_scan' and charCount == 0
    scan_src = next(s for s in overview["sources"] if s["modId"] == "pdf-empty-scan")
    assert scan_src["parseStatus"] == "empty_scan"
    assert scan_src["charCount"] == 0

    ans_map = _get_answer_map(client, course_id)
    all_question_types: set[str] = set()
    all_correct_positions: set[str] = set()
    garbage_structural = (
        "рисунок",
        "таблица 2",
        "пример",
        "примечание",
        "список литературы",
        "рту мирэа",
        "директива",
    )
    garbage_participles = ("выполняющаяся", "распределяющую")

    for ch_summary in overview["chapters"]:
        ch_resp = client.get(
            f"/api/study/courses/{course_id}/chapters/{ch_summary['id']}",
            headers=_headers("00Д0010"),
        )
        assert ch_resp.status_code == 200
        ch = ch_resp.json()

        # Check flashcards & terms have NO garbage or bare participles
        fc_terms_low = [fc["term"].lower() for fc in ch["flashcards"]]
        for term_low in fc_terms_low:
            for bad in (*garbage_structural, *garbage_participles):
                assert bad not in term_low, f"Garbage term '{term_low}' in chapter '{ch['title']}'"

        # Chapter-specific format checks
        if "Процессы" in ch["title"]:
            assert any("процесс" in t for t in fc_terms_low)
            assert any("поток" in t for t in fc_terms_low)
            assert any("планировщик" in t for t in fc_terms_low)
            assert any("мьютекс" in t for t in fc_terms_low)
            assert any("кэширование" in t for t in fc_terms_low)
            # "это " must be stripped from definitions
            for fc in ch["flashcards"]:
                assert not fc["definition"].lower().startswith("это ")

        if "Транзакции" in ch["title"]:
            assert "Атомарность" in ch["lessonMd"]
            assert "Долговечность" in ch["lessonMd"]

        if "Dockerfile" in ch["title"]:
            assert "```dockerfile" in ch["lessonMd"]
            assert "FROM python:3.12-slim" in ch["lessonMd"]
            assert "1. Подготовить конфигурацию" in ch["lessonMd"]
            assert any(q["questionType"] == "sequence" for q in ch["questions"])
            # Code lines must NOT leak into question stems
            for q in ch["questions"]:
                assert "pip install" not in q["stem"]

        if "Облачные" in ch["title"]:
            assert "контейнеризация" in ch["lessonMd"].lower()
            assert "оркестрация" in ch["lessonMd"].lower() or "оркестрацией" in ch["lessonMd"].lower()
            assert "рту мирэа" not in ch["lessonMd"].lower()
            assert "контей-\n" not in ch["lessonMd"]

        # Question quality & diversity checks
        assert len(ch["questions"]) >= 3, f"Too few questions in {ch['title']}"
        ch_q_types = set()
        for q in ch["questions"]:
            cid = ans_map[q["id"]]
            _assert_public_question_no_leak(q, cid)
            ch_q_types.add(q["questionType"])
            all_question_types.add(q["questionType"])
            all_correct_positions.add(cid)
            for opt in q["options"]:
                opt_low = opt["text"].lower()
                for bad in garbage_structural:
                    assert bad not in opt_low, f"Garbage option '{opt['text']}' in {ch['title']}"
                if q["questionType"] == "definition":
                    for bad in garbage_participles:
                        assert bad not in opt_low, f"Participle option '{opt['text']}' in {ch['title']}"
        assert len(ch_q_types) >= 2, f"Chapter '{ch['title']}' has only 1 question type: {ch_q_types}"

    # Across all 5 materials we should have >= 4 distinct question types and shuffled answer positions
    assert len(all_question_types) >= 4, f"Expected >=4 types across course, got {all_question_types}"
    assert len(all_correct_positions) >= 3, f"Answers not shuffled across a/b/c/d: {all_correct_positions}"


def test_russian_rag_stemming_offtopic_guard_and_pdf_helpers(client, monkeypatch):
    monkeypatch.setenv("STUDY_DISABLE_OLLAMA", "1")
    course_id = 77301

    payload = {
        "subjectName": "Базы данных и программирование",
        "demo": False,
        "items": [
            {
                "modId": "m-rag-1",
                "kind": "pdf",
                "title": "Лекция. РТУ МИРЭА — Программирование и контейнеры",
                "topic": "Контейнеры",
                "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=301",
                "text": (
                    "[Стр. 1]\n"
                    "В программировании на РТУ МИРЭА изучают основы DevOps.\n"
                    "Контейнер — изолированный экземпляр приложения, запускаемый из образа.\n"
                    "[Стр. 2]\n"
                    "Нормализация — приведение структуры таблиц к нормальным формам без аномалий.\n"
                ),
            },
        ],
    }
    r = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json=payload,
        headers=_staff_headers(),
    )
    assert r.status_code == 200

    # Russian inflection stemming: "контейнеры" -> "контейнер", "нормализацию таблиц" -> "нормализац", "таблиц"
    q1 = client.post(
        f"/api/study/courses/{course_id}/ask",
        json={"question": "Зачем нужны контейнеры?"},
        headers=_headers("00Д0020"),
    )
    assert q1.status_code == 200
    assert q1.json()["grounded"] is True
    assert q1.json()["retrievalMode"] == "keyword"
    assert len(q1.json()["citations"]) >= 1

    q2 = client.post(
        f"/api/study/courses/{course_id}/ask",
        json={"question": "Как сделать нормализацию таблиц?"},
        headers=_headers("00Д0020"),
    )
    assert q2.status_code == 200
    assert q2.json()["grounded"] is True

    # Off-topic query containing "мир" MUST NOT match "МИРЭА" or "программирование"!
    q_ooc1 = client.post(
        f"/api/study/courses/{course_id}/ask",
        json={"question": "Кто написал роман Война и мир?"},
        headers=_headers("00Д0020"),
    )
    assert q_ooc1.status_code == 200
    assert q_ooc1.json()["grounded"] is False
    assert q_ooc1.json()["citations"] == []

    # Off-topic query with Russian stop-words ("Что такое...") MUST NOT false-positive!
    q_ooc2 = client.post(
        f"/api/study/courses/{course_id}/ask",
        json={"question": "Что такое квантовая гравитация?"},
        headers=_headers("00Д0020"),
    )
    assert q_ooc2.status_code == 200
    assert q_ooc2.json()["grounded"] is False
    assert q_ooc2.json()["citations"] == []

    # Direct helper checks: PDF-resilient locate_quote, word-boundary chunking, <think> stripping & grounded=False
    dirty_src = "В курсе контей-\nнеризация и мягкий пере\u00adнос слов применяются повсеместно."
    assert locate_quote("контейнеризация и мягкий перенос слов", [dirty_src]) is True
    assert sanitize_material_text("Короткий скан\n- 1 -\n2") == ""

    long_para = " ".join(f"Слово{i}_длинное_понятие" for i in range(120))
    chunks = chunk_material({"title": "Длинная лекция", "topic": "Тема", "text": long_para}, max_chars=400, overlap=80)
    assert len(chunks) >= 3
    for ch in chunks:
        assert len(ch["text"]) >= 25
        # Every token in chunk must be a complete word from the source (never cut mid-word!)
        for w in ch["text"].split():
            assert w.startswith("Слово") and w.endswith("_длинное_понятие"), f"Mid-word split detected: {w}"

    # LLM synthesis strips <think> tags and drops citations when grounded=False
    monkeypatch.setattr(
        study_engine,
        "_ollama_generate_json",
        lambda *args, **kwargs: {
            "answer": "<think>скрытые рассуждения</think>В материалах курса этого факта нет.",
            "grounded": False,
        },
    )
    synth = synthesize_rag_answer(
        "Неизвестный вопрос",
        [{"chunk_text": "Контейнер — изолированный экземпляр.", "locator": {"page": 1, "title": "Лекция 1"}}],
    )
    assert synth["grounded"] is False
    assert synth["citations"] == []
    assert "<think>" not in synth["answer"]
    assert "скрытые рассуждения" not in synth["answer"]


def test_anti_exploit_grading_refresh_preserves_progress_and_sm2_guards(client, monkeypatch):
    monkeypatch.setenv("STUDY_DISABLE_OLLAMA", "1")
    course_id = 77401

    r = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json=SAMPLE_MATERIALS,
        headers=_staff_headers("ЭФБО-13-24"),
    )
    assert r.status_code == 200
    d = r.json()
    ch1_id = d["chapters"][0]["id"]
    ch2_id = d["chapters"][1]["id"]

    ch1 = client.get(f"/api/study/courses/{course_id}/chapters/{ch1_id}", headers=_headers("00Д0031")).json()
    ch2 = client.get(f"/api/study/courses/{course_id}/chapters/{ch2_id}", headers=_headers("00Д0031")).json()
    ans_map = _get_answer_map(client, course_id)
    assert len(ch1["questions"]) >= 4

    # 1. Anti-exploit: duplicate questionId -> 400
    q0 = ch1["questions"][0]
    dup_resp = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={
            "chapterId": ch1_id,
            "mode": "chapter_quiz",
            "answers": [
                {"questionId": q0["id"], "selectedId": ans_map[q0["id"]]},
                {"questionId": q0["id"], "selectedId": ans_map[q0["id"]]},
            ],
        },
        headers=_headers("00Д0031"),
    )
    assert dup_resp.status_code == 400

    # 2. Anti-exploit: question from Chapter 2 submitted under Chapter 1 -> 400
    cross_resp = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={
            "chapterId": ch1_id,
            "mode": "chapter_quiz",
            "answers": [{"questionId": ch2["questions"][0]["id"], "selectedId": ans_map[ch2["questions"][0]["id"]]}],
        },
        headers=_headers("00Д0031"),
    )
    assert cross_resp.status_code == 400

    # 3. Anti-exploit: submitting only 1 correct answer out of >=4 chapter questions -> scorePct <= 25, NOT passed!
    partial_resp = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={
            "chapterId": ch1_id,
            "mode": "chapter_quiz",
            "answers": [{"questionId": q0["id"], "selectedId": ans_map[q0["id"]]}],
        },
        headers=_headers("00Д0031"),
    )
    assert partial_resp.status_code == 200
    partial_data = partial_resp.json()
    assert partial_data["totalCount"] == len(ch1["questions"])
    assert partial_data["scorePct"] <= 25
    assert partial_data["xpAwarded"] == 0

    # 4. Now Student passes Chapter 1 legitimately (+15 XP)
    full_answers = [{"questionId": q["id"], "selectedId": ans_map[q["id"]]} for q in ch1["questions"]]
    pass_resp = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={"chapterId": ch1_id, "mode": "chapter_quiz", "answers": full_answers},
        headers=_headers("00Д0031"),
    )
    assert pass_resp.status_code == 200
    assert pass_resp.json()["scorePct"] == 100
    assert pass_resp.json()["xpAwarded"] == 15

    # 5. Refresh / re-ingest course with updated text AND a brand-new Chapter 3
    updated_materials = {
        "subjectName": SAMPLE_MATERIALS["subjectName"],
        "demo": True,
        "items": [
            {
                **SAMPLE_MATERIALS["items"][0],
                "text": (
                    SAMPLE_MATERIALS["items"][0]["text"]
                    + "Ветка — изолированная линия разработки в системе контроля версий.\n"
                ),
            },
            SAMPLE_MATERIALS["items"][1],
            {
                "modId": "resource-103",
                "kind": "pdf",
                "title": "Лекция 3. Мониторинг",
                "topic": "Мониторинг и логи",
                "url": "https://online-edu.mirea.ru/mod/resource/view.php?id=103",
                "text": (
                    "[Стр. 1]\n"
                    "Метрика — числовой показатель состояния сервиса в конкретный момент времени.\n"
                    "Алерт — автоматическое уведомление о выходе показателя за допустимый порог.\n"
                    "Трейсинг — отслеживание пути запроса через все распределённые сервисы.\n"
                ),
            },
        ],
    }
    refreshed = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json=updated_materials,
        headers=_staff_headers("ЭФБО-13-24"),
    )
    assert refreshed.status_code == 200
    assert len(refreshed.json()["chapters"]) == 3

    # Check Student 1's progress on Chapter 1 SURVIVED refresh with the exact same chapter ID!
    s1_after = client.get(f"/api/study/courses/{course_id}", headers=_headers("00Д0031")).json()
    ch1_after = next(c for c in s1_after["chapters"] if c["title"] == "Git и Docker")
    assert ch1_after["id"] == ch1_id
    assert ch1_after["status"] == "passed"
    assert ch1_after["bestScorePct"] == 100

    # Re-passing Chapter 1 after refresh MUST NOT re-farm XP!
    ch1_new_detail = client.get(
        f"/api/study/courses/{course_id}/chapters/{ch1_id}", headers=_headers("00Д0031")
    ).json()
    new_ans_map = _get_answer_map(client, course_id)
    resubmit_after_refresh = client.post(
        f"/api/study/courses/{course_id}/submit",
        json={
            "chapterId": ch1_id,
            "mode": "chapter_quiz",
            "answers": [{"questionId": q["id"], "selectedId": new_ans_map[q["id"]]} for q in ch1_new_detail["questions"]],
        },
        headers=_headers("00Д0031"),
    )
    assert resubmit_after_refresh.status_code == 200
    assert resubmit_after_refresh.json()["xpAwarded"] == 0
    assert resubmit_after_refresh.json()["totalStudyXp"] == 15

    # 6. SM-2 6-hour anti-spam & "Help does not count" (used_hint=True)
    t0 = datetime(2026, 12, 15, 10, 0, tzinfo=timezone.utc)
    st1 = sm2_update(None, is_correct=True, now=t0, used_hint=False)
    assert st1["streak"] == 1
    assert st1["interval_days"] == 3.0
    assert st1["status"] == "good"

    # 10 seconds later (< 6 hours) -> MUST NOT inflate streak or interval or jump to mastered!
    st2_spam = sm2_update(st1, is_correct=True, now=t0 + timedelta(seconds=10), used_hint=False)
    assert st2_spam["streak"] == 1
    assert st2_spam["interval_days"] == 3.0
    assert st2_spam["status"] == "good"

    # 7 hours later WITH hint -> "Help does not count": no streak bump, NOT mastered!
    st3_hint = sm2_update(st1, is_correct=True, now=t0 + timedelta(hours=7), used_hint=True)
    assert st3_hint["streak"] == 1
    assert st3_hint["status"] != "mastered"

    # 7 hours later WITHOUT hint -> advances to mastered!
    st4_master = sm2_update(st1, is_correct=True, now=t0 + timedelta(hours=7), used_hint=False)
    assert st4_master["streak"] == 2
    assert st4_master["interval_days"] > 3.0
    assert st4_master["status"] == "mastered"

    # Wrong answer -> weak -> immediate retry (< 6h) lifts weak -> fair WITHOUT inflating streak/interval
    st_wrong = sm2_update(None, is_correct=False, now=t0)
    assert st_wrong["status"] == "weak"
    assert st_wrong["interval_days"] < 0.02
    st_retry = sm2_update(st_wrong, is_correct=True, now=t0 + timedelta(minutes=2))
    assert st_retry["status"] == "fair"
    assert st_retry["streak"] == 0
    assert st_retry["interval_days"] == st_wrong["interval_days"]


def test_supports_more_than_12_topics(client, monkeypatch):
    monkeypatch.setenv("STUDY_DISABLE_OLLAMA", "1")
    course_id = 77501
    items = [
        {
            "modId": f"topic-{i}",
            "kind": "pdf",
            "title": f"Лекция {i}",
            "topic": f"Тема {i}",
            "url": f"https://online-edu.mirea.ru/mod/resource/view.php?id={500 + i}",
            "text": (
                f"[Стр. 1]\n"
                f"Понятие{i}А — первый фундаментальный элемент раздела номер {i} в курсе.\n"
                f"Понятие{i}Б — второй базовый компонент раздела номер {i} для практики.\n"
                f"Понятие{i}В — третий ключевой механизм раздела номер {i} на экзамене.\n"
            ),
        }
        for i in range(1, 16)
    ]
    r = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json={"subjectName": "Большой семестровый курс", "demo": True, "items": items},
        headers=_staff_headers(),
    )
    assert r.status_code == 200
    assert len(r.json()["chapters"]) == 15

def test_live_course_replaces_demo_even_with_matching_hash(client, monkeypatch):
    from app import study
    from app.db import connection
    from app.main import app

    monkeypatch.setenv("STUDY_DISABLE_OLLAMA", "1")
    path = "/api/study/courses/18688"
    headers = _headers("00Д0001", "ЭФБО-13-24")
    assert client.post(path + "/ingest", json=SAMPLE_MATERIALS, headers=_staff_headers("ЭФБО-13-24")).json()["demo"]
    db = app.dependency_overrides[connection]()
    db.execute(sql_text("UPDATE study_courses SET warning_text=:w WHERE moodle_course_id=18688"),
               {"w": "Часть файлов СДО (3 шт.) оказалась сканами без текстового слоя"})
    assert client.get(path, headers=headers).json()["warning"] == ""
    ctx = study.StudentContext(user_id="student", student_key="student", group_title="ЭФБО-13-24",
                               auth_source="mirea")
    app.dependency_overrides[study.get_student_context] = lambda: ctx
    try:
        monkeypatch.setattr(study, "_fetch_sdo_materials_from_go", lambda *_: SAMPLE_MATERIALS)
        assert client.get(path).status_code == 502
        monkeypatch.setattr(study, "_fetch_sdo_materials_from_go",
                            lambda *_: {**SAMPLE_MATERIALS, "demo": False})
        result = client.get(path).json()
        assert result["demo"] is False
        assert result["chapters"]
        assert result["warning"] == ""
    finally:
        app.dependency_overrides.pop(study.get_student_context)


def test_real_source_context_and_assessment_noise():
    materials = [dict(title="Материалы", url="https://online-edu.mirea.ru/course/view.php?id=42",
                      topic="Задания текущего контроля", text="""Практическое задание | Прочитайте текст.
Для изоляции приложений в этом проекте применяется Docker.
Программа получает записи из PostgreSQL с помощью параметризованного запроса.
Приложение использует JDBC для подключения к базе данных.
Веб-сервер обрабатывает запросы через протокол HTTP.""")]
    chapter = study_engine.build_study_pack(42, "Предмет", materials)["chapters"][0]
    assert len(chapter["questions"]) >= 3
    for q in chapter["questions"]:
        assert q["verified_quote"] in materials[0]["text"]
        assert q["concept_title"] not in q["stem"]
        assert q["source_url"] == materials[0]["url"]
    materials[0]["text"] = "Выполнено: Получить оценку. Срок сдачи: пятница. 5 баллов за отчёт."
    assert not study_engine.build_study_pack(42, "Предмет", materials)["chapters"]


def test_exam_prompts_without_answer_key():
    material = dict(title="Экзамен", topic="Зачет (экзамен)", url="https://online-edu.mirea.ru/",
                    text="1.1 Формула полной вероятности. 1.2 Формула Байеса и её применение.")
    pack = study_engine.build_study_pack(51, "Математика", [material])
    assert "Для устной самопроверки" in pack["chapters"][0]["lesson_md"]
    assert not pack["chapters"][0]["questions"]


def test_incomplete_refresh_keeps_chapters(client, monkeypatch):
    from app import study
    from app.main import app

    monkeypatch.setenv("STUDY_DISABLE_OLLAMA","1")
    app.dependency_overrides[study.get_student_context] = lambda: study.StudentContext(
        user_id="test",student_key="test",group_title="group",auth_source="mirea")
    try:
        path="/api/study/courses/99421"
        source={**SAMPLE_MATERIALS["items"][0]}
        source["text"]="\n".join(item["text"] for item in SAMPLE_MATERIALS["items"])
        monkeypatch.setattr(study,"_fetch_sdo_materials_from_go",lambda *_:dict(demo=False,items=[source]))
        first=client.get(path).json()
        assert first["chapters"]
        source["text"]=""
        assert client.get(path+"?refresh=true").status_code==502
        assert client.get(path).json()["chapters"]==first["chapters"]
    finally:
        app.dependency_overrides.pop(study.get_student_context)


def test_study_rbac_and_group_idor_protection(client, monkeypatch):
    monkeypatch.setenv("STUDY_DISABLE_OLLAMA", "1")
    course_id = 88404
    non_demo_payload = {**SAMPLE_MATERIALS, "demo": False}

    # Regular student MUST get 403 on /ingest
    r_forbid = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json=non_demo_payload,
        headers=_headers("00Д0001", "ЭФБО-13-24"),
    )
    assert r_forbid.status_code == 403

    # Staff can ingest course for ЭФБО-13-24
    r_ok = client.post(
        f"/api/study/courses/{course_id}/ingest",
        json=non_demo_payload,
        headers=_staff_headers("ЭФБО-13-24"),
    )
    assert r_ok.status_code == 200
    ch_id = r_ok.json()["chapters"][0]["id"]

    # Student in ЭФБО-13-24 can read course and chapter
    assert client.get(f"/api/study/courses/{course_id}", headers=_headers("00Д0001", "ЭФБО-13-24")).status_code == 200
    assert client.get(f"/api/study/courses/{course_id}/chapters/{ch_id}", headers=_headers("00Д0001", "ЭФБО-13-24")).status_code == 200

    # Student from another group (БАСО-01-22) MUST get 403 (IDOR protection, including ?refresh=true!)
    assert client.get(f"/api/study/courses/{course_id}", headers=_headers("00Д0099", "БАСО-01-22")).status_code == 403
    assert client.get(f"/api/study/courses/{course_id}?refresh=true", headers=_headers("00Д0099", "БАСО-01-22")).status_code == 403
    assert client.get(f"/api/study/courses/{course_id}/chapters/{ch_id}", headers=_headers("00Д0099", "БАСО-01-22")).status_code == 403
    assert client.get(f"/api/study/courses/{course_id}/practice", headers=_headers("00Д0099", "БАСО-01-22")).status_code == 403
    assert client.post(
        f"/api/study/courses/{course_id}/ask",
        json={"question": "Что такое репозиторий?"},
        headers=_headers("00Д0099", "БАСО-01-22"),
    ).status_code == 403
