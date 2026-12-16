# Plans, status, and handoff

A fresh session needs three answers fast: what to build, what is done, and what the user already decided. Keep each in one known place, short enough to read in a minute.

## Layout
- The rules file opens with a numbered reading order: principles, architecture overview, active plans, then the status file.
- A principles file holds the numbered design rules with their reasons. The rules file holds day-to-day work. Neither repeats the other.
- `docs/plans/` holds one active plan per area. Fold new decisions into it rather than starting a second plan for the same area.
- A status file (`docs/plans/STATUS.md`) has four sections: built, in progress, next, and decided, plus decisions waiting on the user. Each decided entry carries its date and reason.
- `done/` keeps finished plans condensed to a short record of what shipped. `unplanned/` keeps deferred or rejected work, each with the reason it was set aside.
- A roadmap lists only unshipped work and the manual validation that automation cannot do. Shipped behavior lives in the docs and the code.

## Writing plans
- A plan states goals and a "done when" list, not designs: no type signatures, no step-by-step implementation. The builder designs from the goals and the code as it is now.
- Do not point builders at older implementations as a source to port.
- Record negative results next to what worked: the approach tried, what went wrong, and what would have to change first ("backoff with real timers made the retry test flaky; needs an injectable clock").
- When a decision overturns a doc, fix or delete the doc in the same change. A stale design doc gets followed.

## Parallel and multi-session work
- Keep no task boards, claim lists, or session logs in git. They grow without bound, go stale, and get read instead of the code. Fold anything durable they hold (decisions, negative results, open questions) into the plan or the status file, then delete them.
- Feature branches do not edit the active plan or the status file. Whoever merges marks work done, so parallel branches do not conflict on those files or claim the same work twice.
- When two branches overlap, list the overlap under decisions waiting on the user instead of picking one.
- Handoff lives in the status file and the commits: commit bodies say what changed and why, and end with the `User decisions:` list.
