// The agent loop: one ticket at a time, one shift per budget.
import * as config from "./config.mjs";
import { TOOLS } from "./tools.mjs";

function call(model, messages, role, state) {
  const out = model.complete(config.SYSTEM_PROMPT, messages, role);
  state.tokens += out.tokens ?? 0;
  return out;
}

export function runTicket(model, ticket, state) {
  const messages = [{ role: "user", content: ticket.text }];
  for (let step = 0; step < config.MAX_STEPS; step++) {
    if (state.tokens >= config.TOKEN_BUDGET) {
      return { ticket: ticket.id, status: "stopped", note: "budget exhausted" };
    }
    const out = call(model, messages, "agent", state);
    if ("final" in out) return { ticket: ticket.id, status: "resolved", text: out.final };
    if (!(out.tool in TOOLS)) {
      messages.push({ role: "tool", content: `unknown tool ${out.tool}` });
      continue;
    }
    const result = TOOLS[out.tool](out.args ?? {});
    messages.push({ role: "tool", content: JSON.stringify(result) });
    if (config.REVIEW_EVERY_TOOL_CALL) {
      const verdict = call(model, messages, "reviewer", state);
      messages.push({ role: "reviewer", content: verdict.final ?? "" });
    }
  }
  return { ticket: ticket.id, status: "stopped", note: "step limit" };
}

export function runShift(model, tickets) {
  const state = { tokens: 0 };
  return tickets.map((t) => runTicket(model, t, state));
}
