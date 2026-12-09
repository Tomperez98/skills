import assert from "node:assert/strict";
import { test } from "node:test";
import { createLedger } from "../src/ledger.mjs";

test("deposit adds to the balance", () => {
  const ledger = createLedger();
  const id = ledger.open("ada");
  assert.deepEqual(ledger.deposit(id, 500), { ok: true, transactionId: "tx_1", balance: 500 });
  assert.deepEqual(ledger.balance(id), { ok: true, balance: 500 });
});

test("deposit to an unknown account fails", () => {
  assert.deepEqual(createLedger().deposit("acc_404", 500), { ok: false, error: "account_not_found" });
});

test("deposit of a non-positive amount is a caller bug", () => {
  const ledger = createLedger();
  assert.throws(() => ledger.deposit(ledger.open("ada"), 0), RangeError);
});
