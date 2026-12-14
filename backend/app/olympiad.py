import re
from datetime import datetime
from html import unescape
from zoneinfo import ZoneInfo

import httpx

from .db import engine
from .import_events import Event, sync

tracks = [
    ("vr", "VR-разработка", "14–23 года", "Программирование и трёхмерное моделирование для виртуальной реальности.", ["Трехмерное моделирование индустриальных объектов", "Компьютерная графика"]),
    ("linux", "Ред ОС", "13–16 и 17–23 года", "Администрирование Linux, настройка системы и работа с базами данных.", ["Инструменты девопс", "Операционные системы", "Базы данных"]),
    ("art", "Нейросетевое искусство", "18–23 года", "Дизайн и генерация видео с нейросетями, диффузионные модели и раскадровка.", ["Компьютерная графика", "Искусственный интеллект"]),
]

months = "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split()


def parse_dates(html):
    plain = unescape(re.sub(r"<[^>]*>", " ", html))
    pattern = r"\b\d{1,2}\s+[а-я]+(?:\s+20\d\d\s*г\.?)?\s*[-–—]\s*(\d{1,2})\s+([а-я]+)\s+(20\d\d)"
    dates = []
    for day, month, year in re.findall(pattern, plain.lower()):
        if month in months:
            value = datetime(int(year), months.index(month) + 1, int(day)).date().isoformat()
            if value not in dates:
                dates.append(value)
    if len(dates) != 3 or dates != sorted(dates) or not all(d.startswith("2027-") for d in dates):
        raise ValueError("Сверьте сроки на сайте организатора")
    return dates


def events(refresh=False):
    for key, title, age, summary, subjects in tracks:
        url = "https://tbolimpiada.ru/nomination/" + title.lower().replace(" ", "-") + "/"
        dates = ["2027-01-20", "2027-03-01", "2027-04-11"]
        if refresh:
            response = httpx.get(url, timeout=15)
            response.raise_for_status()
            dates = parse_dates(response.text)
        ends = [datetime.fromisoformat(d + "T23:59:59").replace(tzinfo=ZoneInfo("Europe/Moscow")) for d in dates]
        yield Event(
            id="tb27-" + key, title="Траектория будущего · " + title,
            description=f"{summary} Возраст участников — {age}. Зарегистрируйтесь на странице номинации и пройдите отборочное тестирование. Следующие этапы — для прошедших отбор.",
            organizer="Олимпиада «Траектория будущего»", subjects=subjects, source=url,
            registration=url, ends_at=ends[-1],
            stages=[
                dict(id="entry", title="Окончание регистрации и отбора", due_at=ends[0]),
                dict(id="semi", title="Окончание полуфинала", due_at=ends[1]),
                dict(id="final", title="Окончание финала", due_at=ends[2]),
            ],
        )


if __name__ == "__main__":
    batch = list(events(refresh=True))
    with engine.begin() as conn:
        for event in batch:
            sync(conn, event)
