// The documents that project cards name: which are read, which never are, and what happens when things move.
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test from "node:test";
import { MAX_DOCUMENTS, findDocuments, isPlainPath, namedDocuments } from "../scripts/brain/documents.mjs";
import { buildGraph } from "../scripts/brain/graph.mjs";
import { listSources, parseSource } from "../scripts/brain/sources.mjs";
import { openStore } from "../scripts/brain/store.mjs";
import { findProject, repositoryRoot } from "../scripts/project-card.mjs";
import { brain, until } from "./brain-helpers.mjs";

const onWindows = process.platform === "win32";
const how = (...paths) => "\n## How it works\n\n" + paths.map(name => `- A part: does it → \x60${name}\x60\n`).join("");

/** A brain that reads documents, with one repository and helpers for its files and its card. */
function documents(t, settings = { documents: true }) {
  const b = brain(t, settings);
  const alpha = b.repo("alpha");
  const put = (name, text = "A rule about it.\n") => {
    b.write(path.join(alpha, name), text);
    return path.join(alpha, name);
  };
  const name = (...paths) => b.card(alpha, "alpha", how(...paths));
  const join = async (dir = alpha) => {
    const result = await b.call("join", "--cwd", dir);
    assert.equal(result.code, 0, result.err);
    return result;
  };
  const search = async (query, ...more) => {
    const { code, out, err } = await b.call("search", "--query", query, "--json", ...more);
    assert.equal(code, 0, err);
    return JSON.parse(out);
  };
  const notes = async () => {
    const found = [];
    for await (const note of (await openStore(b.file("brain"))).notes()) if (note.type === "document") found.push(note);
    return found;
  };
  /** The files that an up-to-date index holds as documents. */
  const sources = async () => {
    await search("rule");
    return [...new Set((await notes()).map(({ source }) => source))].sort();
  };
  return { ...b, alpha, put, name, join, search, sources, notes };
}

test("paths come from behind the arrows, and only Markdown counts", () => {
  assert.deepEqual(namedDocuments([
    "Intro → \x60intro.md\x60", "- Engine: see \x60before.md\x60 → \x60docs/engine.md\x60, \x60lib/engine/\x60, \x60lib/a.js\x60",
    "- No arrow \x60none.md\x60", "* Wrapped: does it →", "  \x60docs/ı ş.MD\x60 and \x60docs/engine.md\x60",
  ].join("\n")), ["docs/engine.md", "docs/ı ş.MD"]);
});

test("a path that could lead out, hides something or names a device is refused", () => {
  for (const good of ["a.md", "docs/a b.md", "docs/Çalışma.MD", "docs/v1.2/x.y.md"]) assert.ok(isPlainPath(good), good);
  for (const bad of ["../a.md", "docs/../../a.md", "docs/..", "/etc/a.md", "C:/a.md", "C:a.md", "C:\\a.md", "\\a.md", "docs\\a.md",
    "\\\\server\\share\\a.md", "//server/share/a.md", "//?/C:/a.md", "\\\\.\\C:\\a.md", "a.txt:b.md", "a.md:b", "a.md::$DATA",
    ".git/a.md", ".claude/a.md", "docs/.private/a.md", "docs/.env.md", "./a.md", ".md", "node_modules/x/a.md", "docs/Node_Modules/a.md",
    "docs//a.md", "docs./a.md", "docs /a.md", "nul.md", "docs/CON/a.md", "com1.x.md", "a\u0000.md", "a\n.md", "a.txt", "docs/", ""]) {
    assert.ok(!isPlainPath(bad), JSON.stringify(bad));
  }
});

test("a search finds what a named document says, linked to the card", async t => {
  const b = documents(t);
  const secret = "ghp_" + "a1B2".repeat(9);
  b.put("docs/engine.md", ["# **Cat** engine", "", "Drawn from spheres.", "", "## Eyes", "", "Parallax keeps the pupils steady.",
    "", "## Empty", "", "## Decisions", "", "- One", "", "See [eyes](#eyes) and [map](map.md#roads).", "", `key ${secret}`].join("\n"));
  b.put("docs/map.md", "Roads first.\n\n## Roads\n\nA rule for roads.\n");
  const id = b.name("docs/engine.md", "docs/map.md");
  await b.join();

  const { results: [found], warnings } = await b.search("parallax pupils");
  assert.deepEqual(warnings, []);
  assert.match(found.id, /^document_[0-9a-f]{12}$/);
  assert.deepEqual([found.type, found.project, found.title, found.source],
    ["document", id, "Cat engine: Eyes", "alpha/docs/engine.md"]);
  assert.match((await b.call("show", "--id", found.id)).out, /> Parallax keeps the pupils steady/);

  const notes = await b.notes();
  assert.deepEqual(notes.map(({ title }) => title), ["Cat engine", "Cat engine: Eyes", "Cat engine: Decisions", "map", "map: Roads"]);
  assert.ok(!JSON.stringify(notes).includes(secret));
  const all = [];
  for await (const note of (await openStore(b.file("brain"))).notes()) all.push(note);
  const { links } = buildGraph({ notes: all, projects: [] });
  const linked = (from, to) => links.some(link => link.reason === "reference" && link.from === from.id && link.to === to.id);
  const card = all.find(({ title }) => title === "How it works");
  assert.ok(notes.every(note => linked(note, card)));
  assert.ok(linked(notes[2], notes[1]) && linked(notes[2], notes[4]), "links between documents work");
});

test("the Turkish section works too, and only the card of the project itself counts", async t => {
  const b = documents(t);
  b.put("docs/a.md");
  b.card(b.alpha, "alpha", how("docs/a.md").replace("How it works", "Nasıl çalışır"));
  // A card in an extra folder and a card of a project that stays out can name documents as they like.
  const extra = b.plain("cards");
  b.write(path.join(extra, "alpha.md"), how("docs/b.md"));
  b.put("docs/b.md");
  const beta = b.repo("beta");
  b.write(path.join(beta, "own.md"), "A rule of beta.");
  b.card(beta, "beta", how("own.md"));
  b.set({ documents: true, folders: [{ path: extra, type: "card" }] });
  await b.join();
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);
  await b.join(beta);
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md", "beta/own.md"]);
});

test("documents are read only while they are on", async t => {
  const b = documents(t, {});
  b.put("docs/a.md", "Zebra rule.\n");
  b.name("docs/a.md");
  await b.join();
  assert.deepEqual(await b.notes(), []);
  b.set({ documents: true });
  const [{ id }] = (await b.search("zebra")).results;
  // The index still holds them until the next build.
  b.set({ documents: false });
  assert.equal((await b.call("show", "--id", id)).code, 5);
  assert.equal((await b.search("zebra")).total, 0);
  assert.deepEqual(await b.notes(), []);
});

test("nothing outside the visible files of the repository is read", async t => {
  const b = documents(t);
  const outside = b.plain("outside");
  b.write(path.join(outside, "a.md"), "A rule outside.");
  b.write(path.join(b.dir, "above.md"), "A rule above.");
  b.put("docs/ok.md");
  b.put(".git/info/a.md");
  b.put(".hidden/a.md");
  b.put("node_modules/a.md");
  b.put("private/a.md");
  b.put("private/kept.md");
  b.put("secret.md");
  b.put("excluded.md");
  b.git(b.alpha, "add", "private/kept.md");
  b.put(".gitignore", "private/\nsecret.md\n");
  fs.appendFileSync(path.join(b.alpha, ".git", "info", "exclude"), "excluded.md\n");
  b.put("large.md", "rule ".repeat(220_000));
  b.put("folder.md/x.txt");
  // Junctions need no extra rights on Windows. Elsewhere the type is ignored.
  fs.symlinkSync(outside, path.join(b.alpha, "linked"), "junction");
  fs.symlinkSync(path.join(b.alpha, "private"), path.join(b.alpha, "docs", "inner"), "junction");
  fs.symlinkSync(path.join(b.alpha, ".git", "info"), path.join(b.alpha, "docs", "info"), "junction");
  if (!onWindows) fs.symlinkSync(path.join(outside, "a.md"), path.join(b.alpha, "link.md"));
  // Repositories inside this one belong to other projects.
  const nested = path.join(b.alpha, "nested");
  fs.mkdirSync(nested);
  b.git(nested, "init", "-q");
  b.commit(nested, "a.md", "A rule of another repository.");
  const module = path.join(b.alpha, "module");
  fs.mkdirSync(module);
  b.git(module, "init", "-q");
  b.commit(module, "a.md", "A rule of a submodule.");
  b.git(b.alpha, "-c", "advice.addEmbeddedRepo=false", "add", "module");
  if (onWindows) fs.writeFileSync(path.join(b.alpha, "docs", "ok.txt") + ":stream.md", "A rule in a stream.");

  const refused = ["../above.md", "docs/../../above.md", path.join(b.dir, "above.md"), path.join(outside, "a.md").replaceAll("\\", "/"),
    ".git/info/a.md", ".hidden/a.md", "node_modules/a.md", "private/a.md", "secret.md", "excluded.md", "large.md", "folder.md",
    "linked/a.md", "docs/inner/a.md", "docs/info/a.md", "link.md", "nested/a.md", "module/a.md", "docs/ok.txt:stream.md",
    "docs/*.md", "docs/missing.md", ":(top)secret.md"];
  b.name("docs/ok.md", "private/kept.md", ...refused);
  await b.join();
  const { warnings } = await b.search("rule");
  assert.deepEqual(await b.sources(), ["alpha/docs/ok.md", "alpha/private/kept.md"], "a tracked file isn't ignored");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], new RegExp(`^documents of alpha: skipped ${refused.length} `));
  assert.ok(!warnings[0].includes(b.dir));
});

test("a file with a second hard link isn't read, not even if the link comes after the check", async t => {
  const b = documents(t);
  const outside = path.join(b.plain("outside"), "a.md");
  b.write(outside, "A rule outside.");
  fs.linkSync(outside, path.join(b.alpha, "hard.md"));
  b.put("ok.md");
  const id = b.name("hard.md", "ok.md");
  await b.join();
  assert.deepEqual(await b.sources(), ["alpha/ok.md"]);
  assert.match((await b.search("rule")).warnings.join(), /skipped 1 /);

  const joined = [{ id, name: "alpha", memory: null, root: b.alpha }];
  const { sources } = await listSources({ dir: b.home, joined, documents: true });
  const source = sources.find(({ type }) => type === "document");
  fs.linkSync(path.join(b.alpha, "ok.md"), path.join(b.dir, "second.md"));
  await assert.rejects(parseSource(source), { code: "NOT_A_FILE" });
});

test("paths that differ only in case name one document on Windows", { skip: !onWindows && "only Windows ignores case" }, async t => {
  const b = documents(t);
  b.put("docs/a.md");
  const { id } = findProject(b.alpha);
  const paths = ["docs/a.md", "DOCS/A.md", ...Array.from({ length: MAX_DOCUMENTS - 1 }, (_, i) => `docs/${i}.md`)];
  const found = await findDocuments({ id, root: b.alpha, dir: b.home, paths, maxBytes: 100 });
  assert.deepEqual([found.files.map(({ rel }) => rel), found.over], [["docs/a.md"], 0]);
});

test("an older Audra can clear the documents, and a project that is gone can lose them", async t => {
  const b = documents(t);
  b.put("a.md");
  b.name("a.md");
  await b.join();
  // Version 0.11 removes sources that aren't listed only if they are of these kinds.
  const { sources } = JSON.parse(fs.readFileSync(b.file("brain", "catalog.json"), "utf8"));
  assert.ok(Object.values(sources).every(({ kind }) => ["card", "lesson", "folder", "memory"].includes(kind)));
  fs.renameSync(b.alpha, path.join(b.dir, "elsewhere"));
  assert.deepEqual(await b.sources(), ["alpha/a.md"]);
  // The way the README describes.
  const [card] = fs.readdirSync(b.file("projects"));
  const text = fs.readFileSync(b.file("projects", card), "utf8");
  b.write(b.file("projects", card), text.replace(how("a.md"), ""));
  assert.deepEqual((await b.search("rule")).warnings, []);
  assert.deepEqual(await b.sources(), []);
});

/** Cards in an extra folder, shaped like hand-kept Turkish ones, for a project without a card of its own. */
function folderCards(t, settings = {}) {
  const b = documents(t);
  const cards = b.plain("cards");
  const address = "https://example.com/team/alpha.git";
  b.git(b.alpha, "remote", "add", "origin", address);
  b.put("docs/a.md");
  const set = (values = {}) => b.set({ documents: true, folders: [{ path: cards, type: "card" }], ...values });
  set(settings);
  const card = (name, { proje = "alpha", kaynak = address, paths = ["docs/a.md"] } = {}) => {
    const head = Object.entries({ proje, kaynak }).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}\n`);
    b.write(path.join(cards, name), `---\n${head.join("")}---\n\n## Ne işe yarar\n\nBir rule.\n` +
      how(...paths).replace("How it works", "Nasıl çalışır"));
  };
  return { ...b, set, cards, card, address };
}

test("a card in an extra folder names documents, and its project is found by name", async t => {
  const b = folderCards(t);
  b.card("alpha.md");
  await b.join();
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);
  const { id } = findProject(b.alpha);
  for (const project of ["alpha", "ALPHA", id]) {
    const { results, warnings } = await b.search("rule", "--project", project);
    assert.deepEqual([results.length, warnings], [2, []], project);
    assert.ok(results.every(note => note.project === id));
  }
  assert.match((await b.call("status")).out, /notes, 1 projects/);
  // The page shows the name too, and no project without notes.
  await b.join(b.repo("empty"));
  const url = new URL(/^OPEN (\S+)/.exec((await b.call("live")).out)[1]);
  const session = await fetch(new URL("/api/session", url), { method: "POST", body: JSON.stringify({ code: url.hash.slice(1) }) });
  const headers = { Authorization: "Bearer " + (await session.json()).token };
  assert.deepEqual((await (await fetch(new URL("/api/graph", url), { headers })).json()).projects, [{ id, name: "alpha" }]);
  const all = [];
  for await (const note of (await openStore(b.file("brain"))).notes()) all.push(note);
  const { links } = buildGraph({ notes: all, projects: [] });
  const named = all.find(({ title }) => title === "Nasıl çalışır");
  assert.ok(links.some(({ to, reason }) => to === named.id && reason === "reference"));

  // The file name counts without a header, the header before the file name, and any form of the address is fine.
  b.card("alpha.md", { proje: null, kaynak: null });
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);
  fs.rmSync(path.join(b.cards, "alpha.md"));
  assert.deepEqual(await b.sources(), []);
  b.card("other name.md", { kaynak: ["git", "example.com:team/Alpha.git"].join("@") });
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);
  b.set({ folders: [{ path: b.cards, type: "card", project: "alpha" }] });
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);
  b.set({ documents: false });
  await b.call("build");
  assert.deepEqual(await b.notes(), []);
});

test("a card in an extra folder reads nothing if its project or address doesn't fit", async t => {
  const b = folderCards(t);
  await b.join();
  const refused = async (pattern, message) => {
    const { warnings } = await b.search("rule");
    assert.deepEqual(await b.sources(), [], message);
    if (pattern) assert.match(warnings.join("\n"), pattern, message);
    else assert.deepEqual(warnings, [], message);
    assert.ok(!warnings.join().includes(b.dir));
  };
  for (const kaynak of ["https://example.com/other/alpha.git", "https://example.org/team/alpha", b.alpha]) {
    b.card("alpha.md", { kaynak });
    await refused(/^documents of alpha: not read, because the card's address/, kaynak);
  }
  b.card("alpha.md", { proje: "beta" });
  await refused(null, "the header names a project that hasn't joined");
  b.card("alpha.md", { paths: ["../cards/alpha.md", ".git/config.md"] });
  await refused(/skipped 2 /, "the path rules are the same");

  b.card("alpha.md");
  b.card("copy.md");
  await refused(/several cards name them/);
  fs.rmSync(path.join(b.cards, "copy.md"));
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);

  b.set({ folders: [{ path: b.cards, type: "card", project: "beta" }], grow: false });
  await refused(/cards\/alpha\.md: its documents weren't read, because its project isn't clear/);
  b.set({ folders: [{ path: b.cards, type: "lesson" }] });
  await refused(null, "only cards name documents");

  // Another project of the same name, known by its card only.
  b.set();
  b.write(b.file("projects", "alpha-00000000.md"), "---\nproject: Alpha\n---\n\n## Purpose\n\nX.\n");
  await refused(/its project isn't clear/);
  b.card("alpha.md", { proje: findProject(b.alpha).id });
  assert.deepEqual(await b.sources(), ["alpha/docs/a.md"], "an ID is always clear");
});

test("a card in the data directory wins over one in an extra folder", async t => {
  const b = folderCards(t);
  b.put("docs/b.md");
  b.card("alpha.md");
  b.name("docs/b.md");
  await b.join();
  assert.deepEqual(await b.sources(), ["alpha/docs/b.md"]);
  b.name();
  assert.deepEqual(await b.sources(), [], "also if it names no documents");
});

test("documents stay while the card in the extra folder can't be read", async t => {
  const b = folderCards(t);
  b.card("alpha.md");
  await b.join();
  assert.equal((await b.notes()).length, 1);
  const file = path.join(b.cards, "alpha.md");
  for (const folder of [{ path: b.cards, type: "card" }, { path: b.cards, type: "card", project: "alpha" }]) {
    b.set({ folders: [folder] });
    await b.search("rule");
    // While the folder is away, and then with a file system error for the card alone.
    fs.renameSync(b.cards, b.cards + "-away");
    assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);
    fs.renameSync(b.cards + "-away", b.cards);
    const { readFile } = fs.promises;
    fs.promises.readFile = async (target, ...rest) => {
      if (target === file) throw Object.assign(new Error("in use"), { code: "EBUSY" });
      return readFile(target, ...rest);
    };
    syncBuiltinESMExports();
    try {
      assert.deepEqual(await b.sources(), ["alpha/docs/a.md"]);
    } finally {
      fs.promises.readFile = readFile;
      syncBuiltinESMExports();
    }
  }
  fs.rmSync(file);
  assert.deepEqual(await b.sources(), [], "a deleted card is not an unreadable one");
});

test("the data directory inside a repository isn't read as documents", async t => {
  const b = documents(t);
  b.lesson("general");
  // The fixture's folder becomes the repository around the data directory.
  b.git(b.dir, "init", "-q");
  b.write(path.join(b.dir, "own.md"), "A rule.");
  b.card(b.dir, "around", how("audra/lessons/general.md", "own.md"));
  await b.join(b.dir);
  assert.deepEqual(await b.sources(), ["around/own.md"]);
});

test("a folder is read only while it holds the joined project, and only if Git answers", async t => {
  const b = documents(t);
  b.put("a.md");
  const other = b.repo("other");
  b.write(path.join(other, "a.md"), "A rule of another project.");
  const { id } = findProject(b.alpha);
  const find = root => findDocuments({ id, root, dir: b.home, paths: ["a.md"], maxBytes: 100 });
  assert.equal((await find(b.alpha)).files.length, 1);
  for (const root of [other, b.plain("no repository"), path.join(b.dir, "gone"), null, "//server/share", "\\\\server\\share"]) {
    const found = await find(root);
    assert.deepEqual([found.files, found.waiting], [[], ["a.md"]], root);
  }
  // Git can still name the project, but not list its files.
  fs.writeFileSync(path.join(b.alpha, ".git", "index"), "garbage");
  assert.deepEqual((await find(b.alpha)).files, []);
  assert.deepEqual((await find(b.alpha)).waiting, ["a.md"]);
});

test("a changed document is read again, and one that the card drops goes", async t => {
  const b = documents(t);
  b.put("docs/a.md", "## One\n\nAn old rule.\n");
  b.put("docs/b.md");
  b.name("docs/a.md", "docs/b.md");
  await b.join();
  const [{ id }] = (await b.search("old")).results;
  assert.match((await b.call("build")).out, /0 added, 0 changed, 0 removed, 3 unchanged/);
  b.put("docs/a.md", "## One\n\nA fresh rule, longer.\n");
  assert.match((await b.call("build")).out, /0 added, 1 changed, 0 removed, 2 unchanged/);
  assert.equal((await b.search("fresh")).results[0].id, id);
  assert.equal((await b.search("old")).total, 0);
  b.name("docs/b.md");
  assert.match((await b.call("build")).out, /1 removed/);
  assert.deepEqual(await b.sources(), ["alpha/docs/b.md"]);
  b.put(".gitignore", "docs/\n");
  assert.deepEqual(await b.sources(), [], "a document that becomes ignored goes too");
});

test("notes stay while the project's folder or its card can't be read, and follow a move", async t => {
  const b = documents(t);
  // Without a remote, a move would make it another project.
  b.git(b.alpha, "remote", "add", "origin", "https://example.com/team/alpha.git");
  b.put("docs/a.md");
  b.put("docs/b.md");
  b.name("docs/a.md", "docs/b.md");
  await b.join();
  const ids = async () => (await b.notes()).map(note => note.id).sort();
  const before = await ids();
  assert.equal(before.length, 2);

  const moved = path.join(b.dir, "moved");
  fs.renameSync(b.alpha, moved);
  const { warnings } = await b.search("rule");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^documents of alpha: 2 couldn't be checked now$/);
  assert.deepEqual(await ids(), before);
  await b.join(moved);
  assert.equal(b.joined()[0].root, moved);
  b.write(path.join(moved, "docs", "a.md"), "A new rule, much longer.");
  assert.deepEqual((await b.search("longer")).warnings, []);
  assert.deepEqual(await ids(), before);

  // Without the cards nobody knows which documents belong to the project.
  fs.renameSync(b.file("projects"), b.file("aside"));
  fs.writeFileSync(b.file("projects"), "in the way");
  await b.search("rule");
  assert.deepEqual(await ids(), before);
});

test("the main working tree is preferred, and two clones don't take turns", t => {
  const b = brain(t);
  const main = b.repo("main");
  b.git(main, "remote", "add", "origin", "https://example.com/team/app.git");
  const linked = path.join(b.dir, "linked");
  b.git(main, "worktree", "add", "-q", linked);
  const clone = b.repo("clone");
  b.git(clone, "remote", "add", "origin", "https://example.com/team/app.git");
  const root = (dir, known) => repositoryRoot(findProject(dir), known);
  assert.equal(root(linked), main);
  assert.equal(root(linked, linked), main);
  assert.equal(root(main, main), main);
  assert.equal(root(clone, main), main);
  assert.equal(root(main, clone), clone);
  assert.equal(root(clone, path.join(b.dir, "gone")), clone);
  assert.equal(root(clone, b.repo("unrelated")), clone);

  // A bare repository has no files of its own.
  const bare = path.join(b.dir, "bare.git");
  b.git(b.dir, "clone", "-q", "--bare", main, bare);
  const [one, two] = ["one", "two"].map(name => {
    b.git(bare, "worktree", "add", "-q", "-b", name, path.join(b.dir, name));
    return path.join(b.dir, name);
  });
  assert.equal(root(one), one);
  assert.equal(root(two, one), one);
  assert.equal(repositoryRoot({ id: "x", main: "//server/share", root: "//server/share" }), null);
});

test("joining from a linked worktree reads the main working tree", async t => {
  const b = documents(t);
  b.put("a.md", "The rule of main.");
  const linked = path.join(b.dir, "linked");
  b.git(b.alpha, "worktree", "add", "-q", linked);
  b.write(path.join(linked, "a.md"), "The rule of a branch.");
  b.name("a.md");
  await b.join(linked);
  assert.equal(b.joined()[0].root, b.alpha);
  assert.deepEqual((await b.notes()).map(({ text }) => text), ["The rule of main."]);
});

test("a list from before 0.12.0 keeps working and gets the folder at the next join or message", async t => {
  const b = documents(t);
  b.put("a.md");
  b.name("a.md");
  await b.join();
  const old = () => {
    const projects = b.joined().map(({ root, ...rest }) => ({ ...rest, memory: "kept" }));
    b.write(b.file("brain", "joined.json"), JSON.stringify({ schema: 1, projects }));
  };
  old();
  assert.deepEqual((await b.search("rule")).warnings, []);
  assert.deepEqual(await b.sources(), ["alpha/a.md"]);
  assert.match((await b.join()).out, /^alpha is part of the brain\. Notes: 0 added/);
  const [{ root, memory }] = b.joined();
  assert.deepEqual([root, memory], [b.alpha, "kept"]);
  assert.match((await b.join()).out, /already part/);

  old();
  const submit = () => b.invokeRaw("brain-grow", {
    hook_event_name: "UserPromptSubmit", session_id: "main", prompt: "Private prompt", cwd: b.alpha,
  });
  assert.equal(submit(), undefined, "the upgrade says nothing");
  await until(() => b.joined()[0].root === b.alpha && !fs.existsSync(b.file("brain", "lock")), "the folder");
  assert.equal(submit(), undefined);
  assert.deepEqual(fs.readdirSync(b.file("brain")).filter(name => name.endsWith(".grow")), []);
});

test("a project gives a limited number of documents and notes", async t => {
  const b = documents(t);
  const names = Array.from({ length: MAX_DOCUMENTS + 2 }, (_, i) => `docs/${i + 100}.md`);
  for (const name of names) b.put(name);
  b.put(names[0], Array.from({ length: 150 }, (_, i) => `## Part ${i}\n\nA rule.\n`).join(""));
  b.name("../no.md", ...names);
  await b.join();
  const { warnings } = await b.search("rule");
  assert.deepEqual(await b.sources(), names.slice(0, MAX_DOCUMENTS).map(name => "alpha/" + name));
  assert.match(warnings.join("\n"), /only the first 30 were read, 2 were skipped/);
  assert.equal((await b.notes()).length, 100 + MAX_DOCUMENTS - 1);
  const { err } = await b.call("build", "--full");
  assert.match(err, /alpha\/docs\/100\.md: only the first 100 of 150 notes/);
});

test("a file that an extra folder already brings isn't read twice", async t => {
  const b = documents(t);
  b.put("docs/a.md");
  b.put("b.md");
  b.name("docs/a.md", "b.md");
  b.set({ documents: true, folders: [{ path: path.join(b.alpha, "docs") }] });
  await b.join();
  assert.deepEqual(await b.sources(), ["alpha/b.md"]);
  assert.equal((await b.search("rule", "--type", "lesson")).total, 1);
});
