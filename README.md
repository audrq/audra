# Audra

[Türkçe](README.tr.md)

Audra helps Claude Code, Codex, Antigravity and other coding agents plan a job, choose a model for each task and look up past fixes when work stalls.

A quick file search and a security review need different levels of attention. Audra makes those choices explicit and keeps useful fixes close at hand without loading a notebook into every conversation.

## Install

You need Claude Code, Codex, Antigravity or one of the [other apps](#cursor-grok-build) below, and Node.js 18 or newer on your PATH. There are no package dependencies. Project cards also need Git 2.31 or newer.

### Claude Code

Run these commands in Claude Code.

```text
/plugin marketplace add audrq/audra-skills
/plugin install audra@audra
```

Then just send a message. Setup starts by itself in the chat, in plain words, and takes about two minutes. If you asked for something, it first checks whether to set up now or later. If nothing happens, run `/reload-plugins` and send another message. You can also run `/audra:setup` any time.

### Codex

Run these commands in your terminal. Then start a new Codex session and type "Set up Audra".

```sh
codex plugin marketplace add audrq/audra-skills
codex plugin add audra@audra
```

### Antigravity

Clone the repository and install that folder. Then start a new session and type "Set up Audra".

```sh
git clone https://github.com/audrq/audra-skills audra
agy plugin install ./audra
```

### Cursor (Grok Build)

**Not tried yet.** The steps in this section and the next three come from the vendors' docs or are general advice. None of these apps has been tested with Audra. If you're also using Audra elsewhere, update it there to 0.7.0 first, because older versions can't read a config that names one of these apps.

Clone the repository into the local plugin folder. It has to be a real folder, since a link to a folder elsewhere is skipped.

```sh
git clone https://github.com/audrq/audra-skills "$HOME/.cursor/plugins/local/audra"
```

Then run "Developer: Reload Window" and check **Customize**. Type "Set up Audra", or start setup from `/`. Enterprise admins may block local plugins. The `grok` terminal app also reads Claude Code plugins, so it may pick up an Audra installed there.

### GitHub Copilot CLI

**Not tried yet.** Run these commands in your terminal, then type "Set up Audra" in Copilot.

```sh
copilot plugin marketplace add audrq/audra-skills
copilot plugin install audra@audra
```

### OpenCode

**Not tried yet.** Clone the whole repository.

```sh
git clone https://github.com/audrq/audra-skills "$HOME/audra"
```

Add its skill folder to the `skills` array in `opencode.json`, then type "Set up Audra". Keep the `~`, since relative paths there start from the working directory.

```json
{ "skills": ["~/audra/skills"] }
```

### Other apps that read Agent Skills

**Not tried yet.** Clone the whole repository and point the app at its `skills/` folder. Check the app's docs for how. Don't copy only the skill folders, and don't use `npx skills add`, which does that. The skills need both the `scripts/` and `hooks/` folders next to them.

## Setup

In Claude Code, setup starts by itself at your first message. In other apps, type "Set up Audra". It looks at your app and installed tools, then asks one plain question at a time with a recommendation, and skips what doesn't apply. Say "not now" and it stops offering; write "Set up Audra" when you're ready. Without an answer it asks in three sessions at most. It doesn't ask in non-interactive runs.

1. **Way of working.** With `single`, the session does all the work itself. With `subagents`, work goes to subagents and your other tools.
2. **Memberships.** Which of Claude, Codex, Antigravity (Gemini) and Command Code you have. Claude Code, Codex or Antigravity is always on when you set up there. The other apps aren't memberships.
3. **Advisor.** Claude, Codex, Gemini or the app's own main session. The advisor reviews the plan and does the final check. Working alone skips this and the question above.
4. **Checks.** One question turns on all six checks below in Claude Code, or you pick them one by one. The other apps ask only about project cards.
5. **Brain.** Whether to turn on the [brain](#the-brain). A new one starts empty and adds a project's notes after your first message there. Claude Code also asks separately whether it may read its own memory notes. Every app asks whether the brain may read the documents your project cards name. Extra Markdown folders are optional.

In `subagents` mode, setup also writes a worker table that shows which of your tools suits each kind of work. In the newer apps it also lists the app's own subagents, with models read from the app. Each app keeps its own way of working and advisor. The tool list, project cards and lessons are shared. Setup leaves `CLAUDE.md` and `settings.json` alone. Run it again to change any choice.

The advisor doesn't have to be the app you work in. If you use Codex with Claude as advisor, Codex asks a suitable Claude model to review larger plans and results. The advisor only gives advice, and small jobs skip it.

## What changes

- [`/audra:setup`](skills/setup/SKILL.md) saves your choices. Run it again to change them or turn off any check.
- [`/audra:plan`](skills/plan/SKILL.md) clarifies the goal, lays out the work, chooses models and effort, asks the advisor about larger work and has the main session verify the result. For work with a visible result, it first shows you design options and waits for your approval, unless you told it to proceed without asking.
- [`/audra:introduce`](skills/introduce/SKILL.md) reads a project once and saves a project card. Workers read it before they change the project.
- [`/audra:lessons`](skills/lessons/SKILL.md) searches your own notes when you're stuck and records verified fixes. The notebook starts empty.
- [`/audra:brain`](skills/brain/SKILL.md) opens the brain and searches your past notes. It works only after you turn the brain on in setup.

Outside Claude Code, ask for these skills by name.

The planning skill also names things so you can tell them apart. Tasks show their model and effort, a background command that uses no model is named by what it does, and the session gets a title when the app can set one. Otherwise Audra suggests one at the end. It never replaces a title you chose.

With project cards on, setup introduces the current Git project right away if it has no card.

All six hook checks are optional and stay silent until there's a valid configuration. They work only in Claude Code. In the other apps the skills guide the same steps, but nothing blocks a call.

| Check | When it acts |
|---|---|
| Plan gate | Blocks delegation to agents or supported CLIs until the plan skill runs. Run it again after context compaction. |
| Agent model | Requires an explicit model, blocks forks, and blocks Sonnet and Haiku above medium effort. Both agent checks exempt web-fetch and claude-code-guide. |
| Lessons reminder | Suggests a lookup after two failures with the same program or similar error, or four runs of the same shell command, within 30 minutes. |
| Title reminder | Asks Claude to name the session and check the title every 25 prompts once it detects a rename. Tells Claude to leave titles you chose alone. |
| Project cards | In a Git project without a card, shows you a note and asks Claude to create the card before other work, on the first prompt of a session and every 10th prompt. In a Git project, blocks writing agents and Codex, Antigravity, Command Code or `claude -p` calls until the project has a card and the task includes it. Read-only agents and Codex read-only, review and resume runs pass. The other CLIs need the card even for a review. |
| Quota check | Blocks delegation to agents or supported CLIs until `scripts/quota.mjs` has run on its own in the last 30 minutes. Exempts `web-fetch`, `claude-code-guide` and `statusline-setup`. |

The title reminder works only in Claude apps where the transcript mentions `set_session_title`. If you're upgrading from 0.1.0, run `/audra:setup` again to enable it. The same applies to project cards when upgrading from 0.2 and to quota check when upgrading from 0.3. Settings from 0.5 keep working. Run setup again for the way of working and the advisor.

Use one tool alone or combine [Claude](skills/plan/references/claude-cli.md), [Codex](skills/plan/references/codex.md), [Antigravity](skills/plan/references/agy.md) and [Command Code](skills/plan/references/commandcode.md). If a tool you choose isn't found, setup shows its official install command and asks whether to install it or leave it off. It never installs anything without your yes, and you sign in yourself.

## Project cards

A card covers the project's purpose, how it works, layout, style, rules, test commands and what to leave alone, followed by your own decisions and lessons. Refreshing a card keeps that last part. A card is stale after more than 100 commits or a change to `CLAUDE.md`, `AGENTS.md` or `GEMINI.md`.

Cards stay on your computer. Audra never writes them into your project. A card attached to a task goes to whichever model runs it, including external providers.

## The brain

The brain is a local memory you can see and search. It turns your project cards, lessons and decisions into notes, links them and shows them as one spiral galaxy: each project has its own stretch of an arm in its own colour, general lessons sit in the core, lines show links, a search box lights up matches and a click opens the note. Models search the same notes with `scripts/brain.mjs`, and nothing is added to your messages automatically.

**Turn it on.** The brain is off until you say yes in `/audra:setup` (in other apps, ask for the Audra setup skill). Setup also lets you add extra folders of Markdown notes, each with a type (`lesson` or `card`) and optionally a project. To turn it off, run setup again. The index then stays on disk until you run `delete`, and `stop` ends a server that is still running.

**Watch it grow.** With `grow` on, the brain starts empty. In Claude Code, your first message in a Git project adds that project's cards, lessons and decisions in the background, once per project. Notes that belong to no project come with the first one. In other apps, `join --cwd <folder>` does the same. While the page is open, searches and opened notes light up live, and new notes arrive one by one. A new project card shows up there as soon as it is saved. If the app has a built-in browser pane, the agent opens the page there with `live`. Otherwise nothing opens unless you ask.

**Open it.** Run `/audra:brain` in Claude Code, or ask for the Audra brain skill by name in other apps. It builds the index, starts a small local server and opens the page in your browser. From a terminal, run `node scripts/brain.mjs serve` in the plugin folder. If no page appears, run it with `--no-open` and open the address it prints. That address works once and only for a short time. The commands are `serve`, `live`, `search`, `show`, `join`, `build`, `status`, `stop` and `delete`. Run `node scripts/brain.mjs --help` to see them.

**What it reads.** Cards in `projects/` and lessons in `lessons/` in the Audra data directory, plus the folders you named. With `memories` on, it also reads the notes Claude Code keeps about each joined project in its memory folder. While it's off, that folder is never read and memory notes already in the index aren't shown. With `documents` on, it also reads the [documents your cards name](#project-documents). Only Markdown files are read. Notes are split into one point per lesson, decision, card section or document section. Links come from project names, explicit references and shared tags. Add a `**Tags:**` line to a lesson to link it to others. Every result shows its source and date and newer notes rank first when matches are equal.

<a id="project-documents"></a>**Project documents.** A card can have a "How it works" section, where each point ends with an arrow and the files that explain it: ``- Sync engine: merges offline edits → `docs/sync.md`, `src/sync/` ``. With `documents` on, the brain reads the Markdown files named there, so a search finds what they say and not just the summary. Folders and code are left out. This is off until you say yes in setup. To turn it off, run setup again. The notes are hidden at once and leave the index at the next build.

- Only files inside that project's own repository are read. Absolute paths, `..`, links, files with a second hard link, hidden files and folders, `node_modules` and repositories inside the repository are skipped.
- Files that Git ignores are skipped, so private notes stay out. A file that is already committed or staged is read even if `.gitignore` names it, because Git tracks it. If Git can't tell, nothing is read.
- A project gives at most 30 documents of up to 1 MB each, and a document at most 100 notes.
- The project has to be in the brain. Its main folder is used, not a linked worktree. If you move a project that has a remote address (`origin`), your next message there (or `join`) finds it again, and its notes stay until then. Without one, Audra takes the moved folder for a new project that needs its own card.
- If a project's folder is gone for good, its document notes stay. To remove them, delete the "How it works" section from its card, in `projects/` in the Audra data directory or in your extra folder. They leave at the next search or build.
- Cards in your extra folders of the type `card` count too. The card's header (`project` or `proje`), or else its file name, must match exactly one project in the brain. If the header states an address (`source` or `kaynak`), it must be the repository's own. If two such cards name documents for one project, neither is used.
- If a project also has a card in the Audra data directory, only that one names its documents.
- Cards written before 0.12.0 don't have the section. Refresh them with `/audra:introduce`.

**Privacy.**

- Everything stays on this computer. Building and searching send nothing over the network and use no model quota. If a model reads a note as a search result, that note goes to the model's provider.
- The index lies in `brain/` in the Audra data directory, never in your projects. If that folder is synced or backed up, the index goes with it. Don't share it. `delete` removes the index and the list of joined projects and leaves your cards, lessons and settings alone. That list also holds the folder of each project.
- Programs that run under your user account can read the index, just as they can read your notes. On Windows, keep `AUDRA_HOME` inside your user profile. Elsewhere, other accounts on the computer may be able to read it.
- Text that looks like a password or key is removed before it is stored. The filter can miss some, so keep secrets out of your notes.
- The server listens on `127.0.0.1` only, needs a random one-time code and checks the `Host` header. It stops by itself when it's idle. The browser gets the code through a private file in the index folder, which is removed once the page has opened. Note text is escaped and never shown as HTML.
- Results are marked as past notes, not instructions, and may be outdated. In `search` and `show`, every line from a note starts with `>`, and invisible characters are removed.

**Limits.**

- Node.js 18 or newer is needed.
- A local server runs on `127.0.0.1` only while you use the page.
- Passwords that are only letters, or shorter than four characters, aren't recognised by the filter. In a table, only a value in the cell right after its name is.
- A file gives at most 5,000 notes. If it has more, you get a warning.
- Network folders aren't supported. Mapped or synced drives can't be detected reliably.
- Past chats aren't read yet. The index holds cards, lessons, decisions and, if you turn them on, memories and project documents.
- The search matches words and the start of words, with Turkish letters handled. It doesn't search by meaning.

## Data and privacy

Audra keeps `config.json`, `workers-*.md`, `lessons/*.md`, `projects/*.md` and, when the brain is on, its index in `brain/` in `~/.claude/audra/`, whichever app you use. With `CLAUDE_CONFIG_DIR` set, it uses the `audra/` folder there. `AUDRA_HOME` overrides both. The hooks ignore a relative `AUDRA_HOME`, and setup and the brain don't start by themselves if it lies inside the open project, unless it's also inside your Claude folder. Until setup is done, `setup-state.json` holds whether you chose "not now" and hashes of the sessions where setup was offered. `seen-version.json` holds the last version whose news you have seen.

Reminders and the quota check use the `audra/` folder in the system temp directory unless you set `AUDRA_STATE`. The lessons reminder stores timestamps and hashes of commands or failures. The title reminder stores prompt counts and hashes of session and rename IDs. The card reminder stores a prompt count under a hash of the session and project IDs. Neither saves prompt text. The quota check stores only a timestamp per hashed session ID, and `scripts/quota.mjs` drops account details and session content from its output.

Audra has no telemetry. Its hooks run locally. External CLIs send your code, prompts and uploaded files to their providers. Keep secrets and personal details out of lessons and cards.

## Update or uninstall

For Claude Code, run the appropriate [command](https://code.claude.com/docs/en/plugins/install) in your terminal.

```sh
claude plugin update audra@audra
claude plugin uninstall audra@audra
```

**Automatic updates in Claude Code.** They are off by default for marketplaces that aren't Anthropic's. To turn them on, type `/plugin`, go to the **Marketplaces** tab, select `audra` and turn on auto-update. Claude Code then downloads new versions after a session starts. They load the next time you start Claude Code, or right away with `/reload-plugins`. After an update, your first message shows one line about what is new.

If you installed an earlier version in Codex or Antigravity, update it. Version 0.5 didn't work properly there. Your settings, cards and lessons stay.

To update in Codex, refresh the marketplace and add the plugin again.

```sh
codex plugin marketplace upgrade audra
codex plugin add audra@audra
```

To update in Antigravity, pull the latest version in the folder you cloned, uninstall the old one and install again.

```sh
git -C ./audra pull
agy plugin uninstall audra
agy plugin install ./audra
```

To uninstall in Antigravity, run only the `agy plugin uninstall audra` line. In Codex, use its own plugin manager.

For the apps that haven't been tried, update like this.

- **Cursor (Grok Build):** run `git -C "$HOME/.cursor/plugins/local/audra" pull` and reload the window. To uninstall, delete that folder.
- **GitHub Copilot CLI:** run `copilot plugin update audra`. Check the app's help for uninstalling.
- **OpenCode:** run `git -C "$HOME/audra" pull`. To uninstall, remove the entry from `opencode.json`.
- **Other apps:** pull in the folder you cloned. To uninstall, remove the setting you added.

Your config, lessons and cards survive updates and uninstall. The brain index is rebuilt from them, so it can be deleted any time. Remove the data directory separately if you no longer need them.

## Limits and credits

Audra is a young project, tested on Windows so far. Cursor (Grok Build), GitHub Copilot CLI, OpenCode and other Agent Skills apps haven't been tried. The checks also stay silent if Claude Code inherits the environment variables those apps set. Shell detection can miss unusual commands. The hooks are workflow aids and cannot enforce security boundaries.

[Superpowers](https://github.com/obra/superpowers) inspired the clarification and debugging habits. [delegate-skills](https://github.com/amElnagdy/delegate-skills) inspired the delegation workflow.

[MIT license](LICENSE)
