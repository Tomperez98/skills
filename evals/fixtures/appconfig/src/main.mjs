import { startApp } from "./app.mjs";

const server = await startApp({ dbUrl: "postgres://localhost:5432/dev", port: 3000 });
console.log(`listening on ${server.address().port}`);
