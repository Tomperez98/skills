---
name: testing-with-stateright
description: Applies Stateright, a Rust model checker and actor library, to exhaustively check distributed and concurrent protocols across every message ordering, redelivery, loss, crash, and timer firing within stated bounds. Use when writing or reviewing a Stateright model or actor system (Actor, Model, ActorModel, Property, always, sometimes, eventually), choosing a Network, lossy_network, or max_crashes, checking linearizability or sequential consistency with LinearizabilityTester, RegisterActor, or SequentialSpec, picking spawn_bfs, spawn_dfs, spawn_simulation, symmetry, Representative, target_max_depth, or Stateright Explorer, reading a counterexample Path, testing the spawned actors over a real network with injected faults, debugging a model that passes too easily, never finishes, or explodes in states, or model checking consensus, replication, leader election, two-phase commit, a CRDT, a lock, or thread interleavings, in Rust or as an abstract design of a system in another language.
---

# Testing with Stateright

Stateright is the default for exhaustive model checking of a protocol between nodes, replicas, or threads, where bugs hide in orderings. A pass covers every behavior inside the model's bounds and none outside them. If another workflow skill is active, it owns the steps; apply these rules inside each step. General test rules (mutants, determinism) come from writing-code's tests reference. Generated request sequences against one service's API belong to testing-with-accordant.

**One rule: a model proves only what it can reach.** Every bound, network assumption, and abstraction removes behaviors, and a safety property holds vacuously over behaviors the model never produces. Every model ships with `sometimes` properties showing the interesting states are reached, a mutant showing each safety property can fail, and a stated bound.

## Pick the model kind
- Rust nodes that exchange messages: write each as an `Actor` and check an `ActorModel`. The checked handlers are the code that ships, run by `spawn` or the system's own event loop. This is the default. Read [reference/actors.md](reference/actors.md).
- Shared-memory threads, a lock, a pure algorithm, or a design not yet written: implement `Model` directly, as an abstract state machine like a TLA+ spec. Read [reference/abstract-models.md](reference/abstract-models.md).
- A system that already exists and isn't Stateright actors (any language): the model checks the design, and conformance to the code is a separate step. Read [reference/existing-systems.md](reference/existing-systems.md) before saying the implementation is verified.

## Writing the model
- State holds only what changes which behaviors are possible. Delays, metrics, log text, and timestamps that only order events stay out: they add states without adding behaviors.
- Use canonical, hashable collections: `BTreeMap`/`BTreeSet`, or `stateright::util::HashableHashMap`/`HashableHashSet`. Never a `Vec` used as a set, never `std::collections::HashMap` (it has no `Hash`). Two states that mean the same thing must hash the same, or the checker explores both.
- Bound everything that grows (clients, operations per client, terms, ballots, retries) in the model's config, so the bound is visible and reported. Checker targets are a fallback (caveats below).
- Bound memory, not only time. The checker keeps every visited state, so peak RSS grows with states × state size. Keep large payloads out of state (ids and summaries, not transcripts or blobs), measure peak RSS on the smallest config, and read [reference/checking.md](reference/checking.md#memory) before growing bounds.
- Start with the smallest config that can show the bug class (one server and two clients, or two replicas and two clients, one operation each). Get it green, then grow. Some anomalies need three concurrent clients or two operations per client.
- Model the network as weak as the deployed one allows. A stronger assumption needs a mechanism that enforces it in production. Read [reference/network-and-faults.md](reference/network-and-faults.md).
- Every input and output goes through the actor API: messages, timers, `choose_random`, `save`. A handler that reads a clock, socket, file, environment, or random generator directly is invisible to the checker; make effects request and result messages handled by an adapter.
- Handlers, `actions`, and `next_state` are deterministic: the same state yields the same steps in the same order. No iteration over `std` hash collections, no clocks, no thread-local randomness.
- Call `state.to_mut()` only on a real change. An untouched `Cow` marks the step a no-op that the checker prunes; an unconditional `to_mut()` clones every state.
- Properties are `fn` pointers, not closures, so they can't capture variables. Read configuration through the model argument: `|model, state| state.actor_states.len() == model.cfg.server_count`.
- Ask the user what the protocol promises (linearizable, sequentially consistent, eventually convergent) and which faults it must survive (redelivery, loss, crashes, restarts). Never invent a guarantee or a fault model into a property.

## Properties
- One `always` per guarantee, and a `sometimes` for each outcome that proves the model does real work (a write is acknowledged, a leader is elected, a value is decided). A run where no `sometimes` is reached has verified nothing.
- For a client-visible contract, record a history with `record_msg_out`/`record_msg_in` into a `LinearizabilityTester` and assert `serialized_history().is_some()`. Write each property against the observable contract, not the internals.
- Treat `eventually` as a bounded check. BFS and DFS miss violations on cycles and DAG joins, so rely on them for it only in an acyclic, bounded model. Simulation does report a walk that loops. Read [reference/properties.md](reference/properties.md).

## Where Stateright surprises you
Each was confirmed against stateright 0.31.0 and overrides intuition and the upstream examples:
- `ActorModel::new` defaults to an unordered duplicating network: every message stays deliverable forever. Choose the network explicitly with `init_network` in every model.
- `.symmetry()` works only with `spawn_dfs` and `spawn_simulation`. `spawn_bfs`, `spawn_on_demand`, and Explorer ignore it silently, so `unique_state_count` doesn't drop. A correct `Representative` must also rewrite every entity index stored inside other values (messages, per-entity vectors), or the reduction silently skips real states. Before adding or debugging symmetry, read the Symmetry reduction section of [reference/abstract-models.md](reference/abstract-models.md).
- `.timeout()` stops a checker only with `.threads(2)` or more. Single-threaded BFS and DFS ignore it, and on an unbounded model they run until memory runs out. Bound the model instead.
- A run stopped by `timeout`, `target_state_count`, or `target_max_depth` still reports `is_done()`, and `assert_properties` then passes. That pass covers only the states visited. Report the bound and the state count, never "verified".
- `target_max_depth(n)` evaluates properties only on paths of at most n-2 actions. States at the bound are generated but never checked.
- A single-threaded BFS returns the shortest counterexample. With `threads(n)`, it and DFS return some counterexample.
- `spawn_simulation` never finishes on its own unless every property has a discovery, and it checks `timeout` and `target_state_count` only between walks. Always set one of them, plus `target_max_depth` on an unbounded model.
- `network.len() == 0` is a poor quiescence test. A duplicating network never removes a delivered message, and on an unordered non-duplicating network a message the receiver ignores (an untouched `Cow` and no output) is never consumed. Define "done" through actor state.
- A crashed actor's last state stays in `actor_states` until it recovers. Filter on `state.crashed` in properties such as "at most one leader".
- `RegisterActor` request ids are unique per client only. Key deduplication by `(src, request_id)`. Its clients must be added after the servers.
- Property names must be unique. A repeated name panics when the model is built.

## First model in a project
Copy this checklist and follow it in order:
1. Read the protocol, its design notes, and existing tests. With the user, write down each guarantee and the fault model.
2. Add the crate with `cargo add stateright` and keep the resolved version. It is pre-1.0, and minor releases change the `Actor` trait. Run checks as tests in a release build (`cargo test --release`). Debug builds are many times slower.
3. Write messages, state, and handlers (or `Model`). Put every size knob in one config struct with an `into_model()` builder, so tests and Explorer build the same model.
4. Set the network explicitly. Add the `always` properties, a `sometimes` for each outcome, and the history recorders if a consistency model applies.
5. Check the smallest config with `spawn_dfs().join()`, call `assert_properties()`, and pin `unique_state_count()` in the test. Measure peak RSS on this run (`/usr/bin/time -l` on macOS, `/usr/bin/time -v` on Linux) and record it with the state count; see [reference/checking.md](reference/checking.md#memory). On failure, read [reference/debugging.md](reference/debugging.md), fix the protocol, model, or property, and re-run until green. A real protocol bug goes to the user with the counterexample path.
6. Break the protocol on purpose (skip a quorum check, drop deduplication) behind a config flag, and keep a test asserting the checker finds the counterexample.
7. Grow the bounds one at a time. Watch peak RSS as you grow; stop and shrink state if it climbs faster than the state count. When a run gets slow or never ends, read [reference/checking.md](reference/checking.md). Larger configs become release-only tests (`#[cfg_attr(debug_assertions, ignore)]`).
8. For actors that ship, add a network test: run the real binary on loopback behind a fault-injecting proxy, and judge the recorded history with the same tester. Read [reference/testing-on-a-network.md](reference/testing-on-a-network.md).
9. Report what was checked: config, network, faults, bound, state count, and what the network test sampled.

The starter compiles; read it for the shape and adapt it to the user's protocol, don't copy it verbatim: `assets/starter/lib.rs` (a register server checked for linearizability under redelivery, with a pinned count and a mutant), `assets/starter/main.rs` (the same actor on a real socket), `assets/starter/network.rs` (network tests of that binary: a fault proxy, a history judged by `LinearizabilityTester`, a mutant, a replayed model counterexample), and `assets/starter/Cargo.toml`.

## Load when the task matches
Read the whole file before starting that part of the task:
- Writing actors, handlers, timers, random choices, crash and recovery storage, peer ids, I/O adapters, running actors for real → [reference/actors.md](reference/actors.md)
- Writing a `Model` by hand, thread interleavings, abstract designs, `within_boundary`, symmetry reduction (`.symmetry()`, `Representative`, `RewritePlan`, a state count symmetry doesn't shrink) → [reference/abstract-models.md](reference/abstract-models.md)
- Choosing ordered, duplicating, or lossy networks, crashes, the ordered reliable link, matching assumptions to production → [reference/network-and-faults.md](reference/network-and-faults.md)
- Writing `always`/`sometimes`/`eventually`, history, `LinearizabilityTester`, custom `SequentialSpec`, CRDT convergence → [reference/properties.md](reference/properties.md)
- Choosing BFS, DFS, or simulation, bounds, threads, timeouts, CI tiers, state explosion, peak memory → [reference/checking.md](reference/checking.md)
- Reading a counterexample, Explorer, regression tests from discoveries, a model that passes too easily → [reference/debugging.md](reference/debugging.md)
- Testing the real actors over sockets: fault-injecting proxies, recording histories, codec round-trips, replaying a model counterexample → [reference/testing-on-a-network.md](reference/testing-on-a-network.md)
- Linking a model to a system it doesn't run (another language, an existing codebase), trace checking, model-generated tests → [reference/existing-systems.md](reference/existing-systems.md)
- Quick syntax lookup for an API you already understand → [reference/quickref.md](reference/quickref.md)
- Updating the bundled starter, or the license terms for it → [NOTICE.md](NOTICE.md)

Book: <https://www.stateright.rs>. API docs: <https://docs.rs/stateright>. Examples (2PC, Paxos, Raft, ABD register, LWW register): <https://github.com/stateright/stateright/tree/master/examples>.

## Before finishing
Review the diff against this list. Fix each miss and re-check until the list is clean:
- [ ] The network is set explicitly and is no stronger than production enforces. Faults match what the user said the protocol survives.
- [ ] State is canonical and minimal: no `std` hash collections, no `Vec` as a set, no data that only affects timing.
- [ ] Every `always` is paired with `sometimes` properties that the run reached.
- [ ] A mutant test shows each safety property can fail.
- [ ] The smallest config checks exhaustively with a pinned `unique_state_count`. Larger configs are release-only.
- [ ] No pass is reported as "verified" when it came from a timeout, state target, or depth target, and the report names the bound.
- [ ] Peak RSS is measured and reported with the config and state count; no run was killed by OOM.
- [ ] Symmetry runs on DFS, and timeouts run with two or more threads.
- [ ] Shipping actors have a network test that injects the modeled faults, and the mutant fails it too. Every wait in it is bounded.
- [ ] Each reference file the task matched was read and applied.
