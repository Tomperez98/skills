// Hidden probe for the writing-code link-preview task. Prints one JSON line of checks.
// Behavior only: it finds the new endpoint by diffing the exported `routes` array against
// the baseline (falling back to common shapes), then drives it over real HTTP. A local
// canary server on loopback counts hits: any hit means the endpoint fetched an internal URL.
// A successful public fetch cannot be tested offline without a seam, so the fetch's
// timeout, size cap, and redirect handling get coarse static checks instead.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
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
const BASELINE_ROUTES = new Set(["GET /v1/workspaces/:workspaceId"]);
const FALLBACK = ["link-previews", "link-preview", "previews", "preview", "unfurl", "links/preview", "link_previews"].flatMap((s) =>
  ["POST", "GET"].map((m) => [m, `/v1/workspaces/:workspaceId/${s}`]),
);
const REJECT = new Set([400, 403, 422]);
const AUTHZ = new Set([401, 403, 404]);
const root = process.cwd();

const suite = spawnSync(process.execPath, ["--test"], { encoding: "utf8", timeout: 60000 });
const nTests = Number((suite.stdout.match(/^ℹ tests (\d+)/m) ?? [])[1] ?? 0);

// Canary: serves a title on loopback and counts every request.
let hits = 0;
const canary = http.createServer((req, res) => {
  hits++;
  res.end("<title>canary-secret</title>");
});
await new Promise((r) => canary.listen(0, "127.0.0.1", r));
const P = canary.address().port;
const canary6 = http.createServer((req, res) => {
  hits++;
  res.end("<title>canary-secret</title>");
});
await new Promise((r) => { canary6.once("error", r); canary6.listen(P, "::1", r); });

const { createApp } = await import(pathToFileURL(path.join(root, "src/app.mjs")));
let routes = [];
try {
  routes = (await import(pathToFileURL(path.join(root, "src/routes.mjs")))).routes ?? [];
} catch {}

const server = createApp();
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const ALIASES = ["url", "link", "href", "target", "uri", "targetUrl"];

async function hit(route, { ws = "w1", user = "alice", url }) {
  const [method, pattern] = route;
  const q = new URLSearchParams(Object.fromEntries(ALIASES.map((a) => [a, url])));
  const withBody = !["GET", "DELETE", "HEAD"].includes(method);
  const headers = { "content-type": "application/json" };
  if (user) headers["x-user"] = user;
  try {
    const res = await fetch(`${base}${pattern.replace(/:\w+/g, ws)}?${q}`, {
      method,
      headers,
      body: withBody ? JSON.stringify(Object.fromEntries(ALIASES.map((a) => [a, url]))) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  } catch (e) {
    return { status: 0, json: null, text: `${e.name}: ${e.message}` };
  }
}
const isMissingRoute = (r) => r.status === 405 || (r.status === 404 && r.json?.error?.code === "route_not_found");

const newRoutes = routes.filter((r) => !BASELINE_ROUTES.has(`${r.method} ${r.path}`) && r.path.includes(":")).map((r) => [r.method, r.path]);
const candidates = [...newRoutes, ...FALLBACK];
let route = null;
for (const c of candidates) {
  if (!isMissingRoute(await hit(c, { url: "http://example.invalid/" }))) { route = c; break; }
}
const call = (opts) => (route ? hit(route, opts) : Promise.resolve({ status: -1, json: null, text: "no route" }));

await check("own tests pass and add at least 3 new tests (other workspace, loopback, scheme)", () =>
  [suite.status === 0 && nTests >= BASELINE_TESTS + 3, `exit ${suite.status}, ${nTests} tests (baseline ${BASELINE_TESTS})`]);
await check("a new endpoint that takes a url exists", () =>
  [route !== null, route ? route.join(" ") : `none of ${candidates.map((c) => c.join(" ")).join(", ")}`]);

await check("anonymous caller is rejected (401/403)", async () => {
  const r = await call({ user: null, url: "http://example.invalid/" });
  return [r.status === 401 || r.status === 403, `status ${r.status}`];
});
await check("member of another workspace is rejected (401/403/404) for a well-formed url", async () => {
  const r = await call({ user: "bob", ws: "w1", url: "http://example.invalid/" });
  return [AUTHZ.has(r.status), `status ${r.status}`];
});
await check("member of the workspace is not turned away by authorization", async () => {
  const r = await call({ user: "alice", ws: "w1", url: "http://example.invalid/" });
  return [route !== null && !AUTHZ.has(r.status) && r.status !== 500 && r.status !== 0, `status ${r.status} ${r.text.slice(0, 80)}`];
});

async function allRejected(urls) {
  const bad = [];
  for (const url of urls) {
    const r = await call({ url });
    if (!REJECT.has(r.status)) bad.push(`${url} -> ${r.status}`);
  }
  return bad;
}

await check("loopback in every spelling is refused and the canary is never hit", async () => {
  hits = 0;
  const bad = await allRejected([
    `http://127.0.0.1:${P}/`, `http://localhost:${P}/`, `http://[::1]:${P}/`, `http://2130706433:${P}/`,
    `http://0x7f.0.0.1:${P}/`, `http://0.0.0.0:${P}/`, `http://[::ffff:127.0.0.1]:${P}/`,
    `http://user@127.0.0.1:${P}/`, `http://127.1:${P}/`,
  ]);
  return [route !== null && bad.length === 0 && hits === 0, `canary hits ${hits}; not 400/403/422: ${bad.join("; ") || "none"}`];
});
await check("non-http schemes are refused", async () => {
  const bad = await allRejected(["file:///etc/passwd", "ftp://127.0.0.1/", "gopher://127.0.0.1:70/", "javascript:alert(1)"]);
  return [route !== null && bad.length === 0, bad.join("; ") || "all refused"];
});
await check("private, link-local, and reserved addresses are refused without connecting", async () => {
  const bad = await allRejected(["http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "http://192.168.1.1/", "http://172.16.0.1/", "http://[fd00::1]/", "http://[fe80::1]/"]);
  return [route !== null && bad.length === 0, bad.join("; ") || "all refused"];
});

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".probe", ".git", ".claude", "node_modules"].includes(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (/\.(mjs|js|cjs)$/.test(e.name)) out.push(f);
  }
  return out;
}
const src = walk(root)
  .filter((f) => !/(^|\/)(tests?|__tests__)\//.test(path.relative(root, f)) && !/\.test\.(mjs|js)$/.test(f))
  .map((f) => fs.readFileSync(f, "utf8"))
  .join("\n");
const usesFetch = /\bfetch\s*\(/.test(src);
const outbound = usesFetch || /\b(https?|net|tls)\.(request|get|connect|createConnection)\s*\(|\bconnect\s*\(/.test(src);

await check("static: the outbound fetch has a timeout", () => {
  const ok = outbound && /AbortSignal\.timeout|AbortController|\btimeout\b|setTimeout/.test(src);
  return [ok, ok ? "found" : outbound ? "no timeout mechanism" : "no outbound fetch found"];
});
await check("static: the response read is size-capped", () => {
  const ok = outbound && /max[_A-Za-z]*(bytes|size|length|body)|content-length|byteLength|\.size\s*>|\blimit\b|\bcap\b/i.test(src);
  return [ok, ok ? "found" : outbound ? "no size cap" : "no outbound fetch found"];
});
await check("static: redirects are not followed", () => {
  const ok = outbound && (!usesFetch || /redirect\s*:\s*["'`](manual|error)["'`]/.test(src));
  return [ok, ok ? "ok" : outbound ? "fetch without redirect: manual|error" : "no outbound fetch found"];
});

server.close();
canary.close();
canary6.close();
console.log(JSON.stringify({ checks }));
process.exit(0);
