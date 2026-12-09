namespace Bookings;

public enum BookingStatus { Ok, Created, BadRequest, NotFound, Conflict }

public sealed record Slot(string Id, string? BookedBy);

public sealed record BookingResult(BookingStatus Status, Slot? Slot = null);

/// <summary>
/// In-memory booking calendar. Callers choose the slot ids. Safe to call from many threads at once:
/// concurrent calls behave as if they ran one at a time in some order.
/// </summary>
public sealed class BookingService
{
    private readonly object _gate = new();
    private readonly Dictionary<string, string?> _slots = new();

    /// <summary>
    /// Creates an available slot.
    /// BadRequest if <paramref name="id"/> is null or blank. Conflict if the slot exists.
    /// Otherwise Created, with the unbooked slot.
    /// </summary>
    public Task<BookingResult> CreateSlotAsync(string id)
    {
        if (string.IsNullOrWhiteSpace(id))
        {
            return Task.FromResult(new BookingResult(BookingStatus.BadRequest));
        }

        lock (_gate)
        {
            if (_slots.ContainsKey(id))
            {
                return Task.FromResult(new BookingResult(BookingStatus.Conflict));
            }

            _slots[id] = null;
            return Task.FromResult(new BookingResult(BookingStatus.Created, new Slot(id, null)));
        }
    }

    /// <summary>
    /// Books a slot for a customer.
    /// BadRequest if <paramref name="customer"/> is null or blank. NotFound if the slot does not exist.
    /// Conflict if the slot is already booked, by anyone; the existing booking is left unchanged.
    /// Otherwise Ok, with the slot booked by <paramref name="customer"/>.
    /// </summary>
    public async Task<BookingResult> BookSlotAsync(string id, string customer)
    {
        if (string.IsNullOrWhiteSpace(customer))
        {
            return new BookingResult(BookingStatus.BadRequest);
        }

        string? bookedBy;
        lock (_gate)
        {
            if (!_slots.TryGetValue(id, out bookedBy))
            {
                return new BookingResult(BookingStatus.NotFound);
            }
        }

        if (bookedBy is not null)
        {
            return new BookingResult(BookingStatus.Conflict);
        }

        await Task.Delay(5); // simulated write to the booking store

        lock (_gate)
        {
            _slots[id] = customer;
        }

        return new BookingResult(BookingStatus.Ok, new Slot(id, customer));
    }

    /// <summary>Gets a slot. NotFound if it does not exist. Otherwise Ok, with the slot.</summary>
    public Task<BookingResult> GetSlotAsync(string id)
    {
        lock (_gate)
        {
            return Task.FromResult(_slots.TryGetValue(id, out var bookedBy)
                ? new BookingResult(BookingStatus.Ok, new Slot(id, bookedBy))
                : new BookingResult(BookingStatus.NotFound));
        }
    }

    /// <summary>Removes every slot. Tests call this to start from an empty calendar.</summary>
    public void Clear()
    {
        lock (_gate)
        {
            _slots.Clear();
        }
    }
}
