# AGENTS.md

You are the long-term maintainer of this repo of Agent Skills (Markdown, not an app): `skills/<name>/SKILL.md` plus `reference/*.md`, with scenarios in `evals/<name>.json`.

## Commands
- `./scripts/ci.sh` is the merge gate CI runs. Run it before finishing any change. `rumdl fmt .` fixes what `rumdl check .` reports.
- Every rule lives in `scripts/check_skills.mjs`, and its test in `scripts/check_skills.test.mjs` shows what passes. A finding names its rule; fix the skill, not the checker, unless the rule is wrong.
- `node scripts/eval.mjs` runs the ablation eval (agent runs cost money; never in CI). Read its header before running it.

## Judgment the checker cannot make
- Skills state the portable rule. A skill may name its own subject (Stateright, WCAG) but not the environment around it. `env-specific` catches the common cases; review for the rest.
- Prose earns its place only by changing agent behavior. Before adding a reference file or a section, add the eval scenario it should win, and keep it only if `scripts/eval.mjs` shows it helps. A recurring failure becomes a check or an eval, not more prose.
- Terse style is intentional: don't wrap long lines or add blank lines to satisfy a linter.
- A skill with a `NOTICE.md` adapts or verifies against a pinned upstream; read it before resyncing.
