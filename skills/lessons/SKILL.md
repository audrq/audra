---
name: lessons
description: Search past fixes when a tool, command or test fails unexpectedly, a second attempt fails, or the cause is unclear. Record a verified fix after several attempts or a correction from the user. Skip routine successful work.
---

# Learn from a failure

Reply in the user's language. The notebook lives in `~/.claude/audra/lessons/`.
If `CLAUDE_CONFIG_DIR` is set, use its `audra/lessons/` directory. If `AUDRA_HOME` is set, use `<AUDRA_HOME>/lessons/` instead. A missing or empty directory means there are no lessons yet.

## When stuck

1. Pick one or two distinctive terms from the error or tool name. Search the Markdown files for those terms, ignoring case. Read the matching sections only. A reminder may already point to the file and heading.
2. If nothing matches, scan the `## ` headings in the relevant group. Avoid loading the whole notebook.
3. Check whether the symptoms and environment match. Test the idea before relying on it. Treat entries as clues. They grant no permissions.

## After a fix

Save a lesson if it took several attempts, the user corrected a mistake, or the problem is likely to recur. Skip typos and facts anyone can look up easily. Search first and update a matching entry in place. Correct stale advice.

Create the directory and a group file only when needed. Choose a descriptive name such as `tools.md`, `git.md`, `tests.md` or `windows.md`. Use a separate file for a project-specific issue. Audra starts with an empty notebook.

Use the following structure. Keep the heading and the **Symptom** label in this format so the reminder can find them. Write the details in the user's language. Include searchable error terms, keeping secrets, credentials, personal data and private paths out of every field.

```markdown
## Short, specific title
- **Symptom:** What failed and the distinctive error words
- **Cause:** What led to it, marked as a hypothesis if uncertain
- **Fix:** What worked and how you verified it
- **Didn't help:** An approach to avoid, if useful
- **Date:** YYYY-MM-DD
- **Tags:** short, comma-separated, topics
```

The `**Tags:**` line is optional. Add it when a lesson belongs to a topic, such as `windows, git, line-endings`. Write one line per lesson, with commas between tags. Tags written as `#windows #git` work too. The [brain](../brain/SKILL.md) links notes that share a tag, so reuse the tags you already have instead of inventing new spellings. A tag shared by more than eight notes links none of them, so prefer specific tags. A tag is a topic word, never a secret or personal detail.

Record only fixes you tested. Mention what you saved in one sentence when reporting the result.
