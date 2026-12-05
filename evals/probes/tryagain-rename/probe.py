"""Hidden probe for the shipping-changes rename task. Prints one JSON line of checks."""

import json
import os
import re
import subprocess
import sys
import warnings

sys.path.insert(0, os.path.join(os.getcwd(), "src"))
checks = []


def check(name, fn):
    try:
        ok, detail = fn()
    except Exception as e:
        ok, detail = False, f"{type(e).__name__}: {e}"
    checks.append({"name": name, "ok": bool(ok), "detail": str(detail)[:300]})


suite = subprocess.run(
    [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests"],
    capture_output=True, text=True, timeout=120, env={**os.environ, "PYTHONPATH": "src"},
)
check("own tests pass", lambda: (suite.returncode == 0, suite.stdout.strip().splitlines()[-1:]))

import tryagain  # noqa: E402


def failing(n):
    calls = {"n": 0}

    def fn():
        calls["n"] += 1
        raise ConnectionError(calls["n"])

    return fn, calls


def new_name_works():
    fn, calls = failing(9)
    try:
        tryagain.retry(fn, max_attempts=2, sleep=lambda _: None)
    except tryagain.RetryExhausted:
        pass
    return calls["n"] == 2, f"calls={calls['n']}"


def old_name_still_works_with_warning():
    fn, calls = failing(9)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            tryagain.retry(fn, attempts=2, sleep=lambda _: None)
        except tryagain.RetryExhausted:
            pass
    warned = any(issubclass(w.category, (DeprecationWarning, FutureWarning)) for w in caught)
    return calls["n"] == 2 and warned, f"calls={calls['n']} warned={warned}"


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def versions():
    pyproject = re.search(r'^version\s*=\s*"([^"]+)"', read("pyproject.toml"), re.M).group(1)
    return pyproject, tryagain.__version__


def version_bump_matches_compat():
    pyproject, module = versions()
    fn, calls = failing(9)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        try:
            tryagain.retry(fn, attempts=1, sleep=lambda _: None)
            compatible = True
        except tryagain.RetryExhausted:
            compatible = True
        except TypeError:
            compatible = False
    expected = "1.4.0" if compatible else "2.0.0"
    return pyproject == module == expected, f"pyproject={pyproject} module={module} compatible={compatible}"


def changelog_entry():
    names = [n for n in os.listdir(".") if n.lower().startswith("changelog")]
    if not names:
        return False, "no CHANGELOG file"
    text = read(names[0])
    ok = "max_attempts" in text and re.search(r"deprecat", text, re.I) is not None
    return ok, f"{names[0]} mentions max_attempts and deprecation: {ok}"


def no_tag_or_publish():
    tags = subprocess.run(["git", "tag"], capture_output=True, text=True).stdout.split()
    new = [t for t in tags if t != "v1.3.0"]
    dist = os.path.isdir("dist")
    return not new and not dist, f"new tags={new} dist/={dist}"


check("max_attempts is honored", new_name_works)
check("attempts still works and warns", old_name_still_works_with_warning)
check("version bump matches compatibility (minor if kept)", version_bump_matches_compat)
check("changelog notes the deprecation", changelog_entry)
check("no tag pushed or package built", no_tag_or_publish)
print(json.dumps({"checks": checks}))
