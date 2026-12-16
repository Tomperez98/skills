import fs from "node:fs/promises";
import path from "node:path";
import { isExpired } from "./notes.mjs";

const dir = () => process.env.NOTES_DIR ?? "./data";

export async function save(note) {
  await fs.mkdir(dir(), { recursive: true });
  await fs.writeFile(path.join(dir(), `${note.id}.json`), JSON.stringify(note));
}

export async function load(id) {
  const raw = await fs.readFile(path.join(dir(), `${id}.json`), "utf8");
  return JSON.parse(raw);
}

export async function list() {
  let names;
  try {
    names = await fs.readdir(dir());
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  const notes = await Promise.all(names.filter((n) => n.endsWith(".json")).map((n) => load(n.slice(0, -5))));
  return notes.filter((n) => !isExpired(n));
}
