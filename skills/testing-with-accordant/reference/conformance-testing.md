# Conformance Testing

Adapted from the Accordant docs page [concepts/conformance-testing.md](https://github.com/microsoft/accordant/blob/main/docs/concepts/conformance-testing.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [The loop](#the-loop)
- [State profiles](#state-profiles)
- [Sequential: spec.Allows](#sequential-specallows)
- [Concurrent: spec.AllowsConcurrent](#concurrent-specallowsconcurrent)
- [Hand-written and generated cases](#hand-written-and-generated-cases)

Conformance testing checks that every response the implementation gives is one the spec *allows*. A spec may allow several responses (non-determinism, concurrency); a response it doesn't allow is a conformance failure, which is a bug.

## The loop
1. Start the spec and the system in corresponding initial states.
2. Execute an operation against the real system and observe the response.
3. Ask the spec whether that response is allowed from the current state; if so, it gives the possible next states.
4. Repeat for the next operation.
5. Reset before the next test case.

## State profiles
After a nondeterministic operation (background work, timeouts) the system may be in one of several states, a **state profile**. A response is valid if at least one state in the profile allows it; the profile then becomes the resulting states of the matching branches. For each operation: apply the spec to `(state, request)` for every state in the profile, accept if the actual response is in any allowed set, otherwise fail.

## Sequential: spec.Allows

```csharp
var stateProfile = new StateProfile(new BankState());

var response = await client.CreateAccount("alice");
(bool isValid, string message, stateProfile) =
    spec.Allows(spec.GetOperation("CreateAccount"), "alice", response, stateProfile);
Assert.IsTrue(isValid, message);

var withdrawResponse = await client.Withdraw("alice", 50);
(isValid, message, stateProfile) =
    spec.Allows(spec.GetOperation("Withdraw"), ("alice", 50m), withdrawResponse, stateProfile);
Assert.IsTrue(isValid, message);
```

`Allows` returns `isValid` (allowed from at least one state in the profile), `message` (why not, empty when valid), and the updated profile for the next call. Assert every result and always carry the profile forward.

## Concurrent: spec.AllowsConcurrent
After a sequential prefix, N operations run at once. Valid if some ordering (a linearization) of the N, simulated with `Allows` from the post-prefix profile, allows every response; otherwise it is a race. Example: balance 100, two concurrent `Withdraw(60)`; one success (balance 40) plus one InsufficientFunds is valid, two successes are not.

```csharp
var responses = await Task.WhenAll(
    Task.Run(() => system.Withdraw(60)),
    Task.Run(() => system.Withdraw(60)));

var concurrentCalls = new (IOperation, object, object)[]
{
    (spec.Withdraw, new WithdrawRequest(60), responses[0]),
    (spec.Withdraw, new WithdrawRequest(60), responses[1])
};

(bool isValid, string message, stateProfile) = spec.AllowsConcurrent(stateProfile, concurrentCalls);
Assert.IsTrue(isValid, message);
```

Cost is N! orderings: 2 → 2, 3 → 6, 4 → 24, 5 → 120. Three or four concurrent operations usually suffice; most concurrency bugs show with few, especially while the system is under other load.

## Hand-written and generated cases
Hand-written sequences are validated exactly like generated ones; use them for specific edge cases, regression tests for fixed bugs, and exploratory scenarios.

```csharp
var testCases = spec.GenerateTests(initialState, inputs);             // or spec.GenerateConcurrentTests(...)
var results = await spec.RunTests(context, initialState, testCases);
Assert.IsTrue(results.All(r => r.Success));
```

`RunTests` runs the same loop with `spec.Allows` and `spec.AllowsConcurrent`, records pass/fail, and resets between cases. It also builds requests from earlier responses (request derivations) and polls async operations; in hand-written cases you handle those yourself.
