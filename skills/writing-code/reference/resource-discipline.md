# Resource discipline

Extends [SKILL.md](../SKILL.md), whose rules still apply.

- One heavy process at a time. A dev server, a full test suite, and a scratch database never run simultaneously: sequence them and clean up between. Unbounded parallel work swaps a dev machine for no throughput gain.
- Kill what you spawn. Every server, scratch database cluster, and test worker you start stops through a cleanup path that runs on every exit. After a heavy run, verify nothing you started still runs.
- Iterate targeted, verify once: run single test files or the repo's focused-test command while iterating, and the full gates once at the end, not after every change.
- Respect resource caps. A worker cap or memory limit in the repo's test config exists because the dev machine swaps under parallel load; never raise it for speed. Prefer a tool's constrained or low-memory mode over lifting a cap.
- Diagnose before blaming. Before attributing swap or memory pressure to a framework, test runner, or agent harness, check each running process's memory and let the biggest consumer name the culprit. Measure peak memory before blaming a framework that clones or deep-copies state.
