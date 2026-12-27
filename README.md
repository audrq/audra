# Audra

[Türkçe](README.tr.md)

Audra helps Claude Code plan a job, choose a model for each task and look up past fixes when work stalls.

A quick file search and a security review need different levels of attention. Audra makes those choices explicit and keeps useful fixes close at hand without loading a notebook into every conversation.

## Install

You need Claude Code and Node.js 18 or newer on your PATH. There are no package dependencies. Run these commands in Claude Code.

```text
/plugin marketplace add audrq/audra
/plugin install audra@audra
/audra:setup
```

If the skill hasn't appeared yet, run `/reload-plugins` and try setup again. Setup checks CLI versions and asks in one round which tools to use, which should write code first and which checks to enable. It leaves `CLAUDE.md` and `settings.json` alone.

## What changes

- [`/audra:setup`](skills/setup/SKILL.md) saves your choices. Run it again to change them or turn off any check.
- [`/audra:plan`](skills/plan/SKILL.md) clarifies the goal, lays out the work, chooses models and effort, and leaves the final check to the main session.
- [`/audra:lessons`](skills/lessons/SKILL.md) searches your own notes when you're stuck and records verified fixes. The notebook starts empty.

All four hook checks are optional and stay silent until there's a valid configuration.

| Check | When it acts |
|---|---|
| Plan gate | Blocks delegation to agents or supported CLIs until the plan skill runs. Run it again after context compaction. |
| Agent model | Requires an explicit model and blocks forks. Both agent checks exempt web-fetch and claude-code-guide. |
| Lessons reminder | Suggests a lookup after two failures with the same program or similar error, or four runs of the same shell command, within 30 minutes. |
| Title reminder | Asks Claude to name the session and check the title every 25 prompts once it detects a rename. Tells Claude to leave titles you chose alone. |

The title reminder works only in Claude apps where the transcript mentions `set_session_title`. If you're upgrading from 0.1.0, run `/audra:setup` again to enable it.

Use Claude alone or opt into [Codex](skills/plan/references/codex.md), [Antigravity](skills/plan/references/agy.md) or [Command Code](skills/plan/references/commandcode.md). Setup won't install tools or sign you in without asking.

## Data and privacy

Audra keeps `config.json` and `lessons/*.md` in `~/.claude/audra/`. With `CLAUDE_CONFIG_DIR` set, it uses the `audra/` folder there. `AUDRA_HOME` overrides both.

Reminders use the `audra/` folder in the system temp directory unless you set `AUDRA_STATE`. The lessons reminder stores timestamps and hashes of commands or failures. The title reminder stores prompt counts and hashes of session and rename IDs. It never saves prompt text.

Audra has no telemetry. Its hooks run locally. External CLIs send your code, prompts and uploaded files to their providers. Keep secrets and personal details out of lessons.

## Update or uninstall

Run the appropriate [Claude Code command](https://code.claude.com/docs/en/plugins/install) in your terminal.

```sh
claude plugin update audra@audra
claude plugin uninstall audra@audra
```

Your config and lessons survive updates and uninstall. Remove the data directory separately if you no longer need them.

## Limits and credits

Audra is a young project, tested on Windows so far. Shell detection can miss unusual commands. The hooks are workflow aids and cannot enforce security boundaries.

[Superpowers](https://github.com/obra/superpowers) inspired the clarification and debugging habits. [delegate-skills](https://github.com/amElnagdy/delegate-skills) inspired the delegation workflow.

[MIT license](LICENSE)
