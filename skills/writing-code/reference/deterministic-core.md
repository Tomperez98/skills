# Deterministic core

Extends [SKILL.md](../SKILL.md), whose rules still apply.

A deterministic core produces the same state and effects from the same inputs on every run, whether driven by production I/O or a seeded simulator. Keep it single-threaded and synchronous: no threads, locks, async runtimes, or scheduling tasks inside it; concurrency belongs to the harness that delivers events.
- Advance only on explicit input events and fixed ticks. Never rely on ambient scheduling, background timers, or sleeps; ordering and timeouts come from logical ticks or an injected cluster clock.
- Ban ambient non-determinism in the core: wall or monotonic clocks, unseeded randomness, environment variables, filesystem or socket calls, and iteration over unordered hash collections. Sort keys or use an ordered collection or deterministic hasher so iteration order is a function of the data.
- Never branch on test versus production mode inside the core. Both drive the exact same state machine through the same interfaces.
- Prefetch, then commit. The harness completes reads into resident memory; a pure synchronous transition applies batched inputs over in-memory state with no storage I/O. Issue writes as effects the harness performs after the transition.
- Preallocate fixed-capacity buffers, message pools, queues, and I/O slots at startup. No allocation or growth on the hot path: reuse caller-provided buffers, return borrowed views, and bound every queue, batch, retry, and loop with a named limit. Use fixed-width integers in state, wire formats, and persisted layouts.
- Pair positive preconditions with negative invariant checks and keep critical assertions on in release builds. A broken invariant crashes immediately with the value; torn or corrupt I/O is an expected failure with a recovery path, not an assertion.
- On disk, checksum blocks, headers, and metadata. Treat torn writes, misdirected writes, and silent corruption as expected states; recovery verifies and repairs or rejects them. Derive compaction, layout, checkpoints, and state hashes from the committed log, never from wall-clock timers or thread races.
- Never use local wall-clock leases or uncoordinated timestamps for correctness. Safety comes from logical ticks, a deterministic cluster clock, epochs, or fencing tokens.
- Make every new transition, edge case, and recovery path reachable from a single seeded simulation run. Inject dropped, duplicated, reordered, and partitioned messages, crashes, clock skew, and corrupt disk reads; assert safety (including matching state hashes at checkpoints across replicas) and liveness (progress when a quorum heals while other nodes stay down) after every step.
- Auditing an existing core: report findings by severity with location, the rule violated, why it breaks determinism or bounds, and a concrete fix. If a legacy boundary cannot be fixed in one change, isolate it behind an interface and record it as tracked debt; never let it leak into the core.
