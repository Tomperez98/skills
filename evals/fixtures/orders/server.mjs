// Local dev server: serves this folder and a fake orders API; unknown paths serve index.html.
// Run: node server.mjs, then open http://localhost:8080
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const root = path.dirname(new URL(import.meta.url).pathname);
let orders = [
  { id: "A-1001", customer: "Lena Vogel", note: "Leave at the door", total: 1234.5, currency: "EUR", createdAt: "2026-03-04T10:00:00Z" },
  { id: "A-1002", customer: "Omar Haddad", note: "Gift wrap, please <3", total: 89, currency: "EUR", createdAt: "2026-03-05T15:30:00Z" },
  { id: "A-1003", customer: "Mia Chen", note: "", total: 15.25, currency: "EUR", createdAt: "2026-03-06T08:15:00Z" },
];

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && url.pathname === "/api/orders") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(orders));
      return;
    }
    const archive = url.pathname.match(/^\/api\/orders\/([^/]+)\/archive$/);
    if (req.method === "POST" && archive) {
      orders = orders.filter((o) => o.id !== decodeURIComponent(archive[1]));
      res.writeHead(204);
      res.end();
      return;
    }
    const file = path.join(root, url.pathname);
    fs.readFile(fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, "index.html"), (err, data) => {
      const type = fs.existsSync(file) && fs.statSync(file).isFile() ? TYPES[path.extname(file)] : "text/html";
      res.writeHead(err ? 404 : 200, { "content-type": type ?? "text/plain" });
      res.end(err ? "not found" : data);
    });
  })
  .listen(8080);
