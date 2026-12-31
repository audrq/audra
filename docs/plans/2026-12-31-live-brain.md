# Live brain and setup in chat (0.11.0)

## Goal

1. The brain starts empty and grows: the first message in a project adds that project's notes.
2. The user can watch it. Searching, finding, opening and adding notes show live in the galaxy.
3. Setup starts by itself in chat at the first message, in plain words anyone understands. No command to type.

The approved look (one large galaxy) stays. No dependencies, no network, no telemetry. Everything stays on the computer.

## Decisions

- **Settings.** `brain` also accepts `grow` and `memories`, both optional booleans, false when missing, so existing setups keep working. Setup turns `grow` on for new brains.
- **grow.** Only sources of joined projects are indexed. Sources without a project join together with the first project. With no joined project the index is empty. Joined projects live in `joined.json` in the index folder. `delete` removes that file too, so the brain starts empty again.
- **Joining.** A `UserPromptSubmit` hook joins the current Git project. It must return fast, so indexing runs in a detached background process. It joins once per project and speaks only then.
- **memories.** With it on, a joined project's Claude Code memory folder (`<folder of transcript_path>/memory`) is read as type `memory`. `MEMORY.md` is only a table of contents, so it's skipped. Off means never read.
- **Live events.** `search`, `show` and `join` tell a running server what they do. They never start a server for this, and a failure or a busy server never slows or breaks the command (at most 300 ms, silent).
- **Opening.** A new command, `live`, brings the server up and prints one line: `ALREADY OPEN` if a page is watching, otherwise `OPEN <one-time address>`. The skill tells the agent to open that address in the app's built-in browser pane when it has one. Without such a pane it isn't opened unasked; the user can ask for `serve`.
- **Setup.** A hook asks Claude to start setup in chat when there is no `config.json`. "Not now" is remembered.
- The Developer Mode notice goes away. Nothing in Audra needs it.

## Contract between the server and the page

- `GET /api/events?after=<seq>` (token needed) answers `{ "last": <seq>, "events": [...] }`. It answers at once if there are newer events, otherwise after at most 25 s with an empty list. Without `after` it answers at once with the current `last` and no events. If `after` is older than what is kept or higher than `last`, it answers with `"reset": true`, and the page loads the graph again.
- `POST /api/event` (token needed) adds an event. The server checks it, gives it a `seq` and keeps the last 100.
- Events:
  - `{ seq, kind: "search", query, results: [note IDs, best first, at most 20], total }`
  - `{ seq, kind: "show", id }`
  - `{ seq, kind: "grow", project: <name or null>, added: [note IDs, at most 500], total: <notes in the index> }`
- `query` passes through the secret filter and is cut to 200 characters.
- `GET /api/graph` works on an empty index and gives an empty graph.
- A waiting `/api/events` request from a visible page keeps the server alive. The page doesn't ask while it is hidden and catches up when it is shown again.

## Tasks

- [x] **Core.** `scripts/brain.mjs`, `scripts/brain/*`, `hooks/lib/config.mjs`, new `hooks/brain-grow.mjs`, `skills/brain/SKILL.md`, tests, the brain parts of both READMEs.
- [x] **Page.** `brain/*`, its tests, sample data.
- [x] **Setup in chat.** `skills/setup/SKILL.md`, `scripts/setup.mjs`, new `hooks/setup-start.mjs`, tests, the setup parts of both READMEs.
- [x] Merge, `hooks.json`, changelog, version, security review by another model, a try in the real app, release.

## Out of scope

Past chats and meaning search (phases 2 and 3 of the brain plan).
