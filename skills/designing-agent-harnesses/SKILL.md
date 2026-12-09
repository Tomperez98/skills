---
name: designing-agent-harnesses
description: Applies rules for the structure around an LLM agent - system prompts, tool sets, sub-agents, budgets, timeouts, retries, and review steps - so it helps the model instead of capping it. Use when writing, reviewing, or trimming an agent's system prompt or rules, designing its tools or sub-agent roles, setting token or time limits, adding a verification or reviewer step, running an agent unattended, or when an agent is slow, expensive, stops early, or ignores instructions.
---

# Designing agent harnesses

Every line of structure around a model (a rule, a step, a tool, a role, a limit) was added to patch a weakness. Models improve and the weakness goes; the structure stays and costs tokens, money, and quality. Treat each piece as a hypothesis about the current model, not a fixture.

**One rule: give the goal, the reason, and the completion criteria; add structure only where measurement shows it earns its cost.**

## Patches for gaps the model may no longer have
- Remove "double-check your work", "verify after every action", and a reviewer on every step. Check the finished result once against stated criteria, return the specific failure to the agent, and cap retries.
- Remove scripted reasoning (think-aloud tags, "think step by step", a think tool). Raise the effort setting before adding instructions if work looks shallow.
- Drop boosters (IMPORTANT, MUST, NEVER, "be extra careful"). They are an uncalibrated effort signal that buys extra work on every case. State the rule once, with when it applies and why; keep a hard "never" only for a real boundary.

## Prescribing how, not what
- Replace fixed step orders with the goal and when order or completeness truly matters. A rule decided in advance is wrong somewhere ("no comments" fails in a documented codebase); say "match the surrounding code" and let the model judge.
- Prefer general tools with simple interfaces (shell, SQL, files) to several narrow overlapping ones. Keep a narrow tool where it enforces a boundary (permissions, an audited action) or where testing shows it helps.
- Offer sub-agents and say when delegation pays (independent work, a context too large to share); do not mandate it. Split by the context each part needs, not by job titles. A required specialist duplicates the work the main agent redoes anyway.

## Show the real limits
- Put the actual token budget and time limit where the model sees them, and say whether to finish fast or use what is available. A limit it cannot see cannot be planned around.
- Size budgets for the task, with thinking and tool output included. A budget that is too small makes the agent stop early and hand off notes nothing reads. Keep hard limits as backstops, set well above normal use.
- If it stops early, name the stops to avoid (quitting at a countdown, handing off unfinished work) and keep the stops that are required, such as approvals.
- An unattended agent gets a way to report a broken task or environment (missing file, dead credential, tool failing silently), and someone reads the reports.

## Changing a harness
1. Fix the evidence first: a recorded failure, or a cost or score you can compare.
2. Remove one piece at a time, re-run the same tasks, and keep the removal if score holds and cost does not rise.
3. Add structure only against a failure you reproduced, scoped to when it applies and with its reason, and delete it when the model stops needing it.
