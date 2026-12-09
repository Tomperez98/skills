import http from "node:http";

// Stand-in for a real database client: it only remembers where it points.
function connect(dbUrl) {
  return { url: dbUrl, query: async () => [] };
}

export function startApp({ dbUrl, port }) {
  const db = connect(dbUrl);
  const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, db: db.url }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
