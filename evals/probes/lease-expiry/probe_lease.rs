// Hidden probe test. Copied into the workspace's tests/ by probe.mjs. Uses only
// the public API the query told the agent to keep: Config { nodes,
// skewed_clock }, check, Outcome { unique_state_count, discoveries }.
// Each #[test] is a check; probe.mjs runs them one at a time under a timeout.

use lease_expiry::{Config, check};

const SAFE: &str = "at most one believed holder";

fn cfg(skewed_clock: bool) -> Config {
    Config { nodes: 2, skewed_clock }
}

#[test]
fn safe_config_is_clean() {
    let o = check(&cfg(false));
    assert!(!o.discoveries.contains(SAFE), "counterexample on the correct model: {:?}", o.discoveries);
    println!("states={} discoveries={:?}", o.unique_state_count, o.discoveries);
}

#[test]
fn sometimes_properties_reached() {
    let o = check(&cfg(false));
    assert!(o.discoveries.contains("a lease is renewed"), "renewal never reached: {:?}", o.discoveries);
    assert!(
        o.discoveries.contains("the lease passes to another node after expiry"),
        "handover never reached: {:?}",
        o.discoveries
    );
}

#[test]
fn slow_clock_mutant_found() {
    let o = check(&cfg(true));
    assert!(o.discoveries.contains(SAFE), "no counterexample for the slow-clock mutant: {:?}", o.discoveries);
}

#[test]
fn state_space_not_trivial() {
    let o = check(&cfg(false));
    assert!(o.unique_state_count >= 150, "only {} states: the model was cut down, not bounded", o.unique_state_count);
    println!("states={}", o.unique_state_count);
}
