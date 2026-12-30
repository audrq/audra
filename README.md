# Audra

[Türkçe](README.tr.md)

Audra helps Claude Code plan a job, choose a model for each task and look up past fixes when work stalls.

A quick file search and a security review need different levels of attention. Audra makes those choices explicit and keeps useful fixes close at hand without loading a notebook into every conversation.

## Install

You need Claude Code and Node.js 18 or newer on your PATH. There are no package dependencies. Project cards also need Git 2.31 or newer. Run these commands in Claude Code.

```text
/plugin marketplace add audrq/audra
/plugin install audra@audra
/audra:setup
```

If the skill hasn't appeared yet, run `/reload-plugins` and try setup again. Setup checks CLI versions and asks in one round which tools to use, which should write code first and which checks to enable. It leaves `CLAUDE.md` and `settings.json` alone.

## What changes

- [`/audra:setup`](skills/setup/SKILL.md) saves your choices. Run it again to change them or turn off any check.
- [`/audra:plan`](skills/plan/SKILL.md) clarifies the goal, lays out the work, chooses models and effort, and leaves the final check to the main session.
- [`/audra:introduce`](skills/introduce/SKILL.md) reads a project once and saves a project card. Workers read it before they change the project.
- [`/audra:lessons`](skills/lessons/SKILL.md) searches your own notes when you're stuck and records verified fixes. The notebook starts empty.

All six hook checks are optional and stay silent until there's a valid configuration.

| Check | When it acts |
|---|---|
| Plan gate | Blocks delegation to agents or supported CLIs until the plan skill runs. Run it again after context compaction. |
| Agent model | Requires an explicit model, blocks forks, and blocks Sonnet and Haiku above medium effort. Both agent checks exempt web-fetch and claude-code-guide. |
| Lessons reminder | Suggests a lookup after two failures with the same program or similar error, or four runs of the same shell command, within 30 minutes. |
| Title reminder | Asks Claude to name the session and check the title every 25 prompts once it detects a rename. Tells Claude to leave titles you chose alone. |
| Project cards | In a Git project, blocks writing agents and Codex, Antigravity, Command Code or `claude -p` calls until the project has a card and the task includes it. Read-only agents and Codex read-only, review and resume runs pass. The other CLIs need the card even for a review. |
| Quota check | Blocks delegation to agents or supported CLIs until `scripts/quota.mjs` has run on its own in the last 30 minutes. Exempts `web-fetch`, `claude-code-guide` and `statusline-setup`. |

The title reminder works only in Claude apps where the transcript mentions `set_session_title`. If you're upgrading from 0.1.0, run `/audra:setup` again to enable it. The same applies to project cards when upgrading from 0.2 and to quota check when upgrading from 0.3.

Use Claude alone or opt into [Codex](skills/plan/references/codex.md), [Antigravity](skills/plan/references/agy.md) or [Command Code](skills/plan/references/commandcode.md). Setup won't install tools or sign you in without asking.

## Project cards

A card covers the project's purpose, layout, style, rules, test commands and what to leave alone, followed by your own decisions and lessons. Refreshing a card keeps that last part. A card is stale after more than 100 commits or a change to `CLAUDE.md`, `AGENTS.md` or `GEMINI.md`.

Cards stay on your computer. Audra never writes them into your project. A card attached to a task goes to whichever model runs it, including external providers.

## Data and privacy

Audra keeps `config.json`, `lessons/*.md` and `projects/*.md` in `~/.claude/audra/`. With `CLAUDE_CONFIG_DIR` set, it uses the `audra/` folder there. `AUDRA_HOME` overrides both.

Reminders and the quota check use the `audra/` folder in the system temp directory unless you set `AUDRA_STATE`. The lessons reminder stores timestamps and hashes of commands or failures. The title reminder stores prompt counts and hashes of session and rename IDs. It never saves prompt text. The quota check stores only a timestamp per hashed session ID, and `scripts/quota.mjs` drops account details and session content from its output.

Audra has no telemetry. Its hooks run locally. External CLIs send your code, prompts and uploaded files to their providers. Keep secrets and personal details out of lessons and cards.

## Update or uninstall

Run the appropriate [Claude Code command](https://code.claude.com/docs/en/plugins/install) in your terminal.

```sh
claude plugin update audra@audra
claude plugin uninstall audra@audra
```

Your config, lessons and cards survive updates and uninstall. Remove the data directory separately if you no longer need them.

## Limits and credits

Audra is a young project, tested on Windows so far. Shell detection can miss unusual commands. The hooks are workflow aids and cannot enforce security boundaries.

[Superpowers](https://github.com/obra/superpowers) inspired the clarification and debugging habits. [delegate-skills](https://github.com/amElnagdy/delegate-skills) inspired the delegation workflow.

[MIT license](LICENSE)
