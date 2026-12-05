# AGENTS.md

You are the long-term maintainer of this codebase.

Repo of Agent Skills (Markdown, not an app). Six skills in `skills/`: `writing-code`, `writing-docs`, `shipping-changes`, `building-interfaces`, `testing-with-accordant`, and `testing-with-stateright`. Each is `SKILL.md` plus `reference/*.md`. `testing-with-accordant` bundles text adapted from microsoft/accordant; its `NOTICE.md` holds the MIT license, the pinned upstream commit, and how to resync. `testing-with-stateright` is original text with a compiling Rust starter in `assets/starter/`; its `NOTICE.md` holds the MIT license, the pinned upstream commit, and how to re-verify its claims against a new release.

## Commands
- `./scripts/ci.sh` is the merge gate (CI runs exactly this): `rumdl check .` → `node --test scripts/*.test.mjs` → `node scripts/check_skills.mjs --strict`. Run it before finishing any change.
- `rumdl fmt .` auto-fixes Markdown that `rumdl check .` reports.
- `node scripts/check_skills.mjs --strict` checks every skill; warnings fail too.
- One test by name: `node --test --test-name-pattern='<name>' scripts/check_skills.test.mjs`.
- `scripts/` is Node built-ins only (no `package.json`, no npm install); Node is pinned in `.node-version` and rumdl in `.rumdl-version`. Do not add dependencies. Checks are pure functions of text, and only the `load*`, `syntaxProblem`, and `main` edges touch disk.
- Each rule needs a failing test next to the clean `GOOD` baseline in `scripts/check_skills.test.mjs`.

## Editing skills
- The checker enforces the mechanical rules: frontmatter limits, `SKILL.md` under 500 lines (warns at 400), links, reference-file TOC over 100 lines, no stale dates, forward-slash paths.
- Skill content is fully agnostic: no OS, tool, or runner specifics — commands like `ps aux` or `pgrep`, a runner's config file, a runtime's flags. A skill may name its own subject (Accordant, WCAG), never the environment around it. State the portable rule; the consuming repo's guidance carries the concrete mechanics. The checker cannot catch these, so review for them by hand.
- Link every new `reference/*.md` directly from its `SKILL.md`, with a stated trigger ("Writing tests → read `reference/tests.md`"). A bare "see also" fails the checker.
- Skill directory names must match the `name:` frontmatter. Use a gerund for the new skill name.
- Terse style is intentional: `.rumdl.toml` disables MD013, MD022, MD032, and MD040. Don't wrap long lines or add blank lines after headings and lead-ins to satisfy a linter.

## Evals
- Each skill needs `evals/<skill-name>.json`. The checker fails on a missing file, or an orphan file that matches no skill.
- A scenario has `skills` (list), `query`, `files`, and `expected_behavior` (list of strings). Each skill needs at least 3 scenarios.
- At least one `expected_behavior` per skill must name a reference file by its relative path (`reference/tests.md`). Otherwise the checker raises `evals-navigation`.
- `files` entries are relative to `evals/` and must exist, e.g. `fixtures/tryagain`. That fixture is a small Python package used by the `shipping-changes` evals.
- When you add or rename a reference file, update the evals that mention it.
