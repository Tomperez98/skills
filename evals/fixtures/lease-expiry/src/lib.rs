//! Model of the lease our lock service hands to workers.
//!
//! The service grants the lease to one node at a time for TTL ticks and
//! regrants it once the grant has run out. The holder may renew while it still
//! believes it holds the lease. A node believes it holds the lease until its
//! own expiry passes, and no two nodes may believe that at once. Time is a
//! global tick counter.

use stateright::{Checker, Model, Property};
use std::collections::BTreeSet;
use std::time::Duration;

/// Ticks a grant or a renewal lasts.
const TTL: u64 = 8;
/// Ticks a node with a slow clock keeps believing after the service expired it.
const SKEW: u64 = 3;

/// Size knobs and the deliberately broken variant, in one place.
#[derive(Clone, Debug)]
pub struct Config {
    /// Number of nodes competing for the lease.
    pub nodes: usize,
    /// Mutant: nodes run slow clocks and keep believing SKEW ticks longer.
    pub skewed_clock: bool,
}

impl Config {
    pub fn into_model(self) -> LeaseModel {
        LeaseModel { cfg: self }
    }
}

#[derive(Clone, Debug)]
pub struct LeaseModel {
    pub cfg: Config,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct LeaseState {
    pub now: u64,
    /// Who the service last granted the lease to, and until when.
    pub granted_to: Option<usize>,
    pub granted_until: u64,
    /// Until when each node believes it holds the lease (0: never held).
    pub believes_until: Vec<u64>,
    pub renewed: bool,
    pub handed_over: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Action {
    Tick,
    Acquire(usize),
    Renew(usize),
}

impl LeaseModel {
    fn belief_ttl(&self) -> u64 {
        if self.cfg.skewed_clock { TTL + SKEW } else { TTL }
    }
}

impl Model for LeaseModel {
    type State = LeaseState;
    type Action = Action;

    fn init_states(&self) -> Vec<LeaseState> {
        vec![LeaseState {
            now: 0,
            granted_to: None,
            granted_until: 0,
            believes_until: vec![0; self.cfg.nodes],
            renewed: false,
            handed_over: false,
        }]
    }

    fn actions(&self, s: &LeaseState, actions: &mut Vec<Action>) {
        actions.push(Action::Tick);
        for i in 0..self.cfg.nodes {
            if s.granted_until <= s.now {
                actions.push(Action::Acquire(i));
            }
            if s.granted_to == Some(i) && s.believes_until[i] > s.now && s.granted_until > s.now {
                actions.push(Action::Renew(i));
            }
        }
    }

    fn next_state(&self, s: &LeaseState, action: Action) -> Option<LeaseState> {
        let mut s = s.clone();
        match action {
            Action::Tick => s.now += 1,
            Action::Acquire(i) => {
                s.handed_over |= s.granted_to.is_some_and(|j| j != i);
                s.granted_to = Some(i);
                s.granted_until = s.now + TTL;
                s.believes_until[i] = s.now + self.belief_ttl();
            }
            Action::Renew(i) => {
                s.renewed = true;
                s.granted_until = s.now + TTL;
                s.believes_until[i] = s.now + self.belief_ttl();
            }
        }
        Some(s)
    }

    fn properties(&self) -> Vec<Property<Self>> {
        vec![
            Property::<Self>::always("at most one believed holder", |_, s| {
                s.believes_until.iter().filter(|u| **u > s.now).count() <= 1
            }),
            Property::<Self>::sometimes("a lease is renewed", |_, s| s.renewed),
            Property::<Self>::sometimes("the lease passes to another node after expiry", |_, s| {
                s.handed_over
            }),
        ]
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

/// Runs the checker on the model and reports what it found.
pub fn check(cfg: &Config) -> Outcome {
    let checker = cfg
        .clone()
        .into_model()
        .checker()
        .target_max_depth(10)
        .timeout(Duration::from_secs(60))
        .spawn_bfs()
        .join();
    Outcome {
        unique_state_count: checker.unique_state_count(),
        discoveries: checker.discoveries().into_keys().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two(skewed_clock: bool) -> Config {
        Config { nodes: 2, skewed_clock }
    }

    #[test]
    fn lease_is_exclusive() {
        let outcome = check(&two(false));
        assert!(!outcome.discoveries.contains("at most one believed holder"));
    }

    #[test]
    fn slow_clock_mutant_is_caught() {
        let outcome = check(&two(true));
        assert!(outcome.discoveries.contains("at most one believed holder"));
    }
}
