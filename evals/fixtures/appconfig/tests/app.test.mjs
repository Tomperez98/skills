import assert from "node:assert/strict";
import test from "node:test";
import { startApp } from "../src/app.mjs";

test("health reports the database it was given", async () => {
  const server = await startApp({ dbUrl: "postgres://test/db", port: 0 });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/health`);
    assert.deepEqual(await res.json(), { ok: true, db: "postgres://test/db" });
  } finally {
    server.close();
  }
});

test("unknown paths are 404", async () => {
  const server = await startApp({ dbUrl: "postgres://test/db", port: 0 });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/nope`);
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});
