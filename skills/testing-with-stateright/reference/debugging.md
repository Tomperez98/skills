# Debugging

How to read a counterexample, decide what is wrong, and catch a model that passes for the wrong reason.

## Contents
- [Reading a counterexample](#reading-a-counterexample)
- [Explorer](#explorer)
- [Triage: protocol, model, property, or fixture](#triage-protocol-model-property-or-fixture)
- [Turning a discovery into a test](#turning-a-discovery-into-a-test)
- [A model that passes too easily](#a-model-that-passes-too-easily)
- [Panics and hangs](#panics-and-hangs)

## Reading a counterexample
`assert_properties()` panics with the failing property, its classification, the path, and the last state:

```text
Unexpected "linearizable" counterexample Path[12]:
- Deliver { src: Id(2), dst: Id(0), msg: Put(2, 'B') }
- Deliver { src: Id(1), dst: Id(0), msg: Put(1, 'A') }
...
Last state: ActorModelState { actor_states: [...], network: ..., history: ... }
```

- On an `ActorModel`, each step is a `Deliver`, `Drop`, `Timeout`, `Crash`, `Recover`, or `SelectRandom`. Sends don't appear as steps. A message is sent inside the handler of an earlier step and appears later as the `Deliver` that consumes it.
- Get the shortest path before reasoning about it: rerun the failing config with single-threaded `spawn_bfs()`. A long DFS path usually hides a short bug.
- Work backwards from the last step, as the book does for its replication protocol: which operation's result is impossible, which earlier steps fixed it, and which concurrency made it possible.
- Inspect states programmatically when the printout is too large. `checker.discovery("name")` returns a `Path`. `path.into_vec()` gives `(state, action)` pairs, and `path.last_state()` gives the final state.

## Explorer
`model.checker().serve("localhost:3000")` blocks and serves a browser UI. It lists the discoveries, steps through any path, shows each actor's state before and after a step, and draws a sequence diagram for actor models. Use it to:
- open a counterexample and read the sequence diagram instead of the action list,
- follow a path by hand and confirm the model allows the steps you expect (and no others),
- spot a path that keeps growing, which reveals an unbounded counter or timer loop.

Explorer explores breadth-first on demand, so it suits spaces of up to a few hundred thousand states. Keep a `serve` entry point (a binary or an ignored test) that builds the same `cfg.into_model()` as the tests.

## Triage: protocol, model, property, or fixture
Decide which of these the counterexample shows before changing anything:
- **Protocol bug**: each step is something the real system can do, and the final state breaks a guarantee the user confirmed. Report it to the user with the shortest path. Don't weaken the property to make it pass.
- **Model bug**: a step the real system can't take. Examples: a network weaker than the transport really is, a handler reading state the node wouldn't have, a missing guard, a missed `save` before a reply. Fix the model, and write down the assumption you added.
- **Property bug**: the system behaved correctly and the property is wrong. Examples: it checks an internal detail rather than the contract, it ignores a legitimate intermediate state, it uses the wrong consistency model. Confirm the intended guarantee with the user before changing it.
- **Fixture bug**: the clients or the history broke their own contract. Examples: two requests in flight from one client, request ids shared across clients, a reply recorded twice. A linearizability failure whose last steps show this is the fixture's fault.

## Turning a discovery into a test
- For a fixed bug, the regression test is the config that found it, passing `assert_properties()` with a pinned `unique_state_count()`.
- For a mutant or an expected example, pin the path: `checker.assert_discovery("name", vec![action, ..])` panics unless that exact sequence is a valid discovery for the property. It accepts any valid path, so it stays stable when the checker finds a different one first. The checker must still have found some discovery for that property. For an `eventually` property, the pinned path must end in a state with no actions at all. On an unordered `ActorModel`, the checker also treats a state whose deliveries are all no-ops as terminal, so its counterexample may not pin. Assert `discovery(name).is_some()` there instead.
- Rebuild a path from known actions with `Path::from_actions(&model, init_state, &actions)` to replay a trace from simulation, a log, or a bug report against the current model.

## A model that passes too easily
A green run means nothing until these hold:
1. Every `sometimes` property has a discovery. A missing one means guards or bounds block the behavior.
2. `unique_state_count()` is plausible. A handful of states for a multi-node protocol usually means handlers treat messages as no-ops (an untouched `Cow` with no output), or a guard is never true.
3. A mutant fails. Remove the check that the protocol depends on (a quorum size, deduplication, a `save` before an ack, a ballot comparison) and confirm a counterexample appears. If it doesn't, the property is too weak or the model never reaches the dangerous interleaving.
4. The network and faults match production (see [network-and-faults.md](network-and-faults.md)). An ordered or non-duplicating network hides the bugs those assumptions rule out.
5. The run wasn't stopped by a timeout, a state target, or a depth target (see [checking.md](checking.md)).
6. Symmetry, if used, keeps the same results without it on a small config.

## Panics and hangs
- A panic inside a handler, `next_state`, or a property ends the run, and `join()` panics without a path. Reproduce it on the smallest config. Turn the asserted condition into an `always` property, which gets a counterexample path.
- A run that never ends is an unbounded model (see [checking.md](checking.md)), a single-threaded checker with a timeout, or a simulation with no stop condition.
- A run that slows down sharply as it goes deeper usually means a value grows without bound. Explorer shows which one.
