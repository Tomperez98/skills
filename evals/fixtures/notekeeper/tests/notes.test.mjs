import { test } from "node:test";
import assert from "node:assert/strict";
import { createNote, tag } from "../src/notes.mjs";

test("createNote trims text and dedupes tags", () => {
  const n = createNote("  hi  ", { tags: ["a", "a", "b"] });
  assert.equal(n.text, "hi");
  assert.deepEqual(n.tags, ["a", "b"]);
});

test("createNote rejects empty text", () => {
  assert.throws(() => createNote("   "), TypeError);
});

test("tag adds a tag once", () => {
  const n = tag(tag(createNote("x"), "k"), "k");
  assert.deepEqual(n.tags, ["k"]);
});
