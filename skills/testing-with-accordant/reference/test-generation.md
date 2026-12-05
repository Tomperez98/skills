# Test Generation in Accordant

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/test-generation) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [The state graph](#the-state-graph)
- [Inputs and options](#inputs-and-options)
- [Choosing an algorithm](#choosing-an-algorithm)
- [Running tests](#running-tests)
- [Visualizing the state graph](#visualizing-the-state-graph)
- [Common issues](#common-issues)

## The state graph
From the initial state, Accordant applies each input to compute the resulting states, then recurses. Nodes are states, edges are operations. An algorithm extracts test sequences from the graph, which then run against the real system. Resetting between tests: [resetting-state.md](resetting-state.md). Checking single calls by hand: [conformance-testing.md](conformance-testing.md).

## Inputs and options

```csharp
var initialState = new BankState();
var inputs = new InputSet
{
    spec.GetOperation<string, ApiResult<decimal>>("CreateAccount").With("alice", "Create alice"),
    spec.GetOperation<(string, decimal), ApiResult<decimal>>("Deposit").With(("alice", 100m), "Deposit 100"),
    spec.GetOperation<(string, decimal), ApiResult<decimal>>("Withdraw").With(("alice", 30m), "Withdraw 30"),
    spec.GetOperation<(string, decimal), ApiResult<decimal>>("Withdraw").With(("alice", 200m), "Withdraw 200 (overdraft)"),
    spec.GetOperation<string, ApiResult<decimal>>("DeleteAccount").With("alice", "Delete alice"),
};

var testCases = spec.GenerateTests(initialState, inputs, new TestGenerationOptions
{
    MaxDepth = 5,
    StateConstraint = state =>          // prune states to prevent explosion
    {
        var s = (BankState)state;
        return s.Accounts.Count <= 2 && s.Accounts.Values.All(b => b <= 500);
    }
});
```

`TestGenerationOptions`: `MaxDepth` (max sequence length, default 5), `StateConstraint` (prune states, default none), `MaxConcurrencyLevel` (concurrent generation, default 3), `SequentialTestCaseAlgorithm` (how paths are extracted, default `StateCoverage`).

## Choosing an algorithm
- `SequentialTestCaseAlgorithms.StateCoverage` (default): visits each unique state at least once. It doesn't extend paths into states already visited, so sequences that return to an earlier state (Delete then Get, Delete then re-Create) may never run.
- `SequentialTestCaseAlgorithms.CreateTransitionCoverage(maxSequenceLength: 4)`: exercises every edge, so it covers history-dependent behavior; can generate many tests.
- `SequentialTestCaseAlgorithms.CreateRandomWalk(numberOfWalks: 200, maxWalkLength: 8, seed: 42)`: samples paths probabilistically, good for large state spaces; the seed makes it reproducible.

```csharp
var options = new TestGenerationOptions
{
    MaxDepth = 4,
    SequentialTestCaseAlgorithm = SequentialTestCaseAlgorithms.CreateTransitionCoverage(maxSequenceLength: 4)
};
```

## Running tests

```csharp
var context = spec.CreateTestingContext();
context.Register(new BankApiClient(httpClient));

var results = await spec.RunTests(context, initialState, testCases, new TestExecutionOptions
{
    BeforeEachAsync = async _ => await ResetDatabase()
});

var failures = results.Where(r => !r.Success).ToList();
Assert.IsEmpty(failures, $"Failed: {failures.FirstOrDefault()?.LastFailureMessage}");
```

`TestExecutionOptions`: `BeforeEachAsync` (reset before each test case), `AfterEachAsync` (cleanup after each), `OnStepExecuted` (log each operation's request and response).

## Visualizing the state graph

```csharp
var dot = spec.VisualizeStateSpace(initialState, inputs, new TestGenerationOptions { MaxDepth = 3 },
    new VisualizationOptions
    {
        NodeLabelLambda = node =>   // optional custom node labels
        {
            var state = (BankState)node.State;
            return $"Accounts: {state.Accounts.Count}\\nTotal: {state.Accounts.Values.Sum()}";
        }
    });
File.WriteAllText("state-graph.dot", dot);  // dot -Tpng state-graph.dot -o state-graph.png
```

## Common issues
- Too many test cases: reduce `MaxDepth`, add a `StateConstraint`, use fewer or more targeted inputs.
- Tests failing unpredictably: check that `BeforeEachAsync` really resets state, that async operations complete (timing), and that inputs match what the spec expects.
