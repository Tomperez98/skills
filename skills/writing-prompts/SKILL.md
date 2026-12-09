---
name: writing-prompts
description: Applies rules for writing and debugging prompts for LLMs - system and developer messages, task prompts, few-shot examples, long-document prompts, output formats, and agent instructions. Use when writing, reviewing, or fixing a prompt or system prompt, choosing between instructions and examples, structuring context with XML or Markdown, controlling output format or length, prompting reasoning vs non-reasoning models, moving a prompt to a new model, or when a model ignores instructions, over-acts, under-acts, or varies between runs.
---

# Writing prompts

A prompt is a brief for a capable colleague who has none of your context. If a person with minimal background could not follow it, the model cannot either. Models follow instructions literally and closely, so what you leave out is not inferred.

**One rule: state the goal, the reader, the reason, and the done criteria in plain words; change one thing at a time and measure it on fixed examples.**

## Say what you want
- Name the task, the audience for the output, and what a finished result contains. Ask for extras explicitly ("include as many relevant features as possible", "add animations"); the model does not assume more than you asked.
- Give the reason behind a rule. "Output is read aloud by a speech engine, so no ellipses" generalizes to other symbols; "NEVER use ellipses" does not.
- Say what to do, not what to avoid: "write flowing prose paragraphs" beats "no markdown". Match the prompt's own formatting to the output you want; a prompt full of bullets and bold gets bullets and bold back.
- Use numbered steps only when order or completeness matters. Otherwise give the goal and let the model plan.
- Separate action from advice. "Can you suggest changes?" gets suggestions; "Change this function to improve X" gets edits. Set the default once in the system prompt ("implement rather than suggest" or "research and recommend; edit only when asked").
- Raise effort or reasoning level before adding emphasis. Capital letters, MUST, and "if in doubt, use the tool" cause over-triggering on current models. Say "Use this tool when ..." once.

## Structure
- Order: stable material first (role, rules, examples, reference documents), then the changing input, then the question or task last. Long inputs (20k+ tokens) go above the query; ending with the query measurably improves answers. A stable prefix also keeps prompt caching effective.
- Wrap each kind of content in its own tag or heading: `<instructions>`, `<context>`, `<input>`, `<example>`. Use one tag name per concept throughout, nest for hierarchy (`<documents><document index="1"><source>…</source><document_content>…</document_content></document></documents>`), and refer to the tag by name in the instructions.
- Markdown headers organize rules for people and models; XML tags mark where untrusted or variable content begins and ends. Use both, and keep user-supplied data inside tags so it is not read as instructions.
- One sentence of role ("You are a support agent for X") sets tone and focus. Put the real constraints in rules, not in the persona.
- Put authority where it belongs: standing rules in the system or developer message, per-request data and settings in the user message.
- For long documents, ask the model to quote the relevant passages first, then answer from the quotes.

## Examples
- Use 3-5 examples when format, tone, or a labeling rule is hard to describe. Make them relevant to the real inputs, diverse enough that no accidental pattern (length, order, label) repeats, and wrapped in `<example>` tags apart from the instructions.
- Examples are copied closely. If outputs all look alike, vary the examples or describe the range in words.
- Test with held-out inputs, never only the ones shown in the prompt.

## Control the output
- Specify format, length, and fields by showing the target shape. For machine-read output, use structured output or a tool schema with an enum instead of asking for JSON in prose; add retries for the rest.
- Prefilling the assistant turn is unsupported on newer models. Replace it with a direct instruction ("Respond without preamble"), a tag to answer in, structured output, or a tool call; strip stray preamble in code.
- Verbosity differs by model. State the length you want ("two sentences", "no summary of the diff") instead of relying on the default, and ask for progress updates or a closing summary if you want them.
- Math defaults to LaTeX; say "plain text only" and give the replacements if the display cannot render it.

## Reasoning and non-reasoning models
- A reasoning model works from the goal and constraints; hand it the outcome, not the procedure, and skip "think step by step". Tune depth with the effort setting; a ceiling on total output tokens, sized to leave room for reasoning and the answer, is the hard cost limit.
- A non-reasoning model does better with explicit steps and the logic and data the task needs in the prompt. Asking it to reason before the final answer helps on multi-step problems; keep the reasoning and the answer in separate tags.
- When thinking is too eager or too lazy, state the trigger once ("think only for multi-step problems; otherwise answer directly") and, if that fails, change the effort setting.
- If an instruction does not hold at one effort level, test the other levels before rewording it.

## Agent prompts
- Describe each tool's purpose, inputs, and when to prefer it; most tool misuse is a vague description. Say when independent calls should run in parallel and that dependent calls must not guess parameters.
- Add the missing behavior only after you see it. Over-engineering: "only make requested changes; no extra files, abstractions, or validation for cases that cannot occur". Test-gaming: "write the general solution; if a test is wrong or the task infeasible, say so instead of special-casing". Guessing about code: "read a file before making claims about it".
- Give a reversibility rule: act freely on local, reversible steps; ask first for destructive, hard-to-reverse, or externally visible ones (force-push, delete, send message, pay). Prompt text guides; it does not enforce. Gate money movement and deletion with an approval step in code.
- For work that outlives one context window: tell the agent the context is compacted automatically and not to stop early; have it keep tests in a structured file (`tests.json`), free-text progress notes, and git commits; give a startup routine ("read progress.txt, tests.json, git log; run the smoke test"). A fresh window that reads the filesystem often beats compaction.
- Subagents: say when they pay (parallel, independent, isolated context) and when to work directly (single-file edit, sequential steps). Models with a strong delegation habit overuse them without this line.
- For research, give success criteria, ask for cross-checking of sources, and have the agent keep competing hypotheses and confidence in a notes file.
- Keep history append-only when the model's reasoning blocks are passed back; rewriting earlier turns can invalidate them.

## Maintain prompts like code
1. Keep prompts in the repository next to the feature, built from typed inputs, reviewed, and tested like code.
2. Pin the model to a specific snapshot in production. Different snapshots, and reasoning versus non-reasoning models, respond differently to the same prompt.
3. Keep a fixed set of representative inputs, including edge cases, with expected behavior. Change one thing, re-run the set, keep the change only if scores hold.
4. On a model upgrade, re-run the set first, then remove patches written for the old model (emphasis, anti-laziness lines, forced step-by-step) before adding new ones.
5. Fix a recurring failure with a targeted instruction plus its reason, scoped to when it applies. Delete it when the failure stops appearing.
