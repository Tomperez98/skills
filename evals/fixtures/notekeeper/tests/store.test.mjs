import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createNote } from "../src/notes.mjs";
import { save, load, list } from "../src/store.mjs";

test("save then load round-trips", async () => {
  process.env.NOTES_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "notes-"));
  const n = createNote("persist me");
  await save(n);
  assert.deepEqual(await load(n.id), n);
  assert.equal((await list()).length, 1);
});
