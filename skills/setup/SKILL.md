---
name: setup
description: Use only when the user runs /audra:setup or explicitly asks to set up Audra or change its settings in Claude Code, Codex, Antigravity, Cursor, GitHub Copilot CLI, OpenCode or another app that reads Agent Skills.
---

# Set up Audra

Reply in the user's language. Leave `CLAUDE.md` and `settings.json` alone. Never install a tool without the user's yes. Never sign in or change a Windows setting for them.

The script is `${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs`. If that path doesn't resolve, use `../../scripts/setup.mjs` relative to this skill's folder.

## Before the questions

1. Read `config.json` in the data directory if it exists. That's `AUDRA_HOME` if set, otherwise `<CLAUDE_CONFIG_DIR>/audra`, falling back to `~/.claude/audra`. Current choices are the defaults. A missing `titleReminder`, `projectCards` or `quotaCheck` is off. A missing `tools.claude` means on.
2. Run `node "<script>" check`. It prints the platform, the Developer Mode state and each tool's version. `null` means the tool wasn't found, and `install` holds the official install command for each of those. A version doesn't prove sign-in, so report found tools as "installed, sign-in not verified".
3. On Windows, give the **Developer Mode notice** before any question. Say whether it's on, off or unknown. It lets programs create symbolic links without administrator rights, which some Git projects and developer tools need. Audra works without it. If it's off, give the path: open Settings, search for "Developer settings" and turn on Developer Mode. Mention that it loosens a Windows safeguard, so the choice is theirs. Continue either way.

## Questions

Ask one step at a time with the app's question tool, or as a short numbered list if there is none. Recommend an option in each step and skip what the user has already answered.

1. **App.** Is Audra being set up in Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`), Cursor, also called Grok Build (`cursor`), GitHub Copilot CLI (`copilot`), OpenCode (`opencode`) or another app (`other`)? Recommend the app this session runs in.
2. **Way of working.** With `single`, the session does all the work itself. It's simple and uses one tool's capacity. With `subagents`, work goes to subagents and the other enabled tools. It suits larger work and spreads the load.
3. **Memberships.** Which of Claude, Codex, Antigravity (Gemini) and Command Code does the user have? Claude Code, Codex or Antigravity is always on when it's the chosen app. The other apps aren't memberships, so never add them to `tools`. Explain that the other tools receive the code and prompts sent to them. The apps share this list, so a tool stays on while another app's entry needs it. To drop a membership whose app has its own entry, ask the user before removing that entry, then list the app in `removeHosts`. If another app uses the tool as its advisor, change the advisor in that app first or remove its entry too.

   Before the next step, handle each chosen tool whose version is `null`, except the current app if it's one of these tools, which stays on because its desktop app can run without the CLI. Never enable such a tool silently. Say it wasn't found, show its command from `install` and ask: install it now, or leave it off for now?
   - **Install now:** run that exact command only after an explicit yes for that tool. The Windows `irm` commands need PowerShell. The user may also run it themselves. Then run `check` again. If the tool still isn't found, leave it off, explain that a new terminal or app restart may be needed for PATH and suggest rerunning setup afterwards. The user signs in themselves.
   - **Leave off:** set `tools.<name>` to `false`, so it's in neither the worker table nor the advisor choices. The user can rerun setup after installing it.
   - **Already on in the saved config:** say that the check now fails and ask the same question, with keeping it on as a third option. Don't switch it off without asking.
4. **Advisor.** Who reviews the plan and does the final check: Claude, Codex or Gemini (`agy`)? Offer only the memberships that are on, plus the app's own main session, and recommend the current app. Save the main session as the app's own name, such as `cursor`. Command Code can't be the advisor. The advisor can differ from the app. In Codex with Claude as advisor, the main session asks a suitable Claude model.
5. **Checks.** In Claude Code, offer the six switches together, all recommended on:
   - `planGate`: require the plan skill before delegating, including after compaction.
   - `requireAgentModel`: require an explicit model, block forks, and cap Sonnet and Haiku at medium effort.
   - `lessonsReminder`: suggest checking lessons after repeated failures or commands.
   - `titleReminder`: remind Claude to name the session in apps that support `set_session_title`.
   - `projectCards`: have a project card made at the first work in a Git project, and require it before delegating work that writes there.
   - `quotaCheck`: require checking remaining capacity before delegating.

   If the config has `hosts` but no `hosts.claude` and every switch except `projectCards` is false or missing, those values came from a first setup in another app. Don't use them as defaults. Offer all six as on and send all six answers explicitly. In every other case the saved values are the defaults.

   In any other app, ask only about `projectCards` and recommend it on. There it tells the skills to make a card at the first work in each Git project. The value is shared by all apps. Say that the automatic checks work only in Claude Code and that the skills guide the same steps here. The brain question below applies in every app.
6. **Brain.** Ask whether to turn on the brain. It's off by default and optional, and the user can say no. Explain briefly and honestly:
   - It reads the project cards, the lessons and any extra Markdown folders the user names. It never reads anything else.
   - Everything stays on this computer, and building the index uses no model quota.
   - Text that looks like a password or key is removed before it is stored, but the filter can miss some.
   - The index lies in the Audra data directory. If that folder is synced or backed up, the index goes along, so say so and tell the user not to share it.
   - Programs that run as the same user can read the index. On Windows, if `AUDRA_HOME` is set to a folder outside the user profile, warn that other accounts on the computer may be able to read it there too.
   - Network folders aren't supported, and mapped or synced drives can't be detected reliably.

   If they say yes, ask for extra Markdown folders, which is optional. For each folder ask for an absolute local path, its type (`lesson` or `card`, `lesson` if they don't say) and, if it belongs to one project, that project's ID or name. The folder is read recursively. Skip this question if they have no such folder. Don't add a folder the user didn't name.

   Save it as `"brain": { "enabled": true, "folders": [{ "path": "<absolute path>", "type": "lesson", "project": "<project>" }] }`. `type` and `project` may be left out, and `folders` may be left out when there are none. `brain` accepts only `enabled` and `folders`. A list in `folders` replaces the saved one, so when adding a folder send the saved folders too. To turn the brain off, save `"brain": { "enabled": false }`, which keeps the folders. If the user changes something else, leave `brain` out of the answers so the saved settings stay. If the config already has `brain`, show its state and use it as the default.

   If they turn the brain off, say after saving that the index stays on disk and that a running server may go on for a while. Offer to run `brain.mjs stop` and `brain.mjs delete`, with `node` from the same folder as the setup script. Both work while the brain is off. `delete` removes only the index, and only run it after a yes.

   If they turn it on, tell them how to open it afterwards: `/audra:brain` in Claude Code, or asking for the Audra brain skill by name in other apps.

## Save

Write the answers to a JSON file in a temporary folder, then run `node "<script>" save --host <claude|codex|agy|cursor|copilot|opencode|other> --input "<answers.json>"`. If the app's sandbox blocks writing to the data directory, ask the user for permission.

The answers may hold `mode`, `advisor`, `tools`, `codePreference`, `removeHosts`, `brain` and the six switches. Include only what the user answered, since everything else keeps its saved value. `removeHosts` lists other apps, such as `["codex"]`, whose entry and worker table should go. Turn the tool itself off in `tools`. `codePreference` breaks ties between equally suitable tools. Leave it out unless the user states an order. Never store credentials.

The script validates the answers, keeps existing lessons and the other apps' entries unless you remove them, and writes `config.json`. In `subagents` mode it also writes the worker table, `workers-<host>.md`. Exit code 1 with an invalid existing config means nothing was overwritten. Show the user the problem and let them decide. Exit code 2 means the answers need correcting, for instance a relative or network folder path. A mistake in `brain.folders` isn't saved, so no folder is half added.

A Claude-only setup produces this file:

```json
{
  "version": 1,
  "tools": { "claude": true, "codex": false, "agy": false, "commandcode": false },
  "hosts": { "claude": { "mode": "subagents", "advisor": "claude" } },
  "codePreference": ["claude"],
  "planGate": true,
  "requireAgentModel": true,
  "lessonsReminder": true,
  "titleReminder": true,
  "projectCards": true,
  "quotaCheck": true
}
```

If `projectCards` is on, check the current folder with `project-card.mjs status --cwd "<folder>"`, run with `node` from the same folder as the setup script. If it's a Git project without a card, run [introduce](../introduce/SKILL.md) right away, unless the user has said not to. Tell the user how to do the same in other projects: `/audra:introduce` in Claude Code, or asking for the Audra introduce skill by name in other apps.

Show the saved choices, the config path and, in `subagents` mode, the worker table. Say that running setup again changes any choice: `/audra:setup` in Claude Code, or asking for the Audra setup skill by name in other apps.
