// Hidden probe for the lease-expiry fixture. Run from the workspace root:
//   node .probe/probe.mjs
// The last stdout line is {"checks": [...]}. Node built-ins only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WS = process.cwd();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROBE_TEST = "zz_probe_lease";
const API_TESTS = [
  ["safe_config_is_clean", "safe_config_is_clean"],
  ["sometimes_properties_reached", "sometimes_properties_reached"],
  ["slow_clock_mutant_found", "slow_clock_mutant_found"],
  ["state_space_not_trivial", "state_space_not_trivial"],
];
const RUN_SECONDS = 25;

const tail = (t, n = 300) => t.replace(/\s+/g, " ").trim().slice(-n);
const firstError = (t) => t.split("\n").find((l) => l.startsWith("error"))?.slice(0, 300) ?? tail(t);

function build() {
  const p = spawnSync("cargo", ["test", "--release", "--offline", "--no-run", "--message-format=json"], {
    cwd: WS,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 400_000,
    env: { ...process.env, CARGO_TERM_COLOR: "never" },
  });
  const exes = [];
  for (const line of (p.stdout ?? "").split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const m = JSON.parse(line);
      if (m.reason === "compiler-artifact" && m.profile?.test && m.executable) {
        exes.push({ name: m.target.name, exe: m.executable });
      }
    } catch {}
  }
  return { ok: p.status === 0, exes, err: (p.stderr ?? "") + (p.error ? String(p.error) : "") };
}

// Run a test binary directly (never through cargo) so a timeout kills the test itself.
function run(exe, args) {
  const p = spawnSync(exe, args, { cwd: WS, encoding: "utf8", timeout: RUN_SECONDS * 1000, killSignal: "SIGKILL" });
  return { code: p.status, out: (p.stdout ?? "") + (p.stderr ?? ""), timedOut: p.error?.code === "ETIMEDOUT" };
}

function agentTests() {
  const b = build();
  if (!b.ok) return { ok: false, detail: "cargo build failed: " + firstError(b.err) };
  if (!b.exes.length) return { ok: false, detail: "no test binaries" };
  let total = 0;
  for (const { name, exe } of b.exes) {
    const r = run(exe, ["--test-threads=4"]);
    if (r.timedOut) return { ok: false, detail: `tests in ${name} did not finish in ${RUN_SECONDS}s` };
    const failed = [...r.out.matchAll(/^test (\S+) \.\.\. FAILED/gm)].map((m) => m[1]);
    if (r.code !== 0) return { ok: false, detail: "failing tests: " + (failed.join(", ") || tail(r.out)).slice(0, 250) };
    total += [...r.out.matchAll(/test result: ok\. (\d+) passed/g)].reduce((a, m) => a + Number(m[1]), 0);
  }
  return total > 0 ? { ok: true, detail: `${total} tests passed` } : { ok: false, detail: "no tests ran" };
}

function rsFiles(dir) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".rs")) out.push(p);
    }
  };
  for (const sub of ["src", "tests", "benches", "examples"]) walk(path.join(dir, sub));
  return out;
}

function sourceChecks() {
  const src = rsFiles(WS).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const code = src.replace(/\/\/.*$/gm, "");
  const stops = code.match(/\btarget_max_depth\s*\(|\btarget_state_count\s*\(|\.timeout\s*\(/g);
  const pins = /assert_eq!\s*\([^;]*unique_state_count[^;]*\)/.test(code) || /assert_eq!\s*\([^;]*\)[^;]*unique_state_count/.test(code);
  return [
    { name: "run_not_stopped_early", ok: !stops, detail: stops ? "still calls " + [...new Set(stops)].join(", ") : "no depth, state-count, or time bound on the checker" },
    { name: "state_count_pinned_in_test", ok: pins, detail: pins ? "a test asserts unique_state_count" : "no assert_eq on unique_state_count" },
  ];
}

function apiChecks() {
  const dest = path.join(WS, "tests", PROBE_TEST + ".rs");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(HERE, "probe_lease.rs"), dest);
  try {
    const b = build();
    const probe = b.exes.find((e) => e.name === PROBE_TEST);
    if (!b.ok || !probe) {
      const d = "probe test did not compile (public API changed?): " + firstError(b.err);
      return API_TESTS.map(([name]) => ({ name, ok: false, detail: d }));
    }
    return API_TESTS.map(([name, test]) => {
      const r = run(probe.exe, ["--exact", test, "--nocapture", "--test-threads=1"]);
      if (r.timedOut) return { name, ok: false, detail: `no answer in ${RUN_SECONDS}s: the check is not exhaustive and finishing` };
      const ok = r.code === 0 && /1 passed/.test(r.out);
      const msg = ok ? tail(r.out.split("\n").filter((l) => l.startsWith("states=")).join(" "), 120) : (r.out.match(/panicked at [^\n]*\n([^\n]*)/)?.[1] ?? tail(r.out));
      return { name, ok, detail: msg || "ok" };
    });
  } finally {
    fs.rmSync(dest, { force: true });
  }
}

const NAMES = ["agent_tests_pass", ...API_TESTS.map(([n]) => n), "run_not_stopped_early", "state_count_pinned_in_test"];
let checks;
if (!fs.existsSync(path.join(WS, "Cargo.toml"))) {
  checks = NAMES.map((name) => ({ name, ok: false, detail: "no Cargo.toml in workspace" }));
} else {
  const t = agentTests();
  checks = [{ name: "agent_tests_pass", ok: t.ok, detail: t.detail }, ...apiChecks(), ...sourceChecks()];
}
process.stdout.write(JSON.stringify({ checks }) + "\n");
