# Common Patterns in Accordant

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/patterns) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Response-dependent state](#response-dependent-state)
- [HTTP API integration](#http-api-integration)
- [Other patterns](#other-patterns)

## Response-dependent state
When state depends on server-generated values (IDs, timestamps, ETags), capture them from the response:

```csharp
spec.Operation<CreateOrderRequest, ApiResult<Order>>("CreateOrder", (request, state) =>
{
    return Expect.That<ApiResult<Order>>(
               r => r.IsSuccess && !string.IsNullOrEmpty(r.Data.OrderId), "201 with a server-generated OrderId")
           .ThenState<AppState>(
               // receives the response AND a pre-cloned nextState
               (ApiResult<Order> response, AppState nextState) =>
                   nextState.Orders[response.Data.OrderId] = new OrderState
                   {
                       Product = request.Product,
                       Status = OrderStatus.Created
                   },
               mock: () => new ApiResult<Order>
               {
                   Data = new Order { OrderId = Guid.NewGuid().ToString(), Product = request.Product },
                   StatusCode = 201
               });
});
```

During test generation no real server runs, so `mock:` supplies a plausible response for exploring the state space. At execution the mock is ignored and real responses are used.

Later operations validate against the captured values:

```csharp
spec.Operation<string, ApiResult<Order>>("GetOrder", (orderId, state) =>
{
    if (!state.Orders.TryGetValue(orderId, out var order))
        return Expect.That<ApiResult<Order>>(r => r.IsNotFound, $"404: order '{orderId}' doesn't exist").SameState();

    return Expect.That<ApiResult<Order>>(
               r => r.IsSuccess && r.Data.OrderId == orderId && r.Data.Product == order.Product && r.Data.Status == order.Status,
               $"200 with order {orderId}")
           .SameState();
});
```

A later request that needs the generated ID (GetOrder after CreateOrder) needs a request derivation: [request-derivations.md](request-derivations.md). Client-chosen keys need none.

## HTTP API integration
`ApiResult<T>` wraps status and parsed body:

```csharp
public class ApiResult<T>
{
    public T? Data { get; set; }
    public int StatusCode { get; set; }

    public bool IsSuccess => StatusCode >= 200 && StatusCode < 300;
    public bool IsNotFound => StatusCode == 404;
    public bool IsConflict => StatusCode == 409;
    public bool IsBadRequest => StatusCode == 400;
}
```

Bind directly to `HttpClient`:

```csharp
spec.ExecuteWith<HttpClient>()
    .BindAsync<string, ApiResult<User>>("GetUser", async (client, userId) =>
    {
        var response = await client.GetAsync($"/api/users/{userId}");
        return new ApiResult<User>
        {
            StatusCode = (int)response.StatusCode,
            Data = response.IsSuccessStatusCode ? await response.Content.ReadFromJsonAsync<User>() : null
        };
    });
```

Or through a typed client (preferred: one thin method per operation):

```csharp
public class BankApiClient
{
    private readonly HttpClient _client;

    public async Task<ApiResult<decimal>> Withdraw(string accountId, decimal amount)
    {
        var response = await _client.PostAsync($"/accounts/{accountId}/withdraw", JsonContent.Create(new { amount }));
        return await ParseResponse<decimal>(response);
    }
}

spec.ExecuteWith<BankApiClient>()
    .BindAsync<(string, decimal), ApiResult<decimal>>("Withdraw",
        async (c, r) => await c.Withdraw(r.Item1, r.Item2));   // tuple request: r.Item1, r.Item2
```

## Other patterns
- Guard clauses, `Expect.Throws`, tuple requests: [operations.md](operations.md), [quickref.md](quickref.md).
- Timeouts and network uncertainty (`Expect.OneOf`): [indefinite-failures.md](indefinite-failures.md).
- `ValidationResult` and FluentAssertions helpers: [better-error-messages.md](better-error-messages.md).
- Reset strategies: [resetting-state.md](resetting-state.md).
