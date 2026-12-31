import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { hostname } from "node:os";
import path from "node:path";
import test from "node:test";
import { deleteIndex, openStore, withLock } from "../scripts/brain/store.mjs";
import { fold } from "../scripts/brain/text.mjs";
import { fixture } from "./helpers.mjs";

const note = (title, text, more = {}) => ({
  type: "lesson", key: fold(title), project: null, title, text, source: "lessons/a.md", date: null, tags: [], refs: [], ...more,
});
const decision = text => note(text, text, { type: "decision" });

/** Made-up originals. Each has notes and a version that stands for its size and times. */
function world(t) {
  const dir = path.join(fixture(t).home, "brain");
  const originals = new Map();
  let version = 0;
  const w = {
    dir, originals, parsed: [], unreachable: [],
    set(key, notes, more = {}) {
      const kind = key.startsWith("projects/") ? "card" : key.startsWith("lessons/") ? "lesson" :
        key.startsWith("claude/") ? "session" : "folder";
      originals.set(key, { ...originals.get(key), key, kind, notes, version: ++version, ...more });
    },
    listing: () => ({
      sources: [...originals.values()].map(({ key, kind, version: v, notes, cursor, fail, ...more }) => ({
        key, kind, path: "/made-up/" + key, label: key.split("/").slice(-2).join("/"), size: 10, mtimeMs: v + 0.25, ctimeMs: v,
        parser: 1, context: "c1", type: null, project: null, fallback: null, defines: null, ...more,
      })),
      projects: [], unreachable: w.unreachable, warnings: [],
    }),
    async parse(source, cursor) {
      w.parsed.push({ key: source.key, cursor });
      const { notes, cursor: next = null, fail } = originals.get(source.key);
      if (fail) throw fail;
      return { notes: structuredClone(notes), cursor: next, warnings: [] };
    },
    async update(options) {
      w.parsed = [];
      return withLock(dir, async () => (await openStore(dir)).update(w.listing(), w.parse, options));
    },
  };
  return w;
}

async function all(store) {
  const notes = [];
  for await (const item of store.notes()) notes.push(item);
  return notes;
}
const read = async dir => all(await openStore(dir));
const ids = async dir => Object.fromEntries((await read(dir)).map(({ title, id }) => [title, id]));
const texts = async dir => (await read(dir)).map(({ text }) => text);
const counts = ({ added, changed, removed, unchanged }) => [added, changed, removed, unchanged];

const sourcesDir = dir => path.join(dir, "sources");
const catalogFile = dir => path.join(dir, "catalog.json");
const files = dir => fs.readdirSync(sourcesDir(dir)).sort();
const sourceFile = (dir, key) => path.join(sourcesDir(dir),
  Object.values(JSON.parse(fs.readFileSync(catalogFile(dir), "utf8")).sources).find(entry => entry.key === key).file);
function snapshot(dir) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => {
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    return [file, fs.readFileSync(file, "utf8"), fs.statSync(file).mtimeMs];
  });
}

test("a missing index opens empty and isn't created", async t => {
  const { dir } = world(t);
  const store = await openStore(dir);
  assert.deepEqual(await all(store), []);
  assert.deepEqual(store.projects(), []);
  assert.deepEqual(store.warnings, []);
  assert.equal(await store.note("lesson_000000000000"), null);
  assert.ok(!fs.existsSync(dir));
});

test("notes come back complete, with an ID and their source, and the data directory comes first", async t => {
  const w = world(t);
  const card = note("Purpose", "A demo.", {
    type: "card", project: "demo-1", date: [2026, "01", "02"].join("-"), tags: ["x"], refs: [{ title: "git" }],
  });
  w.set("/extra/b.md", [note("Extra", "e")]);
  w.set("projects/demo-1.md", [card, note("Later", "l")], { defines: { id: "demo-1", name: "demo" } });
  w.set("claude/s1", [note("Talk", "s", { type: "session" })]);
  w.set("lessons/a.md", [note("Zebra", "z"), note("Apple", "a")]);
  assert.deepEqual(counts(await w.update()), [4, 0, 0, 0]);

  const store = await openStore(w.dir);
  const notes = await all(store);
  assert.deepEqual(notes.map(({ title }) => title), ["Zebra", "Apple", "Purpose", "Later", "Extra", "Talk"]);
  const found = notes.find(({ title }) => title === "Purpose");
  assert.deepEqual(found, { ...card, id: found.id, sourceKey: "projects/demo-1.md" });
  for (const { id, type } of notes) assert.match(id, new RegExp(`^${type}_[0-9a-f]{12}$`));
  assert.deepEqual(await store.note(found.id), found);
  assert.equal(await store.note("card_000000000000"), null);
  assert.deepEqual(store.projects(), [{ id: "demo-1", name: "demo" }]);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(w.dir).mode & 0o777, 0o700);
    for (const [file] of snapshot(w.dir)) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});

test("a repeated note is listed once but both IDs work", async t => {
  const w = world(t);
  w.set("/extra/copy.md", [note("Same", "body"), note("Same", "other")]);
  w.set("lessons/a.md", [note("Same", "body")]);
  await w.update();
  const store = await openStore(w.dir);
  assert.deepEqual((await all(store)).map(({ sourceKey, text }) => [sourceKey, text]),
    [["lessons/a.md", "body"], ["/extra/copy.md", "other"]]);
  const copy = JSON.parse(fs.readFileSync(sourceFile(w.dir, "/extra/copy.md"), "utf8")).notes[0].id;
  assert.equal((await store.note(copy)).sourceKey, "/extra/copy.md");
});

test("unchanged sources are neither parsed nor rewritten", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  w.set("lessons/empty.md", []);
  await w.update();
  const before = snapshot(w.dir);
  const { revision } = await openStore(w.dir);
  assert.deepEqual(counts(await w.update()), [0, 0, 0, 2]);
  assert.deepEqual(w.parsed, []);
  assert.deepEqual(snapshot(w.dir), before);

  // Touched without an edit: parsed once, and the source file stays.
  const file = sourceFile(w.dir, "lessons/a.md");
  const { mtimeMs } = fs.statSync(file);
  w.set("lessons/a.md", [note("A", "a")]);
  assert.deepEqual(counts(await w.update()), [0, 0, 0, 2]);
  assert.equal(w.parsed.length, 1);
  assert.equal(fs.statSync(file).mtimeMs, mtimeMs);
  await w.update();
  assert.equal(w.parsed.length, 0);
  assert.equal((await openStore(w.dir)).revision, revision);
});

test("full, a higher parser and a new context parse again; a lower parser doesn't", async t => {
  const w = world(t);
  const setA = more => Object.assign(w.originals.get("lessons/a.md"), more);
  w.set("lessons/a.md", [note("A", "a")], { cursor: { at: 5 } });
  await w.update();
  await w.update({ full: true });
  assert.deepEqual(w.parsed, [{ key: "lessons/a.md", cursor: null }]);
  setA({ parser: 2 });
  await w.update();
  assert.deepEqual(w.parsed, [{ key: "lessons/a.md", cursor: null }]);
  setA({ parser: 1 });
  await w.update();
  assert.deepEqual(w.parsed, []);
  setA({ context: "c2", notes: [note("A", "a", { project: "new" })] });
  assert.deepEqual(counts(await w.update()), [0, 1, 0, 0]);
  assert.deepEqual(w.parsed, [{ key: "lessons/a.md", cursor: null }]);
  assert.equal((await read(w.dir))[0].project, "new");
  await w.update();
  assert.deepEqual(w.parsed, []);
});

test("a changed source resumes from its cursor", async t => {
  const w = world(t);
  w.set("claude/s1", [note("Talk", "one", { type: "session" })], { cursor: { at: 3 } });
  await w.update();
  assert.deepEqual(w.parsed, [{ key: "claude/s1", cursor: null }]);
  w.set("claude/s1", [note("Talk", "one two", { type: "session" })], { cursor: { at: 7 } });
  await w.update();
  assert.deepEqual(w.parsed, [{ key: "claude/s1", cursor: { at: 3 } }]);
  assert.deepEqual(await texts(w.dir), ["one two"]);
});

test("deleted Markdown disappears, while sessions and unreachable folders stay", async t => {
  const w = world(t);
  for (const key of ["lessons/a.md", "projects/p.md", "/notes/x.md", "/notes2/y.md", "claude/s1"]) w.set(key, [note(key, key)]);
  await w.update();
  w.originals.clear();
  w.unreachable = ["/notes"];
  assert.deepEqual(counts(await w.update()), [0, 0, 3, 0]);
  assert.deepEqual((await texts(w.dir)).sort(), ["/notes/x.md", "claude/s1"]);
  assert.equal(files(w.dir).length, 2);
  w.unreachable = ["/notes/"];
  await w.update();
  assert.equal((await texts(w.dir)).length, 2);
  w.unreachable = [];
  await w.update();
  assert.deepEqual(await texts(w.dir), ["claude/s1"]);
});

test("a source that can't be parsed keeps its notes and is tried again", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "old")]);
  await w.update();
  const secretPath = path.join("private", "place");
  w.set("lessons/a.md", [note("A", "new")], { fail: Object.assign(new Error("open " + secretPath), { code: "EACCES" }) });
  w.set("lessons/b.md", [note("B", "b")]);
  const result = await w.update();
  assert.equal(result.added, 1);
  assert.match(result.warnings.join(), /lessons\/a\.md.*EACCES/);
  assert.ok(!result.warnings.join().includes(secretPath));
  assert.deepEqual(await texts(w.dir), ["old", "b"]);
  w.originals.get("lessons/a.md").fail = null;
  await w.update();
  assert.deepEqual(await texts(w.dir), ["new", "b"]);
});

test("IDs survive edits, reordering and renaming", async t => {
  const w = world(t);
  const long = "Close the reader before renaming the file on Windows";
  w.set("lessons/a.md", [note("One", "first body"), note("Two", "second body"), note("Three", "third body"), decision(long)]);
  await w.update();
  const before = await ids(w.dir);
  w.set("lessons/a.md", [
    decision(long + " again"), note("Three", "completely different"), note("Uno", "first body"), note("New", "fresh"), note("Two", "second body"),
  ]);
  await w.update();
  const after = await ids(w.dir);
  assert.equal(after["Three"], before["Three"]);
  assert.equal(after["Uno"], before["One"]);
  assert.equal(after["Two"], before["Two"]);
  assert.equal(after[long + " again"], before[long]);
  assert.ok(!Object.values(before).includes(after["New"]));

  // The old heading comes back while its ID is still in use.
  w.set("lessons/a.md", [note("One", "someone else"), note("Uno", "first body")]);
  await w.update();
  assert.deepEqual(await ids(w.dir), { One: before["One"] + "-2", Uno: before["One"] });
  w.set("lessons/a.md", [note("Uno", "first body"), note("One", "someone else, edited")]);
  await w.update();
  assert.deepEqual(await ids(w.dir), { One: before["One"] + "-2", Uno: before["One"] });
});

test("repeated headings get their own IDs and keep them", async t => {
  const w = world(t);
  const byText = async () => Object.fromEntries((await read(w.dir)).map(({ text, id }) => [text, id]));
  w.set("lessons/a.md", [note("Fix", "a"), note("Fix", "b"), note("Fix", "c")]);
  await w.update();
  const before = await byText();
  assert.deepEqual([before.b, before.c], [before.a + "-2", before.a + "-3"]);
  w.set("lessons/a.md", [note("Fix", "c"), note("Fix", "b")]);
  await w.update();
  assert.deepEqual(await byText(), { b: before.b, c: before.c });
  w.set("lessons/a.md", [note("Fix", "c"), note("Fix", "b edited")]);
  await w.update();
  assert.deepEqual(await byText(), { "b edited": before.b, c: before.c });
});

test("a gap in the numbers is filled, and thousands of equal headings finish", async t => {
  const w = world(t);
  const listed = async () => (await read(w.dir)).map(({ id }) => id);
  w.set("lessons/a.md", ["a", "b", "c"].map(text => note("Fix", text)));
  await w.update();
  const [first] = await listed();
  w.set("lessons/a.md", [note("Fix", "a"), note("Fix", "c"), note("Fix", "completely new"), note("Fix", "also new")]);
  await w.update();
  assert.deepEqual(await listed(), [first, first + "-3", first + "-2", first + "-4"]);

  // Quadratic work would take minutes here.
  const count = 100_000;
  w.set("lessons/b.md", Array.from({ length: count }, (_, i) => note("a", String(i))));
  await w.update();
  const ids = await listed();
  assert.equal(new Set(ids).size, count + 4);
  assert.ok(ids.at(-1).endsWith("-" + count));
});

test("an unclear or weak match, or another type, gets a new ID", async t => {
  const w = world(t);
  const replaced = async (from, to) => {
    w.set("lessons/a.md", from);
    await w.update({ full: true });
    const before = (await read(w.dir)).map(({ id }) => id);
    w.set("lessons/a.md", to);
    await w.update();
    for (const { id } of await read(w.dir)) assert.ok(!before.includes(id), id);
  };
  await replaced([decision("always run the quick tests first")],
    [decision("always run the quick tests later"), decision("always run the quick tests twice")]);
  await replaced([decision("prefer tabs over spaces")], [decision("deploy only on monday morning")]);
  await replaced([note("Same", "same body")], [note("Same", "same body", { type: "card" })]);
});

test("the same note in two sources has two IDs that don't depend on the order", async t => {
  const [a, b] = [world(t), world(t)];
  a.set("lessons/a.md", [note("X", "1")]);
  a.set("lessons/b.md", [note("X", "2")]);
  b.set("lessons/b.md", [note("X", "2")]);
  b.set("lessons/a.md", [note("X", "1")]);
  await a.update();
  await b.update();
  const [first, second] = await read(a.dir);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(await read(b.dir), [first, second]);
});

test("a broken, unsafe or missing catalog is rebuilt without losing notes, IDs or the revision", async t => {
  const w = world(t);
  w.set("projects/p.md", [note("Old", "body")], { defines: { id: "p", name: "P" } });
  w.set("claude/s1", [note("Talk", "gone original", { type: "session" })]);
  await w.update();
  w.set("projects/p.md", [note("New", "body")]);
  w.originals.delete("claude/s1");
  await w.update();
  const { revision } = await openStore(w.dir);
  const before = await read(w.dir);
  const good = fs.readFileSync(catalogFile(w.dir), "utf8");
  const unsafe = JSON.parse(good);
  Object.values(unsafe.sources)[0].file = "../../config.json";

  for (const text of ["", "{", "null", good.slice(0, -9), '{"schema":1}', JSON.stringify(unsafe), null]) {
    if (text === null) fs.rmSync(catalogFile(w.dir));
    else fs.writeFileSync(catalogFile(w.dir), text);
    const state = snapshot(w.dir);
    const store = await openStore(w.dir);
    assert.deepEqual(await all(store), before);
    assert.equal(store.revision, revision);
    assert.deepEqual(store.projects(), [{ id: "p", name: "P" }]);
    assert.equal(store.warnings.length, text === null ? 0 : 1);
    assert.deepEqual(snapshot(w.dir), state, "opening must not write");
    assert.deepEqual(counts(await w.update()), [0, 0, 0, 1]);
    assert.deepEqual(await read(w.dir), before);
    assert.deepEqual((await openStore(w.dir)).warnings, []);
  }
});

test("a rebuilt catalog uses the newest version, even after the clock was set back", async t => {
  const w = world(t);
  w.set("claude/s1", [note("Talk", "old", { type: "session" })]);
  await w.update();
  const oldFile = sourceFile(w.dir, "claude/s1");
  const doc = JSON.parse(fs.readFileSync(oldFile, "utf8"));
  const old = JSON.stringify({ ...doc, writtenAt: Date.now() + 1e9 });
  fs.writeFileSync(oldFile, old);
  w.set("claude/s1", [note("Talk", "new", { type: "session" })]);
  await w.update();
  fs.writeFileSync(oldFile, old);
  fs.rmSync(catalogFile(w.dir));
  assert.deepEqual(await texts(w.dir), ["new"]);
  await w.update();
  assert.equal(files(w.dir).length, 1);
});

test("a broken source file is replaced from its original", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  w.set("lessons/b.md", [note("B", "b")]);
  await w.update();
  const file = sourceFile(w.dir, "lessons/a.md");
  const good = JSON.parse(fs.readFileSync(file, "utf8"));
  const altered = JSON.stringify({ ...good, notes: [{ ...good.notes[0], text: "altered" }] });
  for (const text of ["", "\0\0\0", altered, null]) {
    if (text === null) fs.rmSync(file);
    else fs.writeFileSync(file, text);
    const store = await openStore(w.dir);
    assert.deepEqual((await all(store)).map(item => item.text), ["b"]);
    assert.equal(store.warnings.length, 1);
    await w.update();
    assert.deepEqual(w.parsed.map(({ key }) => key), ["lessons/a.md"]);
    assert.deepEqual(await texts(w.dir), ["a", "b"]);
    assert.equal(files(w.dir).length, 2);
  }
  // Without a readable original, the damaged file has to stay for now.
  fs.writeFileSync(file, "");
  w.originals.get("lessons/a.md").fail = new Error("busy");
  await w.update();
  assert.ok(fs.existsSync(file));
  assert.deepEqual(await texts(w.dir), ["b"]);
});

test("a broken source file without its original is set aside and reported", async t => {
  const w = world(t);
  w.set("claude/s1", [note("Talk", "t", { type: "session" })]);
  w.set("/drive/x.md", [note("X", "x")]);
  await w.update();
  const [session, drive] = ["claude/s1", "/drive/x.md"].map(key => sourceFile(w.dir, key));
  for (const file of [session, drive]) fs.writeFileSync(file, "broken");
  w.originals.clear();
  w.unreachable = ["/drive/"];
  const result = await w.update();
  assert.equal(result.removed, 1);
  assert.match(result.warnings.join("\n"), /renamed to .+\.bad/);
  assert.equal(fs.readFileSync(session + ".bad", "utf8"), "broken");
  assert.ok(fs.existsSync(drive), "the original may come back");

  w.unreachable = [];
  w.set("/drive/x.md", [note("X", "x")]);
  assert.deepEqual((await w.update()).warnings, []);
  assert.deepEqual(await texts(w.dir), ["x"]);
  assert.ok(fs.existsSync(session + ".bad"));
});

test("an unreadable index file is left alone", async t => {
  const w = world(t);
  w.set("claude/s1", [note("Talk", "t", { type: "session" })]);
  await w.update();
  const file = sourceFile(w.dir, "claude/s1");
  // A folder in its place gives a read error on every system.
  fs.renameSync(file, path.join(w.dir, "saved"));
  fs.mkdirSync(file);
  for (const listed of [true, false]) {
    if (!listed) w.originals.clear();
    const result = await w.update();
    assert.equal(result.removed, 0);
    assert.equal(result.warnings.length, 1);
  }
  fs.rmdirSync(file);
  fs.renameSync(path.join(w.dir, "saved"), file);
  assert.deepEqual(await texts(w.dir), ["t"]);
});

test("an index with a newer schema is refused and not changed", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  await w.update();
  const opened = await openStore(w.dir);
  const newer = file => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), schema: 2 }));
  const source = sourceFile(w.dir, "lessons/a.md");
  const good = fs.readFileSync(source, "utf8");
  w.set("lessons/a.md", [note("A", "changed")]);

  newer(source);
  let state = snapshot(w.dir);
  await assert.rejects(w.update(), { code: "NEWER_SCHEMA" });
  assert.deepEqual(snapshot(w.dir), state);
  fs.writeFileSync(source, good);

  newer(catalogFile(w.dir));
  state = snapshot(w.dir);
  await assert.rejects(openStore(w.dir), { code: "NEWER_SCHEMA" });
  await assert.rejects(withLock(w.dir, () => opened.update(w.listing(), w.parse)), { code: "NEWER_SCHEMA" });
  assert.deepEqual(snapshot(w.dir), state);
});

test("a reader follows an update that replaces and removes files under it", async t => {
  const w = world(t);
  for (const name of ["a", "b", "c"]) w.set(`lessons/${name}.md`, [note(name, name + "1")]);
  await w.update();
  const store = await openStore(w.dir);
  const { revision } = store;
  const seen = [];
  for await (const { text } of store.notes()) {
    seen.push(text);
    if (seen.length > 1) continue;
    w.set("lessons/b.md", [note("b", "b2")]);
    w.originals.delete("lessons/c.md");
    await w.update();
  }
  assert.deepEqual(seen, ["a1", "b2"]);
  assert.deepEqual(store.warnings, []);
  assert.notEqual(store.revision, revision);
});

test("an update sees what another process saved after this store was opened", async t => {
  const w = world(t);
  const early = await openStore(w.dir);
  w.set("claude/s1", [note("Talk", "t", { type: "session" })]);
  await w.update();
  w.originals.clear();
  await withLock(w.dir, () => early.update(w.listing(), w.parse));
  assert.deepEqual((await all(early)).map(({ text }) => text), ["t"]);
  assert.deepEqual(await texts(w.dir), ["t"]);
});

// ---- Crashes ----

const WRITES = ["mkdirSync", "openSync", "writeFileSync", "fsyncSync", "renameSync", "rmSync", "utimesSync"];

/** Runs fn while the write call with this number fails, and with `forever` all later ones too, as in a crash. */
async function failingAt(number, forever, fn) {
  const real = Object.fromEntries(WRITES.map(name => [name, fs[name]]));
  let calls = 0;
  for (const name of WRITES) {
    fs[name] = (...args) => {
      // Node 18 opens files to read through this function too, and only writes should fail.
      if (name === "openSync" && args[1] === "r") return real[name](...args);
      calls += 1;
      if (calls === number || (forever && calls > number)) {
        // A crash can leave half a file behind.
        if (calls === number && name === "writeFileSync") real.writeFileSync(args[0], args[1].slice(0, args[1].length / 2), args[2]);
        throw Object.assign(new Error("simulated"), { code: "EIO" });
      }
      return real[name](...args);
    };
  }
  syncBuiltinESMExports();
  try {
    await fn().catch(error => {
      if (error.code !== "EIO") throw error;
    });
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
  return calls >= number;
}

test("a failure at any write step neither loses nor brings back notes", async t => {
  const w = world(t);
  w.set("lessons/edit.md", [note("Heading", "edit old")]);
  w.set("lessons/gone.md", [note("Gone", "deleted text")]);
  w.set("lessons/same.md", [note("Same", "same")]);
  w.set("claude/s1", [note("Talk", "talk old", { type: "session" })]);
  w.set("claude/s2", [note("Kept", "kept", { type: "session" })]);
  await w.update();
  const start = path.join(path.dirname(w.dir), "start");
  fs.cpSync(w.dir, start, { recursive: true });
  const reset = () => {
    fs.rmSync(w.dir, { recursive: true, force: true });
    fs.cpSync(start, w.dir, { recursive: true });
  };

  w.set("lessons/edit.md", [note("Renamed", "edit old"), note("Extra", "extra")]);
  w.set("claude/s1", [note("Talk", "talk new", { type: "session" })]);
  w.set("lessons/new.md", [note("New", "new")]);
  w.originals.delete("lessons/gone.md");
  w.originals.delete("claude/s2");
  await w.update();
  const goal = await read(w.dir);
  const goalFiles = files(w.dir);

  // Many steps leave the same files behind, and checking those once is enough.
  const checked = new Set();
  const state = () => JSON.stringify(snapshot(w.dir)
    .map(([file, text]) => [file, text.replace(/"writtenAt":\d+/, "")]).sort(([a], [b]) => (a < b ? -1 : 1)));

  async function check(label) {
    // The lock belongs to the process that "crashed".
    fs.rmSync(path.join(w.dir, "lock"), { force: true });
    if (checked.has(state())) return;
    checked.add(state());
    const seen = await read(w.dir);
    const has = text => seen.some(item => item.text === text);
    for (const text of ["edit old", "same", "kept"]) assert.ok(has(text), `${label}: ${text}`);
    assert.ok(has("talk old") !== has("talk new"), label);
    const deleted = !has("deleted text");

    // The session's original disappears right after the crash.
    const talk = w.originals.get("claude/s1");
    const saved = path.join(path.dirname(w.dir), "saved");
    fs.rmSync(saved, { recursive: true, force: true });
    fs.cpSync(w.dir, saved, { recursive: true });
    w.originals.delete("claude/s1");
    await w.update();
    const later = await texts(w.dir);
    assert.ok(later.includes("talk old") !== later.includes("talk new"), label);
    if (has("talk new")) assert.ok(later.includes("talk new"), label);
    assert.ok(!later.includes("deleted text"), label);

    // The folder can't be read right after the crash.
    fs.rmSync(w.dir, { recursive: true, force: true });
    fs.cpSync(saved, w.dir, { recursive: true });
    w.unreachable = ["lessons/"];
    const listed = [...w.originals];
    w.originals.clear();
    await w.update();
    const offline = await texts(w.dir);
    for (const text of ["edit old", "same", "kept"]) assert.ok(offline.includes(text), `${label}: ${text}`);
    if (deleted) assert.ok(!offline.includes("deleted text"), label);

    w.unreachable = [];
    for (const [key, original] of [...listed, ["claude/s1", talk]]) w.originals.set(key, original);
    await w.update();
    assert.deepEqual(await read(w.dir), goal, label);
    assert.deepEqual(files(w.dir), goalFiles, label);
  }

  for (const forever of [true, false]) {
    let number = 1;
    for (let failed = true; failed; number++) {
      for (const catalog of ["kept", "lost"]) {
        reset();
        failed = await failingAt(number, forever, () => w.update());
        if (catalog === "lost") fs.rmSync(catalogFile(w.dir), { force: true });
        await check(`write ${number}, ${forever ? "crash" : "one failure"}, catalog ${catalog}`);
      }
    }
    assert.ok(number > 15, "the steps must really be covered");
  }
  assert.ok(checked.size > 10, "the steps must leave different states");
});

test("a failure while deleting the index never shows an older version", async t => {
  const w = world(t);
  const start = path.join(path.dirname(w.dir), "start");
  w.set("claude/s1", [note("Talk", "old", { type: "session" })]);
  await w.update();
  const oldFile = sourceFile(w.dir, "claude/s1");
  const old = fs.readFileSync(oldFile);
  w.set("claude/s1", [note("Talk", "new", { type: "session" })]);
  await w.update();
  // As left behind when the old version was in use.
  fs.writeFileSync(oldFile, old);
  fs.utimesSync(oldFile, 1000, 1000);
  fs.cpSync(w.dir, start, { recursive: true, preserveTimestamps: true });
  w.originals.clear();

  for (let number = 1, failed = true; failed; number++) {
    fs.rmSync(w.dir, { recursive: true, force: true });
    fs.cpSync(start, w.dir, { recursive: true, preserveTimestamps: true });
    failed = await failingAt(number, true, () => withLock(w.dir, () => deleteIndex(w.dir)));
    fs.rmSync(path.join(w.dir, "lock"), { force: true });
    fs.rmSync(catalogFile(w.dir), { force: true });
    assert.ok(!(await texts(w.dir)).includes("old"), "step " + number);
    await w.update();
    assert.ok(!(await texts(w.dir)).includes("old"), "step " + number);
  }
});

// ---- Lock ----

const lockFile = dir => path.join(dir, "lock");
const writeLock = (dir, owner, ageMs = 0) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(lockFile(dir), typeof owner === "string" ? owner : JSON.stringify(owner));
  const time = new Date(Date.now() - ageMs);
  fs.utimesSync(lockFile(dir), time, time);
};
const HOUR = 60 * 60_000;

test("the lock returns the result, is released after an error and lets one in at a time", async t => {
  const { dir } = world(t);
  assert.equal(await withLock(dir, () => 7), 7);
  await assert.rejects(withLock(dir, () => { throw new Error("mine"); }), /mine/);
  assert.deepEqual(fs.readdirSync(dir), []);

  let release;
  const first = withLock(dir, () => new Promise(resolve => { release = resolve; }));
  while (!release) await new Promise(setImmediate);
  await assert.rejects(withLock(dir, () => assert.fail("two at once")), { code: "LOCKED" });
  release("done");
  assert.equal(await first, "done");
  assert.equal(await withLock(dir, () => "next"), "next");
});

test("two builds at once: one works, the other is told", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  const results = await Promise.allSettled([w.update(), w.update()]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.equal(results.find(({ status }) => status === "rejected").reason.code, "LOCKED");
  assert.deepEqual(await texts(w.dir), ["a"]);
});

test("only a stale lock is taken over", async t => {
  const { dir } = world(t);
  const child = spawn(process.execPath, ["-e", "process.stdin.resume()"], { stdio: ["pipe", "ignore", "ignore"] });
  t.after(() => child.kill());
  await once(child, "spawn");
  const { pid: ended } = spawnSync(process.execPath, ["-e", ""]);
  const run = () => withLock(dir, () => "mine");

  for (const [owner, age] of [
    [{ pid: child.pid, host: hostname() }, 0],
    [{ pid: ended, host: hostname() + "-other", platform: process.platform }, 0],
    // Windows and WSL can share a host name and this folder, but not their process IDs.
    [{ pid: ended, host: hostname(), platform: "another" }, 0],
    ["", 0],
  ]) {
    writeLock(dir, owner, age);
    await assert.rejects(run(), { code: "LOCKED" });
    assert.ok(fs.existsSync(lockFile(dir)));
  }
  for (const [owner, age] of [
    [{ pid: ended, host: hostname(), platform: process.platform }, 0],
    [{ pid: child.pid, host: hostname(), platform: process.platform }, HOUR],
    [{ pid: ended, host: hostname() + "-other" }, HOUR],
    ["", HOUR],
  ]) {
    writeLock(dir, owner, age);
    assert.equal(await run(), "mine");
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});

test("an update keeps its lock fresh and stops when another process took it over", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  await w.update();
  const before = snapshot(w.dir);
  const store = await openStore(w.dir);
  w.set("lessons/a.md", [note("A", "changed")]);
  const other = JSON.stringify({ pid: process.pid, host: hostname(), token: "other" });
  await assert.rejects(withLock(w.dir, () => store.update(w.listing(), (source, cursor) => {
    writeLock(w.dir, other);
    return w.parse(source, cursor);
  })), { code: "LOCKED" });
  assert.equal(fs.readFileSync(lockFile(w.dir), "utf8"), other, "it isn't ours to remove");
  fs.rmSync(lockFile(w.dir));
  assert.deepEqual(snapshot(w.dir), before);

  w.set("lessons/b.md", [note("B", "b")]);
  const ages = [];
  await withLock(w.dir, () => store.update(w.listing(), (source, cursor) => {
    ages.push(Date.now() - fs.statSync(lockFile(w.dir)).mtimeMs);
    fs.utimesSync(lockFile(w.dir), 1000, 1000);
    return w.parse(source, cursor);
  }));
  assert.equal(ages.length, 2);
  for (const age of ages) assert.ok(age < HOUR);
});

test("changing the index without the lock is refused", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  await w.update();
  const store = await openStore(w.dir);
  await assert.rejects(store.update(w.listing(), w.parse), /withLock/);
  await assert.rejects(deleteIndex(w.dir), /withLock/);
  await assert.rejects(withLock(w.dir, () => store.update({}, w.parse)), TypeError);
  assert.deepEqual(await texts(w.dir), ["a"]);
});

// ---- Delete ----

test("deleting the index leaves only unknown files", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  await w.update();
  const source = sourceFile(w.dir, "lessons/a.md");
  for (const file of [source + ".bad", source + ".42.tmp", ...["catalog.json.42.tmp", "server.json",
    "open-0123456789abcdef.html", "open-0123456789abcdef.html.42.tmp", "mine.txt"].map(name => path.join(w.dir, name))]) {
    fs.writeFileSync(file, "x");
  }
  fs.writeFileSync(path.join(sourcesDir(w.dir), "mine.md"), "x");
  fs.mkdirSync(path.join(w.dir, "derived", "deep"), { recursive: true });
  await withLock(w.dir, () => deleteIndex(w.dir));
  assert.deepEqual(fs.readdirSync(w.dir, { recursive: true }).sort(), ["mine.txt", "sources", path.join("sources", "mine.md")]);
  assert.deepEqual(await read(w.dir), []);
  await withLock(w.dir, () => deleteIndex(w.dir));

  await w.update();
  assert.deepEqual(await texts(w.dir), ["a"]);
});

test("a linked index folder isn't deleted", async t => {
  const w = world(t);
  w.set("lessons/a.md", [note("A", "a")]);
  await w.update();
  const linked = path.join(path.dirname(w.dir), "linked");
  fs.symlinkSync(w.dir, linked, "junction");
  await assert.rejects(withLock(linked, () => deleteIndex(linked)), /link/);

  const outside = path.join(path.dirname(w.dir), "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep.txt"), "x");
  fs.symlinkSync(outside, path.join(w.dir, "derived"), "junction");
  await assert.rejects(withLock(w.dir, () => deleteIndex(w.dir)), /link/);
  assert.deepEqual(fs.readdirSync(outside), ["keep.txt"]);
  assert.deepEqual(await texts(w.dir), ["a"]);
});
