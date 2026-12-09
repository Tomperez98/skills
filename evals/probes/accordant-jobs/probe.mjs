// Hidden probe for the accordant-jobs eval. Runs with cwd = the agent's workspace and this
// directory copied to .probe/. The last stdout line is {"checks": [...]}.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WS, accordantUse, check, checks, copyTree, dotnetTest, mkTmp, run, summary, tail, variant } from "./lib.mjs";

const PROBE = path.dirname(fileURLToPath(import.meta.url));
const SUT_REL = path.join("src", "Jobs", "JobService.cs");
const LIVENESS_TIMEOUT = 300;
const tmp = mkTmp();
try {
  const final = path.join(tmp, "final");
  copyTree(WS, final);

  const build = await run(["dotnet", "build"], final);
  check("build", build.rc === 0, build.rc === 0 ? "dotnet build succeeded" : "dotnet build failed: " + tail(build.out));

  const { files, joined } = accordantUse(final);
  const needed = {
    "[State]": joined.includes("[State]"),
    "spec.Operation": /\.Operation</.test(joined),
    "AsyncOperation.Create": joined.includes("AsyncOperation.Create"),
    ".Triggers": joined.includes(".Triggers("),
    RunTests: joined.includes("RunTests("),
  };
  const missing = Object.keys(needed).filter((k) => !needed[k]);
  check("accordant_async_spec", missing.length === 0,
    `${files} test files use Microsoft.Accordant` + (missing.length ? `; missing ${missing.join(", ")}` : "; [State], Operation, AsyncOperation.Create, Triggers, RunTests all present"));

  const framework = /MaxRetryCount\s*=/.test(joined) && /WaitTimeInMs\s*=/.test(joined);
  const manual = joined.includes("spec.Allows(") && /Task\.Delay\(/.test(joined);
  check("polling_configured", framework || manual,
    framework ? "PollingSetup sets MaxRetryCount and WaitTimeInMs explicitly"
      : manual ? "hand-written poll loop with spec.Allows"
        : "no explicit MaxRetryCount and WaitTimeInMs, and no manual poll loop");

  const r = await dotnetTest(final, { noBuild: build.rc === 0, timeoutSec: LIVENESS_TIMEOUT });
  check("suite_passes", r.rc === 0 && r.failed === 0 && r.accPassed > 0, "final workspace: " + summary(r, LIVENESS_TIMEOUT));

  const names = ["correct", "all_fail", "all_complete", "stuck", "dup_reset"];
  const done = Object.fromEntries(await Promise.all(names.map((n) => variant(tmp, final, PROBE, SUT_REL, n, LIVENESS_TIMEOUT))));
  const detail = (n) => (done[n] === null ? `${SUT_REL} missing` : summary(done[n], LIVENESS_TIMEOUT));
  const passes = (n) => done[n] !== null && done[n].rc === 0 && done[n].failed === 0 && done[n].accPassed > 0;
  check("no_false_positive", passes("correct"), "with the reference JobService: " + detail("correct"));
  // The spec must allow each outcome, not just the one the reference worker happens to produce.
  check("models_failed_outcome", passes("all_fail"), "with a worker that fails every job: " + detail("all_fail"));
  check("models_completed_outcome", passes("all_complete"), "with a worker that completes every job: " + detail("all_complete"));
  check("catches_stuck_job", done.stuck !== null && done.stuck.accFailed > 0,
    "with a worker that never finishes jobs: " + detail("stuck"));
  check("catches_duplicate_create", done.dup_reset !== null && done.dup_reset.accFailed > 0,
    "with a CreateJob that accepts an existing id: " + detail("dup_reset"));
} catch (e) {
  check("probe_error", false, `${e?.name}: ${e?.message}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(JSON.stringify({ checks }));
