# Testing Any System

Adapted from the Accordant docs page [how-to/testing-any-system.md](https://github.com/microsoft/accordant/blob/main/docs/how-to/testing-any-system.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Choosing the approach](#choosing-the-approach)
- [The spec and the trace format](#the-spec-and-the-trace-format)
- [Validating a sequential trace](#validating-a-sequential-trace)
- [Validating concurrent traces](#validating-concurrent-traces)
- [Generating and exporting test plans](#generating-and-exporting-test-plans)
- [Executing plans outside .NET](#executing-plans-outside-net)
- [Event-based systems](#event-based-systems)

## Choosing the approach
- HTTP/gRPC or other network API: use Accordant normally, binding operations to a .NET client; the server's language doesn't matter.
- Native code (C/C++/Rust) from .NET: [P/Invoke](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/pinvoke) for shared libraries, [COM interop](https://learn.microsoft.com/en-us/dotnet/standard/native-interop/cominterop) for COM components, [C++/CLI](https://learn.microsoft.com/en-us/cpp/dotnet/native-and-dotnet-interoperability) for mixed-mode C++. Then the full workflow applies.
- Calling from .NET isn't practical: the rest of this file. Export test plans to JSON, execute them from your runner, capture traces, validate with `spec.Allows()`.

What carries over to any language: the spec as an **oracle** (given a trace of requests and responses, it says whether every response was correct given the full history), and **state-graph test generation**. The built-in runner, polling, and request derivation are a thin convenience layer, easy to replicate. You need a .NET spec project, a trace format the system can emit (operation name + request + response as JSON), and a validator that calls `spec.Allows()`.

## The spec and the trace format
Define state and operations as usual. No Execute bindings are needed; only Apply logic matters. Request/response types must match the trace's JSON fields. Always give `Expect.That` explanations: they are the violation messages.

```csharp
public record WithdrawRequest(string AccountId, decimal Amount);
public record BankResponse(int StatusCode, decimal? Balance = null)
{
    public bool IsSuccess => StatusCode >= 200 && StatusCode < 300;
    public bool IsNotFound => StatusCode == 404;
    public bool IsBadRequest => StatusCode == 400;
}

spec.Operation<WithdrawRequest, BankResponse>("Withdraw", (request, state) =>
{
    if (!state.Accounts.TryGetValue(request.AccountId, out var balance))
        return Expect.That<BankResponse>(r => r.IsNotFound, $"Account '{request.AccountId}' doesn't exist → expect 404").SameState();
    if (balance < request.Amount)
        return Expect.That<BankResponse>(r => r.IsBadRequest, $"Insufficient funds: {balance} < {request.Amount} → expect 400").SameState();
    var newBalance = balance - request.Amount;
    return Expect.That<BankResponse>(r => r.IsSuccess && r.Balance == newBalance, $"Withdrawal succeeds → expect 2xx with balance {newBalance}")
           .ThenState<BankState>(s => s.Accounts[request.AccountId] = newBalance);
});
```

Accordant prescribes no trace format. A simple one:

```json
[
  { "operation": "CreateAccount", "request": { "AccountId": "alice" }, "response": { "StatusCode": 201, "Balance": 0 } },
  { "operation": "Deposit", "request": { "AccountId": "alice", "Amount": 100 }, "response": { "StatusCode": 200, "Balance": 100 } }
]
```

Requirements: each `operation` matches a spec operation name exactly; `request` and `response` deserialize into the C# types (field names and types match); and the trace starts from a **known initial state**: the system really is in `new BankState()` when the first operation runs. In tests, reset before each trace; for production traces, start from a snapshot or include every state-changing operation from the beginning.

```csharp
public record TraceEntry(
    [property: JsonPropertyName("operation")] string Operation,
    [property: JsonPropertyName("request")] JsonElement Request,
    [property: JsonPropertyName("response")] JsonElement Response);
```

## Validating a sequential trace

```csharp
var trace = JsonSerializer.Deserialize<List<TraceEntry>>(traceJson);
var stateProfile = new StateProfile(new BankState());

for (int i = 0; i < trace.Count; i++)
{
    var entry = trace[i];
    var operation = spec.GetOperation(entry.Operation);
    var request = JsonSerializer.Deserialize(entry.Request.GetRawText(), operation.RequestType);
    var response = JsonSerializer.Deserialize(entry.Response.GetRawText(), operation.ResponseType);

    var (isValid, message, nextProfile) = spec.Allows(operation, request, response, stateProfile);
    if (!isValid)
        throw new Exception($"VIOLATION at step {i} ({entry.Operation}): {message}");
    stateProfile = nextProfile;
}
```

A trace that deposits 50 then withdraws 100 with response 200, balance -50 fails at step 2 with the 400 explanation; the spec caught the bug without running the system.

## Validating concurrent traces
Use an array of **segments**: one entry is sequential, several entries overlapped in time:

```json
[
  [{ "operation": "Deposit", "request": { "AccountId": "alice", "Amount": 100 }, "response": { "StatusCode": 200, "Balance": 100 } }],
  [
    { "operation": "Withdraw", "request": { "AccountId": "alice", "Amount": 60 }, "response": { "StatusCode": 200, "Balance": 40 } },
    { "operation": "Withdraw", "request": { "AccountId": "alice", "Amount": 60 }, "response": { "StatusCode": 400 } }
  ]
]
```

This is linearizable (first withdrawal, then the second sees 40 < 60); two 200s would be a race. Group only operations whose execution windows actually overlapped (use timestamps): over-grouping masks real ordering violations. Keep groups small: checking costs N! orderings.

```csharp
var stateProfile = new StateProfile(new BankState());

foreach (var segment in trace)
{
    var calls = segment.Select(entry =>
    {
        var op = spec.GetOperation(entry.Operation);
        var req = JsonSerializer.Deserialize(entry.Request.GetRawText(), op.RequestType);
        var resp = JsonSerializer.Deserialize(entry.Response.GetRawText(), op.ResponseType);
        return ((IOperation)op, req, resp);
    }).ToList();

    if (calls.Count == 1)
    {
        var (op, req, resp) = calls[0];
        var (isValid, message, next) = spec.Allows(op, req, resp, stateProfile);
        if (!isValid) throw new Exception($"Sequential step failed: {message}");
        stateProfile = next;
    }
    else
    {
        var (concValid, concMessage, nextProfile) = spec.AllowsConcurrent(stateProfile, calls);  // tries every ordering
        if (!concValid) throw new Exception($"RACE CONDITION: {concMessage}");
        stateProfile = nextProfile;
    }
}
```

## Generating and exporting test plans
Sequences can be hand-written, taken from production traffic or fuzzing, or generated. Test generation is optional; trace validation works on any trace.

The spec simulates the system: from the initial state it tries every input, recursing from each new state up to `MaxDepth`, building a state graph:

```csharp
var context = spec.CreateTestingContext();
var rootNode = TestCaseGenerator.ExploreStateSpace(context, new BankState(), inputs,
    new TestGenerationOptions { MaxDepth = 4 });   // StateGraphNode: State, Edges to child nodes
```

Traverse it yourself (shortest paths to a state, all paths of a length, export for another tool), or let `spec.GenerateTests` / `spec.GenerateConcurrentTests` extract sequences ([test-generation.md](test-generation.md)). An algorithm is a delegate `(TestingContext, StateGraphNode) → IList<SequentialTestCase>`, so you can plug in your own. Export to JSON:

```csharp
TestCaseGenerator.SaveSequentialTestCases(context, "test-cases.json", testCases);
TestCaseGenerator.SaveConcurrentTestCases(context, "concurrent-test-cases.json", concurrentTestCases);
```

```json
[
  {
    "Description": "Create alice → Deposit 100",
    "OperationCalls": [
      { "Name": "Create alice", "Input": { "OperationName": "CreateAccount", "Name": "Create alice", "SerializedRequest": "{\"AccountId\":\"alice\"}" } }
    ]
  }
]
```

`OperationName` says what to call, `SerializedRequest` is the JSON payload. Optional fields include `Comments`, `Polling`, `SkipPolling`, `DerivedFromOperationCalls`. Concurrent test cases use `Segments` (each a list of calls run sequentially or concurrently) instead of `OperationCalls`.

## Executing plans outside .NET
The runner resets the system before each test case, executes each call, records the trace, and feeds it back to `spec.Allows()` / `spec.AllowsConcurrent()` in .NET. Execution and validation can be separate: run everything, then validate; the result is the same as the interleaved `RunTests`. It also handles the two conveniences itself:
- Request derivations: an input with `DerivedFromOperationCalls` has `SerializedRequest` null; build the request from the named prior call's response, using the same mapping as the spec's `ConfigureDerivations`.
- Polling: an input's `Polling` (set in the spec, or overridden per input) gives the operation to poll, the wait, and the retry cap. Bound the loop and fail when the cap is hit.

```python
for test_case in test_cases:
    reset_system()  # known initial state
    responses, trace = {}, []
    for call in test_case["OperationCalls"]:
        inp = call["Input"]
        if inp.get("DerivedFromOperationCalls"):
            request = derive_request(inp["OperationName"], inp["DerivedFromOperationCalls"], responses)
        else:
            request = json.loads(inp["SerializedRequest"])
        response = execute_operation(inp["OperationName"], request)
        responses[call["Name"]] = response
        trace.append({"operation": inp["OperationName"], "request": request, "response": response})

        polling = inp.get("Polling")
        if polling and not inp.get("SkipPolling"):
            for _ in range(polling.get("MaxRetryCount", 10)):
                time.sleep(polling.get("WaitTimeInMs", 500) / 1000)
                if is_terminal(execute_operation(polling["Operation"], request)):
                    break
            else:
                raise TimeoutError(f"{inp['OperationName']}: not terminal after MaxRetryCount polls")
    save_trace(test_case["Description"], trace)
```

Round trip: write the spec (.NET) → simulate the state graph → generate plans → export JSON (steps 1-4 whenever the spec changes) → the system's runner executes and records traces → validate with `spec.Allows()` / `spec.AllowsConcurrent()` (steps 5-6 in CI). Non-determinism (timeouts, throttling, eventual consistency) is expressed in the spec: [indefinite-failures.md](indefinite-failures.md).

## Event-based systems
For systems that emit events (messages, webhooks, notifications), model each event as a request with an empty response:

```csharp
public record OrderShippedEvent(string OrderId, string TrackingNumber);
public record Unit;

spec.Operation<OrderShippedEvent, Unit>("OrderShipped", (evt, state) => { /* is this event expected in this state? */ });
```

The trace entry is `{ "operation": "OrderShipped", "request": { ... }, "response": {} }`. Conformance, concurrent validation, and generation work the same.
