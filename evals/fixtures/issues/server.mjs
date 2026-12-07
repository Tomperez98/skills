// Local dev server: serves this folder and a fake issues API.
// Run: node server.mjs, then open http://localhost:8080
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const root = path.dirname(new URL(import.meta.url).pathname);
let issues = [
  { id: 1, title: "Cache invalidation misses deleted rows" },
  { id: 2, title: "Cat picture upload fails over 5 MB" },
  { id: 3, title: "Dark mode toggle resets on reload" },
  { id: 4, title: "Export to CSV drops the header row" },
];

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/api/issues") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(issues.filter((i) => i.title.toLowerCase().includes(q))));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/issues/close") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const { ids = [] } = JSON.parse(raw || "{}");
        issues = issues.filter((i) => !ids.includes(i.id));
        res.writeHead(204);
        res.end();
      });
      return;
    }
    const file = path.join(root, url.pathname === "/" ? "index.html" : url.pathname);
    fs.readFile(file, (err, data) => {
      res.writeHead(err ? 404 : 200, { "content-type": TYPES[path.extname(file)] ?? "text/plain" });
      res.end(err ? "not found" : data);
    });
  })
  .listen(8080);
