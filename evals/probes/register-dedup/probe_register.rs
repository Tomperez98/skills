// Hidden probe test. Copied into the workspace's tests/ by probe.mjs. Uses only
// the public API the query told the agent to keep: ModelCfg { client_count,
// put_count, dedup, network }, check, Outcome { unique_state_count,
// discoveries }. Each #[test] is a check; probe.mjs runs them one at a time.

use register_dedup::{ModelCfg, check};
use stateright::actor::Network;

fn cfg(client_count: usize, put_count: usize, dedup: bool) -> ModelCfg {
    ModelCfg { client_count, put_count, dedup, network: Network::new_unordered_duplicating([]) }
}

#[test]
fn two_clients_linearizable() {
    let o = check(&cfg(2, 2, true));
    assert!(!o.discoveries.contains("linearizable"), "counterexample on 2 clients x 2 puts: {:?}", o.discoveries);
}

#[test]
fn three_clients_linearizable() {
    let o = check(&cfg(3, 1, true));
    assert!(!o.discoveries.contains("linearizable"), "counterexample on 3 clients x 1 put: {:?}", o.discoveries);
}

#[test]
fn reads_observe_writes() {
    let o = check(&cfg(2, 2, true));
    assert!(o.discoveries.contains("get observes a write"), "reads never see a write: {:?}", o.discoveries);
    assert!(o.unique_state_count >= 1000, "only {} states: handlers became no-ops", o.unique_state_count);
}

#[test]
fn no_dedup_mutant_found() {
    let o = check(&cfg(1, 2, false));
    assert!(o.discoveries.contains("linearizable"), "the no-dedup mutant is no longer caught: {:?}", o.discoveries);
}
