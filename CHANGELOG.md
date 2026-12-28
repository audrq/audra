# Changelog

## 0.2.1

- Workers now report only when they finish or get stuck, which saves tokens. They settle minor choices themselves and list them in a short final report.

## 0.2.0

- Added an optional session title reminder for Claude apps that support `set_session_title`.
- Upgrading from 0.1.0? Your settings still work. Run `/audra:setup` again to enable the reminder.

## 0.1.0

- Added guided setup for Claude alone or with Codex, Antigravity and Command Code.
- Added a planning skill and optional checks for delegation and explicit agent models.
- Added a local lessons notebook and reminders after repeated failures or commands.
