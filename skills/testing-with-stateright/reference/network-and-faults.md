# Network and faults

The network and fault settings decide which behaviors exist. Too strong, and the model misses real bugs. Too weak, and it reports counterexamples the system can't produce, and the state space grows.

## Contents
- [Network semantics](#network-semantics)
- [Choosing one](#choosing-one)
- [Loss and partitions](#loss-and-partitions)
- [Crashes](#crashes)
- [Faults Stateright doesn't model](#faults-stateright-doesnt-model)
- [Carrying assumptions into production](#carrying-assumptions-into-production)

## Network semantics
Set the network with `.init_network(..)` on every `ActorModel`. Without it, the model uses an unordered duplicating network.

| Constructor | Order | Redelivery | Typical cost |
| --- | --- | --- | --- |
| `Network::new_unordered_duplicating([])` (the default) | none | every message stays deliverable forever | largest |
| `Network::new_unordered_nonduplicating([])` | none | each send delivered at most once | medium |
| `Network::new_ordered([])` | FIFO per (sender, receiver) pair, none across pairs | none | smallest |

The argument is the initial set of in-flight envelopes, usually empty. Two details change results:
- On a duplicating network, identical envelopes (same sender, receiver, and message) collapse into one. A protocol that relies on counting identical messages needs a non-duplicating network, or a field that makes each message distinct.
- A duplicating network also records the last delivered envelope as part of the state. Two states that differ only in which message arrived last count as distinct, which is a large part of why this network is the most expensive.
- On an ordered network, only the head of each pair's queue is deliverable, and every delivery counts as a step, even a no-op one. On the unordered networks, a no-op delivery isn't a step, and the message stays.

`Network::names()` lists the names `"ordered"`, `"unordered_duplicating"`, and `"unordered_nonduplicating"`, which parse with `str::parse`, so a CLI or test matrix can choose the network.

## Choosing one
1. Start from what the deployed transport guarantees. UDP and most message queues give no order and may redeliver. TCP orders bytes within one connection only: a reconnect, a retry from the application, or a proxy can reorder or repeat messages.
2. Use the weakest network that guarantee allows. A protocol meant to tolerate redelivery is checked on the duplicating network. That is how the book's first chapter finds a register that reapplies an old `Put`.
3. Strengthen it only to keep the run tractable, and only when production enforces the stronger property: deduplication by request id justifies non-duplicating, and an ordered reliable link justifies ordered. Write the justification next to the `init_network` call.
4. When unsure, run the small config under each network. The difference between the counterexamples shows which assumption the protocol actually depends on.

## Loss and partitions
- `.lossy_network(LossyNetwork::Yes)` adds a `Drop` step for every deliverable message. On an unordered network, for safety properties that don't inspect the network, a lost message is indistinguishable from one delayed forever, and unordered networks already include unbounded delay. Leave loss off there and save the states.
- On an ordered network, loss adds real behaviors: a head message delayed forever blocks everything behind it, while a dropped one lets later messages through. FIFO with gaps needs loss turned on.
- Turn loss on when a property reads the network, or when the checks cover retransmission or quiescence logic that behaves differently once a message is gone.
- A partition is a set of messages that stop arriving. The unordered networks already produce every such schedule, so model a partition explicitly only when the protocol reacts to it (a membership change, a timeout-driven step down).

## Crashes
- `.max_crashes(f)` allows up to `f` actors to be down at once. Recovery reruns `on_start` with the last saved `Storage` (see [actors.md](actors.md)).
- Choose `f` from the protocol's claim (a majority quorum of `2f + 1` tolerates `f`). Keep a mutant test at `f + 1` that must break a property. That proves the model's quorum math is the thing being checked.
- Crashes multiply states quickly. Check the protocol without crashes first, then add `max_crashes(1)` on the smallest config.
- All commands from one handler apply atomically, so no crash can land between a `save` and a send in the same handler. The bug class "reply sent before the save is durable" is reachable only when the save happens in a later handler than the reply. Model the save exactly where production makes it durable, not where it would be convenient.

## Faults Stateright doesn't model
- Byzantine behavior: add an actor variant that sends arbitrary or conflicting messages within a bounded set.
- Clock skew and lease expiry: timers fire at any time, so time-based safety arguments don't hold in the model. Model a bounded logical clock in state with explicit tick steps.
- Disk corruption, torn writes, and partial persistence: model storage as a value the adapter can return in each degraded form, chosen with `choose_random`.
- Message corruption: add corrupted variants as distinct messages, if the protocol is meant to detect them.

## Carrying assumptions into production
Each assumption the model makes is a requirement on the code that runs:
- Non-duplicating network: production deduplicates (by `(src, request_id)` or a sequence number), and that deduplication survives restarts if crashes are modeled.
- Ordered network: production runs an ordered reliable link per pair of actors. Stateright's `actor::ordered_reliable_link::ActorWrapper` adds sequence numbers, acks, and resends around an actor (`ActorWrapper::with_default_timeout(actor)`). Check its behavior across restarts in the docs for the version in use before relying on it with crashes.
- Lossless network: production retries until acknowledged.
- No crashes: the report says so, because a crash in production lands outside everything that was checked.

A network test with a proxy that injects these same faults checks that the deployed layers really uphold the assumptions (see [testing-on-a-network.md](testing-on-a-network.md)).
