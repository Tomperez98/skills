# Testing on a network

## Contents
- [What a network test adds](#what-a-network-test-adds)
- [Start real nodes](#start-real-nodes)
- [Judge with the model's tester](#judge-with-the-models-tester)
- [Inject the modeled faults](#inject-the-modeled-faults)
- [Mutants, codecs, and replayed counterexamples](#mutants-codecs-and-replayed-counterexamples)
- [Reading the results](#reading-the-results)

The starter's `assets/starter/network.rs` is a complete, compiling version of everything below (put it under `tests/`). Read it before writing one for another protocol.

## What a network test adds
A network test runs the code the model never executes: message and storage codecs, `spawn` or the production event loop, real timer durations, socket and address configuration, storage files, and the real transport. It catches bugs in that shell, and model assumptions the deployment breaks. It samples executions and proves nothing exhaustively: run it after the model check passes, never instead of it.

## Start real nodes
- Start each node through the production entry point (`spawn`, or the system's own runtime) on loopback addresses with free ports. `spawn` blocks forever, so run it on a detached thread; it ends when the test process exits.
- Bound every wait in the test itself: a read timeout on each socket, a retry cap per request that fails the test when hit, and a watchdog thread that exits the process after a deadline. Never rely on killing the test runner from outside: that leaves the test binary running and consuming memory.
- Give each node its peers' addresses through configuration, exactly as in production. Model ids (`Id::from(0)`) mean nothing on a real network.
- With crashes modeled, give each test its own working directory. `spawn` persists `Storage` to a file named after the node's address, so a stale file from an earlier run looks like a recovered node.

## Judge with the model's tester
`LinearizabilityTester` and `SequentialConsistencyTester` are plain values that work outside the checker:
1. Create one tester for the run, shared behind a lock, with the same `SequentialSpec` the model uses.
2. Each client records `on_invoke(me, op)` just before sending the request and `on_return(me, ret)` just after receiving the matching reply. The recorded interval then contains the real one, so every reported violation is real.
3. A client's thread id is its own socket address as an `Id`. It keeps one operation in flight, and the `Result` from each record call is unwrapped, so a client bug fails loudly instead of looking like a consistency violation.
4. On a read timeout, the client resends the identical bytes with the same request id, and skips replies whose request id isn't the one awaited. Retries exercise the server's deduplication as production does.
5. Assert `serialized_history().is_some()`, and print the history on failure.

The tester's search grows exponentially with concurrency. Run many short rounds (3 clients with 2-3 operations each), not one long history.

## Inject the modeled faults
Loopback rarely drops, reorders, or duplicates anything, so a clean network test exercises almost nothing the model was built for. Put a proxy between each client and the server, one proxy socket per client so the server still sees one distinct sender per client, and inject the faults the model allowed:
- On a duplicating network model: resend an earlier request after a later one (a late duplicate), and duplicate replies.
- On an unordered network model: hold a packet and release it after later ones.
- On a lossy network model: drop packets (client retries must recover).
- With `max_crashes` in the model: stop a node and restart it at the same address with its storage file, mid-run.

Seed the proxy's random choices and log the seed. Pick faults deliberately, not at random, when a specific bug class matters: the starter's `ReplayPrevious` fault forwards each request, then resends the previous one, deterministically producing the late duplicate that breaks a register without deduplication.

A fault the model ruled out (reordering on an ordered-network model) belongs in the test only if production is supposed to prevent it; the test then checks the preventing layer, such as an ordered reliable link.

## Mutants, codecs, and replayed counterexamples
- **Mutant**: run the same mutant as the model's mutant test, under the fault that breaks it, and assert the history is not linearizable. If the network test can't catch a known bug, its faults don't reach that bug.
- **Codecs**: round-trip a sample of every message variant and every `Storage` value through the production codec, and compare for equality. The model never serializes anything.
- **Counterexample replay**: take a model counterexample (`checker.discovery(name)`), send each `Deliver` addressed to a server to the real node in path order, and compare the real replies with the ones the path delivers back. A match shows the real binary has the bug. With several real nodes, messages between servers also need a scheduling proxy that releases them in the path's order.

## Reading the results
- A pass is a sample. Report the rounds, clients, operations, and faults it covered.
- A failure is a real bug in the code that runs. Reproduce it in the model. If the model can't, the bug is in the unchecked shell (codec, event loop, config) or in a model assumption the deployment breaks: fix the shell, or weaken the assumption and re-check.
- A flaky failure is still a failure. Rerun with the logged seed and more rounds until it reproduces; never add retries or sleeps until it passes.
