# Simulation testing

Part of the writing-code skill. The core rules in [SKILL.md](../SKILL.md) still apply.

Deterministic simulation testing (DST) runs the program against a simulated environment from one seed, checks properties after every step, and turns any failure into a replayable seed. It fits any program with an environment, not only distributed systems: a web app (user actions, third-party APIs), a worker (queues, retries, clocks), a control loop (sensors, interrupts, timers).
- Reach for it when bugs come from timing, ordering, retries, or faults across many steps, where example tests only find what the author imagined.
- Split the program into a deterministic machine and its environment. The machine is single-threaded or deterministically scheduled and does no IO itself: inputs in, state transitions and requested effects out. Clock, network, storage, randomness, user input, third-party APIs, and sensors sit behind interfaces the test replaces.
- Grow the machine: put new logic inside it and reach the outside world only through the environment interfaces. Code outside the machine is not simulated; cover it with integration tests against the real dependency.
- Derive every random choice from one seed: inputs, fault timing, message order, latency. Same code and same seed give the same run, always. Prove it by running one seed twice and diffing the event traces.
- Make the simulator hostile. Inject faults far above production rates: dropped, delayed, duplicated, and reordered messages, failed and torn writes, crashes and restarts mid-operation, clock jumps, malformed input. A path that "never happens" should run every few hundred steps.
- Simulated time never waits. Advance the clock to the next scheduled event or tick, so a month of simulated time runs in minutes.
- Check properties after every step, not only at the end. Safety: invariants that must always hold (an empty cart can't check out, a price is never negative). Liveness: once faults stop, the system settles within a named number of steps.
- On failure, exit with the seed and step number and print the replay command. Shrink the run, then keep the seed as a regression test.
- Run a fixed seed set in the merge gate and fresh seeds in a scheduled run with a wall-clock budget. Log every seed that ran.
- Prove the simulator can find bugs: plant a known bug and confirm a seed catches it within the budget. A simulator that finds nothing may be too gentle.
- A simulated dependency that behaves differently from the real one finds false bugs and hides real ones. Check each simulator against the real dependency with the same contract tests, and update both together.
