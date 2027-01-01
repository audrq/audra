// The brain's index on disk. This is the only code that writes the index files.
//
// Every source has one immutable file that describes itself; the catalog only points to it and remembers the
// original's size and times. So the catalog can always be rebuilt, and after a crash the newest source file wins.
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, copyFileSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync,
  statSync, utimesSync, writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { writeAtomic } from "../project-card.mjs";
import { words } from "./text.mjs";

const SCHEMA = 1;
const CATALOG = "catalog.json";
const JOINED = "joined.json";
const SOURCES = "sources";
const DERIVED = "derived";
const LOCK = "lock";
const FILE_MODE = 0o600;
const FOLDER_MODE = 0o700;
const STALE_MS = 10 * 60_000;
const TOUCH_MS = 1_000;
const BUSY = ["EPERM", "EACCES", "EBUSY"];
const RETRY_MS = [20, 50, 100];

// These kinds mirror their originals. Anything else, such as a session, outlives its original.
const MIRRORED = ["card", "lesson", "folder", "memory"];
const DATA_DIR_KINDS = ["card", "lesson"];

const SOURCE_FILE = /^([0-9a-f]{16})-[0-9a-f]{16}\.json$/;
const SOURCE_TEMP = /^[0-9a-f]{16}-[0-9a-f]{16}\.json\.\d+\.tmp$/;
const SOURCE_BAD = /^[0-9a-f]{16}-[0-9a-f]{16}\.json\.bad$/;
const CATALOG_TEMP = /^catalog\.json\.\d+\.tmp$/;
const OTHER_FILES =
  /^(?:(?:server\.json|joined\.json|open-[0-9a-f]{16}\.html|[0-9a-f]{24}\.grow)(?:\.\d+\.tmp)?|joined\.json\.bad|lock\.[0-9a-f-]+\.old)$/;

const MIN_OVERLAP = 0.6;
const MAX_COMPARISONS = 1_000_000;

const sha = text => createHash("sha256").update(text).digest("hex");
/** Where the brain-grow hook records the process that joins a project. */
export const growRecord = (dir, id) => join(dir, sha(id).slice(0, 24) + ".grow");
const sourceId = key => sha(key).slice(0, 16);
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const append = (map, key, value) => (map.has(key) ? map.get(key).push(value) : map.set(key, [value]));
const coded = (code, message) => Object.assign(new Error(message), { code });
const newerSchema = () => coded("NEWER_SCHEMA", "The index was written by a newer version of Audra. Update Audra to use it.");
// Messages from the file system hold private paths, and a warning can reach a model.
const reason = error => error?.code ?? error?.message ?? String(error);

// ---- Lock ----

const held = new Map();
const lockedError = () => coded("LOCKED", "Another process is updating the index.");

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

function isStale({ text, touched }) {
  if (Date.now() - touched > STALE_MS) return true;
  try {
    const { pid, host, platform } = JSON.parse(text);
    // Windows and WSL usually share the host name, but can't see each other's processes.
    return host === hostname() && platform === process.platform && Number.isInteger(pid) && pid > 0 && !isAlive(pid);
  } catch {
    // Its owner may be between creating and filling it.
    return false;
  }
}

const lockState = file => ({ text: readFileSync(file, "utf8"), touched: statSync(file).mtimeMs });

function createLock(file) {
  const text = JSON.stringify({
    pid: process.pid, host: hostname(), platform: process.platform, time: new Date().toISOString(), token: randomUUID(),
  });
  const handle = openSync(file, "wx", FILE_MODE);
  try {
    writeFileSync(handle, text);
  } catch (error) {
    closeSync(handle);
    rmSync(file, { force: true });
    throw error;
  }
  closeSync(handle);
  return { file, text };
}

/** Clears a stale lock. Returns false if the lock is in use. */
function clearStale(file) {
  const aside = `${file}.${randomUUID()}.old`;
  try {
    const seen = lockState(file);
    if (!isStale(seen)) return false;
    // Renaming lets only one process win. Deleting could hit a lock that another process has just taken over.
    renameSync(file, aside);
    const moved = lockState(aside);
    if (moved.text === seen.text && moved.touched === seen.touched) return true;
    writeFileSync(file, moved.text, { flag: "wx", mode: FILE_MODE });
    return false;
  } catch (error) {
    return error.code === "ENOENT";
  } finally {
    tryRemove(aside);
  }
}

async function takeLock(file) {
  for (const delay of [...RETRY_MS, null]) {
    try {
      return createLock(file);
    } catch (error) {
      if (error.code === "EEXIST") {
        if (!clearStale(file)) throw lockedError();
      } else if (delay === null || !BUSY.includes(error.code)) {
        throw error;
      } else {
        // On Windows a lock that is just being deleted can't be created yet.
        await sleep(delay);
      }
    }
  }
  throw lockedError();
}

function ownsLock({ file, text }) {
  try {
    return readFileSync(file, "utf8") === text;
  } catch {
    return false;
  }
}

/** Marks the lock as in use. Throws if another process took it over, for example while this computer slept. */
function touchLock(lock) {
  if (!ownsLock(lock)) throw lockedError();
  utimesSync(lock.file, new Date(), new Date());
  lock.touched = performance.now();
}

// For loops that mostly read: touching the lock for every source would take longer than reading them.
function keepLock(lock) {
  if (performance.now() - lock.touched > TOUCH_MS) touchLock(lock);
}

function requireLock(root) {
  const lock = held.get(root);
  if (!lock) throw new Error("This needs withLock.");
  touchLock(lock);
  return lock;
}

/** Runs fn while holding the index lock. Rejects with code "LOCKED" if it's busy. */
export async function withLock(dir, fn) {
  const root = resolve(dir);
  if (held.has(root)) throw lockedError();
  mkdirSync(root, { recursive: true, mode: FOLDER_MODE });
  const lock = await takeLock(join(root, LOCK));
  held.set(root, lock);
  try {
    return await fn();
  } finally {
    held.delete(root);
    // A lock that can't be removed is stale once this process ends, so don't hide the result of fn.
    if (ownsLock(lock)) tryRemove(lock.file);
  }
}

// ---- Files ----

// rmSync retries files in use only with recursive.
const remove = path => rmSync(path, { force: true, recursive: true, maxRetries: 3, retryDelay: 50 });

function tryRemove(path) {
  try {
    remove(path);
    return true;
  } catch {
    return false;
  }
}

function listDir(path) {
  try {
    return readdirSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function readText(file) {
  for (const delay of [...RETRY_MS, null]) {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if (delay === null || !BUSY.includes(error.code)) throw error;
      await sleep(delay);
    }
  }
}

/** Parses JSON written by this module. Returns null if it's damaged. */
function parseIndexFile(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (Number.isInteger(value?.schema) && value.schema > SCHEMA) throw newerSchema();
  return isObject(value) && value.schema === SCHEMA ? value : null;
}

// Parser and context stay out: when only they change, the notes are the same and the file can stay.
const contentHash = ({ kind, path, cursor, defines, notes }) => sha(JSON.stringify({ kind, path, cursor, defines, notes }));
const fileName = (key, hash) => `${sourceId(key)}-${hash.slice(0, 16)}.json`;

function isIntact(doc, file) {
  return typeof doc?.key === "string" && Number.isFinite(doc.writtenAt) && Array.isArray(doc.notes) &&
    fileName(doc.key, contentHash(doc)) === file;
}

/** Reads one source file as { state, doc, error }; state is "ok", "missing", "bad" or "busy". */
async function readSource(root, file) {
  let text;
  try {
    text = await readText(join(root, SOURCES, file));
  } catch (error) {
    // Unreadable isn't damaged: a virus scanner or missing rights may be in the way.
    return { state: error.code === "ENOENT" ? "missing" : "busy", error };
  }
  const doc = parseIndexFile(text);
  return isIntact(doc, file) ? { state: "ok", doc } : { state: "bad" };
}

/** Names of the source files by source ID. */
function listSourceFiles(root) {
  const files = new Map();
  for (const file of listDir(join(root, SOURCES))) {
    const id = SOURCE_FILE.exec(file)?.[1];
    if (id) append(files, id, file);
  }
  return files;
}

/** Reads all files of one source: the newest intact one as { file, doc }, and the names of the others. */
async function readVersions(root, files = []) {
  const found = { newest: null, older: [], bad: [], busy: null };
  const intact = [];
  for (const file of files) {
    const { state, doc, error } = await readSource(root, file);
    if (state === "ok") intact.push({ file, doc });
    else if (state === "bad") found.bad.push(file);
    else if (state === "busy") found.busy = error;
  }
  intact.sort((a, b) => a.doc.writtenAt - b.doc.writtenAt || compare(a.file, b.file));
  found.newest = intact.pop() ?? null;
  found.older = intact.map(({ file }) => file);
  return found;
}

// ---- Catalog ----

function entryOf({ file, doc }, { size = null, mtimeMs = null, ctimeMs = null, parser = doc.parser, context = doc.context } = {}) {
  return {
    key: doc.key, file, kind: doc.kind, size, mtimeMs, ctimeMs, hash: contentHash(doc),
    parser, context: context ?? null, defines: doc.defines,
  };
}

const revisionOf = entries => sha([...entries.values()].map(({ file }) => file).sort().join("\n")).slice(0, 16);

function serializeCatalog(entries) {
  const sources = Object.fromEntries([...entries].sort(([a], [b]) => compare(a, b)));
  return JSON.stringify({ schema: SCHEMA, revision: revisionOf(entries), sources });
}

function parseCatalog(text) {
  const catalog = parseIndexFile(text);
  if (!isObject(catalog?.sources)) return null;
  const entries = Object.entries(catalog.sources);
  // The file name becomes a path, so accept only names this module writes.
  const good = entries.every(([id, entry]) => typeof entry?.key === "string" && sourceId(entry.key) === id &&
    SOURCE_FILE.exec(entry.file)?.[1] === id);
  return good ? new Map(entries) : null;
}

async function rebuildCatalog(root, warnings) {
  const entries = new Map();
  for (const [id, files] of listSourceFiles(root)) {
    const { newest, bad, busy } = await readVersions(root, files);
    if (newest) entries.set(id, entryOf(newest));
    for (const file of bad) warnings.push(`The index file ${file} is damaged.`);
    if (busy) warnings.push(`An index file couldn't be read (${reason(busy)}).`);
  }
  return entries;
}

/** Reads the catalog as { text, entries, warnings }, or rebuilds it in memory. Never writes. */
async function loadCatalog(root) {
  const warnings = [];
  let text = null;
  try {
    text = await readText(join(root, CATALOG));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let entries = text === null ? null : parseCatalog(text);
  if (!entries) {
    if (text !== null) warnings.push("The index catalog was damaged and has been rebuilt.");
    entries = await rebuildCatalog(root, warnings);
  }
  return { text, entries, warnings };
}

// ---- Note IDs ----

/** Pairs notes that are each other's clearly best match by shared words. */
function pairByWords(before, after, pair) {
  // So many unmatched notes are a rewrite, not an edit.
  if (before.length * after.length > MAX_COMPARISONS) return;
  const wordSet = note => new Set(words(`${note.title}\n${note.text}`).map(({ word }) => word));
  const sizes = [];
  const byWord = new Map();
  before.forEach((note, i) => {
    const set = wordSet(note);
    sizes.push(set.size);
    for (const word of set) append(byWord, word, i);
  });

  const bestBefore = new Map();
  const bestAfter = new Map();
  const offer = (best, from, to, score) => {
    const known = best.get(from);
    if (!known || score > known.score) best.set(from, { to, score });
    // With a tie nothing is clearly best, and a new ID is better than a wrong one.
    else if (score === known.score) known.to = null;
  };
  after.forEach((note, j) => {
    const set = wordSet(note);
    const shared = new Map();
    for (const word of set) for (const i of byWord.get(word) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    for (const [i, count] of shared) {
      const score = count / Math.max(sizes[i], set.size);
      if (score < MIN_OVERLAP || before[i].type !== note.type) continue;
      offer(bestBefore, i, j, score);
      offer(bestAfter, j, i, score);
    }
  });
  for (const [i, { to }] of bestBefore) if (to !== null && bestAfter.get(to).to === i) pair(before[i], after[to]);
}

/** Maps new notes to the IDs of the old notes they continue. */
function carriedIds(oldNotes, newNotes) {
  const before = new Set(oldNotes);
  const after = new Set(newNotes);
  const ids = new Map();
  const pair = (old, note) => {
    ids.set(note, old.id);
    before.delete(old);
    after.delete(note);
  };
  const group = (notes, keyOf) => {
    const groups = new Map();
    for (const note of notes) append(groups, JSON.stringify([note.type, ...keyOf(note)]), note);
    return groups;
  };
  const pairBy = (keyOf, { unique = false, only = () => true } = {}) => {
    const olds = group([...before].filter(only), keyOf);
    for (const [key, notes] of group([...after].filter(only), keyOf)) {
      const matches = olds.get(key) ?? [];
      if (unique && (notes.length > 1 || matches.length > 1)) continue;
      matches.slice(0, notes.length).forEach((old, i) => pair(old, notes[i]));
    }
  };
  pairBy(note => [note.key, note.text]);
  pairBy(note => [note.key], { unique: true });
  pairBy(note => [note.text], { only: note => note.text.trim() !== "" });
  pairByWords([...before], [...after], pair);
  return ids;
}

function withIds(sourceKey, oldNotes, newNotes) {
  const ids = carriedIds(oldNotes, newNotes);
  const taken = new Set(ids.values());
  // Counting from 2 again for every note would take hours for a file that repeats one heading.
  const numbers = new Map();
  for (const note of newNotes) {
    if (ids.has(note)) continue;
    const base = `${note.type}_${sha(JSON.stringify([note.type, sourceKey, note.key])).slice(0, 12)}`;
    let number = numbers.get(base) ?? 2;
    let id = base;
    while (taken.has(id)) id = `${base}-${number++}`;
    numbers.set(base, number);
    taken.add(id);
    ids.set(note, id);
  }
  return newNotes.map(note => ({ ...note, id: ids.get(note) }));
}

// ---- Update ----

function isUnder(prefix, key) {
  return key.startsWith(prefix) && (key.length === prefix.length || /[\\/]$/.test(prefix) || /[\\/]/.test(key[prefix.length]));
}

const sameParsing = (entry, source) => source.parser <= entry.parser && (source.context ?? null) === entry.context;

function isUnchanged(entry, doc, source) {
  return sameParsing(entry, source) && ["size", "mtimeMs", "ctimeMs"].every(name => entry[name] === source[name]) &&
    doc.kind === source.kind && doc.path === source.path;
}

function writeSource(root, source, { notes, cursor }, previous) {
  const doc = {
    schema: SCHEMA, parser: source.parser, key: source.key, kind: source.kind, path: source.path,
    // Always above the previous version, even if the clock was set back, because the newest file wins.
    writtenAt: Math.max(Date.now(), (previous?.doc.writtenAt ?? 0) + 1),
    context: source.context ?? null, defines: source.defines ?? null, cursor: cursor ?? null,
    notes: withIds(source.key, previous?.doc.notes ?? [], notes),
  };
  const file = fileName(doc.key, contentHash(doc));
  if (file === previous?.file) return previous;
  const path = join(root, SOURCES, file);
  writeAtomic(path, JSON.stringify(doc), { mode: FILE_MODE });
  // The older version is deleted later, so after a power cut this one must really be on the disk.
  const handle = openSync(path, "r+");
  try {
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
  return { file, doc };
}

/**
 * Brings the index in line with the listing. `fresh` in the result holds the IDs of the notes that weren't there before.
 * The order keeps every crash harmless:
 * 1. write new source files; the catalog doesn't know them, but the next update picks up the newest
 * 2. delete the files of sources that are gone, so that no rebuilt catalog can bring them back
 * 3. replace the catalog
 * 4. delete superseded files
 */
async function updateIndex(root, listing, parse, { full = false } = {}) {
  if (!Array.isArray(listing?.sources)) throw new TypeError("The listing has no sources.");
  const lock = requireLock(root);
  // The store may have been opened before another process finished its update.
  const catalog = await loadCatalog(root);
  mkdirSync(join(root, SOURCES), { recursive: true, mode: FOLDER_MODE });

  const files = listSourceFiles(root);
  const entries = new Map();
  const result = { added: 0, changed: 0, removed: 0, unchanged: 0, fresh: [], warnings: [...catalog.warnings] };
  const warn = text => result.warnings.push(text);
  const gone = [];
  const damaged = [];
  const superseded = [];
  const unreachable = listing.unreachable ?? [];

  const keepEntry = id => {
    if (catalog.entries.has(id)) entries.set(id, catalog.entries.get(id));
  };
  // The catalog's sizes and times belong to one version of the source file.
  const knownEntry = (id, newest) => {
    const entry = catalog.entries.get(id);
    return entry?.file === newest.file ? entry : entryOf(newest);
  };

  async function updateListed(id, source) {
    const { newest, older, bad, busy } = await readVersions(root, files.get(id));
    if (busy) {
      warn(`The index file of ${source.label} couldn't be read (${reason(busy)}). It will be tried again.`);
      keepEntry(id);
      return;
    }
    const known = newest && knownEntry(id, newest);
    if (!full && newest && isUnchanged(known, newest.doc, source)) {
      entries.set(id, known);
      superseded.push(...older, ...bad);
      result.unchanged++;
      return;
    }

    let parsed;
    try {
      parsed = await parse(source, newest && !full && sameParsing(known, source) ? newest.doc.cursor : null);
      if (!Array.isArray(parsed?.notes)) throw new Error("no notes returned");
    } catch (error) {
      // The parser gives another label to a file that mustn't be named.
      warn(`${error.label ?? source.label} couldn't be read (${reason(error)}). ` +
        (newest ? "Its earlier notes were kept." : "It isn't in the index."));
      if (newest) entries.set(id, known);
      else if (bad.length) keepEntry(id);
      return;
    }
    result.warnings.push(...parsed.warnings ?? []);
    touchLock(lock);
    const current = writeSource(root, source, parsed, newest);
    const before = new Set(newest?.doc.notes.map(note => note.id));
    result.fresh.push(...current.doc.notes.map(note => note.id).filter(noteId => !before.has(noteId)));
    entries.set(id, entryOf(current, { ...source, context: source.context ?? null }));
    superseded.push(...(files.get(id) ?? []).filter(file => file !== current.file));
    result[!newest ? "added" : current === newest ? "unchanged" : "changed"]++;
  }

  async function updateUnlisted(id) {
    const { newest, older, bad, busy } = await readVersions(root, files.get(id));
    const { key, kind } = newest?.doc ?? catalog.entries.get(id) ?? {};
    const waiting = key !== undefined && unreachable.some(prefix => isUnder(prefix, key));
    if (busy) {
      warn(`An index file couldn't be read (${reason(busy)}). It will be tried again.`);
      keepEntry(id);
    } else if (newest && MIRRORED.includes(kind) && !waiting) {
      // Newest last: if this stops halfway, no older version may take its place.
      gone.push({ id, files: [...bad, ...older, newest.file], entry: knownEntry(id, newest) });
    } else if (newest) {
      entries.set(id, knownEntry(id, newest));
      superseded.push(...older);
      damaged.push(...bad.map(file => ({ id, file })));
    } else if (bad.length && waiting) {
      warn("A damaged index file will be replaced once its folder can be read again.");
      keepEntry(id);
    } else if (bad.length) {
      damaged.push(...bad.map(file => ({ id, file })));
    } else if (waiting || !MIRRORED.includes(kind)) {
      // For other sources this is the state after a crash between deleting the files and replacing the catalog.
      warn("An index file is missing, and its notes are gone.");
    }
  }

  const listed = new Map();
  for (const source of listing.sources) {
    const id = sourceId(source.key);
    if (!listed.has(id)) listed.set(id, source);
  }
  for (const [id, source] of listed) {
    await updateListed(id, source);
    keepLock(lock);
  }
  for (const id of new Set([...catalog.entries.keys(), ...files.keys()])) {
    if (listed.has(id)) continue;
    await updateUnlisted(id);
    keepLock(lock);
  }

  // The rest runs in one go, so check once more that the index is still ours to change.
  touchLock(lock);

  for (const { id, files: names, entry } of gone) {
    if (names.every(file => tryRemove(join(root, SOURCES, file)))) continue;
    warn("An index file is in use, so the notes of a deleted file are still there. The next update tries again.");
    entries.set(id, entry);
  }
  for (const { id, file } of damaged) {
    const path = join(root, SOURCES, file);
    try {
      renameSync(path, path + ".bad");
      warn(`The index file ${file} is damaged and its original is gone. It was renamed to ${file}.bad.`);
    } catch (error) {
      warn(`The index file ${file} is damaged and couldn't be renamed (${reason(error)}).`);
      if (!entries.has(id)) keepEntry(id);
    }
  }

  result.removed = [...catalog.entries.keys()].filter(id => !entries.has(id)).length;

  const text = serializeCatalog(entries);
  if (text !== catalog.text) writeAtomic(join(root, CATALOG), text, { mode: FILE_MODE });

  // What can't be deleted now is found again by the next update.
  const leftovers = listDir(join(root, SOURCES)).filter(name => SOURCE_TEMP.test(name));
  for (const file of [...superseded, ...leftovers]) tryRemove(join(root, SOURCES, file));
  for (const file of listDir(root)) if (CATALOG_TEMP.test(file)) tryRemove(join(root, file));
  return { entries, result };
}

// ---- Store ----

/** Opens the index for reading. Never writes, and works without an index too. */
export async function openStore(dir) {
  const root = resolve(dir);
  let { entries, warnings } = await loadCatalog(root);
  const warn = text => {
    if (!warnings.includes(text)) warnings.push(text);
  };

  const ordered = () => {
    const rank = ({ kind }) => (DATA_DIR_KINDS.includes(kind) ? 0 : 1);
    return [...entries].sort(([, a], [, b]) => rank(a) - rank(b) || compare(a.key, b.key));
  };

  async function readCurrent(id) {
    while (entries.has(id)) {
      const { file } = entries.get(id);
      const { state, doc, error } = await readSource(root, file);
      if (state === "ok") return doc;
      if (state === "missing") {
        // An update may have replaced the file since the catalog was read.
        const fresh = await loadCatalog(root);
        entries = fresh.entries;
        fresh.warnings.forEach(warn);
        if (entries.get(id)?.file !== file) continue;
      }
      warn(state === "busy" ? `An index file couldn't be read (${reason(error)}).` : `The index file ${file} is ${
        state === "bad" ? "damaged" : "missing"}. The next update repairs it if the original still exists.`);
      break;
    }
    return null;
  }

  async function* allNotes() {
    for (const [id] of ordered()) {
      const doc = await readCurrent(id);
      for (const note of doc?.notes ?? []) yield { ...note, sourceKey: doc.key };
    }
  }

  return {
    get revision() { return revisionOf(entries); },
    get warnings() { return [...warnings]; },

    projects() {
      const found = new Map();
      for (const [, { defines }] of ordered()) {
        if (defines && !found.has(defines.id)) found.set(defines.id, { id: defines.id, name: defines.name });
      }
      return [...found.values()];
    },

    /** Yields every note once, the data directory first. */
    async *notes() {
      const seen = new Set();
      for await (const note of allNotes()) {
        const same = sha(JSON.stringify([note.type, note.title, note.text]));
        if (seen.has(same)) continue;
        seen.add(same);
        yield note;
      }
    },

    /** Also finds a note that notes() skips as a repeat, so an ID stays valid when a copy appears. */
    async note(id) {
      for await (const note of allNotes()) if (note.id === id) return note;
      return null;
    },

    /**
     * Expects the caller to hold the lock. parse(source, cursor) must return all notes of the source,
     * also when it resumes from a cursor.
     */
    async update(listing, parse, options) {
      const updated = await updateIndex(root, listing, parse, options);
      entries = updated.entries;
      warnings = [];
      return updated.result;
    },
  };
}

// ---- Joined projects ----

const isJoinedProject = project => isObject(project) &&
  [project.id, project.name].every(value => typeof value === "string" && value.trim()) &&
  (project.memory === null || typeof project.memory === "string") &&
  // Lists from before 0.12.0 have no root. The next join adds it.
  (project.root == null || typeof project.root === "string");

/** The projects that joined the brain as [{ id, name, memory, root }], or null if the list is damaged. Never writes. */
export async function readJoined(dir) {
  let text;
  try {
    text = await readText(join(resolve(dir), JOINED));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const projects = parseIndexFile(text)?.projects;
  return Array.isArray(projects) && projects.every(isJoinedProject) ? projects : null;
}

/** Expects the caller to hold the lock. */
export function writeJoined(dir, projects) {
  const root = resolve(dir);
  requireLock(root);
  writeAtomic(join(root, JOINED), JSON.stringify({ schema: SCHEMA, projects }), { mode: FILE_MODE });
}

/**
 * Reads the joined projects as { projects, warnings } and repairs a damaged list. Expects the caller to hold the lock.
 * Taking a damaged list for an empty one would empty the index, so the projects in the index count as joined.
 */
export async function loadJoined(dir) {
  const root = resolve(dir);
  requireLock(root);
  const known = await readJoined(root);
  if (known) return { projects: known, warnings: [] };
  const projects = (await openStore(root)).projects().map(({ id, name }) => ({ id, name, memory: null, root: null }));
  copyFileSync(join(root, JOINED), join(root, JOINED + ".bad"));
  writeJoined(root, projects);
  return {
    projects,
    warnings: [`The list of joined projects was damaged. It was kept as ${JOINED}.bad and rebuilt from the index.`],
  };
}

// ---- Delete ----

const isLink = path => Boolean(lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());

/** Deletes the index but nothing unknown inside its folder. Expects the caller to hold the lock. */
export async function deleteIndex(dir) {
  const root = resolve(dir);
  const sources = join(root, SOURCES);
  const derived = join(root, DERIVED);
  if ([root, sources, derived].some(isLink)) throw new Error("The index folder is a link, so nothing was deleted.");
  requireLock(root);

  // Oldest first: if this stops halfway, no older version of a deleted file may remain and take its place.
  const own = listDir(sources).filter(name => [SOURCE_FILE, SOURCE_TEMP, SOURCE_BAD].some(pattern => pattern.test(name)))
    .map(name => ({ path: join(sources, name), time: lstatSync(join(sources, name)).mtimeMs }))
    .sort((a, b) => a.time - b.time);
  for (const { path } of own) remove(path);
  try {
    rmdirSync(sources);
  } catch (error) {
    // On some systems a folder with unknown files gives EEXIST.
    if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
  }
  remove(derived);
  for (const name of listDir(root)) {
    if (name === CATALOG || CATALOG_TEMP.test(name) || OTHER_FILES.test(name)) remove(join(root, name));
  }
}
