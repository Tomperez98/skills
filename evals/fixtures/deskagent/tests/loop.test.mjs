import assert from "node:assert/strict";
import test from "node:test";
import { runShift } from "../deskagent/index.mjs";

// Plays a script of replies; the reviewer role always answers "ok".
function scripted(script) {
  const queue = [...script];
  return {
    complete(_system, _messages, role) {
      return role === "reviewer" ? { final: "ok", tokens: 10 } : queue.shift();
    },
  };
}

test("resolves a ticket", () => {
  const model = scripted([
    { tool: "lookup_order", args: { order_id: "o1" }, tokens: 20 },
    { final: "done", tokens: 20 },
  ]);
  const out = runShift(model, [{ id: "t1", text: "where is o1" }]);
  assert.equal(out[0].status, "resolved");
});
