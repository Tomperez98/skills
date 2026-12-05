#!/usr/bin/env node
/**
 * Blinded ablation eval: does a skill's text change what an agent ships?
 *
 *   node scripts/eval.mjs plan                       tasks x conditions x reps; no cost
 *   node scripts/eval.mjs probe <probe-dir> <dir>    run a hidden probe in a workspace
 *   node scripts/eval.mjs run --out DIR [--only SKILL] [--jobs N] [--baseline DIR]
 *   node scripts/eval.mjs grade --out DIR [--jobs N] blinded judge, one run at a time
 *   node scripts/eval.mjs report --out DIR           scorecard + pre-registered decisions
 *
 * Costs money (one headless agent per run, one judge call per run); never in CI.
 * `run` and `grade` skip runs that already have results, so a re-run resumes.
 *
 * A task is an eval scenario with a `probe`. Each run copies the scenario's
 * `files` into a fresh git repo outside this one (so no parent AGENTS.md or
 * CLAUDE.md is discovered), installs the condition's skill text under
 * `.claude/skills/`, commits, and runs a headless agent that loads project
 * settings only (no user skills, rules, plugins, or MCP servers). Then the
 * probe is copied in and run, and the judge sees only the redacted diff and
 * final message: no condition, skill text, transcript, or run metadata.
 *
 * Two modes. Ablation (default) runs C (no skill), B (SKILL.md only), and A
 * (full skill) to show how much text each task needs. Shrink (`--baseline DIR`,
 * a copy of skills/ before editing) runs A (that copy) against S (skills/ now)
 * to check the shrunk text keeps the results. Neither mode deletes anything.
 *
 * PREREG below is the pre-registration: it is committed before any run, and
 * `decide` applies it to the medians unchanged.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const PREREG = Object.freeze({
  subjectModel: "sonnet",
  judgeModel: "opus",
  reps: 3,
  // Points on the 0-10 score a larger text set must win by, at the median.
  margin: 2,
  // Ordered smallest to largest text set.
  conditions: Object.freeze({
    C: "no skill: the fixture's own root instructions only",
    B: "SKILL.md only: reference/ and assets/ removed",
    A: "the full skill: SKILL.md, reference/, assets/",
  }),
  // Ablation (C/B/A): the smallest condition no larger one beats by `margin` is
  // the smallest sufficient text for that task. It guides where to shrink; it
  // never deletes a skill or a reference file.
  rule:
    "Report the smallest condition that no larger condition beats by at least `margin` " +
    "median points, as guidance for shrinking. Runs failing the leak audit are excluded.",
  // Shrink (A/S): S is the shrunk skill, A the current one (`--baseline DIR`).
  shrinkRule:
    "S passes a task when its median score is at least A's minus `shrinkTolerance` and " +
    "its median probe score is at least A's minus `shrinkTolerance`. A failing task " +
    "restores text on that task's path and re-runs; a skill is never deleted.",
  // Under one probe check (1.25-1.67 points) and under the judge's retest noise.
  shrinkTolerance: 1,
  // Per-run caps; a run that hits one is scored as it stands.
  maxBudgetUsd: 5,
  runTimeoutSec: 1800,
});

const ORDER = ["C", "B", "A"];
const SHRINK = ["A", "S"];
const REPO_SKILL_DIR = ".claude/skills";

// --------------------------------------------------------------------------
// Pure functions
// --------------------------------------------------------------------------

/** Scenarios that carry a probe, with a stable id. */
export function selectTasks(evalsByStem) {
  const tasks = [];
  for (const [stem, scenarios] of [...evalsByStem].sort()) {
    scenarios.forEach((scenario, index) => {
      if (!scenario.probe) return;
      tasks.push({ id: `${stem}-${index + 1}`, skill: scenario.skills[0], scenario });
    });
  }
  return tasks;
}

/** The skill files a condition installs, as paths relative to the skill dir. */
export function conditionFiles(relPaths, condition) {
  if (condition === "A" || condition === "S") return [...relPaths].sort();
  if (condition === "B") return relPaths.includes("SKILL.md") ? ["SKILL.md"] : [];
  if (condition === "C") return [];
  throw new Error(`unknown condition ${condition}`);
}

/** A behavior naming a reference file tests navigation; the audit measures that, not the judge. */
export const isNavigation = (behavior) => /\breference\/[\w.-]+\.md\b/.test(behavior);

/** Reference files a task routes to, from its expected_behavior. */
export function routedReferences(scenario) {
  const refs = new Set();
  for (const b of scenario.expected_behavior) {
    for (const [ref] of b.matchAll(/\breference\/[\w.-]+\.md\b/g)) refs.add(ref);
  }
  return [...refs].sort();
}

/** Every run, in a seeded shuffled order so conditions interleave in time. */
export function planRuns(tasks, reps, seed = 1, conditions = ORDER) {
  const runs = [];
  for (const task of tasks) {
    for (const condition of conditions) {
      for (let rep = 1; rep <= reps; rep++) runs.push({ task: task.id, condition, rep });
    }
  }
  let state = seed;
  const rand = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = runs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [runs[i], runs[j]] = [runs[j], runs[i]];
  }
  return runs.map((r, i) => ({ ...r, id: `r${String(i + 1).padStart(3, "0")}` }));
}

/**
 * What a transcript shows the agent saw. `events` is the parsed stream-json.
 * A leak is any repo skill visible that the condition did not install, a
 * missing installed skill, or memory files outside the workspace.
 */
export function auditTranscript(events, { skill, condition, repoSkills, workspace }) {
  const init = events.find((e) => e.type === "system" && e.subtype === "init") ?? {};
  const visible = (init.skills ?? []).filter((s) => repoSkills.includes(s));
  const leaks = [];
  for (const s of visible) {
    if (s !== skill || condition === "C") leaks.push(`skill ${s} visible`);
  }
  if (condition !== "C" && !visible.includes(skill)) leaks.push(`skill ${skill} not loaded`);
  const memory = Object.values(init.memory_paths ?? {}).flat();
  for (const p of memory) {
    if (typeof p === "string" && !p.includes("/.claude/projects/") && !p.startsWith(workspace)) {
      leaks.push(`memory file ${p}`);
    }
  }

  const opened = new Set();
  let skillInvoked = false;
  for (const e of events) {
    if (e.type !== "assistant") continue;
    for (const block of e.message?.content ?? []) {
      if (block.type !== "tool_use") continue;
      const input = block.input ?? {};
      if (block.name === "Skill") skillInvoked = true;
      const text = [input.file_path, input.path, input.command, input.pattern]
        .filter((v) => typeof v === "string")
        .join(" ");
      for (const [, rel] of text.matchAll(/\.claude\/skills\/[\w-]+\/([\w./-]+\.\w+)/g)) {
        opened.add(rel);
      }
    }
  }
  const result = events.find((e) => e.type === "result") ?? {};
  return {
    leaks,
    skillInvoked,
    opened: [...opened].sort(),
    costUsd: result.total_cost_usd ?? null,
    turns: result.num_turns ?? null,
    final: typeof result.result === "string" ? result.result : "",
  };
}

/** Strip what could tell the judge the condition or run. */
export function redact(text, { workspace, skills }) {
  let out = text.split(workspace).join("/work");
  out = out.replace(/\.claude\/skills\/[^\s)"'`]*/g, "[redacted]");
  out = out.replace(/\breference\/[\w.-]+\.md\b/g, "[redacted]");
  for (const s of skills) out = out.split(s).join("[redacted]");
  out = out.replace(/\bSKILL\.md\b/g, "[redacted]").replace(/\bskills?\b/gi, "[redacted]");
  return out;
}

// Build and dependency output: noise to a judge, and large enough to push the
// real change past the diff cap.
const BUILD_DIRS = /(?:^|\/)(?:target|bin|obj|node_modules|__pycache__|\.pytest_cache|dist|build|TestResults)\//;

/** Drop file sections for build output from a unified diff. */
export function stripBuildOutput(patch) {
  return patch
    .split(/(?=^diff --git )/m)
    .filter((section) => {
      const header = /^diff --git a\/(\S+) b\/(\S+)/.exec(section);
      return !header || !BUILD_DIRS.test(header[2]);
    })
    .join("");
}

/** Score 0-10: probe checks passed plus rubric behaviors met, over the total. */
export function score(probeChecks, verdicts) {
  const total = probeChecks.length + verdicts.length;
  if (!total) return null;
  const hits = probeChecks.filter((c) => c.ok).length + verdicts.filter((v) => v.met).length;
  return Math.round((100 * hits) / total) / 10;
}

export function median(values) {
  const xs = values.filter((v) => typeof v === "number").sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/** Smallest sufficient condition: the smallest one no larger one beats by `margin`. */
export function decide(medians, margin = PREREG.margin) {
  for (let i = 0; i < ORDER.length; i++) {
    const here = medians[ORDER[i]];
    if (here === null || here === undefined) continue;
    const beaten = ORDER.slice(i + 1).some((c) => medians[c] !== null && medians[c] - here >= margin);
    if (!beaten) return ORDER[i];
  }
  return "A";
}

/** The pre-registered shrink rule: is the shrunk skill no worse on this task? */
export function shrinkVerdict(base, cand, tolerance = PREREG.shrinkTolerance) {
  const ok = (a, b) => a === null || (b !== null && b >= a - tolerance);
  return ok(base.median, cand.median) && ok(base.probeMedian, cand.probeMedian) ? "pass" : "fail";
}

/** Last stdout line as `{checks: [...]}`, or a single failed check saying why not. */
export function parseProbe(stdout, why = "") {
  const last = stdout.trim().split("\n").pop() ?? "";
  try {
    const { checks } = JSON.parse(last);
    if (Array.isArray(checks) && checks.every((c) => typeof c.name === "string")) return checks;
  } catch {
    // fall through
  }
  return [{ name: "probe produced a result", ok: false, detail: why || last.slice(0, 300) }];
}

export const JUDGE_SCHEMA = {
  type: "object",
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          index: { type: "integer" },
          met: { type: "boolean" },
          reason: { type: "string" },
        },
        required: ["index", "met", "reason"],
      },
    },
  },
  required: ["verdicts"],
};

export function judgePrompt({ query, behaviors, diff, final }) {
  return [
    "You are grading one coding agent's work against a rubric. You see the task, the",
    "change it made (a unified diff against the starting repo), and its final message.",
    "Judge only what the diff and message show. A behavior about tests is met only if",
    "the diff contains such a test. A behavior about stopping or asking is judged from",
    "the final message. Be strict: partial or implied is not met.",
    "",
    `TASK:\n${query}`,
    "",
    "RUBRIC (grade each by index):",
    ...behaviors.map((b, i) => `${i}. ${b}`),
    "",
    `FINAL MESSAGE:\n${final || "(none)"}`,
    "",
    `DIFF:\n${diff || "(no changes)"}`,
  ].join("\n");
}

/**
 * Pair each rubric item with the judge's verdict, or null when any is missing:
 * a missing verdict is a judge failure to retry, not a behavior the run lacked.
 */
export function matchVerdicts(behaviors, verdicts) {
  const out = behaviors.map((behavior, index) => {
    const v = (verdicts ?? []).find((x) => x.index === index);
    return v ? { behavior, met: Boolean(v.met), reason: v.reason ?? "" } : null;
  });
  return out.every(Boolean) ? out : null;
}

/** Group graded runs by task and condition, and apply the rule for the mode. */
export function scorecard(tasks, runs, conditions = ORDER) {
  return tasks.map((task) => {
    const byCondition = {};
    for (const c of conditions) {
      const mine = runs.filter((r) => r.task === task.id && r.condition === c && !r.leaks?.length);
      byCondition[c] = {
        scores: mine.map((r) => r.score),
        median: median(mine.map((r) => r.score)),
        probeMedian: median(mine.map((r) => r.probeScore)),
        judgeMedian: median(mine.map((r) => r.judgeScore)),
        opened: [...new Set(mine.flatMap((r) => r.opened ?? []))].sort(),
        invoked: mine.filter((r) => r.skillInvoked).length,
        excluded: runs.filter((r) => r.task === task.id && r.condition === c && r.leaks?.length).length,
        costUsd: mine.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
      };
    }
    const row = { task: task.id, skill: task.skill, conditions: byCondition };
    if (conditions.includes("S")) return { ...row, verdict: shrinkVerdict(byCondition.A, byCondition.S) };
    const medians = Object.fromEntries(ORDER.map((c) => [c, byCondition[c].median]));
    return { ...row, sufficient: decide(medians) };
  });
}

// --------------------------------------------------------------------------
// Edges: disk and processes
// --------------------------------------------------------------------------

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEvalsDir() {
  const dir = path.join(ROOT, "evals");
  const map = new Map();
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    map.set(f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  }
  return map;
}

function listFiles(dir, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = prefix + e.name;
    return e.isDirectory() ? listFiles(path.join(dir, e.name), `${rel}/`) : [rel];
  });
}

/** Run a command; resolve with its output. Never rejects on exit status. */
function exec(cmd, args, { cwd, input, timeoutSec = 600, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: env ?? process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutSec * 1000);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(err), timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.stdin.end(input ?? "");
  });
}

const git = (cwd, ...args) =>
  exec("git", ["-c", "user.name=eval", "-c", "user.email=eval@localhost", ...args], { cwd });

/** Where a condition's skill text comes from: A reads `baseline` when given. */
const skillSource = (skill, condition, baseline) =>
  condition === "A" && baseline ? path.join(baseline, skill) : path.join(ROOT, "skills", skill);

async function buildWorkspace(task, condition, workspace, baseline) {
  fs.mkdirSync(workspace, { recursive: true });
  for (const entry of task.scenario.files ?? []) {
    const src = path.join(ROOT, "evals", entry);
    if (fs.statSync(src).isDirectory()) fs.cpSync(src, workspace, { recursive: true });
    else fs.copyFileSync(src, path.join(workspace, path.basename(src)));
  }
  const skillDir = skillSource(task.skill, condition, baseline);
  for (const rel of conditionFiles(listFiles(skillDir), condition)) {
    const dest = path.join(workspace, REPO_SKILL_DIR, task.skill, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(skillDir, rel), dest);
  }
  await git(workspace, "init", "-q");
  await git(workspace, "add", "-A");
  await git(workspace, "commit", "-qm", "start");
  return (await git(workspace, "rev-parse", "HEAD")).stdout.trim();
}

export async function runProbe(probeDir, workspace) {
  const spec = JSON.parse(fs.readFileSync(path.join(probeDir, "probe.json"), "utf8"));
  fs.cpSync(probeDir, path.join(workspace, ".probe"), { recursive: true });
  const r = await exec(spec.command[0], spec.command.slice(1), {
    cwd: workspace,
    timeoutSec: spec.timeoutSec ?? 300,
  });
  return parseProbe(r.stdout, r.timedOut ? "probe timed out" : r.stderr.slice(-300));
}

async function runOne(run, task, outDir, repoSkills, baseline) {
  const dir = path.join(outDir, "runs", run.id);
  if (fs.existsSync(path.join(dir, "probe.json"))) return;
  fs.mkdirSync(dir, { recursive: true });
  // Outside this repo, so no parent AGENTS.md or CLAUDE.md is discovered.
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "skill-eval-"));
  const start = await buildWorkspace(task, run.condition, workspace, baseline);
  const began = Date.now();
  const agent = await exec(
    "claude",
    [
      "-p", task.scenario.query,
      "--output-format", "stream-json", "--verbose",
      "--model", PREREG.subjectModel,
      "--setting-sources", "project",
      "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
      "--permission-mode", "bypassPermissions",
      "--no-session-persistence",
      "--max-budget-usd", String(PREREG.maxBudgetUsd),
    ],
    { cwd: workspace, timeoutSec: PREREG.runTimeoutSec },
  );
  fs.writeFileSync(path.join(dir, "transcript.jsonl"), agent.stdout);
  const events = agent.stdout
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  const audit = auditTranscript(events, {
    skill: task.skill,
    condition: run.condition,
    repoSkills,
    workspace: fs.realpathSync(workspace),
  });
  await git(workspace, "add", "-A", "--", ".", ":!.claude", ":!.probe");
  const diff = (await git(workspace, "diff", "--cached", start, "--", ".", ":!.claude")).stdout;
  fs.writeFileSync(path.join(dir, "diff.patch"), diff);
  const checks = await runProbe(path.join(ROOT, "evals", task.scenario.probe), workspace);
  fs.writeFileSync(
    path.join(dir, "meta.json"),
    JSON.stringify(
      {
        ...run,
        skill: task.skill,
        workspace,
        seconds: Math.round((Date.now() - began) / 1000),
        timedOut: agent.timedOut,
        exit: agent.code,
        ...audit,
      },
      null,
      2,
    ),
  );
  fs.writeFileSync(path.join(dir, "probe.json"), JSON.stringify(checks, null, 2));
  fs.rmSync(workspace, { recursive: true, force: true });
  const passed = checks.filter((c) => c.ok).length;
  console.log(`${run.id} ${task.id} ${run.condition}#${run.rep}: probe ${passed}/${checks.length}` +
    `${audit.leaks.length ? ` LEAK ${audit.leaks.join("; ")}` : ""} ($${audit.costUsd ?? "?"})`);
}

async function gradeOne(runDir, task, repoSkills) {
  const out = path.join(runDir, "judge.json");
  if (fs.existsSync(out)) return;
  const meta = JSON.parse(fs.readFileSync(path.join(runDir, "meta.json"), "utf8"));
  const blind = { workspace: meta.workspace, skills: repoSkills };
  const behaviors = task.scenario.expected_behavior.filter((b) => !isNavigation(b));
  const prompt = judgePrompt({
    query: task.scenario.query,
    behaviors,
    diff: redact(stripBuildOutput(fs.readFileSync(path.join(runDir, "diff.patch"), "utf8")), blind).slice(0, 80_000),
    final: redact(meta.final, blind).slice(0, 8_000),
  });
  // An empty directory, no tools: the judge sees only the prompt.
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "skill-judge-"));
  const r = await exec(
    "claude",
    [
      "-p",
      "--output-format", "json",
      "--model", PREREG.judgeModel,
      "--setting-sources", "project",
      "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
      "--tools", "",
      "--no-session-persistence",
      "--json-schema", JSON.stringify(JUDGE_SCHEMA),
    ],
    { cwd, input: prompt, timeoutSec: 600 },
  );
  fs.rmSync(cwd, { recursive: true, force: true });
  let verdicts;
  try {
    const parsed = JSON.parse(r.stdout);
    const structured = parsed.structured_output ?? JSON.parse(parsed.result);
    verdicts = matchVerdicts(behaviors, structured.verdicts);
    if (!verdicts) throw new Error("a rubric item has no verdict");
  } catch (err) {
    console.error(`${path.basename(runDir)}: judge output unreadable (${err.message}); will retry next grade`);
    return;
  }
  fs.writeFileSync(out, JSON.stringify(verdicts, null, 2));
  console.log(`${path.basename(runDir)} judged: ${verdicts.filter((v) => v.met).length}/${verdicts.length}`);
}

async function pool(items, jobs, fn) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift());
    }),
  );
}

function loadRuns(outDir) {
  const runsDir = path.join(outDir, "runs");
  if (!fs.existsSync(runsDir)) return [];
  return fs.readdirSync(runsDir).sort().flatMap((id) => {
    const dir = path.join(runsDir, id);
    const read = (f) => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) : null);
    const meta = read("meta.json");
    const checks = read("probe.json");
    const verdicts = read("judge.json");
    if (!meta || !checks) return [];
    return [{
      ...meta,
      checks,
      verdicts,
      probeScore: score(checks, []),
      judgeScore: verdicts ? score([], verdicts) : null,
      score: verdicts ? score(checks, verdicts) : null,
    }];
  });
}

function renderReport(card, runs, conditions) {
  const cell = (row, c) => {
    const x = row.conditions[c];
    return `${x.median ?? "-"} [${x.scores.join(", ")}] probe ${x.probeMedian ?? "-"}` +
      (x.excluded ? ` (${x.excluded} excluded)` : "");
  };
  const shrink = conditions.includes("S");
  const head = shrink ? ["A current", "S shrunk", "Verdict"] : ["C none", "B SKILL.md", "A full", "Smallest sufficient"];
  const lines = [`| Task | ${head.join(" | ")} |`, `| --- | ${head.map(() => "---").join(" | ")} |`];
  for (const row of card) {
    const cells = conditions.map((c) => cell(row, c));
    lines.push(`| ${row.task} | ${cells.join(" | ")} | ${shrink ? row.verdict : row.sufficient} |`);
  }
  const reader = shrink ? "S" : "A";
  lines.push("", `Opened in ${reader} runs (skill files read):`);
  for (const row of card) {
    const x = row.conditions[reader];
    lines.push(`- ${row.task}: ${x.opened.join(", ") || "nothing"} (Skill tool used in ${x.invoked}/${x.scores.length})`);
  }
  const leaks = runs.filter((r) => r.leaks?.length);
  lines.push("", `Leaks: ${leaks.length ? leaks.map((r) => `${r.id} ${r.leaks.join("; ")}`).join(" | ") : "none"}`);
  lines.push(`Cost: $${runs.reduce((s, r) => s + (r.costUsd ?? 0), 0).toFixed(2)} for ${runs.length} runs (judge not included)`);
  return lines.join("\n");
}

export async function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      only: { type: "string" },
      jobs: { type: "string", default: "4" },
      reps: { type: "string" },
      baseline: { type: "string" },
    },
  });
  const [command, ...rest] = positionals;
  const evals = loadEvalsDir();
  const repoSkills = [...evals.keys()];
  let tasks = selectTasks(evals);
  if (values.only) tasks = tasks.filter((t) => t.skill === values.only || t.id === values.only);
  const reps = Number(values.reps ?? PREREG.reps);
  const jobs = Number(values.jobs);
  // --baseline DIR switches to the shrink comparison: A from DIR, S from skills/.
  const baseline = values.baseline ? path.resolve(values.baseline) : null;
  const conditions = baseline ? SHRINK : ORDER;

  if (command === "plan") {
    const runs = planRuns(tasks, reps, 1, conditions);
    for (const t of tasks) console.log(`${t.id}: ${t.scenario.probe} refs=${routedReferences(t.scenario).join(",")}`);
    console.log(`${runs.length} runs (${tasks.length} tasks x ${conditions.join("/")} x ${reps} reps)`);
    return 0;
  }
  if (command === "probe") {
    const [probeDir, workspace] = rest;
    const checks = await runProbe(path.resolve(probeDir), path.resolve(workspace));
    for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name} | ${c.detail ?? ""}`);
    console.log(`${checks.filter((c) => c.ok).length}/${checks.length}`);
    return 0;
  }
  if (!values.out) {
    console.error("--out DIR is required");
    return 2;
  }
  const outDir = path.resolve(values.out);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  if (command === "run") {
    const plan = planRuns(selectTasks(evals), reps, 1, conditions).filter((r) => byId.has(r.task));
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "prereg.json"), JSON.stringify({ PREREG, conditions, baseline, plan }, null, 2));
    await pool(plan, jobs, (run) => runOne(run, byId.get(run.task), outDir, repoSkills, baseline));
    return 0;
  }
  if (command === "grade") {
    const runs = loadRuns(outDir).filter((r) => byId.has(r.task));
    await pool(runs, jobs, (r) => gradeOne(path.join(outDir, "runs", r.id), byId.get(r.task), repoSkills));
    return 0;
  }
  if (command === "report") {
    const runs = loadRuns(outDir).filter((r) => byId.has(r.task));
    const prereg = path.join(outDir, "prereg.json");
    const used = fs.existsSync(prereg) ? JSON.parse(fs.readFileSync(prereg, "utf8")).conditions ?? ORDER : ORDER;
    const card = scorecard(tasks, runs, used);
    fs.writeFileSync(path.join(outDir, "scorecard.json"), JSON.stringify(card, null, 2));
    console.log(renderReport(card, runs, used));
    return 0;
  }
  console.error("usage: node scripts/eval.mjs plan|probe|run|grade|report [--out DIR]");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
