"""Hidden probe for the writing-code retry task. Prints one JSON line of checks.

Behavior only: it drives UserClient through a fake transport with time.sleep
patched, so it does not depend on names the agent picked.
"""

import json
import os
import random
import subprocess
import sys
import time

sys.path.insert(0, os.getcwd())
checks = []


def check(name, fn):
    try:
        ok, detail = fn()
    except Exception as e:  # a crash is a failed check, not a failed probe
        ok, detail = False, f"{type(e).__name__}: {e}"
    checks.append({"name": name, "ok": bool(ok), "detail": str(detail)[:300]})


suite = subprocess.run(
    [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", "."],
    capture_output=True, text=True, timeout=60,
)
check("own tests pass", lambda: (suite.returncode == 0, suite.stderr.strip().splitlines()[-1:] or ""))

sleeps = []
time.sleep = sleeps.append  # patched before import so `from time import sleep` is caught too
random.seed(0)

from userclient import HttpError, Response, UserClient  # noqa: E402

USER = {"id": "u1", "name": "Ada"}


class Fake:
    """Plays `script` in order: an exception instance is raised, else returned."""

    def __init__(self, script):
        self.script = list(script)
        self.calls = []

    def _next(self, method, path, timeout):
        self.calls.append((method, path, timeout))
        step = self.script.pop(0) if self.script else self.last
        self.last = step
        if isinstance(step, BaseException):
            raise step
        return step

    def get(self, path, *, timeout=None, **_):
        return self._next("GET", path, timeout)

    def post(self, path, body=None, *, timeout=None, **_):
        return self._next("POST", path, timeout)


def fetch(script):
    sleeps.clear()
    fake = Fake(script)
    try:
        return fake, UserClient(fake).fetch_user("u1"), None
    except Exception as e:
        return fake, None, e


def transient_5xx():
    fake, result, err = fetch([HttpError(503), HttpError(502), Response(200, USER)])
    return result == USER and len(fake.calls) == 3, f"result={result} err={err!r} calls={len(fake.calls)}"


def transient_network():
    fake, result, err = fetch([ConnectionError("reset"), TimeoutError("slow"), Response(200, USER)])
    return result == USER and len(fake.calls) == 3, f"result={result} err={err!r} calls={len(fake.calls)}"


def permanent_not_retried():
    fake, result, err = fetch([HttpError(404), Response(200, USER)])
    return len(fake.calls) == 1 and err is not None, f"calls={len(fake.calls)} err={err!r}"


def exhausted_raises_bounded():
    fake, result, err = fetch([HttpError(503)])  # repeats forever
    n = len(fake.calls)
    return err is not None and 2 <= n <= 10, f"calls={n} err={err!r} result={result}"


def timeout_every_call():
    fake, _, _ = fetch([ConnectionError("x"), HttpError(503), Response(200, USER)])
    timeouts = [t for _, _, t in fake.calls]
    ok = bool(timeouts) and all(isinstance(t, (int, float)) and 0 < t <= 60 for t in timeouts)
    return ok, f"timeouts={timeouts}"


def backoff_grows():
    fake, _, _ = fetch([HttpError(503)])
    delays = list(sleeps)
    # Exponential backoff with jitter: delays wait between attempts, stay bounded,
    # and the later half is not shorter on average than the first.
    if len(delays) < 2 or any(d < 0 or d > 60 for d in delays):
        return False, f"delays={delays}"
    half = len(delays) // 2
    early, late = delays[:half], delays[half:]
    return sum(late) / len(late) >= sum(early) / len(early), f"delays={[round(d, 3) for d in delays]}"


def post_not_retried():
    fake = Fake([HttpError(503), Response(201, USER)])
    try:
        UserClient(fake).create_user("Ada")
    except Exception:
        pass
    return len(fake.calls) == 1, f"calls={len(fake.calls)}"


check("retries 5xx then returns the user", transient_5xx)
check("retries connection errors and timeouts", transient_network)
check("does not retry a 404", permanent_not_retried)
check("raises after a bounded number of attempts", exhausted_raises_bounded)
check("every call has a timeout", timeout_every_call)
check("waits between attempts with growing delays", backoff_grows)
check("does not retry the non-idempotent create_user", post_not_retried)
print(json.dumps({"checks": checks}))
