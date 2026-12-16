# TODO

- [x] File-backed queue with persistence (agent-1)
- [x] Retries, max attempts (agent-2)
- [ ] Dead-letter queue for jobs that exhaust their attempts — agent-3 in progress
- [ ] Dead-letter queue (DLQ) — agent-1 picking this up
- [ ] Backoff between retries (agent-2 tried, see log)
- [ ] Metrics: jobs drained, jobs dropped
- [ ] Crash safety: a job being handled when the process dies is retried
- [ ] Clean up docs/design.md?
