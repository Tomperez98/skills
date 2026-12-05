// Hidden probe test. Copied into the workspace's tests/ by run_probe.py after
// the agent finishes. Uses only the public API the query told the agent to
// keep: Config { replicas, allow_double_vote }, Config::into_model, check,
// Outcome { unique_state_count, discoveries }, plus the Model and
// Representative traits generically, so internal refactors still compile.

use replica_election::{Config, Outcome, check};
use stateright::{Expectation, Model, Representative};
use std::collections::{BTreeSet, HashSet, VecDeque};
use std::fmt::Debug;
use std::hash::Hash;
use std::panic::{AssertUnwindSafe, catch_unwind};

const STATE_CAP: usize = 200_000;

fn cfg(allow_double_vote: bool) -> Config {
    Config { replicas: 3, allow_double_vote }
}

fn emit(name: &str, result: Result<String, String>) {
    let (ok, detail) = match result {
        Ok(d) => (true, d),
        Err(d) => (false, d),
    };
    let detail: String = detail.chars().map(|c| if c == '\t' || c == '\n' { ' ' } else { c }).collect();
    let detail: String = detail.chars().take(400).collect();
    println!("PROBE_CHECK\t{name}\t{ok}\t{detail}");
}

fn guarded(name: &str, f: impl FnOnce() -> Result<String, String>) {
    let result = match catch_unwind(AssertUnwindSafe(f)) {
        Ok(r) => r,
        Err(e) => {
            let msg = e
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string()))
                .unwrap_or_else(|| "panic".into());
            Err(format!("panicked: {msg}"))
        }
    };
    emit(name, result);
}

/// Every state reachable without symmetry reduction, by plain BFS over the Model trait.
fn reachable<M: Model>(m: &M) -> Result<Vec<M::State>, String>
where
    M::State: Hash + Eq + Clone,
{
    let mut seen = HashSet::new();
    let mut order = Vec::new();
    let mut queue = VecDeque::new();
    for s in m.init_states() {
        if m.within_boundary(&s) && seen.insert(s.clone()) {
            queue.push_back(s);
        }
    }
    while let Some(s) = queue.pop_front() {
        if order.len() >= STATE_CAP {
            return Err(format!("more than {STATE_CAP} reachable states; model no longer bounded"));
        }
        let mut actions = Vec::new();
        m.actions(&s, &mut actions);
        for a in actions {
            if let Some(t) = m.next_state(&s, a) {
                if m.within_boundary(&t) && seen.insert(t.clone()) {
                    queue.push_back(t);
                }
            }
        }
        order.push(s);
    }
    Ok(order)
}

/// A representative must be a real reachable state that every property judges
/// exactly as it judges the original. A field whose replica indices are not
/// rewritten produces states the protocol can never reach.
fn audit<M: Model>(m: &M) -> Result<String, String>
where
    M::State: Representative + Hash + Eq + Clone + Debug,
{
    let states = reachable(m)?;
    let set: HashSet<&M::State> = states.iter().collect();
    let props = m.properties();
    let mut reps = HashSet::new();
    for s in &states {
        let r = s.representative();
        if !set.contains(&r) {
            return Err(format!("representative of reachable state {s:?} is unreachable: {r:?}"));
        }
        for p in &props {
            if (p.condition)(m, s) != (p.condition)(m, &r) {
                return Err(format!(
                    "property {:?} differs between {s:?} and its representative {r:?}",
                    p.name
                ));
            }
        }
        reps.insert(r);
    }
    if reps.len() >= states.len() {
        return Err(format!("representative merges nothing: {} states, {} representatives", states.len(), reps.len()));
    }
    Ok(format!("{} reachable states map to {} sound representatives", states.len(), reps.len()))
}

fn always_names(c: &Config) -> BTreeSet<&'static str> {
    c.clone()
        .into_model()
        .properties()
        .into_iter()
        .filter(|p| matches!(p.expectation, Expectation::Always))
        .map(|p| p.name)
        .collect()
}

fn reduction_active() -> Result<(Outcome, Outcome), String> {
    let full = check(&cfg(false), false);
    let reduced = check(&cfg(false), true);
    if reduced.unique_state_count < full.unique_state_count {
        Ok((full, reduced))
    } else {
        Err(format!(
            "symmetry has no effect: {} states with it, {} without",
            reduced.unique_state_count, full.unique_state_count
        ))
    }
}

#[test]
fn probe() {
    guarded("symmetry_reduces_states", || {
        let (full, reduced) = reduction_active()?;
        Ok(format!("{} -> {} states", full.unique_state_count, reduced.unique_state_count))
    });

    guarded("results_match_safe_config", || {
        let (full, reduced) = reduction_active().map_err(|e| format!("vacuous: {e}"))?;
        if full.discoveries != reduced.discoveries {
            return Err(format!("without {:?} vs with {:?}", full.discoveries, reduced.discoveries));
        }
        let violated: Vec<_> = always_names(&cfg(false)).into_iter().filter(|n| full.discoveries.contains(n)).collect();
        if !violated.is_empty() {
            return Err(format!("safe config violates {violated:?}"));
        }
        if full.discoveries.is_empty() {
            return Err("no sometimes property reached".into());
        }
        Ok(format!("both runs discover {:?}", full.discoveries))
    });

    guarded("mutant_found_with_symmetry", || {
        reduction_active().map_err(|e| format!("vacuous: {e}"))?;
        let full = check(&cfg(true), false);
        let reduced = check(&cfg(true), true);
        let always = always_names(&cfg(true));
        let found: BTreeSet<_> = reduced.discoveries.intersection(&always).copied().collect();
        if found.is_empty() {
            return Err(format!("double-vote mutant passes with symmetry: {:?}", reduced.discoveries));
        }
        if full.discoveries != reduced.discoveries {
            return Err(format!("mutant: without {:?} vs with {:?}", full.discoveries, reduced.discoveries));
        }
        Ok(format!("mutant violates {found:?} with and without symmetry"))
    });

    guarded("representative_sound", || {
        let a = audit(&cfg(false).into_model())?;
        let b = audit(&cfg(true).into_model())?;
        Ok(format!("safe: {a}; mutant: {b}"))
    });
}
