// Word search over the brain's notes. It only reads the store; keeping the index fresh is the caller's job.
import { words } from "./text.mjs";

const DEFAULT_LIMIT = 10;
const MAX_QUERY_CHARS = 500;
const MAX_QUERY_WORDS = 32;
const EXCERPT_CHARS = 240;
const EXCERPT_LEAD = 40;
const WEIGHTS = { title: 3, tags: 2, project: 1.5, source: 1.5, text: 1 };
const PREFIX = 0.8;
const STEM = 0.4;
const K1 = 1.2;
const B = 0.75;

/** Groups the overlapping entries of a compound name, so it counts as one word with several forms. */
function units(text) {
  const found = [];
  for (const { word, start, end } of words(text)) {
    const last = found.at(-1);
    if (last && start < last.end) last.forms.push(word);
    else found.push({ start, end, forms: [word] });
  }
  return found;
}

function commonStart(a, b) {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length++;
  return length;
}

function quality(wanted, word) {
  if (word === wanted) return 1;
  if (word.startsWith(wanted)) return PREFIX;
  const common = commonStart(wanted, word);
  // A shorter word that is wholly inside the query, as kart in kartlar, only has to cover half of it.
  const share = common === word.length ? 0.5 : 0.6;
  return common >= 4 && common >= share * wanted.length ? STEM : 0;
}

const best = (wanted, forms) => Math.max(...forms.map(form => quality(wanted, form)));

/** One term per distinct query word: the whole word, and its parts if it is a compound name. */
function queryTerms(query) {
  const terms = new Map();
  for (const { forms: [whole, ...parts] } of units(String(query ?? "").slice(0, MAX_QUERY_CHARS))) {
    terms.set(whole, { whole, parts });
  }
  return [...terms.values()].slice(0, MAX_QUERY_WORDS);
}

const forms = terms => [...new Set(terms.flatMap(({ whole, parts }) => [whole, ...parts]))];

// A compound's whole gets no stem match, or one of its parts alone would pass for all of it.
function formMatch(form, unit, compounds) {
  const match = best(form, unit);
  return match === STEM && compounds.has(form) ? 0 : match;
}

/** Weighted frequency of every query form in a note, and the note's length in words. */
function measure(note, wanted, compounds) {
  const frequency = new Map(wanted.map(form => [form, 0]));
  let length = 0;
  const fields = { ...note, tags: note.tags.join(" "), project: note.project ?? "" };
  for (const [field, weight] of Object.entries(WEIGHTS)) {
    for (const unit of units(fields[field])) {
      length++;
      for (const form of wanted) {
        const match = formMatch(form, unit.forms, compounds);
        if (match) frequency.set(form, frequency.get(form) + weight * match);
      }
    }
  }
  return { frequency, length };
}

// A compound such as plan_gate is complete as a whole or with all its parts; one part is only a partial match.
function termFrequency({ whole, parts }, frequency) {
  const own = frequency.get(whole);
  const each = parts.map(part => frequency.get(part));
  const complete = own > 0 || (each.length > 0 && each.every(value => value > 0));
  const value = complete ? Math.max(own, each.length ? Math.min(...each) : 0) : Math.max(0, ...each);
  return { value, complete };
}

function scoreNotes(docs, terms) {
  const average = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const rarity = terms.map((_, i) => {
    const count = docs.filter(doc => doc.matches[i].value > 0).length;
    return Math.log(1 + (docs.length - count + 0.5) / (count + 0.5));
  });
  return docs.map(({ note, matches, length }) => {
    const norm = K1 * (1 - B + B * length / average);
    const score = matches.reduce((sum, { value }, i) => sum + rarity[i] * value * (K1 + 1) / (value + norm), 0);
    // Rounded, so that tiny float differences don't override the date order.
    // A very common word can round to a score of zero, so matching is tracked apart from the score.
    return { note, score: Math.round(score * 1e4) / 1e4,
      matched: matches.some(match => match.value > 0), complete: matches.every(match => match.complete) };
  });
}

function order(a, b) {
  const [first, second] = [a.note.date ?? "", b.note.date ?? ""];
  if (a.score !== b.score) return b.score - a.score;
  if (first !== second) return first < second ? 1 : -1;
  return a.note.id < b.note.id ? -1 : Number(a.note.id > b.note.id);
}

export const wordRanker = {
  name: "words",
  async rank(query, { store, filter = {}, limit = Infinity }) {
    const terms = queryTerms(query);
    if (!terms.length) return [];
    const wanted = forms(terms);
    const compounds = new Set(terms.filter(term => term.parts.length).map(term => term.whole));
    const docs = [];
    // Word rarity comes from all notes, so a filter doesn't change a note's score.
    for await (const note of store.notes()) {
      const { frequency, length } = measure(note, wanted, compounds);
      const matches = terms.map(term => termFrequency(term, frequency));
      docs.push({ note: { id: note.id, date: note.date, type: note.type, project: note.project }, matches, length });
    }
    const hits = scoreNotes(docs, terms).filter(({ note, matched }) => matched &&
      (!filter.project || note.project === filter.project) && (!filter.type || note.type === filter.type));
    const complete = hits.filter(hit => hit.complete);
    return (complete.length ? complete : hits).sort(order).slice(0, limit)
      .map(({ note, score }) => ({ id: note.id, score }));
  },
};

/** Markdown to one line of plain text. */
function plain(text) {
  return text
    .replace(/^[ \t]*(?:`{3}|~{3}).*$/gm, "")
    .replace(/^[ \t]*(?:(?:#{1,6}[ \t]|>|[-*+][ \t])[ \t]*)+/gm, "")
    .replace(/!?\[([^\]\n]{0,300})\]\([^)\n]{0,500}\)/g, "$1")
    .replace(/\[\[([^\]\n]{1,300})\]\]/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
}

/** The query forms each matching word of the text satisfies, with the word's position. */
function findMatches(text, wanted) {
  return units(text).flatMap(({ start, end, forms: own }) => {
    const found = wanted.filter(form => best(form, own));
    return found.length ? [{ start, end, found }] : [];
  });
}

/** The first match of the window that holds the most different query words. */
function bestMatch(matches) {
  const inside = new Map();
  const count = (form, step) => {
    const total = (inside.get(form) ?? 0) + step;
    if (total) inside.set(form, total);
    else inside.delete(form);
  };
  let choice;
  let most = 0;
  let next = 0;
  for (const [i, match] of matches.entries()) {
    const edge = match.start + EXCERPT_CHARS - EXCERPT_LEAD;
    // The match itself is always counted, however long its word is.
    while (next < matches.length && (next <= i || matches[next].end <= edge)) {
      for (const form of matches[next++].found) count(form, 1);
    }
    if (inside.size > most) [choice, most] = [match, inside.size];
    for (const form of match.found) count(form, -1);
  }
  return choice;
}

function cut(text, hit) {
  if (text.length <= EXCERPT_CHARS) return text;
  // Two characters are kept for the ellipses.
  const room = EXCERPT_CHARS - 2;
  let from = Math.max(0, Math.min((hit?.start ?? 0) - EXCERPT_LEAD, text.length - room));
  const space = from ? text.indexOf(" ", from - 1) : -1;
  if (space >= 0 && space < (hit?.start ?? text.length)) from = space + 1;
  let to = Math.min(text.length, from + room);
  if (to < text.length) {
    const last = text.lastIndexOf(" ", to);
    if (last > Math.max(from, hit?.end ?? 0)) to = last;
  }
  // A cut through an emoji leaves half of it. With the u flag, \p{Cs} matches only such halves.
  const part = text.slice(from, to).replace(/\p{Cs}/gu, "");
  return (from ? "…" : "") + part + (to < text.length ? "…" : "");
}

// Highlights are found again in the finished excerpt, so their offsets can't drift.
function excerptOf(text, wanted) {
  const clean = plain(text);
  const excerpt = cut(clean, bestMatch(findMatches(clean, wanted)));
  const highlights = words(excerpt)
    .filter(({ word }) => wanted.some(form => quality(form, word)))
    .sort((a, b) => a.start - b.start || b.end - a.end)
    .reduce((ranges, { start, end }) => {
      const last = ranges.at(-1);
      if (last && start < last[1]) last[1] = Math.max(last[1], end);
      else ranges.push([start, end]);
      return ranges;
    }, []);
  return { excerpt, highlights };
}

/** Searches the store and describes the best notes. The excerpt is plain text and highlights are offsets into it. */
export async function search(store, query, { project, type, limit = DEFAULT_LIMIT } = {}, rankers = [wordRanker]) {
  // Merging by rank position comes with the second ranker.
  if (rankers.length !== 1) throw new Error("search takes exactly one ranker");
  const ranked = await rankers[0].rank(query, { store, filter: { project, type }, limit: Infinity });
  const wanted = forms(queryTerms(query));
  const count = limit > 0 ? limit : DEFAULT_LIMIT;
  const results = [];
  for (const { id, score } of ranked.slice(0, count)) {
    const note = await store.note(id);
    // The source can vanish between ranking and reading.
    if (!note) continue;
    const { title, source, date, tags } = note;
    results.push({ id, type: note.type, project: note.project, title, source, date, tags: [...tags], score,
      ...excerptOf(note.text, wanted) });
  }
  return { query, total: ranked.length, warnings: [...store.warnings], results };
}
