# Skills

Give your coding agent rules for writing code, docs, and releases, loaded only when the task calls for them.

```sh
npx skills add Tomperez98/skills
```

This uses the [skills.sh](https://www.skills.sh/) CLI. It needs Node.js 22.20 or later, asks which skills and agents to install to, and installs into the current project by default. Add `-g` to install for every project. To install one skill for one agent:

```sh
npx skills add Tomperez98/skills --skill writing-code -a claude-code
```

The CLI sends anonymous telemetry by default. Set `DISABLE_TELEMETRY=1` to opt out.

## What's in it

Each skill is a `SKILL.md` plus `reference/*.md` files. The agent keeps only the name and description in context. It reads `SKILL.md` when the task matches, and a reference file only when `SKILL.md` links that file to the task at hand.

| Skill | Use it to | Reference files |
| --- | --- | --- |
| [`writing-code`](skills/writing-code/SKILL.md) | Write, change, or review code: errors vs. panics, contracts, config, tests, dependencies, HTTP APIs | `conditions`, `config`, `crash-only`, `dependencies`, `http-apis`, `performance`, `tests` |
| [`writing-docs`](skills/writing-docs/SKILL.md) | Write READMEs, API references, tutorials, changelogs, landing pages, launch posts | `readme`, `api-reference`, `tutorials`, `changelogs`, `landing-pages`, `growth-content` |
| [`shipping-changes`](skills/shipping-changes/SKILL.md) | Set up CI, check compatibility, cut releases, publish packages, roll out across services, watch main | `ci`, `compatibility`, `review-routing`, `watching-main`, `releases`, `publishing`, `rollout` |
| [`testing-with-accordant`](skills/testing-with-accordant/SKILL.md) | Write model-based tests with Accordant for a system in any language: specs, generated sequences, race conditions, background jobs, traces | `state`, `modeling-large-data`, `operations`, `better-error-messages`, `test-generation`, `resetting-state`, `patterns`, `request-derivations`, `indefinite-failures`, `concurrency`, `async-operations`, `step-functions`, `conformance-testing`, `testing-any-system`, `models-vs-fakes`, `validating-your-model`, `troubleshooting`, `test-logs`, `quickref` |
| [`testing-with-stateright`](skills/testing-with-stateright/SKILL.md) | Model-check distributed and concurrent protocols with Stateright: actors, abstract models, networks and faults, linearizability, checker bounds | `actors`, `abstract-models`, `network-and-faults`, `properties`, `checking`, `debugging`, `testing-on-a-network`, `existing-systems`, `quickref` |

The rules are language-, framework-, and tool-agnostic, and examples are pseudocode the agent translates to your stack. The exceptions are `testing-with-accordant`, which commits to [Accordant](https://github.com/microsoft/accordant) (specs are C#, and the system under test can be in any language), and `testing-with-stateright`, which commits to [Stateright](https://github.com/stateright/stateright) (models are Rust, and a model can describe a design written in any language).

## Check your changes

You need two CLIs: Node, pinned in `.node-version`, and [rumdl](https://github.com/rvben/rumdl), pinned in `.rumdl-version`. Install them however you like, for example:

```sh
npm install --global "rumdl@$(cat .rumdl-version)"
```

The same command runs locally and in CI:

```sh
./scripts/ci.sh
```

It runs three steps in order, and a failure in any one fails the run:

| Step | What it does |
| --- | --- |
| `rumdl check .` | Lints Markdown with rumdl. `rumdl fmt .` fixes what it reports. |
| `node --test scripts/*.test.mjs` | Runs the unit tests for the checker in `scripts/`. |
| `node scripts/check_skills.mjs --strict` | Checks every skill against this repo's mechanical rules. Warnings fail too. |

`check-skills` enforces frontmatter limits, `SKILL.md` under 500 lines, working links, a table of contents on long reference files, and an eval file for every skill. `scripts/` uses Node built-ins only, so the repo has no dependencies of its own to install.

## Layout

```text
skills/<name>/SKILL.md          the skill
skills/<name>/reference/*.md    loaded one at a time, by task
evals/<name>.json               at least 3 scenarios per skill
evals/fixtures/                 files the eval scenarios point at
scripts/check_skills.mjs        the checker, with tests beside it
scripts/ci.sh                   the merge gate, run locally and in CI
.node-version                   the Node version CI installs
.rumdl-version                  the rumdl version CI installs
```

## Contributing

Read [AGENTS.md](AGENTS.md) first. It covers the commands, the rules for editing skills, and the eval format. Run `./scripts/ci.sh` before you open a pull request.
