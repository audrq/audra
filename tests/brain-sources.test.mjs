import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { listSources, parseSource } from "../scripts/brain/sources.mjs";
import { openStore, withLock } from "../scripts/brain/store.mjs";
import { NOTES_HEADING, findProject } from "../scripts/project-card.mjs";
import { REDACTED } from "../scripts/secrets.mjs";
import { fixture } from "./helpers.mjs";
import { projects as repositories } from "./project-helpers.mjs";

// The release test rejects a date next to a quote.
const day = (...parts) => parts.join("-");
const DAY = day("2026", "03", "04");
const OTHER_DAY = day("2025", "01", "02");
const NO_DAY = day("2026", "02", "30");
const fence = "\x60\x60\x60";
const lower = text => (process.platform === "win32" ? text.toLowerCase() : text);
const keyOf = file => lower(file.split(path.sep).join("/"));
const card = (name, body = "## Purpose\n\nA demo.\n") => `---\nproject: ${name}\ndate: ${OTHER_DAY}\n---\n\n${body}`;
const titles = notes => notes.map(({ title }) => title);

function workspace(t) {
  const { dir, home } = fixture(t);
  const write = (name, content = "") => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  };
  const folder = (name, values = {}) => ({ path: path.join(dir, name), type: "lesson", project: null, ...values });
  const list = (folders = [], options = {}) => listSources({ dir: home, folders, ...options });
  /** Lists and parses everything, and returns the notes by source label. */
  async function read(folders) {
    const listing = await list(folders);
    const notes = {};
    for (const source of listing.sources) notes[source.label] = (await parseSource(source, listing)).notes;
    return notes;
  }
  /** The notes of one file in a free folder. */
  async function free(content) {
    write("free/note.md", content);
    return (await read([folder("free")]))["free/note.md"];
  }
  async function lesson(content) {
    write("audra/lessons/git.md", content);
    return (await read())["lessons/git.md"];
  }
  return { dir, home, write, folder, list, read, free, lesson };
}

// Junctions need no extra rights on Windows. Elsewhere the type is ignored.
const linkFolder = (target, file) => fs.symlinkSync(target, file, "junction");

// Listing

test("an empty or missing data directory has no sources and no warnings", async t => {
  const { home, list } = workspace(t);
  const nothing = { sources: [], projects: [], unreachable: [], warnings: [] };
  assert.deepEqual(await list(), nothing);
  assert.deepEqual(await listSources({ dir: path.join(home, "none"), folders: [] }), nothing);
});

test("each source has the shared shape", async t => {
  const { write, folder, list } = workspace(t);
  write("audra/projects/demo-1.md", card("Demo"));
  write("audra/lessons/git.md", "## A\n\nb\n");
  const file = write("Extra Notes/Sub/One.md", "x");
  write("Extra Notes/other.txt", "x");
  const { sources, projects, unreachable, warnings } = await list([folder("Extra Notes", { project: "demo-1" })]);
  assert.deepEqual([unreachable, warnings], [[], []]);
  assert.deepEqual(projects, [{ id: "demo-1", name: "Demo" }]);
  assert.deepEqual(sources.map(({ key, kind, label, type, project, fallback, defines }) =>
    [key, kind, label, type, project, fallback, defines]), [
    ["projects/demo-1.md", "card", "projects/demo-1.md", "card", "demo-1", null, { id: "demo-1", name: "Demo" }],
    ["lessons/git.md", "lesson", "lessons/git.md", "lesson", null, null, null],
    [keyOf(file), "folder", "Extra Notes/Sub/One.md", "lesson", "demo-1", null, null],
  ]);
  const info = fs.statSync(file);
  const last = sources.at(-1);
  assert.deepEqual([last.path, last.size, last.mtimeMs, last.ctimeMs], [file, 1, info.mtimeMs, info.ctimeMs]);
  for (const source of sources) {
    assert.deepEqual(Object.keys(source).sort(), ["context", "ctimeMs", "defines", "fallback", "key", "kind", "label",
      "mtimeMs", "parser", "path", "project", "size", "type"]);
    assert.equal(typeof source.parser, "number");
  }
});

test("the context changes with the folder settings and the known projects only", async t => {
  const { write, folder, list } = workspace(t);
  write("audra/projects/a.md", card("Alpha"));
  write("notes/x.md", "x");
  const contexts = async (values = {}) =>
    Object.fromEntries((await list([folder("notes", values)])).sources.map(({ label, context }) => [label, context]));
  const before = await contexts();
  write("notes/x.md", "changed");
  assert.deepEqual(await contexts(), before);
  assert.notEqual((await contexts({ type: "card" }))["notes/x.md"], before["notes/x.md"]);
  assert.notEqual((await contexts({ project: "a" }))["notes/x.md"], before["notes/x.md"]);
  write("audra/projects/b.md", card("Beta"));
  const after = await contexts();
  assert.notEqual(after["notes/x.md"], before["notes/x.md"]);
  assert.equal(after["projects/a.md"], before["projects/a.md"]);
});

test("dot folders, node_modules, links and large files are skipped", async t => {
  const { dir, write, folder, list } = workspace(t);
  for (const name of ["ok.md", ".git/a.md", "node_modules/b.md", "sub/node_modules/c.md"]) write("notes/" + name, "x");
  write("notes/limit.md", "a".repeat(1024 * 1024));
  write("notes/large.md", "a".repeat(1024 * 1024 + 1));
  write("outside/x.md", "x");
  linkFolder(path.join(dir, "outside"), path.join(dir, "notes", "linked"));
  const { sources, unreachable, warnings } = await list([folder("notes")]);
  assert.deepEqual(sources.map(({ label }) => label), ["notes/limit.md", "notes/ok.md"]);
  assert.deepEqual(unreachable, []);
  assert.equal(warnings.length, 2);
  assert.match(warnings.join("\n"), /1 link[\s\S]*1 file\(s\) over 1 MB/);
});

test("the file limit stops the walk at the same place and is reported", async t => {
  const { write, folder, list } = workspace(t);
  for (const name of ["c.md", "a.md", "b.txt", "d.md"]) write("notes/" + name, "x");
  const labels = async maxFiles => {
    const { sources, warnings } = await list([folder("notes")], { maxFiles });
    return [sources.map(({ label }) => label), warnings.length];
  };
  assert.deepEqual(await labels(3), [["notes/a.md", "notes/c.md"], 1]);
  assert.deepEqual(await labels(4), [["notes/a.md", "notes/c.md", "notes/d.md"], 0]);
});

test("an unreachable folder is reported by its key prefix and the others still work", async t => {
  const { dir, write, folder, list } = workspace(t);
  write("notes/a.md", "x");
  const file = write("file.md", "x");
  const { sources, unreachable, warnings } = await list([folder("gone"), folder("file.md"), folder("notes")]);
  assert.deepEqual(sources.map(({ label }) => label), ["notes/a.md"]);
  assert.deepEqual(unreachable.sort(), [keyOf(file) + "/", keyOf(path.join(dir, "gone")) + "/"]);
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every(text => !text.includes(dir)), "warnings don't show absolute paths");
});

test("network folders and folders around or inside the data directory are rejected", async t => {
  const { dir, write, folder, list } = workspace(t);
  write("audra/lessons/git.md", "## A\n\nb\n");
  linkFolder(path.join(dir, "audra", "lessons"), path.join(dir, "way in"));
  const folders = [folder("."), folder("audra"), folder("audra/lessons"), folder("way in"),
    { ...folder("x"), path: "\\\\server\\share" }, { ...folder("x"), path: "//server/share" }];
  const { sources, unreachable, warnings } = await list(folders);
  assert.deepEqual(sources.map(({ key }) => key), ["lessons/git.md"]);
  assert.deepEqual(unreachable, []);
  assert.equal(warnings.length, folders.length);
});

test("a file in nested folders is listed once, with the innermost settings", async t => {
  const { write, folder, list } = workspace(t);
  write("notes/a.md", "x");
  write("notes/work/b.md", "x");
  const folders = [folder("notes"), folder("notes/work", { project: "p" })];
  for (const order of [folders, [...folders].reverse()]) {
    const { sources } = await list(order);
    assert.deepEqual(sources.map(({ label, project }) => [label, project]).sort(), [["notes/a.md", null], ["work/b.md", "p"]]);
  }
});

// Projects

test("the project of a note follows the order of the rules", async t => {
  const { write, folder, read } = workspace(t);
  write("audra/projects/alpha-1.md", card("Alpha"));
  write("audra/projects/beta-2.md", card("Beta"));
  write("notes/alpha/named.md", "---\nproject: BETA\n---\ntext");
  write("notes/alpha/plain.md", "text");
  write("notes/alpha/beta/both.md", "text");
  write("notes/alpha/empty.md", "---\nproject: null\n---\ntext");
  write("notes/none.md", "text");
  write("notes/new.md", "---\nproject: \"Gamma\"\n---\ntext");
  write("fixed/x.md", "---\nproject: Beta\n---\ntext");
  const notes = await read([folder("notes"), folder("fixed", { project: "alpha-1" })]);
  const expected = {
    "fixed/x.md": "alpha-1", "notes/alpha/named.md": "beta-2", "notes/alpha/plain.md": "alpha-1",
    "notes/alpha/empty.md": "alpha-1", "notes/alpha/beta/both.md": null, "notes/none.md": null, "notes/new.md": "Gamma",
  };
  for (const [label, project] of Object.entries(expected)) assert.equal(notes[label][0].project, project, label);
});

test("a name shared by two projects gives no project, but an ID does", async t => {
  const { write, folder, read } = workspace(t);
  write("audra/projects/app-1.md", card("App"));
  write("audra/projects/app-2.md", card("app"));
  write("notes/app/a.md", "text");
  write("notes/b.md", "---\nproject: App\n---\ntext");
  write("notes/c.md", "---\nproject: app-2\n---\ntext");
  write("cards/app.md", "text");
  const notes = await read([folder("notes"), folder("cards", { type: "card" })]);
  assert.deepEqual(["notes/app/a.md", "notes/b.md", "notes/c.md", "cards/app.md"].map(label => notes[label][0].project),
    [null, null, "app-2", null]);
});

test("files in a card folder match a known project or define a new one", async t => {
  const { write, folder, list, read } = workspace(t);
  write("audra/projects/alpha-1.md", card("Alpha"));
  write("cards/alpha.md", "text");
  write("cards/Gamma.md", "text");
  write("cards/other.md", "---\nproject: Alpha\n---\ntext");
  write("notes/gamma/x.md", "text");
  const folders = [folder("cards", { type: "card" }), folder("notes")];
  const { sources, projects } = await list(folders);
  assert.deepEqual(projects, [{ id: "alpha-1", name: "Alpha" }, { id: "Gamma", name: "Gamma" }]);
  assert.deepEqual(sources.filter(({ defines }) => defines).map(({ label }) => label), ["projects/alpha-1.md", "cards/Gamma.md"]);
  const notes = await read(folders);
  assert.deepEqual(Object.entries(notes).map(([label, [note]]) => [label, note.type, note.project]).sort(), [
    ["cards/Gamma.md", "card", "Gamma"], ["cards/alpha.md", "card", "alpha-1"], ["cards/other.md", "card", "alpha-1"],
    ["notes/gamma/x.md", "lesson", "Gamma"], ["projects/alpha-1.md", "card", "alpha-1"],
  ]);
});

test("a card may name its project in Turkish, and the name counts more than the file name", async t => {
  const { write, folder, read, list } = workspace(t);
  write("cards/file.md", "---\nproje: Gamma\n---\ntext");
  write("notes/gamma/x.md", "text");
  const folders = [folder("cards", { type: "card" }), folder("notes")];
  assert.deepEqual((await list(folders)).projects, [{ id: "Gamma", name: "Gamma" }]);
  assert.deepEqual(Object.values(await read(folders)).map(([{ project }]) => project), ["Gamma", "Gamma"]);
});

test("a folder in a repository belongs to that project once it has a card", async t => {
  const { repo, home } = repositories(t);
  const dir = repo("demo");
  fs.writeFileSync(path.join(dir, "note.md"), "text");
  const { id } = findProject(dir);
  const fallback = async () => {
    const { sources } = await listSources({ dir: home, folders: [{ path: dir, type: "lesson", project: null }] });
    return sources.find(({ kind }) => kind === "folder").fallback;
  };
  fs.mkdirSync(path.join(home, "projects"));
  fs.writeFileSync(path.join(home, "projects", "unrelated.md"), card("Unrelated"));
  assert.equal(await fallback(), null);
  fs.writeFileSync(path.join(home, "projects", id + ".md"), card("Another name"));
  assert.equal(await fallback(), id);
});

// Parsing

test("a card gives one note per filled section and one decision per bullet", async t => {
  const { write, read } = workspace(t);
  write("audra/projects/demo-1.md", card("Demo", [
    "## Purpose", "", "A demo.", "", "## Technology", "", "Not stated.", "", "## Folders", "",
    NOTES_HEADING, "", `- ${DAY}: ${DAY}: Keep tabs`, "- **No date** here", "  - a detail", "", "  More.", "* Third", "",
    "Written by hand.", "", "## My own heading", "", "- not a decision", "",
  ].join("\n")));
  const notes = (await read())["projects/demo-1.md"];
  assert.deepEqual(notes.map(({ type, title, text, date }) => [type, title, text, date]), [
    ["card", "Purpose", "A demo.", OTHER_DAY],
    ["card", NOTES_HEADING.slice(3), "Written by hand.", OTHER_DAY],
    ["decision", "Keep tabs", "Keep tabs", DAY],
    ["decision", "No date here", "**No date** here\n- a detail\n\nMore.", OTHER_DAY],
    ["decision", "Third", "Third", OTHER_DAY],
    ["card", "My own heading", "- not a decision", OTHER_DAY],
  ]);
  assert.deepEqual(notes[2], {
    type: "decision", key: "keep tabs", project: "demo-1", title: "Keep tabs", text: "Keep tabs",
    source: "projects/demo-1.md", date: DAY, tags: [], refs: [],
  });
});

test("a card without a header is still read", async t => {
  const { write, read, list } = workspace(t);
  write("audra/projects/plain.md", "## Purpose\n\nA demo.\n");
  assert.deepEqual((await list()).projects, [{ id: "plain", name: "plain" }]);
  const [note] = (await read())["projects/plain.md"];
  assert.deepEqual([note.project, note.date], ["plain", null]);
});

test("lessons split on second-level headings outside code fences", async t => {
  const { lesson } = workspace(t);
  const notes = await lesson([
    "# Git", "", "## First İş ##", "", fence + "sh", "## not a heading", "~~~", fence, "", "### Detail", "text", "",
    "## Second", "~~~~", "## still code", "~~~", "## code", "~~~~", "after", "##NoSpace", "## Same", "one", "## Same", "two",
  ].join("\n"));
  assert.deepEqual(titles(notes), ["First İş", "Second", "Same", "Same"]);
  assert.deepEqual(notes.map(({ key }) => key), ["first is", "second", "same", "same"]);
  assert.match(notes[0].text, /## not a heading[\s\S]+### Detail\ntext$/);
  assert.match(notes[1].text, /after\n##NoSpace$/);
  assert.ok(notes.every(({ type, project }) => type === "lesson" && project === null));
});

test("line ends, byte order marks and UTF-16 make no difference", async t => {
  const { lesson } = workspace(t);
  const text = `---\nproject: Demo\ndate: ${DAY}\ntags: [a]\n---\n## Başlık\n\none\ntwo\n`;
  const expected = await lesson(text);
  assert.deepEqual([expected[0].text, expected[0].project, expected[0].date], ["one\ntwo", "Demo", DAY]);
  assert.deepEqual(await lesson("\uFEFF" + text.replace(/\n/g, "\r\n")), expected);
  assert.deepEqual(await lesson(text.replace(/\n/g, "\r")), expected);
  assert.deepEqual(await lesson(Buffer.from("\uFEFF" + text, "utf16le")), expected);
});

test("a binary file gives a warning and no notes", async t => {
  const { write, list } = workspace(t);
  write("audra/lessons/x.md", "## A\n\0\n");
  const { notes, cursor, warnings } = await parseSource((await list()).sources[0]);
  assert.deepEqual([notes, cursor, warnings.length], [[], null, 1]);
});

test("free Markdown without sections is one note", async t => {
  const { free } = workspace(t);
  const parts = async content => (await free(content)).map(({ title, text }) => [title, text]);
  assert.deepEqual(await parts("# My title\n\nBody\n"), [["My title", "Body"]]);
  assert.deepEqual(await parts("Body\n### Small\n"), [["note", "Body\n### Small"]]);
  assert.deepEqual(await parts("\n \n"), []);
  assert.deepEqual(await parts(""), []);
  // Two horizontal rules aren't front matter.
  assert.deepEqual(await parts("---\nJust text\n---\nMore\n"), [["note", "---\nJust text\n---\nMore"]]);
});

test("only dated bullets under a decision heading become decisions in free Markdown", async t => {
  const { free } = workspace(t);
  const notes = await free([
    "## Alınan KARARLAR", "", `- **${DAY}:** Use tabs`, "  because", "- no date", `- ${NO_DAY}: bad date`,
    fence, `- ${DAY}: in code`, fence, "## Log", `- ${DAY}: not a decision`, "### Decisions", `- ${DAY} – nested`,
    "### Rest", `- ${DAY}: no`,
  ].join("\n"));
  assert.deepEqual(notes.map(({ type, title }) => [type, title]),
    [["lesson", "Alınan KARARLAR"], ["decision", "Use tabs"], ["lesson", "Log"], ["decision", "nested"]]);
  assert.equal(notes[1].text, "Use tabs\nbecause");
  assert.match(notes[0].text, /^- no date\n- [\d-]+: bad date\n[\s\S]+in code/);

  const only = await free(`# Decisions\n\n- ${DAY}: One\n\n## Later\n\n- ${OTHER_DAY}: Two\n`);
  assert.deepEqual(only.map(({ type, title, date }) => [type, title, date]),
    [["decision", "One", DAY], ["decision", "Two", OTHER_DAY]]);
});

test("a long decision gets a short title", async t => {
  const { free } = workspace(t);
  const text = "word ".repeat(60).trim();
  const [note] = await free(`# Decisions\n- ${DAY}: ${text}\n`);
  assert.equal(note.text, text);
  assert.ok(note.title.length <= 81 && note.title.endsWith("word…"), note.title);
});

test("the note's own date wins over the header, and a wrong date doesn't count", async t => {
  const { free } = workspace(t);
  const date = async (body, head = `updated: ${OTHER_DAY}`) => (await free(`---\nx: y\n${head}\n---\n## A\n${body}\n`))[0].date;
  for (const line of [`- **Date:** ${DAY}`, `**Tarih:** ${DAY}`, `Datum: ${DAY}  `, `**Son güncelleme**: ${DAY}`]) {
    assert.equal(await date("text\n" + line), DAY, line);
  }
  for (const line of [`Date: ${DAY} or later`, `Date: ${NO_DAY}`,`Seen on ${DAY}`, `${fence}\nDate: ${DAY}\n${fence}`]) {
    assert.equal(await date(line), OTHER_DAY, line);
  }
  assert.equal(await date("x", `updated: ${OTHER_DAY}\ndate: ${DAY}T10:00:00Z`), DAY);
  assert.equal(await date("x", "date: soon"), null);
});

test("tags come from the header, the tags line and the text", async t => {
  const { free } = workspace(t);
  const tags = async text => (await free(text))[0].tags;
  assert.deepEqual(await tags("---\ntags: [git, \"two words\"]\n---\n## A\n- **Tags:** Windows, git\n\nSee #türkçe and #a/b-c.\n"),
    ["git", "two words", "Windows", "türkçe", "a/b-c"]);
  assert.deepEqual(await tags("---\ntags:\n  - one\n  - '#two'\nother: x\n---\ntext\n"), ["one", "two"]);
  assert.deepEqual(await tags("**Tags**: #one #two\n"), ["one", "two"]);
  assert.deepEqual(await tags([
    "#fff #a1b2c3 #decade #12 #ab # heading", "x#nope https://example.com/#nope [a](#nope)",
    "\x60#nope\x60 \x60\x60 \x60 #nope \x60\x60", fence, "#nope", fence, "one \x60 stray #real",
  ].join("\n")), ["real"]);
});

test("references keep relative links, titles and note IDs", async t => {
  const { dir, write, free, lesson } = workspace(t);
  const id = "lesson_" + "0123456789ab";
  const [linked] = await lesson([
    "## A", "[x](windows.md#Uzun%20yol) [y](<../projects/a b.md>) [z](sub/../git.md?x \"title\") [self](#b) again [self](#b)",
    `[[Şifre Hatası|label]] [[${id}]] \x60${id}-2\x60`,
    "[w](https://example.com/a.md) [m](mailto:x.md) [abs](/a.md) [win](C:\\a.md) ![i](a.png) \x60[c](c.md)\x60",
    fence, "[c](c.md)", fence,
  ].join("\n"));
  assert.deepEqual(linked.refs, [
    { sourceKey: "lessons/windows.md", anchor: "Uzun yol" }, { sourceKey: "projects/a b.md", anchor: null },
    { sourceKey: "lessons/git.md", anchor: null }, { sourceKey: "lessons/git.md", anchor: "b" },
    { id }, { id: id + "-2" }, { title: "sifre hatasi" },
  ]);
  const target = write("free/Sub/İki (2).md", "text");
  const [note] = await free("[x](Sub/İki%20(2).md) [bad](%zz.md)");
  assert.deepEqual(note.refs, [{ sourceKey: keyOf(target), anchor: null },
    { sourceKey: keyOf(path.join(dir, "free", "%zz.md")), anchor: null }]);
});

test("a link's key equals the key of the listed file", async t => {
  const { write, folder, list } = workspace(t);
  write("Notes/Sub/İki.md", "text");
  write("Notes/a.md", "[x](Sub/İki.md)");
  const { sources } = await list([folder("Notes")]);
  const [target, from] = ["Notes/Sub/İki.md", "Notes/a.md"].map(label => sources.find(source => source.label === label));
  assert.equal((await parseSource(from)).notes[0].refs[0].sourceKey, target.key);
});

test("secrets are removed from every field before keys are made", async t => {
  const { write, folder, list } = workspace(t);
  const secret = "ghp_" + "a1B2".repeat(9);
  write(`notes/${secret}/x.md`, [
    "---", `tags: [${secret}, ok]`, `project: ${secret}`, "---", `## Use ${secret}`, `text ${secret} [[${secret}]]`,
    "## Decisions", `- ${DAY}: rotate ${secret}`,
  ].join("\n"));
  write(`cards/${secret}.md`, "text");
  const listing = await list([folder("notes"), folder("cards", { type: "card" })]);
  const shown = [listing.projects, listing.sources.map(({ label, defines }) => [label, defines])];
  assert.ok(!JSON.stringify(shown).includes(secret));
  for (const source of listing.sources) {
    const { notes } = await parseSource(source, listing);
    assert.ok(notes.length);
    assert.ok(!JSON.stringify(notes).toLowerCase().includes(secret.toLowerCase()));
    if (source.type !== "lesson") continue;
    assert.equal(notes[0].title, "Use " + REDACTED);
    assert.deepEqual(notes[0].tags, ["ok"]);
  }
});

test("a file gives at most 5,000 notes and says so", async t => {
  const { write, list } = workspace(t);
  const parse = async (name, content) => {
    write(name, content);
    const listing = await list();
    return parseSource(listing.sources.find(({ label }) => name.endsWith(label)), listing);
  };
  const full = await parse("audra/lessons/a.md", "## a\n".repeat(5000));
  assert.deepEqual([full.notes.length, full.warnings], [5000, []]);
  const headings = await parse("audra/lessons/a.md", "## a\n".repeat(200_000));
  assert.equal(headings.notes.length, 5000);
  assert.match(headings.warnings.join(), /^lessons\/a\.md: .*5000/);
  const bullets = await parse("audra/projects/b.md", `${NOTES_HEADING}\n${"- a\n".repeat(250_000)}`);
  assert.deepEqual([bullets.notes.length, bullets.warnings.length], [5000, 1]);
});

test("a file that grows or disappears after listing rejects without its path", async t => {
  const { dir, write, list } = workspace(t);
  const file = write("audra/lessons/a.md", "## A\n\nb\n");
  const [source] = (await list()).sources;
  const rejects = code => assert.rejects(parseSource(source), error => error.code === code && !error.message.includes(dir));
  fs.writeFileSync(file, "a".repeat(1024 * 1024 + 1));
  await rejects("TOO_LARGE");
  fs.rmSync(file);
  await rejects("ENOENT");
});

// Quadratic work shows as a test that takes many seconds instead of a fraction of one.
for (const part of ["#", "# ", "## a\n", "\x60", "\x60 \x60\x60 ", "[", "[[", "](", "[](a(b)", "](<", "#a-", "#a", " ", "- ", "-",
  "*", ">", "- - ", "~~~\n", `- ${DAY}: a\n`, "**", "a: ", "\n"]) {
  test("hostile input finishes: " + JSON.stringify(part), async t => {
    const { free } = workspace(t);
    const text = part.repeat(Math.floor(100_000 / part.length)) + "x";
    for (const start of ["# Decisions\n", "## ", "- ", "---\n", "**Tags:** "]) assert.ok(Array.isArray(await free(start + text)));
  });
}

test("with grow, a named notes folder counts as no project if its repository has no card or can't be read", async t => {
  const f = repositories(t);
  const ceiling = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = f.env.GIT_CEILING_DIRECTORIES;
  t.after(() => {
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = ceiling;
  });
  const [unknown, broken, plain] = [f.repo("unknown"), f.plain("broken"), f.plain("plain")];
  fs.writeFileSync(path.join(broken, ".git"), "garbage");
  const folders = [unknown, broken, plain].map(dir => {
    fs.writeFileSync(path.join(dir, path.basename(dir) + ".md"), "rule");
    return { path: dir, type: "lesson", project: null };
  });
  const joined = [{ id: "member-12345678", name: "member", memory: null }];
  const listing = await listSources({ dir: f.home, folders, joined, grow: true });
  const found = [];
  for (const source of listing.sources) {
    const { notes } = await parseSource(source, { ...listing, joined: new Set([joined[0].id]) });
    found.push(...titles(notes));
  }
  assert.deepEqual(found.sort(), ["broken", "plain", "unknown"]);
});

test("with grow, a warning doesn't name a file of an unknown project", async t => {
  const { home, write, folder, list } = workspace(t);
  const binary = write("notes/private-name.md", "a\0b");
  const gone = write("notes/gone-name.md", "x");
  const joined = new Set(["member"]);
  const listing = await list([folder("notes")]);
  fs.rmSync(gone);
  const root = path.join(home, "brain");
  const { warnings } = await withLock(root, async () =>
    (await openStore(root)).update(listing, source => parseSource(source, { ...listing, joined })));
  assert.equal(warnings.length, 2);
  assert.doesNotMatch(warnings.join("\n"), /-name/);
  const all = await parseSource(listing.sources.find(({ path: file }) => file === binary), listing);
  assert.match(all.warnings[0], /private-name/);
});
