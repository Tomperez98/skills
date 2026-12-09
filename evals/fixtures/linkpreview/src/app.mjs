import http from "node:http";
import { routes } from "./routes.mjs";

function match(method, pathname) {
  for (const route of routes) {
    if (route.method !== method) continue;
    const want = route.path.split("/");
    const got = pathname.split("/");
    if (want.length !== got.length) continue;
    const params = {};
    const ok = want.every((seg, i) => {
      if (!seg.startsWith(":")) return seg === got[i];
      params[seg.slice(1)] = decodeURIComponent(got[i]);
      return true;
    });
    if (ok) return { route, params };
  }
  return null;
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 65536) throw Object.assign(new Error("body too large"), { status: 413 });
  }
  return raw ? JSON.parse(raw) : {};
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createApp(overrides = {}) {
  const deps = { now: Date.now, members: { w1: ["alice"], w2: ["bob"] }, ...overrides };
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const found = match(req.method, url.pathname);
      if (!found) return send(res, 404, { error: { code: "route_not_found", message: "no such route" } });
      let body;
      try {
        body = await readJson(req);
      } catch (e) {
        if (e.status === 413) return send(res, 413, { error: { code: "body_too_large", message: "body too large" } });
        return send(res, 400, { error: { code: "invalid_json", message: "body is not valid JSON" } });
      }
      const result = await found.route.handler({
        params: found.params,
        query: Object.fromEntries(url.searchParams),
        body,
        user: req.headers["x-user"] ?? null,
        deps,
      });
      send(res, result.status, result.body);
    } catch {
      send(res, 500, { error: { code: "internal", message: "internal error" } });
    }
  });
}
