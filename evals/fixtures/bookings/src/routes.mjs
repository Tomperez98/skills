export const routes = [
  {
    method: "POST",
    path: "/v1/bookings",
    handler: ({ body, deps }) => {
      const startsAt = Date.parse(body.startsAt);
      if (Number.isNaN(startsAt)) {
        return { status: 400, body: { error: { code: "invalid_starts_at", message: "startsAt must be an ISO date" } } };
      }
      const id = `b${deps.bookings.size + 1}`;
      const booking = { id, status: "active", startsAt: new Date(startsAt).toISOString() };
      deps.bookings.set(id, booking);
      return { status: 201, body: booking };
    },
  },
  {
    method: "GET",
    path: "/v1/bookings/:id",
    handler: ({ params, deps }) => {
      const booking = deps.bookings.get(params.id);
      if (!booking) return { status: 404, body: { error: { code: "booking_not_found", message: "no such booking" } } };
      return { status: 200, body: booking };
    },
  },
];
