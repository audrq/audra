---
name: plan
description: Use before starting a project, feature or behavior change, before delegating to an Agent or an external CLI, and when choosing models, effort or task names. Covers planning, debugging, design, media, research, tests and review. Skip simple reads, obvious one-line fixes and routine Git commands unless delegating.
---

# Plan and review the work

Reply in the user's language. **Read `config.json` first.** Look in `AUDRA_HOME` if set, otherwise in `<CLAUDE_CONFIG_DIR>/audra` or, by default, `~/.claude/audra`. Use the [setup schema](../setup/SKILL.md). If the file is missing or invalid, use the **Claude only** column and mention `/audra:setup` once (outside Claude Code, users ask for the Audra setup skill by name). Continue with the task.

Then read `hosts.<current app>`, where the app is `claude`, `codex`, `agy`, `cursor`, `copilot`, `opencode` or `other`:

- **No entry or no config:** in Claude Code, follow this skill as written. In any other app, work in the session as in `single` and suggest running setup once.
- **`single`:** do all the work in this session. Skip choosing workers and the quota check. A missing [project card](#attach-the-project-card) is still made, by reading the project in this session. The [advisor](#ask-the-advisor) step still applies when the advisor is another tool.
- **`subagents`:** delegate with the app's own subagents or the enabled external CLIs. In Claude Code use Agent. In Codex use `spawn_agent` with an explicit model and reasoning effort. In any other app use its own subagents, with models read from that app; if it has none, do that work in the session. Cursor takes an effort with the model ID, as `<model>[effort=<level>]`. OpenCode agents take `provider/model#variant`.

Use only tools the user enabled in `tools`. A missing `tools.claude` means Claude is on. In `cursor`, `copilot`, `opencode` and `other`, the app's own subagents can be used even though they are not in `tools`, and their quota counts as unknown. Choose the enabled tool best suited to the job; between equally suitable tools, prefer the one with more remaining quota, and use `codePreference` only to break ties. For other tasks, consider the external column only if a listed tool is enabled and suitable. Otherwise use the Claude column. If no available tool can do the work, say what is missing.

Follow the user's and project's rules throughout. This skill grants no permission to send data, change files, commit, push, merge, delete or publish. Pass the same limits to every worker.

## Clarify and write down the plan

- Read the request, repository and relevant docs before asking questions. For a small change, one or two questions about purpose or future use may suffice. For larger work, cover the audience, scope, exclusions, design and success criteria. Group open questions, give options and recommend a choice.
- Skip questions when the change is unambiguous, the next step is diagnosing a bug, or the user asked you to proceed. Work with a design choice still follows [Plan a design first](#plan-a-design-first). Summarize the goal briefly. If there are several viable approaches, explain the tradeoffs and recommend one.
- For a small job, write a sentence or two in chat. For longer, multi-session or multi-agent work, write a short plan in the project's plan directory or `docs/plans/YYYY-MM-DD-<topic>.md` when allowed. Include the goal, decisions, ordered tasks, affected files, how to verify each task and what's out of scope. Share a summary, get any required approval and mark completed tasks as you go.

## Plan a design first

For work with a visible result, such as a site, page, app screen, interface or artwork, do this before writing the plan:

1. Size it: one element, one screen or page, or the whole product.
2. Design it as a whole. Consider colour, type, layout and how the parts fit together. A small change must suit the existing design.
3. When it helps, search the web for visuals and examples that suit this project, and give their sources. They are for ideas; don't copy someone else's artwork into the project without permission. If you can't search, say so.
4. Show the user the designs that best fit their wishes and the project, usually two or three with a recommendation, as images or rough mockups, and ask them to choose.
5. Write the plan only after they approve. Don't start building before that.

Skip this for a small fix with no design choice, or when the user told you to proceed without asking.

## Diagnose before editing

1. Reproduce the failure. Read the full error and inspect recent changes.
2. Form one hypothesis and run the smallest test that could disprove it. Change one variable at a time.
3. Once you understand the cause, write a failing regression test where practical. Fix the cause and run the test again.
4. After two failed attempts, consult [lessons](../lessons/SKILL.md) before trying another approach. After three, stop patching and reconsider the design or assumptions. Include the symptoms, evidence and failed attempts in any handoff.

## Choose a worker for each task

Classify the work itself. For example, split a sign-in screen into layout and security decisions. Establish the architecture before handing off implementation. Model names below refer to families. Read the available models from the tools before choosing an actual ID.

In `subagents` mode, use `workers-<host>.md` next to `config.json` if it exists. It replaces the table below.

| Work | Claude only | With external tools | Usual max effort |
|---|---|---|---|
| Architecture and planning | Opus | Opus | high |
| Security design and review | Opus | Opus | high |
| Find files or trace code | Haiku | Haiku | low |
| Research and documentation | Haiku, then Sonnet | Haiku, then Sonnet | medium |
| Implement or fix code | Sonnet, or Opus at low effort for hard work | The best-suited enabled tool with enough quota | medium for Sonnet, high for others |
| UI and interaction design | Sonnet, or Opus at low effort for hard work | Gemini Neon via agy or Codex, seek a second opinion if useful | medium for Sonnet, high for others |
| Generate or edit images | Explain the limits and offer an image brief | Codex with image generation | medium |
| Understand video or audio | Ask for frames or a transcript | Codex with media tools | medium |
| Inspect screenshots and photos | Sonnet with image input | Codex or Gemini Neon | medium |
| Read a very large codebase | Sonnet in focused passes | Gemini or a long-context Command Code model | medium |
| Tests and verification | Haiku or Sonnet | Gemini Neon, Codex or Command Code | medium |
| Code review outside security | A different Claude model from the author | An independent reviewer, preferably Codex read-only, then Gemini or Command Code | medium for Sonnet, high for others |
| Routine batch edits | Haiku or Sonnet | Command Code or Gemini Neon | medium |
| Verify and report the result | Main session | Main session | — |

Read the relevant guide before calling [Codex](references/codex.md), [Antigravity](references/agy.md), [Command Code](references/commandcode.md) or, from another app, [Claude Code](references/claude-cli.md). Choose the enabled tool that does the job best. Between equally suitable tools, prefer the one with more remaining quota and use `codePreference` only to break ties. Don't wait for one tool's quota to run out before using another. Avoid repeated cheap attempts that use more capacity overall.

## Ask the advisor

`hosts.<current app>.advisor` names who reviews the plan and the result. Without an entry, skip this section. For work that needs a written plan, architecture or security, ask the advisor to review the plan before starting and the result before you report it done. Skip small jobs.

- If the advisor is the current app, the main session does both reviews.
- Otherwise call the advisor's CLI read-only, following its guide. Send the goal, the plan and the relevant paths or diff. Choose a model and effort suited to the difficulty.
- The advisor only gives advice. The main session decides, and the user's instructions come first.
- If the advisor is unavailable or out of quota, say so and continue with the main session's own check.

In Claude Code, the plan, card and quota checks still apply to these calls, even in `single` mode. Take the steps an enabled check requires.

## Check remaining quota

Before distributing work, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/quota.mjs"` as its own **separate** command (never combined with a delegation command). If that path doesn't resolve, the script is at `../../scripts/quota.mjs` relative to this skill's folder.

- Pick the tool that fits the job best. Between equally suitable enabled tools, choose the one with more remaining quota instead of waiting for one tool to run out, and use `codePreference` only to break ties. Never assign new work to a tool marked `LOW`; use another suitable enabled tool instead.
- When distributing multiple tasks, split them across suitable enabled tools according to their remaining capacity.
- If neither a suitable enabled tool nor the app's own subagent or session can do the task, stop and tell the user the earliest reset time shown.
- If a tool reports `unavailable`, never guess its remaining capacity.
- When remaining capacity changes the chosen tool, note the reason on that line in the task list.
- Checking remaining capacity never grants permission to send data to another tool that the user hasn't enabled or approved.

## Choose effort, then name the task

Choose the lowest effort likely to get it right the first time. The table gives usual ceilings. Use less for simple work and go higher when the risk warrants it.

- **low** for a clear local change or short lookup.
- **medium** for ordinary work across several files. Start here for architecture and security.
- **high** for complex dependencies, ambiguity or costly mistakes.
- **xhigh** for a deep refactor or a problem that defeated high.
- **max** only as a last resort after xhigh falls short.

Sonnet and Haiku run at **medium** effort at most. When medium isn't enough, move up a model at a lower effort instead of raising effort: move from Haiku to Sonnet, or from Sonnet to Opus at low effort and then Opus at medium. External models without a stronger sibling in use, such as Gemini Neon, may still use high.

Map these levels to what the selected model supports. If insufficient effort caused a failure, move up one step: raise effort one supported level on models that allow it, or step up to the next model at a lower effort when at the Sonnet or Haiku medium cap. Never repeat the same attempt with the same model and effort. If already at the limit, revisit the approach or worker.

A model choice written for this project, in its rule files or project card, comes before the general `codePreference`. It never enables a tool the user left off.

Where the app lets you choose a subagent's model, set it explicitly. In Claude Code, always set the Agent `model`. Avoid `fork`, which inherits the main model. Name each task **after** choosing the model and effort, using `<task> - <model>, <effort> effort`. Omit the effort part if none was set.

## Show the task list

Before any work starts, show the user every task on its own line in that format. When a task, model or effort changes, write the changed line again with the reason. When the work is done, repeat the list with the models actually used.

Use the same name for the Agent `description`, the Command Code `-n` value and the `description` of a background command, written in the user's language. Name a command that uses no model by what it does, also in the user's language. Get the name right before starting it, because it can't be changed later.

Check the agent's recorded model or the CLI invocation and result. If you can't verify the model, say so. Never copy a model ID from an example or previous task.

## Name the session

Once the topic is clear, name the session if the app has a tool for it. Check once near the end that the title still fits. Never replace a title the user chose. Without such a tool, suggest a title once at the end.

## Attach the project card

When `projectCards` is `true` and the Git project has no card, run [introduce](../introduce/SKILL.md) at the first task there, before other work, even if nothing will be delegated. Don't ask first, since it only reads the project. Skip it if the user has said not to. In `single` mode, read the project in this session.

If `projectCards` is `true` and the folder is a Git repository, do this before delegating work that writes to it. Read-only agents and Codex read-only, review and resume runs don't need a card. Antigravity, Command Code and `claude -p` calls need the card even for a read-only review.

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/project-card.mjs" status --cwd "<project>"`. If that path doesn't resolve, the script is at `../../scripts/project-card.mjs` relative to this skill's folder.
2. If the card is `missing` or `stale`, run [introduce](../introduce/SKILL.md) first.
3. For an Agent, put the card path that `status` printed in the prompt and tell the agent to read it first. Include the worker rules below.
4. For an external CLI, run the script with `brief --cwd "<project>" --brief <task.md> --out <file>` and pass that file. It holds the card, the working rules and the task. Keep it outside the project.

## Keep worker messages to a minimum

Every exchange costs tokens. Write a complete brief up front and include these rules in it:

- Report only when the work is done or you hit a blocker you can't resolve. Skip progress updates.
- For a minor ambiguity, choose the option that best fits the project, continue and mention the choice in the final report.
- Stop and ask before a decision that would change the direction of the work, a step that risks data loss or security, or anything that needs permission.
- Keep the final report short. Cover what changed, test results, decisions made and open issues. Leave out code and log dumps.

Wait for the completion notice instead of asking a running worker for status. Combine corrections into one message.

## Run independent work in parallel

Map dependencies and write targets first. Parallelize only when neither task needs the other's result and the files don't overlap. Put each concurrent writer on its own branch in a separate Git worktree. Give it a narrow brief, file boundaries and verification steps. Keep shared-file edits in the main session. Work sequentially if isolation is unavailable or dependencies are unclear.

There is no fixed limit on concurrent agents or external jobs. Start every ready, non-conflicting task right away; small tasks don't wait for unrelated work. Hold a task only if it needs another task's result, writes the same files, or its tool is `LOW` or lacks quota for it. If the computer struggles, queue only heavy builds and test runs, not agents. Don't split a task just to raise the count, since every worker spends quota reading the project.

Inspect each diff and test it separately. Where permitted, integrate one change at a time on the working branch and rerun checks after each. Check for unsaved work and follow the user's rules before any cleanup.

## Verify before saying you're done

The main session compares the final diff and behavior with the request, runs the relevant tests or checks now and reads the results. Report what passed, what failed and what remains unverified. A worker's success message alone is insufficient.
