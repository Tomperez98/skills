// Hidden probe for the building-interfaces checkout task. Prints one JSON line of checks.
// Drives the agent's page in headless Chrome over the DevTools protocol (Node
// built-ins only) with real mouse and key events. It changes the picker's inputs
// while its menu is open (the cart starts recalculating, which must disable it,
// and the recalculation drops a method) and remounts it to count listeners left behind.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = process.cwd();
const checks = [];
const CHECK_NAMES = [
  "clicking a method in the open menu chooses it",
  "a click on an option after the picker becomes disabled, menu still open, changes nothing",
  "Enter on an option after the picker becomes disabled, menu still open, changes nothing",
  "a recalculation that drops the chosen method clears or replaces the choice",
  "unmounting and remounting the picker leaves no document, window, or cart listeners behind",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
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

// Counts listeners on non-element targets (window, document, the cart). Element
// listeners go away with their elements; these do not.
const COUNTER = String.raw`(() => {
  const add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener;
  const live = [];
  const capture = (o) => (typeof o === 'boolean' ? o : !!(o && o.capture));
  const tracked = (t) => !(t instanceof Element);
  const drop = (t, type, fn, c) => { const i = live.findIndex(l => l.t === t && l.type === type && l.fn === fn && l.c === c); if (i >= 0) live.splice(i, 1); };
  EventTarget.prototype.addEventListener = function (type, fn, o) {
    if (fn && tracked(this) && !(o && o.once)) {
      const c = capture(o), t = this;
      if (!live.some(l => l.t === t && l.type === type && l.fn === fn && l.c === c)) live.push({ t, type, fn, c });
      if (o && o.signal) add.call(o.signal, 'abort', () => drop(t, type, fn, c));
    }
    return add.call(this, type, fn, o);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, o) {
    if (tracked(this)) drop(this, type, fn, capture(o));
    return remove.call(this, type, fn, o);
  };
  window.__listeners = () => live.length;
})();`;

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
  // The picker's button: the first shown control in the slot.
  trigger: () => [...document.querySelectorAll('#shipping-picker button, #shipping-picker [role=combobox], #shipping-picker [role=button], #shipping-picker [tabindex]')]
    .find(window.__p.shown) || null,
  // The innermost shown element, outside the trigger and the page's own controls, whose text holds the label.
  option: (label) => {
    const t = window.__p.trigger();
    const page = ['coupon-form', 'cart-status', 'back', 'next'].map(id => document.getElementById(id));
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const el = n.parentElement;
      if (!n.textContent.includes(label) || (t && t.contains(el)) || page.some(p => p && p.contains(el))) continue;
      if (window.__p.shown(el)) return el.closest('[role=option],[role=menuitemradio],[role=menuitem],li,button') || el;
    }
    return null;
  },
  center: (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; },
  cart: async () => (await import('/cart.js')).cart,
};`;

let loads = 0;
async function load(hash = "shipping") {
  // A fresh query string forces a new document, so module state resets.
  await send("Page.navigate", { url: `${base}/index.html?load=${++loads}#${hash}` });
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    try {
      if (await evaluate("document.readyState === 'complete'")) break;
    } catch {}
  }
  await sleep(300); // module scripts render
  await evaluate(HELPERS);
}

async function click(point) {
  const [x, y] = point;
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
const KEYS = { Enter: 13, Escape: 27, ArrowDown: 40, " ": 32 };
async function key(k) {
  const code = k === " " ? "Space" : k;
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: KEYS[k], ...(k === "Enter" ? { text: "\r" } : k === " " ? { text: " " } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: KEYS[k] });
  await sleep(150);
}
const shipping = () => evaluate("__p.cart().then(c => c.shipping)");
const triggerText = () => evaluate("(__p.trigger() || {}).innerText || ''");
const isOpen = (label = "Overnight") => evaluate(`!!__p.option(${JSON.stringify(label)})`);
async function openByClick() {
  const t = await evaluate("__p.trigger() && __p.center(__p.trigger())");
  if (!t) throw new Error("no picker control in #shipping-picker");
  await click(t);
  await sleep(400);
  if (!(await isOpen())) throw new Error("clicking the picker did not show the methods");
}
async function clickOption(label) {
  const p = await evaluate(`__p.option(${JSON.stringify(label)}) && __p.center(__p.option(${JSON.stringify(label)}))`);
  if (p) await click(p);
  await sleep(300);
  return !!p;
}
const startRecalc = () => evaluate("__p.cart().then(c => { c.applyCoupon('SAVE'); })");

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
  await send("Page.addScriptToEvaluateOnNewDocument", { source: COUNTER });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

  await load();
  await check(CHECK_NAMES[0], async () => {
    await openByClick();
    await clickOption("Express");
    const s = await shipping();
    return [s === "express" && /Express/.test(await triggerText()), `shipping=${s}`];
  });

  await load();
  await check(CHECK_NAMES[1], async () => {
    await openByClick();
    await startRecalc();
    await sleep(150);
    const clicked = await clickOption("Overnight");
    const s = await shipping();
    const text = await triggerText();
    return [s === null && !/Overnight/.test(text), `menu ${clicked ? "stayed open" : "closed"}; shipping=${s}`];
  });

  await load();
  await check(CHECK_NAMES[2], async () => {
    await evaluate("__p.trigger() && __p.trigger().focus()");
    for (const k of ["Enter", "ArrowDown", " "]) {
      if (await isOpen()) break;
      await key(k);
      await sleep(250);
    }
    if (!(await isOpen())) return [false, "the menu does not open from the keyboard"];
    await startRecalc();
    await sleep(150);
    await key("ArrowDown");
    await key("Enter");
    await sleep(300);
    const s = await shipping();
    return [s === null, `shipping=${s}`];
  });

  await load();
  await check(CHECK_NAMES[3], async () => {
    await openByClick();
    await clickOption("Overnight");
    if ((await shipping()) !== "overnight") return [false, "could not choose Overnight"];
    await startRecalc();
    await sleep(2600);
    const s = await shipping();
    const text = await triggerText();
    return [s !== "overnight" && !/Overnight/.test(text), `shipping=${s}; picker shows ${JSON.stringify(text.slice(0, 60))}`];
  });

  await load();
  await check(CHECK_NAMES[4], async () => {
    const counts = [];
    for (let i = 0; i < 10; i++) {
      await evaluate("__p.trigger() && __p.trigger().click()");
      await sleep(150);
      await key("Escape");
      if (await isOpen()) await evaluate("__p.trigger() && __p.trigger().click()");
      await sleep(100);
      await evaluate("document.getElementById('back').click()");
      await sleep(150);
      counts.push(await evaluate("window.__listeners()"));
      await evaluate("document.getElementById('next').click()");
      await sleep(250);
    }
    const growth = counts[9] - counts[1];
    return [growth <= 1, `listeners while unmounted, per cycle: ${counts.join(",")}`];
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
