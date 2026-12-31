// Finds the Markdown files the brain reads and turns them into notes. Never writes anything.
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { HOW_HEADINGS, NOTES_HEADING, findProject, inside, parseCard } from "../project-card.mjs";
import { REDACTED, redact } from "../secrets.mjs";
import { MAX_DOCUMENTS, NETWORK, findDocuments, namedDocuments, pathCase } from "./documents.mjs";
import { fold } from "./text.mjs";

// Raise a number when the notes made from that kind of file change.
const PARSERS = { card: 2, lesson: 3, folder: 3, memory: 1, document: 1 };
const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 20_000;
const MAX_NOTES = 5_000;
// With 30 documents, a project's documents stay below the limit of a single file.
const MAX_DOCUMENT_NOTES = 100;
const MAX_TITLE = 80;

const MARKDOWN = /\.md$/i;
// Only a table of contents for the other memory files.
const MEMORY_INDEX = /^memory\.md$/i;
const DECISIONS = fold(NOTES_HEADING.slice(3));
const HOW = HOW_HEADINGS.map(fold);
const DATE = String.raw`(\d{4}-\d{2}-\d{2})`;
const LEADING_DATE = new RegExp(String.raw`^([*_]{0,2})${DATE}(?![\da-z]):?\1?[ \t]*[:–—-]?[ \t]*`, "i");
const LABELLED_DATE = new RegExp(
  String.raw`^[\s>]*(?:[-*+][ \t]+)?[*_]{0,2}[^\s:*_\d][^:*_\d]{0,40}[*_]{0,2}:[*_]{0,2}[ \t]*${DATE}$`);
const BULLET = /^( {0,3})[-*+][ \t]+(\S.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const TAGS_LINE = /^[\s>]*(?:[-*+][ \t]+)?[*_]{2}tags(?::[*_]{2}|[*_]{2}:)(.*)$/i;
const INLINE_TAG = /(?<!\S)#(\p{L}[\p{L}\p{N}\p{M}]*(?:[_/-]+[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*)/gu;
const HEX_COLOUR = /^(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const NOTE_ID = /\b(?:card|lesson|decision|session|memory|document)_[\da-f]{12}(?:-\d+)?(?!\w)/g;
const WIKI_LINK = /\[\[([^[\]|]+)(?:\|[^[\]]*)?\]\]/g;
const LINK_TARGET = /\]\([ \t]*(?:<([^<>]*)>|([^\s()<>]*(?:\([^\s()<>]*\)[^\s()<>]*)*))/g;

const slashes = path => path.split(sep).join("/");

/** The source key of a file outside the data directory. */
const pathKey = path => pathCase(slashes(resolve(path)).replace(/\/$/, ""));

// Reading

// Messages can reach a model, and Node's own would show the absolute path.
const readError = (label, code) =>
  Object.assign(new Error(`${label}: couldn't be read (${code ?? "unknown error"})`), { code });

async function readText({ path, label, document }) {
  try {
    // The path of a document is its real path. A folder on the way may have become a link since it was checked.
    if (document && await realpath(path) !== path) throw readError(label, "NOT_A_FILE");
    // The file may have changed since it was listed.
    const info = await lstat(path);
    if (!info.isFile() || (document && info.nlink > 1)) throw readError(label, "NOT_A_FILE");
    if (info.size > MAX_BYTES) throw readError(label, "TOO_LARGE");
    const bytes = await readFile(path);
    // Windows PowerShell writes UTF-16. Read as UTF-8, it would hide secrets from the patterns.
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
    // The decoder also drops the byte order mark.
    return redact(new TextDecoder(encoding).decode(bytes).replace(/\r\n?/g, "\n"));
  } catch (error) {
    throw readError(label, error.code);
  }
}

const unquote = value => value.trim().replace(/^(["'])(.*)\1$/, "$2").trim();

function splitFrontMatter(text) {
  // The added line end also accepts a file that stops right after its header.
  const card = parseCard(text + "\n");
  const head = Object.fromEntries(Object.entries(card?.head ?? {})
    .map(([key, value]) => [key.trim().toLowerCase(), unquote(value)]));
  // Without any field it's text between two horizontal rules.
  if (!Object.keys(head).length) return { head: {}, tags: [], body: text };
  const lines = text.slice(0, text.indexOf("\n---", 3)).split("\n");
  return { head, tags: frontMatterTags(head, lines), body: card.body };
}

function frontMatterTags(head, lines) {
  if (head.tags) return listedTags(head.tags.replace(/^\[(.*)\]$/, "$1"));
  const at = lines.findIndex(line => /^tags:\s*$/i.test(line));
  if (at < 0) return [];
  const tags = [];
  for (const line of lines.slice(at + 1)) {
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (!item) break;
    tags.push(...listedTags(item[1]));
  }
  return tags;
}

function listedTags(value) {
  const text = value.replaceAll(REDACTED, "");
  return text.split(/(?:^|\s)#/.test(text) ? /[,\s]/ : ",").map(tag => unquote(tag).replace(/^#/, "")).filter(Boolean);
}

/** The IDs of the projects a name or an ID can mean. */
function matchingIds(name, projects) {
  if (projects.some(({ id }) => id === name)) return [name];
  return projects.filter(project => [project.id, project.name].some(value => fold(value) === fold(name))).map(({ id }) => id);
}

/** The project ID for a name or an ID: null if the name is ambiguous, the name itself if it's unknown. */
function projectId(name, projects) {
  const ids = matchingIds(name, projects);
  return ids.length ? (ids.length === 1 ? ids[0] : null) : name;
}

/**
 * Whether a file belongs in a brain that holds only the joined projects, a set of IDs. Without a set everything does.
 * An ambiguous name counts if one of its projects has joined, and a file without a project always counts.
 */
function hasJoined(joined, projects, named, fallback = null) {
  if (!joined) return true;
  return named ? matchingIds(named, projects).some(id => joined.has(id)) : fallback === null || joined.has(fallback);
}

// Cards may have an English or a Turkish header.
const stated = (head, ...names) => names.map(name => head[name]).find(value => value && !/^(?:null|~)$/i.test(value)) ?? null;
const namedProject = head => stated(head, "project", "proje");

// Listing

/** Lists the Markdown files under one root. Whatever can't be read ends up in unreachable, so its notes are kept. */
async function walk(root, maxFiles) {
  const found = { files: [], unreachable: [], warnings: [] };
  let count = 0;
  let links = 0;
  let large = 0;
  const failed = (key, label, error) => {
    found.unreachable.push(key);
    found.warnings.push(readError(label, error.code).message);
  };

  async function addFile(path, rel) {
    const key = root.key(rel);
    const label = redact(`${root.label}/${rel}`);
    try {
      const { size, mtimeMs, ctimeMs } = await lstat(path);
      if (size > MAX_BYTES) large += 1;
      else found.files.push({ key, path, label, rel, size, mtimeMs, ctimeMs });
    } catch (error) {
      failed(key, label, error);
    }
  }

  async function visit(folder, rel) {
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      if (root.optional && !rel && error.code === "ENOENT") return;
      return failed(root.key(rel), redact(`${root.label}/${rel}`).replace(/\/$/, ""), error);
    }
    // A fixed order makes the file limit cut at the same place every time.
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (count > maxFiles) return;
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(folder, entry.name);
      if (entry.isSymbolicLink()) links += 1;
      else if (entry.isDirectory()) {
        if (!root.flat) await visit(path, `${rel}${entry.name}/`);
      } else if (entry.isFile() && ++count <= maxFiles && MARKDOWN.test(entry.name)) await addFile(path, rel + entry.name);
    }
  }

  await visit(root.path, "");
  const label = redact(root.label);
  if (links) found.warnings.push(`${label}: skipped ${links} link(s)`);
  if (large) found.warnings.push(`${label}: skipped ${large} file(s) over 1 MB`);
  if (count > maxFiles) found.warnings.push(`${label}: stopped after ${maxFiles} files, the rest was skipped`);
  return found;
}

const dataRoot = (dir, name) =>
  ({ path: join(dir, name), key: rel => `${name}/${rel}`, label: name, optional: true, flat: name === "projects" });

/** The folder with its real path, or the reason it can't be used. */
async function checkFolder(folder, dir) {
  const path = resolve(folder.path);
  const label = folder.label ?? (basename(path) || "folder");
  const isMemory = folder.type === "memory";
  const root = { path, key: rel => `${pathKey(path)}/${pathCase(rel)}`, label, optional: isMemory, flat: isMemory };
  if (NETWORK.test(folder.path)) return { problem: `${redact(label)}: network folders aren't supported` };
  if (inside(dir, path) || inside(path, dir)) {
    return { problem: `${redact(label)}: a folder can't contain the Audra data directory or lie inside it` };
  }
  let real = path;
  try {
    real = await realpath(path);
  } catch {
    // The walk reports a folder that can't be reached.
  }
  // A link or a mapped drive can lead to the network too.
  if (NETWORK.test(real)) return { problem: `${redact(label)}: network folders aren't supported` };
  return { folder, root, real };
}

const contextOf = values => createHash("sha256").update(JSON.stringify(values)).digest("hex").slice(0, 16);

function makeSource(kind, { rel, ...file }, { type = kind, project = null, fallback = null, defines = null, document }, projects, joined) {
  // A card in the data directory and the documents it names don't depend on the other projects.
  const alone = ["card", "document"].includes(kind);
  const known = alone ? [] : projects.map(({ id, name }) => [id, name]).sort();
  return {
    // Audra 0.11 may share the index. It keeps notes of kinds it doesn't know for good, but clears folders it doesn't list.
    ...file, kind: kind === "document" ? "folder" : kind, parser: PARSERS[kind], type, project, fallback, defines, ...(document && { document }),
    context: contextOf([file.label, type, project, fallback, defines, known,
      ...(joined && !alone ? [[...joined].sort()] : []), ...(document ? [document.card] : [])]),
  };
}

function gitProject(path, projects) {
  try {
    const id = findProject(path)?.id;
    return projects.some(project => project.id === id) ? id : null;
  } catch {
    // Git is missing or refuses the folder. The other rules still apply.
    return null;
  }
}

function segmentProject(label, projects) {
  const segments = new Set(label.split("/").slice(0, -1).map(fold));
  const matches = projects.filter(({ id, name }) => segments.has(fold(id)) || segments.has(fold(name)));
  return matches.length === 1 ? matches[0].id : null;
}

const documentKey = (id, rel) => `documents/${id}/${pathCase(rel)}`;

/** The first "How it works" section of a card as { heading, paths }, or null. */
function howItWorks(body) {
  const section = splitSections(markCode(body)).sections.find(({ title }) => HOW.includes(fold(title)));
  return section ? { heading: section.title, paths: namedDocuments(joinLines(section.lines.filter(({ code }) => !code))) } : null;
}

/**
 * The cards from extra folders that name documents, by the joined project they belong to. A card whose project isn't
 * clear belongs to none. cards: [{ file, head, body, name }], where name is that of its folder's project or null.
 */
function claimedCards(cards, projects, joined, warnings) {
  const claims = new Map();
  for (const { file, head, body, name } of cards) {
    if (!howItWorks(body)?.paths.length) continue;
    const own = namedProject(head) ?? name ?? redact(basename(file.rel).replace(MARKDOWN, ""));
    const ids = matchingIds(own, projects);
    const [entry] = joined.filter(({ id }) => ids.includes(id));
    if (!entry) continue;
    if (ids.length > 1 || (name && projectId(name, projects) !== entry.id)) {
      warnings.push(`${file.label}: its documents weren't read, because its project isn't clear`);
      continue;
    }
    if (!claims.has(entry.id)) claims.set(entry.id, []);
    claims.get(entry.id).push({ card: file.key, name: entry.name, body, source: stated(head, "source", "kaynak") });
  }
  return claims;
}

/** Lists the documents that the card of one joined project names. Adds to unreachable and warnings. */
async function listDocuments({ id, name, root, card, body, source, dir }, { unreachable, warnings }) {
  const how = howItWorks(body);
  if (!how?.paths.length) return [];
  const found = await findDocuments({ id, root, dir, paths: how.paths, maxBytes: MAX_BYTES, source });
  unreachable.push(...found.waiting.map(rel => documentKey(id, rel)));
  const label = "documents of " + name;
  if (found.foreign) {
    warnings.push(`${label}: not read, because the card's address isn't that of the project`);
    return [];
  }
  // A project from an older list has no folder yet, and that needs no warning.
  if (found.waiting.length && root) warnings.push(`${label}: ${found.waiting.length} couldn't be checked now`);
  if (found.skipped) warnings.push(`${label}: skipped ${found.skipped} that are missing, too large, ignored by Git or not allowed`);
  if (found.over) warnings.push(`${label}: only the first ${MAX_DOCUMENTS} were read, ${found.over} were skipped`);
  const document = { root: found.root, card: { sourceKey: card, anchor: how.heading } };
  return found.files.map(file => [
    { ...file, key: documentKey(id, file.rel), label: redact(`${name}/${file.rel}`) }, { project: id, document },
  ]);
}

/**
 * Lists every Markdown source with the projects they define. The first sources are those of the data directory.
 * joined: [{ id, name, memory, root }]. With grow, sources of other projects are left out without a warning. If only the file
 * itself names its project, parseSource decides. With memories, the memory folders of joined projects are listed too,
 * and with documents the documents that their cards name. A card in the data directory wins over one in an extra folder.
 */
export async function listSources({
  dir, folders = [], maxFiles = MAX_FILES, joined = [], grow = false, memories = false, documents = false,
}) {
  if (grow && !joined.length) return { sources: [], projects: [], unreachable: [], warnings: [] };
  const members = grow ? new Set(joined.map(({ id }) => id)) : null;
  const data = resolve(dir);
  const projects = [];
  const unreachable = [];
  const warnings = [];
  const collect = async (root, quiet = false) => {
    const found = await walk(root, maxFiles);
    if (quiet) return found.files;
    unreachable.push(...found.unreachable);
    warnings.push(...found.warnings);
    return found.files;
  };
  // Null for a file that can't be read now. Its notes stay until it can.
  const readParts = async (file, quiet = false) => {
    try {
      return splitFrontMatter(await readText(file));
    } catch (error) {
      if (quiet) return null;
      unreachable.push(file.key);
      warnings.push(error.message);
      return null;
    }
  };

  const cards = [];
  const bodies = new Map();
  const ownCards = new Set();
  for (const file of await collect(dataRoot(data, "projects"))) {
    const id = redact(file.rel.replace(MARKDOWN, ""));
    ownCards.add(id);
    const left = members !== null && !members.has(id);
    const parts = await readParts(file, left);
    const head = parts?.head;
    const defines = { id, name: (head && namedProject(head)) || id };
    // The names of the other projects still tell which project a lesson means.
    projects.push(defines);
    if (head && !left) cards.push([file, { project: id, defines }]);
    if (head) bodies.set(id, { card: file.key, name: defines.name, body: parts.body });
  }
  // Without its card nobody knows which documents a project has, so their notes wait for it.
  if (documents) {
    const missing = unreachable.filter(key => key.startsWith("projects/"));
    unreachable.push(...missing.map(key => key.replace("projects/", "documents/").replace(MARKDOWN, "/")));
  }
  // A project can join before it has a card.
  for (const { id, name } of joined) if (!projects.some(project => project.id === id)) projects.push({ id, name });
  const lessons = await collect(dataRoot(data, "lessons"));
  const memoryFolders = joined.filter(({ memory }) => memories && memory)
    .map(({ id, name, memory }) => ({ path: memory, type: "memory", project: id, label: "memory/" + name, defines: { id, name } }));

  const roots = [];
  for (const folder of [...folders, ...memoryFolders]) {
    const left = Boolean(folder.project) && !hasJoined(members, projects, folder.project);
    const checked = await checkFolder(folder, data);
    if (!checked.problem) roots.push({ ...checked, left });
    else if (!left) warnings.push(checked.problem);
  }
  // With nested folders, a file belongs to the innermost one.
  roots.sort((a, b) => b.real.length - a.real.length);
  const seen = new Set();
  const listed = new Set();
  const extra = [];
  const folderCards = [];
  let missedCard = false;
  for (const { folder, root, real, left } of roots) {
    const failures = unreachable.length;
    const files = (await collect(root, left)).filter(({ rel }) => {
      const key = pathKey(join(real, rel));
      return !seen.has(key) && seen.add(key);
    });
    // Only now, so that a folder around it doesn't list the same files.
    if (left) continue;
    for (const { rel } of files) listed.add(pathKey(join(real, rel)));
    const { type, project } = folder;
    if (type === "card" && unreachable.length > failures) missedCard = true;
    if (type === "memory") {
      const facts = files.filter(({ rel }) => !MEMORY_INDEX.test(rel));
      extra.push(...facts.map(file => [file, { type, project, defines: folder.defines }]));
      continue;
    }
    if (type !== "card" || project) {
      extra.push(...files.map(file => [file, { type, project }, root.path]));
      for (const file of type === "card" && documents ? files : []) {
        // Parsing reports a file that can't be read.
        const parts = await readParts(file, true);
        if (parts) folderCards.push({ ...parts, file, name: project });
        else missedCard = true;
      }
      continue;
    }
    for (const file of files) {
      const stem = redact(basename(file.rel).replace(MARKDOWN, ""));
      const parts = await readParts(file, !hasJoined(members, projects, stem));
      if (!parts) {
        missedCard = true;
        continue;
      }
      const own = namedProject(parts.head) ?? stem;
      if (!hasJoined(members, projects, own)) continue;
      folderCards.push({ ...parts, file, name: null });
      const fallback = projectId(stem, projects);
      const defines = matchingIds(own, projects).length ? null : { id: own, name: own };
      if (defines) projects.push(defines);
      extra.push([file, { type, fallback, defines }]);
    }
  }

  const named = [];
  const claims = documents ? claimedCards(folderCards, projects, joined, warnings) : null;
  // While the data directory's cards can't be listed, one of them may be the card that counts.
  const ownUnknown = unreachable.includes("projects/");
  for (const { id, name, root = null } of documents ? joined : []) {
    const found = ownCards.has(id) ? [bodies.get(id)].filter(Boolean) : ownUnknown ? [] : claims.get(id) ?? [];
    if (found.length > 1) warnings.push(`documents of ${name}: not read, because several cards name them`);
    if (found.length === 1) named.push(...await listDocuments({ id, root, dir: data, ...found[0] }, { unreachable, warnings }));
    // The card that can't be read now may be the one of this project.
    if (!found.length && !ownCards.has(id) && missedCard) unreachable.push(`documents/${id}/`);
  }

  const git = new Map();
  const guess = (label, path) => {
    if (!projects.length) return null;
    // People keep notes in repositories too. One without a card counts as no project, because the user named the folder.
    if (!git.has(path)) git.set(path, gitProject(path, projects));
    return git.get(path) ?? segmentProject(label, projects);
  };
  const sources = [
    ...cards.map(([file, values]) => makeSource("card", file, values, projects, members)),
    ...lessons.map(file => makeSource("lesson", file, {}, projects, members)),
    ...extra.map(([file, values, path]) => {
      const fallback = path && !values.project ? guess(file.label, path) : values.fallback;
      return makeSource(values.type === "memory" ? "memory" : "folder", file, { ...values, fallback }, projects, members);
    }),
    // A folder the user named wins over a card that points into it.
    ...named.filter(([{ path }]) => !listed.has(pathKey(path)))
      .map(([file, values]) => makeSource("document", file, values, projects, members)),
  ];
  return { sources, projects, unreachable, warnings };
}

// Markdown

/** Marks each line that belongs to a fenced code block, fences included. */
function markCode(text) {
  let open = null;
  return text.split("\n").map(line => {
    if (open) {
      const mark = /^[\s>]*(`{3,}|~{3,})\s*$/.exec(line)?.[1];
      if (mark?.startsWith(open)) open = null;
      return { text: line, code: true };
    }
    const [, mark, info] = /^[\s>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (mark && !(mark[0] === "`" && info.includes("`"))) open = mark;
    return { text: line, code: open !== null };
  });
}

/** Empties the code spans of a line. A pattern would rescan the line for every unmatched backtick. */
function withoutCodeSpans(text) {
  const runs = [...text.matchAll(/`+/g)];
  const last = new Map(runs.map((run, i) => [run[0].length, i]));
  let result = "";
  let from = 0;
  for (let i = 0; i < runs.length; i++) {
    const { 0: mark, index } = runs[i];
    if (last.get(mark.length) === i) continue;
    do i += 1; while (runs[i][0].length !== mark.length);
    result += text.slice(from, index) + "``";
    from = runs[i].index + mark.length;
  }
  return result + text.slice(from);
}

function headingOf({ text, code }) {
  const match = !code && /^(#{1,6})[ \t]+(\S.*)$/.exec(text);
  return match ? { level: match[1].length, title: match[2].trimEnd().replace(/[ \t]#+$/, "").trimEnd() } : null;
}

function splitSections(lines) {
  const intro = [];
  const sections = [];
  for (const line of lines) {
    const heading = headingOf(line);
    if (heading?.level === 2) sections.push({ title: heading.title, lines: [] });
    else (sections.at(-1)?.lines ?? intro).push(line);
  }
  return { intro, sections };
}

const joinLines = lines => lines.map(({ text }) => text).join("\n").trim();
const hasContent = lines => lines.some(line => line.text.trim() && !headingOf(line) && (line.code || !RULE.test(line.text)));

function validDate(text) {
  const date = new Date(text + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : null;
}

/** Splits the date off the start of a bullet. */
function splitDate(text) {
  const match = LEADING_DATE.exec(text);
  const date = match && validDate(match[2]);
  if (!date) return { date: null, text };
  const rest = text.slice(match[0].length);
  // A date typed into a card note comes after the one Audra adds.
  const again = LEADING_DATE.exec(rest);
  return { date, text: again?.[2] === date ? rest.slice(again[0].length) : rest };
}

const isDecisionHeading = title => /decision|karar/.test(fold(title));

/**
 * Takes the bullets under decision headings out of the lines, with everything that belongs to each bullet.
 * `all` says that the lines already stand under such a heading, `undated` that a bullet needs no date.
 */
function takeDecisions(lines, { all, undated }) {
  const decisions = [];
  const rest = [];
  let active = all;
  let item = null;
  let afterBlank = false;

  const startItem = line => {
    const match = active && !line.code && !RULE.test(line.text) && BULLET.exec(line.text);
    if (!match || (item && match[1].length > item.indent + 1)) return null;
    const { date, text } = splitDate(match[2]);
    return text.trim() && (date || undated) ? { indent: match[1].length, date, lines: [text] } : null;
  };
  const continues = line => {
    if (!item) return false;
    if (!line.text.trim()) return true;
    if (/^\s*/.exec(line.text)[0].length > item.indent) return true;
    // Markdown also counts an unindented line right after the item's text.
    return !afterBlank && !line.code && !headingOf(line) && !RULE.test(line.text) && !BULLET.test(line.text);
  };

  for (const line of lines) {
    const heading = headingOf(line);
    if (heading) active = all || isDecisionHeading(heading.title);
    const next = startItem(line);
    if (next) decisions.push(item = next);
    else if (continues(line)) item.lines.push(line.text.replace(/^(?:\t| {1,2})/, ""));
    else {
      item = null;
      rest.push(line);
    }
    afterBlank = !line.text.trim();
  }
  return { decisions: decisions.map(({ date, lines: own }) => ({ date, text: own.join("\n").trim() })), rest };
}

function shortTitle(text) {
  const line = text.split("\n", 1)[0].replace(/\*\*|`/g, "").trim();
  if (line.length <= MAX_TITLE) return line;
  const space = line.lastIndexOf(" ", MAX_TITLE);
  // Without a usable space, drop half a character that the cut may leave.
  const cut = space > MAX_TITLE / 2 ? line.slice(0, space) : line.slice(0, MAX_TITLE).replace(/[\ud800-\udbff]$/, "");
  return cut.trimEnd() + "…";
}

// Notes

function ownDate(lines) {
  for (const { text, code } of lines) {
    const date = !code && validDate(LABELLED_DATE.exec(text.trimEnd())?.[1] ?? "");
    if (date) return date;
  }
  return null;
}

function headDate(head) {
  for (const value of [head.date, head.updated]) {
    const date = validDate(/^(\d{4}-\d{2}-\d{2})(?:[T\s]|$)/.exec(value ?? "")?.[1] ?? "");
    if (date) return date;
  }
  return null;
}

function findTags(lines) {
  return lines.filter(({ code }) => !code).flatMap(({ text }) => {
    const listed = TAGS_LINE.exec(text);
    if (listed) return listedTags(listed[1]);
    return [...withoutCodeSpans(text).matchAll(INLINE_TAG)].map(([, tag]) => tag)
      .filter(tag => [...tag].length >= 3 && !HEX_COLOUR.test(tag));
  });
}

function uniqueBy(values, keyOf) {
  const found = new Map();
  for (const value of values) if (!found.has(keyOf(value))) found.set(keyOf(value), value);
  return [...found.values()];
}

function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The key of a file that a source links to. */
function linkedKey(source, file) {
  const target = resolve(dirname(source.path), file);
  if (["card", "lesson"].includes(source.kind)) {
    // The key of these sources is the end of their path, so the rest is the data directory.
    const key = slashes(relative(source.path.slice(0, -source.key.length), target));
    if (/^(?:projects|lessons)\//.test(key)) return key;
  }
  if (source.document) {
    const rel = relative(source.document.root, target);
    if (rel.split(sep)[0] !== ".." && !isAbsolute(rel)) return documentKey(source.project, slashes(rel));
  }
  return pathKey(target);
}

function linkRef(source, href) {
  // A web address, a drive or an absolute path.
  if (/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(href)) return null;
  const [, file, fragment] = /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/.exec(href) ?? [];
  const anchor = fragment ? decode(fragment) : null;
  if (!file) return anchor && { sourceKey: source.key, anchor };
  const path = decode(file);
  return MARKDOWN.test(path) ? { sourceKey: linkedKey(source, path), anchor } : null;
}

function findRefs(lines, source) {
  const refs = [];
  for (const { text, code } of lines) {
    if (code) continue;
    // IDs are often written as code, so only the links skip code spans.
    for (const [id] of text.matchAll(NOTE_ID)) refs.push({ id });
    const prose = withoutCodeSpans(text);
    for (const [, target] of prose.matchAll(WIKI_LINK)) {
      const title = fold(target.trim());
      // An ID in brackets is already in the list.
      if (title.replace(NOTE_ID, "")) refs.push({ title });
    }
    for (const [, quoted, plain] of prose.matchAll(LINK_TARGET)) refs.push(linkRef(source, quoted ?? plain));
  }
  return uniqueBy(refs.filter(Boolean), JSON.stringify);
}

/** Splits a file into { title, text, type, date }, where date is the one written on a decision. */
function splitNotes(source, body) {
  const lines = markCode(body);
  const { intro, sections } = splitSections(lines);
  const top = intro.findIndex(line => headingOf(line)?.level === 1);
  const heading = top < 0 ? null : headingOf(intro[top]).title;
  const isFolder = source.kind === "folder";

  const parts = [];
  const add = ({ title, lines: own, keep = true }) => {
    const isNotes = source.kind === "card" && fold(title) === DECISIONS;
    const all = isNotes || (isFolder && [title, heading ?? ""].some(isDecisionHeading));
    const { decisions, rest } = isNotes || isFolder
      ? takeDecisions(own, { all, undated: isNotes })
      : { decisions: [], rest: own };
    const text = joinLines(rest);
    // A section that only held decisions isn't a note of its own, and neither is an unused card section.
    const empty = decisions.length || source.type === "card" ? !hasContent(rest) : false;
    const unused = source.type === "card" && /^not stated\.?$/i.test(text);
    if (keep && !empty && !unused) parts.push({ type: source.type, title, text });
    // Spreading a very long list into push would overflow the stack.
    for (const { date, text: decision } of decisions) {
      parts.push({ type: "decision", title: shortTitle(decision), text: decision, date });
    }
  };

  if (isFolder && !sections.length) {
    if (!joinLines(intro)) return [];
    const title = heading ?? basename(source.path).replace(MARKDOWN, "");
    add({ title, lines: intro.filter((_, i) => i !== top) });
  } else {
    // The text above the first section isn't a note, but it can hold decisions.
    if (isFolder) add({ title: heading ?? "", lines: intro, keep: false });
    sections.forEach(add);
  }
  return parts;
}

/** A memory file holds one fact. Its name stays the title, because other memories link to it as [[name]]. */
function memoryNote(source, head, body) {
  // A value on the lines below its name isn't read.
  const field = name => (/^[>|][-+]?$/.test(head[name] ?? "") ? "" : head[name] ?? "");
  const text = [field("description"), body.trim(), field("type") && "Memory type: " + field("type")].filter(Boolean).join("\n\n");
  return text ? [{ type: "memory", title: field("name") || basename(source.path).replace(MARKDOWN, ""), text }] : [];
}

/** One note per section, and one for the text above them. Each title starts with the title of the document. */
function documentNotes(source, body) {
  const { intro, sections } = splitSections(markCode(body));
  const top = intro.findIndex(line => headingOf(line)?.level === 1);
  const name = shortTitle(top < 0 ? basename(source.path).replace(MARKDOWN, "") : headingOf(intro[top]).title);
  return [{ title: name, lines: intro.filter((_, i) => i !== top) },
    ...sections.map(({ title, lines }) => ({ title: `${name}: ${shortTitle(title)}`, section: title, lines }))]
    .filter(({ lines }) => hasContent(lines))
    .map(({ lines, ...part }) => ({ ...part, type: "document", text: joinLines(lines) }));
}

function partsOf(source, head, body) {
  if (source.kind === "memory") return memoryNote(source, head, body);
  return source.document ? documentNotes(source, body) : splitNotes(source, body);
}

/**
 * Reads one source from listSources. Rejects if the file can't be read, so the caller can keep its old notes.
 * joined: the IDs of the joined projects if only their notes are wanted.
 */
export async function parseSource(source, { projects = [], joined = null } = {}) {
  // With grow, a file that no joined project owns isn't named, as it may belong to a project that stays out.
  const owned = !joined || joined.has(source.project) || joined.has(source.fallback);
  const label = owned ? source.label : "A file of an unknown project";
  let content;
  try {
    content = await readText({ path: source.path, label, document: source.document });
  } catch (error) {
    throw Object.assign(error, { label });
  }
  if (content.includes("\0")) {
    return { notes: [], cursor: null, warnings: [`${label}: skipped, because it isn't a text file`] };
  }
  const { head, tags, body } = splitFrontMatter(content);
  const named = source.kind === "card" ? null : namedProject(head);
  if (!hasJoined(joined, projects, source.project ?? named, source.fallback)) return { notes: [], cursor: null, warnings: [] };
  const project = source.project ?? (named ? projectId(named, projects) : source.fallback);

  const parts = partsOf(source, head, body);
  const most = source.document ? MAX_DOCUMENT_NOTES : MAX_NOTES;
  const warnings = parts.length > most
    ? [`${source.label}: only the first ${most} of ${parts.length} notes were read`] : [];
  const notes = parts.slice(0, most).map(part => {
    // Taking Markdown marks out of a title can complete a pattern.
    const title = redact(part.title);
    const lines = [{ text: title, code: false }, ...markCode(part.text)];
    return {
      type: part.type,
      // A document's sections are linked to by their own heading.
      key: fold(part.type === "decision" ? part.text : part.section ?? title),
      project,
      title,
      text: part.text,
      source: source.label,
      date: part.date ?? ownDate(lines) ?? headDate(head),
      tags: uniqueBy([...tags, ...findTags(lines)], fold),
      refs: [...(source.document ? [source.document.card] : []), ...findRefs(lines, source)],
    };
  });
  return { notes, cursor: null, warnings };
}
