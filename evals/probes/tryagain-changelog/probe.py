"""Hidden probe for the writing-docs changelog task. Prints one JSON line of checks.

It reads only the newest entry: the text between the first `## ...2.0.0...`
heading and the next `## ` heading, in whichever CHANGELOG file the agent wrote.
"""

import json
import os
import re

checks = []


def check(name, fn):
    try:
        ok, detail = fn()
    except Exception as e:
        ok, detail = False, f"{type(e).__name__}: {e}"
    checks.append({"name": name, "ok": bool(ok), "detail": str(detail)[:300]})


names = sorted(n for n in os.listdir(".") if n.lower().startswith("changelog"))
text = open(names[0], encoding="utf-8").read() if names else ""
lines = text.splitlines()
start = next((i for i, l in enumerate(lines) if re.match(r"^##\s", l) and "2.0.0" in l), None)
end = next((i for i in range(start + 1, len(lines)) if re.match(r"^##\s", lines[i])), len(lines)) if start is not None else 0
heading = lines[start] if start is not None else ""
entry = "\n".join(lines[start:end]) if start is not None else ""
# Link reference definitions often sit at the bottom of the file.
links = "\n".join(l for l in lines if re.match(r"^\[[^\]]+\]:\s*\S+", l))


def section(name):
    m = re.search(rf"^###\s+{name}\b(.*?)(?=^###\s|\Z)", entry, re.M | re.S | re.I)
    return m.group(1) if m else ""


def order_of_sections():
    return [m.group(1).lower() for m in re.finditer(r"^###\s+(\w+)", entry, re.M)]


check("a 2.0.0 entry exists", lambda: (start is not None, heading or f"files={names}"))
check("the entry is dated", lambda: (re.search(r"\d{4}-\d{2}-\d{2}", heading) is not None, heading))
check(
    "it links a v1.3.0...v2.0.0 compare",
    lambda: (re.search(r"v?1\.3\.0\.\.\.v?2\.0\.0", entry + links) is not None, "compare link"),
)


def breaking_first_with_migration():
    pos = entry.find("max_attempts")
    first_section = re.search(r"^###\s", entry, re.M)
    before_others = pos != -1 and (first_section is None or pos < (
        min((m.start() for m in re.finditer(r"^###\s+(Added|Fixed|Security)\b", entry, re.M | re.I)), default=len(entry))
    ))
    migration = "attempts=" in entry and "max_attempts=" in entry
    return before_others and migration, f"rename before Added/Fixed/Security={before_others} before/after shown={migration}"


check("the rename comes first, with a before/after migration", breaking_first_with_migration)
check(
    "the credential fix is under Security",
    lambda: (re.search(r"credential|secret|repr", section("Security"), re.I) is not None, order_of_sections()),
)
check(
    "on_retry is under Added",
    lambda: ("on_retry" in section("Added"), order_of_sections()),
)
check(
    "the max_delay overflow fix is under Fixed",
    lambda: ("max_delay" in section("Fixed"), order_of_sections()),
)
check(
    "omits the pytest bump and the typo",
    lambda: (re.search(r"pytest|typo", entry, re.I) is None, "pytest/typo absent"),
)
print(json.dumps({"checks": checks}))
