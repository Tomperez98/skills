# Properties

## Contents
- [The three expectations](#the-three-expectations)
- [Writing invariants](#writing-invariants)
- [Reachability with sometimes](#reachability-with-sometimes)
- [Liveness and eventually](#liveness-and-eventually)
- [Consistency models through history](#consistency-models-through-history)
- [A custom sequential spec](#a-custom-sequential-spec)
- [Convergence for CRDTs and gossip](#convergence-for-crdts-and-gossip)

## The three expectations
Every property is a named `fn(&Model, &State) -> bool`, evaluated on every visited state, including initial ones.
- `Always` passes when it holds in every visited state. Discovery: a counterexample path to a state where it is false.
- `Sometimes` passes when it holds in at least one visited state. Discovery: an example path to a state where it is true.
- `Eventually` passes when every path to a terminal state passes through a state where it holds. Discovery: a counterexample path ending at a terminal state.

On a plain `Model`, declare them in `fn properties(&self) -> Vec<Property<Self>>` with `Property::always`, `Property::sometimes`, and `Property::eventually`. On an `ActorModel`, chain `.property(Expectation::Always, "name", |model, state| ..)`. Names must be unique, and `assert_properties()` checks all of them at once.

Conditions are function pointers: a capturing closure won't compile. Read parameters through the first argument (`model.cfg` on an `ActorModel`, the model's fields on a plain `Model`).

## Writing invariants
- Assert the guarantee the protocol promises, not a restatement of the code. "At most one leader per term" catches bugs, while "a node in state Leader got votes" mostly mirrors the implementation.
- Write several narrow invariants over one broad one. Each failure then names the rule that broke.
- Read whole-system facts from `state.actor_states` (a `Vec<Arc<A::State>>` indexed by actor), `state.network` (`iter_deliverable()`, `len()`), `state.crashed`, and `state.history`. A property may use this global view a real node can't see.
- A message in flight is part of the state. "Two different `Decided` values are never on the network at once" is valid, and often fails earlier than waiting for the values to land in two actors.
- Keep shape invariants (a quorum set never exceeds the cluster size, a term never decreases) separate from correctness invariants; they catch model bugs before correctness checks run on garbage.

## Reachability with sometimes
- Add a `sometimes` property for each outcome the protocol exists to produce: a write acknowledged, a read returning a written value, a leader elected, a transaction committed and another aborted.
- A missing `sometimes` discovery fails `assert_properties`: the model, its guards, or its bounds prevent the interesting behavior, so every `always` that passed may have passed vacuously.
- `sometimes` examples double as documentation: `checker.assert_discovery("value chosen", vec![..])` pins a readable trace of how the protocol reaches the outcome.

## Liveness and eventually
- BFS and DFS check `Eventually` only at terminal states (no enabled steps, or every successor outside `within_boundary`). A path that closes a cycle, or rejoins a state reached by another path, isn't treated as terminal, so a violation there is silently missed.
- Simulation ends a walk when it revisits a state or leaves the boundary, and checks `Eventually` there, so it reports a cycle that never satisfies the property. Its results can differ from BFS and DFS on the same model.
- With BFS or DFS, use `Eventually` only on a model where every path ends: bounded operations per client, no periodic timers, or a `within_boundary` that cuts growth. Even then a pass is weaker evidence than an `always` pass; cross-check with simulation.
- For "the system makes progress", prefer a safety property over the quiescent state: when every client has finished its operations and nothing is pending, the expected outcome holds. Express "finished" through actor state, such as every client's `awaiting` being `None`.
- Liveness under faults needs faults to stop: a model that can always crash a node or drop a message has no progress guarantee. Check progress in a configuration without crashes or loss, and say so in the report.

## Consistency models through history
To check that the operations clients observe match a sequential reference object:
1. Give the `ActorModel` a history type in `ActorModel::new(cfg, history)`: `LinearizabilityTester::new(spec)` or `SequentialConsistencyTester::new(spec)`, where `spec` implements `SequentialSpec`.
2. Record an invocation when a client sends a request (`.record_msg_out(fn)`) and a return when it receives the reply (`.record_msg_in(fn)`). Each returns `Some(new_history)` to record or `None` to leave it unchanged. On unordered networks, a delivery that changes nothing and emits nothing is skipped, so it records nothing either.
3. Assert `.property(Expectation::Always, "linearizable", |_, s| s.history.serialized_history().is_some())`.

For register APIs, `RegisterMsg::record_invocations` and `RegisterMsg::record_returns` do steps 2 and 3 with `semantics::register::Register`. Choose the tester:
- `LinearizabilityTester`: operations take effect atomically between invocation and return, and real-time order is respected. Use this when unsure.
- `SequentialConsistencyTester`: each client's own order is respected, with no real-time constraint across clients.

A thread id (normally the client's `Id`) may have one operation in flight. A second invocation, or a return with nothing in flight, makes the history invalid, and `serialized_history()` returns `None`, which looks like a consistency violation. When a counterexample's last steps show a client sending two requests without a reply between, fix the client, not the protocol.

## A custom sequential spec
For an API that isn't a register, write the reference object as a plain sequential implementation:

```rust
use stateright::semantics::{ConsistencyTester, LinearizabilityTester, SequentialSpec};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, Hash, PartialEq, Eq)]
pub struct Kv(BTreeMap<char, u8>);

#[derive(Clone, Debug, Hash, PartialEq, Eq)]
pub enum KvOp { Put(char, u8), Get(char) }

#[derive(Clone, Debug, Hash, PartialEq, Eq)]
pub enum KvRet { PutOk, GetOk(Option<u8>) }

impl SequentialSpec for Kv {
    type Op = KvOp;
    type Ret = KvRet;
    fn invoke(&mut self, op: &KvOp) -> KvRet {
        match op {
            KvOp::Put(k, v) => { self.0.insert(*k, *v); KvRet::PutOk }
            KvOp::Get(k) => KvRet::GetOk(self.0.get(k).copied()),
        }
    }
}

type History = LinearizabilityTester<Id, Kv>;

fn record_out(_: &Cfg, history: &History, env: Envelope<&Msg>) -> Option<History> {
    let op = match env.msg {
        Msg::Put(_, k, v) => KvOp::Put(*k, *v),
        Msg::Get(_, k) => KvOp::Get(*k),
        _ => return None,
    };
    let mut history = history.clone();
    let _ = history.on_invoke(env.src, op); // an Err marks the history invalid, failing the property
    Some(history)
}

fn record_in(_: &Cfg, history: &History, env: Envelope<&Msg>) -> Option<History> {
    let ret = match env.msg {
        Msg::PutOk(_) => KvRet::PutOk,
        Msg::GetOk(_, v) => KvRet::GetOk(*v),
        _ => return None,
    };
    let mut history = history.clone();
    let _ = history.on_return(env.dst, ret);
    Some(history)
}
```

Wire it with `ActorModel::new(cfg, History::new(Kv::default())).record_msg_out(record_out).record_msg_in(record_in)`. Keep the spec's domain tiny (two keys, two values): each distinct value multiplies the histories the tester searches. `semantics::vec` provides a reusable stack (`VecOp::Push`, `Pop`, `Len`).

## Convergence for CRDTs and gossip
Eventual consistency doesn't fit linearizability. Check convergence at quiescence with an `always` property, as the LWW register example does on a non-duplicating network: when nothing is left to deliver, all replicas hold equal values.

```rust
.property(Expectation::Always, "converges at quiescence", |_, state| {
    state.network.len() > 0
        || state.actor_states.windows(2).all(|w| w[0].register == w[1].register)
})
```

Network emptiness is a sound quiescence test only on `Network::new_unordered_nonduplicating` when every handler changes state on every message it receives. A duplicating network keeps every delivered message, and an ignored message on a non-duplicating network is never consumed, so `network.len()` never reaches zero and the property holds vacuously. Pair it with a `sometimes` on `state.network.len() == 0` to prove quiescence is reachable. Otherwise, define quiescence through actor state (every replica has applied every update it was sent).
