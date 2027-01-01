#!/usr/bin/env node
// Project cards: a short, reusable description of a project that workers read before they change it.
// Cards live in the Audra data directory. Nothing here writes to the project.
// Exit codes: 0 done, 1 failed, 2 bad arguments, 5 no card, 6 the project changed during introduction.
import { createHash } from "node:crypto";
import {
  closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync,
  readlinkSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { dataDir } from "../hooks/lib/config.mjs";
import { tellBrain } from "./brain/notify.mjs";
import { runGit } from "./programs.mjs";
import { hasSecret } from "./secrets.mjs";

export const HEADINGS = [
  "Purpose",
  "Technology",
  "Folders",
  "Code style and example files",
  "Project rules",
  "Project-specific model choices",
  "Test and build commands",
  "Do not touch",
];
// Recommended after Purpose, in English or Turkish. Older cards don't have it. The brain reads the documents it names.
export const HOW_HEADINGS = ["How it works", "Nasıl çalışır"];
export const NOTES_HEADING = "## User decisions and lessons";
export const CARD_SECTION = "## Project card";
export const WORKING_RULES = [
  "Follow the project's code style and rules.",
  "Before you start, read the relevant files and the project rule files (CLAUDE.md, AGENTS.md, GEMINI.md).",
  "If the card and the code disagree, trust the code and the project rules, and mention the conflict.",
  "Do only what the task asks.",
  "Don't commit or push.",
  "Don't touch anything outside the repository.",
  "Report only when the work is done or you hit a blocker you can't resolve. Skip progress updates.",
  "For a minor ambiguity, choose the option that best fits the project, continue and mention the choice in the final report.",
  "Stop and ask before a decision that would change the direction of the work, a step that risks data loss or security, or anything that needs permission.",
  "Keep the final report short. Cover what changed, test results, decisions made and open issues. Leave out code and log dumps.",
];

const USAGE = `Usage:
  node project-card.mjs status --cwd <dir>
  node project-card.mjs begin --cwd <dir>
  node project-card.mjs save --cwd <dir> --draft <file> --snapshot <file> [--refresh] [--model <name>]
  node project-card.mjs note --cwd <dir> --text "<one line>"
  node project-card.mjs brief --cwd <dir> --brief <file> --out <file>`;
const COMMANDS = {
  status: { required: ["cwd"] },
  begin: { required: ["cwd"] },
  save: { required: ["cwd", "draft", "snapshot"], optional: ["model"], flags: ["refresh"] },
  note: { required: ["cwd", "text"] },
  brief: { required: ["cwd", "brief", "out"] },
};
const RULE_FILES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md"];
const STALE_COMMITS = 100;
const NOTES = new RegExp(`^${NOTES_HEADING}[ \\t]*\\r?$`, "im");
// Windows refuses to replace a file while a reader or virus scanner has it open.
const BUSY = ["EPERM", "EACCES", "EBUSY"];
const RETRY_MS = [10, 20, 40, 80, 160];

export class CardError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}
const usageError = message => new CardError(message + "\n" + USAGE, 2);
const today = () => new Date().toLocaleDateString("sv-SE");
const digest = value => createHash("sha256").update(value).digest("hex");

// Git and project identity

function tryGit(cwd, args) {
  const result = runGit(cwd, args);
  if (result.error) throw new CardError(`Couldn't run git (${result.error.code ?? result.error.message}).`);
  return result;
}

function git(cwd, args, accepted = [0]) {
  const result = tryGit(cwd, args);
  if (!accepted.includes(result.status)) {
    throw new CardError(`git ${args[0]} failed: ${result.stderr.trim().slice(0, 300)}`);
  }
  return result.stdout;
}

// Keep user names, passwords and query strings out of the card.
const stripCredentials = url =>
  /^[a-z][\w+.-]*:\/\//i.test(url)
    ? url.replace(/^([a-z][\w+.-]*:\/\/)[^/]*@/i, "$1").replace(/[?#].*$/, "")
    : url.replace(/^[^/\\]*@(?=[^/\\@]+:)/, "");

// The https and ssh forms of an address identify the same repository.
function sourceKey(source, local) {
  let key = source.replace(/\\/g, "/");
  if (!local) {
    const url = /^[a-z][\w+.-]*:\/\/([^/]*)(.*)$/i.exec(key);
    key = url ? url[1].replace(/:\d+$/, "") + url[2] : key.replace(/^([^/:]{2,}):\/*/, "$1/");
  }
  key = key.replace(/\/+$/, "").replace(/\.git$/i, "");
  return local && process.platform !== "win32" ? key : key.toLowerCase();
}

const isRemote = source => /^[^/\\]{2,}:/.test(source);

/** Whether an address, as a card's header gives it, means the repository of this project. */
export function hasSource(project, address) {
  const key = source => sourceKey(source, !isRemote(source));
  return key(stripCredentials(address)) === key(project.source);
}

const fileName = name => name
  .toLowerCase()
  .normalize("NFD")
  .replace(/\p{M}/gu, "")
  .replace(/ı/g, "i")
  .replace(/[^a-z0-9._-]+/g, "-")
  .replace(/^[.-]+|[.-]+$/g, "")
  .slice(0, 60) || "project";

/** Null outside a Git work tree. */
export function findProject(cwd) {
  if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) return null;
  const result = tryGit(cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]);
  if (result.status !== 0) {
    if (/not a git repository|must be run in a work tree/i.test(result.stderr)) return null;
    throw new CardError("Couldn't read the Git repository: " + result.stderr.trim().slice(0, 300));
  }
  const [root, common] = result.stdout.split(/\r?\n/);
  // Worktrees share the main folder, so they share a card.
  const main = resolve(basename(common) === ".git" ? dirname(common) : common);
  const origin = stripCredentials(git(cwd, ["config", "--get", "remote.origin.url"], [0, 1]).trim());
  const remote = isRemote(origin);
  const source = !origin ? main : remote ? origin : resolve(main, origin);
  const name = fileName((origin || main).replace(/[\\/]+$/, "").replace(/([\\/])?\.git$/i, "").split(/[\\/:]/).pop());
  const id = name + "-" + digest(sourceKey(source, !remote)).slice(0, 8);
  return { root: resolve(root), main, name, id, source };
}

/** Whether two paths are the same text. Windows ignores the case, and macOS may compose letters differently. */
export function samePath(a, b) {
  const plain = path => (process.platform === "win32" ? path.toLowerCase() : path).normalize("NFC");
  return plain(a) === plain(b);
}

/**
 * The folder to read a project's documents from: its main working tree, or a linked one if the main one has no files.
 * `known` is kept while it holds a main working tree of the project, so two clones don't take turns.
 * Null for a network folder.
 */
export function repositoryRoot(project, known = null) {
  if (known && samePath(known, project.main)) return known;
  const holder = path => {
    try {
      const found = findProject(path);
      return found?.id === project.id && samePath(found.root, path) ? found : null;
    } catch {
      return null;
    }
  };
  const old = known && holder(known);
  if (old && samePath(old.main, known)) return known;
  const hasMain = samePath(project.main, project.root) || holder(project.main);
  const root = hasMain ? project.main : old ? known : project.root;
  return /^[\\/]{2}/.test(root) ? null : root;
}

function requireProject(cwd) {
  const project = findProject(cwd);
  if (!project) throw new CardError("Not a Git repository, so it can't have a project card.", 2);
  return project;
}

// Cards

export const cardPath = project => resolve(dataDir(), "projects", project.id + ".md");

/** Splits a card into its header fields and the text below. Null when there is no header. */
export function parseCard(text) {
  const content = text.replace(/^\uFEFF/, "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  if (!match) return null;
  const head = Object.fromEntries(match[1].split(/\r?\n/)
    .map(line => /^([^:]+):\s*(.*)$/.exec(line)).filter(Boolean).map(([, key, value]) => [key, value]));
  return { head, body: content.slice(match[0].length).trim() };
}

/** Null when the project has no card. */
function readCard(project) {
  const file = cardPath(project);
  let text;
  try {
    text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new CardError(`Couldn't read the card (${error.code}): ${file}`);
  }
  const card = parseCard(text);
  if (!card) throw new CardError("The card has no header: " + file);
  return { file, text, ...card };
}

function requireCard(project) {
  const card = project && readCard(project);
  if (!card) throw new CardError("No project card. Run /audra:introduce first.", 5);
  return card;
}

function renameWithRetry(from, to, rename) {
  for (const delay of [...RETRY_MS, null]) {
    try {
      return rename(from, to);
    } catch (error) {
      if (delay === null || !BUSY.includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
    }
  }
}

/** Replaces the file in one step. The mode applies to the file, not to folders created for it. */
export function writeAtomic(file, text, { mode, rename = renameSync } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    // A leftover from a crash would keep its own mode.
    rmSync(temp, { force: true });
    writeFileSync(temp, text, { mode });
    renameWithRetry(temp, file, rename);
  } finally {
    rmSync(temp, { force: true });
  }
}

function rejectSecrets(text) {
  const line = text.split("\n").findIndex(hasSecret);
  if (line >= 0) throw new CardError(`Line ${line + 1} looks like it holds a secret. Nothing was saved.`);
}

function rulesDigest(root) {
  return digest(JSON.stringify(RULE_FILES.map(name => {
    const file = join(root, name);
    return statSync(file, { throwIfNoEntry: false })?.isFile()
      ? readFileSync(file, "utf8").replace(/\r\n/g, "\n")
      : null;
  }))).slice(0, 16);
}

function staleReasons(project, card) {
  const reasons = [];
  const { commit, rules } = card.head;
  const hasHead = tryGit(project.root, ["rev-parse", "--verify", "-q", "HEAD"]).status === 0;
  const range = /^[0-9a-f]{7,64}$/.test(commit ?? "") ? commit + "..HEAD" : commit === "" && "HEAD";
  const count = range && hasHead ? tryGit(project.root, ["rev-list", "--count", range]) : null;
  if (hasHead && count?.status !== 0) reasons.push("the card's commit is missing");
  else if (Number(count?.stdout) > STALE_COMMITS) reasons.push(Number(count.stdout) + " commits since the card");
  if (rules !== rulesDigest(project.root)) reasons.push("CLAUDE.md, AGENTS.md or GEMINI.md changed");
  return reasons.join("; ");
}

export function status(cwd) {
  const project = findProject(cwd);
  if (!project) return { state: "missing", reason: "not a Git repository" };
  const card = readCard(project);
  if (!card) return { state: "missing", reason: "no card for " + project.name };
  const reason = staleReasons(project, card);
  return { state: reason ? "stale" : "current", reason, file: card.file };
}

// Fingerprint

// Null without a readable .git of its own, where Git would fail or read the parent repository.
function repositoryMarks(folder) {
  if (!existsSync(join(folder, ".git"))) return null;
  try {
    return git(folder, ["rev-parse", "--show-prefix"]).trim() ? null : fingerprint(folder);
  } catch {
    return null;
  }
}

function fileState(file) {
  let info;
  try {
    info = lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return "gone";
    throw error;
  }
  if (info.isSymbolicLink()) return "link:" + readlinkSync(file);
  if (info.isDirectory()) {
    // A submodule or nested repository. Anything else, such as a broken .git, is compared file by file.
    const nested = repositoryMarks(file);
    if (nested) return JSON.stringify([...nested]);
    return digest(JSON.stringify(readdirSync(file).sort().map(name => [name, fileState(join(file, name))])));
  }
  if (!info.isFile()) return "special";
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(1 << 16);
  const fd = openSync(file, "r");
  try {
    for (let size; (size = readSync(fd, buffer, 0, buffer.length, null)) > 0; ) hash.update(buffer.subarray(0, size));
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

/** Keys are "kind\0path", so comparing two fingerprints gives the changed paths. */
function fingerprint(root) {
  const marks = new Map();
  marks.set("\0HEAD", git(root, ["rev-parse", "--verify", "-q", "HEAD"], [0, 1]).trim());
  marks.set("\0branch", git(root, ["symbolic-ref", "-q", "HEAD"], [0, 1]).trim());
  for (const entry of git(root, ["ls-files", "-s", "-z"]).split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    const key = "index\0" + entry.slice(tab + 1);
    marks.set(key, (marks.get(key) ?? "") + entry.slice(0, tab));
  }
  const changes = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  for (const entry of changes.split("\0").filter(Boolean)) {
    const path = entry.slice(3);
    marks.set("file\0" + path, entry.slice(0, 2) + " " + fileState(join(root, path)));
  }
  return marks;
}

function changedPaths(before, after) {
  const keys = [...new Set([...before.keys(), ...after.keys()])].filter(key => before.get(key) !== after.get(key));
  return [...new Set(keys.map(key => key.slice(key.indexOf("\0") + 1)))].sort();
}

// Commands

/** Records the project's state so save can tell whether the introduction changed anything. */
export function begin(cwd) {
  const project = requireProject(cwd);
  const snapshot = {
    root: project.root,
    rules: rulesDigest(project.root),
    marks: [...fingerprint(project.root)],
  };
  const file = join(mkdtempSync(join(tmpdir(), "audra-card-")), "snapshot.json");
  writeFileSync(file, JSON.stringify(snapshot), { mode: 0o600 });
  return file;
}

export function save({ cwd, draft, snapshot, refresh = false, model = "unverified" }) {
  const project = requireProject(cwd);
  const readOld = () => {
    const card = readCard(project);
    if (card && !refresh) throw new CardError(`A card already exists. Add --refresh to replace it: ${card.file}`);
    return card;
  };
  readOld();

  let start;
  try {
    start = JSON.parse(readFileSync(snapshot, "utf8"));
  } catch {
    throw new CardError("Couldn't read the snapshot. Run begin again.");
  }
  if (start?.root !== project.root || !Array.isArray(start.marks)) {
    throw new CardError("The snapshot belongs to another project. Run begin again.");
  }
  // The draft and snapshot don't count, even if the temp folder is inside the repository.
  const own = [draft, snapshot].map(file => relative(realPath(project.root), realPath(resolve(file))).split(sep).join("/"));
  const changed = changedPaths(new Map(start.marks), fingerprint(project.root)).filter(path => !own.includes(path));
  if (changed.length) {
    throw new CardError("The project changed during the introduction. The card wasn't saved and " +
      "nothing was reverted:\n  " + changed.join("\n  "), 6);
  }

  const text = readFileSync(draft, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const first = Math.max(0, text.search(/^## /m));
  let body = text.slice(first).split(NOTES)[0].trim();
  // Drop a closing fence only when one is still open above the first heading, around the whole card.
  if (text.slice(0, first).match(/^```/gm)?.length % 2) body = body.replace(/\n`{3,}$/, "").trim();
  const lines = new Set(body.split("\n").map(line => line.trim().toLowerCase()));
  const missing = HEADINGS.filter(heading => !lines.has("## " + heading.toLowerCase()));
  if (missing.length) throw new CardError("The card wasn't saved. Missing headings: " + missing.join(", "));
  rejectSecrets(body);

  // Read the old card last so a note added in the meantime survives.
  const old = readOld();
  let notes = NOTES_HEADING + "\n";
  if (old) {
    const at = old.text.search(NOTES);
    if (at < 0) throw new CardError(`The old card has no "${NOTES_HEADING}" section, so it was left alone: ${old.file}`);
    notes = old.text.slice(at);
  }
  const head = [
    "---",
    "project: " + project.name,
    "source: " + project.source,
    "commit: " + new Map(start.marks).get("\0HEAD"),
    "date: " + today(),
    "model: " + model.replace(/\s+/g, " "),
    "rules: " + start.rules,
    "---",
  ].join("\n");
  const file = cardPath(project);
  writeAtomic(file, `${head}\n\n${body}\n\n${notes}`);
  return file;
}

export function addNote(cwd, text) {
  const note = String(text).trim();
  if (!note || /[\r\n]/.test(note)) throw new CardError("--text must be one non-empty line.", 2);
  rejectSecrets(note);
  const card = requireCard(findProject(cwd));

  const at = card.text.search(NOTES);
  const section = at < 0 ? "" : card.text.slice(at);
  if (section.split(/\r?\n/).some(line => line.replace(/^- (\d{4}-\d{2}-\d{2}: )?/, "").trim() === note)) return false;
  const base = card.text.trimEnd() + (at < 0 ? "\n\n" + NOTES_HEADING : "");
  const gap = base.endsWith(NOTES_HEADING) ? "\n\n" : "\n";
  writeAtomic(card.file, `${base}${gap}- ${today()}: ${note}\n`);
  return true;
}

// Resolves links, including broken ones, even when the file doesn't exist yet.
function realPath(path, links = 0) {
  if (existsSync(path)) return realpathSync.native(path);
  const parent = dirname(path);
  if (parent === path) return path;
  let target;
  try {
    target = readlinkSync(path);
  } catch {
    return join(realPath(parent, links), basename(path));
  }
  return links > 40 ? path : realPath(resolve(realPath(parent, links), target), links + 1);
}

export function inside(folder, path) {
  const rest = relative(realPath(folder), realPath(path));
  return rest !== ".." && !rest.startsWith(".." + sep) && !isAbsolute(rest);
}

/** Writes the card, the working rules and the task to one file outside the project. */
export function writeBrief({ cwd, brief, out }) {
  const project = findProject(cwd);
  const card = requireCard(project);
  const target = resolve(out);
  if ([project.root, project.main].some(folder => inside(folder, target))) {
    throw new CardError("--out can't be inside the project.", 2);
  }
  const parent = dirname(realPath(target));
  if (!statSync(parent, { throwIfNoEntry: false })?.isDirectory()) {
    throw new CardError("The folder for --out doesn't exist: " + parent, 2);
  }
  const rules = WORKING_RULES.map(rule => "- " + rule).join("\n");
  writeFileSync(target,
    `${CARD_SECTION}\n\n${card.body}\n\n## Working rules\n\n${rules}\n\n## Task\n\n${readFileSync(brief, "utf8")}`);
  return { file: target, stale: staleReasons(project, card) };
}

// Command line

function parseArgs([command, ...argv]) {
  const spec = Object.hasOwn(COMMANDS, command ?? "") ? COMMANDS[command] : null;
  if (!spec) throw usageError(command ? "Unknown command: " + command : "Missing command.");
  const valued = [...spec.required, ...(spec.optional ?? [])].map(name => "--" + name);
  const switches = (spec.flags ?? []).map(name => "--" + name);
  const args = { command };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (switches.includes(flag)) {
      args[flag.slice(2)] = true;
    } else if (valued.includes(flag)) {
      const value = argv[++i];
      // A note may start with a dash. Other values may not.
      if (!value?.trim() || (flag !== "--text" && value.startsWith("-"))) throw usageError("Missing value for " + flag);
      args[flag.slice(2)] = value;
    } else {
      throw usageError("Unknown option: " + flag);
    }
  }
  const missing = spec.required.filter(name => !args[name]);
  if (missing.length) throw usageError("Missing option: " + missing.map(name => "--" + name).join(", "));
  args.cwd = resolve(args.cwd);
  if (!statSync(args.cwd, { throwIfNoEntry: false })?.isDirectory()) throw usageError("No such folder: " + args.cwd);
  for (const name of ["draft", "snapshot", "brief"]) {
    if (args[name] && !statSync(args[name], { throwIfNoEntry: false })?.isFile()) {
      throw usageError("No such file: " + args[name]);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "status") {
    const { state, reason, file } = status(args.cwd);
    console.log(reason ? `${state}: ${reason}` : state);
    if (file) console.log(file);
    return state === "missing" ? 5 : 0;
  }
  if (args.command === "begin") console.log(begin(args.cwd));
  if (args.command === "save") {
    const file = save(args);
    tellBrain(args.cwd);
    console.log(file);
    const headings = HOW_HEADINGS.map(heading => "## " + heading.toLowerCase());
    if (!readFileSync(file, "utf8").split("\n").some(line => headings.includes(line.trim().toLowerCase()))) {
      console.error(`The card was saved without the recommended "${HOW_HEADINGS[0]}" section.`);
    }
  }
  if (args.command === "note") {
    const added = addNote(args.cwd, args.text);
    if (added) tellBrain(args.cwd);
    console.log(added ? "Note added." : "The card already has that note.");
  }
  if (args.command === "brief") {
    const { file, stale } = writeBrief(args);
    if (stale) console.error(`Warning: the project card is stale (${stale}).`);
    console.log(file);
  }
  return 0;
}

// Importing the module doesn't run the command line.
if (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = error instanceof CardError ? error.code : 1;
  }
}
