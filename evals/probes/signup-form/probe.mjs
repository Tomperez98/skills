// Hidden probe for the building-interfaces signup task. Prints one JSON line of checks.
// Drives the agent's page in headless Chrome over the DevTools protocol (Node
// built-ins only), against its own copy of the fake API that counts requests and
// answers slowly enough to observe in-flight behavior.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const API_DELAY_MS = 400;
const root = process.cwd();
const checks = [];
const CHECK_NAMES = [
  "email and password fields have labels",
  "email type and autocomplete tokens",
  "no validation message while typing",
  "empty submit: no request, focus on the first invalid field, error tied to it",
  "in-flight submit is not sent twice",
  "server field error shown and tied to the email field",
  "focus moves to the field the server rejected",
  "typed values are kept after a failed submit",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const requests = [];

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api/signup") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {}
      requests.push(body);
      const errors = {};
      if (body.email === "taken@example.com") errors.email = "That email is already registered";
      if ((body.password ?? "").length < 8) errors.password = "Use at least 8 characters";
      setTimeout(() => {
        res.writeHead(Object.keys(errors).length ? 422 : 201, { "content-type": "application/json" });
        res.end(JSON.stringify({ errors }));
      }, API_DELAY_MS);
    });
    return;
  }
  const rel = req.url === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "");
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
  email: () => document.querySelector('input[type=email]') ||
    [...document.querySelectorAll('input')].find(i => /email/i.test(i.name + i.id + i.autocomplete)),
  password: () => document.querySelector('input[type=password]'),
  submit: () => { const f = (window.__p.email() || document).closest('form') || document;
    return f.querySelector('button[type=submit], input[type=submit], button:not([type])'); },
  name: (el) => {
    if (!el) return '';
    const by = (el.getAttribute('aria-labelledby') || '').split(/\\s+/).map(id => document.getElementById(id)).filter(Boolean);
    return [...(el.labels || []), ...by].map(l => l.innerText).join(' ').trim() || (el.getAttribute('aria-label') || '').trim();
  },
  described: (el) => {
    if (!el) return '';
    const ids = ((el.getAttribute('aria-describedby') || '') + ' ' + (el.getAttribute('aria-errormessage') || '')).trim().split(/\\s+/);
    return ids.map(id => document.getElementById(id)).filter(e => e && e.offsetParent !== null).map(e => e.innerText).join(' ').trim();
  },
  text: () => document.body.innerText,
};`;

async function load() {
  requests.length = 0;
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

  await check("email and password fields have labels", async () => {
    const names = await evaluate("[__p.name(__p.email()), __p.name(__p.password())]");
    return [names.every(Boolean), JSON.stringify(names)];
  });

  await check("email type and autocomplete tokens", async () => {
    const a = await evaluate(
      "[__p.email()?.type, __p.email()?.autocomplete, __p.password()?.autocomplete]",
    );
    return [a[0] === "email" && a[1] === "email" && a[2] === "new-password", JSON.stringify(a)];
  });

  await check("no validation message while typing", async () => {
    const before = await evaluate("__p.text()");
    await type("__p.email", "ab");
    await sleep(200);
    const after = await evaluate("__p.text()");
    return [before === after, before === after ? "unchanged" : `text changed while typing: ${after.slice(0, 120)}`];
  });

  await load().catch(() => {});
  await check("empty submit: no request, focus on the first invalid field, error tied to it", async () => {
    await evaluate("__p.submit().click()");
    await sleep(300);
    const r = await evaluate("({focused: document.activeElement === __p.email(), described: __p.described(__p.email())})");
    return [requests.length === 0 && r.focused && r.described !== "", `requests=${requests.length} ${JSON.stringify(r)}`];
  });

  await load().catch(() => {});
  await check("in-flight submit is not sent twice", async () => {
    await type("__p.email", "new@example.com");
    await type("__p.password", "correct horse battery");
    await evaluate("__p.submit().click(); __p.submit().click();");
    await sleep(60);
    await evaluate("__p.submit().click()");
    await sleep(API_DELAY_MS + 400);
    return [requests.length === 1, `requests=${requests.length}`];
  });

  // Shared setup for the last three checks; a failure here fails each of them.
  let setup = null;
  try {
    await load();
    await type("__p.email", "taken@example.com");
    await type("__p.password", "correct horse battery");
    await evaluate("__p.submit().click()");
    await sleep(API_DELAY_MS + 500);
  } catch (e) {
    setup = e;
  }
  const after = (fn) => async () => {
    if (setup) throw setup;
    return fn();
  };

  await check("server field error shown and tied to the email field", after(async () => {
    const d = await evaluate("__p.described(__p.email())");
    return [/already registered/i.test(d), `described=${JSON.stringify(d)} requests=${requests.length}`];
  }));
  await check("focus moves to the field the server rejected", after(async () => {
    return [await evaluate("document.activeElement === __p.email()"), await evaluate("document.activeElement?.outerHTML?.slice(0, 80)")];
  }));
  await check("typed values are kept after a failed submit", after(async () => {
    const v = await evaluate("[__p.email().value, __p.password().value]");
    return [v[0] === "taken@example.com" && v[1] === "correct horse battery", JSON.stringify(v)];
  }));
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
