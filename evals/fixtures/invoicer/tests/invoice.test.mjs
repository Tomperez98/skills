import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceTotal, parseAmount, sendInvoice } from "../src/invoice.mjs";

test("totals lines in cents with a rounded discount", () => {
  assert.equal(invoiceTotal([{ unitCents: 999, qty: 3 }], { discountPct: 10 }), 2697);
});

test("parses decimal text into cents", () => {
  assert.equal(parseAmount("12.3"), 1230);
  assert.equal(parseAmount("7"), 700);
});

test("sendInvoice hands the total to the transport", () => {
  const got = sendInvoice({ id: "c1", email: "a@example.com" }, [{ unitCents: 100, qty: 2 }], (c, t) => t);
  assert.equal(got, 200);
});
