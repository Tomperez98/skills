namespace TodoApp.Tests;

public class TodoServiceTests
{
    private static readonly TodoService Service = new();

    [SetUp]
    public void ResetState() => Service.Clear();

    [Test]
    public async Task CreatedTodoCanBeRead()
    {
        var created = await Service.CreateAsync("a", "buy milk");
        Assert.That(created.Status, Is.EqualTo(TodoStatus.Created));

        var read = await Service.GetAsync("a");
        Assert.That(read.Status, Is.EqualTo(TodoStatus.Ok));
        Assert.That(read.Todo, Is.EqualTo(new Todo("a", "buy milk")));
    }

    [Test]
    public async Task UnknownTodoIsNotFound()
    {
        var read = await Service.GetAsync("missing");
        Assert.That(read.Status, Is.EqualTo(TodoStatus.NotFound));
    }
}
