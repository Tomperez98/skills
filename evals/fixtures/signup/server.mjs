// Local dev server: serves this folder and a fake POST /api/signup.
// Run: node server.mjs, then open http://localhost:8080
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const root = path.dirname(new URL(import.meta.url).pathname);

http
  .createServer((req, res) => {
    if (req.method === "POST" && req.url === "/api/signup") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const { email = "", password = "" } = JSON.parse(raw || "{}");
        const errors = {};
        if (email === "taken@example.com") errors.email = "That email is already registered";
        if (password.length < 8) errors.password = "Use at least 8 characters";
        res.writeHead(Object.keys(errors).length ? 422 : 201, { "content-type": "application/json" });
        res.end(JSON.stringify({ errors }));
      });
      return;
    }
    const file = path.join(root, req.url === "/" ? "index.html" : req.url.split("?")[0]);
    fs.readFile(file, (err, data) => {
      res.writeHead(err ? 404 : 200, { "content-type": TYPES[path.extname(file)] ?? "text/plain" });
      res.end(err ? "not found" : data);
    });
  })
  .listen(8080);
