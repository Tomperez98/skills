namespace Jobs.Tests;

public class JobServiceTests
{
    private static readonly JobService Service = new();

    [SetUp]
    public void ResetState() => Service.Clear();

    [Test]
    public async Task NewJobIsPending()
    {
        var created = await Service.CreateJobAsync("a");
        Assert.That(created.Job, Is.EqualTo(new Job("a", JobStatus.Pending)));
    }

    [Test]
    public async Task UnknownJobIsNotFound()
    {
        var read = await Service.GetJobAsync("missing");
        Assert.That(read.Status, Is.EqualTo(JobResultStatus.NotFound));
    }
}
