# Operations in Accordant

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/operations) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Apply and Execute](#apply-and-execute)
- [Inline operations](#inline-operations)
- [Class-based operations](#class-based-operations)
- [Expect.That](#expectthat)
- [State transitions](#state-transitions)
- [Expect.OneOf](#expectoneof)
- [Exception expectations](#exception-expectations)
- [Guard-clause pattern](#guard-clause-pattern)

## Apply and Execute
An operation is one atomic action of the system, in two parts:
- **Apply** says what *should* happen: given a request and state, return `ExpectedOutcomes` (expected response plus state transition). Apply is pure: no side effects, no API calls. Error conditions first as early returns, success last.
- **Execute** makes it happen against the real system (a binding, or `ExecuteAsync` in a class).

## Inline operations

```csharp
var spec = new Spec<BankState>();

spec.Operation<string, ApiResult<decimal>>("CreateAccount", (accountId, state) =>
{
    if (state.Accounts.ContainsKey(accountId))
        return Expect.That<ApiResult<decimal>>(r => r.IsConflict, $"409: account '{accountId}' exists").SameState();

    return Expect.That<ApiResult<decimal>>(r => r.IsSuccess && r.Data == 0, "New account → 2xx with balance 0")
           .ThenState<BankState>(nextState => nextState.Accounts[accountId] = 0);
});

spec.ExecuteWith<BankApiClient>()
    .BindAsync<string, ApiResult<decimal>>("CreateAccount",
        async (client, accountId) => await client.CreateAccount(accountId))
    .BindAsync<(string, decimal), ApiResult<decimal>>("Withdraw",
        async (client, req) => await client.Withdraw(req.Item1, req.Item2));
```

## Class-based operations
For complex operations:

```csharp
public class WithdrawOperation : Operation<WithdrawRequest, ApiResult<decimal>, BankState>
{
    public override ExpectedOutcomes Apply(WithdrawRequest request, BankState state)
    {
        // guards first, success last, as in the inline form
    }

    public override async Task<ApiResult<decimal>> ExecuteAsync(WithdrawRequest request, TestingContext context)
    {
        var client = context.Get<BankApiClient>();
        return await client.WithdrawAsync(request.AccountId, request.Amount);
    }
}
```

## Expect.That

```csharp
Expect.That<int>(r => r == 42)
Expect.That<ApiResult<decimal>>(
    r => r.IsSuccess && r.Data == expectedBalance,
    $"Should return 200 OK with balance {expectedBalance}")   // explanation shows in failure output
```

For per-field failure messages return `ValidationResult.Invalid(...)` / `ValidationResult.Valid()` from the predicate; see [better-error-messages.md](better-error-messages.md).

The stronger the predicate, the more bugs it catches. `r => r.IsSuccess` checks only status; check the payload too:

```csharp
Expect.That<ApiResult<User>>(
    r => r.IsSuccess && r.Data.Id == expectedId && r.Data.Name == expectedName && r.Data.Email == expectedEmail)
```

## State transitions
- `.SameState()`: errors and read-only operations.
- `.ThenState<TState>(nextState => ...)`: the lambda receives a **clone** of the current state; modify it directly. Convention: name the parameter `nextState`.
- Server-generated values (`.ThenState((response, nextState) => ..., mock: ...)`): see [patterns.md](patterns.md#response-dependent-state).

## Expect.OneOf
When more than one outcome is valid (timeouts, non-determinism), list each with its own transition; the response must match at least one:

```csharp
return Expect.OneOf(
    Expect.That<ApiResult<decimal>>(r => r.IsSuccess && r.Data == 0).ThenState<BankState>(s => s.Accounts[accountId] = 0),
    Expect.That<ApiResult<decimal>>(r => r.IsTimeout).SameState(),                                  // request lost
    Expect.That<ApiResult<decimal>>(r => r.IsTimeout).ThenState<BankState>(s => s.Accounts[accountId] = 0)); // response lost
```

Timeouts and other ambiguous failures: [indefinite-failures.md](indefinite-failures.md).

## Exception expectations
Use `Unit` as the response type for void operations:

```csharp
spec.Operation<string, Unit>("DeleteUser", (userId, state) =>
{
    if (!state.Users.ContainsKey(userId))
        return Expect.Throws<NotFoundException>("User not found").SameState();
    if (state.Users[userId].HasPendingOrders)
        return Expect.Throws<BusinessRuleException>("Cannot delete user with pending orders").SameState();
    return Expect.That<Unit>(r => true).ThenState<AppState>(s => s.Users.Remove(userId));
});
```

## Guard-clause pattern

```csharp
spec.Operation<TransferRequest, ApiResult<decimal>>("Transfer", (req, state) =>
{
    if (!state.Accounts.ContainsKey(req.FromAccount))
        return Expect.That<ApiResult<decimal>>(r => r.IsNotFound, "Source not found").SameState();
    if (!state.Accounts.ContainsKey(req.ToAccount))
        return Expect.That<ApiResult<decimal>>(r => r.IsNotFound, "Target not found").SameState();
    var balance = state.Accounts[req.FromAccount];
    if (balance < req.Amount)
        return Expect.That<ApiResult<decimal>>(r => r.IsBadRequest, "Insufficient funds").SameState();

    var newFromBalance = balance - req.Amount;
    var newToBalance = state.Accounts[req.ToAccount] + req.Amount;
    return Expect.That<ApiResult<decimal>>(r => r.IsSuccess && r.Data == newFromBalance, $"Transfer → balance {newFromBalance}")
           .ThenState<BankState>(s =>
           {
               s.Accounts[req.FromAccount] = newFromBalance;
               s.Accounts[req.ToAccount] = newToBalance;
           });
});
```
