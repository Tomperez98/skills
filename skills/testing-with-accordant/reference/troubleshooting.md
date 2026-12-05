# Troubleshooting Accordant

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/troubleshooting) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Test failures](#test-failures)
- [State and binding errors](#state-and-binding-errors)
- [Test generation](#test-generation)
- [Concurrency](#concurrency)
- [Async operations](#async-operations)
- [Debugging tools](#debugging-tools)

## Test failures
"No matching expected outcome": the response matched no `Expect.That` predicate. Print `message` from `spec.Allows(operation, request, actualResponse, stateProfile)`; it names the failed expectation. Causes: predicate too strict (extra fields, slightly different values), the spec's state differs from the system's, or an error case missing from Apply. Give each predicate an explanation naming the expected values, or return `ValidationResult` ([better-error-messages.md](better-error-messages.md)).

"State mismatch after operation": tracked state diverged from the system. Causes: reset left data behind, a mutation ends in `.SameState()` instead of `.ThenState`, or `ThenState` updates the wrong fields. Make the reset verify itself:

```csharp
BeforeEachAsync = async _ =>
{
    await client.DeleteAll();
    if (await client.GetCount() != 0) throw new Exception("Reset failed!");
}
```

Tests pass alone but fail in sequence: shared mutable state in fixtures, incomplete reset, or async timing. Give each test case a fresh client:

```csharp
BeforeEachAsync = async ctx =>
{
    ctx.Context.Register(new ApiClient(_factory.CreateClient()));
    await ResetDatabase();
}
```

## State and binding errors
- Spec mutates `state` inside Apply (`state.Accounts[id] += 100; return ...SameState();`): compute the new value and assign it to the clone in `.ThenState<BankState>(nextState => ...)`.
- State class without `[State]` and `partial`, or a nested state class (`UserState` inside `AppState`) without `[State]`: no cloning or equality support. Mark every state class ([state.md](state.md)).
- `System.InvalidOperationException: No execution binding found for operation 'CreateAccount'`: no binding, or the binding's name differs; names must match exactly.
- Binding request/response types must match the operation exactly: an operation on `(string, decimal)` needs `.BindAsync<(string, decimal), ApiResult<decimal>>(...)`, not `<string, ...>`.
- Hangs or deadlocks in bindings: `.Result` on an async call; use `BindAsync` with `await`.

## Test generation
- Thousands of tests: lower `MaxDepth` (3 instead of 5) and add a `StateConstraint` (`s.Users.Count <= 2 && s.Users.Values.Sum(u => u.Todos.Count) <= 4`).
- Zero tests: the initial state allows no operation, the `StateConstraint` rejects the initial state, or the `InputSet` is empty. Check with `Assert.True(options.StateConstraint?.Invoke(initialState) ?? true, "Initial state rejected!")` and `Assert.That(inputs.Count, Is.GreaterThan(0))`.
- Generation hangs or runs out of memory: first measure peak memory. A state holding full domain state or rendered text, deep-cloned per transition, is the usual cause ([modeling-large-data.md](modeling-large-data.md)). Then bound the space: `MaxDepth = 4`, an aggressive `StateConstraint` (`s.Items.Count <= 3`), or `CreateRandomWalk(numberOfWalks: 100, maxWalkLength: 5, seed: 42)`.
- Green, but a known history-dependent bug (Get after Delete) isn't caught: the default `StateCoverage` doesn't revisit states; switch to `CreateTransitionCoverage` ([test-generation.md](test-generation.md)).
- Generation throws `TestCaseGenerationException`: the model crashed; see [validating-your-model.md](validating-your-model.md).

## Concurrency
- All concurrent tests fail: usually the implementation has no concurrency control. Confirm the sequential tests pass first, then run `spec.GenerateConcurrentTests(initialState, inputs, options)`.
- Flaky results (same test passes and fails): a race (the bug you're looking for), incomplete reset, or external interference. Run the generate-and-run loop about 10 times, resetting before each, and print PASS/FAIL per run.

## Async operations
- Polling never terminates (test hangs): `isTerminal` never becomes true, the background work never completes (liveness bug), or the wrong state is checked. Log inside the predicate: `isTerminal: s => { var status = s.Jobs.GetValueOrDefault(jobId)?.Status; Console.WriteLine($"Checking terminal: status={status}"); return status != JobStatus.Pending; }`.
- Many states in the state profile after an async operation: expected. Observe to narrow it; `stateProfile.StatesAndStepFunctions.Count` should fall after `spec.Allows` on a read.

## Debugging tools

```csharp
// Log every step
OnStepExecuted = info =>
{
    foreach (var (op, req, resp) in info.Operations)
        Console.WriteLine($"{op.Name}({req}) → {resp}");
}

// Visualize the graph: dot -Tpng debug-graph.dot -o debug-graph.png
File.WriteAllText("debug-graph.dot", spec.VisualizeStateSpace(initialState, inputs, options));

// Replay a failing sequence step by step
var failedCase = testCases.First(tc => !results[tc].Success);
var stateProfile = new StateProfile(initialState);
foreach (var step in failedCase.Steps)
{
    Console.WriteLine($"=== {step.OperationName}({step.Request}), {stateProfile.StatesAndStepFunctions.Count} possible states");
    var response = await ExecuteStep(step);
    var (isValid, message, newProfile) = spec.Allows(step.Operation, step.Request, response, stateProfile);
    Console.WriteLine($"Response: {response}, Valid: {isValid} {message}");
    if (!isValid) break;
    stateProfile = newProfile;
}
```

Test log locations and HTTP logging: [test-logs.md](test-logs.md).
