# Actors

How to write actors that the checker can explore and that also run in production.

## Contents
- [The trait](#the-trait)
- [Handlers and state](#handlers-and-state)
- [Outputs](#outputs)
- [Timers](#timers)
- [Random choices](#random-choices)
- [Crashes and storage](#crashes-and-storage)
- [Ids, peers, and roles](#ids-peers-and-roles)
- [Clients that drive the system](#clients-that-drive-the-system)
- [Effects through adapter messages](#effects-through-adapter-messages)
- [Running actors for real](#running-actors-for-real)

## The trait
An actor has five associated types and four handlers. All of them must be deterministic functions of their arguments.

```rust
impl Actor for Node {
    type Msg = NodeMsg;       // Clone + Debug + Eq + Hash, and Ord for ActorModel
    type State = NodeState;   // Clone + Debug + PartialEq + Hash (Eq for most checks)
    type Timer = NodeTimer;   // Clone + Debug + Eq + Hash + Ord; `()` if unused
    type Random = ();         // Clone + Debug + Eq + Hash + Ord; `()` if unused
    type Storage = ();        // what survives a crash; `()` if crashes aren't modeled

    fn on_start(&self, id: Id, storage: &Option<Self::Storage>, o: &mut Out<Self>) -> Self::State { .. }
    fn on_msg(&self, id: Id, state: &mut Cow<Self::State>, src: Id, msg: Self::Msg, o: &mut Out<Self>) { .. }
    fn on_timeout(&self, id: Id, state: &mut Cow<Self::State>, timer: &Self::Timer, o: &mut Out<Self>) { .. }
    fn on_random(&self, id: Id, state: &mut Cow<Self::State>, random: &Self::Random, o: &mut Out<Self>) { .. }
}
```

Derive `Serialize`/`Deserialize` on `Msg` (and `Storage`) when the actor will run over a real network. The actor struct itself (`Node`) is immutable configuration such as peer ids and quorum size. Anything that changes belongs in `State`.

## Handlers and state
- `state` is a clone-on-write cell. Read through `state.field`, and call `state.to_mut()` only on the path that changes something. A delivery that leaves the `Cow` borrowed and emits nothing is a no-op: the checker drops the step, and the message stays deliverable.
- Match on `(message, phase)` and put guards in the match arms, as the book's ABD register does (`Put(..) if state.phase.is_none()`). Stale replies (a request id that isn't the one awaited) fall through to `_ => {}` and stay no-ops.
- Keep each handler a total function: no `unwrap` on data from a message. A panic in a handler stops the whole run without a counterexample path. Express "this can't happen" as an `always` property instead, which gets a path.
- Update the actor's own state directly rather than sending a message to itself. A self-send is a real network message that can be reordered, duplicated, or lost like any other, and it adds states.

## Outputs
`Out` collects commands, and none takes effect until the handler returns:
- `o.send(dst, msg)` and `o.broadcast(&peers, &msg)` put envelopes on the network. A message to an id with no actor is never delivered.
- `o.set_timer(timer, range)` and `o.cancel_timer(timer)`.
- `o.choose_random(key, options)` and `o.remove_random(key)`.
- `o.save(storage)` persists the value `on_start` receives after a crash.

Because outputs apply after the handler, "send, then update state" and "update state, then send" mean the same thing inside one handler. Ordering only matters across handlers.

## Timers
- In the model, a timer's duration is ignored. Every set timer can fire at any point, before or after any message, in any order with other timers. This covers every timing the real system can produce, so a protocol whose safety depends on timing (leases, clock-based fencing) needs that timing modeled explicitly, as a bounded logical clock in state.
- Each named timer is set or unset, with no count: setting it twice is one timer. Firing cancels it, and the handler re-arms it if it repeats.
- A timeout whose only effect is re-arming the same timer is pruned as a no-op. A periodic timer that changes state each time (a heartbeat counter, a retry count) makes the state space unbounded, so bound it with a cap in state or `within_boundary`.
- Keep the duration in the actor's configuration: `model_timeout()` in the model, the real range in production. Never call `model_timeout()` outside model checking.

## Random choices
`o.choose_random("key", vec![a, b, c])` adds one branch per option. The checker explores each, calls `on_random` with the chosen value, and then removes the key. Use it for nondeterminism that comes from inside the actor: which client operation runs next, whether a disk write succeeds, a local clock that jumps. Calling it again with the same key replaces the options. Re-adding choices on every `on_random` call makes the space unbounded unless state caps it.

## Crashes and storage
- `.max_crashes(f)` on the model lets up to `f` actors be crashed at once. A crash marks the actor in `state.crashed`, cancels its timers and pending random choices, and stops deliveries to it. Its last state stays in `state.actor_states` until recovery replaces it, so properties such as "at most one leader" must skip crashed actors. Messages addressed to it stay on the network and are delivered after it recovers, or dropped if the network is lossy.
- On recovery, `on_start` runs again with the last value passed to `o.save`. Anything the protocol needs after a restart (Raft's term and vote, Paxos's promised ballot, the dedup set) must be saved in the same handler that sends the reply depending on it. A save that only happens later lets the checker crash the actor in between.
- Set `f` to the number of failures the protocol claims to tolerate. Then keep a mutant test at `f + 1`, or with saving disabled, that must produce a counterexample.

## Ids, peers, and roles
- In the model, `Id::from(i)` is the actor's index in the order it was added. In production, an `Id` wraps a socket address. Pass peer ids in the actor's configuration. Never compute a peer from id arithmetic or call `model_peers` outside the model.
- An `ActorModel<A>` holds actors of one type. Give different roles (server, client, proxy) one enum that implements `Actor` and dispatches to each role, as `RegisterActor` does with `Client` and `Server`.
- Keep roles separate when that shrinks each actor's state. The book suggests splitting a combined coordinator/replica into distinct actors when its handler state gets tangled.

## Clients that drive the system
Clients are the test's workload, and they bound the state space:
- Each client issues a fixed number of operations, one at a time, and waits for the reply before the next. The count is a config knob, like `RegisterActor::Client { put_count, .. }`.
- With a consistency tester, a client's `Id` is its thread id. A second invocation while one is in flight makes the history invalid, and the tester reports that as a violation.
- Request ids must be unique across everything that deduplicates on them, or deduplication must key on `(src, request_id)`. `RegisterActor` derives ids as `(op_count + 1) * actor_index`, so two clients can share one.
- Write your own client actor for an API that isn't a register: a small state machine that sends the next operation on each reply, recording invocations and returns through the history (see [properties.md](properties.md)).

## Effects through adapter messages
The checker only sees messages, timers, random choices, and saves. To model a database, disk, or external service, make the effect an output message (`DbWrite(req, row)`) and its result an input message (`DbWriteOk(req)` or `DbWriteErr(req)`). In the model, an adapter actor answers with every result the real dependency can give, using `choose_random` for success versus failure. In production, a thin adapter performs the effect and feeds the result back. The protocol actor is identical in both.

## Running actors for real
- `stateright::actor::spawn(msg_ser, msg_de, storage_ser, storage_de, vec![(id, actor), ..])` runs each actor on its own thread with a UDP socket at its id's address, blocking the caller. It persists `Storage` to a file named after the address. It suits demos and small services. It provides no ordering or delivery guarantees beyond UDP, so it matches a model that uses an unordered network.
- In an existing runtime, call the same handlers from the event loop. Wrap the current state in `Cow::Borrowed`, call `on_msg`, keep the result if it became `Cow::Owned`, and execute each `Command` in the `Out` (`Send`, `SetTimer`, `CancelTimer`, `ChooseRandom`, `Save`). That loop is the only unchecked code, so keep it free of protocol logic.
- Test the running actors with the model's own properties over real sockets, behind a fault-injecting proxy (see [testing-on-a-network.md](testing-on-a-network.md)).
- Production needs what the model assumed: if the model used `Network::new_ordered`, the transport must deliver in order per pair of actors, including across reconnects (see [network-and-faults.md](network-and-faults.md)).
