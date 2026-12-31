# Audra

[Türkçe](README.tr.md)

Audra helps Claude Code, Codex and Antigravity plan a job, choose a model for each task and look up past fixes when work stalls.

A quick file search and a security review need different levels of attention. Audra makes those choices explicit and keeps useful fixes close at hand without loading a notebook into every conversation.

## Install

You need Claude Code, Codex or Antigravity, and Node.js 18 or newer on your PATH. There are no package dependencies. Project cards also need Git 2.31 or newer.

**On Windows**, consider Developer Mode before you start. It lets programs create symbolic links without administrator rights, which some Git projects and developer tools need. Audra works without it. To turn it on, open Settings, search for "Developer settings" and switch on Developer Mode. It loosens a Windows safeguard, so the choice is yours. Audra only tells you whether it's on.

### Claude Code

Run these commands in Claude Code.

```text
/plugin marketplace add audrq/audra
/plugin install audra@audra
/audra:setup
```

If the skill hasn't appeared yet, run `/reload-plugins` and try setup again.

### Codex

Run these commands in your terminal. Then start a new Codex session and ask it to run the Audra setup skill.

```sh
codex plugin marketplace add audrq/audra
codex plugin add audra@audra
```

### Antigravity

Clone the repository and install that folder. Then start a new session and ask it to run the Audra setup skill.

```sh
git clone https://github.com/audrq/audra
agy plugin install ./audra
```

## Setup

Setup checks CLI versions and, on Windows, Developer Mode. Then it asks one step at a time.

1. **App.** Claude Code, Codex or Antigravity.
2. **Way of working.** With `single`, the session does all the work itself. With `subagents`, work goes to subagents and your other tools.
3. **Memberships.** Which of Claude, Codex, Antigravity (Gemini) and Command Code you have. The app you're setting up is always on.
4. **Advisor.** Claude, Codex or Gemini. The advisor reviews the plan and does the final check.
5. **Checks.** Claude Code only. The six checks below.

In `subagents` mode, setup also writes a worker table that shows which of your tools suits each kind of work. Each app keeps its own way of working and advisor. The tool list, project cards and lessons are shared. Setup leaves `CLAUDE.md` and `settings.json` alone. Run it again to change any choice.

The advisor doesn't have to be the app you work in. If you use Codex with Claude as advisor, Codex asks a suitable Claude model to review larger plans and results. The advisor only gives advice, and small jobs skip it.

## What changes

- [`/audra:setup`](skills/setup/SKILL.md) saves your choices. Run it again to change them or turn off any check.
- [`/audra:plan`](skills/plan/SKILL.md) clarifies the goal, lays out the work, chooses models and effort, asks the advisor about larger work and has the main session verify the result.
- [`/audra:introduce`](skills/introduce/SKILL.md) reads a project once and saves a project card. Workers read it before they change the project.
- [`/audra:lessons`](skills/lessons/SKILL.md) searches your own notes when you're stuck and records verified fixes. The notebook starts empty.

In Codex and Antigravity, ask for these skills by name.

All six hook checks are optional and stay silent until there's a valid configuration. They work only in Claude Code. In Codex and Antigravity the skills guide the same steps, but nothing blocks a call.

| Check | When it acts |
|---|---|
| Plan gate | Blocks delegation to agents or supported CLIs until the plan skill runs. Run it again after context compaction. |
| Agent model | Requires an explicit model, blocks forks, and blocks Sonnet and Haiku above medium effort. Both agent checks exempt web-fetch and claude-code-guide. |
| Lessons reminder | Suggests a lookup after two failures with the same program or similar error, or four runs of the same shell command, within 30 minutes. |
| Title reminder | Asks Claude to name the session and check the title every 25 prompts once it detects a rename. Tells Claude to leave titles you chose alone. |
| Project cards | In a Git project, blocks writing agents and Codex, Antigravity, Command Code or `claude -p` calls until the project has a card and the task includes it. Read-only agents and Codex read-only, review and resume runs pass. The other CLIs need the card even for a review. |
| Quota check | Blocks delegation to agents or supported CLIs until `scripts/quota.mjs` has run on its own in the last 30 minutes. Exempts `web-fetch`, `claude-code-guide` and `statusline-setup`. |

The title reminder works only in Claude apps where the transcript mentions `set_session_title`. If you're upgrading from 0.1.0, run `/audra:setup` again to enable it. The same applies to project cards when upgrading from 0.2 and to quota check when upgrading from 0.3. Settings from 0.5 keep working. Run setup again for the way of working and the advisor.

Use one tool alone or combine [Claude](skills/plan/references/claude-cli.md), [Codex](skills/plan/references/codex.md), [Antigravity](skills/plan/references/agy.md) and [Command Code](skills/plan/references/commandcode.md). If a tool you choose isn't found, setup shows its official install command and asks whether to install it or leave it off. It never installs anything without your yes, and you sign in yourself.

## Project cards

A card covers the project's purpose, layout, style, rules, test commands and what to leave alone, followed by your own decisions and lessons. Refreshing a card keeps that last part. A card is stale after more than 100 commits or a change to `CLAUDE.md`, `AGENTS.md` or `GEMINI.md`.

Cards stay on your computer. Audra never writes them into your project. A card attached to a task goes to whichever model runs it, including external providers.

## Data and privacy

Audra keeps `config.json`, `workers-*.md`, `lessons/*.md` and `projects/*.md` in `~/.claude/audra/`, whichever app you use. With `CLAUDE_CONFIG_DIR` set, it uses the `audra/` folder there. `AUDRA_HOME` overrides both.

Reminders and the quota check use the `audra/` folder in the system temp directory unless you set `AUDRA_STATE`. The lessons reminder stores timestamps and hashes of commands or failures. The title reminder stores prompt counts and hashes of session and rename IDs. It never saves prompt text. The quota check stores only a timestamp per hashed session ID, and `scripts/quota.mjs` drops account details and session content from its output.

Audra has no telemetry. Its hooks run locally. External CLIs send your code, prompts and uploaded files to their providers. Keep secrets and personal details out of lessons and cards.

## Update or uninstall

For Claude Code, run the appropriate [command](https://code.claude.com/docs/en/plugins/install) in your terminal.

```sh
claude plugin update audra@audra
claude plugin uninstall audra@audra
```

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

Your config, lessons and cards survive updates and uninstall. Remove the data directory separately if you no longer need them.

## Limits and credits

Audra is a young project, tested on Windows so far. Shell detection can miss unusual commands. The hooks are workflow aids and cannot enforce security boundaries.

[Superpowers](https://github.com/obra/superpowers) inspired the clarification and debugging habits. [delegate-skills](https://github.com/amElnagdy/delegate-skills) inspired the delegation workflow.

[MIT license](LICENSE)
