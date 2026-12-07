/**
 * GET /api/orders resolves to the user's orders: an array of
 * {id, customer, note, total, currency, createdAt}, where `note` is free text
 * the customer typed, `total` is a number in major units (12.5 means 12.50),
 * `currency` is an ISO 4217 code, and `createdAt` is an ISO 8601 timestamp.
 * POST /api/orders/:id/archive archives one order and resolves on 204.
 * Any other response throws an Error.
 */
export async function listOrders() {
  const response = await fetch("/api/orders");
  if (!response.ok) throw new Error(`Loading orders failed (${response.status})`);
  return response.json();
}

export async function archiveOrder(id) {
  const response = await fetch(`/api/orders/${encodeURIComponent(id)}/archive`, { method: "POST" });
  if (response.status !== 204) throw new Error(`Archive failed (${response.status})`);
}
