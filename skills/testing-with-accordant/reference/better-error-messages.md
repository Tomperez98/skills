# Better Error Messages

Adapted from the Accordant docs page [how-to/better-error-messages.md](https://github.com/microsoft/accordant/blob/main/docs/how-to/better-error-messages.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [ValidationResult](#validationresult)
- [FluentAssertions](#fluentassertions)
- [Full pattern](#full-pattern)

A predicate with one explanation (`r => r.Name == n && r.Email == e, "User fields should match"`) says *that* it failed, not which field. Return a `ValidationResult` from the predicate instead. Choose:
- Simple responses (few fields): `ValidationResult`, built in, no dependencies.
- Complex objects and collections: FluentAssertions, rich diffs, one external dependency.

## ValidationResult
Check every field and collect the errors, so one failure lists all differences:

```csharp
Expect.That<Order>(response =>
{
    var errors = new List<string>();
    if (response.OrderId != expectedOrder.OrderId)
        errors.Add($"OrderId: expected '{expectedOrder.OrderId}', got '{response.OrderId}'");
    if (response.Status != expectedOrder.Status)
        errors.Add($"Status: expected '{expectedOrder.Status}', got '{response.Status}'");
    if (response.Items.Count != expectedOrder.Items.Count)
        errors.Add($"Items.Count: expected {expectedOrder.Items.Count}, got {response.Items.Count}");

    return errors.Count == 0 ? ValidationResult.Valid() : ValidationResult.Invalid(string.Join("\n", errors));
})
```

## FluentAssertions
`dotnet add package FluentAssertions`, then convert its exception to a `ValidationResult`. `Excluding` skips server-generated fields you can't predict (timestamps, ETags, versions); `WithStrictOrdering()` makes collection order matter. A helper keeps predicates short:

```csharp
using FluentAssertions;

public static class ExpectHelpers
{
    public static ValidationResult EquivalentTo<T>(T actual, T expected,
        Func<EquivalencyAssertionOptions<T>, EquivalencyAssertionOptions<T>>? config = null)
    {
        try
        {
            if (config != null) actual.Should().BeEquivalentTo(expected, config);
            else actual.Should().BeEquivalentTo(expected);
            return ValidationResult.Valid();
        }
        catch (Exception ex)
        {
            return ValidationResult.Invalid(ex.Message);
        }
    }
}

Expect.That<Todo>(r => ExpectHelpers.EquivalentTo(r, expectedTodo,
    opt => opt.Excluding(x => x.CreatedAt).Excluding(x => x.LastModified).Excluding(x => x.ETag)))
// collections: response.Items.Should().BeEquivalentTo(expectedItems, o => o.WithStrictOrdering());
```

## Full pattern
Check status and null data first, then the payload, and keep an explanation on the outcome:

```csharp
spec.Operation<string, ApiResult<Order>>("GetOrder", (orderId, state) =>
{
    if (!state.Orders.TryGetValue(orderId, out var expectedOrder))
        return Expect.That<ApiResult<Order>>(r => r.IsNotFound, "Order should not exist").SameState();

    return Expect.That<ApiResult<Order>>(response =>
    {
        if (!response.IsSuccess)
            return ValidationResult.Invalid($"Expected success, got {response.StatusCode}");
        if (response.Data == null)
            return ValidationResult.Invalid("Response data was null");
        return ExpectHelpers.EquivalentTo(response.Data,
            new Order { OrderId = orderId, CustomerId = expectedOrder.CustomerId, Status = expectedOrder.Status },
            o => o.Excluding(x => x.CreatedAt).Excluding(x => x.LastModified));
    }, $"Should return order {orderId}")
    .SameState();
});
```
