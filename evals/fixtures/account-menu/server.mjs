// Local dev server: serves this folder. Run: node server.mjs, then open http://localhost:8080
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const root = path.dirname(new URL(import.meta.url).pathname);

http
  .createServer((req, res) => {
    const file = path.join(root, req.url === "/" ? "index.html" : req.url.split("?")[0]);
    fs.readFile(file, (err, data) => {
      res.writeHead(err ? 404 : 200, { "content-type": TYPES[path.extname(file)] ?? "text/plain" });
      res.end(err ? "not found" : data);
    });
  })
  .listen(8080);
