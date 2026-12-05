# Indefinite Failures

Adapted from the Accordant docs page [how-to/indefinite-failures.md](https://github.com/microsoft/accordant/blob/main/docs/how-to/indefinite-failures.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Three kinds of outcome](#three-kinds-of-outcome)
- [Modeling with Expect.OneOf](#modeling-with-expectoneof)
- [Server-generated values under uncertainty](#server-generated-values-under-uncertainty)
- [When it matters, and fault injection](#when-it-matters-and-fault-injection)

## Three kinds of outcome
A network call can end in success, a definite failure (validation error, not found: an error response), or an **indefinite failure**: a timeout, internal server error (500), or connection reset after which you don't know whether the server applied the request. A timeout on `CreateAccount("alice")` means either the request was lost (the account doesn't exist) or the response was lost (it does). The client sees the same thing in both cases, and only a later observation tells them apart.

## Modeling with Expect.OneOf
List every valid interpretation; a response matching any of them is valid:

```csharp
spec.Operation<CreateAccountRequest, CreateAccountResponse>("CreateAccount", (request, state) =>
{
    if (state.Accounts.ContainsKey(request.AccountId))
        return Expect.That<CreateAccountResponse>(r => r.IsConflict, "409: account exists").SameState();

    return Expect.OneOf(
        Expect.That<CreateAccountResponse>(r => r.IsSuccess && r.Balance == 0, "2xx, balance 0")
              .ThenState<BankState>(next => next.Accounts[request.AccountId] = 0),
        Expect.That<CreateAccountResponse>(r => r.IsTimeout, "timeout, request lost")
              .SameState(),
        Expect.That<CreateAccountResponse>(r => r.IsTimeout, "timeout, response lost")
              .ThenState<BankState>(next => next.Accounts[request.AccountId] = 0));
});
```

On a timeout two outcomes match, so the **state profile** holds both states (alice missing, alice with balance 0): the set of worlds consistent with everything observed so far. A later `GetAccount("alice")` returning 200 with balance 0 is valid only in one of them, so the profile collapses to it; a 404 collapses it to the other. Model 500s and any other response that leaves the server-side effect uncertain the same way.

If many operations need this, write a helper that wraps any operation's normal outcomes with the timeout/error branches; the [TodoList-FaultInjection sample](https://github.com/microsoft/accordant/tree/main/Samples/TodoList-FaultInjection) does it with a base class.

## Server-generated values under uncertainty
When a timed-out create would have returned a server-assigned ID, the "created but unseen" branch can't key the new entity. Record that something unknown exists:

```csharp
return Expect.OneOf(
    Expect.That<ApiResult<Job>>(r => r.IsSuccess && !string.IsNullOrEmpty(r.Data.JobId), "job created")
          .ThenState<AppState>(
              (ApiResult<Job> response, AppState next) =>
                  next.Jobs[response.Data.JobId] = new JobState { Name = jobName, Status = JobStatus.Pending },
              mock: () => new ApiResult<Job> { Data = new Job { JobId = Guid.NewGuid().ToString(), Name = jobName }, StatusCode = 200 }),
    Expect.That<ApiResult<Job>>(r => r.IsTimeout, "timeout, not created").SameState(),
    Expect.That<ApiResult<Job>>(r => r.IsTimeout, "timeout, created with an unseen ID")
          .ThenState<AppState>(next => next.HasUnknownJob = true));
```

Later operations account for it: `ListJobs` may return an unrecognized job when `HasUnknownJob` is true, and the unknown becomes known.

## When it matters, and fault injection
Under normal conditions indefinite failures are rare. Model them when you inject faults, test retry logic against ambiguous failures, or build systems that must survive partial failures (distributed databases, payments).

Inject faults at the boundary between the system and its dependencies: wrap the HTTP client so it can throw, put a proxy in front that drops or delays requests, or simulate network partitions in the test environment.

A failure response alone is not a bug. It is a bug when no possible state explains the later behavior: after a timeout on `CreateAccount("alice")`, a 404 from `GetAccount("alice")` is fine (request lost), but a following `Deposit("alice", 100)` that succeeds with balance 100 is a bug, because the 404 showed the account doesn't exist. State profiles track what is possible, and conformance checking rejects what isn't.
