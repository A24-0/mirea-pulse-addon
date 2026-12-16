import os
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import text

from app.db import engine
from app.import_events import Event, sync
from app.olympiad import events

today = datetime.now(ZoneInfo("Europe/Moscow")).replace(hour=18, minute=0, second=0, microsecond=0)
items = [
    (
        "data",
        "Хакатон «Данные города»",
        "Лаборатория машинного обучения",
        "Постройте модель, которая прогнозирует загрузку городского транспорта. На хакатоне команды из 2–4 человек обработают данные на Python и представят работающий прототип.",
        [
            "Алгоритмы машинного обучения для решения прикладных задач",
            "Математика для программирования",
        ],
        12,
    ),
    (
        "web",
        "Олимпиада по веб-разработке",
        "Кафедра программной инженерии",
        "Разработайте приложение на базе фреймворка, подключите API и реализуйте адаптивный интерфейс. Задание индивидуальное.",
        [
            "Технологии разработки приложений на базе фреймворков",
            "Программирование корпоративных систем",
        ],
        19,
    ),
    (
        "infra",
        "Кейс-чемпионат «Облака»",
        "Клуб DevOps",
        "Настройте сборку и выпуск приложения в контейнерах. Командам предстоит развернуть сервис и организовать мониторинг.",
        ["Инструменты девопс", "Создание программного обеспечения"],
        8,
    ),
    (
        "design",
        "Конкурс «Дизайн кампуса»",
        "Студенческое дизайн-бюро",
        "Предложите систему навигации по университету. Подготовьте интерактивный макет и набор пиктограмм для учебных корпусов.",
        ["Компьютерный дизайн"],
        25,
    ),
    (
        "code",
        "Хакатон «Код кампуса»",
        "Клуб разработчиков",
        "Команды разработали мобильные сервисы для студентов и представили свои проекты жюри.",
        ["Создание программного обеспечения", "Программирование корпоративных систем"],
        -3,
    ),
]
with engine.begin() as db:
    for key, title, org, descr, subjects, n in items:
        if db.scalar(text("select id from events where id=:key"), dict(key=key)):
            continue

        def date(d):
            return today + timedelta(days=d)

        sync(
            db,
            Event(
                id=key,
                title=title,
                description=descr,
                organizer=org,
                subjects=subjects,
                source=f"https://example.org/{key}",
                registration=f"https://example.org/{key}/register" if key == "data" else None,
                ends_at=date(n),
                stages=[
                    dict(id="entry", title="Окончание регистрации", due_at=date(n - 7)),
                    dict(id="submit", title="Сдача проекта", due_at=date(n - 2)),
                    dict(
                        id="final",
                        title="Защита проекта",
                        due_at=None if key == "data" else date(n),
                    ),
                ],
            ),
        )
        if n < 0:
            db.execute(
                text("insert into participation values('demo-student',:id,:at)"),
                dict(id=key, at=date(n - 9)),
            )

with engine.begin() as db:
    if not db.scalar(text("select id from events where id='nto-flight'")):
        sync(
            db,
            Event(
                id="nto-flight",
                title="НТО · Летающая робототехника",
                description="Отборочный этап студенческого трека НТО. Регистрация закончилась 13 декабря. Отметить участие здесь могут уже зарегистрированные студенты.",
                organizer="Национальная технологическая олимпиада",
                source="https://ntcontest.ru/participants/schedule/",
                ends_at="2026-12-15T23:59:59+03:00",
                subjects=["Программирование электронных приборов и систем"],
                stages=[
                    dict(id="team", title="Командообразование", due_at="2026-12-14T23:59:59+03:00"),
                    dict(id="round", title="Окончание отбора", due_at="2026-12-15T23:59:59+03:00"),
                ],
            ),
        )

if os.getenv("PULSE_AUTH_ORIGIN"):
    with engine.begin() as db:
        db.execute(text("""INSERT INTO participation(student,event_id)
            VALUES ('demo-efbo-13','code') ON CONFLICT DO NOTHING"""))


with engine.begin() as db:
    for event in events():
        if not db.scalar(text("SELECT id FROM events WHERE id=:id"), {"id": event.id}):
            sync(db, event)

if os.getenv("PULSE_DEMO") == "1":
    with engine.begin() as db:
        for student, label, title, description in [
            ("sample-metro", "Ким М. О.", "Метро", "Ищем аналитика данных и разработчика на Python"),
            ("sample-map", "Орлов И. С.", "Город на карте", "Нужны дизайнер интерфейсов и разработчик на React"),
        ]:
            args = dict(student=student, label=label, title=title, description=description)
            team = db.scalar(text("""INSERT INTO teams(event_id,title,description)
                VALUES ('data',:title,:description) ON CONFLICT DO NOTHING RETURNING id"""), args)
            if team:
                db.execute(text("""INSERT INTO community_profiles VALUES (:student,:label,'demo:sample')
                    ON CONFLICT DO NOTHING"""), args)
                db.execute(text("""INSERT INTO participation(student,event_id) VALUES (:student,'data')
                    ON CONFLICT DO NOTHING"""), args)
                db.execute(text("""INSERT INTO team_members VALUES (:student,'data',:team)"""),
                           {**args, "team": team})
