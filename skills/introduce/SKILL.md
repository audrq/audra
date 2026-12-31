---
name: introduce
description: Use when the user runs /audra:introduce or asks to introduce a project to Audra, and when the card reminder, the card gate or the plan skill reports that a Git project has no project card or a stale one.
---

# Introduce a project

Reply in the user's language. A project card is a short description of the project that workers read before they change it. It stays in the Audra data directory, never in the project. Introduce a project once, reuse the card in later sessions and refresh it when it goes stale.

The script is `${CLAUDE_PLUGIN_ROOT}/scripts/project-card.mjs`. If that path doesn't resolve, use `../../scripts/project-card.mjs` relative to this skill's folder.

1. Run `node "<script>" status --cwd "<project>"`. Outside a Git repository there's no card to make, so stop. If the card is `current` and the user didn't ask for a refresh, show its path and stop.
2. Make sure nothing else is writing to the project, including your own workers and background commands. Keep it that way until the card is saved.
3. Run `node "<script>" begin --cwd "<project>"`. It prints the path of a snapshot file in a temporary folder.
4. Start one Agent with `subagent_type: "Explore"` and an explicit `model`, such as `sonnet`. If the plan gate blocks it, run `/audra:plan` first. If the quota check blocks it, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/quota.mjs"` as its own separate command, then retry. In any other app, use its read-only explorer subagent instead, or read the project yourself if it has none. If `hosts.<current app>.mode` in `config.json` is `single`, read the project yourself in this session. Follow the brief below in every case.
5. Write the card text to `draft.md` in the snapshot's folder.
6. Run `node "<script>" save --cwd "<project>" --draft "<draft.md>" --snapshot "<snapshot>" --model <model used>`. Add `--refresh` when replacing a card. Your earlier notes are kept.
7. Give the user the card's path.

If `save` exits with 6, the project changed during the introduction. Stop. Don't revert, delete or stash anything. Tell the user which paths changed and let them decide. For a missing heading or a suspected secret, correct the draft and run `save` again. "How it works" is recommended, not required: `save` only mentions it if it's missing. If the user lets the [brain](../brain/SKILL.md) read documents, it reads the Markdown files named there.

Record a lasting decision or lesson with `node "<script>" note --cwd "<project>" --text "<one line>"`. Keep secrets and personal details out.

## Brief for the explorer

```text
Get to know the project in <project folder> and write its project card.

- Only read. Don't create, change or delete files, don't run commands that change anything, and don't suggest fixes.
- Don't open secret files such as .env, keys, keystores or credential files. Never write a secret or an example of one.
- Return only the card text, at most 150 lines.
- Write "unverified" next to anything you aren't sure of.

Use exactly these headings in this order. Write "Not stated." under a heading with nothing to report.

## Purpose
## How it works
(at most 12 bullets, one per important part: one sentence on what it does, then → and the paths of its document and code
in backticks, relative to the project folder, with forward slashes, such as
- Sync engine: merges offline edits when the connection returns → `docs/sync.md`, `src/sync/`)
## Technology
## Folders
## Code style and example files
(give real paths to files worth copying)
## Project rules
(from CLAUDE.md, AGENTS.md, GEMINI.md, the README and docs, with the source of each rule)
## Project-specific model choices
(only if the project states them)
## Test and build commands
## Do not touch
```
