// Amounts are integer cents.
export function cents(n) {
  if (!Number.isInteger(n)) throw new TypeError(`amount must be integer cents, got ${n}`);
  return n;
}

export const format = (c) => `$${(c / 100).toFixed(2)}`;
