// Shared plumbing for the Accordant .NET probes (copied verbatim into each probe dir).
// Runs with cwd = the agent's workspace. Never touches it: every build runs in a temporary copy.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const WS = process.cwd();
const IGNORE = new Set(["bin", "obj", ".probe", ".git", "TestResults", ".hidden", "node_modules"]);
const ACCORDANT_MARKERS = ["RunTests(", "GenerateTests(", "GenerateConcurrentTests(", ".Allows(", ".AllowsConcurrent("];
const ENV = {
  ...process.env,
  DOTNET_CLI_TELEMETRY_OPTOUT: "1",
  DOTNET_NOLOGO: "1",
  DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
  MSBUILDDISABLENODEREUSE: "1",
  DOTNET_CLI_USE_MSBUILD_SERVER: "0",
  UseSharedCompilation: "false",
};

export const checks = [];
export function check(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 600) });
}

/** Run argv; resolve {rc, out}; rc is null on timeout (the process group is killed). */
export function run(argv, cwd, timeoutSec = 150) {
  return new Promise((resolve) => {
    const proc = spawn(argv[0], argv.slice(1), { cwd, env: ENV, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let out = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => {
      try { process.kill(-proc.pid, "SIGKILL"); } catch {}
    }, timeoutSec * 1000);
    proc.on("error", (e) => { clearTimeout(timer); resolve({ rc: -1, out: String(e) }); });
    proc.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ rc: signal === "SIGKILL" ? null : code, out });
    });
  });
}

export function tail(text, n = 3) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const errors = lines.filter((l) => /error|Failed|failed/.test(l));
  return (errors.length ? errors : lines).slice(-n).join(" | ");
}

export function copyTree(src, dst) {
  fs.cpSync(src, dst, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (p) => !IGNORE.has(path.basename(p)),
  });
}

/** C# files outside src/, bin/, obj/ and dot dirs. */
export function testSources(root) {
  const found = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? path.join(rel, e.name) : e.name;
      if (e.isDirectory()) {
        if (["bin", "obj"].includes(e.name) || e.name.startsWith(".") || r === "src") continue;
        walk(path.join(dir, e.name), r);
      } else if (e.name.endsWith(".cs")) {
        found.push({ path: path.join(dir, e.name), text: fs.readFileSync(path.join(dir, e.name), "utf8") });
      }
    }
  };
  walk(root, "");
  return found;
}

function isAccordantClass(className, sources) {
  const short = className.split(/[.+]/).pop();
  const re = new RegExp("\\bclass\\s+" + short.replace(/[^\w]/g, "") + "\\b");
  return sources.some((s) => re.test(s.text) && ACCORDANT_MARKERS.some((m) => s.text.includes(m)));
}

/** dotnet test in root; counts results from the trx files, split by Accordant vs other test classes. */
export async function dotnetTest(root, { noBuild = false, timeoutSec = 150 } = {}) {
  const results = path.join(root, "TestResults");
  fs.rmSync(results, { recursive: true, force: true });
  const argv = ["dotnet", "test", "--logger", "trx", "--results-directory", results];
  if (noBuild) argv.push("--no-build");
  const { rc, out } = await run(argv, root, timeoutSec);
  const sources = testSources(root);
  let total = 0, failed = 0, accPassed = 0, accFailed = 0;
  if (fs.existsSync(results)) {
    for (const f of fs.readdirSync(results).filter((n) => n.endsWith(".trx"))) {
      const xml = fs.readFileSync(path.join(results, f), "utf8");
      const classes = new Map();
      for (const m of xml.matchAll(/<UnitTest\b[^>]*\bid="([^"]+)"[^>]*>[\s\S]*?<TestMethod\b[^>]*\bclassName="([^"]*)"/g)) classes.set(m[1], m[2]);
      for (const m of xml.matchAll(/<UnitTestResult\b[^>]*>/g)) {
        const tag = m[0];
        const testId = /\btestId="([^"]+)"/.exec(tag)?.[1];
        const outcome = /\boutcome="([^"]+)"/.exec(tag)?.[1];
        total++;
        const acc = isAccordantClass(classes.get(testId) ?? "", sources);
        if (outcome === "Failed") { failed++; if (acc) accFailed++; }
        else if (outcome === "Passed" && acc) accPassed++;
      }
    }
  }
  return { rc, total, failed, accPassed, accFailed, out };
}

export function summary(r, timeoutSec = 150) {
  if (r.rc === null) return `timed out after ${timeoutSec}s`;
  if (r.total === 0) return "no tests ran (build failed?): " + tail(r.out);
  return `rc=${r.rc} total=${r.total} failed=${r.failed} accordant_passed=${r.accPassed} accordant_failed=${r.accFailed}`;
}

/** Copy the workspace to <tmp>/<name> and overwrite one SUT file with a probe-owned variant. */
export async function variant(tmp, final, probeDir, sutRel, name, timeoutSec = 150) {
  const dst = path.join(tmp, name);
  copyTree(final, dst);
  const target = path.join(dst, sutRel);
  if (!fs.existsSync(path.dirname(target))) return [name, null];
  fs.copyFileSync(path.join(probeDir, "sut", name + ".cs.txt"), target);
  return [name, await dotnetTest(dst, { timeoutSec })];
}

/** Accordant API usage in the agent's test sources. */
export function accordantUse(final) {
  const files = testSources(final).filter((s) => s.text.includes("Microsoft.Accordant"));
  return { files: files.length, joined: files.map((f) => f.text).join("\n") };
}

export function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "accordant-probe-"));
}
