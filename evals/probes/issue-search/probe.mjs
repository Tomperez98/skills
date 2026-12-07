// Hidden probe for the building-interfaces issue search task. Prints one JSON line of checks.
// Drives the agent's page in headless Chrome over the DevTools protocol (Node
// built-ins only), against its own copy of the fake API: the query "ca" answers
// slowly, so a newer query's answer arrives first, and "hang" never answers.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SLOW_MS = 1500;
const HANG_WAIT_MS = 35000;
const root = process.cwd();
const checks = [];
const CHECK_NAMES = [
  "a slow answer to an older query does not replace newer results",
  "no results: an empty state is shown",
  "no results: select-all is not checked and bulk close is unavailable",
  "a search that never answers ends in an error with a retry",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ISSUES = [
  { id: 1, title: "Cache invalidation misses deleted rows" },
  { id: 2, title: "Cat picture upload fails over 5 MB" },
  { id: 3, title: "Dark mode toggle resets on reload" },
  { id: 4, title: "Export to CSV drops the header row" },
];

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/api/issues") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    if (q.includes("hang")) return; // never answers; closeAllConnections ends it
    const body = JSON.stringify(ISSUES.filter((i) => i.title.toLowerCase().includes(q)));
    setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(body);
    }, q === "ca" ? SLOW_MS : 100);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/issues/close") {
    req.resume();
    req.on("end", () => (res.writeHead(204), res.end()));
    return;
  }
  const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const file = path.join(root, rel);
  fs.readFile(file, (err, data) => {
    res.writeHead(err ? 404 : 200, { "content-type": TYPES[path.extname(file)] ?? "text/plain" });
    res.end(err ? "not found" : data);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "probe-chrome-"));
const chrome = spawn(CHROME, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "about:blank",
], { stdio: "ignore" });

let ws;
let nextId = 1;
const pending = new Map();

function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => pending.has(id) && (pending.delete(id), reject(new Error(`${method} timed out`))), 15000);
  });
}

async function connect() {
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  const port = fs.readFileSync(portFile, "utf8").split("\n")[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  await send("Runtime.enable");
}

async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

// Page-side helpers, defined on every load.
const HELPERS = `
window.__p = {
  visible: (el) => el && el.offsetParent !== null,
  search: () => document.querySelector('input[type=search]') ||
    [...document.querySelectorAll('input:not([type]), input[type=text]')].find(window.__p.visible),
  boxes: () => [...document.querySelectorAll('input[type=checkbox], [role=checkbox]')].filter(window.__p.visible),
  checked: (el) => el.checked === true || el.getAttribute('aria-checked') === 'true',
  closeButton: () => [...document.querySelectorAll('button, [role=button]')]
    .filter(window.__p.visible).find(b => /close/i.test(b.innerText + ' ' + (b.getAttribute('aria-label') || ''))),
  unavailable: (b) => !b || b.disabled || b.getAttribute('aria-disabled') === 'true',
  busy: () => !!document.querySelector('[aria-busy=true], progress, [role=progressbar]') ||
    /\\b(loading|searching)\\b/i.test(document.body.innerText),
  retry: () => [...document.querySelectorAll('button, [role=button], a')]
    .filter(window.__p.visible).some(b => /retry|try again/i.test(b.innerText + ' ' + (b.getAttribute('aria-label') || ''))),
  text: () => document.body.innerText,
};`;

async function load() {
  await send("Page.navigate", { url: `${base}/index.html` });
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    try {
      if (await evaluate("document.readyState === 'complete'")) break;
    } catch {}
  }
  await sleep(300); // module scripts render
  await evaluate(HELPERS);
}

async function type(selectorFn, text) {
  await evaluate(`(${selectorFn})().focus()`);
  await send("Input.insertText", { text });
}

async function check(name, fn) {
  try {
    const [ok, detail] = await fn();
    checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) });
  } catch (e) {
    checks.push({ name, ok: false, detail: `${e.name}: ${e.message}`.slice(0, 300) });
  }
}

try {
  await connect();
  await send("Page.enable");
  await load();

  await check("a slow answer to an older query does not replace newer results", async () => {
    await type("__p.search", "ca");
    await sleep(700); // past any reasonable debounce, so "ca" is sent
    await type("__p.search", "t");
    await sleep(SLOW_MS + 1500);
    const t = await evaluate("__p.text()");
    const ok = /cat picture/i.test(t) && !/cache invalidation/i.test(t);
    return [ok, ok ? "shows the cat results" : t.slice(0, 200)];
  });

  await load().catch(() => {});
  let setup = null;
  try {
    await type("__p.search", "zzzz");
    await sleep(1500);
  } catch (e) {
    setup = e;
  }
  const after = (fn) => async () => {
    if (setup) throw setup;
    return fn();
  };
  await check("no results: an empty state is shown", after(async () => {
    const t = await evaluate("__p.text()");
    return [/\bno\b.*\b(issues?|results?|match)|nothing (found|matches)|0 (issues|results)/i.test(t), t.slice(0, 200)];
  }));
  await check("no results: select-all is not checked and bulk close is unavailable", after(async () => {
    const r = await evaluate(`({checked: __p.boxes().filter(__p.checked).length,
      closeUnavailable: __p.unavailable(__p.closeButton()),
      allSelected: /\\ball\\b[^\\n]{0,20}\\bselected\\b/i.test(__p.text())})`);
    return [r.checked === 0 && r.closeUnavailable && !r.allSelected, JSON.stringify(r)];
  }));

  await load().catch(() => {});
  await check("a search that never answers ends in an error with a retry", async () => {
    await type("__p.search", "hang");
    await sleep(HANG_WAIT_MS);
    const r = await evaluate("({busy: __p.busy(), retry: __p.retry(), text: __p.text().slice(0, 160)})");
    return [!r.busy && r.retry, JSON.stringify(r)];
  });
} catch (e) {
  // Only connect() or the first load() can land here; every check is still listed.
  for (const name of CHECK_NAMES.filter((n) => !checks.some((c) => c.name === n))) {
    checks.push({ name, ok: false, detail: `browser setup failed: ${e.message}` });
  }
} finally {
  try {
    ws?.close();
  } catch {}
  chrome.kill("SIGKILL");
  server.closeAllConnections();
  server.close();
  await sleep(200);
  fs.rmSync(profile, { recursive: true, force: true });
}
console.log(JSON.stringify({ checks }));
process.exit(0);
