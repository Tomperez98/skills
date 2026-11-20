# Verification

Part of the writing-code skill. The core rules in [SKILL.md](../SKILL.md) still apply.

- Verification means running the change, not only testing it. Before commit, drive the flow a user drives: boot the app, seed data, click through or call the endpoint, read the logs.
- For the main path, prefer one end-to-end test over many unit tests. A unit test can pass while the feature is broken, because neither the test nor the code understood the whole task.
- Keep one verify entry point in the repo (a script or a skill) that boots, seeds, drives the main flows, and prints the failing step with its input and output. Keep it fast, deterministic, and next to the code; fix it when it flakes.
- Judge done against a feature map: each user-visible flow, how to reach it, and the expected result. A run that covers the map is evidence; a green suite that never touches it is not.
- Report evidence as the command and its output, or a screenshot of the broken state. Never report "should work".
- Differential tests: when behavior must not change, run the old and new implementations on the same input and diff the results. Use random input plus a sample of real traffic, normalize IDs, timestamps, whitespace, and ordering, and keep a list of approved differences.
- Match the test to the risk: end-to-end catches what users see, property tests catch the edge cases the author did not imagine (round-trip, invariant, idempotency, equivalence), differential catches drift from a known-good system, and deterministic simulation catches timing and fault bugs across many steps ([simulation-testing.md](simulation-testing.md)). Rate each candidate on scope (how much of the program runs), determinism (same seed, same result), and thoroughness (generated inputs, not hand-picked ones), and prefer the test that scores on all three.
- A flaky test teaches the retry reflex: fix the cause, or delete the test and write down why. Never skip, sleep, or retry into green.
- A slow test means fewer runs: keep the cheap checks cheap, run the heavy ones once per change before commit, and name the suite's wall-clock budget.
- Prove the harness can fail: run it against a known-broken build, or revert the fix once, and watch it fail at the right step. A check that cannot fail is not a check.
- Grade the verifier: track reverted merges, changes rejected before merge, and a size-matched control that stayed clean, and report recall before and after verification. Losing bugs the checks had already found means the verifier, not the code, needs work.
- Prune on a schedule: delete tests, harness steps, and rules that no longer catch anything. A suite only grows if nobody trims it.
