# Models and Fakes

Adapted from the Accordant docs page [concepts/models-vs-fakes.md](https://github.com/microsoft/accordant/blob/main/docs/concepts/models-vs-fakes.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Same logic, different job](#same-logic-different-job)
- [1. Server-generated values](#1-server-generated-values)
- [2. Under-specification](#2-under-specification)
- [3. Uncertain outcomes](#3-uncertain-outcomes)
- [4. Async and background processes](#4-async-and-background-processes)
- [Deriving one from the other](#deriving-one-from-the-other)
- [What only models enable](#what-only-models-enable)

## Same logic, different job
A **fake** here is an in-memory implementation that does what the real service does, more simply (a simulator or test double), not a mock that verifies calls. A fake **executes** and replaces the real system: "here's what I return". A **model** **validates** the real system: "here's what's acceptable". For a deterministic key-value store with `Put` and `Get` they look nearly identical (same `Dictionary<string, string>`, same `TryGetValue`), and comparing fake output to real output works. They diverge once determinism breaks down:

```csharp
public class GetOperation : Operation<string, string?, KeyValueState>
{
    public GetOperation() : base("Get") { }

    public override ExpectedOutcomes Apply(string key, KeyValueState state)
    {
        var expected = state.Store.TryGetValue(key, out var value) ? value : null;
        return Expect.That(r => r == expected, $"should return '{expected}'").SameState();
    }
}
// Put: return Expect.Unit().ThenState(next => next.Store[request.Key] = request.Value);
```

| | Fake | Model |
|---|---|---|
| Purpose | Replace the real system | Validate the real system |
| Determinism | Commits to one path | Tracks every possible path |
| Completeness | Concrete value for every field | Partial: predicates, "don't care" |
| State | Mirrors the implementation | Only what defines behavior |

## 1. Server-generated values
Timestamps, ETags, IDs, versions differ between correct fake and real responses, so equality fails. A fake must check equivalence instead, then mutate its own state to the real value (`fake.UpdateLastModified(...)`), mixing validation into simulation. A model states the property and captures the observed value, then demands consistency later:

```csharp
// Put
return Expect.That(r => r.LastModified != default, "should have a LastModified timestamp")
             .ThenState((response, next) =>
                 next.Store[request.Key] = new Entry { Value = request.Value, LastModified = response.LastModified });

// Get
return Expect.That(r => r.LastModified == entry.LastModified, $"LastModified should be {entry.LastModified}")
             .SameState();
```

## 2. Under-specification
A fake must fill all 20 fields of a response (`CreatedAt`, `UpdatedAt`, `Version`...). A model checks only what matters (`r.IsSuccess && r.Data.Id == userId && r.Data.Name == name`), so it stays stable when the service adds fields, and the partiality is explicit. A fake that returns defaults for unmodeled fields silently stops testing them.

## 3. Uncertain outcomes
A `Put("x", "hello")` that times out may or may not have stored `x`. A fake must pick one (roll the dice), making comparison meaningless. A model keeps all of them:

```csharp
Action<KeyValueState> applyPut = next => next.Store[request.Key] = request.Value;
return Expect.OneOf(
    Expect.That(r => r.Success, "put succeeded").ThenState(applyPut),
    Expect.Throws<SocketTimeoutException>().ThenState(applyPut),   // timeout, request went through
    Expect.Throws<SocketTimeoutException>().SameState());          // timeout, request lost
```

Observations narrow the possibilities (a later `Get("x")` returning "hello"); more timeouts widen them (x × y). Valid as long as one consistent explanation remains.

## 4. Async and background processes
Resource provisioning, job queues, pipelines: PUT returns `Provisioning`, background work later ends in `Succeeded` or `Failed`. A fake simulates with its own timing and outcome, which won't match the real system's. A model declares the possibilities without committing to when or which:

```csharp
return Expect.That(r => r.Status == "Provisioning", "returns Provisioning")
             .ThenState(next => next.Resources[request.ResourceId] = new Resource { Status = "Provisioning" })
             .Triggers(AsyncOperation.Create<ResourceState>(
                 isTerminal: s => s.Resources[request.ResourceId].Status != "Provisioning",
                 transitions: new Action<ResourceState>[]
                 {
                     next => next.Resources[request.ResourceId].Status = "Succeeded",
                     next => next.Resources[request.ResourceId].Status = "Failed"
                 }));
```

## Deriving one from the other
Model → fake is possible: add a mock response beside each predicate, and one generic `Execute` picks an outcome at random and commits. No per-operation state-tracking code:

```csharp
return Expect.That(r => r.Success && r.Value == expected, "returns correct value",
                   mockResponse: () => new GetResponse { Success = true, Value = expected })
             .ThenState(next => next.Store[key] = value);

private TResponse Execute<TRequest, TResponse>(Operation<TRequest, TResponse, KeyValueState> operation, TRequest request)
{
    ExpectedOutcomes outcomes = operation.Apply(request, _state);
    ExpectedOutcome outcome = outcomes.PickRandom();          // commit to one path
    TResponse response = outcome.GetMockResponse<TResponse>();
    _state = (KeyValueState)outcome.GetNextState(response);
    return response;
}
```

Fake → model is awkward: wrap return values in predicates, add capture logic for server-generated values, implement possibility tracking, handle async evolution, which re-implements the framework. If a user wants to reuse a fake as the spec, write the domain logic as a model instead and derive a fake from it if one is needed.

## What only models enable
- State-space exploration: generated test cases covering paths nobody would write by hand.
- Linearizability checking: is there any sequential order that explains concurrent results? This finds race conditions.
- Model checking: "can a state where X holds ever be reached?" within a bound, with a counterexample if so.
