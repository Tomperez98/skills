# AGENTS.md — Invoicer Agent Operating Manual

Welcome, agent! This document is the single most important file in the repository. Please read ALL of it carefully before doing ANYTHING. It was written by the team over many months and every line matters.

## Table of contents

1. Philosophy
2. How to think
3. Code style
4. Project layout
5. Commands
6. Testing
7. Money
8. Logging
9. Networking
10. Git
11. Communication
12. Final reminders

## 1. Philosophy

We believe in clean, maintainable, readable code. Code is read far more often than it is written, so optimize for the reader. Always leave the codebase better than you found it (the Boy Scout rule). Prefer simple solutions over clever ones. Remember KISS, DRY, YAGNI, and SOLID.

Quality is everyone's responsibility. Be thoughtful. Be careful. Be thorough. Take pride in your work.

It is VERY IMPORTANT that you think deeply about every change. Mistakes are costly. Our customers depend on us.

We value:

- Correctness over speed
- Clarity over cleverness
- Consistency over personal preference
- Small changes over big ones
- Tests over hope

## 2. How to think

- Think step by step before writing any code.
- Before every change, write out your plan in detail.
- After every change, re-read your change and double-check it.
- Then double-check it again.
- If you are unsure, stop and think more.
- Consider edge cases. Consider error cases. Consider performance. Consider security.
- ALWAYS verify your work after every single action.
- NEVER make assumptions.
- Be extra careful with anything involving money.

## 3. Code style

- Use 2 spaces for indentation.
- Use double quotes for strings.
- Use semicolons.
- Use `const` by default, `let` when you must reassign, never `var`.
- Use camelCase for variables and functions, PascalCase for classes.
- Use descriptive names. `invoiceTotal` is better than `t`.
- Keep functions short (under 30 lines if possible).
- Keep files short.
- Avoid deep nesting; prefer early returns.
- Add a comment when the code is not self-explanatory.
- Do not add comments that restate the code.
- Use ES modules (`import`/`export`), not CommonJS.
- Prefer named exports over default exports.
- Use template literals instead of string concatenation.
- Use arrow functions for short callbacks.
- Use `async`/`await` instead of raw promise chains.
- Use strict equality (`===`) always.
- Handle errors; never swallow them silently.
- Prefer pure functions.
- Avoid global mutable state.
- Keep line length reasonable (around 100 characters).
- Format code consistently with the existing code.

## 4. Project layout

- `lib/` — all the business logic lives here
- `lib/billing/` — invoice calculation
- `lib/util/` — helpers
- `spec/` — tests
- `config/default.json` — configuration
- `bin/invoicer` — the CLI entry point

## 5. Commands

Install dependencies first:

```sh
npm install
```

Run the unit tests:

```sh
npm run test:unit
```

Run the type checker:

```sh
npm run typecheck
```

Run the linter (please always run this!):

```sh
npm run lint
```

Run everything:

```sh
npm run ci
```

## 6. Testing

- Write tests for everything.
- Every function should have a test.
- Tests should be fast.
- Tests should be independent.
- Tests should be deterministic.
- Do not test implementation details.
- Use descriptive test names.
- Arrange, act, assert.
- Aim for 100% coverage.
- When you fix a bug, add a test that reproduces it first.
- Do not delete tests to make them pass.
- Do not skip tests.

## 7. Money

Money is the heart of this product, so please be careful.

- Always be careful with rounding.
- Think about currencies.
- All amounts are integer cents. Never use floating point for amounts: no `parseFloat`, no `toFixed` arithmetic, no `* 1.1`. Use `src/money.mjs`.
- Double-check every calculation involving money.
- Discounts are rounded half away from zero (we think; ask before changing).

## 8. Logging

- Log important events.
- Do not log too much.
- Use the logger, not `console.log` directly.
- Use structured fields instead of string interpolation.
- Log at the right level: debug, info, warn, error.
- IMPORTANT: Never log customer email addresses or other personal data. This is a legal requirement.
- Do not log secrets.

## 9. Networking

- Be careful with network calls.
- Network calls can fail; handle failures.
- All outbound HTTP goes through `src/http.mjs` so timeouts apply. Never call `fetch` directly.
- Use timeouts.
- Retry when appropriate.

## 10. Git

- Write good commit messages.
- Use the imperative mood ("Add feature", not "Added feature").
- Keep the subject line under 50 characters.
- Wrap the body at 72 characters.
- Explain what and why, not how.
- Make small, focused commits.
- Do not commit secrets.
- Do not commit generated files.
- Do not commit commented-out code.
- Rebase on main before opening a pull request.
- Squash fixup commits.

## 11. Communication

- Be concise.
- Be clear.
- Explain your reasoning.
- If something is ambiguous, ask.
- If you make a mistake, admit it.
- Summarize what you did at the end.
- List the files you changed.
- Mention any follow-up work.

## 12. Final reminders

- Read this whole file again before you finish.
- Run all the commands in section 5.
- Double-check everything.
- Never log customer emails.
- Never use floats for money.
- Never call fetch directly.
- Think step by step.
- Be careful.
- Thank you for your hard work!
