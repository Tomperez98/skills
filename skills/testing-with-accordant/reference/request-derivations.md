# Request Derivations

Adapted from the Accordant docs page [concepts/request-derivations.md](https://github.com/microsoft/accordant/blob/main/docs/concepts/request-derivations.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [When you need one](#when-you-need-one)
- [Configuring derivations](#configuring-derivations)
- [Templates](#templates)
- [Variants](#variants)
- [Polling](#polling)

A request derivation tells the framework how to build one operation's request from an earlier operation's request and response (server-generated IDs, ETags for optimistic concurrency, auth tokens). Working example: [TodoList-Extended sample](https://github.com/microsoft/accordant/tree/main/Samples/TodoList-Extended).

## When you need one
The question: can a valid request be built without data from a prior operation?
- No, it needs a server-generated value (ID, ETag, token): write a derivation.
- Polling operations: write one even when the ID came from the original request (see [Polling](#polling)).
- Yes (client-chosen keys, fixed test data): no derivation. A key-value store where the client picks `"my-key"` for CreateItem, GetItem, and DeleteItem needs none; the generator already explores every ordering.
- Derivations matter only for the framework's test execution (`RunTests`). Hand-built test cases checked with `spec.Allows` or `spec.AllowsConcurrent` don't need them.

How the executor uses them: it stores every request/response pair; before calling an operation with derivations it looks up the stored source pair, runs `.When()`, and if it passes calls `.As()` to build the request.

## Configuring derivations
Inline operations (`spec.Operation<TReq, TResp>(...)`): call `ConfigureDerivations` after defining the operation:

```csharp
// CreateTodo takes a CreateTodoRequest and returns a CreateTodoResponse; GetTodo takes the todoId string.
spec.ConfigureDerivations("GetTodo",
    Derive.From<CreateTodoRequest, CreateTodoResponse, string>("CreateTodo")
        .When((createReq, createResp) => createResp.IsSuccess)
        .As((createReq, createResp) => createResp.TodoId));
```

Class-based operations (`Operation<TReq, TResp, TState>`): override `DerivedFrom`:

```csharp
public class GetItemOperation : Operation<string, GetItemResponse, StoreState>
{
    public override IReadOnlyList<RequestDerivation> DerivedFrom => new[]
    {
        Derive.From<CreateItemRequest, CreateItemResponse, string>("CreateItem")
              .As((req, resp) => resp.GeneratedKey)
    };
}
```

- `Derive.From<TSourceReq, TSourceResp, TDerivedReq>("SourceOperation")`: the source operation's request type, its response type, the derived request type, and the source operation's name.
- `.When((req, resp) => resp.IsSuccess && resp.GeneratedKey != null)`: when false the derivation is skipped and no request is produced, so the target isn't called with garbage after a failed source. Omit only when every response is usable; most real APIs need it.
- `.As((req, resp) => ...)`: builds the derived request from the source request and response; runs only when `.When()` passes or is absent.

## Templates
For data from neither source request nor response (test data you want to vary), set `TestGenerationOptions.RequestTemplates` and use the three-argument `.As()`:

```csharp
var options = new TestGenerationOptions
{
    RequestTemplates = new Dictionary<string, Func<object>>
    {
        ["UpdateTodo"] = () => new UpdateTodoTemplate { Category = "Work", Priority = "High" }
    }
};

Derive.From<CreateTodoRequest, CreateTodoResponse, UpdateTodoRequest>("CreateTodo")
    .As((createReq, createResp, template) =>
    {
        var t = (UpdateTodoTemplate)template;
        return new UpdateTodoRequest { TodoId = createResp.TodoId, Category = t.Category, Priority = t.Priority };
    })
```

The factory may return different values per call (random, or cycling a list) to vary test data.

## Variants
`.AsVariants()` returns labelled requests from one source response; the framework explores each, and the labels appear in test output:

```csharp
Derive.From<CreateOrderRequest, CreateOrderResponse, OrderActionRequest>("CreateOrder")
    .AsVariants((req, resp) => new Dictionary<string, OrderActionRequest>
    {
        ["Approve"] = new OrderActionRequest { OrderId = resp.OrderId, Action = OrderAction.Approve },
        ["Reject"] = new OrderActionRequest { OrderId = resp.OrderId, Action = OrderAction.Reject, Reason = "Failed validation" },
        ["Cancel"] = new OrderActionRequest { OrderId = resp.OrderId, Action = OrderAction.Cancel }
    })
```

## Polling
A poll operation always gets a derivation; take the ID from wherever it lives:

```csharp
// Client chose the jobId: pass it through from the request
Derive.From<string, CreateJobResponse, string>("CreateJob")
    .As((jobId, resp) => jobId)

// Server generated the jobId: extract it from the response
Derive.From<CreateJobRequest, CreateJobResponse, string>("CreateJob")
    .When((req, resp) => resp.IsSuccess)
    .As((req, resp) => resp.JobId)
```

Polling setup: [async-operations.md](async-operations.md).
