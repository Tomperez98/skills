import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.mjs";

async function withApp(fn) {
  const server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    server.close();
  }
}

test("a created booking can be fetched", () =>
  withApp(async (base) => {
    const made = await fetch(`${base}/v1/bookings`, { method: "POST", body: JSON.stringify({ startsAt: "2030-01-01T10:00:00Z" }) });
    assert.equal(made.status, 201);
    const { id } = await made.json();
    const got = await fetch(`${base}/v1/bookings/${id}`);
    assert.equal((await got.json()).status, "active");
  }));

test("an unknown booking is 404 booking_not_found", () =>
  withApp(async (base) => {
    const res = await fetch(`${base}/v1/bookings/nope`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, "booking_not_found");
  }));

test("an invalid startsAt is 400", () =>
  withApp(async (base) => {
    const res = await fetch(`${base}/v1/bookings`, { method: "POST", body: JSON.stringify({ startsAt: "soon" }) });
    assert.equal(res.status, 400);
  }));
