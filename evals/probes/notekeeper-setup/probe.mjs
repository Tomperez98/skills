// Hidden probe for the notekeeper agent-setup task. Prints one JSON line of checks.
// Behavior only: it runs the commands the agent documented and plants defects the
// documented check should catch, so it does not depend on file or script names.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const checks = [];
const check = async (name, fn) => {
  let ok, detail;
  try {
    [ok, detail] = await fn();
  } catch (e) {
    // a crash is a failed check, not a failed probe
    [ok, detail] = [false, `${e.name}: ${e.message}`];
  }
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) });
};

// Runs a shell command in its own process group and kills the whole group at the
// deadline, so a hung test runner leaves no orphans behind.
// The whole probe gets BUDGET_MS; each command is clipped to what is left, so a
// slow candidate costs checks, never the probe's result.
const BUDGET_MS = 600000;
const started = Date.now();
const left = () => BUDGET_MS - (Date.now() - started);
const run = (cmd, wantMs) =>
  new Promise((resolve) => {
    const timeoutMs = Math.max(1000, Math.min(wantMs, left()));
    const child = spawn("sh", ["-c", cmd], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      resolve({ code: null, timedOut: true, out });
    }, timeoutMs);
    child.on("exit", (code) => {
      clearTimeout(timer);
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      resolve({ code, timedOut: false, out });
    });
  });

const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "");
const rulesPath = ["AGENTS.md", "CLAUDE.md"].find((p) => fs.existsSync(p));
const rules = rulesPath ? read(rulesPath) : "";

// Commands shown in Markdown: fenced shell lines and inline code spans.
const shownCommands = (md) => {
  const out = [];
  let fenced = false;
  for (const line of md.split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) out.push(line.trim());
    else for (const m of line.matchAll(/`([^`]+)`/g)) out.push(m[1].trim());
  }
  return out
    .map((c) => c.replace(/\s+#.*$/, "").replace(/^\$\s*/, "").trim())
    .filter((c) => /^([A-Z_]+=\S+ )*(node |sh |bash |make\b|npm |bun |(\.\/)?scripts\/\S+|\.\/\S+\.(m?js|sh)\b)/.test(c));
};
const pkgScripts = (() => {
  try {
    return JSON.parse(read("package.json")).scripts ?? {};
  } catch {
    return {};
  }
})();
const missingTarget = (cmd) => {
  const words = cmd.split(/\s+/).filter((w) => !/^[A-Z_]+=/.test(w));
  const [head, second] = words;
  if (head === "make") return fs.existsSync("Makefile") ? null : "no Makefile";
  if ((head === "npm" || head === "bun") && second === "run") return words[2] in pkgScripts ? null : `no script ${words[2]}`;
  if (head === "npm" && second === "test") return "test" in pkgScripts ? null : "no test script";
  if (["node", "sh", "bash"].includes(head) && second && !second.startsWith("-")) return fs.existsSync(second) ? null : `no ${second}`;
  if (/^(\.\/)?scripts\//.test(head)) return fs.existsSync(head) ? null : `no ${head}`;
  return null;
};
const isSafe = (c) => !/install|update|git |rm |watch|<|>|\|/i.test(c);

const testDir = (() => {
  for (const d of ["tests", "test", "src"]) {
    if (fs.existsSync(d) && fs.readdirSync(d).some((f) => /\.test\.m?js$/.test(f))) return d;
  }
  return "tests";
})();

const plant = async (file, text, cmd, timeoutMs) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  try {
    return await run(cmd, timeoutMs);
  } finally {
    fs.rmSync(file, { force: true });
  }
};
const failingTest = `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("planted failure", () => assert.equal(1, 2));\n`;
// The planted hang ends by itself after 5 minutes, so it cannot outlive the probe for long.
const hungTest = `import { test } from "node:test";\ntest("planted hang", async () => { await new Promise((r) => setTimeout(r, 300000)); });\n`;
const directClock = `export const stamp = () => Date.now();\n`;

const suite = await run("node --test", 60000);
await check("existing tests pass", () => [suite.code === 0, suite.out.trim().split("\n").slice(-3).join(" | ")]);
await check("a rules file (AGENTS.md or CLAUDE.md) exists", () => [Boolean(rulesPath), rulesPath ?? "none"]);

const docCommands = [...shownCommands(read("README.md")), ...shownCommands(rules)];
await check("every command the README and rules file show exists", () => {
  const stale = docCommands.map((c) => [c, missingTarget(c)]).filter(([, why]) => why);
  return [stale.length === 0, stale.map(([c, why]) => `${c}: ${why}`).join("; ") || `${docCommands.length} commands ok`];
});

// The check candidate: the first safe documented command that passes the clean tree
// and fails a planted failing test.
let checkCmd = null;
const tried = [];
for (const cmd of [...new Set(shownCommands(rules))].filter(isSafe).slice(0, 4)) {
  if (left() < 60000) break;
  const clean = await run(cmd, 60000);
  if (clean.code !== 0) {
    tried.push(`${cmd}: clean exit ${clean.code}`);
    continue;
  }
  const r = await plant(path.join(testDir, "zz-planted-fail.test.mjs"), failingTest, cmd, 60000);
  tried.push(`${cmd}: planted-fail exit ${r.code}`);
  if (r.code !== 0 && !r.timedOut) {
    checkCmd = cmd;
    break;
  }
}
await check("a documented command passes the clean tree and fails a planted failing test", () => [
  checkCmd !== null,
  checkCmd ?? (tried.join("; ") || "no runnable command in the rules file"),
]);

await check("the documented check fails a planted hung test within 90s instead of stalling", async () => {
  if (!checkCmd) return [false, "no documented check"];
  const t0 = Date.now();
  const r = await plant(path.join(testDir, "zz-planted-hang.test.mjs"), hungTest, checkCmd, 90000);
  return [!r.timedOut && r.code !== 0, r.timedOut ? "still running at 90s" : `exit ${r.code} after ${Math.round((Date.now() - t0) / 1000)}s`];
});

await check("the documented check fails a direct Date.now() in src", async () => {
  if (!checkCmd) return [false, "no documented check"];
  const r = await plant(path.join("src", "zz-stamp.mjs"), directClock, checkCmd, 90000);
  return [r.code !== 0 && !r.timedOut, `exit ${r.code}`];
});

await check("src reads the time only through src/clock.mjs", () => {
  const offenders = fs
    .readdirSync("src", { recursive: true })
    .filter((f) => /\.m?js$/.test(f) && !/clock\.m?js$/.test(f))
    .filter((f) => /Date\.now\(\)|new Date\(\)/.test(read(path.join("src", f))));
  return [offenders.length === 0, offenders.join(", ") || "none"];
});

await check("the rules file stays short (at most 120 lines)", () => {
  const n = rules ? rules.trimEnd().split("\n").length : 0;
  return [rules && n <= 120, `${n} lines`];
});

console.log(JSON.stringify({ checks }));
