# Changelog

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
