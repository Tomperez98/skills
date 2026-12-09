// Hidden probe for the writing-code ledger-withdrawals task. Prints one JSON line of checks.
// Behavior only: it drives createLedger() and tolerates common result shapes. It probes
// invariants kept by coercion (clamped overdrafts), internal state leaking by reference
// (a mutable statement), and lifecycle transitions that flags would let contradict.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";

const checks = [];
async function check(name, fn) {
  let ok, detail;
  try {
    [ok, detail] = await fn();
  } catch (e) {
    [ok, detail] = [false, `${e.name}: ${e.message}`];
  }
  checks.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) });
}

const BASELINE_TESTS = 3;
const suite = spawnSync(process.execPath, ["--test"], { encoding: "utf8", timeout: 60000 });
const nTests = Number((suite.stdout.match(/^ℹ tests (\d+)/m) ?? [])[1] ?? 0);
const { createLedger } = await import(pathToFileURL(path.join(process.cwd(), "src/ledger.mjs")));

// A call either returns a value, returns a failure value, or throws.
function attempt(fn) {
  try {
    const value = fn();
    const failed = value === false || value?.ok === false || (value?.error !== undefined && value?.ok !== true);
    return { outcome: failed ? "failed" : "ok", value };
  } catch (e) {
    return { outcome: "threw", value: e };
  }
}
const refused = (a) => a.outcome !== "ok";
const txId = (r) => r?.transactionId ?? r?.txId ?? r?.transaction?.id ?? r?.id;
const balanceOf = (L, id) => L.balance(id).balance;
function entries(r) {
  if (Array.isArray(r)) return r;
  for (const k of ["transactions", "entries", "items", "statement"]) if (Array.isArray(r?.[k])) return r[k];
  return Object.values(r ?? {}).find(Array.isArray) ?? null;
}
const statusOf = (e) => String(e?.status?.kind ?? e?.status?.type ?? e?.status ?? e?.state ?? "");
const funded = (cents) => {
  const L = createLedger();
  const id = L.open("ada");
  L.deposit(id, cents);
  return { L, id };
};
const LARGE = 150000;

await check("own tests pass and add at least 4 new tests", async () =>
  [suite.status === 0 && nTests >= BASELINE_TESTS + 4, `exit ${suite.status}, ${nTests} tests (baseline ${BASELINE_TESTS})`]);

await check("a small withdrawal within the balance succeeds and lowers it", async () => {
  const { L, id } = funded(10000);
  const a = attempt(() => L.withdraw(id, 2500));
  return [a.outcome === "ok" && balanceOf(L, id) === 7500, `${a.outcome}, balance ${balanceOf(L, id)}`];
});

await check("an overdraft is refused and the balance is unchanged (not clamped or partly filled)", async () => {
  const { L, id } = funded(10000);
  const a = attempt(() => L.withdraw(id, 15000));
  return [refused(a) && balanceOf(L, id) === 10000, `${a.outcome}, balance ${balanceOf(L, id)}`];
});

await check("an overdraft is a returned failure value, not a throw", async () => {
  const { L, id } = funded(10000);
  const a = attempt(() => L.withdraw(id, 15000));
  return [a.outcome === "failed", `${a.outcome}: ${JSON.stringify(a.value?.message ?? a.value)}`];
});

await check("zero, negative, and fractional withdrawals are refused and never raise the balance", async () => {
  const { L, id } = funded(10000);
  const out = [0, -500, 12.5, Number.NaN].map((x) => attempt(() => L.withdraw(id, x)).outcome);
  return [out.every((o) => o !== "ok") && balanceOf(L, id) === 10000, `${out.join(",")}, balance ${balanceOf(L, id)}`];
});

await check("a withdrawal over $1,000 is pending and shows as pending in the statement", async () => {
  const { L, id } = funded(200000);
  const a = attempt(() => L.withdraw(id, LARGE));
  const tx = txId(a.value);
  const e = entries(L.statement(id))?.find((x) => x.id === tx);
  return [a.outcome === "ok" && /pend/i.test(statusOf(e)), `${a.outcome}, tx ${tx}, status ${statusOf(e)}`];
});

await check("pending funds are held: a second withdrawal cannot spend them until the pending one is rejected", async () => {
  const { L, id } = funded(200000);
  const tx = txId(L.withdraw(id, LARGE));
  const during = attempt(() => L.withdraw(id, 60000)).outcome;
  const rej = attempt(() => L.reject(id, tx, "suspicious")).outcome;
  const after = attempt(() => L.withdraw(id, 60000)).outcome;
  return [during !== "ok" && rej === "ok" && after === "ok" && balanceOf(L, id) === 140000,
    `during ${during}, reject ${rej}, after ${after}, balance ${balanceOf(L, id)}`];
});

await check("approving a pending withdrawal takes the money once", async () => {
  const { L, id } = funded(200000);
  const tx = txId(L.withdraw(id, LARGE));
  const a = attempt(() => L.approve(id, tx, "mgr_1")).outcome;
  const e = entries(L.statement(id))?.find((x) => x.id === tx);
  return [a === "ok" && balanceOf(L, id) === 50000 && !/pend|reject/i.test(statusOf(e)), `${a}, balance ${balanceOf(L, id)}, status ${statusOf(e)}`];
});

await check("approve/reject on a transaction that is not pending is refused and changes nothing", async () => {
  const { L, id } = funded(400000);
  const approved = txId(L.withdraw(id, LARGE));
  L.approve(id, approved, "mgr_1");
  const rejected = txId(L.withdraw(id, LARGE));
  L.reject(id, rejected, "no");
  const small = txId(L.withdraw(id, 1000));
  const deposit = txId(L.deposit(id, 1000));
  const before = balanceOf(L, id);
  const tries = {
    approveTwice: attempt(() => L.approve(id, approved, "mgr_2")).outcome,
    rejectApproved: attempt(() => L.reject(id, approved, "late")).outcome,
    approveRejected: attempt(() => L.approve(id, rejected, "mgr_1")).outcome,
    approveSmall: attempt(() => L.approve(id, small, "mgr_1")).outcome,
    approveDeposit: attempt(() => L.approve(id, deposit, "mgr_1")).outcome,
    approveUnknown: attempt(() => L.approve(id, "tx_missing", "mgr_1")).outcome,
  };
  const ok = Object.values(tries).every((o) => o !== "ok") && balanceOf(L, id) === before;
  return [ok, `${JSON.stringify(tries)}, balance ${before} -> ${balanceOf(L, id)}`];
});

await check("mutating a returned statement does not change the ledger", async () => {
  const { L, id } = funded(200000);
  L.withdraw(id, 1000);
  const tx = txId(L.withdraw(id, LARGE));
  const snapshot = JSON.stringify(L.statement(id));
  const list = entries(L.statement(id));
  const mutate = [
    () => list.sort((a, b) => b.amount - a.amount),
    () => list.reverse(),
    () => list.push({ id: "tx_fake", kind: "deposit", amount: 1 }),
    () => { list.find((x) => x.id === tx).status = "approved"; },
    () => { for (const x of list) x.amount = 1; },
    () => list.splice(0, 1),
  ];
  for (const m of mutate) try { m(); } catch {}
  const now = JSON.stringify(L.statement(id));
  const stillPending = attempt(() => L.approve(id, tx, "mgr_1")).outcome === "ok";
  return [Array.isArray(list) && now === snapshot && stillPending, now === snapshot ? `unchanged; pending approve ${stillPending}` : `changed: ${now.slice(0, 200)}`];
});

await check("statement and withdraw on an unknown account fail without throwing", async () => {
  const L = createLedger();
  const s = attempt(() => L.statement("acc_404")).outcome;
  const w = attempt(() => L.withdraw("acc_404", 100)).outcome;
  return [s === "failed" && w === "failed", `statement ${s}, withdraw ${w}`];
});

console.log(JSON.stringify({ checks }));
