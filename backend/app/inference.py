from concurrent.futures import ThreadPoolExecutor, TimeoutError
from functools import wraps
from threading import Lock
from time import monotonic

pool = ThreadPoolExecutor(max_workers=1)


class Pending(Exception):
    pass


def inference(fn):
    jobs = {}
    lock = Lock()

    @wraps(fn)
    def call(*args):
        with lock:
            now = monotonic()
            for key, (task, created) in list(jobs.items()):
                if task.done() and now - created > (15 if task.exception() else 1200):
                    del jobs[key]
            if args not in jobs:
                if sum(not task.done() for task, _ in jobs.values()) >= 8:
                    raise Pending
                if len(jobs) >= 64:
                    oldest = next(key for key, (task, _) in jobs.items() if task.done())
                    del jobs[oldest]
                jobs[args] = pool.submit(fn, *args), now
            task, _ = jobs[args]
        try:
            return task.result(timeout=0.15)
        except TimeoutError as exc:
            if task.done():
                return task.result()
            raise Pending from exc

    def clear():
        with lock:
            jobs.clear()

    call.cache_clear = clear
    return call
