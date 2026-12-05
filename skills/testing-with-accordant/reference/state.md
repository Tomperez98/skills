# Designing State in Accordant

Adapted from [microsoft/accordant](https://github.com/microsoft/accordant/tree/main/agent/skills/state) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

State is what an external observer needs to predict an operation's response. For each field ask: "Does any operation need this to determine its response?" If not, leave it out.

## The [State] attribute
`[State]` on a `partial` class source-generates deep cloning (for immutable transitions), equality (state deduplication), and hashing (state graph exploration). Without it, or without `partial`, cloning and equality don't work. Every nested state class needs its own `[State]` too, or it isn't cloned properly:

```csharp
[State]
public partial class AppState
{
    public Dictionary<string, UserState> Users { get; set; } = new();
}

[State]
public partial class UserState
{
    public string Name { get; set; } = string.Empty;
    public Dictionary<string, TodoState> Todos { get; set; } = new();
}

[State]
public partial class TodoState
{
    public string Title { get; set; } = string.Empty;
    public bool Completed { get; set; } = false;
}
```

## What to leave out
- Implementation concerns: EF entities, connection strings, `LastModified` when no response depends on it. `Dictionary<string, decimal> Accounts` (just balances) beats `Dictionary<string, AccountEntity>`.
- Unbounded history (`List<AuditEntry> AuditLog`, `BalanceHistory`): it grows without limit and slows state exploration.
- Large values: use `[SharedState]` or seeded data, see [modeling-large-data.md](modeling-large-data.md). Shared values are shallow-copied, so never modify one after setting it.

## Supported property types
- Primitives: `int`, `string`, `decimal`, `bool`, `DateTime`, `Guid`, etc.
- Collections: `Dictionary<K,V>`, `List<T>`, `HashSet<T>`.
- Other `[State]` classes, and any enum.
- Dictionary keys: `string`, `int`, `long`, `Guid` only. Keys are sorted during serialization for consistent hashing.

Transitions (`.SameState()`, `.ThenState(...)`, response-dependent state) are in [operations.md](operations.md) and [patterns.md](patterns.md).
