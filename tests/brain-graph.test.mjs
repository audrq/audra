import assert from "node:assert/strict";
import test from "node:test";
import { buildGraph, findLinks } from "../scripts/brain/graph.mjs";

function note(id, fields = {}) {
  const title = fields.title ?? "Note " + id;
  return {
    id, sourceKey: "lessons/" + id + ".md", type: "lesson", key: title.toLowerCase(), project: null, title,
    text: "", source: "lessons/" + id + ".md", date: null, tags: [], refs: [], ...fields,
  };
}
const card = (id, project, key, fields) => note(id, { type: "card", project, key, title: key, ...fields });
const pairs = links => links.map(({ from, to, reason }) => `${from}>${to} ${reason}`);
const projects = [{ id: "orchard-1", name: "Orchard" }, { id: "harbor-2", name: "Harbor Map" }];
const many = (count, make) => Array.from({ length: count }, (_, i) => make(i));
// Built at run time: the release test reads a literal date before quoted text as a dated instruction.
const date = (month, day) => new Date(Date.UTC(2026, month - 1, day)).toISOString().slice(0, 10);

test("the graph has the page's shape and nothing else", () => {
  const notes = [
    note("a", { project: "orchard-1", text: "Short.", date: date(3, 1), tags: ["ci"], refs: [{ id: "b" }] }),
    note("b", { type: "decision", project: "unknown-9" }),
  ];
  assert.deepEqual(buildGraph({ notes, projects }), {
    projects: [...projects, { id: "unknown-9", name: "unknown-9" }],
    notes: [
      {
        id: "a", type: "lesson", project: "orchard-1", title: "Note a", source: "lessons/a.md",
        date: date(3, 1), tags: ["ci"], text: "Short.",
      },
      {
        id: "b", type: "decision", project: "unknown-9", title: "Note b", source: "lessons/b.md",
        date: null, tags: [], text: "",
      },
    ],
    links: [{ from: "a", to: "b", reason: "reference" }],
  });
  assert.deepEqual(buildGraph({ notes: [], projects: [] }), { projects: [], notes: [], links: [] });
});

test("long text is shortened without splitting a character; sessions send none", () => {
  const notes = [
    note("fits", { text: "x".repeat(4000) }),
    note("long", { text: "x".repeat(4001) }),
    note("pair", { text: "x".repeat(3999) + "😀" }),
    note("talk", { type: "session", text: "Said a lot." }),
    note("mute", { type: "session" }),
  ];
  const [fits, long, pair, talk, mute] = buildGraph({ notes, projects: [] }).notes;
  assert.equal(fits.text.length, 4000);
  assert.ok(!("truncated" in fits) && !("truncated" in mute));
  assert.deepEqual([long.text.length, long.truncated], [4000, true]);
  assert.deepEqual([pair.text, pair.truncated], ["x".repeat(3999), true]);
  assert.deepEqual([talk.text, talk.truncated], ["", true]);
});

test("references resolve by id, title and source, and only when exactly one note fits", () => {
  const guide = { sourceKey: "lessons/guide.md" };
  const notes = [
    note("a", {
      refs: [
        { id: "b" }, { title: "sifre sifirlama" }, { sourceKey: "lessons/guide.md", anchor: "bug-fix" },
        { sourceKey: "lessons/solo.md", anchor: null },
      ],
    }),
    note("b"),
    note("c", { title: "Şifre Sıfırlama" }),
    note("d", { ...guide, title: "Bug fix" }),
    note("e", { ...guide, title: "Release" }),
    note("f", { sourceKey: "lessons/solo.md" }),
  ];
  assert.deepEqual(pairs(findLinks(notes, [])), ["a>b reference", "a>c reference", "a>d reference", "a>f reference"]);
});

test("an anchor matches compound names as they are written", () => {
  const notes = [
    note("a", { refs: [{ sourceKey: "lessons/api.md", anchor: "plangate" }] }),
    note("b", { sourceKey: "lessons/api.md", title: "planGate" }),
    note("c", { sourceKey: "lessons/api.md", title: "plan" }),
  ];
  assert.deepEqual(pairs(findLinks(notes, [])), ["a>b reference"]);
});

test("unclear, missing and self references give no link", () => {
  const notes = [
    note("a", {
      refs: [
        { title: "twin" }, { title: "nothing" }, { id: "gone" }, { id: "a" }, { sourceKey: "lessons/two.md", anchor: null },
        { sourceKey: "lessons/two.md", anchor: "other" }, { sourceKey: "lessons/two.md", anchor: "---" },
      ],
    }),
    note("b", { sourceKey: "lessons/two.md", title: "Twin" }),
    note("c", { sourceKey: "lessons/two.md", title: "Twin" }),
  ];
  assert.deepEqual(findLinks(notes, []), []);
});

test("a project name points to its Purpose section, or else its first card", () => {
  const notes = [
    card("first", "orchard-1", "folders"),
    card("purpose", "orchard-1", "purpose"),
    card("harbor", "harbor-2", "stack"),
    card("later", "harbor-2", "folders"),
    note("a", { text: "Copied the idea from ORCHARD's build." }),
    note("b", { title: "Harbor-Map paging" }),
  ];
  assert.deepEqual(pairs(findLinks(notes, projects)).sort(), ["a>purpose mentions Orchard", "b>harbor mentions Harbor Map"]);
});

test("only whole words of another project count, within the first 4,000 characters", () => {
  const notes = [
    card("purpose", "orchard-1", "purpose", { text: "Orchard does things." }),
    note("own", { project: "orchard-1", text: "Orchard" }),
    note("part", { text: "Orchards, orchard_home, myOrchard and harbor or map." }),
    note("late", { text: "x ".repeat(2000) + "Orchard" }),
    note("cut", { text: " ".repeat(3993) + "orchardist" }),
    note("early", { text: " ".repeat(3993) + "orchard grows" }),
  ];
  assert.deepEqual(pairs(findLinks(notes, projects)), ["early>purpose mentions Orchard"]);
});

test("short and shared names are ignored", () => {
  const short = [{ id: "api-1", name: "api" }, { id: "x-2", name: "Ab-c" }];
  const twins = [{ id: "one", name: "Orchard" }, { id: "two", name: "orchard" }];
  const notes = [card("p", "api-1", "purpose"), card("q", "x-2", "purpose"), note("a", { text: "api and ab c" })];
  assert.deepEqual(findLinks(notes, short), []);
  assert.deepEqual(findLinks([card("p", "one", "purpose"), note("a", { text: "orchard" })], twins), []);
});

test("a name in over a fifth of the outside notes is an ordinary word", () => {
  const set = (mentions, outside) => [
    card("purpose", "orchard-1", "purpose"),
    ...many(outside, i => note("n" + i, { text: i < mentions ? "orchard" : "" })),
  ];
  const count = (mentions, outside) => findLinks(set(mentions, outside), projects).length;
  assert.equal(count(5, 20), 0, "five of twenty is a quarter");
  assert.equal(count(5, 25), 5, "exactly a fifth is kept");
  assert.equal(count(4, 4), 4, "under five mentions is too few to judge");
});

test("shared tags chain notes by date, with undated notes last", () => {
  const notes = [
    note("new", { date: date(5, 1), tags: ["Test"] }),
    note("none", { tags: ["test"] }),
    note("old", { date: date(1, 1), tags: ["test", "TEST"] }),
    note("lone", { tags: ["solo"] }),
  ];
  assert.deepEqual(pairs(findLinks(notes, [])), ["old>new tag: Test", "new>none tag: Test"]);
});

test("a tag on more than eight notes links nothing", () => {
  const tagged = count => many(count, i => note("n" + i, { date: date(1, i + 1), tags: ["ci"] }));
  assert.equal(findLinks(tagged(8), []).length, 7);
  assert.deepEqual(findLinks(tagged(9), []), []);
});

test("a pair keeps only its strongest reason", () => {
  const notes = [
    card("purpose", "orchard-1", "purpose", { tags: ["a", "b"] }),
    note("ref", { text: "orchard", tags: ["a"], refs: [{ id: "purpose" }, { id: "purpose" }] }),
    note("name", { text: "orchard", tags: ["b"] }),
    note("back", { refs: [{ id: "ref" }] }),
    note("forth", { refs: [{ id: "back" }] }),
  ];
  notes[1].refs.push({ id: "back" });
  assert.deepEqual(pairs(findLinks(notes, projects)),
    ["ref>purpose reference", "ref>back reference", "forth>back reference", "name>purpose mentions Orchard"]);
});

test("a note takes six links besides references, newest mentions first", () => {
  const notes = [
    card("purpose", "orchard-1", "purpose"),
    ...many(8, i => note("m" + i, { date: date(1, i + 1), text: "orchard" })),
    ...many(30, i => note("quiet" + i)),
    ...many(3, i => note("r" + i, { refs: [{ id: "purpose" }] })),
  ];
  const links = findLinks(notes, projects);
  assert.deepEqual(links.filter(link => link.reason !== "reference").map(link => link.from),
    ["m7", "m6", "m5", "m4", "m3", "m2"]);
  assert.equal(links.filter(link => link.to === "purpose").length, 9);
});

test("the cap counts mentions and tags together", () => {
  const notes = [
    note("hub", { date: date(1, 1), tags: many(8, i => "t" + i) }),
    ...many(8, i => note("n" + i, { date: date(1, i + 2), tags: ["t" + i] })),
  ];
  assert.equal(findLinks(notes, []).length, 6);
});

test("the same notes in another order give the same links", () => {
  const notes = [
    card("purpose", "orchard-1", "purpose"),
    ...many(20, i => note("n" + i, { text: i % 2 ? "orchard" : "", tags: ["t" + (i % 4)], date: date(1, 1 + (i % 3)) })),
  ];
  const sorted = list => pairs(findLinks(list, projects)).sort();
  assert.deepEqual(sorted([...notes].reverse()), sorted(notes));
});

test("many links into one file with many headings finish", () => {
  // Quadratic work would take minutes here.
  const count = 30_000;
  const notes = many(count, i => note("n" + i, {
    sourceKey: "lessons/big.md", title: "Part " + i, key: "part " + i, refs: [{ sourceKey: "lessons/big.md", anchor: "part-" + (i + 1) }],
  }));
  assert.equal(findLinks(notes, []).length, count - 1);
});

test("5,000 notes", () => {
  const names = many(40, i => ({ id: "p" + i, name: "Project" + i }));
  const filler = "Some ordinary words about a şifre and planGate. ".repeat(100);
  const notes = [
    ...names.map(({ id }) => card("c" + id, id, "purpose")),
    ...many(5000, i => note("n" + i, {
      project: "p" + (i % 40), text: filler + (i % 100 ? "" : "Project7"), tags: ["tag" + (i % 900), "all"],
      refs: [{ id: "n" + (i + 1) }, { title: "note n0" }],
    })),
  ];
  const graph = buildGraph({ notes, projects: names });
  assert.equal(graph.notes.length, 5040);
  assert.equal(graph.links.filter(link => link.reason === "reference").length, 4999 + 4998);
  assert.ok(graph.links.every(link => link.reason !== "tag: all"));
});
