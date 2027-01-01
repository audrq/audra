// The notes as the page uses them, and the search that works without the server. No drawing here.
(Brain => {
  "use strict";

  const TYPES = ["card", "decision", "lesson", "session", "memory", "document"];
  const PALETTE = [
    [255, 190, 112], [122, 190, 255], [120, 226, 190], [255, 142, 122], [214, 222, 128], [240, 158, 200],
    [110, 214, 232], [226, 178, 146],
  ];
  const LOOSE_COLOR = [255, 226, 178];
  const WEIGHT = { title: 8, tags: 5, project: 4, type: 3, text: 1 };
  const WORD = /[\p{L}\p{N}\p{M}]+/gu;
  const EXCERPT = 96;

  const listOf = value => (Array.isArray(value) ? value : []);
  const textOf = value => (typeof value === "string" ? value : "");

  function hueColor(i) {
    const hue = (i * 137.5 + 20) % 360;
    const part = n => {
      const k = (n + hue / 30) % 12;
      return 255 * (0.72 - 0.24 * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return [part(0), part(8), part(4)];
  }

  // Notes without a date come last.
  const newerFirst = (a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1);

  const colorAt = i => PALETTE[i] || hueColor(i);

  // `lit` and `glow` move towards their goals while drawing.
  const createCluster = (id, name, color) => ({ id, name, color, notes: [], lit: 1, goal: 1, glow: 0, glowGoal: 0, move: null, x: 0, y: 0, z: 0 });

  function contentOf(raw, cluster, t) {
    return {
      id: raw.id, cluster, type: TYPES.includes(raw.type) ? raw.type : "session",
      title: textOf(raw.title).trim() || t.untitled, text: textOf(raw.text), truncated: raw.truncated === true,
      source: textOf(raw.source), date: textOf(raw.date), tags: listOf(raw.tags).map(String),
      links: [], fields: undefined,
    };
  }
  // `here` is how far a new note has appeared and `linked` how far its lines have; `flare` is the light of a live event,
  // and `shine` what it falls back to. `move` belongs to growth.js.
  const createNote = () => ({
    hit: true, lit: 1, goal: 1, here: 1, linked: 1, move: null, flare: 0, flareSize: 0, shine: 0, x: 0, y: 0, z: 0, sx: 0, sy: 0, depth: 0,
  });

  // Takes the graph of the server or the sample data. Missing and unknown values must never break the page.
  // `before` is the model on show: what is still there stays the same object with the same colour, so it can move on.
  function build(data, t, before = null) {
    const clusters = new Map();
    const old = new Map(before?.clusters.map(cluster => [cluster.id, cluster]));
    const colors = new Set([...old.values()].map(cluster => String(cluster.color)));
    function newColor() {
      let i = clusters.size;
      if (before) for (i = 0; colors.has(String(colorAt(i))); i += 1);
      colors.add(String(colorAt(i)));
      return colorAt(i);
    }
    const reuse = (cluster, name) => Object.assign(cluster, { name, notes: [], arm: null });
    const clusterFor = (id, name) => {
      if (!clusters.has(id)) {
        const label = textOf(name) || String(id);
        clusters.set(id, old.has(id) ? reuse(old.get(id), label) : createCluster(id, label, newColor()));
      }
      return clusters.get(id);
    };
    for (const project of listOf(data?.projects)) if (project?.id) clusterFor(project.id, project.name);
    const loose = old.has(null) ? reuse(old.get(null), t.loose) : createCluster(null, t.loose, LOOSE_COLOR);
    const byId = new Map();
    const notes = listOf(data?.notes).filter(Boolean).map(raw => {
      const cluster = raw.project ? clusterFor(raw.project) : loose;
      const known = byId.has(raw.id) ? null : before?.byId.get(raw.id);
      const note = Object.assign(known || createNote(), contentOf(raw, cluster, t));
      cluster.notes.push(note);
      byId.set(note.id, note);
      return note;
    });
    const links = [];
    for (const raw of listOf(data?.links)) {
      const from = byId.get(raw?.from);
      const to = byId.get(raw?.to);
      if (!from || !to || from === to) continue;
      const reason = Brain.strings.reasonText(raw.reason, t);
      links.push({ from, to });
      from.links.push({ note: to, reason });
      to.links.push({ note: from, reason });
    }
    const used = [loose, ...clusters.values()].filter(cluster => cluster.notes.length);
    // Oldest first: later notes land further out.
    for (const cluster of used) cluster.notes.sort((a, b) => newerFirst(b, a));
    return { clusters: used, notes, links, byId, arms: Brain.layout.place(used) };
  }

  // The same folding as the server's: all four Turkish i letters become one, and accents are dropped.
  const fold = text => text.replace(/ı/g, "i").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const wordsOf = text => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const indexed = text => " " + wordsOf(text).join(" ") + " ";

  // Built on the first local search, because a page with a server rarely needs it.
  const fieldsOf = (note, t) => (note.fields ??= {
    title: indexed(note.title), tags: indexed(note.tags.join(" ")), project: indexed(note.cluster.name),
    type: indexed(t.types[note.type]), text: indexed(note.text),
  });

  function scoreOf(fields, term) {
    let best = 0;
    for (const field in WEIGHT) {
      if (!fields[field].includes(" " + term)) continue;
      best = Math.max(best, WEIGHT[field] * (fields[field].includes(" " + term + " ") ? 1.5 : 1));
    }
    return best;
  }

  // Notes in which every term starts some word, best first.
  function find(notes, terms, t) {
    const hits = [];
    for (const note of notes) {
      const scores = terms.map(term => scoreOf(fieldsOf(note, t), term));
      if (scores.every(Boolean)) hits.push({ note, score: scores.reduce((sum, score) => sum + score, 0) });
    }
    return hits.sort((a, b) => b.score - a.score || newerFirst(a.note, b.note)).map(hit => hit.note);
  }

  // How much of the start of a word was searched for, as a length in the original text; 0 when it does not match.
  function matchLength(word, terms) {
    const folded = fold(word);
    const term = terms.filter(wanted => folded.startsWith(wanted)).sort((a, b) => b.length - a.length)[0];
    if (!term) return 0;
    let length = 1;
    while (length < word.length && fold(word.slice(0, length)).length < term.length) length += 1;
    return length;
  }

  // The matching parts of a text as [start, end] pairs, the shape the server uses for its excerpts.
  function highlightsIn(text, terms) {
    if (!terms.length) return [];
    return [...text.matchAll(WORD)]
      .map(({ 0: word, index }) => [index, index + matchLength(word, terms)])
      .filter(([start, end]) => end > start);
  }

  function excerptOf(note, terms) {
    const text = note.text.replace(/\s+/g, " ");
    const hit = highlightsIn(text, terms)[0];
    if (!hit) return "";
    const from = hit[0] < 40 ? 0 : text.indexOf(" ", hit[0] - 34) + 1;
    return (from ? "… " : "") + text.slice(from, from + EXCERPT).trim() + (from + EXCERPT < text.length ? " …" : "");
  }

  Brain.model = { TYPES, LOOSE_COLOR, build, find, wordsOf, highlightsIn, excerptOf };
})(globalThis.Brain ??= {});
