# Modeling Large Data

Adapted from the Accordant docs page [how-to/modeling-large-data.md](https://github.com/microsoft/accordant/blob/main/docs/how-to/modeling-large-data.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Which approach](#which-approach)
- [Seeded random data](#seeded-random-data)
- [The SharedState pattern](#the-sharedstate-pattern)

Accordant deep-clones state on every transition (`.ThenState(...)` gets a fresh copy), so a `List<byte> Content` of megabytes is copied on every transition, churning memory and slowing generation.

## Which approach
1. Do you need the actual bytes? If any consistent bytes will do (upload/download behavior, large payloads, reproducibility) and you control data generation, use **seeded random data**: store `(seed, length)` and regenerate on demand.
2. If you must store real content (actual PNG/JPEG files, data from external sources that must persist in state), use **`[SharedState]`**: shared by reference instead of deep-cloned. It needs a fingerprint method and immutability discipline.

## Seeded random data
A seeded generator gives the same bytes for the same seed, so state holds two ints instead of megabytes:

```csharp
[State]
public partial class ImageStoreState
{
    public Dictionary<string, ImageState> Images { get; set; } = new();
}

[State]
public partial class ImageState
{
    public string Name { get; set; }
    public int ContentSeed { get; set; }
    public int ContentLength { get; set; }

    public byte[] GetContent() => GenerateContent(ContentSeed, ContentLength);

    public static byte[] GenerateContent(int seed, int length)
    {
        var random = new Random(seed);
        var bytes = new byte[length];
        random.NextBytes(bytes);
        return bytes;
    }
}

spec.Operation<UploadRequest, ApiResult>("Upload", (request, state) =>
    Expect.That<ApiResult>(r => r.IsSuccess, $"Upload '{request.Name}' succeeds")
        .ThenState<ImageStoreState>(s => s.Images[request.Name] = new ImageState
        {
            Name = request.Name, ContentSeed = request.Seed, ContentLength = request.Length
        }));

spec.Operation<string, ApiResult<byte[]>>("Download", (name, state) =>
{
    if (!state.Images.TryGetValue(name, out var image))
        return Expect.That<ApiResult<byte[]>>(r => r.IsNotFound, $"404: '{name}' doesn't exist").SameState();
    var expectedContent = image.GetContent();
    return Expect.That<ApiResult<byte[]>>(r => r.IsSuccess && r.Data.SequenceEqual(expectedContent), $"200 with '{name}' content")
        .SameState();
});

var inputs = new InputSet
{
    spec.GetOperation("Upload").With(new UploadRequest("img1", Seed: 42, Length: 1024)),
    spec.GetOperation("Upload").With(new UploadRequest("img2", Seed: 123, Length: 10240)),
    spec.GetOperation("Download").With("img1"),
    spec.GetOperation("Download").With("nonexistent"),
};
```

The request carries seed and length; the client regenerates the bytes with `GenerateContent` to send them.

## The SharedState pattern

```csharp
using System.IO.Hashing;

[State]
public partial class ImageState
{
    public string Name { get; set; }

    [SharedState(Fingerprint = nameof(ContentFingerprint))]
    public byte[] Content { get; set; }

    private string ContentFingerprint(byte[] content) =>
        content == null ? "" : XxHash64.HashToUInt64(content).ToString();

    // For List<byte>, the State helper hashes a string:
    // State.ComputeHash64(Convert.ToBase64String(content.ToArray())).ToString()
}
```

- Cloning copies the property by reference: old and new states point to the same object.
- Equality uses the fingerprint: states with equal fingerprints are equal for test generation. `Fingerprint` is required for types Accordant can't hash automatically (like `List<byte>`). The method takes the property type as its single parameter, returns a `string`, and is deterministic. Use XxHash64 (`XxHash64.HashToUInt64` or `State.ComputeHash64`), the hash Accordant uses internally.
- Treat shared data as immutable: never modify it in place, since every state sharing the reference sees the change and the model breaks. Always assign a new instance.
