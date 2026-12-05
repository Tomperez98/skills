# Checking

How to run the checker, what each bound really does, and what to do when a run won't finish.

## Contents
- [Choosing a checker](#choosing-a-checker)
- [Bounds and what a pass means](#bounds-and-what-a-pass-means)
- [Threads and timeouts](#threads-and-timeouts)
- [Simulation](#simulation)
- [Running checks as tests](#running-checks-as-tests)
- [When the state space explodes](#when-the-state-space-explodes)

## Choosing a checker
Build the checker with `model.checker()`, configure it, then spawn it. Every `spawn_*` runs on background threads and returns at once. Call `.join()` before asserting.

| Checker | Use it for | Trade-off |
| --- | --- | --- |
| `spawn_dfs()` | the default exhaustive run, and any run with `.symmetry()` | lowest memory, counterexamples aren't shortest |
| `spawn_bfs()` | the shortest counterexample, single-threaded | more memory, ignores `.symmetry()` |
| `spawn_simulation(seed, UniformChooser)` | random deep walks in a space too big to exhaust | a sample, never a proof, needs a stop condition |
| `serve("localhost:3000")` | Explorer, browsing states interactively | BFS on demand, small spaces only |

`spawn_on_demand()` is the lazy checker behind Explorer. It computes states only when asked.

## Bounds and what a pass means
An exhaustive run that ends by itself has checked every reachable state of the model. Every other way of stopping leaves `is_done()` true, and `assert_properties()` passes on whatever was visited. The table shows the behavior confirmed against 0.31.0:

| Stop condition | What it does | Use it |
| --- | --- | --- |
| A bound in the model (`put_count`, a max term, `within_boundary`) | removes behaviors before checking, so the run still completes | first choice. State it as the scope of the result |
| `target_max_depth(n)` | evaluates properties only on paths of at most n-2 actions. States at the bound are generated but not checked | bounded model checking of an infinite model. Set n two above the action count you mean |
| `target_state_count(n)` | stops after about n generated states, including revisits | smoke checks |
| `timeout(d)` | stops after d, with two or more threads only | interactive runs and simulation |
| `finish_when(HasDiscoveries::AnyFailures)` | stops at the first counterexample | large CI runs that only need pass or fail |

The default `finish_when` is `HasDiscoveries::All`, which stops when every property has a discovery: every `sometimes` found and every `always` violated. A correct model therefore runs to exhaustion.

Report a stopped run as "no counterexample in N states up to depth D". Pin `unique_state_count()` on exhaustive tests, so a change that silently shrinks the space (a stronger guard, a missing step) fails the test.

## Threads and timeouts
- `.threads(n)` parallelizes BFS, DFS, and simulation. Use `std::thread::available_parallelism()` for n. Exhaustive DFS gave the same `unique_state_count` across repeated multi-threaded runs of the starter, so a pinned count stays stable.
- With more than one thread, BFS no longer guarantees the shortest path. Re-run single-threaded BFS to minimize a counterexample.
- `.timeout(d)` is checked only when a worker returns to the shared work queue, which a lone worker never does while it has work. With `threads(1)`, the default, BFS and DFS ignore the timeout, and on an unbounded model they run until memory runs out. Use `threads(2)` or more with any timeout, and prefer a bound in the model.

## Simulation
`spawn_simulation(seed, UniformChooser)` walks from an initial state, choosing one enabled step at a time, until it reaches a terminal state, a state already seen on that walk, a state outside the boundary, or `target_max_depth`. Then it starts a new walk.
- It never stops by itself unless every property has a discovery. Always pair it with `.timeout(d)` or `.target_state_count(n)`. Both are checked only between walks, so on a model that grows without bound, one walk never ends. Add `.target_max_depth(n)` there too.
- It reports `eventually` violations on walks that loop, which BFS and DFS miss (see [properties.md](properties.md)).
- Use it to probe a configuration too large to check exhaustively, after the small configuration passes exhaustively. A clean simulation run is evidence, not proof.
- Seeds: the first walk on the first thread uses `seed`, and later walks and threads derive their seeds from it. The generator isn't guaranteed stable across versions, so keep the discovered path, not just the seed. A `Path`'s actions replay with `assert_discovery` (see [debugging.md](debugging.md)).
- Implement `Chooser` to bias walks toward rare steps, such as crashes or one node's timer, when a uniform walk rarely reaches them.

## Running checks as tests
- Always check in a release build (`cargo test --release`). Debug builds are many times slower, and the book's examples assume release.
- Tier the checks:
  1. Fast, on every build: the smallest exhaustive configs, each with a pinned state count and its mutant tests.
  2. Release only: larger configs, marked `#[cfg_attr(debug_assertions, ignore = "slow without --release")]`.
  3. Scheduled: simulation with threads, a timeout, and several seeds, logging any discovered path so it becomes a tier-1 regression test.
- Keep the model builder (`cfg.into_model()`) separate from the checker setup, so every tier and Explorer checks the same model.
- `checker.report(&mut WriteReporter::new(&mut std::io::stdout()))` prints progress, the final counts, and each discovery with its steps and an "action index path". `join_and_report` does the same with more accurate timing. In tests, `join()` plus assertions are enough.

## When the state space explodes
Growth is multiplicative. In the starter register, two clients making two writes each on a duplicating network give 3,961 states. Three clients making one write each give 102,235 (half a second in release with 4 threads). Three clients making two writes each give 12.6 million (about 70 seconds). Work through these in order:
1. Find what grows: run with `report` and watch depth and states per second, or open Explorer and follow a path that keeps getting longer. A counter, a retry loop, or a periodic timer that changes state is the usual cause.
2. Remove state that doesn't change behavior (timestamps, stats, ordered collections that should be sets). Canonical state often removes most of the space.
3. Cap growth in the model: operations per client, terms, retries, value domain.
4. Shrink the configuration to the smallest that still exhibits the bug class. Most protocol bugs show with 2-3 nodes and 2-3 operations.
5. Strengthen the network only where production enforces it (see [network-and-faults.md](network-and-faults.md)).
6. Add symmetry reduction on DFS for interchangeable entities.
7. Add threads.
8. Only then use simulation or a depth bound for the larger configuration, and report it as sampling.
