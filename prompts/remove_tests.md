Delete low-value tests. Don't rewrite them, delete them.

Targets: snapshots, "renders without crashing", copy and class name checks, "was it called" assertions, over-mocked tests, tests of trivial code, and duplicates of the same path.

For each remaining test, name the specific bug it would catch. If you can't, delete it.

Show me the before/after test count and runtime.
