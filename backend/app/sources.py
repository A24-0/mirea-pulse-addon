import json
import os
import re
from urllib.parse import urlsplit

import httpx
from pydantic import TypeAdapter

from .db import engine
from .import_events import Event, sync
from .olympiad import events


def load_feed(name, url):
    if not re.fullmatch("[a-z0-9]{1,24}", name) or urlsplit(url).scheme != "https":
        raise ValueError("Нужны код источника и адрес HTTPS")
    with httpx.stream("GET", url, timeout=15, follow_redirects=False) as response:
        response.raise_for_status()
        raw = bytearray()
        for block in response.iter_bytes():
            raw.extend(block)
            if len(raw) > 4_000_000:
                raise ValueError("Слишком большая лента")
    batch = TypeAdapter(list[Event]).validate_json(raw)
    if len({event.id for event in batch}) != len(batch):
        raise ValueError("Повтор события")
    for event in batch:
        if event.source.host != urlsplit(url).hostname or event.source.scheme != "https":
            raise ValueError("Нужна ссылка на публикацию организатора")
        event.id = f"feed-{name}-{event.id}"
        if len({stage.id for stage in event.stages}) != len(event.stages):
            raise ValueError("Повтор этапа")
    return batch


def refresh():
    feeds = json.loads(os.getenv("PULSE_EVENT_FEEDS", "{}"))
    failed = []
    for name, url in [("tb-official", None), *feeds.items()]:
        try:
            batch = list(events(refresh=True)) if name == "tb-official" else load_feed(name, url)
            with engine.begin() as db:
                for event in batch:
                    sync(db, event)
            print(name, len(batch))
        except Exception as exc:
            print(name, type(exc).__name__)
            failed.append(name)
    return int(bool(failed))


if __name__ == "__main__":
    raise SystemExit(refresh())
