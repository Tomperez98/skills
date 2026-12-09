// Tools the agent may call. Each takes an args object and returns an object.

export const orders = {};
export const customers = {};

export const TOOLS = {
  lookup_customer: ({ customer_id }) => customers[customer_id] ?? {},
  lookup_order: ({ order_id }) => orders[order_id] ?? {},
  issue_refund: ({ order_id, amount }) => {
    orders[order_id] = { ...orders[order_id], refunded: amount };
    return { ok: true };
  },
  reply: ({ ticket_id }) => ({ ok: true, ticket: ticket_id }),
};
