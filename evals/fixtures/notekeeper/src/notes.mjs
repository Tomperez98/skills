import { randomUUID } from "node:crypto";

export function createNote(text, { tags = [], ttlMs = null } = {}) {
  if (typeof text !== "string" || text.trim() === "") throw new TypeError("text must be a non-empty string");
  const createdAt = Date.now();
  return { id: randomUUID(), text: text.trim(), tags: [...new Set(tags)], createdAt, expiresAt: ttlMs === null ? null : createdAt + ttlMs };
}

export function isExpired(note) {
  return note.expiresAt !== null && Date.now() >= note.expiresAt;
}

export function tag(note, name) {
  return note.tags.includes(name) ? note : { ...note, tags: [...note.tags, name] };
}
