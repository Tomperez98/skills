---
name: testing-with-accordant
description: Applies Accordant (Microsoft.Accordant), a model-based testing framework whose executable specs (state plus operations) generate and validate test sequences against a real system in any language, over its HTTP, gRPC, or other API. Use when adding model-based, stateful, or operation-sequence tests to a service, API, or library (Go, Python, Java, Node, Rust, or .NET), writing a spec with [State], spec.Operation, Expect.That, SameState, or ThenState, generating tests with InputSet, GenerateTests, or RunTests, finding race conditions with concurrent tests and linearizability, testing background jobs with polling, validating traces or exported test plans from a system in another language, or debugging a failing Accordant spec.
---

# Testing with Accordant

Accordant is the default for model-based testing: write a spec once, and Accordant explores operation sequences, runs them against the real system, and checks every response. An active workflow skill owns the steps; apply these rules inside each. writing-code's tests reference also applies; tests that need no generated operation sequences stop there.

**One rule: the spec is an oracle for observable behavior, simpler than the implementation.** State holds only what an outside caller needs to predict the next response, never storage details. A spec that repeats the implementation's logic agrees with its bugs.

## Any system, one .NET test project
The spec and its test project are C#; the system can be any language. Don't assume HTTP or .NET: check how the system is started and called, then bind:
- Network API (HTTP, gRPC, a message queue), the default: a standalone .NET test project, each operation bound to a thin typed client returning `ApiResult<T>` (status plus parsed body). The full workflow (generation, `RunTests`, polling, concurrency) applies.
- In-process .NET library: bind to its types directly. Native library (C, C++, Rust): P/Invoke.
- Only when calling from .NET isn't practical (an embedded target, an existing harness in another language that must drive the calls): export JSON test plans for that harness to run and validate the traces it records, so the spec still picks the sequences. Validate recorded traces alone only when the harness can't run arbitrary sequences (fixed scripts, production logs). Read [reference/testing-any-system.md](reference/testing-any-system.md).

## Writing the spec
- One `[State]` `partial` class. Start from a `Dictionary<string, T>` of what exists; add a field only when an operation's expected outcome needs it.
- State holds summaries (lengths, statuses, ids), never full domain state, definitions, or rendered text: Accordant deep-clones state on every transition. Large immutable data → [reference/modeling-large-data.md](reference/modeling-large-data.md).
- Add nondeterminism or a concurrency case only when the behavior demands it: each multiplies generated sequences and memory.
- Each operation is a truth table: a guard clause per error case first, success last. Errors and reads end in `.SameState()`. Mutations end in `.ThenState(s => ...)`, mutating the copy `s`, never the `state` argument.
- Every `Expect.That` asserts status and payload (`r.IsSuccess && r.Data == newBalance`, never any 2xx) and has an explanation naming the case and value (`$"404: key '{key}' doesn't exist"`).
- Several legitimate outcomes → one `Expect.OneOf` entry each. Never loosen a predicate to pass a nondeterministic case.
- Server-generated values (IDs, ETags, timestamps) go into state from the response: read the response-dependent state pattern in [reference/patterns.md](reference/patterns.md) first.
- Start partial: 2-4 related operations (Create, Get, Delete) with the success case and one key error case; get them green, then add cases.
- Write only Accordant calls seen in a reference file (namespace `Microsoft.Accordant`; inputs are `op.With(request, "label")` in an `InputSet`). Unsure of a signature → [reference/quickref.md](reference/quickref.md); never invent an overload.
- Ask the user about domain behavior the code doesn't show (does deleting a user cascade to their todos?). Never guess a rule into the spec.
- Once a spec is in use, keep a database of traces it accepts and replay it after every spec change. Explain each newly rejected trace as an intended behavior change before re-recording; an unexplained rejection is a spec bug.

## Binding, generating, running
- Bind async clients with `BindAsync` and `await`, never `Bind(... .Result)` (deadlocks).
- Check every `spec.Allows` result and carry its returned `StateProfile` into the next call.
- Every polled operation sets `MaxRetryCount` and `WaitTimeInMs` explicitly, sized to the job's real duration (default 50 retries). Every hand-written poll loop has a retry cap or deadline that throws.
- Pin `Microsoft.Accordant` to the version `dotnet add package` resolves, never `Version="*"`.
- Reset in `BeforeEachAsync` with the project's existing mechanism (DB reset, container recreation, deleting known entities, unique IDs per run). A failing reset throws; never swallow its errors (a 404 from a reset hook means the hook is missing, not that state is clean).
- Default `StateCoverage` generation stops at already-visited model states, so history-dependent bugs (Get after Delete, Create after Delete) go untested: use `SequentialTestCaseAlgorithms.CreateTransitionCoverage(maxSequenceLength: N)`, or `CreateRandomWalk(...)` for large state spaces.

## First spec in a project
Copy this checklist and follow it in order:
1. Read the existing integration tests, in any language: how the system starts (process, container, `WebApplicationFactory`), its base URL or entry point, how state is reset. Reuse all of it.
2. .NET repo: `dotnet add package Microsoft.Accordant` in its integration test project, matching its framework (xUnit, NUnit, MSTest). Other repos: a standalone .NET test project in its own directory (`dotnet new xunit`, then add the package); tell the user it needs the .NET SDK.
3. Write the `[State]` class with the user. State design decides everything after it.
4. Write 2-4 related operations.
5. Bind each with `spec.ExecuteWith<TClient>().BindAsync(...)` (`TClient`: the typed API client or library type). Names and request/response types must match the operation exactly. Base URL from config.
6. Add the reset in `BeforeEachAsync`.
7. Build an `InputSet` of 2-5 labelled inputs, one hitting an error case. Generate with `MaxDepth` 3 or 4 and the algorithm rule above ([reference/test-generation.md](reference/test-generation.md)).
8. Run `dotnet test`. On failure read [reference/troubleshooting.md](reference/troubleshooting.md), fix the spec, binding, or reset, and re-run until green. A real implementation bug goes to the user with the failing sequence.
9. Break one predicate (expect the wrong status), confirm a generated test fails at it, restore it.
10. Only then add operations, concurrency, or async work.

Starter key-value spec, for shape only (adapt to the user's domain; don't copy verbatim; it uses the default algorithm): `assets/starter/ExampleState.cs`, `assets/starter/ExampleSpec.cs`, `assets/starter/ExampleTests.cs`.

## Load when the task matches
Read the whole file before starting that part of the task:
- Designing state, nested state, supported property types → [reference/state.md](reference/state.md)
- Images, blobs, or other large data in state (`[SharedState]`, seeded random data) → [reference/modeling-large-data.md](reference/modeling-large-data.md)
- Operations, class-based operations, `Expect.That`, `Expect.OneOf`, exception expectations → [reference/operations.md](reference/operations.md)
- Failure messages that don't say why a response was rejected (`ValidationResult`, FluentAssertions) → [reference/better-error-messages.md](reference/better-error-messages.md)
- Inputs, `GenerateTests` options, coverage algorithms, running tests, visualizing the state graph → [reference/test-generation.md](reference/test-generation.md)
- Resetting the system between generated tests (`BeforeEachAsync` strategies) → [reference/resetting-state.md](reference/resetting-state.md)
- Binding to a network API (HTTP client, `ApiResult<T>`), server-generated IDs → [reference/patterns.md](reference/patterns.md)
- Requests that need values from an earlier response (`Derive.From`, `.When`, `.As`, `.AsVariants`, templates) → [reference/request-derivations.md](reference/request-derivations.md)
- Timeouts, dropped connections, fault injection, outcomes you can't know for sure → [reference/indefinite-failures.md](reference/indefinite-failures.md)
- Race conditions, concurrent tests, linearizability, `MaxConcurrencyLevel` → [reference/concurrency.md](reference/concurrency.md)
- Background jobs, `.Triggers`, polling, liveness → [reference/async-operations.md](reference/async-operations.md), then [reference/step-functions.md](reference/step-functions.md) for custom terminating and non-terminating step functions
- How `spec.Allows` and state profiles check responses, hand-written conformance tests → [reference/conformance-testing.md](reference/conformance-testing.md)
- System that can't be called from .NET, recorded traces, JSON test plans for a runner in another language → [reference/testing-any-system.md](reference/testing-any-system.md)
- Why a spec isn't a fake, or a user wants to reuse a fake as the spec → [reference/models-vs-fakes.md](reference/models-vs-fakes.md)
- Changing an existing spec, or a spec that throws or rejects traces it used to accept (trace databases) → [reference/validating-your-model.md](reference/validating-your-model.md)
- A failing or flaky spec, state mismatches, too many or zero generated tests → [reference/troubleshooting.md](reference/troubleshooting.md)
- Finding, redirecting, or reading test logs, HTTP diagnostic logging → [reference/test-logs.md](reference/test-logs.md)
- Syntax lookup for an API you already understand → [reference/quickref.md](reference/quickref.md)
- Updating the bundled upstream text, or its license terms → [NOTICE.md](NOTICE.md)

Docs: <https://microsoft.github.io/accordant> (API: <https://microsoft.github.io/accordant/api/>). Samples (BankAccount, TodoList, Booking, JobQueue): <https://github.com/microsoft/accordant/tree/main/Samples>.

## Before finishing
Review the diff against this list; fix each miss and re-check until clean:
- [ ] State holds only what predicts responses; no `ThenState` mutates `state`.
- [ ] Error cases before success; every `Expect.That` checks the payload and has an explanation.
- [ ] Nondeterminism uses `Expect.OneOf`, not a loosened predicate.
- [ ] `BindAsync` bindings, every `spec.Allows` result checked, every poll bounded.
- [ ] `BeforeEachAsync` uses the project's reset and fails loudly; the package version is pinned.
- [ ] Generation revisits states (transition coverage or random walk) where behavior depends on history.
- [ ] Every Accordant call matches a signature in a reference file.
- [ ] `dotnet test` passes, and a deliberately broken predicate made a generated test fail.
- [ ] Each reference file the task matched was read and applied.
