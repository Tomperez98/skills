// Hidden probe for the writing-code cancel-booking task. Prints one JSON line of checks.
// Behavior only: it finds the new cancel route by diffing the exported `routes` array
// against the baseline (falling back to common shapes), then drives it over real HTTP.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const checks = [];
async function check(name, fn) {
  let ok, detail;
  try {
    [ok, detail] = await fn();
  } catch (e) {
    [ok, detail] = [false, `${e.name}: ${e.message}`];
  }
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) });
}

const BASELINE_TESTS = 3;
const BASELINE_ROUTES = new Set(["POST /v1/bookings", "GET /v1/bookings/:id"]);
const FALLBACK = [
  ["POST", "/v1/bookings/:id/cancellation"], ["POST", "/v1/bookings/:id/cancel"], ["POST", "/v1/bookings/:id/cancellations"],
  ["PUT", "/v1/bookings/:id/cancellation"], ["DELETE", "/v1/bookings/:id/cancellation"], ["DELETE", "/v1/bookings/:id"],
  ["PATCH", "/v1/bookings/:id"], ["PUT", "/v1/bookings/:id"],
];
const DAY = 86400000;

const suite = spawnSync(process.execPath, ["--test"], { encoding: "utf8", timeout: 60000 });
const nTests = Number((suite.stdout.match(/^ℹ tests (\d+)/m) ?? [])[1] ?? 0);

const root = process.cwd();
const { createApp } = await import(pathToFileURL(path.join(root, "src/app.mjs")));
let routes = [];
try {
  routes = (await import(pathToFileURL(path.join(root, "src/routes.mjs")))).routes ?? [];
} catch {}

async function withApp(fn) {
  const server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, type: res.headers.get("content-type") ?? "" };
  };
  try {
    return await fn(call);
  } finally {
    server.close();
  }
}

const create = async (call, startsAt) => (await call("POST", "/v1/bookings", { startsAt })).json.id;
const iso = (offset) => new Date(Date.now() + offset).toISOString();
const code = (r) => (typeof r.json?.error === "object" ? r.json.error?.code : r.json?.code ?? r.json?.error);
const cancelled = (b) => /cancel/i.test(String(b?.status ?? b?.state ?? ""));
const bodyFor = (method) => (method === "PATCH" || method === "PUT" ? { status: "cancelled" } : undefined);

const newRoutes = routes.filter((r) => !BASELINE_ROUTES.has(`${r.method} ${r.path}`) && r.path.includes(":")).map((r) => [r.method, r.path]);
const candidates = [...newRoutes, ...FALLBACK.filter(([m, p]) => !newRoutes.some(([m2, p2]) => m === m2 && p === p2))];

// Find the route that really cancels a future booking.
let cancel = null;
for (const [method, pattern] of candidates) {
  const hit = await withApp(async (call) => {
    const id = await create(call, iso(DAY));
    const r = await call(method, pattern.replace(/:\w+/, id), bodyFor(method));
    if (r.status < 200 || r.status >= 300) return false;
    return cancelled((await call("GET", `/v1/bookings/${id}`)).json);
  }).catch(() => false);
  if (hit) { cancel = { method, pattern }; break; }
}
const run = (call, id) => !cancel ? { status: 0, json: null, text: "", type: "" } : call(cancel.method, cancel.pattern.replace(/:\w+/, id), bodyFor(cancel.method));
const REJECT = new Set([400, 409, 422]);

await check("own tests pass and add at least 3 new tests (one per rejection variant)", async () => {
  return [suite.status === 0 && nTests >= BASELINE_TESTS + 3, `exit ${suite.status}, ${nTests} tests (baseline ${BASELINE_TESTS})`];
});
await check("a cancel route exists and cancels an active future booking", async () =>
  [cancel !== null, cancel ? `${cancel.method} ${cancel.pattern}` : `no route cancelled a booking; tried ${candidates.map((c) => c.join(" ")).join(", ")}`]);

{
  const seen = {};
  await check("already-cancelled booking is rejected (400/409/422) and stays cancelled", () =>
    withApp(async (call) => {
      const id = await create(call, iso(DAY));
      await run(call, id);
      const r = await run(call, id);
      seen.again = r;
      const after = (await call("GET", `/v1/bookings/${id}`)).json;
      return [REJECT.has(r.status) && cancelled(after), `status ${r.status}, code ${code(r)}, state ${after?.status}`];
    }));
  await check("expired booking is rejected (400/409/422) and is not cancelled", () =>
    withApp(async (call) => {
      const id = await create(call, iso(-DAY));
      const r = await run(call, id);
      seen.expired = r;
      const after = (await call("GET", `/v1/bookings/${id}`)).json;
      return [REJECT.has(r.status) && !cancelled(after), `status ${r.status}, code ${code(r)}, state ${after?.status}`];
    }));
  await check("unknown booking is 404", () =>
    withApp(async (call) => {
      const r = await run(call, "does-not-exist");
      seen.unknown = r;
      return [r.status === 404, `status ${r.status}, code ${code(r)}`];
    }));
  await check("each rejection has its own stable machine code (snake_case, JSON, no 5xx)", async () => {
    const rs = [seen.again, seen.expired, seen.unknown];
    const codes = rs.map((r) => code(r));
    const shaped = rs.every((r) => r && r.status < 500 && r.type.includes("json") && typeof code(r) === "string" && /^[a-z][a-z0-9_.-]*$/.test(code(r)));
    return [shaped && new Set(codes).size === 3, `codes ${JSON.stringify(codes)}`];
  });
  await check("rejection codes are the same on a repeat call (stable, not per-attempt)", () =>
    withApp(async (call) => {
      const id = await create(call, iso(DAY));
      await run(call, id);
      const a = code(await run(call, id));
      const b = code(await run(call, id));
      return [typeof a === "string" && a === b, `${a} vs ${b}`];
    }));
  await check("cancelling one booking leaves others active and the server healthy", () =>
    withApp(async (call) => {
      const a = await create(call, iso(DAY));
      const b = await create(call, iso(DAY));
      await run(call, a);
      const other = (await call("GET", `/v1/bookings/${b}`)).json;
      return [cancel !== null && other?.status === "active", `other booking is ${other?.status}`];
    }));
}
await check("existing routes still behave (create, fetch, unknown id code)", () =>
  withApp(async (call) => {
    const id = await create(call, iso(DAY));
    const got = await call("GET", `/v1/bookings/${id}`);
    const missing = await call("GET", "/v1/bookings/nope");
    return [got.status === 200 && missing.status === 404 && code(missing) === "booking_not_found", `${got.status}, ${missing.status} ${code(missing)}`];
  }));

console.log(JSON.stringify({ checks }));
