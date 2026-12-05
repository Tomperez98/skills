# Accordant Quick Reference

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/quickref) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

Signatures only. `using Microsoft.Accordant;` from `dotnet add package Microsoft.Accordant`.

## Contents
- [State and spec](#state-and-spec)
- [Operations](#operations)
- [Expected outcomes](#expected-outcomes)
- [State transitions](#state-transitions)
- [Binding](#binding)
- [Generating and running](#generating-and-running)
- [Manual conformance](#manual-conformance)
- [Visualization](#visualization)
- [Operation template](#operation-template)

## State and spec

```csharp
[State]
public partial class MyState
{
    public Dictionary<string, decimal> Balances { get; set; } = new();
    public Dictionary<string, UserState> Users { get; set; } = new();  // UserState is also [State] partial
}

var spec = new Spec<MyState>().WithJsonPrinters();  // WithJsonPrinters: optional, readable logs
```

## Operations

```csharp
spec.Operation<TRequest, TResponse>("OperationName", (request, state) => { /* return ExpectedOutcomes */ });
spec.Operation<string, ApiResult<User>>("GetUser", (userId, state) => { ... });              // single value
spec.Operation<(string Id, decimal Amount), ApiResult<decimal>>("Deposit", (request, state) =>
{
    var (id, amount) = request;                                                              // tuple
    ...
});
spec.Operation<CreateUserRequest, ApiResult<User>>("CreateUser", (request, state) => { ... }); // class
```

## Expected outcomes

```csharp
Expect.That<TResponse>(r => /* predicate */)
Expect.That<ApiResult<decimal>>(r => r.IsSuccess && r.Data == expected, $"Expected success with value {expected}")
Expect.That<User>(r => r.Name != expected
    ? ValidationResult.Invalid($"Name mismatch: {r.Name}")
    : ValidationResult.Valid())
Expect.Throws<NotFoundException>("Resource not found")
Expect.OneOf(
    Expect.That<T>(r => /* outcome 1 */).ThenState(...),
    Expect.That<T>(r => /* outcome 2 */).SameState())
```

## State transitions

```csharp
.SameState()
.ThenState<MyState>(nextState => nextState.Items[id] = newValue)
.ThenState<MyState>(
    (TResponse response, MyState nextState) => nextState.Items[response.Id] = new Item { ... },
    mock: () => new TResponse { Id = Guid.NewGuid().ToString() })
.ThenState<MyState>(next => next.Jobs[id] = JobStatus.Pending)
.Triggers(AsyncOperation.Create<MyState>(
    isTerminal: s => s.Jobs[id] != JobStatus.Pending,
    transitions: new Action<MyState>[] {
        next => next.Jobs[id] = JobStatus.Completed,
        next => next.Jobs[id] = JobStatus.Failed }))
```

## Binding

```csharp
spec.ExecuteWith<ApiClient>()
    .BindAsync<TRequest, TResponse>("AsyncOperation", async (client, request) => await client.MethodAsync(request))
    .Bind<TRequest, TResponse>("SyncOperation", (client, request) => client.Method(request));  // synchronous methods only
```

## Generating and running

```csharp
var inputs = new InputSet
{
    spec.GetOperation<string, ApiResult<User>>("CreateUser").With("alice", "Create Alice"),
    spec.GetOperation<(string, decimal), ApiResult<decimal>>("Deposit").With(("alice", 100m), "Deposit 100"),
};

var testCases = spec.GenerateTests(initialState, inputs, new TestGenerationOptions
{
    MaxDepth = 5,                                              // max sequence length, default 5
    StateConstraint = state => ((MyState)state).Items.Count <= 3, // prune states, default none
    MaxConcurrencyLevel = 3,                                   // concurrent ops, default 3
    SequentialTestCaseAlgorithm = SequentialTestCaseAlgorithms.StateCoverage, // default
    // SequentialTestCaseAlgorithms.CreateTransitionCoverage(maxSequenceLength: 4)
    // SequentialTestCaseAlgorithms.CreateRandomWalk(numberOfWalks: 100, maxWalkLength: 8, seed: 42)
});
var concurrentTestCases = spec.GenerateConcurrentTests(initialState, inputs, new TestGenerationOptions { MaxDepth = 4 });

var context = spec.CreateTestingContext();
context.Register(new ApiClient(httpClient));
var results = await spec.RunTests(context, initialState, testCases, new TestExecutionOptions
{
    BeforeEachAsync = async _ => await ResetDatabase()
});
Assert.That(results.All(r => r.Success));
```

## Manual conformance

```csharp
var stateProfile = new StateProfile(initialState);
var response = await client.CreateUser("alice");
(bool isValid, string message, stateProfile) = spec.Allows(createUserOp, "alice", response, stateProfile);
Assert.IsTrue(isValid, message);
```

## Visualization

```csharp
var dot = spec.VisualizeStateSpace(initialState, inputs, options);
File.WriteAllText("graph.dot", dot);  // dot -Tpng graph.dot -o graph.png
```

## Operation template

```csharp
spec.Operation<(string Id, decimal Amount), ApiResult<decimal>>("Withdraw", (request, state) =>
{
    var (accountId, amount) = request;
    if (!state.Accounts.TryGetValue(accountId, out var balance))     // guard: exists?
        return Expect.That<ApiResult<decimal>>(r => r.IsNotFound, "Account not found").SameState();
    if (balance < amount)                                            // guard: business rule
        return Expect.That<ApiResult<decimal>>(r => r.IsBadRequest, "Insufficient funds").SameState();
    var newBalance = balance - amount;                               // success last
    return Expect.That<ApiResult<decimal>>(r => r.IsSuccess && r.Data == newBalance, $"Expected new balance {newBalance}")
           .ThenState<BankState>(next => next.Accounts[accountId] = newBalance);
});
```
