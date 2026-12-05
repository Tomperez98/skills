# Framework and library APIs

Extends [SKILL.md](../SKILL.md), whose rules still apply.

- Before writing against a framework or library API, read its exact version from the lockfile (the manifest if there is none).
- Check a version-sensitive API against that version's official reference, not memory. Rank sources: official reference, then the official changelog or migration guide, then standards (RFCs, MDN). Blogs, Q&A sites, and AI summaries don't count as verification.
- Follow the codebase's existing pattern for that API. When the docs' current pattern differs, keep the codebase's and tell the user about the difference; never mix both.
- Mark an API you couldn't verify (no network, no docs for that version) `UNVERIFIED` in the response, with what to check.
- Don't copy telemetry, analytics, or third-party endpoints from a docs example into code without telling the user.
- Cite the doc page (a deep link) in the response. A link goes in a code comment only when the code works around a vendor quirk.
