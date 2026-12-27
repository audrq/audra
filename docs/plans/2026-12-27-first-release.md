# Audra 0.1.0: plan

## Goal
A Claude Code plugin anyone can install. Claude plans and reviews; work is routed to the right model at the right
effort, using only the tools the person has; lessons from past failures are kept and consulted only when stuck.

## Decisions
- Repo root is both marketplace and plugin (`source: "./"`). Plugin name `audra`; skills `audra:setup`, `audra:plan`, `audra:lessons`.
- Skills, hooks and code comments in English; Claude answers in the user's language. README in English and Turkish.
- User data lives in `~/.claude/audra/` (`config.json`, `lessons/*.md`), honouring `CLAUDE_CONFIG_DIR`, so it survives plugin updates and uninstall.
- Before setup every hook stays silent. Nobody is blocked by a plugin they have not configured.
- External CLIs (Codex, Antigravity `agy`, Command Code) are optional. Without them the plan uses Claude subagents only.
- No permission bypass flags, no automatic push/merge, no telemetry, no network calls, no dependencies.
- Relay scripts from delegate-skills are not bundled; direct CLI commands are documented and the project is linked.

## Tasks
1. Manifests, licence, CI. Verify: `claude plugin validate . --strict`.
2. Hooks + tests. Verify: `node --test`.
3. Skills and tool references. Verify: links resolve, no personal data.
4. READMEs. Verify: install commands work from a clean config directory.

## Out of scope for 0.1.0
Relay scripts, a UI, project-specific rules, ASCII art skill.
