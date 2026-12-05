# Test Logs

Adapted from the Accordant docs page [how-to/test-logs.md](https://github.com/microsoft/accordant/blob/main/docs/how-to/test-logs.md) (MIT, see [NOTICE.md](../NOTICE.md)). [SKILL.md](../SKILL.md) wins on conflict.

## Contents
- [Where logs go](#where-logs-go)
- [Output directory](#output-directory)
- [Redirecting, timestamps, custom lines](#redirecting-timestamps-custom-lines)
- [HTTP diagnostic logging](#http-diagnostic-logging)

## Where logs go
Each run writes `test-runner.txt` (test case descriptions, operation requests and responses, validation results, success/failure messages) to a timestamped folder next to the test assembly: `bin/Debug/<tfm>/test-logs/<yyyy-MM-dd-HH-mm-ss-ms>/test-runner.txt`. To find them: the test output prints the directory; otherwise look under `test-logs/` in the output directory and take the newest folder.

## Output directory

```csharp
Logger.AsyncLocalOutputDirectory.Value = Path.Combine("test-results", runId);  // all logs; a predictable path for CI

using (new Logger(outputDirectory: specialDir))   // only inside this block, then back to the previous directory
{
    await spec.RunTests(...);
}
```

## Redirecting, timestamps, custom lines
`Logger.LogLambda` replaces the file sink with any sink:

```csharp
Logger.LogLambda = logLine => Console.WriteLine(logLine);
Logger.LogLambda = logLine => _output.WriteLine(logLine);      // xUnit: ITestOutputHelper from the test class constructor
Logger.LogLambda = logLine => TestContext.WriteLine(logLine);  // NUnit in [SetUp]; MSTest in [TestInitialize] with a TestContext property
```

Several destinations: write to each inside one lambda.

```csharp
Logger.AsyncLocalEmitTimestamp.Value = true;     // prefix each line with a timestamp
Logger.Log($"Applying CreateUser for '{userId}'"); // your own line, anywhere, including inside Apply
using (new Logger(indent: true))                  // indent lines logged inside the block
{
    Logger.Log("Checking field A");
}
using (new Logger(indent: true, emitTimestamp: true, outputDirectory: path)) { /* scoped settings combine */ }
```

## HTTP diagnostic logging
With `HttpExecutable` for HTTP operations:

```csharp
var httpExecutable = new HttpExecutable
{
    EmitDiagnosticLogs = true,    // log method, URL, status, body
    EmitCorrelationId = true,     // [abc123] prefix to trace one request
    MaxLogLineLength = 4096,      // default 2KB
    TrimLogLinesIfTooLong = true  // truncate long responses
};
httpExecutable.LogLineEmitter = logLine => _httpLogger.LogDebug(logLine);  // default: Logger.Log()
```
