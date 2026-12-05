# Concurrency Testing in Accordant

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/concurrency) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Linearizability](#linearizability)
- [Spec](#spec)
- [Running concurrent tests](#running-concurrent-tests)
- [How a concurrent test is checked](#how-a-concurrent-test-is-checked)
- [Reading a failure](#reading-a-failure)
- [Race patterns and fixes](#race-patterns-and-fixes)
- [Best practices](#best-practices)

## Linearizability
Accordant runs operations simultaneously and checks that the results are **linearizable**: explainable by *some* sequential ordering of the operations. Booking slot "9am" concurrently for Alice and Bob: Alice 200 + Bob 409 is valid (as if Alice went first), and so is the reverse; both 200 is a double-booking bug, since no order explains it.

## Spec
The spec is the ordinary sequential spec; Accordant derives the concurrent checks from it:

```csharp
[State]
public partial class BookingState
{
    public Dictionary<string, string?> Slots { get; set; } = new();  // null = available
}

spec.Operation<string, ApiResult<Slot>>("CreateSlot", (slotId, state) =>
{
    if (state.Slots.ContainsKey(slotId))
        return Expect.That<ApiResult<Slot>>(r => r.IsConflict, $"409: slot {slotId} exists").SameState();
    return Expect.That<ApiResult<Slot>>(r => r.IsSuccess && r.Data.IsAvailable, $"slot {slotId} created available")
           .ThenState<BookingState>(s => s.Slots[slotId] = null);
});

spec.Operation<(string SlotId, string Customer), ApiResult<Slot>>("BookSlot", (request, state) =>
{
    var (slotId, customer) = request;
    if (!state.Slots.TryGetValue(slotId, out var bookedBy))
        return Expect.That<ApiResult<Slot>>(r => r.IsNotFound, $"404: no slot {slotId}").SameState();
    if (bookedBy != null)
        return Expect.That<ApiResult<Slot>>(r => r.IsConflict, $"Already booked by {bookedBy}").SameState();
    return Expect.That<ApiResult<Slot>>(r => r.IsSuccess && r.Data.BookedBy == customer, $"booked by {customer}")
           .ThenState<BookingState>(s => s.Slots[slotId] = customer);
});
```

## Running concurrent tests
Get the sequential tests passing first: if every concurrent test fails, the implementation likely has no concurrency control at all.

```csharp
spec.ExecuteWith<BookingApiClient>()
    .BindAsync<string, ApiResult<Slot>>("CreateSlot", async (c, id) => await c.CreateSlot(id))
    .BindAsync<(string, string), ApiResult<Slot>>("BookSlot", async (c, r) => await c.BookSlot(r.Item1, r.Item2));

var inputs = new InputSet
{
    spec.GetOperation<string, ApiResult<Slot>>("CreateSlot").With("9am", "Create slot"),
    spec.GetOperation<(string, string), ApiResult<Slot>>("BookSlot").With(("9am", "Alice"), "Alice books"),
    spec.GetOperation<(string, string), ApiResult<Slot>>("BookSlot").With(("9am", "Bob"), "Bob books"),
};

var testCases = spec.GenerateConcurrentTests(new BookingState(), inputs,
    new TestGenerationOptions { MaxDepth = 4, MaxConcurrencyLevel = 2 });  // MaxConcurrencyLevel default 3

var context = spec.CreateTestingContext();
context.Register(new BookingApiClient(CreateHttpClient()));
var results = await spec.RunTests(context, new BookingState(), testCases,
    new TestExecutionOptions { BeforeEachAsync = async _ => await ResetDatabase() });

var failures = results.Where(r => !r.Success).ToList();
Assert.IsEmpty(failures, $"Failed: {failures.FirstOrDefault()?.LastFailureMessage}");
```

`MaxConcurrencyLevel` sets how many operations run at once. Higher finds more bugs but checks N! orderings per case; 2-3 is usually enough.

## How a concurrent test is checked
A concurrent test case has a sequential prefix that reaches a known state (`CreateSlot("9am")`), then 2+ operations fired simultaneously (`BookSlot(Alice) || BookSlot(Bob)`), and optionally a sequential suffix that verifies the final state (`GetSlot("9am")`). Accordant tries all N! orderings of the concurrent operations against the spec; if any ordering explains every response the case passes, otherwise it reports a race. Manual checks use `spec.AllowsConcurrent`: [conformance-testing.md](conformance-testing.md).

## Reading a failure

```
FAILURE in concurrent test case:
  Sequential prefix: CreateSlot("9am")
  Concurrent: BookSlot(Alice) || BookSlot(Bob)
  Observed results:
    BookSlot(Alice) → 200 OK, slot booked by Alice
    BookSlot(Bob) → 200 OK, slot booked by Bob
  ERROR: No linearization found!
```

Report it as a result no sequential ordering of the operations can explain.

## Race patterns and fixes
- Double-booking: both requests check `slot.IsAvailable` at once, both see available, both write.
- Lost update: both read balance 100; A saves 150, B saves 130 and overwrites A.
- Counter race: `SetCount(await GetCount() + 1)` is not atomic; use an atomic `UPDATE counters SET value = value + 1`.
- Fixes: database locking (a `Serializable` transaction), optimistic concurrency (compare a concurrency token or ETag and reject on mismatch), or an application-level lock (`SemaphoreSlim(1, 1)` around the critical section).

## Best practices
1. Focus on write-write conflicts: operations that modify the same data.
2. Add reads (GET) to verify the final state.
3. Keep concurrency at 2-3 operations.
4. Reset state properly; concurrent tests are sensitive to leftovers.
5. Run multiple times; races are timing-dependent. Same test passing and failing points to a race, incomplete reset, or external interference.
