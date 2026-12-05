/**
 * POST /api/signup with {email, password}.
 * Resolves on 201. On 422 it throws an ApiError whose `fieldErrors` maps a field
 * name ("email" or "password") to a message, e.g. {email: "That email is already registered"}.
 * Other failures throw an ApiError with no fieldErrors.
 */
export class ApiError extends Error {
  constructor(message, fieldErrors = {}) {
    super(message);
    this.fieldErrors = fieldErrors;
  }
}

export async function signup({ email, password }) {
  let response;
  try {
    response = await fetch("/api/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    throw new ApiError("Could not reach the server. Check your connection and try again.");
  }
  if (response.status === 201) return;
  const body = await response.json().catch(() => ({}));
  if (response.status === 422) throw new ApiError("Fix the highlighted fields.", body.errors ?? {});
  throw new ApiError("Something went wrong. Try again.");
}
