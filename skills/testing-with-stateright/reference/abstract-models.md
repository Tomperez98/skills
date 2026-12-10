# Abstract models

## Contents
- [The trait](#the-trait)
- [A worked example: a lock](#a-worked-example-a-lock)
- [Choosing the steps](#choosing-the-steps)
- [Bounding the space](#bounding-the-space)
- [Symmetry reduction](#symmetry-reduction)
- [Readable output](#readable-output)

## The trait
`Model` has two associated types and three required methods:
- `init_states(&self) -> Vec<State>`: every starting state. Several entries sweep a parameter in one run, such as each initial balance.
- `actions(&self, state, &mut Vec<Action>)`: push each step enabled in `state`. Guards belong here, so a disabled step is never pushed.
- `next_state(&self, state, action) -> Option<State>`: apply one step. `None` discards it, which works as a guard when checking it needs most of the transition's work. Prefer guards in `actions`: they keep Explorer's list of enabled steps honest.
- Optional: `properties`, `within_boundary`, `format_action`, `format_step`, `as_svg`.

The order of `init_states` and `actions` must be deterministic for a given state: paths are rebuilt from action indices, so a changing order breaks counterexample replay. Iterate over `Vec`, `BTreeMap`, or ranges, never `std` hash collections.

The model struct holds parameters (thread count, values, mutant flags). The state type holds everything that changes and needs `Clone + Debug + Hash + Eq`.

## A worked example: a lock
Two threads read a lock flag, then set it, as two separate steps. The checker finds the race in four steps; one atomic acquire step fixes it.

```rust
use stateright::*;

#[derive(Clone, Debug, Hash, PartialEq, Eq, PartialOrd, Ord)]
enum Pc { Idle, Checked, Critical, Done }

#[derive(Clone, Debug, Hash, PartialEq, Eq)]
struct LockState { locked: bool, pcs: Vec<Pc> }

#[derive(Clone, Debug, PartialEq)]
enum Step { Check(usize), Acquire(usize), Release(usize) }

struct SpinLock { threads: usize, atomic_acquire: bool }

impl Model for SpinLock {
    type State = LockState;
    type Action = Step;

    fn init_states(&self) -> Vec<LockState> {
        vec![LockState { locked: false, pcs: vec![Pc::Idle; self.threads] }]
    }

    fn actions(&self, s: &LockState, out: &mut Vec<Step>) {
        for (t, pc) in s.pcs.iter().enumerate() {
            match pc {
                Pc::Idle if !s.locked => out.push(Step::Check(t)),
                Pc::Checked => out.push(Step::Acquire(t)),
                Pc::Critical => out.push(Step::Release(t)),
                _ => {}
            }
        }
    }

    fn next_state(&self, s: &LockState, step: Step) -> Option<LockState> {
        let mut s = s.clone();
        match step {
            Step::Check(t) if self.atomic_acquire => { s.locked = true; s.pcs[t] = Pc::Critical; }
            Step::Check(t) => s.pcs[t] = Pc::Checked, // the read; the write is a separate step
            Step::Acquire(t) => { s.locked = true; s.pcs[t] = Pc::Critical; }
            Step::Release(t) => { s.locked = false; s.pcs[t] = Pc::Done; }
        }
        Some(s)
    }

    fn properties(&self) -> Vec<Property<Self>> {
        vec![
            Property::<Self>::always("mutual exclusion", |_, s| {
                s.pcs.iter().filter(|pc| **pc == Pc::Critical).count() <= 1
            }),
            Property::<Self>::sometimes("a thread enters", |_, s| s.pcs.contains(&Pc::Critical)),
        ]
    }
}
```

`SpinLock { threads: 2, atomic_acquire: false }.checker().spawn_bfs().join()` discovers `[Check(0), Check(1), Acquire(0), Acquire(1)]` for "mutual exclusion". With `atomic_acquire: true` and three threads, `assert_properties()` passes over 20 states. Write `Property::<Self>::always`: without the type, the closure's argument types can't be inferred.

## Choosing the steps
- One step is one atomic action of the real system: one load or store, one compare-and-swap, one message handled, one transaction committed. Merging two real steps hides every race between them. Splitting computation no other thread can observe only adds states.
- Each thread (or node) acts only on its own variables and on shared state it would really read at that point. A guard that peeks at another thread's locals gives the model knowledge the code doesn't have, and hides bugs.
- Model each thread with a program counter (`Pc`) and its locals, so "which line runs next" is part of the state.
- Model a design in another language the same way, naming steps after the real functions or messages so a counterexample reads as a trace of the system (see [existing-systems.md](existing-systems.md)).

## Bounding the space
- Bound growth in the model's parameters first: a number of operations per thread, a maximum term, a small value domain (`'A'..='C'`, not `u32`).
- State size multiplies peak memory: every visited state is stored and hashed. Keep payloads (messages, transcripts, blobs) out of state; store ids or summaries instead. See [checking.md#memory](checking.md#memory).
- `within_boundary(&self, state) -> bool` drops states outside the region to check: they are never evaluated or expanded, and a state whose successors are all outside counts as terminal for `eventually`. Use it for an unbounded counter, such as a term that grows with each election.
- Report the boundary as part of what was checked: "every interleaving with terms up to 3", not "the election is safe".

## Symmetry reduction
When entities are interchangeable (identical threads, resource managers, replicas), states that differ only by permuting them behave the same. Implement `Representative` to map each state to one canonical member of its class, and call `.symmetry()` on the checker:

```rust
impl Representative for LockState {
    fn representative(&self) -> Self {
        let mut pcs = self.pcs.clone();
        pcs.sort();
        Self { locked: self.locked, pcs }
    }
}
```

With three threads, this reduces the lock model from 20 states to 7.
- Run it with `spawn_dfs()` or `spawn_simulation(..)`. `spawn_bfs()`, `spawn_on_demand()`, and Explorer ignore it silently: if `unique_state_count` doesn't drop after adding `.symmetry()`, check the spawn call first.
- Every field that refers to an entity by index must be rewritten with the same permutation. For indices stored inside other values (a message `Prepared { rm }`, a `tm_prepared: Vec<bool>`), build a plan with `RewritePlan::from_values_to_sort(&state.rm_state)`, then use `plan.reindex(&vec)` for per-entity vectors and `plan.rewrite(&index)` for stored indices. The two-phase-commit example shows the full pattern. A field left unrewritten makes the reduction unsound: the checker silently skips real states.
- On an `ActorModel`, `.symmetry()` permutes all actors by sorting their states. That is sound only when every actor is the same role with equivalent configuration, because the actor values (peer lists, roles) are not permuted along with their states. It also requires `Ord + Rewrite<Id>` on the actor state, and `Rewrite<Id>` on the messages, `Random`, `Storage`, and the history. Timers are permuted with their actor but not rewritten, so a timer value holding an `Id` keeps pointing at the old actor.
- Confirm the reduction preserved results: the same properties hold with and without it on a small config, and only `unique_state_count` drops.

## Readable output
Implement `format_action` to print steps in the domain's words in reports and Explorer. For Explorer only: `format_step(state, action)` describes a transition, and `as_svg(path)` returns a diagram (`ActorModel` already draws sequence diagrams).
