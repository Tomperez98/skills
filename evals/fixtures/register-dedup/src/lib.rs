//! Model of our single-copy register server: clients Put and Get over a
//! network that may redeliver messages. A Put that arrives again must be
//! acknowledged again but applied once, so the register stays linearizable.

use serde::{Deserialize, Serialize};
use stateright::Expectation;
use stateright::actor::register::{RegisterActor, RegisterMsg, RegisterMsg::*};
use stateright::actor::{Actor, ActorModel, Id, Network, Out};
use stateright::semantics::LinearizabilityTester;
use stateright::semantics::register::Register;
use std::borrow::Cow;
use std::collections::BTreeSet;

pub type RequestId = u64;
pub type Value = char;

/// Server-to-server messages. A single server has none; a replicated
/// protocol puts its messages here.
#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize, Deserialize)]
pub enum Internal {}

pub type Msg = RegisterMsg<RequestId, Value, Internal>;

/// Immutable configuration. Everything that changes lives in `ServerState`.
#[derive(Clone)]
pub struct RegisterServer {
    /// `false` builds the known-broken variant that the mutant test checks.
    pub dedup: bool,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct ServerState {
    value: Value,
    /// Request ids of the Puts already applied.
    seen: BTreeSet<RequestId>,
}

impl Actor for RegisterServer {
    type Msg = Msg;
    type State = ServerState;
    type Timer = ();
    type Random = ();
    type Storage = ();

    fn on_start(
        &self,
        _id: Id,
        _storage: &Option<Self::Storage>,
        _o: &mut Out<Self>,
    ) -> Self::State {
        ServerState {
            value: Value::default(),
            seen: BTreeSet::new(),
        }
    }

    fn on_msg(
        &self,
        _id: Id,
        state: &mut Cow<Self::State>,
        src: Id,
        msg: Self::Msg,
        o: &mut Out<Self>,
    ) {
        match msg {
            Put(req_id, value) => {
                // A redelivered Put is acknowledged again but not reapplied.
                if !self.dedup || !state.seen.contains(&req_id) {
                    let state = state.to_mut(); // to_mut() only on a real change
                    state.value = value;
                    state.seen.insert(req_id);
                }
                o.send(src, PutOk(req_id));
            }
            Get(req_id) => o.send(src, GetOk(req_id, state.value)),
            _ => {}
        }
    }
}

/// Every knob that sizes the state space, so tests, Explorer, and larger
/// runs all build the same model.
#[derive(Clone)]
pub struct ModelCfg {
    pub client_count: usize,
    /// Writes per client before its final read.
    pub put_count: usize,
    pub dedup: bool,
    pub network: Network<Msg>,
}

impl ModelCfg {
    pub fn into_model(
        self,
    ) -> ActorModel<RegisterActor<RegisterServer>, Self, LinearizabilityTester<Id, Register<Value>>>
    {
        ActorModel::new(
            self.clone(),
            LinearizabilityTester::new(Register(Value::default())),
        )
        // Servers first: RegisterActor clients address servers by index.
        .actor(RegisterActor::Server(RegisterServer { dedup: self.dedup }))
        .actors((0..self.client_count).map(|_| RegisterActor::Client {
            put_count: self.put_count,
            server_count: 1,
        }))
        .init_network(self.network)
        .property(Expectation::Always, "linearizable", |_, state| {
            state.history.serialized_history().is_some()
        })
        // Proves reads see writes, so "linearizable" can't pass vacuously.
        .property(
            Expectation::Sometimes,
            "get observes a write",
            |_, state| {
                state
                    .network
                    .iter_deliverable()
                    .any(|env| matches!(env.msg, GetOk(_, v) if *v != Value::default()))
            },
        )
        .record_msg_out(RegisterMsg::record_invocations)
        .record_msg_in(RegisterMsg::record_returns)
    }
}

/// What one checker run found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outcome {
    pub unique_state_count: usize,
    /// Names of the properties with a discovery: a counterexample for an
    /// `always`, an example for a `sometimes`.
    pub discoveries: BTreeSet<&'static str>,
}

/// Checks the model exhaustively.
pub fn check(cfg: &ModelCfg) -> Outcome {
    use stateright::{Checker, Model};
    let checker = cfg.clone().into_model().checker().spawn_dfs().join();
    Outcome {
        unique_state_count: checker.unique_state_count(),
        discoveries: checker.discoveries().into_keys().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(client_count: usize, put_count: usize, dedup: bool) -> ModelCfg {
        // The deployed transport may redeliver, so check the duplicating network.
        ModelCfg {
            client_count,
            put_count,
            dedup,
            network: Network::new_unordered_duplicating([]),
        }
    }

    #[test]
    fn linearizable_despite_redelivery() {
        let outcome = check(&cfg(2, 2, true));
        assert!(!outcome.discoveries.contains("linearizable"));
        assert!(outcome.discoveries.contains("get observes a write"));
    }

    #[test]
    fn mutant_without_dedup_is_caught() {
        let outcome = check(&cfg(1, 2, false));
        assert!(outcome.discoveries.contains("linearizable"));
    }
}
