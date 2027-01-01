// Remembers in the data directory which version of Audra the user has last heard about.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./project-card.mjs";

const SEEN = "seen-version.json";

export const appVersion = () => JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

/** Null if there is no usable record. */
export function readSeen(dir) {
  try {
    const { version } = JSON.parse(readFileSync(join(dir, SEEN), "utf8"));
    return /^\d+\.\d+\.\d+$/.test(version) ? version : null;
  } catch {
    return null;
  }
}

export function recordSeen(dir) {
  writeAtomic(join(dir, SEEN), JSON.stringify({ version: appVersion() }) + "\n", { mode: 0o600 });
}
