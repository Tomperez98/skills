# Validating Your Model

Adapted from the Accordant docs page [how-to/validating-your-model.md](https://github.com/microsoft/accordant/blob/main/docs/how-to/validating-your-model.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Runtime errors in the model](#runtime-errors-in-the-model)
- [Silent regressions](#silent-regressions)
- [Trace databases](#trace-databases)
- [Practical tips](#practical-tips)

Models grow into non-trivial code and fail in two ways: runtime errors in `Apply`, and silent regressions (a trace that used to pass is now rejected). Detect crashes by generating tests without a live system; detect regressions, and crashes on recorded paths, by replaying a trace database. The model validates the implementation; the trace database validates the model.

## Runtime errors in the model
During test generation, a crash in `Apply` stops generation and is wrapped with the path and state:

```
Microsoft.Accordant.TestCaseGenerationException:
  Encountered an exception when exploring the state graph for test case generation.
  The path from the root node to the node at which the exception happened is:
    Get alice balance
  The state of the node at which the exception happened is:
    BankState {Accounts={}}
  ----> System.Collections.Generic.KeyNotFoundException: The given key 'alice' was not present in the dictionary.
```

A bug only on paths generation avoided surfaces during execution, when validating a real response: `Step 4: GetTodo("alice", "task-1") → ERROR`, then `KeyNotFoundException ... at TodoSpec.GetTodoOperation.Apply(...)`.

Causes: reading a dictionary key without checking it exists, null properties the model expected populated, off-by-one list indexing, missing initialization in `ThenState`. The fix is a guard clause per missing case:

```csharp
if (!state.Users.TryGetValue(request.UserId, out var user))
    return Expect.That<ApiResult<Todo>>(r => r.IsNotFound, $"404: no user {request.UserId}").SameState();
if (!user.Todos.TryGetValue(request.TodoId, out var todo))
    return Expect.That<ApiResult<Todo>>(r => r.IsNotFound, $"404: no todo {request.TodoId}").SameState();
```

Detect them with a test that only generates, needing no running system:

```csharp
[Test]
public void ModelDoesNotCrashDuringExploration()
{
    var spec = CreateSpec();
    var testCases = spec.GenerateTests(new AppState(), CreateInputs(spec), new TestGenerationOptions { MaxDepth = 5 });
    Assert.That(testCases.Count, Is.GreaterThan(0));
}
```

## Silent regressions
After a model change, a test fails (`GetTodo → MISMATCH ... response has unexpected field 'CreatedAt'`). Either the implementation is wrong (a real bug) or the model regressed and now rejects previously valid behavior. Without more information you can't tell which.

## Trace databases
A trace database holds request/response traces from known-good runs. After every model change, replay them; a previously accepted trace that is now rejected is a regression.

A trace is a starting state plus `(operation, request, response)` steps. Record them during `RunTests`:

```csharp
public class Trace { public string InitialStateJson { get; set; } public List<TraceStep> Steps { get; set; } = new(); }
public class TraceStep { public string OperationName { get; set; } public string RequestJson { get; set; } public string ResponseJson { get; set; } }

var allTraces = new List<Trace>();
Trace currentTrace = null;

var results = await spec.RunTests(context, initialState, testCases, new TestExecutionOptions
{
    BeforeEach = info => currentTrace = new Trace { InitialStateJson = JsonSerializer.Serialize(initialState) },
    OnStepExecuted = stepInfo =>
    {
        if (stepInfo.IsSingleOperation)
            currentTrace.Steps.Add(new TraceStep
            {
                OperationName = stepInfo.Operation.Name,
                RequestJson = JsonSerializer.Serialize(stepInfo.Request),
                ResponseJson = JsonSerializer.Serialize(stepInfo.Response)
            });
    },
    AfterEach = info => { if (info.Success) allTraces.Add(currentTrace); }
});

File.WriteAllText("traces/golden-traces.json",
    JsonSerializer.Serialize(allTraces, new JsonSerializerOptions { WriteIndented = true }));
```

Replay each trace from its starting state, chaining the returned `StateProfile`:

```csharp
[Test]
public void ModelAcceptsPreviouslyValidTraces()
{
    var spec = CreateSpec();
    var traces = JsonSerializer.Deserialize<List<Trace>>(File.ReadAllText("traces/golden-traces.json"));
    var failures = new List<string>();

    foreach (var trace in traces)
    {
        var stateProfile = new StateProfile(JsonSerializer.Deserialize<AppState>(trace.InitialStateJson));
        foreach (var step in trace.Steps)
        {
            var operation = spec.GetOperation(step.OperationName);
            var request = DeserializeRequest(step.OperationName, step.RequestJson);
            var response = DeserializeResponse(step.OperationName, step.ResponseJson);
            try
            {
                var (isValid, message, updatedProfile) = spec.Allows(operation, request, response, stateProfile);
                if (!isValid) { failures.Add($"{step.OperationName}: Response no longer accepted. {message}"); break; }
                stateProfile = updatedProfile;
            }
            catch (Exception ex)
            {
                failures.Add($"{step.OperationName}: Model threw {ex.GetType().Name}: {ex.Message}");
                break;
            }
        }
    }

    Assert.IsEmpty(failures, $"Model regressions detected:\n{string.Join("\n", failures)}");
}
```

When a change is meant to alter what the model accepts: run the replay and watch it fail, review each failure and confirm it is the intended change, re-record the golden traces, and commit the model change with the updated traces. The database works as approval testing for the model.

## Practical tips
- Start small: a few traces per operation, success and error paths, and edge cases you've debugged before.
- Keep traces in version control beside the model, so a diff shows the code change and which traces changed; review trace diffs in code review.
- Run the replay in CI, so a model change that breaks existing traces needs explicit acknowledgment (updated trace files).
- Code `Apply` defensively to prevent runtime errors.
