# Checking

## Contents
- [Choosing a checker](#choosing-a-checker)
- [Bounds and what a pass means](#bounds-and-what-a-pass-means)
- [Threads and timeouts](#threads-and-timeouts)
- [Simulation](#simulation)
- [Running checks as tests](#running-checks-as-tests)
- [When the state space explodes](#when-the-state-space-explodes)
- [Memory](#memory)

## Choosing a checker
Build with `model.checker()`, configure, then spawn. Every `spawn_*` runs on background threads and returns at once; call `.join()` before asserting.
- `spawn_dfs()`: the default exhaustive run, and any run with `.symmetry()`. Lowest memory; counterexamples aren't shortest.
- `spawn_bfs()`: the shortest counterexample, single-threaded. More memory; ignores `.symmetry()`.
- `spawn_simulation(seed, UniformChooser)`: random deep walks in a space too big to exhaust. A sample, never a proof; needs a stop condition.
- `serve("localhost:3000")`: Explorer, browsing states interactively. BFS on demand, small spaces only. `spawn_on_demand()` is the lazy checker behind it, computing states only when asked.

## Bounds and what a pass means
An exhaustive run that ends by itself has checked every reachable state. Every other way of stopping leaves `is_done()` true, and `assert_properties()` passes on whatever was visited. Confirmed against 0.31.0:
- A bound in the model (`put_count`, a max term, `within_boundary`) removes behaviors before checking, so the run still completes. First choice; state it as the scope of the result.
- `target_max_depth(n)` evaluates properties only on paths of at most n-2 actions; states at the bound are generated but not checked. For bounded model checking of an infinite model, set n two above the action count you mean.
- `target_state_count(n)` stops after about n generated states, including revisits. Smoke checks.
- `timeout(d)` stops after d, with two or more threads only. Interactive runs and simulation.
- `finish_when(HasDiscoveries::AnyFailures)` stops at the first counterexample. Large CI runs that only need pass or fail.

The default `finish_when` is `HasDiscoveries::All`: stop when every property has a discovery (every `sometimes` found and every `always` violated), so a correct model runs to exhaustion.

Report a stopped run as "no counterexample in N states up to depth D". Pin `unique_state_count()` on exhaustive tests, so a change that silently shrinks the space (a stronger guard, a missing step) fails the test.

## Threads and timeouts
- `.threads(n)` parallelizes BFS, DFS, and simulation; use `std::thread::available_parallelism()` for n. Exhaustive multi-threaded DFS gave the same `unique_state_count` across repeated runs of the starter, so a pinned count stays stable.
- With more than one thread, BFS no longer guarantees the shortest path. Re-run single-threaded BFS to minimize a counterexample.
- `.timeout(d)` is checked only when a worker returns to the shared work queue, which a lone worker never does while it has work. So with the default `threads(1)`, BFS and DFS ignore it and, on an unbounded model, run until memory runs out. Use `threads(2)` or more with any timeout, and prefer a bound in the model.

## Simulation
`spawn_simulation(seed, UniformChooser)` walks from an initial state, one enabled step at a time, until a terminal state, a state already seen on that walk, a state outside the boundary, or `target_max_depth`, then starts a new walk.
- It never stops by itself unless every property has a discovery. Always pair it with `.timeout(d)` or `.target_state_count(n)`. Both are checked only between walks, so on a model that grows without bound one walk never ends: add `.target_max_depth(n)` too.
- It reports `eventually` violations on walks that loop, which BFS and DFS miss (see [properties.md](properties.md)).
- Use it to probe a configuration too large to exhaust, after the small one passes exhaustively. A clean run is evidence, not proof.
- Seeds: the first walk on the first thread uses `seed`; later walks and threads derive theirs from it. The generator isn't guaranteed stable across versions, so keep the discovered path, not just the seed. A `Path`'s actions replay with `assert_discovery` (see [debugging.md](debugging.md)).
- Implement `Chooser` to bias walks toward rare steps, such as crashes or one node's timer, when a uniform walk rarely reaches them.

## Running checks as tests
- Always check in a release build (`cargo test --release`); debug builds are many times slower.
- Tier the checks:
  1. Fast, on every build: the smallest exhaustive configs, each with a pinned state count and its mutant tests.
  2. Release only: larger configs, marked `#[cfg_attr(debug_assertions, ignore = "slow without --release")]`.
  3. Scheduled: simulation with threads, a timeout, and several seeds, logging any discovered path so it becomes a tier-1 regression test.
- Keep the model builder (`cfg.into_model()`) separate from checker setup, so every tier and Explorer check the same model.
- `checker.report(&mut WriteReporter::new(&mut std::io::stdout()))` prints progress, the final counts, and each discovery with its steps and an "action index path". `join_and_report` does the same with more accurate timing. In tests, `join()` plus assertions are enough.

## When the state space explodes
Growth is multiplicative. In the starter register on a duplicating network: two clients × two writes = 3,961 states; three clients × one write = 102,235 (half a second in release, 4 threads); three clients × two writes = 12.6 million (about 70 seconds). Work through these in order:
1. Find what grows: run with `report` and watch depth and states per second, or follow a path that keeps getting longer in Explorer. Usually a counter, a retry loop, or a periodic timer that changes state.
2. Remove state that doesn't change behavior (timestamps, stats, ordered collections that should be sets). Canonical state often removes most of the space.
3. Cap growth in the model: operations per client, terms, retries, value domain.
4. Shrink the configuration to the smallest that still exhibits the bug class. Most protocol bugs show with 2-3 nodes and 2-3 operations.
5. Strengthen the network only where production enforces it (see [network-and-faults.md](network-and-faults.md)).
6. Add symmetry reduction on DFS for interchangeable entities.
7. Add threads.
8. Only then use simulation or a depth bound for the larger configuration, and report it as sampling.

## Memory
The checker keeps every visited state in a hash set and clones state on each transition. Peak RSS is roughly visited states × average state size, plus the frontier and each worker's stack; BFS keeps a larger frontier than DFS. A memory spike means the model is enumerating more state than intended, not that the machine is too small. Measure peak memory first, then shrink the state or the bounds.

- Measure before tuning: `/usr/bin/time -l cargo test --release -p <crate>` on macOS or `/usr/bin/time -v ...` on Linux. Record the peak RSS (`maximum resident set size`) with the config and `unique_state_count()`.
- Stop a run whose RSS keeps growing. Do not retry with more RAM, and do not treat an OOM-killed run as a pass or an exhaustive check.
- A hard address-space cap (`ulimit -v`, a cgroup, or a container memory limit) is a safety net, not a model bound. Set one only so a runaway check cannot take down the machine; if it fires, the run is incomplete — shrink the state or bounds and rerun. Never report the killed run as a pass.
- Shrink state before shrinking the checker: keep ids and summaries, not transcripts, blobs, or full messages; use `BTreeSet`/`HashableHashSet` for set-valued fields; remove timestamps, counters, logs, and other data that only orders events.
- Call `state.to_mut()` only on a real change. An unconditional `to_mut()` clones every visited state.
- Bound every growing collection and counter in `ModelCfg` (clients, operations per client, retries, max term, `max_now`). If the bound is not visible in the report, it is not a bound.
- Prefer `spawn_dfs()` under memory pressure; `spawn_bfs()` holds a larger frontier. Add `.symmetry()` only on DFS and only with a correct `Representative`.
- Do not use `.timeout()` as a memory guard: single-threaded BFS and DFS ignore it and run until memory runs out.
- Cap build and test parallelism when memory is tight: `CARGO_BUILD_JOBS=1` and `cargo test --release -j 1`. `-j 1` only limits the build, so also run the test harness serially with `-- --test-threads=1`. Do not run two model checks, or a model check plus a database or full test suite, at the same time.
- Use two numbers to pick the lever: peak RSS / `unique_state_count()` is bytes per state (large → shrink state); a large state count means the bounds or model are too wide.
- Grow one bound at a time and record peak RSS at each step. Larger configs are release-only; a run stopped by timeout, state target, or depth target is a sample, not an exhaustive pass.
