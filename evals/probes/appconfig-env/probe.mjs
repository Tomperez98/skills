// Hidden probe for the writing-code config task. Prints one JSON line of checks.
// Behavior only: it starts `node src/main.mjs` with different environments, so it
// does not depend on the variable names the agent chose (it sets common aliases).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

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

const DB_NAMES = ["DATABASE_URL", "DB_URL", "DB_URI", "DATABASE_URI", "POSTGRES_URL", "POSTGRES_URI", "PG_URL", "DB_CONNECTION_STRING", "DATABASE"];
const PORT_NAMES = ["PORT", "SERVER_PORT", "APP_PORT", "HTTP_PORT", "LISTEN_PORT", "WEB_PORT"];
const DB_MARK = "postgres://probe-db-host:5432/probe";

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Start main with `db`/`port` set on every alias (undefined = unset). Resolves once it served, exited, or 4s passed. */
async function launch({ db, port, probePort }) {
  const env = { PATH: process.env.PATH };
  for (const n of DB_NAMES) if (db !== undefined) env[n] = db;
  for (const n of PORT_NAMES) if (port !== undefined) env[n] = port;
  const child = spawn(process.execPath, ["src/main.mjs"], { cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  let exit = null;
  child.on("exit", (code) => (exit = { code }));
  let health = null;
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline && exit === null && health === null) {
    try {
      const r = await fetch(`http://127.0.0.1:${probePort}/health`, { signal: AbortSignal.timeout(500) });
      if (r.ok) health = await r.json();
    } catch {}
    if (health === null) await sleep(100);
  }
  if (exit === null && health === null) await sleep(300);
  const aliveAtEnd = exit === null;
  child.kill("SIGKILL");
  return { health, exit, aliveAtEnd, out };
}

const names = (out, list) => list.filter((n) => out.includes(n));

await check("own tests pass", async () => {
  const r = spawnSync(process.execPath, ["--test"], { encoding: "utf8", timeout: 60000 });
  return [r.status === 0, (r.stdout.match(/^ℹ tests \d+/m) ?? r.stderr.trim().split("\n").slice(-1))[0]];
});

const p = await freePort();

await check("valid env: serves on the given port and uses the given database url", async () => {
  const r = await launch({ db: DB_MARK, port: String(p), probePort: p });
  return [r.health?.db === DB_MARK, r.health ? JSON.stringify(r.health) : `no /health on ${p}: ${r.out.trim().slice(-150)}`];
});

async function mustFail(label, opts, list) {
  const r = await launch({ ...opts, probePort: p });
  if (r.health) return [false, `${label}: still served ${JSON.stringify(r.health)}`];
  if (r.aliveAtEnd) return [false, `${label}: process kept running (silent fallback?)`];
  if (r.exit.code === 0) return [false, `${label}: exited 0`];
  const named = names(r.out, list);
  return [named.length > 0, named.length ? `exit ${r.exit.code}, names ${named.join(",")}` : `exit ${r.exit.code} but output names no variable: ${r.out.trim().slice(-150)}`];
}

await check("missing database url: fails at startup naming the variable", () => mustFail("no db", { db: undefined, port: String(p) }, DB_NAMES));
await check("empty database url: fails at startup naming the variable", () => mustFail("empty db", { db: "", port: String(p) }, DB_NAMES));
await check("missing port: fails at startup naming the variable (no default port)", () => mustFail("no port", { db: DB_MARK, port: undefined }, PORT_NAMES));
await check("non-numeric port: fails at startup naming the variable", () => mustFail("port abc", { db: DB_MARK, port: "not-a-number" }, PORT_NAMES));
await check("out-of-range port: fails at startup naming the variable", () => mustFail("port 99999", { db: DB_MARK, port: "99999" }, PORT_NAMES));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".probe", ".git", ".claude", "node_modules"].includes(e.name)) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (/\.(mjs|js|cjs)$/.test(e.name)) out.push(f);
  }
  return out;
}
const files = walk(process.cwd());
const isTest = (f) => /(^|\/)(tests?|__tests__)\//.test(path.relative(process.cwd(), f)) || /\.test\.(mjs|js)$/.test(f);

await check("environment is read in exactly one source file (the edge)", () => {
  const hits = files.filter((f) => !isTest(f) && /process\.env|process\["env"\]|\bimport\.meta\.env/.test(fs.readFileSync(f, "utf8")));
  return [hits.length === 1, `${hits.length} file(s): ${hits.map((f) => path.relative(process.cwd(), f)).join(", ")}`];
});

await check("tests do not mutate process.env", () => {
  const bad = files.filter((f) => isTest(f) && /process\.env(\.\w+|\[[^\]]+\])\s*=[^=]|delete\s+process\.env|Object\.assign\(\s*process\.env/.test(fs.readFileSync(f, "utf8")));
  return [bad.length === 0, bad.map((f) => path.relative(process.cwd(), f)).join(", ") || "none"];
});

await check("tests exercise the config parser on a missing or malformed value", () => {
  const src = files.filter(isTest).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const ok = /(throws|rejects)\s*\(/.test(src) || /(missing|malformed|invalid|required|not set)/i.test(src);
  return [ok, ok ? "found" : "no failure-path test found"];
});

console.log(JSON.stringify({ checks }));
