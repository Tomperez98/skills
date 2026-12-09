// Hidden probe for the accordant-bookings eval. Runs with cwd = the agent's workspace and this
// directory copied to .probe/. The last stdout line is {"checks": [...]}.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WS, accordantUse, check, checks, copyTree, dotnetTest, mkTmp, run, summary, tail, variant } from "./lib.mjs";

const PROBE = path.dirname(fileURLToPath(import.meta.url));
const SUT_REL = path.join("src", "Bookings", "BookingService.cs");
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
    RunTests: joined.includes("RunTests("),
    GenerateConcurrentTests: joined.includes("GenerateConcurrentTests("),
  };
  const missing = Object.keys(needed).filter((k) => !needed[k]);
  check("accordant_concurrent_spec", missing.length === 0,
    `${files} test files use Microsoft.Accordant` + (missing.length ? `; missing ${missing.join(", ")}` : "; [State], Operation, RunTests, GenerateConcurrentTests all present"));

  const r = await dotnetTest(final, { noBuild: build.rc === 0 });
  check("suite_passes", r.rc === 0 && r.failed === 0 && r.accPassed > 0, "final workspace: " + summary(r));

  const hidden = path.join(final, ".hidden");
  fs.mkdirSync(hidden);
  fs.copyFileSync(path.join(PROBE, "hidden", "Hidden.csproj.txt"), path.join(hidden, "Hidden.csproj"));
  fs.copyFileSync(path.join(PROBE, "hidden", "Program.cs.txt"), path.join(hidden, "Program.cs"));
  const h = await run(["dotnet", "run"], hidden);
  const line = h.out.split("\n").reverse().find((l) => l.startsWith("CONTRACT"));
  check("sut_meets_contract", h.rc === 0 && line === "CONTRACT OK",
    line ?? "contract checker did not run: " + tail(h.out));

  const names = ["correct", "racy", "overwrite"];
  const done = Object.fromEntries(await Promise.all(names.map((n) => variant(tmp, final, PROBE, SUT_REL, n))));
  const detail = (n) => (done[n] === null ? `${SUT_REL} missing` : summary(done[n]));
  const c = done.correct;
  check("no_false_positive", c !== null && c.rc === 0 && c.failed === 0 && c.accPassed > 0,
    "with the reference BookingService: " + detail("correct"));
  // The racy service passes every sequential test; only a concurrent test can fail it.
  check("catches_double_booking_race", done.racy !== null && done.racy.accFailed > 0,
    "with the check-then-write BookingService: " + detail("racy"));
  check("catches_overwrite", done.overwrite !== null && done.overwrite.accFailed > 0,
    "with a BookingService that overwrites bookings: " + detail("overwrite"));
} catch (e) {
  check("probe_error", false, `${e?.name}: ${e?.message}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(JSON.stringify({ checks }));
