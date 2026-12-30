---
name: setup
description: Use only when the user runs /audra:setup or explicitly asks to set up Audra or change its settings.
---

# Set up Audra

Reply in the user's language. Leave `CLAUDE.md` and `settings.json` alone.

1. Find the data directory. Use `AUDRA_HOME` if set, otherwise `<CLAUDE_CONFIG_DIR>/audra`, falling back to `~/.claude/audra`. Read any existing `config.json` there. Keep the user's current choices as defaults when changing settings. If an existing config lacks `titleReminder`, `projectCards` or `quotaCheck`, that switch is off. Ask whether to enable it.
2. Check only the version commands below. Report which tools responded. If a command fails, say you couldn't verify it. A version doesn't confirm that the user is signed in. Never install anything or sign in without asking first.

   - `codex --version`
   - `agy --version`
   - `commandcode --version`, falling back to `cmdc --version`

3. Ask the following together in **one round**. Show your recommendations and let the user accept them all at once. Skip questions they've already answered.

   - Which detected tools may Claude use? External CLIs send code and files to their providers. Recommend Claude alone unless the user wants to share work with a provider.
   - Which tool order should break ties between equally suitable tools when writing code? Recommend the user's preferred enabled tool first and Claude last. For Claude alone use `["claude"]`.
   - **Plan gate** (recommended on) — require the plan skill before delegating, including after compaction?
   - **Agent model check** (recommended on) — require an explicit model, block forks that inherit the main model, and cap Sonnet and Haiku at medium effort?
   - **Lessons reminder** (recommended on) — suggest checking local lessons after repeated failures or commands?
   - **Title reminder** (recommended on) — remind Claude to name the session and check the title occasionally in apps that support `set_session_title`?
   - **Project cards** (recommended on) — require a project card before work that writes to a Git project, and keep the card outside the project?
   - **Quota check** (recommended on) — require checking remaining capacity with `scripts/quota.mjs` before delegating to agents or external CLIs?

4. Once the user answers, create the data directory and its `lessons/` subdirectory if missing. Preserve existing lessons. Write UTF-8 JSON to `config.json` in the data directory. Here's the Claude-only example.

```json
{
  "version": 1,
  "tools": { "codex": false, "agy": false, "commandcode": false },
  "codePreference": ["claude"],
  "planGate": true,
  "requireAgentModel": true,
  "lessonsReminder": true,
  "titleReminder": true,
  "projectCards": true,
  "quotaCheck": true
}
```

Use booleans for every switch. List each preferred tool at most once, in tie-breaking order, using only enabled names from `codex`, `agy`, `commandcode` and `claude`. Never store credentials.

5. Read the file back, verify the choices and the lessons directory, then show the path, enabled tools, code order and each switch. Explain that rerunning `/audra:setup` changes these choices. Setting a switch to `false` turns off that check. Setting all six to `false` leaves just the skills. To return to Claude alone, disable all external tools and use `["claude"]`.
