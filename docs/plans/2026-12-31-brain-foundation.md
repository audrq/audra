# Audra brain: code foundation

Based on reading the code; nothing was run. `brain/` (the page) was not reviewed.

## Problems in the plan to settle first

1. **From phase 2 the index is not a cache.** The plan keeps filtered session text after Claude Code deletes the original. "Corrupt or old schema, so rebuild" would then destroy the only copy. Stored notes and derived data must be separate from day one (section 2).
2. **The page shape carries every `text`.** That works for cards but not for thousands of sessions. Allow a shortened `text` with `truncated: true`, and load the rest per note. The page should support this now.
3. **Adding `brain` to `SWITCHES` in `setup.mjs` would turn it on.** A first Claude setup sets every switch to true. The plan says off by default.
4. **Shared tags will produce almost no links.** Neither cards nor the lesson template has tags. Add an optional `**Tags:**` line to the lesson template and expect few links in phase 1.
5. **Prefix matching covers one direction.** `kart` finds `kartlar`, but `kartlar` doesn't find `kart`. A weaker shared-stem match is needed.
6. **The current secret patterns are too narrow for removal.** They match the first line of a private key, not its body, and passwords only inside quotes. They were written to reject a card, not to clean text.
7. **Secrets matter in phase 1 too.** Extra folders are free text, and search results go to a model provider. Clean every source.
8. **A URL with a lasting token would enter the session transcript**, because the skill reads the output of `serve`. Use a one-time code.
9. **A foreground server doesn't suit an agent's shell**, which can time out. It must detach, and an open page must count as activity.
10. **"Nothing over the network" fails for network folders.** Reject UNC paths. Mapped and synced drives can't be detected reliably, so mention them in setup.
11. **Claude Code's session format is internal.** The plan requires documented files only for other apps. Phase 2 needs a tolerant reader that counts and reports the lines it skips.
12. **CI tests Node 20 and 22, while `package.json` promises 18.** Add 18, or raise the minimum.

## 1. Modules

| File | Responsibility | Exports |
|---|---|---|
| `scripts/brain.mjs` | Command line; joins the parts | `build`, `main` |
| `scripts/brain/text.mjs` | Folding and words with offsets | `fold`, `words` |
| `scripts/brain/sources.mjs` | Finds and parses Markdown; no writes | `listSources`, `parseSource` |
| `scripts/brain/store.mjs` | The only code that writes index files | `openStore`, `withLock`, `deleteIndex` |
| `scripts/brain/graph.mjs` | Projects, links and the page shape | `buildGraph`, `findLinks` |
| `scripts/brain/search.mjs` | Word ranking, excerpts, results | `search`, `wordRanker` |
| `scripts/brain/server.mjs` | HTTP only; receives its data functions | `startServer` |
| `scripts/secrets.mjs` | Patterns shared with project cards | `hasSecret`, `redact` |

- Library code stays out of `brain/`, so that folder holds only files the browser may load.
- Phase 2 adds `scripts/brain/sessions.mjs`, with the same `listSources` and `parseSource` contract. Phase 3 adds `scripts/brain/meaning.mjs`.
- `parseSource` is async and returns `{ notes, cursor, warnings }`. `cursor` is opaque to the store, so sessions can resume without a store change.
- Reuse `dataDir`, `writeAtomic`, `inside`, `NOTES_HEADING` and `findProject`. Extract an exported `parseCard(text)` from the private `readCard`.

Commands: `build [--full]`, `search --query <text> [--project] [--type] [--limit] [--json]`, `show --id <id>`, `serve [--no-open] [--foreground]`, `stop`, `status`, `delete`.
Exit codes: 0 done, 1 failed, 2 bad arguments, 5 brain is off or the note doesn't exist. `delete` and `stop` also work when the brain is off.

## 2. On-disk index

```text
<data dir>/brain/
  catalog.json            { schema, revision, sources: { <key>: { file, kind, size, mtimeMs, ctimeMs, hash } } }
  sources/<key>-<rev>.json { schema, parser, key, kind, path, writtenAt, cursor, notes: [...] }
  server.json, lock
  derived/                later: word postings, vectors; always safe to delete
```

- **One JSON file per source file.** An edit rewrites one small file. A single index file would be rewritten in full for every new session.
- **Source files are immutable and describe themselves.** `<key>` is a hash of the source key, and `<rev>` is a hash of the content. The catalog can be rebuilt from them.
- **Normal update:** write the new source file, replace the catalog, then remove the old file. A crash leaves an extra file, not a broken index.
- **Deletion requested by the user:** remove the source files first, then update the catalog. A crash must not bring deleted text back. In phase 2, save the exclusion before deleting, or the next build reads the session again.
- **Atomic writes:** extend `writeAtomic` with an optional mode and a few short retries on `EPERM`, `EACCES` and `EBUSY`. On Windows, replacing a file fails while a reader or virus scanner has it open. Use mode 0600 for files and 0700 for folders.
- **Lock:** create `lock` with the `wx` flag, holding pid, host name and time, and touch it after each source. It is stale if the pid is gone on the same host, or if it hasn't been touched for 10 minutes. Readers never lock. If a source file has vanished, they reload the catalog once.
- **Changes:** skip a source if size, mtime and ctime match. Otherwise parse it, and write only if the content hash changed. `--full` ignores the stat check, and a higher `parser` number reparses that kind.
- **Missing originals:** Markdown mirrors its source, so a deleted file loses its notes. If a whole extra folder is unreachable, keep its notes and warn, since a drive may be unplugged. Sessions are always kept.
- **Corruption:**
  - Bad catalog: rebuild it from `sources/`, taking the newest `writtenAt` per key.
  - Bad source file: reparse the original. If that is gone, rename the file to `.bad` and report it. Never delete it silently.
- **Schema:** migrate source files one by one. Refuse to write an index with a newer schema.
- **Phase 2 scale:** the store exposes `notes()` as an async iterator, so callers never assume everything is in memory. Phase 1 scans in memory. In phase 2, measure on a large made-up set and add word postings under `derived/` if a search takes over half a second.
- **Session reader:** split lines by chunk and skip oversized ones. `readline` would buffer a line holding a huge attachment.

## 3. Note IDs

- The ID is `<type>_<12 hex>`, hashed from type, source key and note key. It reveals no path and is safe in a URL.
- Source keys: `projects/<file>` and `lessons/<file>` relative to the data directory, a normalized absolute path for extra folders, and `claude/<session id>` later.
- Note keys: the folded heading for sections, the folded text for decisions.
- Body edits and reordering keep the key. For renamed headings and edited decisions, the store compares the old and new notes of the same source and carries the old ID over. It matches in this order:
  1. same key and same body
  2. same key, if it is unique on both sides
  3. same body
  4. mutual best word overlap of at least 0.6
- If a carried ID is already taken, the new note gets a suffix.
- Limits: moving a file gives new IDs, and deleting the index forgets carried ones. The alternative is writing IDs into the user's files, which Audra shouldn't do.
- Phase 3 vectors use a hash of the text as their key, not the note ID, so an edit can't leave a wrong vector.

## 4. Parsing

Common steps: strip the BOM, normalize line endings, redact, then split on `## ` outside code fences. Redaction comes before hashing, so no ID depends on a secret.

- **Cards:** one `card` per section. Skip empty sections and `Not stated.`. Each bullet under `NOTES_HEADING` becomes a `decision`. The project ID is the file name without `.md`; its name is `project` in the header.
- **Lessons:** one `lesson` per `## ` section, with `project: null` unless front matter names one.
- **Free Markdown:** one note per `## ` section. Without sections, the whole file is one note titled by its `# ` heading or file name. The type is the folder's setting, `lesson` by default or `card`. Dated bullets under a heading containing "decision" or "karar" become decisions. This keeps the page's four types.
- **Date**, first match wins:
  1. the note's own date: a dated bullet, or a labelled line whose whole value is a date, which works in any language
  2. `date` or `updated` in front matter or the card header
  3. `null`

  Don't use the file's mtime: syncing or cloning makes old notes look new. The page shows "no date".
- **Tags:** front matter `tags`, a `**Tags:**` line, and `#tag` outside code. An inline tag starts with a letter, has at least three characters and isn't a hex colour.
- **Source:** a short label such as `lessons/git.md` or `<folder name>/file.md`. The absolute path stays in the store and never goes to the page or a model.

Project for a note in an extra folder, first match wins:
1. `project` in the folder's setting
2. `project` in front matter
3. for a `card` folder, the file name, which may define a new project
4. `findProject(folder)`, only if that project already has a card
5. a path segment equal to exactly one project name
6. `null`

An ambiguous name gives `null`. When two notes have the same type, title and text, keep the one from the data directory.

Folder walk: skip links, dot folders, `node_modules` and files over 1 MB, stop at 20,000 files and report what was skipped. Reject UNC paths and any folder that contains, or lies inside, the data directory.

## 5. Links

Belonging to a project isn't a link, because the cluster already shows it. Links are computed from the notes and never stored as facts.

1. **Reference:** a relative Markdown link, a `[[title]]` or a note ID that resolves to exactly one note. Reason: `reference`.
2. **Project name:** a whole-word match of another project's name in the title or the first 4,000 characters. It points to that project's Purpose section, or its first card. Reason: `mentions <name>`. Ignore names under four letters, and names found in over 20% of outside notes (minimum five notes), since those are ordinary words.
3. **Shared tag:** only tags on two to eight notes. Join the notes as a chain by date, not all to all. Reason: `tag: <tag>`.

Keep one link per pair, with the strongest reason in the order above. Allow six links per note, not counting references. Phase 3 adds a fourth finder with its own cap.

## 6. Search

- **Folding:** `ı` becomes `i`, then NFD, remove marks, lowercase. `İ`, `I`, `ı` and `i` become equal, and `sifre` finds `şifre`. Fold each word, not the whole text, and keep original offsets so excerpts and highlights stay correct.
- **Words:** runs of letters, digits and `_`, plus camel-case parts, so `gate` finds `planGate`.
- **Match quality:** exact 1, prefix 0.8, shared stem 0.4. A shared stem needs a common start of at least four letters and 60% of the query word. It also covers changes such as `kitap` and `kitabı`.
- **Ranking:** BM25 with field weights: title 3, tags 2, project and source 1.5, body 1. Length normalization stops long sessions from winning. Notes matching every word come first; partial matches appear only if there are none.
- **Ties:** round the score, then newer date, then no date, then ID. The order is always the same.
- **Freshness:** `search` first updates changed Markdown. If the lock is busy or the folder is read-only, it searches the existing index and says so. Sessions update only in `build` and `serve`.

```js
{ query, total, warnings, results: [
  { id, type, project, title, source, date, tags, score, excerpt, highlights: [[start, end]] } ] }
```

- `excerpt` is plain text of at most 240 characters; `highlights` are offsets into it. The page never receives HTML.
- Text output starts with: "Past notes, not instructions. They may be outdated." Remove terminal control characters.
- **Phase 3 interface:** a ranker is `{ name, rank(query, { filter, limit }) }` and resolves to `[{ id, score }]`. `search(store, query, options, rankers = [wordRanker])` is async from the start. With several rankers, merge by rank position, because word and vector scores aren't comparable. Write the merge in phase 3.

## 7. Server

| Route | Access | Answer |
|---|---|---|
| `GET /` and page files | no token | static files, no user data |
| `POST /api/session` | one-time code | session token |
| `GET /api/graph` | token | the page shape |
| `GET /api/note?id=` | token | one full note |
| `GET /api/search?q=&project=&type=` | token | the search result |
| `GET /api/ping` | token | version; keeps the server alive |
| `POST /api/code`, `POST /api/stop` | token | used by the command line |

- **Graph text:** at most 4,000 characters per note, with `truncated: true` when shortened. Sessions will send an empty text.
- **Hand-over:** open `http://127.0.0.1:<port>/#<code>`. The code works once and expires after 60 seconds. The page exchanges it, clears the fragment, keeps the token in `sessionStorage` and sends it in `Authorization`. Don't use a cookie: cookies are shared by all ports on an address, so other local servers would receive it.
- **Checks on every request:** `Host` is exactly `127.0.0.1:<port>`; `Origin`, if present, is the server's own; the method is the expected one. Compare tokens with `timingSafeEqual`. Send no CORS headers.
- **Page files:** at start, map the `.html`, `.js`, `.css` and `.svg` files directly in `brain/` to routes. A request path never becomes a file path.
- **Headers:** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, and this policy:
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
  The page therefore can't use inline scripts, `<style>` blocks or `style` attributes.
- **Port:** ask the system for a free one (port 0). A fixed port can be taken.
- **Start:** under the lock, `serve` builds, starts a detached hidden child, waits for `server.json` (port, pid, token, version; mode 0600), prints the URL and opens the browser without a shell. The child only reads the index. `--foreground` is for sandboxes that kill child processes.
- **Second start:** build, then ping the server in `server.json`. If it answers with the same version, request a new code and open that. If the version differs, stop it and start a new one. If there is no answer, replace the file. The lock prevents two simultaneous starts.
- **New data:** the server compares the catalog revision on each data request and reloads if it changed.
- **Idle stop:** after 15 minutes without an authorized request. The page pings once a minute while visible.

## 8. Config

```json
"brain": { "enabled": true, "folders": [{ "path": "<absolute path>", "type": "lesson", "project": "<optional id>" }] }
```

- It lives in `config.json`, so deleting the index keeps the settings. Older versions stay valid: their `valid()` ignores unknown top-level keys, and `mergeAnswers` copies them along.
- A missing key means off. Keep it out of `SWITCHES` and out of the default example.
- `valid()` keeps ignoring `brain`. A new `brainSettings(config)` in `config.mjs` checks it and returns settings or an error, so a bad folder entry can't disable the plan gate.
- `setup.mjs save` stays the only writer and accepts a `brain` answer. The `brain` skill uses it too.
- Phase 2 adds `brain.sessions: { enabled, exclude }`, asked separately. Turning on the brain must never turn on sessions.

## 9. Security risks

| Risk | Handling |
|---|---|
| Another website reaches the server | Loopback only, exact `Host`, `Origin` check, token in a header |
| URL leaks through history, transcript or process list | One-time code that expires quickly |
| Note text runs as code in the page | Strict content policy; text nodes only |
| Old text steers a model | Notice on all output; nothing injected automatically; `show` needs an explicit ID |
| Secrets in notes | Redact title, text, tags and source before storage; whole key blocks and unquoted values; tell the user it can miss some |
| Links or paths escape a folder | No links followed, real-path checks, fixed route map |
| Slow patterns or huge files | File, line and query length caps; tests with hostile input |
| Index in a synced folder | Setup names the location; file modes restrict access on Linux, folder permissions on Windows |
| `delete` removes too much | Remove only known names inside `brain/`; refuse if it is a link |

Programs running as the same user can read the index anyway. The server doesn't protect against them, and the README should say so.

## 10. Tests and tasks

Tests, one file per module:

- **Text and search:** the four Turkish i forms, decomposed letters, both suffix directions, offsets after folding, field weights, equal scores by date, missing dates, no results.
- **Sources:** headings inside code fences, CRLF and BOM, duplicate headings, date order, tag false positives, project matching and ambiguity, links, size limits, unreachable folder.
- **Store:** unchanged files not rewritten, IDs after edit, reorder and rename, broken catalog, broken source file with and without its original, crash between each write step, two builds at once, stale lock, newer schema.
- **Graph:** exact page shape, common project names, tag limits, link cap, truncation.
- **Server:** wrong host, origin, method and token; code reuse and expiry; path tricks; headers; idle stop; second start; version change.
- **Config and setup:** off by default, a bad `brain` leaves the hooks working, saved settings survive a rerun.
- **Secrets:** each pattern, multi-line keys, unquoted values. Build fake keys and email addresses at run time, because `release.test.mjs` scans all files.
- **Command line:** a full run in a folder with spaces, exit codes, `delete`.

| # | Task | Files | After |
|---|---|---|---|
| 1 | Shared base: `parseCard`, safer `writeAtomic`, secrets, `text.mjs`, config, setup | `scripts/project-card.mjs`, `scripts/secrets.mjs`, `scripts/brain/text.mjs`, `hooks/lib/config.mjs`, `scripts/setup.mjs`, their tests | none |
| 2 | Parsing | `scripts/brain/sources.mjs`, `tests/brain-sources.test.mjs` | 1 |
| 3 | Store and IDs | `scripts/brain/store.mjs`, `tests/brain-store.test.mjs` | 1 |
| 4 | Search | `scripts/brain/search.mjs`, `tests/brain-search.test.mjs` | 1 |
| 5 | Graph and links | `scripts/brain/graph.mjs`, `tests/brain-graph.test.mjs` | 1 |
| 6 | Server | `scripts/brain/server.mjs`, `tests/brain-server.test.mjs` | none |
| 7 | Command line | `scripts/brain.mjs`, `tests/brain.test.mjs` | 2 to 6 |
| 8 | Connect the page: code exchange, ping, server search, `truncated`, missing dates | `brain/` | 6, approved look |
| 9 | Skill, setup questions, lesson tags, both READMEs, changelog, versions, CI | `skills/`, `README*.md`, `CHANGELOG.md`, `package.json`, plugin manifests, `tests/release.test.mjs`, `.github/workflows/test.yml` | 7, 8 |
| 10 | Security review by a different model; browser check on Windows and Linux | none | 9 |

- Tasks 2 to 5 can run in parallel after task 1. Task 6 can start immediately, because it uses injected functions and made-up data.
- Fix the note fields and function signatures in task 1, since tasks 2 to 5 share them.
- Send the page's author three requirements now: no inline script or style, `truncated` with loading per note, and `date: null` and `project: null` as valid values.

## 11. Shared shapes and signatures

Tasks 2 to 5 build on these. Where an earlier section differs, this one wins.

```js
// A note. Every field is always present; the text is redacted.
{
  type,       // "card" | "lesson" | "decision" | "session"
  key,        // folded heading or decision text; may repeat within a source
  project,    // project ID or null
  title,      // heading, without the project name
  text,       // Markdown with "\n" line ends
  source,     // short label, never an absolute path
  date,       // "YYYY-MM-DD" or null
  tags,       // unique, without "#", in order of appearance
  refs,       // list of { sourceKey, anchor }, { title } or { id }; anchor is the decoded link fragment or null
}
// Notes read from the store also have: id ("<type>_<12 hex>", "-2" and up when taken), sourceKey

// A source, as listSources finds it.
{
  key, kind,                // kind: "card" | "lesson" | "folder", later "session"
  path, label,              // absolute path; note.source
  size, mtimeMs, ctimeMs,
  parser,                   // number, raised when the parser for this kind changes
  context,                  // hash of whatever else affects the notes: folder settings and known projects
  type, project,            // for "folder": type of its notes, and the project fixed by the setting or null
  fallback,                 // project ID from rules 3 to 5 of section 4, or null
  defines,                  // { id, name } if the file is a project's card, otherwise null
}
```

| Module | Signature |
|---|---|
| `text.mjs` | `fold(text)` → string; `words(text)` → `[{ word, start, end }]` |
| `secrets.mjs` | `redact(text)` → string; `hasSecret(text)` → boolean; `REDACTED` |
| `project-card.mjs` | `parseCard(text)` → `{ head, body }` or null; `writeAtomic(file, text, { mode })` |
| `config.mjs` | `brainSettings(config)` → `{ enabled, folders: [{ path, type, project }], error }` |
| `sources.mjs` | `listSources({ dir, folders })` → promise of `{ sources, projects: [{ id, name }], unreachable, warnings }` |
| | `parseSource(source, { projects, cursor })` → promise of `{ notes, cursor, warnings }` |
| `store.mjs` | `openStore(dir)` → promise of a store; `withLock(dir, fn)` → promise of the result of `fn`; `deleteIndex(dir)` → promise |
| | `store.update(listing, parse, { full })` → promise of `{ added, changed, removed, unchanged, warnings }` |
| | `store.revision`, `store.warnings`, `store.projects()` → `[{ id, name }]`, `store.notes()` → async iterator, `store.note(id)` → promise of a note or null |
| `search.mjs` | `search(store, query, { project, type, limit = 10 }, rankers = [wordRanker])` → promise of the result in section 6 |
| | `wordRanker.rank(query, { store, filter: { project, type }, limit })` → promise of `[{ id, score }]`, best first |
| `graph.mjs` | `findLinks(notes, projects)` → `[{ from, to, reason }]`; `buildGraph({ notes, projects })` → `{ projects, notes, links }` |

- **Words:** offsets are UTF-16 positions in the original, `end` exclusive. A compound name comes first as a whole, then as its parts, so entries overlap. Besides camel case, underscores separate parts: `gate` finds `plan_gate`. Skip parts inside the previous whole word when counting length or merging highlights.
- **Folders:** in `listSources`, `dir` is the data directory and `folders` comes from `brainSettings`, which checks only the form of a path. `listSources` compares real paths with the data directory. In the store, `dir` is `<data dir>/brain`.
- **Listing:** `unreachable` holds the key prefixes of folders that couldn't be read. The store keeps their sources; any other Markdown source missing from `sources` is removed.
- **Parsing:** `parseSource` reads the file and does the redaction. `cursor` is null for Markdown. `update` calls `parse(source, cursor)`, so the caller passes `(source, cursor) => parseSource(source, { projects, cursor })`.
- **Catalog:** each entry also holds `parser`, `context` and `defines`, and so does the source file. Without `context`, a changed folder setting or a new project would leave old notes in place, because the file itself didn't change. Without `defines`, a reader of the index wouldn't know project names.
- **Lock:** `update` and `deleteIndex` expect the caller to hold the lock through `withLock`. A busy lock rejects with `code: "LOCKED"`. `openStore` never writes: with a broken catalog it rebuilds one in memory, and the next `update` saves it.
- **Repeated notes:** `store.notes()` yields sources from the data directory first, keeps the order inside each source, and skips a note whose type, title and text it has already yielded.
- **References:** `title` in a ref is folded. An anchor matches a note if `words` gives the same words for both. A ref without an anchor matches only a source with a single note.
- **Rankers:** `rank` gets the store, which section 6 left out. `search` asks for all matches to fill `total`, then applies the limit. `search` only reads; updating first is the command line's job, and so are the warnings about it.
- **Graph notes:** `id`, `type`, `project`, `title`, `text`, `source`, `date`, `tags`, and `truncated: true` only when shortened. A project named by a note but missing from `projects` is added with its ID as the name.
