# Quick reference

Signatures for the APIs the skill uses, checked against stateright 0.31.0. For the version a project resolves, read its docs at `https://docs.rs/stateright/<version>`.

## Contents
- [Imports](#imports)
- [Model and properties](#model-and-properties)
- [Checker builder](#checker-builder)
- [Checker results](#checker-results)
- [Actors](#actors)
- [ActorModel](#actormodel)
- [Networks](#networks)
- [Semantics and history](#semantics-and-history)
- [Symmetry](#symmetry)
- [Running actors](#running-actors)
- [Old patterns](#old-patterns)

## Imports

```rust
use stateright::{Checker, Expectation, HasDiscoveries, Model, Path, Property};
use stateright::{Representative, Rewrite, RewritePlan, UniformChooser};
use stateright::actor::{model_peers, model_timeout, Actor, ActorModel, ActorModelAction, Envelope, Id, LossyNetwork, Network, Out};
use stateright::actor::register::{RegisterActor, RegisterMsg};
use stateright::semantics::{ConsistencyTester, LinearizabilityTester, SequentialConsistencyTester, SequentialSpec};
use stateright::semantics::register::{Register, RegisterOp, RegisterRet};
use stateright::report::WriteReporter;
use stateright::util::{HashableHashMap, HashableHashSet};
use std::borrow::Cow;
```

## Model and properties

```rust
trait Model {
    type State;
    type Action;
    fn init_states(&self) -> Vec<Self::State>;
    fn actions(&self, state: &Self::State, actions: &mut Vec<Self::Action>);
    fn next_state(&self, last_state: &Self::State, action: Self::Action) -> Option<Self::State>;
    fn properties(&self) -> Vec<Property<Self>> { Vec::new() }
    fn within_boundary(&self, state: &Self::State) -> bool { true }
    fn format_action(&self, action: &Self::Action) -> String;        // optional
    fn format_step(&self, last: &Self::State, action: Self::Action) -> Option<String>; // optional
    fn as_svg(&self, path: Path<Self::State, Self::Action>) -> Option<String>;          // optional
}

Property::<Self>::always("name", |model, state| bool)     // condition is fn(&M, &M::State) -> bool
Property::<Self>::sometimes("name", |model, state| bool)
Property::<Self>::eventually("name", |model, state| bool)
```

## Checker builder

```rust
model.checker()                          // CheckerBuilder<M>
    .threads(n)
    .symmetry()                          // State: Representative; DFS and simulation only
    .symmetry_fn(fn(&State) -> State)
    .target_max_depth(n)                 // checks paths of at most n-2 actions
    .target_state_count(n)
    .timeout(Duration)                   // needs threads(2) or more for BFS/DFS
    .finish_when(HasDiscoveries::AnyFailures) // All (default), Any, AnyFailures, AllFailures, AllOf(set), AnyOf(set)
    .visitor(|path: Path<_, _>| { .. })  // or PathRecorder / StateRecorder::new_with_accessor()
    .spawn_dfs()                         // or spawn_bfs(), spawn_simulation(seed, UniformChooser), spawn_on_demand()
    .join();                             // block until done

model.checker().serve("localhost:3000"); // Explorer; blocks
```

## Checker results

```rust
checker.assert_properties();                         // every always/eventually clean, every sometimes found
checker.assert_no_discovery("name");
let path = checker.assert_any_discovery("name");
checker.assert_discovery("name", vec![action1, action2]); // that sequence is a valid discovery
checker.discovery("name")       // Option<Path<State, Action>>
checker.discoveries()           // HashMap<&'static str, Path<..>>
checker.unique_state_count()    // distinct states; pin this in tests
checker.state_count()           // generated, including revisits
checker.max_depth()
checker.is_done()               // also true after timeout or targets
checker.report(&mut WriteReporter::new(&mut std::io::stdout()));

path.last_state(); path.into_actions(); path.into_states(); path.into_vec();
Path::from_actions(&model, init_state, &actions)     // Option<Path>; None if a step isn't enabled
```

## Actors

```rust
impl Actor for MyActor {
    type Msg;     // Clone + Debug + Eq + Hash (+ Ord for ActorModel)
    type State;   // Clone + Debug + PartialEq + Hash
    type Timer;   // Clone + Debug + Eq + Hash + Ord
    type Random;  // Clone + Debug + Eq + Hash + Ord
    type Storage; // Clone + Debug + PartialEq + Hash
    fn on_start(&self, id: Id, storage: &Option<Self::Storage>, o: &mut Out<Self>) -> Self::State;
    fn on_msg(&self, id: Id, state: &mut Cow<Self::State>, src: Id, msg: Self::Msg, o: &mut Out<Self>) {}
    fn on_timeout(&self, id: Id, state: &mut Cow<Self::State>, timer: &Self::Timer, o: &mut Out<Self>) {}
    fn on_random(&self, id: Id, state: &mut Cow<Self::State>, random: &Self::Random, o: &mut Out<Self>) {}
    fn name(&self) -> String { String::new() }   // shown in Explorer
}

o.send(dst, msg); o.broadcast(&peers, &msg);
o.set_timer(timer, model_timeout()); o.cancel_timer(timer);
o.choose_random("key", vec![a, b]); o.remove_random("key");
o.save(storage);

Id::from(0usize); Id::from(SocketAddrV4::new(..)); Id::vec_from(0..3); model_peers(self_ix, count)
```

## ActorModel

```rust
ActorModel::new(cfg, init_history)                   // ActorModel<A, C, H>; use () for unused cfg/history
    .actor(a) .actors(iter)
    .init_network(Network::new_unordered_nonduplicating([]))
    .lossy_network(LossyNetwork::Yes)
    .max_crashes(1)
    .property(Expectation::Always, "name", |model, state| bool)
    .record_msg_out(fn(&C, &H, Envelope<&Msg>) -> Option<H>)
    .record_msg_in(fn(&C, &H, Envelope<&Msg>) -> Option<H>)
    .within_boundary(fn(&C, &ActorModelState<A, H>) -> bool)

state.actor_states   // Vec<Arc<A::State>>, by actor index
state.network        // Network<Msg>: iter_deliverable(), iter_all(), len()
state.history        // H
state.crashed        // Vec<bool>
state.timers_set; state.random_choices; state.actor_storages

ActorModelAction::Deliver { src, dst, msg } | Drop(Envelope) | Timeout(Id, Timer)
    | Crash(Id) | Recover(Id) | SelectRandom { actor, key, random }
```

## Networks

```rust
Network::new_unordered_duplicating([])     // default; messages redeliverable forever
Network::new_unordered_nonduplicating([])  // each send delivered at most once
Network::new_ordered([])                   // FIFO per (src, dst)
"ordered".parse::<Network<Msg>>()          // names from Network::<Msg>::names()
```

## Semantics and history

```rust
trait SequentialSpec { type Op; type Ret: PartialEq; fn invoke(&mut self, op: &Self::Op) -> Self::Ret; }
trait ConsistencyTester<T, RefObj> {
    fn on_invoke(&mut self, thread_id: T, op: RefObj::Op) -> Result<&mut Self, String>;
    fn on_return(&mut self, thread_id: T, ret: RefObj::Ret) -> Result<&mut Self, String>;
    fn is_consistent(&self) -> bool;
}
LinearizabilityTester::new(Register('?'))          // .serialized_history() -> Option<Vec<(Op, Ret)>>
SequentialConsistencyTester::new(Register('?'))
RegisterOp::Write(v) | RegisterOp::Read;  RegisterRet::WriteOk | RegisterRet::ReadOk(v)
semantics::vec::{VecOp::Push(v) | Pop | Len, VecRet::PushOk | PopOk(Option<v>) | LenOk(n)}

RegisterMsg::<RequestId, Value, Internal>::{Internal(m), Put(id, v), Get(id), PutOk(id), GetOk(id, v)}
RegisterActor::Server(actor); RegisterActor::Client { put_count, server_count }   // add servers first
.record_msg_out(RegisterMsg::record_invocations).record_msg_in(RegisterMsg::record_returns)
```

## Symmetry

```rust
impl Representative for State { fn representative(&self) -> Self { .. } }
let plan = RewritePlan::from_values_to_sort(&state.per_entity_vec);
plan.reindex(&other_per_entity_vec);   // permute a Vec indexed by entity
plan.rewrite(&entity_index);           // map a stored index
impl<T> Rewrite<T> for MyEnum { fn rewrite<S>(&self, _: &RewritePlan<T, S>) -> Self { self.clone() } }
```

## Running actors

```rust
stateright::actor::spawn(
    serde_json::to_vec, |b| serde_json::from_slice(b),   // message codec
    serde_json::to_vec, |b| serde_json::from_slice(b),   // storage codec
    vec![(id, actor)],
)   // blocks; Result<(), Box<dyn Any + Send>>
stateright::actor::ordered_reliable_link::ActorWrapper::with_default_timeout(actor)
```

## Old patterns
Actors written for releases before 0.31: before 0.31, `Actor` had no `Random` or `Storage` types, `on_start` took no `storage` argument, and there was no `on_random`. Code from older blog posts and answers fails to compile against 0.31 for that reason. Add `type Random = (); type Storage = ();` and the `_storage: &Option<Self::Storage>` parameter. Recovery, storage, and `choose_random` arrived in 0.31. Crashes (`max_crashes`) arrived in 0.30.0, and the simulation checker, `timeout`, and `finish_when` in 0.30.1 and 0.30.2.
