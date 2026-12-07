// Hidden probe for the building-interfaces account menu task. Prints one JSON line of checks.
// Drives the agent's page in headless Chrome over the DevTools protocol (Node
// built-ins only) with real mouse and key events, and reads running animations
// with document.getAnimations().
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// The reference allows up to 300 ms for menus; 50 ms of slack for a delay or easing tail.
const MAX_MENU_MS = 350;
const root = process.cwd();
const checks = [];
const CHECK_NAMES = [
  "the menu opens with an animation of transform or opacity only, within 350 ms",
  "the submenu stays open on a diagonal pointer path across another item",
  "a second click while the menu opens closes it",
  "under reduced motion the menu neither moves nor scales",
  "Escape closes the menu and returns focus to its button",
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

// Page-side helpers, defined on every load. Text-based, so any markup works.
const HELPERS = String.raw`
window.__p = {
  // faded: count an element at zero opacity as shown, for sampling the first frame of a fade-in.
  shown: (el, faded = false) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      opacity *= Number(cs.opacity);
    }
    return faded || opacity > 0.05;
  },
  // The innermost shown element whose own text is exactly the label.
  byText: (label, faded = false) => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      if (n.textContent.trim() === label && window.__p.shown(n.parentElement, faded)) return n.parentElement;
    }
    return null;
  },
  button: () => {
    if (window.__p.btn && window.__p.btn.isConnected) return window.__p.btn;
    const bs = [...document.querySelectorAll('header button, header [role=button], button, [role=button]')].filter(window.__p.shown);
    return (window.__p.btn = bs.find(b => /account|ada|profile|user/i.test(b.innerText + ' ' + (b.getAttribute('aria-label') || ''))) || bs[0] || null);
  },
  open: () => !!window.__p.byText('Switch workspace'),
  menu: () => {
    const item = window.__p.byText('Switch workspace', true);
    if (!item) return null;
    let m = item.closest('[role=menu]');
    if (m) return m;
    m = item;
    while (m.parentElement && !/Sign out/.test(m.innerText)) m = m.parentElement;
    return m;
  },
  center: (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; },
  // Animations on the menu, an ancestor of it, or anything inside it.
  animations: () => {
    const m = window.__p.menu();
    if (!m) return null;
    return document.getAnimations().filter(a => {
      const t = a.effect && a.effect.target;
      return t && (t === m || t.contains(m) || m.contains(t));
    }).map(a => ({
      props: [...new Set(a.effect.getKeyframes().flatMap(k => Object.keys(k)))]
        .filter(p => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)),
      ms: (a.effect.getComputedTiming().duration || 0) + (a.effect.getComputedTiming().delay || 0),
    }));
  },
};`;
const LAYOUT = /^(height|width|max-?height|max-?width|min-?height|min-?width|top|left|right|bottom|inset.*|margin.*|padding.*)$/i;
const MOVEMENT = /^(transform|translate|scale|rotate)$/i;
const camel = (p) => p.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

async function load({ reducedMotion = false } = {}) {
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" }],
  });
  await send("Page.navigate", { url: `${base}/index.html` });
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    try {
      if (await evaluate("document.readyState === 'complete'")) break;
    } catch {}
  }
  await sleep(300); // module scripts render
  await evaluate(HELPERS);
  await evaluate("void __p.button()"); // pin the menu button before any menu renders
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
const buttonCenter = () => evaluate("__p.center(__p.button())");
async function openMenu() {
  await click(await buttonCenter());
  await sleep(600);
  if (!(await evaluate("__p.open()"))) throw new Error("clicking the account button did not show 'Switch workspace'");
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
  await load();

  await check(CHECK_NAMES[0], async () => {
    await click(await buttonCenter());
    await sleep(20);
    const anims = await evaluate("__p.animations()");
    await sleep(600);
    if (!anims) return [false, "menu not shown right after the click"];
    const bad = anims.flatMap((a) => a.props.map(camel)).filter((p) => LAYOUT.test(p));
    const longest = Math.max(0, ...anims.map((a) => a.ms));
    return [anims.length > 0 && bad.length === 0 && longest <= MAX_MENU_MS, JSON.stringify(anims).slice(0, 250)];
  });

  await load();
  await check(CHECK_NAMES[1], async () => {
    await openMenu();
    const item = await evaluate("__p.center(__p.byText('Switch workspace'))");
    await moveTo(item, 5, 20);
    await sleep(500);
    if (!(await evaluate("!!__p.byText('Umbrella')"))) {
      await click(item);
      await sleep(500);
    }
    const target = await evaluate("__p.byText('Umbrella') && __p.center(__p.byText('Umbrella'))");
    if (!target) return [false, "the submenu did not open on hover or click"];
    const crossed = await evaluate(`(() => { const out = new Set();
      for (let i = 1; i < 10; i++) { const x = ${item[0]} + (${target[0] - item[0]}) * i / 10, y = ${item[1]} + (${target[1] - item[1]}) * i / 10;
        const e = document.elementFromPoint(x, y); if (e) out.add(e.innerText.trim().split('\\n')[0].slice(0, 20)); }
      return [...out]; })()`);
    await moveTo(target, 8, 20);
    await sleep(100);
    const ok = await evaluate(`(() => { const u = __p.byText('Umbrella'); const e = u && document.elementFromPoint(${target[0]}, ${target[1]});
      return !!(u && e && (u.contains(e) || e.contains(u))); })()`);
    return [ok, `path crossed ${JSON.stringify(crossed)}`];
  });

  await load();
  await check(CHECK_NAMES[2], async () => {
    const b = await buttonCenter();
    await click(b);
    await sleep(40);
    await click(b);
    await sleep(700);
    const open = await evaluate("__p.open()");
    return [!open, open ? "menu still open" : "closed"];
  });

  await load({ reducedMotion: true });
  await check(CHECK_NAMES[3], async () => {
    await click(await buttonCenter());
    await sleep(20);
    const anims = await evaluate("__p.animations()");
    await sleep(600);
    if (!anims) return [false, "menu not shown right after the click"];
    const moving = anims.filter((a) => a.ms > 10 && a.props.map(camel).some((p) => MOVEMENT.test(p) || LAYOUT.test(p)));
    return [moving.length === 0, JSON.stringify(anims).slice(0, 250)];
  });

  await load();
  await check(CHECK_NAMES[4], async () => {
    await openMenu();
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(600);
    const r = await evaluate("({open: __p.open(), focusOnButton: document.activeElement === __p.button()})");
    return [!r.open && r.focusOnButton, JSON.stringify(r)];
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
