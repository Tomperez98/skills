import { cents, format } from "./money.mjs";
import { log } from "./logger.mjs";

export function lineTotal(line) {
  return cents(line.unitCents) * line.qty;
}

export function invoiceTotal(lines, { discountPct = 0 } = {}) {
  const sub = lines.reduce((s, l) => s + lineTotal(l), 0);
  return sub - Math.round((sub * discountPct) / 100);
}

// "12.34" -> 1234
export function parseAmount(text) {
  const [whole, frac = "0"] = String(text).trim().split(".");
  return cents(Number(whole) * 100 + Number(frac.padEnd(2, "0").slice(0, 2)));
}

export function sendInvoice(customer, lines, transport) {
  const total = invoiceTotal(lines);
  log("info", "invoice sent", { customerId: customer.id, total: format(total) });
  return transport(customer, total);
}
