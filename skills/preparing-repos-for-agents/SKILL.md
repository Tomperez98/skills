---
name: preparing-repos-for-agents
description: Applies rules for making a repository safe and fast for coding agents to work in - one local check command, tests that cannot hang, rules files (AGENTS.md, CLAUDE.md) whose every rule names the check that enforces it, lint bans that route clocks, env, network, and logging through one module, ratchets for existing violations, hermetic fixtures, output agents can read, and plans, status, and decision records for multi-session work. Use when setting up, auditing, or trimming a repo's agent setup, writing or shortening AGENTS.md or CLAUDE.md, adding a check script, when agents run stale commands, hang the test run, ignore written rules, or redo each other's work, or when several agents share a repo across days.
---

# Preparing repos for agents

An agent learns a repo from its rules file and trusts only what a check proves. Each session starts cold, so whatever the repo leaves unstated gets guessed, and whatever it states without enforcing gets broken.

**One rule: one command proves a change, and every rule worth writing down names the check that fails when it is broken.**

## The check command
- Give the repo one entry point (for example `scripts/check`) that runs every local gate in a fixed order: format, lint and bans, structural checks, then tests. The rules file tells agents to run it and never the raw test runner. CI runs the same command or a subset of it, never a step the command lacks.
- Let it take a filter (`scripts/check invoice`) that runs the fast gates plus only the matching tests, so the inner loop takes seconds. The full run is what "done" means.
- Print a banner for each stage and exit with a distinct code per stage, documented at the top of the script, so a failure names its gate without anyone reading the whole log.
- Bound every test with a timeout that kills the hung test and names it. A runner that only marks a timed-out test as failed, while its process or open handles keep running, does not bound the run. Plant a test that never finishes and confirm the command exits nonzero in seconds.
- Treat warnings as errors inside the check. A lint is then either allowed or denied, and nothing piles up at "warn".
- Install from the lockfile and pin toolchain versions in the repo. When an optional tool is missing, fall back and print how to install it rather than skipping silently.

## The rules file
- Keep it under about 100 lines of pointers, in this order: how changes land (branches, who merges, paths that need an owner's review), product rules, a repo map (area → paths → the doc to read before touching it), invariants, then the verification commands verbatim, including filtered runs and the commands that regenerate fixtures or goldens.
- Every invariant names its enforcer in parentheses: the script, ban, or test that fails when it breaks, such as "(`scripts/check` bans `parseFloat` in `src/`)" or "(`every_setting_has_a_cli_key`)". A rule with no enforcer gets one now, or is kept as advice only if agents demonstrably get it wrong without it.
- Every command and path in it must exist: run each command after editing the file. One stale command teaches agents to distrust the rest.
- Cut what the formatter, linter, or model already does: style lists, "write clean code", "think step by step", "double-check everything", and repeated reminders. Say each rule once, with its reason.
- Where agents pick the wrong approach, write a decision list ("Behavior across several requests → integration test; a single pure function → property test").
- Link out instead of copying. A docs index lists each doc with one line saying what it holds, and area detail lives in the doc the repo map points to.

## Chokepoints and bans
- Route each ambient effect through one module: the clock, environment and config, randomness, outbound network, subprocesses, filesystem locations, and logging. Ban direct calls outside that module with the linter's disallowed-call list, or with a short script in the check when the linter cannot express it. Each ban's message names the module to use and why. A written "don't read the clock directly" with no ban is ignored.
- Enforce data rules inside the chokepoint as well as at the call site: the logger redacts emails and tokens whatever field holds them, and the money type rejects fractions. A ban catches the call; the chokepoint catches the data.
- Plant each banned call once and confirm the check fails with the ban's message, then remove it.

## Ratchets for existing violations
- Do not lower a rule because old code breaks it. Record each existing offender's current value (file length, error count) in an exceptions file that the check enforces and that only goes down, with a command that rewrites it after a fix. New code meets the rule, and old code cannot get worse.
- Cap file length, because every agent reads the file whole: warn around 800 lines and fail around 1,500, counting test code separately.
- For a lint with many existing violations, set it to allowed with a comment naming the target level, the remaining count, and the tracking item, and deny it when the count reaches zero.

## Hermetic, observable tests
- Make every nondeterministic input explicit: clock, seed, task order, and external replies. Tests never touch the real network, devices, live credentials, or the user's data. Provide fixture switches (an environment variable that points at a recorded input, a no-device mode) and set them inside the check.
- Stand in for external services only, at the network boundary, and run the real code inside it.
- Give agents a way to see results: headless renders of named fixture screens to images, goldens rewritten by one documented command in the same change and each changed image looked at, and CLIs with machine-readable output, documented exit codes, one-line usage errors, and a `doctor` command that reports missing tools.
- See every check fail once. When adding a check, plant the bug it exists to catch, and keep that switch in examples (`--plant-bug` fails, `--fixed` passes).
- Check the docs: extract marked code blocks and run them, and confirm every command a doc shows names a real subcommand and flag.

## How agents work in the repo
- A feature lands complete in one change: code, tests, docs, an example if the repo keeps them, new checks, and the project's own agent skill when its API changes.
- Stay in scope. Report problems outside the task instead of fixing them.
- Commit bodies end with a `User decisions:` list of choices the user made, so the next agent can tell intent from improvisation.
- On a shared machine, signal processes by exact PID, never by name pattern, and cap build parallelism.
- Put owner review on CI configuration and release scripts, and give build jobs no secrets.
- A project that agents will use (a CLI, a library) ships its own skill in the repo, versioned, updated with the API in the same change, and printable from the tool itself.
- Plans, status, decision records, and handing work between sessions or parallel agents → read [reference/plans.md](reference/plans.md).

## Setting up or auditing a repo
1. Read the rules files, README, CI configuration, scripts, and manifests. Run every documented command and list which fail or do not exist.
2. Build or repair the check command. Plant a failing test, a test that never finishes, and each banned call; confirm each one fails with its stage's exit code; remove them.
3. Write or trim the rules file so each invariant names its enforcer and every command in it runs.
4. Run the full check clean. Report which rules are now enforced and which remain advice.
