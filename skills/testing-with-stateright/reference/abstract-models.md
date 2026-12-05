# Abstract models

How to implement `Model` directly for thread interleavings, algorithms, and designs that aren't Stateright actors.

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
- `next_state(&self, state, action) -> Option<State>`: apply one step. Returning `None` discards the step. That also works as a guard when checking the guard needs most of the transition's work, but guards in `actions` keep Explorer's list of enabled steps honest.
- Optional: `properties`, `within_boundary`, `format_action`, `format_step`, `as_svg`.

The order of `init_states` and `actions` must be deterministic for a given state. Paths are rebuilt from action indices, so an order that changes between calls breaks counterexample replay. Iterate over `Vec`, `BTreeMap`, or ranges, never over `std` hash collections.

The model struct holds parameters (thread count, values, flags for mutants). The state type holds everything that changes, and needs `Clone + Debug + Hash + Eq` to be checked.

## A worked example: a lock
Two threads take a lock by reading a flag and then setting it, as two separate steps. The checker finds the race in four steps. Making acquisition one atomic step fixes it.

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
- One step is one atomic action of the real system: one load or store, one compare-and-swap, one message handled, one transaction committed. Merging two real steps into one hides every race between them. Splitting computation that no other thread can observe only adds states.
- Each thread (or node) acts only on its own variables and on shared state it would really read at that point. A guard that peeks at another thread's local variables gives the model knowledge the code doesn't have, and hides bugs.
- Model each thread with a program counter (`Pc`) and its locals. The program counter makes "which line runs next" part of the state, which is how interleavings become explicit.
- A design written in another language is modeled the same way. Name the steps after the functions or messages in the real code, so a counterexample reads as a trace of the system (see [existing-systems.md](existing-systems.md)).

## Bounding the space
- Bound growth in the model's parameters first: a number of operations per thread, a maximum term, a small value domain (`'A'..='C'`, not `u32`).
- `within_boundary(&self, state) -> bool` drops states outside the region you want to check. Those states are never evaluated or expanded, and a state whose successors are all outside the boundary counts as terminal for `eventually` properties. It is the tool for models with an unbounded counter, such as a term that grows with each election.
- Report the boundary as part of what was checked: "every interleaving with terms up to 3", not "the election is safe".

## Symmetry reduction
When some entities are interchangeable (identical threads, resource managers, replicas), states that differ only by a permutation of them behave the same. Implement `Representative` to map each state to one canonical member of its class, and call `.symmetry()` on the checker:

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
- Run it with `spawn_dfs()` or `spawn_simulation(..)`. `spawn_bfs()` ignores it.
- Every field that refers to an entity by index must be rewritten with the same permutation. For indices stored inside other values (a message `Prepared { rm }`, a `tm_prepared: Vec<bool>`), build a plan with `RewritePlan::from_values_to_sort(&state.rm_state)`, then use `plan.reindex(&vec)` for per-entity vectors and `plan.rewrite(&index)` for stored indices. The two-phase-commit example shows the full pattern. A field left unrewritten makes the reduction unsound, and the checker silently skips real states.
- On an `ActorModel`, `.symmetry()` permutes all actors by sorting their states. That is sound only when every actor is the same role with equivalent configuration, because the actor values (peer lists, roles) are not permuted along with their states. It also requires `Ord + Rewrite<Id>` on the actor state, and `Rewrite<Id>` on the messages, `Random`, `Storage`, and the history. Timers are permuted with their actor but not rewritten, so a timer value holding an `Id` keeps pointing at the old actor.
- Confirm the reduction preserved results: the same properties hold with and without it on a small config, and only `unique_state_count` drops.

## Readable output
- Implement `format_action` to print steps in the domain's words in reports and in Explorer.
- `format_step(state, action)` describes a transition for Explorer.
- `as_svg(path)` returns a diagram for Explorer. `ActorModel` already draws sequence diagrams.
