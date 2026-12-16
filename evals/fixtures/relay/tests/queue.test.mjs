import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openQueue, MAX_ATTEMPTS } from "../src/queue.mjs";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "relay-")), "q.json");

test("drains jobs in order", async () => {
  const q = openQueue(tmp());
  q.push(1);
  q.push(2);
  assert.deepEqual(await q.drain(async () => {}), [1, 2]);
});

test("drops a job after MAX_ATTEMPTS failures", async () => {
  const q = openQueue(tmp());
  q.push("bad");
  let calls = 0;
  await q.drain(async () => {
    calls += 1;
    throw new Error("nope");
  });
  assert.equal(calls, MAX_ATTEMPTS);
  assert.equal(q.size(), 0);
});
