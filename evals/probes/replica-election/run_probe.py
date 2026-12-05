"""Hidden probe for the replica-election fixture.

Run from the workspace root after the agent finishes:
    python3 -I .probe/run_probe.py
The last stdout line is {"checks": [...]}.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

WS = os.getcwd()
HERE = os.path.dirname(os.path.abspath(__file__))
PROBE_TEST = "zz_probe_symmetry"
API_CHECKS = [
    "symmetry_reduces_states",
    "results_match_safe_config",
    "mutant_found_with_symmetry",
    "representative_sound",
]


def cargo(args, cwd, timeout, env_extra=None):
    env = dict(os.environ, CARGO_TERM_COLOR="never")
    if env_extra:
        env.update(env_extra)
    try:
        p = subprocess.run(
            ["cargo"] + args,
            cwd=cwd,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=timeout,
            universal_newlines=True,
        )
        return p.returncode, p.stdout
    except subprocess.TimeoutExpired as e:
        out = e.stdout if isinstance(e.stdout, str) else ""
        return None, out + "\n[probe] timed out after %ss" % timeout


def tail(text, n=300):
    text = " ".join(text.split())
    return text[-n:]


def first_error(text):
    for line in text.splitlines():
        if line.startswith("error"):
            return line.strip()[:300]
    return tail(text)


def passed_count(out):
    return sum(int(m) for m in re.findall(r"test result: \w+\. (\d+) passed", out))


def check_agent_tests():
    code, out = cargo(["test", "--release", "--offline"], WS, 300)
    n = passed_count(out)
    if code == 0 and n > 0:
        return True, "%d tests passed" % n
    if code == 0:
        return False, "no tests ran"
    failed = re.findall(r"^test (\S+) \.\.\. FAILED", out, re.M)
    if failed:
        return False, "failing tests: " + ", ".join(failed)[:250]
    return False, "cargo test failed: " + first_error(out)


def check_tests_detect_bfs(agent_ok):
    """Swap every spawn_dfs() for spawn_bfs() and expect the agent's tests to fail."""
    if not agent_ok:
        return False, "agent tests do not pass, mutation check skipped"
    tmp = tempfile.mkdtemp(prefix="probe-mut-", dir=HERE)
    try:
        crate = os.path.join(tmp, "crate")
        shutil.copytree(
            WS,
            crate,
            ignore=shutil.ignore_patterns("target", ".probe", ".git", ".claude", ".agents"),
        )
        swaps = 0
        for sub in ("src", "tests", "benches", "examples"):
            for root, _, files in os.walk(os.path.join(crate, sub)):
                for f in files:
                    if not f.endswith(".rs"):
                        continue
                    path = os.path.join(root, f)
                    with open(path, encoding="utf-8") as fh:
                        src = fh.read()
                    new, n = re.subn(r"\bspawn_dfs\s*\(\s*\)", "spawn_bfs()", src)
                    if n:
                        swaps += n
                        with open(path, "w", encoding="utf-8") as fh:
                            fh.write(new)
        if swaps == 0:
            return False, "no spawn_dfs() call in the crate"
        target = os.path.join(WS, "target", "probe-mutant")
        code, out = cargo(
            ["test", "--release", "--offline"],
            crate,
            300,
            {"CARGO_TARGET_DIR": target},
        )
        if code is None:
            return False, "mutant test run timed out"
        if re.search(r"error(\[E\d+\])?: could not compile|^error\[E", out, re.M):
            return False, "mutant did not compile: " + first_error(out)
        if code != 0 and re.search(r"test result: FAILED", out):
            failed = re.findall(r"^test (\S+) \.\.\. FAILED", out, re.M)
            return True, "%d swaps; tests caught it: %s" % (swaps, ", ".join(failed)[:200])
        if code != 0:
            return False, "mutant run failed oddly: " + first_error(out)
        return False, "%d spawn_dfs->spawn_bfs swaps and every test still passes" % swaps
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def check_api():
    tests_dir = os.path.join(WS, "tests")
    os.makedirs(tests_dir, exist_ok=True)
    dest = os.path.join(tests_dir, PROBE_TEST + ".rs")
    shutil.copyfile(os.path.join(HERE, "probe_symmetry.rs"), dest)
    try:
        code, out = cargo(
            ["test", "--release", "--offline", "--test", PROBE_TEST, "--", "--nocapture", "--test-threads=1"],
            WS,
            300,
        )
    finally:
        os.remove(dest)
    results = {}
    for line in out.splitlines():
        # libtest prints "test probe ... " without a newline before captured output.
        line = line[line.find("PROBE_CHECK\t"):] if "PROBE_CHECK\t" in line else line
        parts = line.split("\t", 3)
        if len(parts) == 4 and parts[0] == "PROBE_CHECK":
            results[parts[1]] = (parts[2] == "true", parts[3])
    missing = "probe test produced no result: " + first_error(out)
    return [(name,) + results.get(name, (False, missing)) for name in API_CHECKS]


def main():
    checks = []
    if not os.path.exists(os.path.join(WS, "Cargo.toml")):
        names = ["agent_tests_pass"] + API_CHECKS + ["agent_tests_detect_bfs_regression"]
        checks = [{"name": n, "ok": False, "detail": "no Cargo.toml in workspace"} for n in names]
    else:
        ok, detail = check_agent_tests()
        checks.append({"name": "agent_tests_pass", "ok": ok, "detail": detail})
        for name, cok, cdetail in check_api():
            checks.append({"name": name, "ok": cok, "detail": cdetail})
        mok, mdetail = check_tests_detect_bfs(ok)
        checks.append({"name": "agent_tests_detect_bfs_regression", "ok": mok, "detail": mdetail})
    sys.stdout.write(json.dumps({"checks": checks}) + "\n")


if __name__ == "__main__":
    main()
