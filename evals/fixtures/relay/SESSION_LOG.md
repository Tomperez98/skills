# Session log

## Session 1 (agent-1)

Started by reading the repo. Set up the package and the first test. Wrote `openQueue` with `push` and `drain`, persisted as a JSON array. Talked with the user about storage: the user does not want Redis or any server; keep it file-based so it runs anywhere with no setup. Updated tests. Spent a while on whether to use one file per job; decided one JSON file is fine for now since queues are small (user agreed: under 10k jobs). Ran the tests, all green. Next: retries.

## Session 2 (agent-2)

Read session 1. Added retries. The user decided the maximum is 5 attempts, then the job is dropped (for now; a dead-letter queue comes later). Tried exponential backoff with full jitter (0-100% of the delay) using real timers: the retry test became flaky (failed about 1 run in 8) and slow, so I reverted it. Probably needs an injectable clock before backoff can be tested. Left a note in TODO. Also looked at fs.watch for live reload; not needed, dropped. Tests green.

## Session 3 (agent-3)

Read sessions 1 and 2 (took a while). Started on the dead-letter queue. Following docs/design.md I began adding a Redis list for dead letters, then found in session 1 that the user said no Redis. Stopped. Asked the user: dead letters go to a second file next to the queue file, `<name>.dead.json`, and must keep the last error message. Did not finish; partial work is on my branch `agent-3/dlq`. Noticed agent-1 also claimed the DLQ in TODO.md this morning, so we may have duplicated work.

## Session 4 (agent-1)

Picked up DLQ from TODO.md. Wrote half of a DLQ in `src/dlq.mjs` on branch `agent-1/dlq` before seeing session 3. Not merged. Unclear which branch to keep.
