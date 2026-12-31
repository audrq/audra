import assert from "node:assert/strict";
import test from "node:test";
import { search, wordRanker } from "../scripts/brain/search.mjs";

// A made-up store with the shape of section 11. Each note gets every field.
function fakeStore(notes, { warnings = [], lost = [] } = {}) {
  const full = notes.map((note, i) => ({
    id: "lesson_" + String(i).padStart(12, "0"), sourceKey: "lessons/a.md", type: "lesson", key: "k" + i,
    project: null, title: "Note " + i, text: "", source: "lessons/a.md", date: null, tags: [], refs: [], ...note,
  }));
  return {
    warnings,
    async *notes() { yield* full; },
    async note(id) { return lost.includes(id) ? null : full.find(note => note.id === id) ?? null; },
  };
}

const find = (notes, query, options) => search(fakeStore(notes), query, options);
const titles = async (notes, query, options) => (await find(notes, query, options)).results.map(({ title }) => title);
const marked = ({ excerpt, highlights }) => highlights.map(([start, end]) => excerpt.slice(start, end));

test("the four Turkish i forms and decomposed letters find each other", async () => {
  const notes = [{ text: "ŞİFRE" }, { text: "şifre".normalize("NFD") }, { text: "sıfre" }];
  for (const query of ["sifre", "SIFRE", "şifre", "ŞİFRE".normalize("NFD")]) {
    assert.equal((await find(notes, query)).total, 3, query);
  }
});

test("suffixes match in both directions, and exact beats prefix beats stem", async () => {
  const notes = [{ title: "stem", text: "kart" }, { title: "exact", text: "kartlar" }, { title: "prefix", text: "kartlarda" }];
  assert.deepEqual(await titles(notes, "kartlar"), ["exact", "prefix", "stem"]);
  assert.equal((await find(notes, "kart")).total, 3);
  assert.deepEqual(await titles([{ title: "softened", text: "kitabı" }], "kitap"), ["softened"]);
});

test("a shared stem needs four letters and enough of the query word", async () => {
  assert.deepEqual(await titles([{ text: "car" }], "cards"), []);
  assert.deepEqual(await titles([{ text: "contact" }], "container"), []);
  assert.deepEqual(await titles([{ text: "info" }], "information"), []);
});

test("parts of names are found, and a name finds its parts", async () => {
  const notes = [{ title: "camel", text: "planGate" }, { title: "snake", text: "plan_gate" }, { title: "apart", text: "plan the gate" }];
  for (const query of ["gate", "planGate", "plan_gate"]) assert.equal((await find(notes, query)).total, 3, query);
  const half = { title: "half", text: "a plan" };
  assert.deepEqual(await titles([half], "planGate"), ["half"]);
  assert.ok(!(await titles([...notes, half], "planGate")).includes("half"));
});

test("notes with every word come first, and partial matches only replace them", async () => {
  const notes = [{ title: "both", text: "git merge" }, { title: "one", text: "git git git" }];
  assert.deepEqual(await titles(notes, "git merge"), ["both"]);
  assert.deepEqual((await titles(notes, "git rebase")).sort(), ["both", "one"]);
});

test("title, tags, project and source weigh more than the body", async () => {
  const text = "other words here";
  // Every note has the same number of words, so only the fields' weights differ.
  const tags = ["x"];
  const notes = [
    { title: "body", tags, text: "deploy " + text },
    { title: "source", tags, source: "deploy/a.md", text: "more " + text },
    { title: "tagged", tags: ["deploy"], text: "more " + text },
    { title: "deploy", tags, text: "more " + text },
  ];
  assert.deepEqual(await titles(notes, "deploy"), ["deploy", "tagged", "source", "body"]);
  assert.deepEqual(await titles([{ title: "owned", project: "deploy" }], "deploy"), ["owned"]);
});

test("a long note doesn't win by length", async () => {
  const notes = [{ title: "long", text: "cache " + "noise ".repeat(500) }, { title: "short", text: "cache noise" }];
  assert.deepEqual(await titles(notes, "cache"), ["short", "long"]);
});

test("equal scores go by newer date, then no date, then ID", async () => {
  const [older, newer] = [2025, 2026].map(year => year + "-05-05");
  const notes = [["d", null], ["b", newer], ["c", null], ["a", older], ["e", newer]]
    .map(([id, date]) => ({ id, date, title: "same", text: "word" }));
  for (const list of [notes, [...notes].reverse()]) {
    assert.deepEqual((await find(list, "word")).results.map(({ id }) => id), ["b", "e", "a", "c", "d"]);
  }
});

test("filters and the limit narrow the results, and total counts every match", async () => {
  const notes = [
    { title: "a", text: "word", project: "one" }, { title: "b", text: "word", project: "two", type: "card" },
    { title: "c", text: "word", project: "two" },
  ];
  assert.deepEqual(await titles(notes, "word", { project: "two", type: "card" }), ["b"]);
  assert.deepEqual(await titles(notes, "word", { project: "missing" }), []);
  const limited = await find(notes, "word", { project: undefined, type: undefined, limit: 2 });
  assert.equal(limited.results.length, 2);
  assert.equal(limited.total, 3);
  assert.equal((await find(Array.from({ length: 12 }, () => ({ text: "word" })), "word")).results.length, 10);
  const all = (await find(notes, "word")).results.find(({ title }) => title === "b");
  assert.equal((await find(notes, "word", { type: "card" })).results[0].score, all.score);
});

test("a word found in every note of a large set still matches", async () => {
  const notes = Array.from({ length: 20_000 }, () => ({ title: "t", text: "word" }));
  assert.equal((await find(notes, "word", { limit: 1 })).total, 20_000);
});

test("the result has the shape of section 6", async () => {
  const date = new Date(0).toISOString().slice(0, 10);
  const note = { title: "Title", text: "body word", tags: ["x"], date, project: "p" };
  const result = await search(fakeStore([note], { warnings: ["damaged file"] }), "word");
  assert.deepEqual(Object.keys(result), ["query", "total", "warnings", "results"]);
  assert.deepEqual(result.warnings, ["damaged file"]);
  const [{ score, ...found }] = result.results;
  assert.ok(score > 0);
  assert.deepEqual(found, {
    id: "lesson_000000000000", type: "lesson", project: "p", title: "Title", source: "lessons/a.md",
    date, tags: ["x"], excerpt: "body word", highlights: [[5, 9]],
  });
});

test("no results, empty queries and an empty store", async () => {
  for (const query of ["", "  ", "?!", undefined, "absent"]) {
    const result = await find([{ text: "word" }], query);
    assert.equal(result.total, 0);
    assert.deepEqual(result.results, []);
  }
  assert.equal((await find([], "word")).total, 0);
});

test("a note that vanishes before it is read is left out", async () => {
  const store = fakeStore([{ text: "word" }], { lost: ["lesson_000000000000"] });
  assert.deepEqual((await search(store, "word")).results, []);
});

test("the excerpt is plain text with offsets into it", async () => {
  const text = "# Head\n\n- **Şifre** in `planGate`, see [the page](other.md) and [[Other note]] İİ\n\u001b\n```js\ncode\n```";
  const [result] = (await find([{ text }], "sifre gate page")).results;
  assert.equal(result.excerpt, "Head Şifre in planGate, see the page and Other note İİ code");
  assert.deepEqual(marked(result), ["Şifre", "Gate", "page"]);
});

test("a long text is cut around the most query words", async () => {
  const text = "alpha " + "filler ".repeat(100) + "alpha beta " + "filler ".repeat(100);
  const [result] = (await find([{ text }], "alpha beta")).results;
  assert.ok(result.excerpt.length <= 240);
  assert.ok(result.excerpt.startsWith("…") && result.excerpt.endsWith("…"));
  assert.deepEqual(marked(result), ["alpha", "beta"]);
});

test("cuts never exceed the limit or split an emoji", async () => {
  for (const text of ["😀".repeat(400), "a" + "😀".repeat(400), "x".repeat(1000) + " word", "word" + "y".repeat(1000)]) {
    const [result] = (await find([{ title: "word", text }], "word")).results;
    assert.ok(result.excerpt.length <= 240);
    assert.ok(!/\p{Cs}/u.test(result.excerpt));
    for (const [start, end] of result.highlights) assert.ok(start >= 0 && end > start && end <= result.excerpt.length);
  }
});

test("a match only in the title shows the start of the text", async () => {
  const [result] = (await find([{ title: "word", text: "first " + "more ".repeat(100) }], "word")).results;
  assert.ok(result.excerpt.startsWith("first more"));
  assert.deepEqual(result.highlights, []);
});

test("hostile input finishes", async () => {
  const text = "[".repeat(100_000) + " " + "> ".repeat(100_000) + "word ".repeat(50_000);
  assert.equal((await find([{ text }], "word " + "x ".repeat(100_000))).results.length, 1);
});

test("the word ranker returns only IDs and scores, and search takes one ranker", async () => {
  const store = fakeStore([{ text: "word" }]);
  const ranked = await wordRanker.rank("word", { store, filter: {}, limit: 5 });
  assert.deepEqual(ranked.map(Object.keys), [["id", "score"]]);
  const other = { name: "other", rank: async () => ranked };
  assert.equal((await search(store, "anything", {}, [other])).total, 1);
  await assert.rejects(search(store, "word", {}, [wordRanker, other]));
});
