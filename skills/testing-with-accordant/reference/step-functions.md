# Step Functions

Adapted from the Accordant docs page [concepts/step-functions-and-async.md](https://github.com/microsoft/accordant/blob/main/docs/concepts/step-functions-and-async.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [The concept](#the-concept)
- [TerminatingStepFunction](#terminatingstepfunction)
- [Non-terminating step functions](#non-terminating-step-functions)
- [When to use what](#when-to-use-what)

Read [async-operations.md](async-operations.md) first: `.Triggers(AsyncOperation.Create(...))`, polling, and liveness live there. This file covers the mechanism underneath, for custom logic, several cooperating step functions, or background processes that never finish. Polling walkthrough: [Tutorial 6](https://github.com/microsoft/accordant/blob/main/docs/tutorials/06-async-operations-polling.md).

## The concept
A step function models autonomous state evolution: changes that happen outside any API call. From a state it produces zero, one, or many next states:

```csharp
public interface IStepFunction
{
    IList<StepResult> Apply(State state, ...);
}
```

Each `StepResult` holds a next `State` and, optionally, `StepFunctions` to run in that state. A step function is **consumed** when it runs; to keep running it includes itself in its results. A job queue's step function runs once and returns Completed and Failed without itself, so the work is done; a daemon's includes itself every time.

## TerminatingStepFunction
For background work that finishes:

```csharp
public abstract class TerminatingStepFunction : BaseStepFunction
{
    public abstract Func<State, bool> IsTerminalState { get; }        // true when the work is complete
    protected abstract IList<StepResult> GetStepResults(State state); // transitions, called only when not terminal

    protected sealed override IList<StepResult> ApplyInternal(State state)
        => IsTerminalState(state) ? null : GetStepResults(state);     // null: no more transitions
}
```

`AsyncOperation.Create` builds one: `isTerminal` becomes `IsTerminalState`, and each action in `transitions` becomes one result of `GetStepResults`, applied to its own `state.Clone()`:

```csharp
protected override IList<StepResult> GetStepResults(State state)
{
    var results = new List<StepResult>();
    foreach (var transition in _transitions)
    {
        var nextState = (TState)state.Clone();
        transition(nextState);
        results.Add(new StepResult { State = nextState });
    }
    return results;
}
```

The framework uses `IsTerminalState` twice: during execution, polling continues until it is true for all candidate states; during generation, step functions are applied repeatedly ("unwound") until they terminate, so test cases are complete scenarios.

## Non-terminating step functions
For processes that run forever (garbage collectors, event listeners, daemons), derive from `BaseStepFunction` and reproduce in every result:

```csharp
public class GarbageCollectorStepFunction : BaseStepFunction
{
    protected override IList<StepResult> ApplyInternal(State state)
    {
        var nextState = state.Clone();
        nextState.ExpiredItems.Clear();
        return new List<StepResult>
        {
            new StepResult { State = nextState, StepFunctions = new List<IStepFunction> { this } }  // runs again
        };
    }
}
```

## When to use what
- An operation triggers work that eventually finishes in one of several outcomes: `AsyncOperation.Create` (the common case).
- Custom logic or several step functions working together: subclass `TerminatingStepFunction`.
- Background work with no terminal condition: subclass `BaseStepFunction`.
