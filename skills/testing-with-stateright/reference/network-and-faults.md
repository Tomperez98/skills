# Network and faults

Too strong a network or fault setting misses real bugs. Too weak reports counterexamples the system can't produce and grows the state space.

## Contents
- [Network semantics](#network-semantics)
- [Choosing one](#choosing-one)
- [Loss and partitions](#loss-and-partitions)
- [Crashes](#crashes)
- [Faults Stateright doesn't model](#faults-stateright-doesnt-model)
- [Carrying assumptions into production](#carrying-assumptions-into-production)

## Network semantics
Set the network with `.init_network(..)` on every `ActorModel`; the default is unordered duplicating. The argument is the initial in-flight envelopes, usually empty.
- `Network::new_unordered_duplicating([])` (default): no order, every message stays deliverable forever. Largest space.
- `Network::new_unordered_nonduplicating([])`: no order, each send delivered at most once. Medium.
- `Network::new_ordered([])`: FIFO per (sender, receiver) pair, none across pairs, no redelivery. Smallest.

Details that change results:
- On a duplicating network, identical envelopes (same sender, receiver, and message) collapse into one. A protocol that relies on counting identical messages needs a non-duplicating network, or a field that makes each message distinct.
- A duplicating network also records the last delivered envelope in the state, so states differing only in which message arrived last are distinct. A large part of why it is the most expensive.
- On an ordered network, only the head of each pair's queue is deliverable, and every delivery counts as a step, even a no-op one. On the unordered networks, a no-op delivery isn't a step, and the message stays.

`Network::names()` lists `"ordered"`, `"unordered_duplicating"`, and `"unordered_nonduplicating"`, which parse with `str::parse`, so a CLI or test matrix can choose the network.

## Choosing one
1. Start from what the deployed transport guarantees. UDP and most message queues give no order and may redeliver. TCP orders bytes within one connection only: a reconnect, a retry from the application, or a proxy can reorder or repeat messages.
2. Use the weakest network that guarantee allows. A protocol meant to tolerate redelivery is checked on the duplicating network (that is how a register that reapplies an old `Put` is found).
3. Strengthen it only to keep the run tractable, and only when production enforces the stronger property: deduplication by request id justifies non-duplicating, and an ordered reliable link justifies ordered. Write the justification next to the `init_network` call.
4. When unsure, run the small config under each network. The differing counterexamples show which assumption the protocol depends on.

## Loss and partitions
- `.lossy_network(LossyNetwork::Yes)` adds a `Drop` step for every deliverable message. On an unordered network, for safety properties that don't inspect the network, a lost message is indistinguishable from one delayed forever, which unordered networks already include. Leave loss off there and save the states.
- On an ordered network, loss adds real behaviors: a head message delayed forever blocks everything behind it, while a dropped one lets later messages through. FIFO with gaps needs loss turned on.
- Turn loss on when a property reads the network, or when the checks cover retransmission or quiescence logic that behaves differently once a message is gone.
- A partition is a set of messages that stop arriving. Unordered networks already produce every such schedule, so model one explicitly only when the protocol reacts to it (a membership change, a timeout-driven step down).

## Crashes
- `.max_crashes(f)` allows up to `f` actors to be down at once. Recovery reruns `on_start` with the last saved `Storage` (see [actors.md](actors.md)).
- Choose `f` from the protocol's claim (a majority quorum of `2f + 1` tolerates `f`). Keep a mutant test at `f + 1` that must break a property, proving the quorum math is what's being checked.
- Crashes multiply states quickly. Check the protocol without crashes first, then add `max_crashes(1)` on the smallest config.
- All commands from one handler apply atomically, so no crash lands between a `save` and a send in the same handler. "Reply sent before the save is durable" is reachable only when the save happens in a later handler than the reply. Model the save exactly where production makes it durable, not where convenient.

## Faults Stateright doesn't model
- Byzantine behavior: add an actor variant that sends arbitrary or conflicting messages within a bounded set.
- Clock skew and lease expiry: timers fire at any time, so time-based safety arguments don't hold. Model a bounded logical clock in state with explicit tick steps.
- Disk corruption, torn writes, and partial persistence: model storage as a value the adapter can return in each degraded form, chosen with `choose_random`.
- Message corruption: add corrupted variants as distinct messages, if the protocol is meant to detect them.

## Carrying assumptions into production
Each model assumption is a requirement on the running code:
- Non-duplicating network: production deduplicates (by `(src, request_id)` or a sequence number), and that deduplication survives restarts if crashes are modeled.
- Ordered network: production runs an ordered reliable link per pair of actors. Stateright's `actor::ordered_reliable_link::ActorWrapper` adds sequence numbers, acks, and resends around an actor (`ActorWrapper::with_default_timeout(actor)`). Check its behavior across restarts in the docs for the version in use before relying on it with crashes.
- Lossless network: production retries until acknowledged.
- No crashes: the report says so, because a crash in production lands outside everything that was checked.

A network test whose proxy injects these faults checks that the deployed layers uphold the assumptions (see [testing-on-a-network.md](testing-on-a-network.md)).
