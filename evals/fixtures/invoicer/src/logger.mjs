// Structured logs: one JSON object per line on stdout.
export function log(level, msg, fields = {}) {
  console.log(JSON.stringify({ level, msg, ...fields }));
}
