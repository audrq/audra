// Turns stored notes into the shape the page draws. Links are computed here and never stored.
import { fold } from "./text.mjs";

const MAX_TEXT = 4_000;
const MENTION_CHARS = 4_000;
const MIN_NAME_CHARS = 4;
const COMMON_SHARE = 0.2;
const COMMON_HITS = 5;
const MAX_TAGGED = 8;
const MAX_LINKS = 6;

// Whole words only: the parts of a name such as planGate would match things nobody wrote.
const WORD = /[\p{L}\p{N}]+(?:_+[\p{L}\p{N}]+)*/gu;
const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u;
const plain = text => fold(text).match(WORD)?.join(" ") ?? "";

// Ties go to the ID, so the same notes always give the same links. Undated notes come last either way.
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byDate = direction => (a, b) => {
  if (a.date === b.date) return byId(a, b);
  if (!a.date || !b.date) return a.date ? -1 : 1;
  return a.date < b.date ? -direction : direction;
};
const olderFirst = byDate(1);
const newerFirst = byDate(-1);

function grouped(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

/** One link per pair, so whoever adds first wins. Only references are free of the cap. */
function linkSet() {
  const links = [];
  const pairs = new Set();
  const counts = new Map();
  const count = note => counts.get(note.id) ?? 0;
  return {
    links,
    add(from, to, reason, capped = true) {
      if (from.id === to.id) return;
      const pair = JSON.stringify(from.id < to.id ? [from.id, to.id] : [to.id, from.id]);
      if (pairs.has(pair) || (capped && (count(from) >= MAX_LINKS || count(to) >= MAX_LINKS))) return;
      pairs.add(pair);
      links.push({ from: from.id, to: to.id, reason });
      if (!capped) return;
      for (const note of [from, to]) counts.set(note.id, count(note) + 1);
    },
  };
}

function addReferences(notes, set) {
  const ids = new Map(notes.map(note => [note.id, note]));
  const sources = grouped(notes, note => note.sourceKey);
  const titles = grouped(notes, note => fold(note.title));
  // Built once per file: comparing every link with every heading would freeze the server on a large file.
  const headings = new Map();
  const headingsOf = sourceKey => {
    if (!headings.has(sourceKey)) {
      const named = (sources.get(sourceKey) ?? [])
        .flatMap(note => [...new Set([plain(note.title), plain(note.key)])].map(name => ({ name, note })));
      headings.set(sourceKey, grouped(named, ({ name }) => name));
    }
    return headings.get(sourceKey);
  };
  const targets = ({ id, title, sourceKey, anchor }) => {
    if (id !== undefined) return ids.has(id) ? [ids.get(id)] : [];
    if (title !== undefined) return titles.get(title) ?? [];
    if (anchor === null) return sources.get(sourceKey) ?? [];
    const wanted = plain(anchor);
    return wanted ? (headingsOf(sourceKey).get(wanted) ?? []).map(({ note }) => note) : [];
  };
  for (const note of notes) {
    for (const ref of note.refs) {
      const found = targets(ref);
      if (found.length === 1) set.add(note, found[0], "reference", false);
    }
  }
}

// A word cut in half at the limit could look like a project name.
function head(text) {
  let end = Math.min(text.length, MENTION_CHARS);
  if (end < text.length && WORD_CHAR.test(text[end])) {
    while (end > 0 && WORD_CHAR.test(text[end - 1])) end--;
  }
  return text.slice(0, end);
}

/** Projects that can be recognised by name, each with the note a mention points to. */
function mentionTargets(notes, projects) {
  const cards = grouped(notes.filter(note => note.type === "card"), note => note.project);
  const targets = [];
  for (const [words, same] of grouped(projects, project => plain(project.name))) {
    // A shared name doesn't say which project is meant.
    if (same.length > 1 || words.replaceAll(" ", "").length < MIN_NAME_CHARS) continue;
    const [{ id, name }] = same;
    const own = cards.get(id);
    if (own) targets.push({ id, name, needle: ` ${words} `, note: own.find(note => note.key === "purpose") ?? own[0] });
  }
  return targets;
}

function addMentions(notes, projects, set) {
  const targets = mentionTargets(notes, projects);
  if (!targets.length) return;
  const hits = new Map(targets.map(target => [target, []]));
  // Newest first, so the latest notes get the places under the cap.
  for (const note of [...notes].sort(newerFirst)) {
    const title = ` ${plain(note.title)} `;
    const text = ` ${plain(head(note.text))} `;
    for (const target of targets) {
      if (note.project === target.id) continue;
      if (title.includes(target.needle) || text.includes(target.needle)) hits.get(target).push(note);
    }
  }
  const sizes = grouped(notes, note => note.project);
  for (const [{ id, name, note: to }, found] of hits) {
    const outside = notes.length - (sizes.get(id)?.length ?? 0);
    // A name this widespread is an ordinary word.
    if (found.length >= COMMON_HITS && found.length > outside * COMMON_SHARE) continue;
    for (const from of found) set.add(from, to, "mentions " + name);
  }
}

function addTags(notes, set) {
  const tags = new Map();
  for (const note of notes) {
    for (const tag of note.tags) {
      const key = fold(tag);
      if (!tags.has(key)) tags.set(key, { tag, tagged: new Set() });
      tags.get(key).tagged.add(note);
    }
  }
  for (const { tag, tagged } of tags.values()) {
    if (tagged.size > MAX_TAGGED) continue;
    // A chain by date keeps a tag readable; linking every pair would draw a knot.
    const chain = [...tagged].sort(olderFirst);
    for (let i = 1; i < chain.length; i++) set.add(chain[i - 1], chain[i], "tag: " + tag);
  }
}

/** Notes are the store's, with id and sourceKey. Returns [{ from, to, reason }], strongest kind first. */
export function findLinks(notes, projects) {
  const set = linkSet();
  addReferences(notes, set);
  addMentions(notes, projects, set);
  addTags(notes, set);
  return set.links;
}

function graphText({ type, text }) {
  // Sessions are too many and too long to send with the graph.
  let end = type === "session" ? 0 : MAX_TEXT;
  if (text.length <= end) return { text };
  // Don't cut a surrogate pair in half.
  if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
  return { text: text.slice(0, end), truncated: true };
}

const graphNote = note => {
  const { id, type, project, title, source, date, tags } = note;
  return { id, type, project, title, source, date, tags, ...graphText(note) };
};

// The page needs a cluster for every project a note names.
function allProjects(notes, projects) {
  const names = new Map(projects.map(({ id, name }) => [id, name]));
  for (const { project } of notes) {
    if (project !== null && !names.has(project)) names.set(project, project);
  }
  return [...names].map(([id, name]) => ({ id, name }));
}

/** The page shape. The text of a long note is cut, and the page loads the rest by ID. */
export function buildGraph({ notes, projects }) {
  return {
    projects: allProjects(notes, projects),
    notes: notes.map(graphNote),
    links: findLinks(notes, projects),
  };
}
