# Async Operations in Accordant

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/async-operations) and the docs page [concepts/step-functions-and-async.md](https://github.com/microsoft/accordant/blob/main/docs/concepts/step-functions-and-async.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Modeling background work](#modeling-background-work)
- [Observation narrows the state](#observation-narrows-the-state)
- [Polling with PollingSetup](#polling-with-pollingsetup)
- [Liveness](#liveness)
- [Manual polling](#manual-polling)
- [Best practices](#best-practices)

Some calls return before the work is done: `PUT /api/jobs/job123` returns `Pending`, background work runs, and a later `GET` sees `Completed`. Model the background work with `.Triggers(...)`; test it with polling. Custom or non-terminating step functions: [step-functions.md](step-functions.md).

## Modeling background work

```csharp
[State]
public partial class JobQueueState
{
    public Dictionary<string, JobStatus> Jobs { get; set; } = new();
}

public enum JobStatus { Pending, Completed, Failed }

spec.Operation<string, ApiResult<Job>>("CreateJob", (jobId, state) =>
{
    if (state.Jobs.ContainsKey(jobId))
        return Expect.That<ApiResult<Job>>(r => r.IsConflict, $"409: job {jobId} exists").SameState();

    return Expect.That<ApiResult<Job>>(r => r.IsSuccess && r.Data.Status == JobStatus.Pending, "2xx, Pending")
           .ThenState<JobQueueState>(next => next.Jobs[jobId] = JobStatus.Pending)
           .Triggers(AsyncOperation.Create<JobQueueState>(
               isTerminal: s => s.Jobs[jobId] != JobStatus.Pending,
               transitions: new Action<JobQueueState>[] {
                   next => next.Jobs[jobId] = JobStatus.Completed,
                   next => next.Jobs[jobId] = JobStatus.Failed
               }));
});
```

- `isTerminal`: true when the background work is done. Keep it a quick, simple check on state.
- `transitions`: one entry per possible outcome (Completed, Failed, Cancelled...): non-determinism resolved by observation. Cover failure outcomes, not just success.
- One possible outcome: `transition: next => next.Jobs[jobId] = JobStatus.Completed` (singular).

`AsyncOperation.Create` is purely declarative: it describes what *can* happen and runs nothing.

## Observation narrows the state
After `CreateJob`, Accordant tracks every possibility (Pending, Completed, Failed). A read that checks the status eliminates the states that don't match:

```csharp
spec.Operation<string, ApiResult<Job>>("GetJob", (jobId, state) =>
{
    if (!state.Jobs.TryGetValue(jobId, out var status))
        return Expect.That<ApiResult<Job>>(r => r.IsNotFound, $"404: no job {jobId}").SameState();
    return Expect.That<ApiResult<Job>>(r => r.IsSuccess && r.Data.Status == status, $"2xx, status {status}").SameState();
});
```

GetJob returning `Completed` keeps only the Completed state. Many tracked states after an async operation are expected; observations narrow them.

## Polling with PollingSetup
For `spec.RunTests()`, configure polling on the operation that triggers the work. Set `MaxRetryCount` and `WaitTimeInMs` explicitly, sized to how long the job really takes (default 50 retries); too fast hammers the API, too slow slows the tests. The poll operation needs a request derivation ([request-derivations.md](request-derivations.md#polling)).

```csharp
public class CreateJobOperation : Operation<string, ApiResult<Job>, JobQueueState>
{
    public override PollingSetup Polling => new PollingSetup
    {
        Operation = "GetJob",   // operation to poll
        WaitTimeInMs = 100,     // delay between polls
        MaxRetryCount = 100     // maximum attempts (liveness check)
    };

    public override ExpectedOutcomes Apply(string jobId, JobQueueState state) { /* ... .Triggers(...) */ }
}
```

The executor runs CreateJob, waits `WaitTimeInMs`, runs GetJob and validates the response, and repeats until `isTerminal` holds for **all** candidate states, then moves on. Past `MaxRetryCount` it fails with a liveness violation.

## Liveness
Conformance checks safety: no response is wrong. Liveness asks whether the system makes progress. A job stuck in Pending violates no single response but is still a bug; `MaxRetryCount` catches it:

```
Liveness violation: job still Pending after 100 retries
```

Polling that never terminates means: `isTerminal` never becomes true (wrong predicate), the background work never completes (liveness bug), or the wrong state is being checked.

## Manual polling
Without `spec.RunTests()`, write the loop yourself: bounded, every `spec.Allows` result checked, the `StateProfile` carried forward, and stop only when every candidate state is terminal:

```csharp
var stateProfile = new StateProfile(new JobQueueState());

var createResponse = await client.CreateJob("job123");
(bool isValid, string message, stateProfile) =
    spec.Allows(spec.GetOperation("CreateJob"), "job123", createResponse, stateProfile);
Assert.IsTrue(isValid, message);

const int maxRetries = 100;
for (int i = 0; ; i++)
{
    if (i == maxRetries) throw new TimeoutException("job123 still not terminal after 100 polls");
    await Task.Delay(100);
    var getResponse = await client.GetJob("job123");
    (isValid, message, stateProfile) =
        spec.Allows(spec.GetOperation("GetJob"), "job123", getResponse, stateProfile);
    Assert.IsTrue(isValid, message);

    bool allTerminal = stateProfile.StatesAndStepFunctions
        .All(ssf => ((JobQueueState)ssf.State).Jobs["job123"] != JobStatus.Pending);
    if (allTerminal) break;
}
```

A deadline works as well as a retry cap (`while (DateTime.UtcNow - start < timeout) { ... }` then `throw new TimeoutException(...)`). To wait for one specific outcome, break on it and throw on the others (`if (status == Failed) throw ...`).

## Best practices
1. Keep `isTerminal` a simple state check.
2. Include success and failure transitions.
3. Always set `MaxRetryCount`, and size poll intervals to the real job.
4. Test liveness: the background work must actually complete.
