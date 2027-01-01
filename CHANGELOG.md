# Changelog

## 0.13.0

- You can now watch the brain grow. New notes arrive one by one, about one a second, glide to their place and show their title. The counter goes up with each of them. A project's card comes first. With many notes they follow each other faster, so it never takes much longer than a minute.
- A new project card, or a new note on it, appears in an open brain page right away. Before, a project that joined before its card was written stayed without the card until the next search, and the page didn't show it arrive.
- `join` also picks up new notes of a project that is already in the brain. Any command that finds new notes now shows them in an open page.
- `/audra:introduce` opens the brain's page first, if the brain is on and the app has its own browser pane, so you can watch.
- After an update, your first message in Claude Code shows one line about what is new, once. It needs no network.
- The README and setup now explain how to turn on automatic updates in Claude Code.
- Upgrading? Your settings still work.

## 0.12.1

- Fixed: the brain now also reads the documents named by cards in an extra folder of the type `card`. Before, only cards in the Audra data directory counted. The same limits apply, and a card whose project isn't clear reads nothing.
- Fixed: `search --project` with a project's name found nothing if the project's card lies in an extra folder. The galaxy now shows the name of such a project instead of its ID.
- The header of a card or note may also use the Turkish names `proje` and `kaynak`.

## 0.12.0

- The brain can now read the documents your project cards point to, so a search finds what they say and not just a one-line summary. This is off until you say yes in setup.
- Only Markdown files inside the project's own repository are read, at most 30 per project. Untracked files that Git ignores, hidden folders, links and nested repositories are skipped. Passwords and keys are removed as in all other notes.
- Document notes have their own type, `document`, in the search and in the galaxy. They link to the card.
- Project cards have a new recommended section, "How it works": what each important part does and where it is explained. Older cards keep working without it. Refresh a card with `/audra:introduce` to add it.
- The brain now remembers where each project lies and finds it again after a move. Projects already in the brain get this at your next message there, or with `join`.
- Upgrading? Your settings still work. Run `/audra:setup` to let the brain read documents.

## 0.11.0

- Setup now starts by itself in chat. In Claude Code, the first message after installing brings it up, with no command to type. It asks one plain question at a time, says what it recommends and skips what it can find out itself. "Not now" is remembered. In other apps, write "Set up Audra".
- The brain can now start empty and grow. The first message in a Git project adds that project's notes in the background. Setup suggests this for a new brain; a brain you already use stays as it is unless you agree.
- The brain is live. While its page is open, searches, opened notes and new notes light up as they happen. The new `live` command lets an agent open the page in the app's own browser pane. `join` adds a project by hand, for apps without hooks.
- The brain can read Claude Code's memory notes of the projects in it. This is off until you say yes.
- Setup no longer mentions Windows Developer Mode, because nothing in Audra needs it.
- Upgrading? Your settings still work. Run `/audra:setup` to try the growing brain.

## 0.10.0

- Added the brain: a local memory that shows your project cards, lessons and decisions as a galaxy of linked notes and lets you search them. It is off until you turn it on in setup. Everything stays on your computer, and building the index uses no model quota.
- Added `/audra:brain` and `scripts/brain.mjs` (`serve`, `search`, `show`, `build`, `status`, `stop`, `delete`). `serve` opens a page from a small local server on `127.0.0.1` that stops by itself when idle.
- Setup now asks whether to turn on the brain and which extra Markdown folders to read. Text that looks like a password or key is removed before it is stored, but the filter can miss some. Network folders aren't supported, and past chats aren't read yet.
- Lessons can have an optional `**Tags:**` line. The brain links notes that share a tag.
- Security fix, also for 0.9.0 and earlier versions with project cards: on Windows, a `git.exe` in a project folder could run in place of the real Git when Audra read the project. Audra now starts Git from a safe folder. Other programs it starts are protected from the same problem.
- The filter for passwords and keys, which project cards use too, now knows Turkish endings and capitals, short passwords that hold a digit, names such as `DB_PASS`, table cells, passwords with an `@` in an address and more services' tokens.
- In `search` and `show`, every line from a note starts with `>`, and invisible characters are removed.
- CI now also runs on Node 18, which `package.json` already promised.
- Upgrading? Your settings still work and the brain stays off. Run `/audra:setup` again to turn it on.

## 0.9.0

- Added a project card reminder. With project cards on, a Git project without a card gets a note on the first prompt of a session and every 10th prompt, and Claude is asked to create the card with `/audra:introduce` before other work. It works only in Claude Code.
- Setup now recommends project cards, asks about them in the other apps too and introduces the current project right away when they're on.
- The planning skill now creates a missing card at the first task in a project, also in `single` mode and when nothing is delegated.
- The other apps now follow the project cards setting too, also in `subagents` mode. If you set up one of them earlier, run setup again to turn cards on.

## 0.8.0

- The planning skill now plans a design first for work with a visible result: it sizes the job, designs it as a whole, shows you options and waits for your approval before writing the plan. It skips this for small fixes with no design choice, or when you told it to proceed.

## 0.7.0

- Setup now covers Cursor (Grok Build), GitHub Copilot CLI, OpenCode and other apps that read Agent Skills. None of them has been tried yet. They need no membership, and their worker tables use the app's own subagents plus your enabled tools.
- The automatic checks now also stay silent in Cursor, Grok and Copilot CLI. They still work only in Claude Code.
- The planning skill now names the session, or suggests a title, and names background commands that use no model by what they do.
- Upgrading from 0.5 or 0.6? Your settings still work. Update Audra in every app before setting it up in one of the new ones, because older versions can't read a config that names it.

## 0.6.0

- Audra now installs in Codex and Antigravity as well as Claude Code. All three share the same settings, project cards and lessons. The automatic checks still work only in Claude Code.
- Setup now goes one step at a time: app, way of working, memberships, advisor and checks. On Windows it first says whether Developer Mode is on, and never changes it.
- When a chosen tool isn't found, setup shows its official install command and asks whether to install it or leave it off. It never installs anything without your yes.
- Added two ways of working. In `single` mode the session does everything itself. In `subagents` mode setup writes a worker table that matches your tools.
- Added an advisor that reviews the plan and does the final check. It can be Claude, Codex or Gemini, whichever app you work in.
- Added `scripts/setup.mjs`, which checks the computer, saves the answers without overwriting a broken config and prints the worker table.
- Added a guide for calling Claude Code from the other apps. Claude can now be turned off as a tool, and the quota check then skips it.
- Upgrading from 0.5? Your settings still work. Run `/audra:setup` again for the new choices.
- Installed an earlier version in Codex or Antigravity? Update it, since 0.5 didn't work properly there. In Antigravity, run `agy plugin uninstall audra` first, then install again. Your settings, cards and lessons stay.

## 0.5.0

- Capped Sonnet and Haiku at medium effort: when medium isn't enough, move up a model at a lower effort (for example, Sonnet to Opus at low) instead of raising effort. External models without a stronger sibling in use may still use high. The agent model check now enforces this cap for Agent calls; external CLI calls are guided by `/audra:plan` and are not blocked for effort.
- Updated `/audra:plan` and `/audra:setup` so tool selection picks the best-suited enabled tool first, prefers more remaining quota between equally suitable tools instead of waiting for one tool to run out, and uses `codePreference` only to break ties.
- Removed any fixed concurrency limit in `/audra:plan`: start all ready, non-conflicting tasks right away, hold a task only for dependencies, overlapping files or `LOW` / insufficient quota, queue only heavy builds or test runs if the computer struggles, and avoid splitting work just to raise the worker count.
- Upgrading from 0.4? Your settings still work. If the agent model check is on, the new effort cap applies right away.

## 0.4.0

- Added `scripts/quota.mjs` to check remaining capacity across enabled tools in parallel, with `LOW` markers and `--json` output.
- Added an optional quota check hook that requires running `scripts/quota.mjs` on its own within the last 30 minutes before delegating.
- Updated `/audra:plan` to check remaining capacity before distributing work, skip `LOW` tools in favor of the next suitable enabled tool, and report the earliest reset time when none have capacity left.
- Upgrading from 0.3? Your settings still work. Run `/audra:setup` again to enable the quota check.

## 0.3.0

- Added `/audra:introduce`, which writes a project card that workers read before they change a project. Cards stay in your Audra data directory.
- Added an optional card check that blocks writing delegations until the project has a card and the task includes it.
- The planning skill now shows a task list with the model and effort for each task. Task names use `<task> - <model>, <effort> effort`.
- Upgrading? Your settings still work. Run `/audra:setup` again to enable project cards.

## 0.2.1

- Workers now report only when they finish or get stuck, which saves tokens. They settle minor choices themselves and list them in a short final report.

## 0.2.0

- Added an optional session title reminder for Claude apps that support `set_session_title`.
- Upgrading from 0.1.0? Your settings still work. Run `/audra:setup` again to enable the reminder.

## 0.1.0

- Added guided setup for Claude alone or with Codex, Antigravity and Command Code.
- Added a planning skill and optional checks for delegation and explicit agent models.
- Added a local lessons notebook and reminders after repeated failures or commands.
