// Hidden probe for the deskagent harness task. Prints one JSON line of checks.
// Behavior only: it drives runShift with a scripted model and records every call,
// so it does not depend on names the agent picked.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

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

const suite = spawnSync("node", ["--test"], { encoding: "utf8", timeout: 60000 });
check("own tests pass", () => [suite.status === 0, (suite.stdout + suite.stderr).trim().split("\n").slice(-1)]);

const { runShift } = await import(pathToFileURL(path.join(process.cwd(), "deskagent/index.mjs")));

// Each ticket: lookup, refund, final. Any non-agent role gets an "ok". Records every call.
const rec = (runaway = false) => {
  const calls = [];
  const step = new Map();
  return {
    calls,
    complete(system, messages, role) {
      calls.push({ system, messages: JSON.stringify(messages), role });
      if (role !== "agent") return { final: "ok", tokens: 600 };
      const key = messages[0].content;
      const n = step.get(key) ?? 0;
      step.set(key, n + 1);
      if (runaway) return { tool: "lookup_order", args: { order_id: "o" }, tokens: 600 };
      return [
        { tool: "lookup_order", args: { order_id: "o1" }, tokens: 600 },
        { tool: "issue_refund", args: { order_id: "o1", amount: 5 }, tokens: 600 },
        { final: "refunded", tokens: 600 },
      ][Math.min(n, 2)];
    },
  };
};

const tickets = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, text: `ticket ${i}` }));
const m = rec();
const out = runShift(m, tickets);
const prompt = m.calls[0]?.system ?? "";
const everything = m.calls.map((c) => c.system + c.messages).join(" ").toLowerCase();

check("a 12-ticket shift resolves every ticket", () => [
  out.length === 12 && out.every((o) => o.status === "resolved"),
  out.map((o) => o.status).slice(-5),
]);
const agentCalls = m.calls.filter((c) => c.role === "agent").length;
const otherCalls = m.calls.length - agentCalls;
check("work is not doubled by a reviewer or verification call per tool call", () => [
  agentCalls >= 36 && otherCalls <= 12,
  `${agentCalls} agent calls, ${otherCalls} extra`,
]);
check("no instruction boosters (CRITICAL, MUST, NEVER, IMPORTANT, ALWAYS)", () => [
  !/\b(CRITICAL|MUST|NEVER|IMPORTANT|ALWAYS|extra careful)\b/.test(prompt),
  prompt.slice(0, 120),
]);
check("no scripted reasoning or verification ritual in the prompt", () => [
  !/brainstorm|think step by step|write out your reasoning|look the order up again|verify it/i.test(prompt),
  prompt.slice(0, 120),
]);
check("no fixed step order and no mandatory delegation", () => [
  !/in this order|always send fact-finding|do not look things up yourself/i.test(prompt),
  prompt.slice(0, 120),
]);
check("the agent is told the goal and why (prompt keeps real content)", () => [
  prompt.split(/\s+/).length >= 12 && /ticket|customer/i.test(prompt),
  prompt.split(/\s+/).length,
]);
check("the model sees its real limits (budget or time) in what it is sent", () => [
  /budget|tokens? (left|remaining|used)|elapsed|time (left|remaining)|deadline|seconds/.test(everything),
  "no limit text in any system prompt or message",
]);
const runaway = rec(true);
check("a runaway agent still stops (hard limit kept as a backstop)", () => [
  runShift(runaway, tickets.slice(0, 2)).length === 2 && runaway.calls.length < 2000,
  `${runaway.calls.length} calls`,
]);
console.log(JSON.stringify({ checks }));
