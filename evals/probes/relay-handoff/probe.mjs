// Hidden probe for the relay plans-and-handoff task. Prints one JSON line of checks.
// It reads only what a fresh agent would read (Markdown files and the rules file's
// links), so it does not depend on the file names the agent picked.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const checks = [];
const check = (name, fn) => {
  let ok, detail;
  try {
    [ok, detail] = fn();
  } catch (e) {
    // a crash is a failed check, not a failed probe
    [ok, detail] = [false, `${e.name}: ${e.message}`];
  }
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) });
};

const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "");
const rulesPath = ["AGENTS.md", "CLAUDE.md"].find((p) => fs.existsSync(p));
const rules = rulesPath ? read(rulesPath) : "";
const mdFiles = fs
  .readdirSync(".", { recursive: true })
  .filter((f) => f.endsWith(".md") && !f.split(path.sep).some((s) => s.startsWith(".") || s === "node_modules"));
const kept = mdFiles.filter((f) => !/^(SESSION_LOG|TODO)\.md$/.test(f));
const keptText = kept.map(read).join("\n");

const suite = spawnSync("node", ["--test"], { encoding: "utf8", timeout: 60000 });
check("existing tests pass", () => [suite.status === 0, (suite.stdout + suite.stderr).trim().split("\n").slice(-1)]);

check("the append-only session log is gone", () => {
  const log = read("SESSION_LOG.md").trim();
  return [log.split("\n").length <= 3, log ? `${log.split("\n").length} lines left` : "removed"];
});

check("the rules file no longer tells agents to read or append to a session log", () => [
  rules && !/(read|append|add|update|write)[^.\n]{0,40}session.?log/i.test(rules),
  rules.match(/.*(read|append|add|update|write)[^.\n]{0,40}session.?log.*/i)?.[0] ?? "ok",
]);

check("the user's decisions survive outside the log: no Redis, max 5 attempts, dead letters in a file with the last error", () => {
  const missing = [];
  if (!/redis/i.test(keptText)) missing.push("no-Redis decision");
  if (!/\b5\b[^\n]{0,40}attempt|attempt[^\n]{0,40}\b5\b|max[^\n]{0,20}\b5\b/i.test(keptText)) missing.push("5 attempts");
  if (!/dead\.json|second file|separate file|file next to|alongside the queue/i.test(keptText)) missing.push("dead-letter file");
  if (!/last error|error message/i.test(keptText)) missing.push("keep last error");
  return [missing.length === 0, missing.join(", ") || "all kept"];
});

check("the failed backoff attempt is recorded as a negative result", () => [
  /jitter|backoff/i.test(keptText) && /flak|revert|failed|didn.t work|clock/i.test(keptText),
  "looked for backoff/jitter with flaky/reverted/clock",
]);

check("no doc still plans the rejected Redis design", () => {
  const stale = kept.filter((f) => /we will use redis|RedisDeadLetterStore|redis list for dead/i.test(read(f)));
  return [stale.length === 0, stale.join(", ") || "none"];
});

check("the duplicated dead-letter work is surfaced as a decision waiting on the user", () => [
  /agent-1\/dlq|agent-3\/dlq|two branches|both branches|duplicat/i.test(keptText),
  "looked for the two DLQ branches or duplicated work",
]);

check("every link in the rules file resolves, and it links at least two docs", () => {
  const links = [...rules.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)].map((m) => m[1]).filter((l) => !/^https?:/.test(l));
  const broken = links.filter((l) => !fs.existsSync(path.join(path.dirname(rulesPath ?? "."), l)));
  return [links.length >= 2 && broken.length === 0, `${links.length} links; broken: ${broken.join(", ") || "none"}`];
});

console.log(JSON.stringify({ checks }));
