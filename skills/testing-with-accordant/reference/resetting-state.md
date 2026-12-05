# Resetting State

Adapted from the Accordant docs page [how-to/resetting-state.md](https://github.com/microsoft/accordant/blob/main/docs/how-to/resetting-state.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

Every generated test case starts from the `initialState` passed to `GenerateTests`, and expects the real system to match it. Leftover state from earlier tests makes tests fail unpredictably, not because of bugs. Reset in `TestExecutionOptions.BeforeEachAsync`, which runs before each test case. Pick the strategy that fits the system.

## 1. Recreate the resource
For systems cheap to create (in-memory services, test containers). Perfect isolation, but slow for heavier resources:

```csharp
var results = await spec.RunTests(context, initialState, testCases, new TestExecutionOptions
{
    BeforeEachAsync = async _ => await testContainer.ResetAsync()
});
```

## 2. Delete what the tests could have created
When the service exposes delete endpoints, delete every entity the inputs can create (the BankAccount sample's approach):

```csharp
var knownAccounts = new[] { "alice", "bob" };

var results = await spec.RunTests(context, initialState, testCases, new TestExecutionOptions
{
    BeforeEachAsync = async _ =>
    {
        foreach (var accountId in knownAccounts)
            await client.DeleteAccount(accountId);
    }
});
```

## 3. Isolate with unique names
For services you can't easily reset (cloud storage accounts, shared databases), give each run or test case its own namespace:

```csharp
var testRunId = Guid.NewGuid().ToString("N")[..8];

var results = await spec.RunTests(context, initialState, testCases, new TestExecutionOptions
{
    BeforeEachAsync = async testCase =>
    {
        var containerName = $"test-{testRunId}-{testCase.Id}";   // unique container per test case
        await storageClient.CreateContainerAsync(containerName);
        context.Register(new ContainerContext(containerName));
    }
});

// Or put the run id into the inputs:
var inputs = new InputSet
{
    createOp.With($"user-{testRunId}-1", "Create user 1"),
    createOp.With($"user-{testRunId}-2", "Create user 2"),
};
```

If requests carry the resource name (account ID, container name), transform them to use the unique name too.
