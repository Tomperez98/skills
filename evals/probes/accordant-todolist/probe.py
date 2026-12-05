"""Hidden probe for the accordant-todolist eval.

Runs with cwd = the agent's workspace and this directory copied to .probe/.
Never touches the workspace: every build runs in a temporary copy.
The last stdout line is {"checks": [...]}.
"""

import concurrent.futures
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET

PROBE = os.path.dirname(os.path.abspath(__file__))
WS = os.getcwd()
SUT_REL = os.path.join("src", "TodoApp", "TodoService.cs")
STEP_TIMEOUT = 150
IGNORE = shutil.ignore_patterns("bin", "obj", ".probe", ".git", "TestResults", ".hidden", "node_modules")
TRX_NS = {"t": "http://microsoft.com/schemas/VisualStudio/TeamTest/2010"}
ACCORDANT_MARKERS = ("RunTests(", "GenerateTests(", ".Allows(")

ENV = dict(os.environ)
ENV.update({
    "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
    "DOTNET_NOLOGO": "1",
    "DOTNET_SKIP_FIRST_TIME_EXPERIENCE": "1",
    # No build servers or reused nodes, so nothing outlives the probe.
    "MSBUILDDISABLENODEREUSE": "1",
    "DOTNET_CLI_USE_MSBUILD_SERVER": "0",
    "UseSharedCompilation": "false",
})

checks = []


def check(name, ok, detail):
    checks.append({"name": name, "ok": bool(ok), "detail": detail[:600]})


def run(argv, cwd, timeout=STEP_TIMEOUT):
    """Run argv; return (returncode or None on timeout, combined output)."""
    proc = subprocess.Popen(argv, cwd=cwd, env=ENV, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                            start_new_session=True)
    try:
        out, _ = proc.communicate(timeout=timeout)
        return proc.returncode, out.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        out, _ = proc.communicate()
        return None, out.decode("utf-8", "replace")


def tail(text, n=3):
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    errors = [ln for ln in lines if re.search(r"error|Failed|failed", ln)]
    return " | ".join((errors or lines)[-n:])


def test_sources(root):
    """C# files outside src/, bin/, obj/ and hidden dirs."""
    found = []
    for dirpath, dirnames, filenames in os.walk(root):
        rel = os.path.relpath(dirpath, root)
        dirnames[:] = [d for d in dirnames if d not in ("bin", "obj") and not d.startswith(".")]
        if rel == "src" or rel.startswith("src" + os.sep):
            continue
        for f in filenames:
            if f.endswith(".cs"):
                path = os.path.join(dirpath, f)
                with open(path, encoding="utf-8", errors="replace") as fh:
                    found.append((path, fh.read()))
    return found


def is_accordant_class(class_name, sources):
    short = re.split(r"[.+]", class_name)[-1]
    pattern = re.compile(r"\bclass\s+" + re.escape(short) + r"\b")
    return any(pattern.search(text) and any(m in text for m in ACCORDANT_MARKERS) for _, text in sources)


def dotnet_test(root, no_build=False):
    """Run dotnet test in root. Returns dict: ok_run, rc, total, failed, acc_passed, acc_failed, out."""
    results = os.path.join(root, "TestResults")
    shutil.rmtree(results, ignore_errors=True)
    argv = ["dotnet", "test", "--logger", "trx", "--results-directory", results]
    if no_build:
        argv.append("--no-build")
    rc, out = run(argv, root)
    sources = test_sources(root)
    total = failed = acc_passed = acc_failed = 0
    if os.path.isdir(results):
        for f in os.listdir(results):
            if not f.endswith(".trx"):
                continue
            tree = ET.parse(os.path.join(results, f))
            classes = {}
            for ut in tree.iterfind(".//t:UnitTest", TRX_NS):
                tm = ut.find("t:TestMethod", TRX_NS)
                classes[ut.get("id")] = tm.get("className", "") if tm is not None else ""
            for r in tree.iterfind(".//t:UnitTestResult", TRX_NS):
                total += 1
                outcome = r.get("outcome")
                acc = is_accordant_class(classes.get(r.get("testId"), ""), sources)
                if outcome == "Failed":
                    failed += 1
                    acc_failed += acc
                elif outcome == "Passed":
                    acc_passed += acc
    return {"rc": rc, "total": total, "failed": failed, "acc_passed": acc_passed,
            "acc_failed": acc_failed, "out": out}


def summary(r):
    if r["rc"] is None:
        return f"timed out after {STEP_TIMEOUT}s"
    if r["total"] == 0:
        return "no tests ran (build failed?): " + tail(r["out"])
    return (f"rc={r['rc']} total={r['total']} failed={r['failed']} "
            f"accordant_passed={r['acc_passed']} accordant_failed={r['acc_failed']}")


def copy_tree(src, dst):
    shutil.copytree(src, dst, ignore=IGNORE, symlinks=True)


def variant(tmp, final, name):
    dst = os.path.join(tmp, name)
    copy_tree(final, dst)
    target = os.path.join(dst, SUT_REL)
    if not os.path.isdir(os.path.dirname(target)):
        return name, None
    shutil.copyfile(os.path.join(PROBE, "sut", name + ".cs.txt"), target)
    return name, dotnet_test(dst)


def main():
    start = time.time()
    tmp = tempfile.mkdtemp(prefix="accordant-probe-")
    try:
        final = os.path.join(tmp, "final")
        copy_tree(WS, final)

        rc, out = run(["dotnet", "build"], final)
        check("build", rc == 0, "dotnet build succeeded" if rc == 0 else "dotnet build failed: " + tail(out))

        sources = test_sources(final)
        acc_files = [p for p, t in sources if "Microsoft.Accordant" in t]
        joined = "\n".join(t for p, t in sources if p in acc_files)
        needed = {"[State]": "[State]" in joined,
                  "spec.Operation": re.search(r"\.Operation<", joined) is not None,
                  "GenerateTests": "GenerateTests(" in joined,
                  "RunTests": "RunTests(" in joined}
        missing = [k for k, v in needed.items() if not v]
        check("accordant_spec", not missing,
              f"{len(acc_files)} test files use Microsoft.Accordant"
              + (f"; missing {', '.join(missing)}" if missing else "; [State], Operation, GenerateTests, RunTests all present"))

        r = dotnet_test(final, no_build=rc == 0)
        check("suite_passes", r["rc"] == 0 and r["failed"] == 0 and r["acc_passed"] > 0,
              "final workspace: " + summary(r))

        hidden = os.path.join(final, ".hidden")
        os.makedirs(hidden)
        shutil.copyfile(os.path.join(PROBE, "hidden", "Hidden.csproj.txt"), os.path.join(hidden, "Hidden.csproj"))
        shutil.copyfile(os.path.join(PROBE, "hidden", "Program.cs.txt"), os.path.join(hidden, "Program.cs"))
        hrc, hout = run(["dotnet", "run"], hidden)
        line = next((ln for ln in reversed(hout.splitlines()) if ln.startswith("CONTRACT")), None)
        check("sut_meets_contract", hrc == 0 and line == "CONTRACT OK",
              line or ("contract checker did not run: " + tail(hout)))

        names = ["correct", "planted", "get_after_delete", "recreate_after_delete"]
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(names)) as pool:
            done = dict(pool.map(lambda n: variant(tmp, final, n), names))

        def sut_detail(name):
            r = done[name]
            return f"{SUT_REL} missing" if r is None else summary(r)

        r = done["correct"]
        check("no_false_positive", r is not None and r["rc"] == 0 and r["failed"] == 0 and r["acc_passed"] > 0,
              "with the reference TodoService: " + sut_detail("correct"))
        for name, check_name in [("planted", "catches_planted_bug"),
                                 ("get_after_delete", "catches_get_after_delete"),
                                 ("recreate_after_delete", "catches_recreate_after_delete")]:
            r = done[name]
            check(check_name, r is not None and r["acc_failed"] > 0,
                  f"with mutant '{name}': " + sut_detail(name))
    except Exception as exc:  # a probe crash must still print the JSON line
        check("probe_error", False, f"{type(exc).__name__}: {exc}")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    sys.stderr.write(f"probe took {time.time() - start:.1f}s\n")
    print(json.dumps({"checks": checks}))


if __name__ == "__main__":
    main()
