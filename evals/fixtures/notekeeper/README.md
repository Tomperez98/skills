# notekeeper

A small note store: create, tag, and expire notes, persisted as JSON files. Node 20+, ES modules, no dependencies.

## Development

```sh
node scripts/test-all.mjs   # unit + integration
make lint
```

Notes are written under `NOTES_DIR` (default `./data`). Use `src/clock.mjs` for the current time so tests can control it.
