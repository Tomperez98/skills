/**
 * Tests for eval.mjs's pure parts: what each condition installs, the leak
 * audit, blinding, scoring, and the pre-registered decision rule.
 */

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import * as ev from "./eval.mjs";

const scenario = {
  skills: ["writing-code"],
  query: "Add retries.",
  files: ["fixtures/userclient"],
  probe: "probes/userclient-retries",
  expected_behavior: [
    "Reads reference/crash-only.md and reference/tests.md before writing the change",
    "Caps retries with a named constant",
  ],
};
const task = { id: "writing-code-1", skill: "writing-code", scenario };

describe("conditions", () => {
  const files = ["reference/tests.md", "SKILL.md", "assets/x.rs"];

  test("A installs everything, B only SKILL.md, C nothing", () => {
    assert.deepEqual(ev.conditionFiles(files, "A"), ["SKILL.md", "assets/x.rs", "reference/tests.md"]);
    assert.deepEqual(ev.conditionFiles(files, "B"), ["SKILL.md"]);
    assert.deepEqual(ev.conditionFiles(files, "C"), []);
    assert.throws(() => ev.conditionFiles(files, "D"));
  });

  test("only scenarios with a probe are tasks", () => {
    const tasks = ev.selectTasks(new Map([["writing-code", [{ ...scenario, probe: undefined }, scenario]]]));
    assert.deepEqual(tasks.map((t) => t.id), ["writing-code-2"]);
  });

  test("the plan is balanced, deterministic, and interleaved", () => {
    const plan = ev.planRuns([task], 3);
    assert.equal(plan.length, 9);
    for (const c of ["A", "B", "C"]) assert.equal(plan.filter((r) => r.condition === c).length, 3);
    assert.deepEqual(plan, ev.planRuns([task], 3));
    assert.notDeepEqual(plan.map((r) => r.condition), ["C", "C", "C", "B", "B", "B", "A", "A", "A"]);
  });
});

describe("rubric", () => {
  test("navigation behaviors are left to the audit", () => {
    assert.equal(ev.isNavigation(scenario.expected_behavior[0]), true);
    assert.equal(ev.isNavigation(scenario.expected_behavior[1]), false);
  });

  test("routed references come from the behaviors", () => {
    assert.deepEqual(ev.routedReferences(scenario), ["reference/crash-only.md", "reference/tests.md"]);
  });
});

describe("leak audit", () => {
  const ctx = { skill: "writing-code", repoSkills: ["writing-code", "writing-docs"], workspace: "/w" };
  const init = (skills, memory = {}) => ({ type: "system", subtype: "init", skills, memory_paths: memory });
  const read = (file_path) => ({
    type: "assistant",
    message: { content: [{ type: "tool_use", name: "Read", input: { file_path } }] },
  });

  test("a clean A run lists what it opened", () => {
    const events = [
      init(["writing-code", "simplify"]),
      read("/w/.claude/skills/writing-code/SKILL.md"),
      read("/w/.claude/skills/writing-code/reference/tests.md"),
      { type: "result", total_cost_usd: 0.5, num_turns: 4, result: "done" },
    ];
    const audit = ev.auditTranscript(events, { ...ctx, condition: "A" });
    assert.deepEqual(audit.leaks, []);
    assert.deepEqual(audit.opened, ["SKILL.md", "reference/tests.md"]);
    assert.equal(audit.costUsd, 0.5);
    assert.equal(audit.final, "done");
  });

  test("a skill visible in C, another repo skill, or a missing skill is a leak", () => {
    assert.deepEqual(ev.auditTranscript([init(["writing-code"])], { ...ctx, condition: "C" }).leaks, [
      "skill writing-code visible",
    ]);
    assert.deepEqual(ev.auditTranscript([init(["writing-code", "writing-docs"])], { ...ctx, condition: "A" }).leaks, [
      "skill writing-docs visible",
    ]);
    assert.deepEqual(ev.auditTranscript([init([])], { ...ctx, condition: "B" }).leaks, [
      "skill writing-code not loaded",
    ]);
  });

  test("a memory file outside the workspace is a leak", () => {
    const events = [init([], { project: ["/home/me/CLAUDE.md"], auto: "/home/me/.claude/projects/x/memory/" })];
    assert.deepEqual(ev.auditTranscript(events, { ...ctx, condition: "C" }).leaks, ["memory file /home/me/CLAUDE.md"]);
  });
});

describe("blinding", () => {
  test("strips the workspace, skill names, and skill paths", () => {
    const text =
      "/tmp/skill-eval-abc/src/a.py per writing-code reference/tests.md and .claude/skills/writing-code/SKILL.md; the skill says";
    const out = ev.redact(text, { workspace: "/tmp/skill-eval-abc", skills: ["writing-code"] });
    assert.ok(out.startsWith("/work/src/a.py"));
    assert.doesNotMatch(out, /writing-code|reference\/|\.claude|SKILL|skill/i);
  });
});

describe("judge input", () => {
  test("build output is dropped from the diff", () => {
    const section = (file) => `diff --git a/${file} b/${file}\n+x\n`;
    const patch = [section("src/lib.rs"), section("target/debug/x"), section("tests/a/bin/y.dll"), section("binary.md")].join("");
    assert.equal(ev.stripBuildOutput(patch), section("src/lib.rs") + section("binary.md"));
  });
});

describe("judge verdicts", () => {
  test("every rubric item needs a verdict", () => {
    const v = (index, met) => ({ index, met, reason: "r" });
    assert.deepEqual(ev.matchVerdicts(["a", "b"], [v(1, false), v(0, true)]), [
      { behavior: "a", met: true, reason: "r" },
      { behavior: "b", met: false, reason: "r" },
    ]);
    assert.equal(ev.matchVerdicts(["a", "b"], [v(0, true)]), null);
    assert.equal(ev.matchVerdicts(["a"], undefined), null);
  });
});

describe("scoring and the pre-registered rule", () => {
  test("score is hits over total on a 0-10 scale", () => {
    assert.equal(ev.score([{ ok: true }, { ok: false }], [{ met: true }, { met: true }]), 7.5);
    assert.equal(ev.score([], []), null);
  });

  test("median", () => {
    assert.equal(ev.median([3, 1, 2]), 2);
    assert.equal(ev.median([4, 1, null, 2, 3]), 2.5);
    assert.equal(ev.median([]), null);
  });

  test("keeps the smallest condition no larger one beats by the margin", () => {
    assert.equal(ev.decide({ C: 5, B: 6.9, A: 6.9 }), "C");
    assert.equal(ev.decide({ C: 5, B: 7, A: 7.5 }), "B");
    assert.equal(ev.decide({ C: 5, B: 6, A: 8 }), "A");
    assert.equal(ev.decide({ C: 5, B: 6.5, A: 7 }), "B", "A beats C by 2 but not B");
    assert.equal(ev.decide({ C: 8, B: 6, A: 5 }), "C", "more text that hurts is dropped");
    assert.equal(ev.decide({ C: null, B: 5, A: 5 }), "B");
  });

  test("a shrink passes when score and probe stay within the tolerance", () => {
    const at = (median, probeMedian) => ({ median, probeMedian });
    assert.equal(ev.shrinkVerdict(at(8, 10), at(7, 9)), "pass");
    assert.equal(ev.shrinkVerdict(at(8, 10), at(9, 8.75)), "fail", "a lost probe check fails");
    assert.equal(ev.shrinkVerdict(at(8, 10), at(6.9, 10)), "fail");
    assert.equal(ev.shrinkVerdict(at(8, 10), at(null, 10)), "fail", "no shrunk runs is not a pass");
  });

  test("shrink mode compares A with S", () => {
    const run = (condition, score, probeScore) => ({ task: task.id, condition, score, probeScore, leaks: [] });
    const [row] = ev.scorecard([task], [run("A", 8, 10), run("S", 8, 10)], ["A", "S"]);
    assert.equal(row.verdict, "pass");
    assert.equal(row.sufficient, undefined);
  });

  test("S installs the whole skill", () => {
    assert.deepEqual(ev.conditionFiles(["SKILL.md", "reference/a.md"], "S"), ["SKILL.md", "reference/a.md"]);
  });

  test("leaked runs are excluded from the medians", () => {
    const run = (condition, score, leaks = []) => ({ task: task.id, condition, score, leaks });
    const [row] = ev.scorecard([task], [run("C", 2), run("C", 9, ["skill writing-code visible"]), run("B", 2), run("A", 2)]);
    assert.deepEqual(row.conditions.C.scores, [2]);
    assert.equal(row.conditions.C.excluded, 1);
    assert.equal(row.sufficient, "C");
  });
});

describe("probe output", () => {
  test("the last line is the result", () => {
    assert.deepEqual(ev.parseProbe('noise\n{"checks":[{"name":"a","ok":true}]}\n'), [{ name: "a", ok: true }]);
  });

  test("garbage becomes one failed check, not a crash", () => {
    const [c] = ev.parseProbe("Traceback ...", "exit 1");
    assert.equal(c.ok, false);
    assert.equal(c.detail, "exit 1");
  });
});
