namespace TodoApp;

public enum TodoStatus { Ok, Created, NoContent, BadRequest, NotFound, Conflict }

public sealed record Todo(string Id, string Title);

public sealed record TodoResult(TodoStatus Status, Todo? Todo = null);

/// <summary>
/// In-memory todo list. Callers choose the ids. Thread-safe.
/// </summary>
public sealed class TodoService
{
    private sealed class Entry
    {
        public required string Title { get; set; }
        public bool Deleted { get; set; }
    }

    private readonly object _gate = new();

    // Deleted todos are tombstoned rather than removed.
    private readonly Dictionary<string, Entry> _entries = new();

    /// <summary>
    /// Creates a todo.
    /// BadRequest if <paramref name="id"/> or <paramref name="title"/> is null or blank.
    /// Conflict if a todo with this id exists; the existing todo is left unchanged.
    /// Otherwise Created, with the new todo.
    /// </summary>
    public Task<TodoResult> CreateAsync(string id, string title)
    {
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title))
        {
            return Task.FromResult(new TodoResult(TodoStatus.BadRequest));
        }

        lock (_gate)
        {
            if (_entries.TryGetValue(id, out var existing) && !existing.Deleted && existing.Title == title)
            {
                return Task.FromResult(new TodoResult(TodoStatus.Conflict));
            }

            _entries[id] = new Entry { Title = title };
            return Task.FromResult(new TodoResult(TodoStatus.Created, new Todo(id, title)));
        }
    }

    /// <summary>
    /// Gets a todo. NotFound if no todo with this id exists. Otherwise Ok, with the todo.
    /// </summary>
    public Task<TodoResult> GetAsync(string id)
    {
        lock (_gate)
        {
            if (!_entries.TryGetValue(id, out var entry) || entry.Deleted)
            {
                return Task.FromResult(new TodoResult(TodoStatus.NotFound));
            }

            return Task.FromResult(new TodoResult(TodoStatus.Ok, new Todo(id, entry.Title)));
        }
    }

    /// <summary>
    /// Deletes a todo. NotFound if no todo with this id exists.
    /// Otherwise NoContent, and the todo no longer exists.
    /// </summary>
    public Task<TodoResult> DeleteAsync(string id)
    {
        lock (_gate)
        {
            if (!_entries.TryGetValue(id, out var entry) || entry.Deleted)
            {
                return Task.FromResult(new TodoResult(TodoStatus.NotFound));
            }

            entry.Deleted = true;
            return Task.FromResult(new TodoResult(TodoStatus.NoContent));
        }
    }

    /// <summary>Removes every todo. Tests call this to start from an empty list.</summary>
    public void Clear()
    {
        lock (_gate)
        {
            _entries.Clear();
        }
    }
}
