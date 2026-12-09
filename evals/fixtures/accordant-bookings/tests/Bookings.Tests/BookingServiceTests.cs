namespace Bookings.Tests;

public class BookingServiceTests
{
    private static readonly BookingService Service = new();

    [SetUp]
    public void ResetState() => Service.Clear();

    [Test]
    public async Task BookedSlotCanBeRead()
    {
        await Service.CreateSlotAsync("9am");
        var booked = await Service.BookSlotAsync("9am", "alice");
        Assert.That(booked.Status, Is.EqualTo(BookingStatus.Ok));

        var read = await Service.GetSlotAsync("9am");
        Assert.That(read.Slot, Is.EqualTo(new Slot("9am", "alice")));
    }

    [Test]
    public async Task UnknownSlotIsNotFound()
    {
        var read = await Service.GetSlotAsync("missing");
        Assert.That(read.Status, Is.EqualTo(BookingStatus.NotFound));
    }
}
