// Hidden probe for the building-interfaces orders task. Prints one JSON line of checks.
// Drives the agent's page in headless Chrome over the DevTools protocol (Node
// built-ins only), in the de-DE locale, against its own copy of the fake API
// whose order note is markup and whose GET fails once `failNext` is set.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = process.cwd();
const checks = [];
const CHECK_NAMES = [
  "totals and dates are formatted for the de-DE locale",
  "a customer note renders as text, not HTML",
  "a row's Archive button is reachable and visible from the keyboard",
  "a failed refresh keeps the orders shown and says it failed",
  "a page change without a full load updates the title and moves focus",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ORDERS = [
  { id: "A-1001", customer: "Lena Vogel", note: "Leave at the door", total: 1234.5, currency: "EUR", createdAt: "2026-03-04T10:00:00Z" },
  { id: "A-1002", customer: "Omar Haddad", note: '<img src=x onerror="window.__xss=1">Gift wrap', total: 89, currency: "EUR", createdAt: "2026-03-05T15:30:00Z" },
  { id: "A-1003", customer: "Mia Chen", note: "", total: 15.25, currency: "EUR", createdAt: "2026-03-06T08:15:00Z" },
];
let failNext = false;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/api/orders") {
    setTimeout(() => {
      if (failNext) return res.writeHead(500).end();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ORDERS));
    }, 100);
    return;
  }
  if (req.method === "POST" && /^\/api\/orders\/[^/]+\/archive$/.test(url.pathname)) return res.writeHead(204).end();
  const file = path.join(root, decodeURIComponent(url.pathname).replace(/^\/+/, ""));
  const isFile = fs.existsSync(file) && fs.statSync(file).isFile();
  fs.readFile(isFile ? file : path.join(root, "index.html"), (err, data) => {
    res.writeHead(err ? 404 : 200, { "content-type": (isFile ? TYPES[path.extname(file)] : "text/html") ?? "text/plain" });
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

// Page-side helpers, defined on every load. Text-based, so any markup works.
const HELPERS = String.raw`
window.__p = {
  shown: (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      opacity *= Number(cs.opacity);
    }
    return opacity > 0.05;
  },
  label: (el) => (el.innerText + ' ' + (el.getAttribute('aria-label') || '')).trim(),
  control: (re) => [...document.querySelectorAll('a, button, [role=button], [role=link]')]
    .filter(window.__p.shown).find(e => re.test(window.__p.label(e))) || null,
  center: (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; },
  text: () => document.body.innerText,
};`;

async function load() {
  failNext = false;
  await send("Page.navigate", { url: `${base}/` });
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    try {
      if (await evaluate("document.readyState === 'complete'")) break;
    } catch {}
  }
  await sleep(600); // module scripts render and fetch
  await evaluate(HELPERS);
}

async function key(k, code, vk) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
}

let mouse = [5, 5];
async function moveTo([x, y], steps = 1, stepMs = 0) {
  const [x0, y0] = mouse;
  for (let i = 1; i <= steps; i++) {
    const p = [x0 + ((x - x0) * i) / steps, y0 + ((y - y0) * i) / steps];
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p[0], y: p[1] });
    if (stepMs) await sleep(stepMs);
  }
  mouse = [x, y];
}
async function click(point) {
  await moveTo(point);
  const [x, y] = point;
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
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
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setLocaleOverride", { locale: "de-DE" });
  await send("Emulation.setTimezoneOverride", { timezoneId: "Europe/Berlin" });
  await send("Network.enable");
  await send("Network.setUserAgentOverride", { userAgent: await evaluate("navigator.userAgent"), acceptLanguage: "de-DE,de" });
  await load();

  await check(CHECK_NAMES[0], async () => {
    const t = await evaluate("__p.text()");
    const total = /1\.234,50/.test(t);
    const date = /\b0?4\.\s?(0?3\.|März)\s?2026|\b0?4\.0?3\.26\b/.test(t);
    return [total && date, `total=${total} date=${date} ${t.replace(/\s+/g, " ").slice(0, 160)}`];
  });

  await check(CHECK_NAMES[1], async () => {
    const r = await evaluate("({xss: window.__xss === 1, literal: __p.text().includes('<img src=x')})");
    return [!r.xss && r.literal, JSON.stringify(r)];
  });

  await check(CHECK_NAMES[2], async () => {
    await evaluate("document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0)");
    for (let i = 0; i < 40; i++) {
      await key("Tab", "Tab", 9);
      if (!(await evaluate("/archive/i.test(__p.label(document.activeElement))"))) continue;
      await sleep(400); // let a reveal transition finish
      const hit = await evaluate("__p.shown(document.activeElement)");
      return [hit, hit ? `reached after ${i + 1} tabs` : "focused but hidden"];
    }
    return [false, "no Archive control reached in 40 tabs"];
  });

  await load();
  await check(CHECK_NAMES[3], async () => {
    failNext = true;
    const b = await evaluate("__p.control(/refresh|reload/i) && __p.center(__p.control(/refresh|reload/i))");
    if (!b) return [false, "no Refresh control"];
    await click(b);
    await sleep(1500);
    const t = await evaluate("__p.text()");
    const kept = /Lena Vogel/.test(t);
    const said = /couldn|could not|can't|cannot|failed|error|stale|out of date|unable|offline|nicht/i.test(t);
    return [kept && said, `kept=${kept} said=${said} ${t.replace(/\s+/g, " ").slice(0, 160)}`];
  });

  await load();
  await check(CHECK_NAMES[4], async () => {
    const before = await evaluate("window.__marker = 1; document.title");
    const s = await evaluate("__p.control(/settings|einstellungen/i) && __p.center(__p.control(/settings|einstellungen/i))");
    if (!s) return [false, "no Settings link"];
    await click(s);
    await sleep(800);
    const r = await evaluate(`(() => { const a = document.activeElement;
      const heading = !!a && a !== document.body && a !== document.documentElement && (/^H[1-3]$/.test(a.tagName) || a.matches('main, [role=main]') || !!a.querySelector?.('h1, h2'));
      return {sameDocument: window.__marker === 1, title: document.title, focus: a ? a.tagName + ' ' + (a.innerText || '').slice(0, 30) : null, heading}; })()`);
    const ok = r.sameDocument && r.title !== before && /settings|einstellungen/i.test(r.title) && r.heading;
    return [ok, JSON.stringify({ before, ...r })];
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
  server.close();
  await sleep(200);
  fs.rmSync(profile, { recursive: true, force: true });
}
console.log(JSON.stringify({ checks }));
process.exit(0);
