# Existing systems

What a model says about code it doesn't run, and how to connect the two.

## Contents
- [What carries over](#what-carries-over)
- [Choosing an approach](#choosing-an-approach)
- [Refactoring into actors](#refactoring-into-actors)
- [Modeling the design](#modeling-the-design)
- [Checking traces from the real system](#checking-traces-from-the-real-system)
- [Generating tests from the model](#generating-tests-from-the-model)

## What carries over
Stateright verifies the code it executes. For actors, that is the handlers the production binary runs, so a pass covers that code under the modeled network and faults. For an abstract model of a system written elsewhere, a pass covers the design only. The implementation can still diverge from it in any detail. Say which one a result is.

## Choosing an approach
1. The system is Rust and the protocol logic can become event handlers: refactor it into actors. This is the strongest result. See [Refactoring into actors](#refactoring-into-actors).
2. The system is in another language, or too entangled to refactor: model the design, then connect the model to the code with trace checking or generated tests.
3. The goal is checking a service's API behavior with generated request sequences rather than a protocol's interleavings: that belongs to testing-with-accordant, which binds a spec to a running system in any language. The two combine well: Stateright for the protocol design, Accordant for the implementation's API.

## Refactoring into actors
- Move protocol decisions into a pure core: state plus `on_msg`, `on_timeout`, and `on_random`, with no I/O. Networking, disk, and clocks stay in a thin shell that turns commands into effects.
- Effects the protocol waits on become request and result messages to an adapter actor (see [actors.md](actors.md)).
- Keep the production event loop dumb: decode, call the handler, run the commands. Only the loop goes unchecked, so review it as carefully as a parser.

## Modeling the design
- Name the model's actions and messages after the real functions, RPCs, and log events. A counterexample should read as a trace someone can find in the code.
- Model each atomic step of the code as one action: one RPC handler, one transaction, one lock-protected region. Note which code each action stands for.
- Keep the model as abstract as the question allows, but no more abstract than the implementation's real structure. A model with one global term can't explain a trace with per-node terms.
- Record each assumption (network, faults, atomicity) next to the code that would have to uphold it.

## Checking traces from the real system
Trace checking replays events from the real system as model actions and fails at the first event the model doesn't allow:
1. Instrument the system to log each event that corresponds to a model action, with the data the action needs. Log only state that is cheap and consistent to read at that point. A snapshot of state shared across threads is the usual source of false mismatches.
2. Map each log record to a model action. Replay the actions with `Path::from_actions(&model, init_state, &actions)`, which returns `None` when a step isn't enabled. Check the properties on each state along the way. Leave out events the model treats as no-ops, such as a message the receiver ignores, because they aren't steps in the model.
3. Feed it traces from integration tests, fault-injection runs, and production logs.
4. Resolve every mismatch in the code or in the model, never in the mapping. Each is either an implementation bug or a model that is too abstract.

Design the model for trace checking from the start if that is the goal. MongoDB published an experience report on trace-checking an abstract spec they hadn't designed for it. They abandoned the effort after about ten weeks: consistent snapshots were hard to log, and the spec was too abstract to match the code.

## Generating tests from the model
For a self-contained component with deterministic behavior, the model can produce the tests:
1. Collect paths from the checker. A `.visitor(|path| ..)` sees the path to every visited state. A `PathRecorder` collects them all, and simulation produces long random ones.
2. Turn each path into a test that drives the real component through the same operations and compares each observable result with the model's state after that step.
3. Keep the model small enough that the path set stays tractable, and deduplicate paths that end in the same state.

MongoDB used this approach on a self-contained merge algorithm. The generated tests reached full branch coverage and found a real bug that hand-written tests and fuzzing had missed.
