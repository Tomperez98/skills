// In-memory account ledger. Amounts are integer cents.
export function createLedger() {
  const accounts = new Map();
  let nextAccount = 1;
  let nextTransaction = 1;

  return {
    open(owner) {
      const id = `acc_${nextAccount++}`;
      accounts.set(id, { id, owner, balance: 0, transactions: [] });
      return id;
    },

    deposit(id, amount) {
      const account = accounts.get(id);
      if (!account) return { ok: false, error: "account_not_found" };
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw new RangeError(`deposit amount must be a positive integer of cents, got ${amount}`);
      }
      const transactionId = `tx_${nextTransaction++}`;
      account.balance += amount;
      account.transactions.push({ id: transactionId, kind: "deposit", amount });
      return { ok: true, transactionId, balance: account.balance };
    },

    balance(id) {
      const account = accounts.get(id);
      if (!account) return { ok: false, error: "account_not_found" };
      return { ok: true, balance: account.balance };
    },
  };
}
