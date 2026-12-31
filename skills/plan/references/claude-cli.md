# Claude Code CLI

Use this guide to call Claude from Codex or Antigravity. In Claude Code, use the Agent tool instead. Run `claude -p "/usage"` to check remaining capacity. `scripts/quota.mjs` does this when Claude is enabled.

## Ask for advice

Run from the project folder and feed the brief on stdin. In Bash:

```bash
claude -p --model <opus|sonnet|haiku> --effort <level> --permission-mode plan --tools "Read,Grep,Glob" --no-session-persistence < brief.md
```

In PowerShell, set the output encoding and pipe the text instead. Windows PowerShell 5.1 otherwise damages non-English text.

```powershell
$OutputEncoding = [Text.UTF8Encoding]::new($false)
Get-Content -Raw -Encoding UTF8 brief.md | claude -p --model <opus|sonnet|haiku> --effort <level> --permission-mode plan --tools "Read,Grep,Glob" --no-session-persistence
```

- These tools can read files but can't change them or run commands. Put the goal, the plan and the relevant paths in the brief. Include the diff for a final check, since Claude can't run Git here.
- Set the model and effort explicitly. Use Opus for architecture and security, Sonnet for ordinary reviews and Haiku for searches. Sonnet and Haiku run at `medium` at most. When that isn't enough, move up to Opus at `low`.
- With project cards on, feed the file written by `project-card.mjs brief` in place of `brief.md`.

## Authorized edits

Name the allowed files in the brief and run this inside an isolated worktree. In PowerShell, pipe the brief as above.

```bash
claude -p --model <opus|sonnet|haiku> --effort <level> --permission-mode acceptEdits --tools "Read,Grep,Glob,Edit,Write" --no-session-persistence < brief.md
```

Claude can edit files here but can't run commands. Tests and Git stay with the main session, which also reviews the diff.

The brief and the files Claude reads go to Anthropic. Check permission before sharing private material.
