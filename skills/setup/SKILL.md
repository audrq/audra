---
name: setup
description: Set up Audra or change its settings. Use when the user runs /audra:setup, asks in any words to set up Audra (such as "Set up Audra" or "Audra'yı kur") or to change its settings, or when Audra's hook says it isn't set up yet. Works in Claude Code, Codex, Antigravity, Cursor, GitHub Copilot CLI, OpenCode and other apps that read Agent Skills.
---

# Set up Audra

Setup is a short chat that takes about two minutes. Reply in the user's language. Leave `CLAUDE.md` and `settings.json` alone. Never install a tool without the user's yes, and never sign in for them.

The script is `${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs`. If that path doesn't resolve, use `../../scripts/setup.mjs` relative to this skill's folder.

## Not now

If setup started by itself and the user's message asks for something else, first say that setup takes about two minutes and ask: "Shall we set it up now, or later?" If they started setup themselves, don't ask.

On "later" or "not now", run `node "<script>" later`, say in one sentence that they can write "Set up Audra" any time, then do what they originally asked.

## Look first

Don't ask what you can find out or already know.

1. Read `config.json` in the data directory if it exists. That's `AUDRA_HOME` if set, otherwise `<CLAUDE_CONFIG_DIR>/audra`, falling back to `~/.claude/audra`. Current choices are the defaults. A missing `titleReminder`, `projectCards` or `quotaCheck` is off. A missing `tools.claude` means on.
2. Run `node "<script>" check`. It prints the platform and each tool's version. `null` means the tool wasn't found, and `install` holds its official install command. A version doesn't prove sign-in, so call found tools "installed, sign-in not checked".
3. Take the app from the session you run in: Claude Code (`claude`), Codex (`codex`), Antigravity (`agy`), Cursor, also called Grok Build (`cursor`), GitHub Copilot CLI (`copilot`), OpenCode (`opencode`) or another app (`other`). Ask only if you can't tell.

## How to ask

- One question at a time, with the app's question tool, or as a short numbered list if there is none.
- Write for someone who knows nothing about computers. Use everyday words and never say setting names, file names or words such as hook, config or subagent. Product names are fine.
- Each question has one sentence on what it is for, one sentence with your advice and 2 or 3 choices.
- Give a warning only when it applies, inside the question it belongs to.
- Skip what the user has already answered and what an earlier answer makes pointless.

The texts below are examples. Say them in the user's language.

## Questions

### 1. Way of working (`mode`)

> "Should I do everything myself, or share bigger jobs with helpers? Sharing suits larger work, and I recommend it." Choices: share the work / do it alone

Sharing is `subagents`, alone is `single`. With `single`, skip questions 2 and 3, send `advisor` as the app's own name and leave `tools` out.

### 2. Helper tools (`tools`)

> "Which of these do you already have an account for: Claude, Codex, Gemini (Antigravity), Command Code? I can hand them work, which means they receive the code and messages I send them. I suggest only the ones you use." Allow several answers.

Say which ones you found installed. The app you run in is always on if it's Claude Code, Codex or Antigravity, so don't ask about it. The other apps aren't memberships, so never add them to `tools`. All apps share this list, so a tool stays on while another app's entry needs it. To drop a tool whose app has its own entry, ask before removing that entry, then list the app in `removeHosts`. If another app uses the tool for second opinions, change that first or remove its entry too.

Before going on, handle each chosen tool whose version is `null`, except the current app, which stays on because its desktop app can run without the command line tool. Never enable a missing tool silently.

> "I couldn't find Codex on this computer. Shall I install it now with this command, or leave it off for now?"

- **Install now:** show the command from `install` and run exactly that, only after an explicit yes for that tool. The Windows `irm` commands need PowerShell. The user may also run it themselves. Then run `check` again. If the tool still isn't found, leave it off, say that reopening the app may help and that setup can be run again. The user signs in themselves.
- **Leave off:** set `tools.<name>` to `false`, so it's neither a helper nor a reviewer.
- **Already on in the saved settings:** say that it can't be found now and offer a third choice, keeping it on. Don't switch it off without asking.

### 3. Second opinion (`advisor`)

> "Before and after a big job, who should double-check the plan and the result? I suggest this app itself." Choices: this app / one or two of the other tools

Offer only the tools that are on (Claude, Codex, Gemini as `agy`) plus the app itself, saved as the app's own name, such as `cursor`. Command Code can't do this. Skip the question if the app itself is the only choice.

### 4. Automatic checks

In Claude Code, ask one question for all six:

> "I can watch out for common slips, such as starting a big job without a plan. Shall I turn on all the recommended checks?" Choices: yes, all / let me choose one by one

If they choose one by one, ask about each in plain words:

- `planGate`: make a plan before handing work to helpers.
- `requireAgentModel`: always pick which model a helper uses, never hand it the whole chat and keep the smaller models at a moderate effort.
- `lessonsReminder`: after the same thing fails repeatedly, look at past fixes.
- `titleReminder`: give the chat a fitting name, where the app allows it.
- `projectCards`: write a short description of each project once, and use it when helpers change the project.
- `quotaCheck`: see how much usage is left before handing out work.

If the saved values differ from all on, say which are off and offer to keep them as they are. If the config has `hosts` but no `hosts.claude` and every switch except `projectCards` is false or missing, those values came from a first setup in another app. Don't treat them as choices. Offer all six as on and send all six answers explicitly.

In any other app, ask only about `projectCards` and recommend it. The value is shared by all apps. Say that the automatic checks work only in Claude Code, while here Audra's instructions guide the same steps.

### 5. Brain (`brain`)

Ask in every app:

> "Do you want a memory you can look into? It starts empty, adds a project's notes after your first message there, and you can watch it fill in a side panel. It stays on this computer. I recommend it." Choices: yes / no

In the same question, say plainly:

- It reads your project descriptions, your lessons and only the extra note folders you name.
- It stays on this computer and building it uses no model usage. A note that a model finds while searching goes to that model's provider.
- Passwords and keys are removed, but some can slip through.
- It is kept in Audra's folder. If that folder is synced or backed up, the memory goes with it, so don't share it.
- Programs running under your account can read it.
- On Windows, only if `AUDRA_HOME` is outside the user profile: other people's accounts on this computer may be able to read it.

A new brain gets `grow: true`. If the saved config already has `brain`, say whether it's on, use that as the default and don't change `grow` unless the user asks or agrees. If a saved brain without `grow` is being turned on, ask whether to start empty and add one project at a time (recommended) or take in everything at once.

If they say yes, in Claude Code ask separately about its memory notes:

> "Claude Code keeps its own notes about each project. May the memory read them too? They can hold personal details, so say no if unsure." Choices: yes / no

Save the answer as `memories`. Never set it to `true` without a clear yes. Don't ask in other apps.

In every app, if they said yes to the brain, ask about project documents:

> "Your project descriptions can point to documents in the project, such as design notes. May the memory read those too, so that a search finds what they say? I recommend it." Choices: yes / no

Save the answer as `documents`. Never set it to `true` without a clear yes. If the saved brain has no `documents` yet, it's off, so ask. If they want to know more, say that it reads only Markdown files that a project description names, inside that project, and never files that Git ignores, hidden folders or links.

Then ask about extra folders:

> "Do you have other folders of text notes you want included? Most people don't." Choices: no / yes

For each folder get a full local path, its type (`lesson` or `card`, `lesson` if unsure) and, if it belongs to one project, that project's name or ID. Say that everything inside is read, including subfolders, and that network folders don't work (mapped or synced drives can't be spotted reliably). Don't add a folder the user didn't name.

Save it as `"brain": { "enabled": true, "grow": true, "memories": false, "documents": false, "folders": [{ "path": "<absolute path>", "type": "lesson", "project": "<project>" }] }`. `brain` accepts only `enabled`, `grow`, `memories`, `documents` and `folders`. `type`, `project` and `folders` may be left out. A list in `folders` replaces the saved one, so send the saved folders too when adding one. To turn the brain off, save `"brain": { "enabled": false }`, which keeps the rest. If the user changes something else, leave `brain` out.

If they turn a brain off, say after saving that what it collected stays on the computer and that its page may keep running for a while. Offer to run `brain.mjs stop` and `brain.mjs delete`, with `node` from the same folder as the setup script. Both work while the brain is off. `delete` removes only the collected memory, and only run it after a yes.

## Save

Write the answers to a JSON file in a temporary folder, then run `node "<script>" save --host <claude|codex|agy|cursor|copilot|opencode|other> --input "<answers.json>"`. If the app's sandbox blocks writing to the data directory, ask the user for permission.

The answers may hold `mode`, `advisor`, `tools`, `codePreference`, `removeHosts`, `brain` and the six switches. Include only what the user answered or what these steps say to send, since everything else keeps its saved value. `removeHosts` lists other apps, such as `["codex"]`, whose entry and worker table should go. Turn the tool itself off in `tools`. `codePreference` breaks ties between equally suitable tools. Leave it out unless the user states an order. Never store credentials.

If the user turned `memories` or `documents` off and the brain stays on, run `brain.mjs build` after saving, with `node` from the same folder as the setup script. It deletes the copies of those notes from the index.

The script validates the answers, keeps existing lessons and the other apps' entries unless you remove them, and writes `config.json`. In `subagents` mode it also writes the worker table, `workers-<host>.md`. Exit code 1 with an invalid existing config means nothing was overwritten. Explain the problem and let the user decide. Exit code 2 means the answers need correcting, for instance a relative or network folder path. A mistake in `brain.folders` isn't saved, so no folder is half added.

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

## Finish

1. Sum up the choices in a short list of plain words. Show the settings file path or the worker table only if the user asks. Say that writing "Set up Audra" changes any of it.
2. If the brain is on, say they can ask to see it, or type `/audra:brain` in Claude Code.
3. If `projectCards` is on, check the current folder with `project-card.mjs status --cwd "<folder>"`, run with `node` from the same folder as the setup script. If it's a Git project without a card, run [introduce](../introduce/SKILL.md) right away, unless the user has said not to. Say that the same happens in other projects.
4. In Claude Code only, and only if Audra had no settings before this setup, mention automatic updates once, in one or two sentences: they are off for Audra until the user types `/plugin`, goes to the **Marketplaces** tab, selects `audra` and turns on auto-update. New versions then load the next time Claude Code starts, or with `/reload-plugins`. Don't change this setting yourself.
5. If the user's first message asked for something, go on with it now.
