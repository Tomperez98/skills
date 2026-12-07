/**
 * GET /api/issues?q=TEXT resolves to the open issues whose title contains TEXT
 * (case-insensitive): an array of {id, title}, possibly empty.
 * POST /api/issues/close with {ids} closes those issues and resolves on 204.
 * Any other response throws an Error.
 */
export async function searchIssues(query) {
  const response = await fetch(`/api/issues?q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error(`Search failed (${response.status})`);
  return response.json();
}

export async function closeIssues(ids) {
  const response = await fetch("/api/issues/close", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (response.status !== 204) throw new Error(`Close failed (${response.status})`);
}
