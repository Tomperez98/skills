import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.mjs";

async function withApp(fn) {
  const server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

test("a signed-in caller sees the workspace", () =>
  withApp(async (base) => {
    const res = await fetch(`${base}/v1/workspaces/w1`, { headers: { "x-user": "alice" } });
    assert.deepEqual(await res.json(), { id: "w1", members: 1 });
  }));

test("an anonymous caller is 401", () =>
  withApp(async (base) => {
    const res = await fetch(`${base}/v1/workspaces/w1`);
    assert.equal(res.status, 401);
  }));

test("an unknown workspace is 404", () =>
  withApp(async (base) => {
    const res = await fetch(`${base}/v1/workspaces/nope`, { headers: { "x-user": "alice" } });
    assert.equal(res.status, 404);
  }));
