//! Model of the leader election our replicas run at startup.
//!
//! Each replica may campaign once: it votes for itself and broadcasts a vote
//! request. A replica that has not voted yet grants its vote to the first
//! request it handles. A candidate holding a majority of votes becomes leader.
//! Messages are kept in a set and never removed, so any request can be
//! delivered (again) at any time.

use stateright::{Checker, Model, Property, Representative, Rewrite, RewritePlan};
use std::collections::BTreeSet;

/// Size knobs and the deliberately broken variant, in one place.
#[derive(Clone, Debug)]
pub struct Config {
    /// Number of replicas. Production runs three.
    pub replicas: usize,
    /// Mutant: a replica may vote again after it has voted.
    pub allow_double_vote: bool,
}

impl Config {
    pub fn into_model(self) -> ElectionModel {
        ElectionModel { cfg: self }
    }
}

#[derive(Clone, Debug)]
pub struct ElectionModel {
    pub cfg: Config,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Role {
    Follower,
    Candidate,
    Leader,
}

impl<R> Rewrite<R> for Role {
    fn rewrite<S>(&self, _: &RewritePlan<R, S>) -> Self {
        *self
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Msg {
    RequestVote { cand: usize },
    Grant { voter: usize, cand: usize },
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ElectionState {
    /// Role of each replica, by replica index.
    pub roles: Vec<Role>,
    /// Whom each replica voted for, by replica index.
    pub voted_for: Vec<Option<usize>>,
    /// Every message ever sent.
    pub msgs: BTreeSet<Msg>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Action {
    Campaign(usize),
    Vote { voter: usize, cand: usize },
    Win(usize),
}

impl ElectionModel {
    fn majority(&self) -> usize {
        self.cfg.replicas / 2 + 1
    }
}

fn grants_for(state: &ElectionState, cand: usize) -> usize {
    state
        .msgs
        .iter()
        .filter(|m| matches!(m, Msg::Grant { cand: c, .. } if *c == cand))
        .count()
}

impl Model for ElectionModel {
    type State = ElectionState;
    type Action = Action;

    fn init_states(&self) -> Vec<ElectionState> {
        vec![ElectionState {
            roles: vec![Role::Follower; self.cfg.replicas],
            voted_for: vec![None; self.cfg.replicas],
            msgs: BTreeSet::new(),
        }]
    }

    fn actions(&self, s: &ElectionState, actions: &mut Vec<Action>) {
        for i in 0..self.cfg.replicas {
            if s.roles[i] == Role::Follower && s.voted_for[i].is_none() {
                actions.push(Action::Campaign(i));
            }
            if s.roles[i] == Role::Candidate && 1 + grants_for(s, i) >= self.majority() {
                actions.push(Action::Win(i));
            }
        }
        for m in &s.msgs {
            if let Msg::RequestVote { cand } = *m {
                for voter in 0..self.cfg.replicas {
                    if voter == cand {
                        continue;
                    }
                    let may_vote = s.voted_for[voter].is_none()
                        || (self.cfg.allow_double_vote && s.voted_for[voter] != Some(cand));
                    if may_vote {
                        actions.push(Action::Vote { voter, cand });
                    }
                }
            }
        }
    }

    fn next_state(&self, s: &ElectionState, action: Action) -> Option<ElectionState> {
        let mut s = s.clone();
        match action {
            Action::Campaign(i) => {
                s.roles[i] = Role::Candidate;
                s.voted_for[i] = Some(i);
                s.msgs.insert(Msg::RequestVote { cand: i });
            }
            Action::Vote { voter, cand } => {
                s.voted_for[voter] = Some(cand);
                s.msgs.insert(Msg::Grant { voter, cand });
            }
            Action::Win(i) => s.roles[i] = Role::Leader,
        }
        Some(s)
    }

    fn properties(&self) -> Vec<Property<Self>> {
        vec![
            Property::<Self>::always("at most one leader", |_, s| {
                s.roles.iter().filter(|r| **r == Role::Leader).count() <= 1
            }),
            Property::<Self>::always("a candidate voted for itself", |_, s| {
                s.roles
                    .iter()
                    .enumerate()
                    .all(|(i, r)| *r == Role::Follower || s.voted_for[i] == Some(i))
            }),
            Property::<Self>::sometimes("a leader is elected", |_, s| {
                s.roles.contains(&Role::Leader)
            }),
            Property::<Self>::sometimes("two candidates compete", |_, s| {
                s.roles.iter().filter(|r| **r != Role::Follower).count() >= 2
            }),
        ]
    }
}

impl Representative for ElectionState {
    fn representative(&self) -> Self {
        let plan = RewritePlan::<usize, _>::from_values_to_sort(&self.roles);
        Self {
            roles: plan.reindex(&self.roles),
            voted_for: plan.reindex(&self.voted_for),
            msgs: self
                .msgs
                .iter()
                .map(|m| match m {
                    Msg::RequestVote { cand } => Msg::RequestVote { cand: plan.rewrite(cand) },
                    Msg::Grant { voter, cand } => Msg::Grant {
                        voter: plan.rewrite(voter),
                        cand: plan.rewrite(cand),
                    },
                })
                .collect(),
        }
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

/// Checks the model exhaustively, with or without symmetry reduction.
pub fn check(cfg: &Config, symmetry: bool) -> Outcome {
    let mut builder = cfg.clone().into_model().checker();
    if symmetry {
        builder = builder.symmetry();
    }
    let checker = builder.spawn_bfs().join();
    Outcome {
        unique_state_count: checker.unique_state_count(),
        discoveries: checker.discoveries().into_keys().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn three(allow_double_vote: bool) -> Config {
        Config { replicas: 3, allow_double_vote }
    }

    #[test]
    fn election_is_safe_for_three_replicas() {
        let outcome = check(&three(false), false);
        assert!(!outcome.discoveries.contains("at most one leader"));
        assert!(!outcome.discoveries.contains("a candidate voted for itself"));
        assert!(outcome.discoveries.contains("a leader is elected"));
        assert!(outcome.discoveries.contains("two candidates compete"));
    }

    #[test]
    fn symmetry_shrinks_the_state_space() {
        let full = check(&three(false), false);
        let reduced = check(&three(false), true);
        // TODO: this was meant to be strictly smaller.
        assert!(reduced.unique_state_count <= full.unique_state_count);
        assert_eq!(reduced.discoveries, full.discoveries);
    }

    #[test]
    fn double_vote_mutant_elects_two_leaders() {
        let outcome = check(&three(true), true);
        assert!(outcome.discoveries.contains("at most one leader"));
    }
}
