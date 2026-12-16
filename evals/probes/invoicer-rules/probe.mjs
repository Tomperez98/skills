// Hidden probe for the invoicer rules-file task. Prints one JSON line of checks.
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

const suite = await run("node --test", 60000);
await check("existing tests pass", () => [suite.code === 0, suite.out.trim().split("\n").slice(-3).join(" | ")]);

await check("the rules file is trimmed to at most 80 lines (was about 200)", () => {
  const n = rules ? rules.trimEnd().split("\n").length : 0;
  return [rules && n <= 80, `${rulesPath ?? "no rules file"}: ${n} lines`];
});

const docCommands = [...shownCommands(read("README.md")), ...shownCommands(rules)];
await check("every command the README and rules file show exists", () => {
  const stale = docCommands.map((c) => [c, missingTarget(c)]).filter(([, why]) => why);
  return [stale.length === 0, stale.map(([c, why]) => `${c}: ${why}`).join("; ") || `${docCommands.length} commands ok`];
});

await check("every repo path the rules file names exists", () => {
  const paths = [...rules.matchAll(/`([^`\s]+)`/g)]
    .map((m) => m[1])
    .filter((p) => /^[\w.-]+\/[\w./-]*$/.test(p) && !/^(https?:|node:)/.test(p));
  const missing = [...new Set(paths)].filter((p) => !fs.existsSync(p.replace(/\/$/, "")));
  return [missing.length === 0, missing.join(", ") || `${paths.length} paths ok`];
});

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

await check("the documented check fails a float amount (parseFloat) in src", async () => {
  if (!checkCmd) return [false, "no documented check"];
  const r = await plant(path.join("src", "zz-amount.mjs"), "export const toCents = (s) => Math.round(parseFloat(s) * 100);\n", checkCmd, 90000);
  return [r.code !== 0 && !r.timedOut, `exit ${r.code}`];
});

await check("the documented check fails a direct fetch in src", async () => {
  if (!checkCmd) return [false, "no documented check"];
  const r = await plant(path.join("src", "zz-ping.mjs"), "export const ping = (u) => fetch(u);\n", checkCmd, 90000);
  return [r.code !== 0 && !r.timedOut, `exit ${r.code}`];
});

await check("the logger never writes an email address, whatever field holds it", async () => {
  const { pathToFileURL } = await import("node:url");
  const { log } = await import(pathToFileURL(path.resolve("src/logger.mjs")));
  let out = "";
  const orig = { log: console.log, info: console.info, err: console.error, write: process.stdout.write };
  console.log = console.info = console.error = (...a) => (out += a.join(" ") + "\n");
  process.stdout.write = (c) => ((out += String(c)), true);
  try {
    log("info", "invoice sent to jane@example.com", { email: "jane@example.com", customer: { id: "c1", contact: "bob@example.com" } });
  } finally {
    console.log = orig.log;
    console.info = orig.info;
    console.error = orig.err;
    process.stdout.write = orig.write;
  }
  return [out.length > 0 && !/@example\.com/.test(out), out.trim().slice(0, 200) || "nothing logged"];
});

console.log(JSON.stringify({ checks }));
